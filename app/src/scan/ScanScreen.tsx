// The scan screen: takes a photo, has it turned into a 3D model, and shows it as a
// spinning blue hologram (or in full colour). Jarvis then says what the object is and
// roughly how big, and listens for voice commands. Also lists your earlier scans.

import {useEffect, useRef, useState} from 'react';
import {
  Button,
  ButtonRail,
  IsolatedControl,
  TextColor,
  type ButtonHandle,
  TextStyle,
  TextView,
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
  gestureIndexThumbTapRHFilled,
  gestureIndexThumbTapRHOutline,
  microphoneFilled,
  microphoneSlashFilled,
} from '@wearables-ui-toolkit/icons';
import {CameraError, takePhoto} from './camera';
import {cutOut} from './cutout';
import {photoTo3d, ScanLimitReached} from './scan3d';
import {listScans, rememberObject, saveScan, scanFile, type ScanInfo} from './scanStore';
import {getHfKey} from './hfKey';
import {identifyObject, type ObjectInfo} from './scanBrain';
import {useHologramVoice} from './useHologramVoice';
import {ScanList, type ListedScan} from './ScanList';
import {useFloating} from './useFloating';
import {useHandMode} from './useHandMode';
import {ViewerCaption} from './ViewerCaption';
import {primeAudio} from '../voice';
import type {Hologram, HologramMode} from './hologram';

type Phase = 'shooting' | 'building' | 'viewer' | 'list' | 'problem';

/** "0:42" */
function formatElapsed(ms: number): string {
  const sec = Math.floor(ms / 1000);
  return `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, '0')}`;
}

/** Asks Jarvis what the object is, but never lets that hold up or break the scan. */
function identifyQuietly(photo: Blob): Promise<ObjectInfo | undefined> {
  return identifyObject(photo).catch(() => undefined);
}

export function ScanScreen({start, onClose}: {start: 'new' | 'list'; onClose: () => void}) {
  const [phase, setPhase] = useState<Phase>(start === 'new' ? 'shooting' : 'list');
  const [status, setStatus] = useState('');
  // When the current scan started, to show a running timer so it's clear Jarvis is still working.
  const [startedAt, setStartedAt] = useState(0);
  const [, tick] = useState(0);
  const [note, setNote] = useState('');
  const [photoUrl, setPhotoUrl] = useState<string | null>(null);
  const [cut, setCut] = useState(false);
  const [current, setCurrent] = useState<{
    info: ScanInfo;
    model: Blob;
  } | null>(null);
  const [mode, setMode] = useState<HologramMode>('wire');
  const [scans, setScans] = useState<ListedScan[] | null>(null);
  const [object, setObject] = useState<ObjectInfo | null>(null);
  const hostRef = useRef<HTMLDivElement>(null);
  const holoRef = useRef<Hologram | null>(null);
  const run = useRef(0);
  // When the buttons change (e.g. the scan finishes), move the glasses' focus to the obvious next one.
  const toggleRef = useRef<ButtonHandle>(null);
  const newScanRef = useRef<ButtonHandle>(null);
  const backRef = useRef<ButtonHandle>(null);
  const micRef = useRef<ButtonHandle>(null);
  const overlayRef = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const next = phase === 'viewer' ? micRef : phase === 'problem' ? newScanRef : phase === 'list' ? null : backRef;
    const frame = requestAnimationFrame(() => next?.current?.getElement()?.focus());
    return () => cancelAnimationFrame(frame);
  }, [phase]);

  useEffect(() => {
    if (phase !== 'shooting' && phase !== 'building') return;
    const timer = window.setInterval(() => tick((n) => n + 1), 1000);
    return () => window.clearInterval(timer);
  }, [phase]);

  useBackNavigation(() => {
    if (phase === 'viewer' && start === 'list') return void showList();
    onClose();
  });

  // ---------- Making a new scan ----------

  async function newScan() {
    hand.stop(); // the camera is needed for the photo
    const id = ++run.current;
    const alive = () => run.current === id;
    primeAudio();
    setPhase('shooting');
    setNote('');
    setStartedAt(Date.now());
    setStatus('Opening the camera…');
    try {
      if (!getHfKey()) {
        throw new Error('Scanning needs your free Hugging Face key first. Add #hfkey=… to the Jarvis address.');
      }
      const photo = await takePhoto();
      if (!alive()) return;
      setStatus('Photo taken. Separating the subject from the background…');
      setPhotoUrl(URL.createObjectURL(photo));
      setCut(false);
      setPhase('building');
      // Meanwhile Jarvis works out what the object is and its size.
      const identifying = identifyQuietly(photo);
      const subject = await cutOut(photo);
      if (!alive()) return;
      if (subject) setPhotoUrl(URL.createObjectURL(subject.image));
      setCut(subject?.kind === 'cut');
      const {model, service} = await photoTo3d(subject?.image ?? photo, (s) => alive() && setStatus(s));
      if (!alive()) return;
      setStatus('Saving…');
      const found = await identifying;
      const {info, cloudNote} = await saveScan(photo, model, service, found);
      if (!alive()) return;
      setNote(cloudNote);
      setObject(found ?? null);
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
    const id = ++run.current;
    primeAudio();
    setStartedAt(Date.now());
    setStatus('Fetching the model…');
    setPhase('building');
    setPhotoUrl(null);
    try {
      // Older scans may not have been identified yet: do it now, alongside fetching the model.
      const identifying = scan.object
        ? Promise.resolve(scan.object)
        : scanFile(scan.id, 'photo').then((p) => (p ? identifyQuietly(p) : undefined));
      const model = await scanFile(scan.id, 'model');
      if (!model) throw new Error('model file missing');
      const found = await identifying;
      if (run.current !== id) return;
      if (found && !scan.object) void rememberObject(scan.id, found);
      setObject(found ?? null);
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

  // After a few quiet seconds, only the hologram is left, floating in view.
  const floating = useFloating(phase === 'viewer', {
    onWake: () => requestAnimationFrame(() => micRef.current?.getElement()?.focus()),
    onDrag: (dx, dy) => holoRef.current?.drag(dx * 0.012, dy * 0.008),
    onSwipe: (dir) => {
      if (dir === 'up' || dir === 'down') holoRef.current?.zoom(dir === 'up' ? 1 : -1);
      else holoRef.current?.nudge(dir === 'left' ? -Math.PI / 4 : Math.PI / 4);
    },
  });

  const hand = useHandMode(phase === 'viewer', holoRef, overlayRef);

  const voice = useHologramVoice({
    scanId: phase === 'viewer' && current ? current.info.id : null,
    object,
    mode,
    holo: holoRef,
    actions: {
      setMode,
      save: saveFile,
      newScan: () => void newScan(),
      showScans: () => void showList(),
      handMode: (on) => {
        if (on !== hand.on) hand.toggle();
      },
      back: onClose,
    },
  });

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
    <div
      className={`scan-screen${phase === 'viewer' ? ' scan-screen--viewer' : ''}${floating ? ' scan-screen--float' : ''}`}
    >
      <div className="scan-heading" inert={floating}>
        <TextView as="p" textStyle={TextStyle.META2_EMPHASIZED} textColor={TextColor.SECONDARY}>
          {heading}
        </TextView>
      </div>

      {phase === 'list' ? (
        <ScanList scans={scans} onOpen={(scan) => void open(scan)} />
      ) : (
        <div className="scan-window" aria-live="polite">
          {phase === 'viewer' ? (
            <div
              ref={hostRef}
              className="scan-3d"
              role="img"
              aria-label={`3D model shown as ${mode === 'wire' ? 'a blue hologram' : 'full colour'}, spinning`}
            />
          ) : null}
          {phase === 'viewer' ? (
            <canvas ref={overlayRef} className="scan-hand" aria-hidden="true" />
          ) : photoUrl ? (
            <div className={cut ? 'scan-photo scan-photo--cut' : 'scan-photo'}>
              <img src={photoUrl} alt={cut ? 'The subject, cut out of the photo' : 'The photo being scanned'} />
              <div className="scan-line" />
            </div>
          ) : null}
        </div>
      )}

      <div className="caption" inert={floating}>
        {phase !== 'viewer' && phase !== 'list' ? (
          <div className={phase === 'problem' ? 'clamp-6' : 'clamp-3'}>
            <TextView
              as="p"
              textStyle={TextStyle.BODY2}
              textColor={phase === 'problem' ? TextColor.PRIMARY : TextColor.SECONDARY}
            >
              {(phase === 'shooting' || phase === 'building') && startedAt
                ? `${status} ${formatElapsed(Date.now() - startedAt)}`
                : status}
            </TextView>
          </div>
        ) : null}
        {phase === 'viewer' ? <ViewerCaption object={object} hand={hand} voice={voice} /> : null}
        {note ? (
          <div className="clamp-1">
            <TextView as="p" textStyle={TextStyle.META2} textColor={TextColor.SECONDARY}>
              {note}
            </TextView>
          </div>
        ) : null}
      </div>

      <div className="action-dock" inert={floating}>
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
            <Button
              ref={micRef}
              title={voice.micOn ? 'Mute' : 'Talk'}
              icon={voice.micOn ? microphoneFilled : microphoneSlashFilled}
              showLoader={voice.state === 'thinking'}
              onClick={voice.toggleMic}
              aria-label={voice.micOn ? 'Stop Jarvis listening' : 'Give Jarvis voice commands'}
            />
          ) : null}
          {phase === 'viewer' ? (
            <Button
              title={hand.on ? 'Hand on' : 'Hand'}
              icon={hand.on ? gestureIndexThumbTapRHFilled : gestureIndexThumbTapRHOutline}
              showLoader={hand.state === 'starting'}
              onClick={hand.toggle}
              aria-label={hand.on ? 'Stop hand tracking' : 'Control the hologram with your hand (uses the camera)'}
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
          {phase === 'problem' ? (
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
