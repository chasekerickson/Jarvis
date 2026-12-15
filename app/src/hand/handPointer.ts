// Turns the hand's points into a pointer for the whole of Jarvis:
//   move your hand        -> the cursor follows the base knuckle of your index finger
//   pinch thumb and index -> press what is under the cursor (a quick pinch is a "tap")
//   hold up 2 or 3 fingers for a moment -> a shortcut (Scan / your scans)
// Pure arithmetic, no screen: handControl.ts decides what the events do.

import type {HandPoints} from './handTracking';

export interface PointerHandlers {
  /** Cursor position as a share of the screen (0..1 across, 0..1 down). */
  onMove(x: number, y: number): void;
  onPinchStart(x: number, y: number): void;
  /** tap: the pinch was quick and the hand barely moved. */
  onPinchEnd(tap: boolean): void;
  /** Fingers held up long enough to fire a shortcut. */
  onFingersHeld(count: 2 | 3): void;
  /** While fingers are held: how far along the shortcut is (0..1), or 0 when none. */
  onCharge(count: number, progress: number): void;
}

const WRIST = 0;
const THUMB_TIP = 4;
const INDEX_TIP = 8;
const MIDDLE_KNUCKLE = 9;
/** The index finger's base knuckle: it barely moves when you pinch, so the cursor holds still. */
const INDEX_KNUCKLE = 5;
const FINGERS: [tip: number, middleJoint: number][] = [
  [8, 6],
  [12, 10],
  [16, 14],
  [20, 18],
];

/** Same pinch thresholds as the hologram gestures, so both agree on when a pinch happens. */
const PINCH_CLOSE = 0.35;
const PINCH_OPEN = 0.55;
/** The comfortable area in front of you that maps onto the whole screen (camera shares). */
const ZONE = {left: 0.2, top: 0.25, size: 0.55};
/** Smoothing: how much of each new position is used (the rest is the previous position). */
const FOLLOW = 0.45;
/** Frames in a row the fingers must be closed before it counts as a pinch (stops flickers pressing things). */
const PINCH_FRAMES = 2;
/** A hand this close to the camera's edge is partly out of view, and its points can't be trusted for a pinch. */
const EDGE = 0.02;
const TAP_MS = 600;
const TAP_MOVE = 0.06;
const HOLD_MS = 900;
const STILL_SPEED = 0.25;

const dist = (a: {x: number; y: number}, b: {x: number; y: number}) => Math.hypot(a.x - b.x, a.y - b.y);
/** Keeps the cursor a little inside the screen's edge, so the ring is always fully visible. */
const clamp = (v: number) => Math.max(0.04, Math.min(0.96, v));

/** Which fingers are up: 2 = index + middle (a "V"), 3 = index + middle + ring, else 0. */
export function fingerShortcut(hand: HandPoints): 0 | 2 | 3 {
  const up = FINGERS.map(([tip, joint]) => dist(hand[tip], hand[WRIST]) > dist(hand[joint], hand[WRIST]) * 1.15);
  if (up[0] && up[1] && !up[2] && !up[3]) return 2;
  if (up[0] && up[1] && up[2] && !up[3]) return 3;
  return 0;
}

export class HandPointer {
  private readonly on: PointerHandlers;
  private pinched = false;
  private closing = 0;
  private cursor: {x: number; y: number} | null = null;
  /** Recent cursor positions: a pinch uses where the cursor was just before the fingers closed. */
  private recent: {x: number; y: number}[] = [];
  private pinchAt = 0;
  private pinchFrom = {x: 0, y: 0};
  private pinchFar = 0;
  private holding = 0;
  private holdSince = 0;
  private holdFired = false;
  private prev: {x: number; y: number; t: number} | null = null;

  constructor(handlers: PointerHandlers) {
    this.on = handlers;
  }

  read(hand: HandPoints | null, now: number): void {
    if (!hand) {
      if (this.pinched) this.on.onPinchEnd(false);
      this.pinched = false;
      this.closing = 0;
      this.cursor = null;
      this.recent = [];
      this.prev = null;
      this.setHold(0, now);
      return;
    }
    const size = dist(hand[WRIST], hand[MIDDLE_KNUCKLE]) || 1e-6;
    const gap = dist(hand[THUMB_TIP], hand[INDEX_TIP]) / size;
    const wasPinched = this.pinched;
    const atEdge = hand.some((pt) => pt.x < EDGE || pt.x > 1 - EDGE || pt.y < EDGE || pt.y > 1 - EDGE);
    this.closing = gap < PINCH_CLOSE && !atEdge ? this.closing + 1 : 0;
    this.pinched = wasPinched ? gap < PINCH_OPEN : this.closing >= PINCH_FRAMES;

    const point = hand[INDEX_KNUCKLE];
    const target = {x: clamp((point.x - ZONE.left) / ZONE.size), y: clamp((point.y - ZONE.top) / ZONE.size)};
    this.cursor = this.cursor
      ? {x: this.cursor.x + (target.x - this.cursor.x) * FOLLOW, y: this.cursor.y + (target.y - this.cursor.y) * FOLLOW}
      : target;
    this.recent = [...this.recent.slice(-2), this.cursor];
    this.on.onMove(this.cursor.x, this.cursor.y);

    const centre = hand[MIDDLE_KNUCKLE];
    const speed = this.prev ? dist(centre, this.prev) / Math.max(0.001, (now - this.prev.t) / 1000) : 0;
    this.prev = {x: centre.x, y: centre.y, t: now};

    if (this.pinched && !wasPinched) {
      const at = this.recent[0];
      this.pinchAt = now;
      this.pinchFrom = point;
      this.pinchFar = 0;
      this.setHold(0, now);
      this.on.onPinchStart(at.x, at.y);
      return;
    }
    if (this.pinched) {
      this.pinchFar = Math.max(this.pinchFar, dist(point, this.pinchFrom));
      return;
    }
    if (wasPinched) this.on.onPinchEnd(now - this.pinchAt < TAP_MS && this.pinchFar < TAP_MOVE);

    // Shortcuts: 2 or 3 fingers held up, hand still.
    const count = speed < STILL_SPEED ? fingerShortcut(hand) : 0;
    this.setHold(count, now);
    if (!count) return;
    const progress = Math.min(1, (now - this.holdSince) / HOLD_MS);
    this.on.onCharge(this.holdFired ? 0 : count, this.holdFired ? 0 : progress);
    if (!this.holdFired && progress >= 1) {
      this.holdFired = true;
      this.on.onFingersHeld(count);
    }
  }

  private setHold(count: number, now: number) {
    if (count === this.holding) return;
    // Changing the fingers restarts the timer; lowering them re-arms the shortcut.
    this.holding = count;
    this.holdSince = now;
    if (!count) this.holdFired = false;
    this.on.onCharge(0, 0);
  }
}
