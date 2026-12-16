// Lining up a scan: the camera fills the screen with a live view, and nothing is
// taken until you say "scan this" (or pinch Scan). For a room scan, up to 3 pictures are
// taken this way, then "build it" (or pinch Build). Saying "cancel" or "go back" leaves.

import {useEffect, useRef, useState} from 'react';
import {startListening, type Listener} from '../listen';
import {playCue, speak, stopSpeaking} from '../voice';
import {CameraError, openViewfinder, type Viewfinder} from './camera';
import {aimCommand, type AimAction} from './scanBrain';
import {borrowCamera} from '../hand/handControl';

export type AimEars = 'speaking' | 'off' | 'listening' | 'hearing' | 'thinking';

const PROMPT = {
  object: 'Line it up in the middle, sir, and say "scan this" when ready.',
  room: 'Room scan, sir. Say "scan this" for each part of the room, up to three, then "build it".',
  add: 'Adding to the scan, sir.',
};

export function useAiming(
  active: boolean,
  kind: 'object' | 'room',
  /** Adding one more picture to a finished scan. */
  adding: boolean,
  onCommand: (action: Exclude<AimAction, 'none'>) => void,
) {
  const [finder, setFinder] = useState<Viewfinder | null>(null);
  const [problem, setProblem] = useState<CameraError | null>(null);
  const [ears, setEars] = useState<AimEars>('off');
  const videoRef = useRef<HTMLVideoElement>(null);
  const actions = useRef({onCommand, kind, adding});
  actions.current = {onCommand, kind, adding};

  // The live camera view.
  useEffect(() => {
    if (!active) return;
    let alive = true;
    let opened: Viewfinder | null = null;
    setProblem(null);
    // Hand control pauses while the camera is used for the photo.
    const giveBack = borrowCamera();
    openViewfinder()
      .then((f) => {
        if (!alive) return f.stop();
        opened = f;
        setFinder(f);
      })
      .catch((err) => {
        if (alive) setProblem(err instanceof CameraError ? err : new CameraError(String(err)));
      });
    return () => {
      alive = false;
      opened?.stop();
      setFinder(null);
      giveBack();
    };
  }, [active]);

  useEffect(() => {
    const video = videoRef.current;
    if (!video || !finder) return;
    video.srcObject = finder.stream;
    void video.play().catch(() => {});
  }, [finder]);

  // Say what to do, then listen for "scan this".
  useEffect(() => {
    if (!active) return;
    let alive = true;
    let mic: Listener | null = null;
    const heard = async (wav: string) => {
      mic?.pause();
      setEars('thinking');
      const action = await aimCommand(wav, actions.current.kind).catch(() => 'none' as const);
      if (!alive) return;
      if (action !== 'none') actions.current.onCommand(action);
      // Taking a room picture (or switching kind) keeps listening; other commands leave this view.
      if (action === 'back' || action === 'build' || (action === 'scan' && actions.current.kind === 'object')) return;
      setEars('listening');
      mic?.resume();
    };
    void (async () => {
      setEars('speaking');
      await speak(PROMPT[actions.current.adding ? 'add' : actions.current.kind]);
      if (!alive) return;
      try {
        const m = await startListening({
          onLevel: () => {},
          onSpeechStart: () => setEars('hearing'),
          onUtterance: (wav) => void heard(wav),
          onIdle: () => {},
        });
        if (!alive) return m.stop();
        mic = m;
        setEars('listening');
        playCue('listen');
      } catch {
        setEars('off'); // no microphone: pinching Scan still works
      }
    })();
    return () => {
      alive = false;
      mic?.stop();
      stopSpeaking();
      setEars('off');
    };
  }, [active]);

  return {
    videoRef,
    ready: Boolean(finder),
    problem,
    ears,
    capture: () => (finder ? finder.capture() : Promise.reject(new CameraError('The camera is not ready yet.'))),
  };
}

/** Video frames to let pass so the camera's exposure settles (about a second). */
const SETTLE_FRAMES = 30;

/** Calls back once the live view has shown enough frames to settle. Returns a cancel. */
export function afterSettling(video: HTMLVideoElement, then: () => void): () => void {
  let left = SETTLE_FRAMES;
  let stopped = false;
  const frame = () => {
    if (stopped) return;
    if (--left <= 0) return then();
    if ('requestVideoFrameCallback' in video) video.requestVideoFrameCallback(frame);
    else requestAnimationFrame(frame);
  };
  frame();
  return () => {
    stopped = true;
  };
}
