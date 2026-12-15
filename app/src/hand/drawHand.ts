// Draws your hand (faint blue lines and dots) and the hand cursor on an overlay canvas,
// so you can see Jarvis is following you.

import type {HandPoints} from './handTracking';

/** Lines between the hand's points. */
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

export interface CursorDrawing {
  x: number;
  y: number;
  pinched: boolean;
  /** Shortcut progress ring, 0..1 (0 = none). */
  charge: number;
}

export function drawHand(
  canvas: HTMLCanvasElement | null,
  hand: HandPoints | null,
  pinched: boolean,
  cursor: CursorDrawing | null = null,
) {
  const ctx = canvas?.getContext('2d');
  if (!canvas || !ctx) return;
  const w = (canvas.width = canvas.clientWidth);
  const h = (canvas.height = canvas.clientHeight);
  ctx.clearRect(0, 0, w, h);
  if (!hand) return;
  const colour = getComputedStyle(canvas).color;
  ctx.strokeStyle = colour;
  ctx.fillStyle = colour;
  // With a cursor on screen the hand itself stays very faint, so it doesn't get in the way.
  ctx.globalAlpha = cursor ? 0.18 : 0.55;
  ctx.lineWidth = 2;
  ctx.beginPath();
  for (const [a, b] of BONES) {
    ctx.moveTo(hand[a].x * w, hand[a].y * h);
    ctx.lineTo(hand[b].x * w, hand[b].y * h);
  }
  ctx.stroke();
  ctx.globalAlpha = cursor ? 0.3 : 0.9;
  for (const tip of [4, 8, 12, 16, 20]) {
    ctx.beginPath();
    ctx.arc(hand[tip].x * w, hand[tip].y * h, pinched && (tip === 4 || tip === 8) ? 9 : 5, 0, Math.PI * 2);
    ctx.fill();
  }
  if (!cursor) return;
  const cx = cursor.x * w;
  const cy = cursor.y * h;
  ctx.globalAlpha = 1;
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.arc(cx, cy, cursor.pinched ? 9 : 14, 0, Math.PI * 2);
  if (cursor.pinched) ctx.fill();
  else ctx.stroke();
  if (cursor.charge > 0) {
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.arc(cx, cy, 22, -Math.PI / 2, -Math.PI / 2 + cursor.charge * Math.PI * 2);
    ctx.stroke();
  }
}
