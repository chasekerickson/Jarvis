// Puts the 3D model on screen as a hologram while the viewer is open, and switches its look.

import {useEffect, useRef, type RefObject} from 'react';
import type {Hologram, HologramMode} from './hologram';

export function useHologramView(
  model: Blob | null,
  hostRef: RefObject<HTMLDivElement | null>,
  mode: HologramMode,
  onError: (message: string) => void,
  /** Start still and facing the front (a room environment is only built from the side you saw). */
  still = false,
): RefObject<Hologram | null> {
  const holoRef = useRef<Hologram | null>(null);
  const report = useRef(onError);
  report.current = onError;

  useEffect(() => {
    const host = hostRef.current;
    if (!model || !host) return;
    let holo: Hologram | null = null;
    let cancelled = false;
    void import('./hologram')
      .then((m) => m.createHologram(host, model))
      .then((h) => {
        if (cancelled) return h.dispose();
        holo = h;
        holoRef.current = h;
        if (still) {
          h.setSpinning(false);
          h.setAngle(0);
        }
      })
      .catch((err) => report.current(`Could not show the model: ${err instanceof Error ? err.message : err}`));
    return () => {
      cancelled = true;
      holo?.dispose();
      holoRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [model, hostRef]);

  useEffect(() => holoRef.current?.setMode(mode), [mode]);
  return holoRef;
}
