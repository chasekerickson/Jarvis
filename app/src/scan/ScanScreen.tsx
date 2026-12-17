// The scan screen: a full-screen live camera view to line up the shot ("scan this" or pinch Scan
// takes it). An object scan takes one photo; a room scan takes up to 3 (then "build it").
// "Add this to the scan" (or pinch Add) takes one more picture and adds it to the scan on screen.
// The photos are turned into a 3D model and shown as a
// spinning blue hologram (or in full colour). Jarvis then says what the object is and
// roughly how big, and listens for voice commands. Also lists your earlier scans.

import {useEffect, useRef, useState} from 'react';
import {TextColor, type ButtonHandle, TextStyle, TextView, useBackNavigation} from '@wearables-ui-toolkit/mrbd';
import {CameraError} from './camera';
import {ScanLimitReached} from './scan3d';
import {listScans, rememberObject, scanFile, type ScanInfo} from './scanStore';
import {getHfKey} from './hfKey';
import type {ObjectInfo} from './scanBrain';
import {buildScan, formatElapsed, identifyQuietly} from './buildScan';
import {afterSettling, useAiming} from './useAiming';
import {useHologramVoice} from './useHologramVoice';
import {ScanList, type ListedScan} from './ScanList';
import {useFloating} from './useFloating';
import {useHand, useHologramHands} from '../hand/useHand';
import {ViewerCaption} from './ViewerCaption';
import {playCue, primeAudio, speak} from '../voice';
import type {HologramMode} from './hologram';
import {useHologramView} from './useHologramView';
import {ScanDock, type Phase, type ScanKind} from './ScanDock';
import {addToRoom, buildRoom, LIMIT_LINE, MAX_ROOM_PHOTOS} from './roomScan';
import {ShotThumb} from './ShotThumb';
import {aimLine, screenHeading} from './scanText';
import type {BuildScreen, Built} from './buildScan';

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
  const [kind, setKind] = useState<ScanKind>('object');
  // Room pictures taken so far (a room scan takes up to 3).
  const [shots, setShots] = useState<Blob[]>([]);
  // Taking one more picture to add to the scan on screen; "now" takes it as soon as the camera opens.
  const [adding, setAdding] = useState<'now' | 'framing' | null>(null);
  const hostRef = useRef<HTMLDivElement>(null);
  const run = useRef(0);
  // When the buttons change (e.g. the scan finishes), move the glasses' focus to the obvious next one.
  const toggleRef = useRef<ButtonHandle>(null);
  const newScanRef = useRef<ButtonHandle>(null);
  const backRef = useRef<ButtonHandle>(null);
  const micRef = useRef<ButtonHandle>(null);
  const scanRef = useRef<ButtonHandle>(null);
  const buildRef = useRef<ButtonHandle>(null);
  const refs = {toggle: toggleRef, newScan: newScanRef, back: backRef, mic: micRef, scan: scanRef, build: buildRef};
  useEffect(() => {
    const next = {viewer: micRef, problem: newScanRef, list: null, aiming: scanRef, building: backRef}[phase];
    const frame = requestAnimationFrame(() => next?.current?.getElement()?.focus());
    return () => cancelAnimationFrame(frame);
  }, [phase, kind]);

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
  function newScan(next: ScanKind = kind) {
    ++run.current;
    primeAudio();
    setNote('');
    setPhotoUrl(null);
    setKind(next);
    setShots([]);
    setAdding(null);
    if (!getHfKey()) {
      setPhase('problem');
      setStatus('Scanning needs your free Hugging Face key first. Add #hfkey=… to the Jarvis address.');
      return;
    }
    setStatus('Opening the camera…');
    setPhase('aiming');
  }

  async function shoot() {
    const id = run.current;
    if (kind === 'room' && !adding && shots.length >= MAX_ROOM_PHOTOS) return void speak(LIMIT_LINE);
    try {
      const photo = await aim.capture();
      if (run.current !== id) return;
      if (adding && current) {
        const scan = {...current, found: object};
        return void build((ui, alive) => addToRoom(scan, photo, ui, alive));
      }
      if (kind === 'object') return void build((ui, alive) => buildScan(photo, ui, alive));
      const taken = [...shots, photo];
      setShots(taken);
      playCue('listen');
    } catch (err) {
      fail(err);
    }
  }

  /** Builds the model (object or room), then shows it. */
  async function build(make: (ui: BuildScreen, alive: () => boolean) => Promise<Built | null>) {
    const id = ++run.current;
    const alive = () => run.current === id;
    try {
      setStartedAt(Date.now());
      setPhase('building');
      const preview = (url: string, isCut: boolean) => (setPhotoUrl(url), setCut(isCut));
      const built = await make({status: setStatus, preview, note: setNote}, alive);
      if (!built || !alive()) return;
      setNote(built.cloudNote);
      setObject(built.found ?? null);
      setCurrent({info: built.info, model: built.model});
      setAdding(null);
      setMode('wire');
      setPhase('viewer');
    } catch (err) {
      if (alive()) fail(err);
    }
  }

  function fail(err: unknown) {
    setPhase('problem');
    setStatus(
      err instanceof CameraError || err instanceof ScanLimitReached
        ? err.message
        : `The scan did not work: ${err instanceof Error ? err.message : err}`,
    );
  }

  /** Opens the camera to add one more picture to the scan on screen (by voice: taken at once). */
  function addToScan(now: boolean) {
    if (!current) return;
    if (!canAdd) return void speak(LIMIT_LINE);
    ++run.current;
    primeAudio();
    setNote('');
    setPhotoUrl(null);
    setKind('room');
    setShots([]);
    setAdding(now ? 'now' : 'framing');
    setPhase('aiming');
  }

  function stopAdding() {
    ++run.current;
    setAdding(null);
    setPhase('viewer');
  }

  function buildShots() {
    if (shots.length) void build((ui, alive) => buildRoom(shots, ui, alive));
  }

  const aim = useAiming(phase === 'aiming', kind, Boolean(adding), (action) => {
    if (action === 'scan') void shoot();
    else if (action === 'build') buildShots();
    else if (action === 'room' || action === 'object') newScan(action);
    else if (adding) stopAdding();
    else onClose();
  });
  // "Add this to the scan": take the picture as soon as the camera has settled.
  useEffect(() => {
    if (phase !== 'aiming' || adding !== 'now' || !aim.ready) return;
    const video = aim.videoRef.current;
    if (!video) return;
    return afterSettling(video, () => {
      setAdding('framing');
      void shoot();
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [phase, adding, aim.ready]);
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

  const fail3d = (message: string) => (setPhase('problem'), setStatus(message));
  const isRoom = /room/i.test(current?.info.service ?? '');
  const holoRef = useHologramView(phase === 'viewer' && current ? current.model : null, hostRef, mode, fail3d, isRoom);

  // After a few quiet seconds, only the hologram is left, floating in view.
  const floating = useFloating(phase === 'viewer', {
    onWake: () => requestAnimationFrame(() => micRef.current?.getElement()?.focus()),
    onDrag: (dx, dy) => holoRef.current?.drag(dx * 0.012, dy * 0.008),
    onSwipe: (dir) => {
      if (dir === 'up' || dir === 'down') holoRef.current?.zoom(dir === 'up' ? 1 : -1);
      else holoRef.current?.nudge(dir === 'left' ? -Math.PI / 4 : Math.PI / 4);
    },
  });

  const hand = useHand();
  useHologramHands(phase === 'viewer', holoRef);

  const canAdd = (current?.info.sections ?? 1) < MAX_ROOM_PHOTOS;
  const voice = useHologramVoice({
    scanId: phase === 'viewer' && current ? current.info.id : null,
    limit: canAdd ? null : LIMIT_LINE,
    object,
    mode,
    holo: holoRef,
    actions: {
      setMode,
      save: saveFile,
      newScan,
      addToScan: () => addToScan(true),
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

  const heading = screenHeading(phase, mode, kind, Boolean(adding));
  // The live camera and the finished model both fill the whole display.
  const full = phase === 'viewer' || phase === 'aiming';

  return (
    <div className={`scan-screen${full ? ' scan-screen--full' : ''}${floating ? ' scan-screen--float' : ''}`}>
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
              {kind === 'object' ? <div className="scan-aim-mark" /> : <div className="scan-aim-frame" />}
              {shots.length ? (
                <div className="scan-shots" aria-label={`${shots.length} room pictures taken`}>
                  {shots.map((shot, i) => (
                    <ShotThumb key={i} photo={shot} />
                  ))}
                </div>
              ) : null}
            </div>
          ) : phase !== 'viewer' && photoUrl ? (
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
                ? aimLine(aim.ready, aim.ears, kind, shots.length, Boolean(adding))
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
        <ScanDock
          phase={phase}
          refs={refs}
          mode={mode}
          kind={kind}
          shots={shots.length}
          maxShots={MAX_ROOM_PHOTOS}
          aimReady={aim.ready}
          mic={{on: voice.micOn, thinking: voice.state === 'thinking', toggle: voice.toggleMic}}
          hand={{on: hand.on, starting: hand.state === 'starting', toggle: hand.toggle}}
          onSpin={(radians) => holoRef.current?.setAngle(radians)}
          onMode={setMode}
          onSave={saveFile}
          onAdd={() => addToScan(false)}
          onShoot={() => void shoot()}
          onBuild={buildShots}
          onKind={(next) => newScan(next)}
          onNewScan={() => newScan()}
          onList={() => void showList()}
          onClose={adding && phase !== 'building' ? stopAdding : onClose}
        />
      </div>
    </div>
  );
}
