// While a hologram is showing: Jarvis says what the object is and how big it is,
// then listens so you can steer the model by voice ("show colour", "turn it around",
// "stop spinning", "save it", "add this to the scan", "go back"), or ask about the object.

import {useEffect, useRef, useState, type RefObject} from 'react';
import {startListening, MicError, type Listener} from '../listen';
import {playCue, speak, stopSpeaking} from '../voice';
import {JarvisError} from '../brain';
import {hologramCommand, introLine, type HologramAction, type ObjectInfo} from './scanBrain';
import type {Hologram, HologramMode} from './hologram';

export type HoloVoiceState = 'off' | 'speaking' | 'listening' | 'hearing' | 'thinking';

export interface HologramActions {
  setMode(mode: HologramMode): void;
  save(): void;
  newScan(): void;
  addToScan(): void;
  showScans(): void;
  handMode(on: boolean): void;
  back(): void;
}

/** Actions that leave the hologram screen: Jarvis finishes speaking before doing them. */
const LEAVES: HologramAction[] = ['new_scan', 'add_to_scan', 'show_scans', 'back'];

export function useHologramVoice({
  scanId,
  object,
  mode,
  holo,
  actions,
  limit,
}: {
  /** The scan on screen, or null when no hologram is showing. */
  scanId: string | null;
  object: ObjectInfo | null;
  mode: HologramMode;
  holo: RefObject<Hologram | null>;
  actions: HologramActions;
  /** What Jarvis says instead of adding to a scan that is already full, or null if there's room. */
  limit: string | null;
}) {
  const [state, setState] = useState<HoloVoiceState>('off');
  const [micOn, setMicOn] = useState(true);
  const [note, setNote] = useState('');
  const listener = useRef<Listener | null>(null);
  const session = useRef(0);
  const micWanted = useRef(true);
  // Always use the latest values inside callbacks that outlive a render.
  const live = useRef({object, mode, actions, limit});
  live.current = {object, mode, actions, limit};

  function stopMic() {
    listener.current?.stop();
    listener.current = null;
  }

  async function listen(id: number) {
    if (session.current !== id || !micWanted.current) return setState('off');
    if (listener.current) {
      listener.current.resume();
      setState('listening');
      return;
    }
    try {
      const mic = await startListening({
        onLevel: () => {},
        onSpeechStart: () => setState('hearing'),
        onUtterance: (wav) => void handle(wav, id),
        onIdle: () => {
          stopMic();
          micWanted.current = false;
          setMicOn(false);
          setState('off');
          setNote('Mic switched off after two quiet minutes. Pinch Talk to speak again.');
        },
      });
      if (session.current !== id) return mic.stop();
      listener.current = mic;
      setState('listening');
      playCue('listen');
    } catch (err) {
      micWanted.current = false;
      setMicOn(false);
      setState('off');
      setNote(err instanceof MicError ? err.message : 'The microphone would not start.');
    }
  }

  /** Carries out a command. Returns false when Jarvis should stop listening. */
  function apply(action: HologramAction): boolean {
    const h = holo.current;
    const a = live.current.actions;
    switch (action) {
      case 'colour':
        a.setMode('color');
        break;
      case 'hologram':
        a.setMode('wire');
        break;
      case 'spin':
        h?.setSpinning(true);
        break;
      case 'stop_spin':
        h?.setSpinning(false);
        break;
      case 'turn_left':
      case 'turn_right':
      case 'turn_around':
        h?.setSpinning(false);
        h?.nudge(action === 'turn_around' ? Math.PI : action === 'turn_left' ? -Math.PI / 4 : Math.PI / 4);
        break;
      case 'save':
        a.save();
        break;
      case 'hand_on':
      case 'hand_off':
        a.handMode(action === 'hand_on');
        break;
      case 'new_scan':
        a.newScan();
        return false;
      case 'add_to_scan':
        a.addToScan();
        return false;
      case 'show_scans':
        a.showScans();
        return false;
      case 'back':
        a.back();
        return false;
      case 'stop_listening':
        return false;
    }
    return true;
  }

  async function handle(wav: string, id: number) {
    if (session.current !== id) return;
    listener.current?.pause();
    setState('thinking');
    try {
      let r = await hologramCommand(wav, live.current.object, live.current.mode);
      // A full room scan: Jarvis reminds you of the limit instead of opening the camera.
      if (r.action === 'add_to_scan' && live.current.limit) r = {...r, action: 'none', reply: live.current.limit};
      if (session.current !== id) return;
      if (!r.forJarvis) return void listen(id);
      setNote('');
      const leaving = LEAVES.includes(r.action);
      const keepListening = leaving ? true : apply(r.action);
      if (r.reply) {
        setState('speaking');
        await speak(r.reply);
        if (session.current !== id) return;
      }
      if (leaving) return void apply(r.action);
      if (keepListening) return void listen(id);
      // "Stop listening".
      stopMic();
      micWanted.current = false;
      setMicOn(false);
      setState('off');
      playCue('end');
    } catch (err) {
      if (session.current !== id) return;
      setNote(err instanceof JarvisError ? err.message : 'I did not catch that, sir.');
      void listen(id);
    }
  }

  // A new hologram on screen: introduce it, then listen.
  useEffect(() => {
    if (!scanId) return;
    const id = ++session.current;
    setNote('');
    void (async () => {
      setState('speaking');
      await speak(introLine(live.current.object));
      if (session.current === id) await listen(id);
    })();
    return () => {
      session.current++;
      stopMic();
      stopSpeaking();
      setState('off');
    };
    // Only when a different scan is shown.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scanId]);

  function toggleMic() {
    if (micWanted.current) {
      micWanted.current = false;
      setMicOn(false);
      stopMic();
      if (state !== 'speaking') setState('off');
      playCue('end');
    } else {
      micWanted.current = true;
      setMicOn(true);
      setNote('');
      if (state !== 'speaking' && state !== 'thinking') void listen(session.current);
    }
  }

  return {state, micOn, note, toggleMic};
}
