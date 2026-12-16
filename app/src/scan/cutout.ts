// Separates the person or object being scanned from everything behind it, so only
// that subject becomes the 3D model. Gemini traces the subject's outline (a "mask");
// the glasses then cut it out and send a picture with a see-through background.
// If the outline can't be had, the photo is cropped to the subject instead and the
// 3D service removes the background itself.

import {askGeminiText} from '../brain';
import {toBase64} from './scanBrain';
import {cleanMask} from './maskClean';

/**
 * The Gemini 2.5 models that traced exact outlines were retired; the current fast
 * models give the subject's box, so the photo is usually cropped to it instead.
 */
const OUTLINE_MODELS = ['gemini-3.5-flash-lite', 'gemini-flash-lite-latest'];
const WAIT_MS = 45000;
/** Room left around the subject, as a share of its size. */
const MARGIN = 0.08;

export interface Subject {
  /** The picture to turn into 3D. */
  image: Blob;
  /** "cut": background removed here; "crop": cropped to the subject only. */
  kind: 'cut' | 'crop';
}

interface Traced {
  box_2d?: number[];
  mask?: string;
}

const ASK = [
  'Give the segmentation mask for the single main subject of this photo: the one person or object the wearer is',
  'looking at (usually nearest the centre). Include all of it, such as its stand, legs, handles or attached parts,',
  'and nothing behind it. Output a JSON list with one entry containing "box_2d", "mask" and "label".',
].join(' ');

/** Reads Gemini's answer (a JSON list, sometimes wrapped in ``` marks). */
export function readTraced(text: string): Traced | null {
  const json = text.replace(/^[^[{]*/, '').replace(/[^\]}]*$/, '');
  let parsed: unknown;
  try {
    parsed = JSON.parse(json);
  } catch {
    return null;
  }
  const list: unknown[] = Array.isArray(parsed) ? parsed : [parsed];
  for (const item of list) {
    if (!item || typeof item !== 'object') continue;
    const box = (item as Traced).box_2d;
    if (Array.isArray(box) && box.length === 4 && box.every((n) => typeof n === 'number')) {
      const mask = (item as Traced).mask;
      return {box_2d: box, mask: typeof mask === 'string' ? mask : undefined};
    }
  }
  return null;
}

async function blobFromDataUrl(url: string): Promise<Blob> {
  const data = url.includes(',') ? url.slice(url.indexOf(',') + 1) : url;
  const bytes = Uint8Array.from(atob(data), (c) => c.charCodeAt(0));
  return new Blob([bytes], {type: 'image/png'});
}

function canvasBlob(canvas: HTMLCanvasElement, type: string): Promise<Blob> {
  return new Promise((resolve, reject) =>
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('could not save the picture'))), type, 0.92),
  );
}

/**
 * Builds the subject picture from the photo and Gemini's outline.
 * Box numbers run 0–1000 as [top, left, bottom, right]; the mask is a greyscale PNG covering the box.
 */
export async function makeSubject(photo: Blob, traced: Traced): Promise<Subject | null> {
  const box = traced.box_2d;
  if (!box) return null;
  const img = await createImageBitmap(photo);
  const W = img.width;
  const H = img.height;
  const top = Math.max(0, Math.min(box[0], box[2]) / 1000) * H;
  const left = Math.max(0, Math.min(box[1], box[3]) / 1000) * W;
  const bottom = Math.min(1, Math.max(box[0], box[2]) / 1000) * H;
  const right = Math.min(1, Math.max(box[1], box[3]) / 1000) * W;
  const bw = right - left;
  const bh = bottom - top;
  // Ignore a box that is tiny (a mistake) or the whole picture (nothing to separate).
  if (bw < W * 0.05 || bh < H * 0.05 || (bw > W * 0.97 && bh > H * 0.97)) return null;

  const pad = Math.max(bw, bh) * MARGIN;
  const cx = Math.max(0, Math.floor(left - pad));
  const cy = Math.max(0, Math.floor(top - pad));
  const cw = Math.min(W, Math.ceil(right + pad)) - cx;
  const ch = Math.min(H, Math.ceil(bottom + pad)) - cy;

  const out = document.createElement('canvas');
  out.width = cw;
  out.height = ch;
  const ctx = out.getContext('2d', {willReadFrequently: true});
  if (!ctx) return null;
  ctx.drawImage(img, cx, cy, cw, ch, 0, 0, cw, ch);

  if (traced.mask) {
    try {
      const maskImg = await createImageBitmap(await blobFromDataUrl(traced.mask));
      const m = document.createElement('canvas');
      m.width = cw;
      m.height = ch;
      const mctx = m.getContext('2d', {willReadFrequently: true});
      if (mctx) {
        mctx.drawImage(maskImg, left - cx, top - cy, bw, bh);
        const maskPx = mctx.getImageData(0, 0, cw, ch).data;
        const pic = ctx.getImageData(0, 0, cw, ch);
        const alpha = new Uint8Array(cw * ch);
        for (let i = 0; i < alpha.length; i++) {
          // Soft edge: fully clear below 90, fully solid above 165.
          const v = maskPx[i * 4 + 3] === 0 ? 0 : maskPx[i * 4];
          alpha[i] = Math.max(0, Math.min(255, ((v - 90) / 75) * 255));
        }
        const kept = cleanMask(alpha, cw, ch);
        for (let i = 0; i < alpha.length; i++) {
          pic.data[i * 4 + 3] = alpha[i];
          // Background pixels also turn plain grey, so nothing of it could show even if a service ignored the see-through part.
          if (alpha[i] === 0) pic.data.fill(128, i * 4, i * 4 + 3);
        }
        // Only trust an outline that covers a fair part of its box, but not the whole picture.
        if (kept > bw * bh * 0.08 && kept < cw * ch * 0.9) {
          ctx.putImageData(pic, 0, 0);
          return {image: await canvasBlob(out, 'image/png'), kind: 'cut'};
        }
      }
    } catch {
      /* fall through to a plain crop */
    }
  }
  return {image: await canvasBlob(out, 'image/jpeg'), kind: 'crop'};
}

async function traceWith(photo: Blob, model: string, signal: AbortSignal): Promise<Subject | null> {
  const text = await askGeminiText(
    {
      contents: [
        {
          role: 'user',
          parts: [{inlineData: {mimeType: photo.type || 'image/jpeg', data: await toBase64(photo)}}, {text: ASK}],
        },
      ],
      generationConfig: {responseMimeType: 'application/json'},
    },
    [model],
    signal,
  );
  const traced = readTraced(text);
  return traced ? makeSubject(photo, traced) : null;
}

/**
 * Returns the subject on its own: cut out if possible (each outline model gets a try),
 * else cropped to it, else null to use the whole photo. Never throws.
 */
export async function cutOut(photo: Blob): Promise<Subject | null> {
  const stop = new AbortController();
  const timer = window.setTimeout(() => stop.abort(), WAIT_MS);
  let crop: Subject | null = null;
  try {
    for (const model of OUTLINE_MODELS) {
      if (stop.signal.aborted) break;
      try {
        const subject = await traceWith(photo, model, stop.signal);
        if (subject?.kind === 'cut') return subject;
        crop ??= subject;
      } catch {
        /* try the next model */
      }
    }
    return crop;
  } finally {
    window.clearTimeout(timer);
  }
}
