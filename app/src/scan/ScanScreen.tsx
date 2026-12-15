// The scan screen: takes a photo, has it turned into a 3D model, and shows it as a
// spinning blue hologram (or in full colour). Also lists your earlier scans.

import {useEffect, useRef, useState} from 'react';
import {
  Button,
  ButtonRail,
  IsolatedControl,
  TextColor,
  type ButtonHandle,
  TextStyle,
  TextView,
  VerticalList,
  useBackNavigation,
} from '@wearables-ui-toolkit/mrbd';
import {
  arrowClockwiseOutline,
  arrowDownloadOutline,
  arrowLeftOutline,
  cameraBadgeAIFilled,
  bookmarkStackFilled,
  cubeFilled,
  cubeOutline,
} from '@wearables-ui-toolkit/icons';
import {CameraError, takePhoto} from './camera';
import {photoTo3d, ScanLimitReached} from './scan3d';
import {listScans, saveScan, scanFile, type ScanInfo} from './scanStore';
import {getHfKey} from './hfKey';
import type {Hologram, HologramMode} from './hologram';

type Phase = 'shooting' | 'building' | 'viewer' | 'list' | 'problem';

interface ListedScan extends ScanInfo {
  thumb?: string;
}

function when(time: number): string {
  return new Date(time).toLocaleString([], {
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });
}

export function ScanScreen({start, onClose}: {start: 'new' | 'list'; onClose: () => void}) {
  const [phase, setPhase] = useState<Phase>(start === 'new' ? 'shooting' : 'list');
  const [status, setStatus] = useState('');
  const [note, setNote] = useState('');
  const [photoUrl, setPhotoUrl] = useState<string | null>(null);
  const [current, setCurrent] = useState<{
    info: ScanInfo;
    model: Blob;
  } | null>(null);
  const [mode, setMode] = useState<HologramMode>('wire');
  const [scans, setScans] = useState<ListedScan[] | null>(null);
  const hostRef = useRef<HTMLDivElement>(null);
  const holoRef = useRef<Hologram | null>(null);
  const run = useRef(0);
  // When the buttons change (e.g. the scan finishes), move the glasses' focus to the obvious next one.
  const toggleRef = useRef<ButtonHandle>(null);
  const newScanRef = useRef<ButtonHandle>(null);
  const backRef = useRef<ButtonHandle>(null);
  useEffect(() => {
    const next = phase === 'viewer' ? toggleRef : phase === 'problem' ? newScanRef : phase === 'list' ? null : backRef;
    const frame = requestAnimationFrame(() => next?.current?.getElement()?.focus());
    return () => cancelAnimationFrame(frame);
  }, [phase]);

  useBackNavigation(() => {
    if (phase === 'viewer' && start === 'list') return void showList();
    onClose();
  });

  // ---------- Making a new scan ----------

  async function newScan() {
    const id = ++run.current;
    const alive = () => run.current === id;
    setPhase('shooting');
    setNote('');
    setStatus('Hold still, sir…');
    try {
      if (!getHfKey()) {
        throw new Error('Scanning needs your free Hugging Face key first. Add #hfkey=… to the Jarvis address.');
      }
      const photo = await takePhoto();
      if (!alive()) return;
      setPhotoUrl(URL.createObjectURL(photo));
      setPhase('building');
      const {model, service} = await photoTo3d(photo, (s) => alive() && setStatus(s));
      if (!alive()) return;
      setStatus('Saving…');
      const {info, cloudNote} = await saveScan(photo, model, service);
      if (!alive()) return;
      setNote(cloudNote);
      setCurrent({info, model});
      setMode('wire');
      setPhase('viewer');
    } catch (err) {
      if (!alive()) return;
      setPhase('problem');
      setStatus(
        err instanceof CameraError || err instanceof ScanLimitReached
          ? err.message
          : `The scan did not work: ${err instanceof Error ? err.message : err}`,
      );
    }
  }

  // ---------- Earlier scans ----------

  async function showList() {
    ++run.current;
    setPhase('list');
    setNote('');
    const {scans: found, cloudNote} = await listScans();
    setNote(cloudNote);
    setScans(found);
    // Fetch the little photos one by one.
    const withThumbs: ListedScan[] = [...found];
    for (let i = 0; i < withThumbs.length; i++) {
      const photo = await scanFile(withThumbs[i].id, 'photo').catch(() => null);
      if (photo) withThumbs[i] = {...withThumbs[i], thumb: URL.createObjectURL(photo)};
      setScans([...withThumbs]);
    }
  }

  async function open(scan: ScanInfo) {
    setStatus('Fetching the model…');
    setPhase('building');
    setPhotoUrl(null);
    try {
      const model = await scanFile(scan.id, 'model');
      if (!model) throw new Error('model file missing');
      setCurrent({info: scan, model});
      setMode('wire');
      setPhase('viewer');
    } catch (err) {
      setPhase('problem');
      setStatus(`Could not open that scan: ${err instanceof Error ? err.message : err}`);
    }
  }

  useEffect(() => {
    if (start === 'new') void newScan();
    else void showList();
    return () => void ++run.current;
    // Runs once when the screen opens.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // ---------- The hologram ----------

  useEffect(() => {
    const host = hostRef.current;
    if (phase !== 'viewer' || !current || !host) return;
    let holo: Hologram | null = null;
    let cancelled = false;
    void import('./hologram')
      .then((m) => m.createHologram(host, current.model))
      .then((h) => {
        if (cancelled) return h.dispose();
        holo = h;
        holoRef.current = h;
      })
      .catch((err) => {
        setPhase('problem');
        setStatus(`Could not show the model: ${err instanceof Error ? err.message : err}`);
      });
    return () => {
      cancelled = true;
      holo?.dispose();
      holoRef.current = null;
    };
  }, [phase, current]);

  useEffect(() => holoRef.current?.setMode(mode), [mode]);

  function saveFile() {
    if (!current) return;
    const a = document.createElement('a');
    a.href = URL.createObjectURL(current.model);
    a.download = `jarvis-scan-${current.info.id}.glb`;
    a.click();
  }

  // ---------- Screen ----------

  const heading =
    phase === 'viewer' ? (mode === 'wire' ? 'HOLOGRAM' : 'FULL COLOUR') : phase === 'list' ? 'YOUR SCANS' : 'SCAN';

  return (
    <div className="scan-screen">
      <div className="scan-heading">
        <TextView as="p" textStyle={TextStyle.META2_EMPHASIZED} textColor={TextColor.SECONDARY}>
          {heading}
        </TextView>
      </div>

      {phase === 'list' ? (
        <VerticalList className="scan-list" aria-label="Your scans">
          {scans === null ? (
            <TextView as="p" textStyle={TextStyle.BODY2} textColor={TextColor.SECONDARY}>
              Looking for your scans…
            </TextView>
          ) : scans.length === 0 ? (
            <TextView as="p" textStyle={TextStyle.BODY2}>
              No scans yet. Pinch New scan, or say “Jarvis, scan this”.
            </TextView>
          ) : (
            scans.map((s) => (
              <Button
                key={s.id}
                title={when(s.createdAt)}
                subtitle={s.service}
                avatarSrc={s.thumb}
                avatarAlt="Photo of the scanned object"
                icon={s.thumb ? undefined : cubeOutline}
                onClick={() => void open(s)}
              />
            ))
          )}
        </VerticalList>
      ) : (
        <div className="scan-window" aria-live="polite">
          {phase === 'viewer' ? (
            <div
              ref={hostRef}
              className="scan-3d"
              role="img"
              aria-label={`3D model shown as ${mode === 'wire' ? 'a blue hologram' : 'full colour'}, spinning`}
            />
          ) : photoUrl ? (
            <div className="scan-photo">
              <img src={photoUrl} alt="The photo being scanned" />
              <div className="scan-line" />
            </div>
          ) : null}
        </div>
      )}

      <div className="caption">
        {phase !== 'viewer' && phase !== 'list' ? (
          <div className="clamp-3">
            <TextView
              as="p"
              textStyle={TextStyle.BODY2}
              textColor={phase === 'problem' ? TextColor.PRIMARY : TextColor.SECONDARY}
            >
              {status}
            </TextView>
          </div>
        ) : null}
        {note ? (
          <div className="clamp-1">
            <TextView as="p" textStyle={TextStyle.META2} textColor={TextColor.SECONDARY}>
              {note}
            </TextView>
          </div>
        ) : null}
      </div>

      <div className="action-dock">
        {phase === 'viewer' ? (
          <IsolatedControl
            icon={arrowClockwiseOutline}
            minimumValue={0}
            maximumValue={360}
            defaultValue={0}
            incrementPercentage={1 / 24}
            onValueChanged={(deg) => holoRef.current?.setAngle((deg * Math.PI) / 180)}
            aria-label="Spin the model: press left or right"
          />
        ) : null}
        <ButtonRail>
          {phase === 'viewer' ? (
            <Button
              ref={toggleRef}
              title={mode === 'wire' ? 'Colour' : 'Hologram'}
              icon={mode === 'wire' ? cubeFilled : cubeOutline}
              onClick={() => setMode(mode === 'wire' ? 'color' : 'wire')}
              aria-label={mode === 'wire' ? 'Show in full colour' : 'Show as blue hologram'}
            />
          ) : null}
          {phase === 'viewer' ? (
            <Button title="Save" icon={arrowDownloadOutline} onClick={saveFile} aria-label="Save the 3D file (.glb)" />
          ) : null}
          {phase === 'list' || phase === 'problem' ? (
            <Button
              ref={newScanRef}
              title="New scan"
              icon={cameraBadgeAIFilled}
              onClick={() => void newScan()}
              aria-label="Take a new scan"
            />
          ) : null}
          {phase === 'viewer' || phase === 'problem' ? (
            <Button
              title="Scans"
              icon={bookmarkStackFilled}
              onClick={() => void showList()}
              aria-label="Show your scans"
            />
          ) : null}
          <Button
            ref={backRef}
            title={phase === 'building' || phase === 'shooting' ? 'Cancel' : 'Back'}
            icon={arrowLeftOutline}
            showLoader={phase === 'shooting'}
            onClick={onClose}
            aria-label="Back to Jarvis"
          />
        </ButtonRail>
      </div>
    </div>
  );
}
