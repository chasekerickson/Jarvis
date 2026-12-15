// React access to hand control: its state for the screen, and the hologram's grip on it.

import {useEffect, useSyncExternalStore, type RefObject} from 'react';
import {handNote, handState, setHologramTarget, toggleHand, watchHand} from './handControl';
import {WAKE_CONTROLS} from '../scan/useFloating';
import type {Hologram} from '../scan/hologram';

export function useHand() {
  const state = useSyncExternalStore(watchHand, handState);
  const note = useSyncExternalStore(watchHand, handNote);
  return {state, note, on: state !== 'off', toggle: toggleHand};
}

/** While the hologram shows, hand gestures on empty space steer it. */
export function useHologramHands(active: boolean, holo: RefObject<Hologram | null>) {
  useEffect(() => {
    if (!active) return;
    let spinning = true;
    setHologramTarget({
      grab: (dx, dy) => holo.current?.drag(dx * 0.012, dy * 0.008),
      zoom: (steps) => holo.current?.zoom(steps),
      palmHold: () => {
        spinning = !spinning;
        holo.current?.setSpinning(spinning);
      },
      sweep: (dir) => holo.current?.nudge(dir === 'left' ? -Math.PI / 2 : Math.PI / 2),
      tap: () => window.dispatchEvent(new Event(WAKE_CONTROLS)),
    });
    return () => setHologramTarget(null);
  }, [active, holo]);
}
