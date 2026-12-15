// Turns the hand's points into gestures for the hologram:
//   pinch thumb and index together, then move  -> grab and turn it
//   while pinched, bring your hand closer / away -> zoom in / out
//   open hand, held still for a moment          -> stop / restart the spin
//   open hand, quick sweep left or right        -> turn it a quarter

import type {HandPoints} from '../hand/handTracking';

export interface GestureHandlers {
  onGrab(dx: number, dy: number): void;
  onZoom(steps: number): void;
  onPalmHold(): void;
  onSweep(direction: 'left' | 'right'): void;
}

const WRIST = 0;
const THUMB_TIP = 4;
const INDEX_TIP = 8;
const MIDDLE_KNUCKLE = 9;
const FINGERS: [tip: number, middleJoint: number][] = [
  [8, 6],
  [12, 10],
  [16, 14],
  [20, 18],
];

/** Pinch closes below this (thumb-to-index gap as a share of hand size) and opens above the second. */
const PINCH_CLOSE = 0.35;
const PINCH_OPEN = 0.55;
/** Screen pixels per full camera width of hand movement. */
const GRAB_GAIN = 700;
/** Each 18% change in apparent hand size while pinched is one zoom step. */
const ZOOM_PER_STEP = Math.log(1.18);
const PALM_HOLD_MS = 700;
/** Hand still means moving less than this (camera widths per second). */
const STILL_SPEED = 0.25;
/** A sweep is at least this fast and this far. */
const SWEEP_SPEED = 0.9;
const SWEEP_DISTANCE = 0.18;
const SWEEP_PAUSE_MS = 600;

const dist = (a: {x: number; y: number}, b: {x: number; y: number}) => Math.hypot(a.x - b.x, a.y - b.y);

export class GestureReader {
  private pinched = false;
  private grabAt: {x: number; y: number} | null = null;
  private zoomBase = 0;
  private palmSince = 0;
  private palmFired = false;
  private trail: {x: number; t: number}[] = [];
  private lastSweep = 0;
  private prev: {x: number; y: number; t: number} | null = null;

  private readonly on: GestureHandlers;

  constructor(handlers: GestureHandlers) {
    this.on = handlers;
  }

  /** What the hand is doing now, for the on-screen hint. */
  state: 'none' | 'hand' | 'pinch' | 'palm' = 'none';

  read(hand: HandPoints | null, now: number): void {
    if (!hand) {
      this.reset();
      this.state = 'none';
      return;
    }
    const size = dist(hand[WRIST], hand[MIDDLE_KNUCKLE]) || 1e-6;
    const gap = dist(hand[THUMB_TIP], hand[INDEX_TIP]) / size;
    this.pinched = this.pinched ? gap < PINCH_OPEN : gap < PINCH_CLOSE;
    const open =
      !this.pinched &&
      FINGERS.every(([tip, joint]) => dist(hand[tip], hand[WRIST]) > dist(hand[joint], hand[WRIST]) * 1.15);
    const centre = hand[MIDDLE_KNUCKLE];
    const speed = this.prev ? dist(centre, this.prev) / Math.max(0.001, (now - this.prev.t) / 1000) : 0;
    this.prev = {x: centre.x, y: centre.y, t: now};

    if (this.pinched) {
      this.state = 'pinch';
      this.palmSince = 0;
      this.trail = [];
      const point = {x: (hand[THUMB_TIP].x + hand[INDEX_TIP].x) / 2, y: (hand[THUMB_TIP].y + hand[INDEX_TIP].y) / 2};
      if (this.grabAt) this.on.onGrab((point.x - this.grabAt.x) * GRAB_GAIN, (point.y - this.grabAt.y) * GRAB_GAIN);
      else this.zoomBase = Math.log(size);
      this.grabAt = point;
      const steps = Math.trunc((Math.log(size) - this.zoomBase) / ZOOM_PER_STEP);
      if (steps) {
        this.on.onZoom(steps);
        this.zoomBase += steps * ZOOM_PER_STEP;
      }
      return;
    }
    this.grabAt = null;

    if (!open) {
      this.state = 'hand';
      this.palmSince = 0;
      this.palmFired = false;
      this.trail = [];
      return;
    }
    this.state = 'palm';
    // Quick sweep left or right.
    this.trail = [...this.trail.filter((p) => now - p.t < 300), {x: centre.x, t: now}];
    const moved = centre.x - this.trail[0].x;
    if (speed > SWEEP_SPEED && Math.abs(moved) > SWEEP_DISTANCE && now - this.lastSweep > SWEEP_PAUSE_MS) {
      this.lastSweep = now;
      this.trail = [];
      this.palmSince = 0;
      this.on.onSweep(moved < 0 ? 'left' : 'right');
      return;
    }
    // Open hand held still.
    if (speed > STILL_SPEED) {
      this.palmSince = 0;
      return;
    }
    if (!this.palmSince) this.palmSince = now;
    if (!this.palmFired && now - this.palmSince >= PALM_HOLD_MS) {
      this.palmFired = true;
      this.on.onPalmHold();
    }
  }

  private reset() {
    this.pinched = false;
    this.grabAt = null;
    this.palmSince = 0;
    this.palmFired = false;
    this.trail = [];
    this.prev = null;
  }
}
