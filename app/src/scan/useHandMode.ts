// "Hand mode": the glasses camera watches your hand so you can work the hologram in the air.
// Pinch and move to grab and turn it, pinch and bring your hand closer or further to zoom,
// hold an open hand still to stop or restart the spin, sweep an open hand to turn it.
// Your hand is drawn as faint blue dots so you can see Jarvis is following it.

import {useEffect, useRef, useState, type RefObject} from 'react';
import {GestureReader} from './handGestures';
import type {HandPoints, HandTracker} from './handTracking';
import type {Hologram} from './hologram';

export type HandModeState = 'off' | 'starting' | 'no-hand' | 'hand' | 'pinch' | 'palm';

/** Switch off after this long without seeing a hand, to save battery. */
const IDLE_OFF_MS = 2 * 60 * 1000;
/** Lines between the hand's points, drawn on screen. */
const BONES: [number, number][] = [
  [0, 1],
  [1, 2],
  [2, 3],
  [3, 4],
  [0, 5],
  [5, 6],
  [6, 7],
  [7, 8],
  [5, 9],
  [9, 10],
  [10, 11],
  [11, 12],
  [9, 13],
  [13, 14],
  [14, 15],
  [15, 16],
  [13, 17],
  [17, 18],
  [18, 19],
  [19, 20],
  [0, 17],
];

function drawHand(canvas: HTMLCanvasElement | null, hand: HandPoints | null, pinched: boolean) {
  const ctx = canvas?.getContext('2d');
  if (!canvas || !ctx) return;
  const w = (canvas.width = canvas.clientWidth);
  const h = (canvas.height = canvas.clientHeight);
  ctx.clearRect(0, 0, w, h);
  if (!hand) return;
  const colour = getComputedStyle(canvas).color;
  ctx.strokeStyle = colour;
  ctx.fillStyle = colour;
  ctx.globalAlpha = 0.55;
  ctx.lineWidth = 2;
  ctx.beginPath();
  for (const [a, b] of BONES) {
    ctx.moveTo(hand[a].x * w, hand[a].y * h);
    ctx.lineTo(hand[b].x * w, hand[b].y * h);
  }
  ctx.stroke();
  ctx.globalAlpha = 0.9;
  for (const tip of [4, 8, 12, 16, 20]) {
    ctx.beginPath();
    ctx.arc(hand[tip].x * w, hand[tip].y * h, pinched && (tip === 4 || tip === 8) ? 9 : 5, 0, Math.PI * 2);
    ctx.fill();
  }
}

export function useHandMode(
  active: boolean,
  holo: RefObject<Hologram | null>,
  overlay: RefObject<HTMLCanvasElement | null>,
) {
  const [state, setState] = useState<HandModeState>('off');
  const [note, setNote] = useState('');
  const tracker = useRef<HandTracker | null>(null);
  const run = useRef(0);
  const spinning = useRef(true);

  function stop(message = '') {
    run.current++;
    tracker.current?.stop();
    tracker.current = null;
    drawHand(overlay.current, null, false);
    setState('off');
    setNote(message);
  }

  async function start() {
    const id = ++run.current;
    setState('starting');
    setNote('Starting hand tracking (the first time downloads about 10 MB)…');
    let lastSeen = performance.now();
    const gestures = new GestureReader({
      onGrab: (dx, dy) => holo.current?.drag(dx * 0.012, dy * 0.008),
      onZoom: (steps) => holo.current?.zoom(steps),
      onPalmHold: () => {
        spinning.current = !spinning.current;
        holo.current?.setSpinning(spinning.current);
      },
      onSweep: (dir) => holo.current?.nudge(dir === 'left' ? -Math.PI / 2 : Math.PI / 2),
    });
    try {
      const {startHandTracking} = await import('./handTracking');
      const t = await startHandTracking((hand) => {
        if (run.current !== id) return;
        const now = performance.now();
        gestures.read(hand, now);
        drawHand(overlay.current, hand, gestures.state === 'pinch');
        if (hand) lastSeen = now;
        else if (now - lastSeen > IDLE_OFF_MS)
          return stop('Hand mode switched off after two minutes without seeing a hand.');
        setState(gestures.state === 'none' ? 'no-hand' : gestures.state);
      });
      if (run.current !== id) return t.stop();
      tracker.current = t;
      setNote('');
      setState('no-hand');
    } catch (err) {
      if (run.current === id) stop(err instanceof Error ? err.message : 'Hand tracking would not start.');
    }
  }

  function toggle() {
    if (state === 'off') void start();
    else stop();
  }

  // Leaving the hologram always turns the camera off.
  useEffect(() => {
    if (!active) stop();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active]);
  useEffect(() => () => stop(), []); // eslint-disable-line react-hooks/exhaustive-deps

  return {state, note, on: state !== 'off', toggle, stop};
}
