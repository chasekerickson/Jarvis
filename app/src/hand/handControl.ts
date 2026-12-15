// Hand control for all of Jarvis. When on, the glasses camera watches your hand (on the
// glasses: nothing is uploaded):
//   point  -> a blue ring follows your hand; buttons light up as it passes over them
//   pinch  -> press the lit button
//   hold up two fingers (a "V") -> Scan;  three fingers -> your scans
// On the hologram, pinching empty space grabs it instead: move to turn, closer/further to zoom;
// an open hand held still stops or starts the spin, and a sweep turns it.
// It pauses while the camera is needed for a photo, and switches off after two minutes
// without seeing a hand, to save battery.

import {GestureReader} from '../scan/handGestures';
import {drawHand} from './drawHand';
import {HandPointer} from './handPointer';
import type {HandPoints, HandTracker} from './handTracking';

export type HandState = 'off' | 'starting' | 'paused' | 'no-hand' | 'hand' | 'pinch' | 'palm';

/** What the hologram viewer hands over while it is showing. */
export interface HologramTarget {
  grab(dx: number, dy: number): void;
  zoom(steps: number): void;
  palmHold(): void;
  sweep(direction: 'left' | 'right'): void;
  /** A quick pinch on empty space: bring the controls back. */
  tap(): void;
}

export interface Shortcuts {
  scan(): void;
  scans(): void;
}

/** Sent on the window while the hand is working the controls, so they don't fade away meanwhile. */
export const HAND_ACTIVITY = 'jarvis-hand-activity';

const IDLE_OFF_MS = 2 * 60 * 1000;
const PRESSABLE = 'button, [role="button"], a[href], input, textarea, [tabindex]:not([tabindex="-1"])';

let state: HandState = 'off';
let note = '';
let tracker: HandTracker | null = null;
let run = 0;
let canvas: HTMLCanvasElement | null = null;
let target: HologramTarget | null = null;
let shortcuts: Shortcuts | null = null;
let cameraBorrowed = 0;
const listeners = new Set<() => void>();

function set(next: HandState, why = note) {
  if (next === state && why === note) return;
  state = next;
  note = why;
  listeners.forEach((l) => l());
}

export function handState(): HandState {
  return state;
}
export function handNote(): string {
  return note;
}
export function watchHand(onChange: () => void): () => void {
  listeners.add(onChange);
  return () => listeners.delete(onChange);
}
export function setHandCanvas(c: HTMLCanvasElement | null) {
  canvas = c;
}
export function setHologramTarget(t: HologramTarget | null) {
  target = t;
}
export function setShortcuts(s: Shortcuts | null) {
  shortcuts = s;
}

/** The button (or other control) under a point on screen, if any. */
function pressableAt(x: number, y: number): HTMLElement | null {
  const hit = document.elementFromPoint(x * window.innerWidth, y * window.innerHeight);
  const el = hit instanceof Element ? hit.closest(PRESSABLE) : null;
  return el instanceof HTMLElement && !el.closest('[inert]') ? el : null;
}

async function begin() {
  const id = ++run;
  set('starting', 'Starting hand control (the first time downloads about 10 MB)…');
  let lastSeen = performance.now();
  let hovered: HTMLElement | null = null;
  let grabbing = false;
  let cursor = {x: 0.5, y: 0.5, pinched: false, charge: 0};
  let seen = false;

  const hologram = new GestureReader({
    onGrab: (dx, dy) => grabbing && target?.grab(dx, dy),
    onZoom: (steps) => grabbing && target?.zoom(steps),
    onPalmHold: () => target?.palmHold(),
    onSweep: (dir) => target?.sweep(dir),
  });
  const pointer = new HandPointer({
    onMove: (x, y) => {
      cursor = {...cursor, x, y};
      if (cursor.pinched) return;
      const el = pressableAt(x, y);
      if (el !== hovered) {
        hovered = el;
        el?.focus({preventScroll: true});
        if (el) window.dispatchEvent(new Event(HAND_ACTIVITY));
      }
    },
    onPinchStart: (x, y) => {
      cursor = {...cursor, x, y, pinched: true};
      const el = pressableAt(x, y);
      grabbing = !el && Boolean(target);
      if (el) {
        window.dispatchEvent(new Event(HAND_ACTIVITY));
        el.focus({preventScroll: true});
        el.click();
      }
    },
    onPinchEnd: (tap) => {
      cursor = {...cursor, pinched: false};
      if (grabbing && tap) target?.tap();
      grabbing = false;
    },
    onFingersHeld: (count) => (count === 2 ? shortcuts?.scan() : shortcuts?.scans()),
    onCharge: (count, progress) => (cursor = {...cursor, charge: count && shortcuts ? progress : 0}),
  });

  const onHand = (hand: HandPoints | null) => {
    if (run !== id) return;
    const now = performance.now();
    pointer.read(hand, now);
    // The hologram gestures only apply where there is a hologram.
    hologram.read(target ? hand : null, now);
    seen = Boolean(hand);
    drawHand(canvas, hand, cursor.pinched, hand ? cursor : null);
    if (hand) lastSeen = now;
    else if (now - lastSeen > IDLE_OFF_MS)
      return stopHand('Hand control switched off after two minutes without seeing a hand.');
    set(!seen ? 'no-hand' : cursor.pinched ? 'pinch' : hologram.state === 'palm' && target ? 'palm' : 'hand', '');
  };

  try {
    const {startHandTracking} = await import('./handTracking');
    const t = await startHandTracking(onHand);
    if (run !== id) return t.stop();
    tracker = t;
    set('no-hand', '');
  } catch (err) {
    if (run === id) stopHand(err instanceof Error ? err.message : 'Hand tracking would not start.');
  }
}

function pauseTracking() {
  run++;
  tracker?.stop();
  tracker = null;
  drawHand(canvas, null, false);
}

export function stopHand(message = '') {
  cameraBorrowed = 0;
  pauseTracking();
  set('off', message);
}

export function startHand() {
  if (state !== 'off') return;
  if (cameraBorrowed) return set('paused', 'Hand control will start once the photo is taken.');
  void begin();
}

export function toggleHand() {
  if (state === 'off') startHand();
  else stopHand();
}

/**
 * The camera is needed for something else (taking a scan photo): hand tracking pauses, and
 * picks up again when the returned function is called.
 */
export function borrowCamera(): () => void {
  const wasOn = state !== 'off';
  cameraBorrowed++;
  if (wasOn) {
    pauseTracking();
    set('paused', 'Hand control paused while the camera takes the photo.');
  }
  let returned = false;
  return () => {
    if (returned) return;
    returned = true;
    cameraBorrowed = Math.max(0, cameraBorrowed - 1);
    if (!cameraBorrowed && state === 'paused') void begin();
  };
}
