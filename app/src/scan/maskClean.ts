// Tidies the subject's outline before it is cut out:
// - keeps the main shape (and any other big piece, such as a stand's leg seen through a gap),
//   and clears stray specks of background the outline picked up by mistake;
// - fills pinholes inside the subject (real gaps, like between a stand's legs, are bigger and stay open).

/** A second piece is kept if it is at least this share of the main shape. */
const KEEP_PIECE = 0.2;
/** Holes smaller than this share of the subject are filled in. */
const FILL_HOLE = 0.01;

/** Groups touching pixels (up, down, left, right) where inside[i] is true. Returns a label per pixel (0 = none). */
function label(inside: Uint8Array, w: number, h: number): {labels: Int32Array; sizes: number[]; edge: boolean[]} {
  const labels = new Int32Array(w * h);
  const sizes = [0];
  const edge = [false];
  const stack: number[] = [];
  for (let start = 0; start < inside.length; start++) {
    if (!inside[start] || labels[start]) continue;
    const id = sizes.length;
    let size = 0;
    let touchesEdge = false;
    labels[start] = id;
    stack.push(start);
    while (stack.length) {
      const i = stack.pop() ?? 0;
      size++;
      const x = i % w;
      const y = (i - x) / w;
      if (x === 0 || y === 0 || x === w - 1 || y === h - 1) touchesEdge = true;
      const next = [x > 0 ? i - 1 : -1, x < w - 1 ? i + 1 : -1, y > 0 ? i - w : -1, y < h - 1 ? i + w : -1];
      for (const j of next) {
        if (j >= 0 && inside[j] && !labels[j]) {
          labels[j] = id;
          stack.push(j);
        }
      }
    }
    sizes.push(size);
    edge.push(touchesEdge);
  }
  return {labels, sizes, edge};
}

/**
 * Cleans the outline in place. alpha holds one value 0–255 per pixel (255 = subject).
 * Returns how many pixels are subject afterwards.
 */
export function cleanMask(alpha: Uint8Array, w: number, h: number): number {
  const solid = new Uint8Array(alpha.length);
  for (let i = 0; i < alpha.length; i++) solid[i] = alpha[i] > 127 ? 1 : 0;

  // 1. Keep the main shape and any big piece; clear the specks.
  const pieces = label(solid, w, h);
  const biggest = Math.max(0, ...pieces.sizes.slice(1));
  if (!biggest) return 0;
  const keep = pieces.sizes.map((size, id) => id > 0 && size >= biggest * KEEP_PIECE);
  let kept = 0;
  for (let i = 0; i < alpha.length; i++) {
    if (alpha[i] === 0) continue;
    // A soft edge pixel belongs with the nearest solid piece; one beside nothing kept is cleared.
    const id = pieces.labels[i];
    if (id ? !keep[id] : !nearKept(pieces.labels, keep, i, w, h)) alpha[i] = 0;
    if (alpha[i] > 127) kept++;
  }

  // 2. Fill pinholes: empty patches enclosed by the subject (not reaching the picture's edge) and small.
  const empty = new Uint8Array(alpha.length);
  for (let i = 0; i < alpha.length; i++) empty[i] = alpha[i] > 127 ? 0 : 1;
  const holes = label(empty, w, h);
  for (let i = 0; i < alpha.length; i++) {
    const id = holes.labels[i];
    if (id && !holes.edge[id] && holes.sizes[id] < kept * FILL_HOLE) {
      alpha[i] = 255;
      kept++;
    }
  }
  return kept;
}

function nearKept(labels: Int32Array, keep: boolean[], i: number, w: number, h: number): boolean {
  const x = i % w;
  const y = (i - x) / w;
  for (let dy = -2; dy <= 2; dy++) {
    for (let dx = -2; dx <= 2; dx++) {
      const nx = x + dx;
      const ny = y + dy;
      if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
      if (keep[labels[ny * w + nx]]) return true;
    }
  }
  return false;
}
