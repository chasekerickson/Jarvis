// The scan screen: a live camera view to line up the shot ("scan this" or pinch Scan
// takes it), then the photo is turned into a 3D model and shown as a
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
import {CameraError} from './camera';
import {ScanLimitReached} from './scan3d';
import {listScans, rememberObject, scanFile, type ScanInfo} from './scanStore';
import {getHfKey} from './hfKey';
import type {ObjectInfo} from './scanBrain';
import {buildScan, formatElapsed, identifyQuietly} from './buildScan';
import {useAiming} from './useAiming';
import {useHologramVoice} from './useHologramVoice';
import {ScanList, type ListedScan} from './ScanList';
import {useFloating} from './useFloating';
import {useHandMode} from './useHandMode';
import {ViewerCaption} from './ViewerCaption';
import {primeAudio} from '../voice';
import type {HologramMode} from './hologram';
import {useHologramView} from './useHologramView';

type Phase = 'aiming' | 'building' | 'viewer' | 'list' | 'problem';

/** What to tell the user while lining up. */
function aimLine(ready: boolean, ears: string): string {
  if (!ready) return 'Opening the camera…';
  if (ears === 'thinking') return 'One moment…';
  if (ears === 'off') return 'Put the subject in the middle, then pinch Scan.'; // no microphone
  return 'Put the subject in the middle. Say “scan this”, or pinch Scan.';
}

export function ScanScreen({start, onClose}: {start: 'new' | 'list'; onClose: () => void}) {
  const [phase, setPhase] = useState<Phase>(start === 'new' ? 'aiming' : 'list');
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
  const run = useRef(0);
  // When the buttons change (e.g. the scan finishes), move the glasses' focus to the obvious next one.
  const toggleRef = useRef<ButtonHandle>(null);
  const newScanRef = useRef<ButtonHandle>(null);
  const backRef = useRef<ButtonHandle>(null);
  const micRef = useRef<ButtonHandle>(null);
  const scanRef = useRef<ButtonHandle>(null);
  const overlayRef = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const next = {viewer: micRef, problem: newScanRef, list: null, aiming: scanRef, building: backRef}[phase];
    const frame = requestAnimationFrame(() => next?.current?.getElement()?.focus());
    return () => cancelAnimationFrame(frame);
  }, [phase]);

  useEffect(() => {
    if (phase !== 'building') return;
    const timer = window.setInterval(() => tick((n) => n + 1), 1000);
    return () => window.clearInterval(timer);
  }, [phase]);

  useBackNavigation(() => {
    if (phase === 'viewer' && start === 'list') return void showList();
    onClose();
  });

  // ---------- Making a new scan ----------

  /** Opens the live camera view; nothing is taken until "scan this" or a pinch on Scan. */
  function newScan() {
    hand.stop(); // the camera is needed for the photo
    ++run.current;
    primeAudio();
    setNote('');
    setPhotoUrl(null);
    if (!getHfKey()) {
      setPhase('problem');
      setStatus('Scanning needs your free Hugging Face key first. Add #hfkey=… to the Jarvis address.');
      return;
    }
    setStatus('Opening the camera…');
    setPhase('aiming');
  }

  async function shoot() {
    const id = ++run.current;
    const alive = () => run.current === id;
    try {
      const photo = await aim.capture();
      if (!alive()) return;
      setStartedAt(Date.now());
      setPhase('building');
      const preview = (url: string, isCut: boolean) => (setPhotoUrl(url), setCut(isCut));
      const built = await buildScan(photo, {status: setStatus, preview, note: setNote}, alive);
      if (!built || !alive()) return;
      setNote(built.cloudNote);
      setObject(built.found ?? null);
      setCurrent({info: built.info, model: built.model});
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

  const aim = useAiming(phase === 'aiming', () => void shoot(), onClose);
  useEffect(() => {
    if (!aim.problem) return;
    setPhase('problem');
    setStatus(aim.problem.message);
  }, [aim.problem]);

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
    if (start === 'new') newScan();
    else void showList();
    return () => void ++run.current;
    // Runs once when the screen opens.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // ---------- The hologram ----------

  const holoRef = useHologramView(phase === 'viewer' && current ? current.model : null, hostRef, mode, (message) => {
    setPhase('problem');
    setStatus(message);
  });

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
      newScan,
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
          {phase === 'aiming' ? (
            <div className="scan-aim">
              <video ref={aim.videoRef} muted playsInline aria-label="Live camera view for lining up the scan" />
              <div className="scan-aim-mark" />
            </div>
          ) : phase === 'viewer' ? (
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
              {phase === 'aiming'
                ? aimLine(aim.ready, aim.ears)
                : phase === 'building' && startedAt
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
          {phase === 'aiming' ? (
            <Button
              ref={scanRef}
              title="Scan"
              icon={cameraBadgeAIFilled}
              showLoader={!aim.ready}
              onClick={() => void shoot()}
              aria-label="Take the scan now"
            />
          ) : null}
          {phase === 'list' || phase === 'problem' ? (
            <Button
              ref={newScanRef}
              title="New scan"
              icon={cameraBadgeAIFilled}
              onClick={newScan}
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
            title={phase === 'building' ? 'Cancel' : 'Back'}
            icon={arrowLeftOutline}
            onClick={onClose}
            aria-label="Back to Jarvis"
          />
        </ButtonRail>
      </div>
    </div>
  );
}
