// Lining up a scan: the camera shows a live view with a centre mark, and nothing is
// taken until you say "scan this" (or pinch Scan). Saying "cancel" or "go back" leaves.

import {useEffect, useRef, useState} from 'react';
import {startListening, type Listener} from '../listen';
import {playCue, speak, stopSpeaking} from '../voice';
import {CameraError, openViewfinder, type Viewfinder} from './camera';
import {aimCommand} from './scanBrain';
import {borrowCamera} from '../hand/handControl';

export type AimEars = 'speaking' | 'off' | 'listening' | 'hearing' | 'thinking';

const PROMPT = 'Line it up in the middle, sir, and say "scan this" when ready.';

export function useAiming(active: boolean, onScan: () => void, onBack: () => void) {
  const [finder, setFinder] = useState<Viewfinder | null>(null);
  const [problem, setProblem] = useState<CameraError | null>(null);
  const [ears, setEars] = useState<AimEars>('off');
  const videoRef = useRef<HTMLVideoElement>(null);
  const actions = useRef({onScan, onBack});
  actions.current = {onScan, onBack};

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
      const action = await aimCommand(wav).catch(() => 'none' as const);
      if (!alive) return;
      if (action === 'scan') return actions.current.onScan();
      if (action === 'back') return actions.current.onBack();
      setEars('listening');
      mic?.resume();
    };
    void (async () => {
      setEars('speaking');
      await speak(PROMPT);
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
