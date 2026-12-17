// Room scans: 1 to 3 photos of a room (or any area) become ONE 3D scene.
// The photos are first blended into a single wide picture (see panorama.ts). Jarvis (Gemini)
// picks out the main things in it, then fal's SAM 3D builds them all in one go, each as a full
// 3D object (the AI imagines the sides you can't see), laid out as they stand in the room.
// "Add this to the scan" blends a new photo onto the right of that picture and rebuilds the scene.

import {askJson} from '../brain';
import {toBase64, type ObjectInfo} from './scanBrain';
import {falFile, falRun, hasFalKey, toDataUrl} from './falTrellis';
import {saveScan, scanFile, updateScan, type ScanInfo} from './scanStore';
import {mergePhotos} from './panorama';
import type {BuildScreen, Built} from './buildScan';

/** A room scan holds at most this many pictures, including any added later. */
export const MAX_ROOM_PHOTOS = 3;
export const LIMIT_LINE = `Remember, sir, we can only add ${MAX_ROOM_PHOTOS} scans.`;
/** At most this many things are built in a room (each one costs a little on fal). */
const MAX_THINGS = 8;

interface Thing {
  label: string;
  /** [top, left, bottom, right], each 0–1000 across the photo. */
  box: number[];
}

interface RoomLook extends ObjectInfo {
  things: Thing[];
}

/** Names the area and picks out the main things in it, with where each one is. */
function lookAtRoom(photo: Blob, data: string): Promise<RoomLook> {
  return askJson<RoomLook>(
    [
      'The photo shows a room or area (it may be a wide panorama), taken through smart glasses, to be rebuilt as one 3D scene.',
      `List up to ${MAX_THINGS} main physical things to build in 3D (furniture, large decor, appliances, plants, people-sized objects), biggest first.`,
      'Skip walls, floors, ceilings, windows, screens showing pictures, and tiny clutter.',
      'For each give "label" and "box": [top, left, bottom, right] as whole numbers from 0 to 1000 across the photo.',
      'Also give "name": a short everyday description of the area with an article (e.g. "the fireplace corner of a living room"),',
      '"remark": one short, quietly witty spoken line about it (at most 15 words), and the area\'s rough size in inches as heightIn, widthIn, depthIn.',
    ].join(' '),
    [{inlineData: {mimeType: photo.type || 'image/jpeg', data}}, {text: 'What is in this room?'}],
    {
      type: 'OBJECT',
      properties: {
        name: {type: 'STRING'},
        remark: {type: 'STRING'},
        heightIn: {type: 'NUMBER'},
        widthIn: {type: 'NUMBER'},
        depthIn: {type: 'NUMBER'},
        things: {
          type: 'ARRAY',
          items: {
            type: 'OBJECT',
            properties: {label: {type: 'STRING'}, box: {type: 'ARRAY', items: {type: 'NUMBER'}}},
            required: ['label', 'box'],
          },
        },
      },
      required: ['name', 'remark', 'heightIn', 'widthIn', 'depthIn', 'things'],
    },
  );
}

/** Turns the 0–1000 boxes into pixel boxes for SAM 3D, dropping any that make no sense. */
export function pixelBoxes(things: Thing[], width: number, height: number) {
  return things
    .filter((t) => Array.isArray(t.box) && t.box.length === 4)
    .map((t) => t.box.map((v) => Math.min(1000, Math.max(0, v)) / 1000))
    .filter(([top, left, bottom, right]) => bottom - top > 0.03 && right - left > 0.03)
    .slice(0, MAX_THINGS)
    .map(([top, left, bottom, right], i) => ({
      object_id: i + 1,
      x_min: Math.round(left * width),
      y_min: Math.round(top * height),
      x_max: Math.round(right * width),
      y_max: Math.round(bottom * height),
    }));
}

/** One picture → one 3D scene (a .glb with every picked-out thing in place). */
async function buildScene(photo: Blob, look: RoomLook | null): Promise<Blob> {
  const bitmap = await createImageBitmap(photo);
  const boxes = pixelBoxes(look?.things ?? [], bitmap.width, bitmap.height);
  bitmap.close();
  const answer = await falRun('fal-ai/sam-3/3d-objects', {
    image_url: await toDataUrl(photo),
    ...(boxes.length ? {box_prompts: boxes} : {prompt: 'furniture'}),
  });
  return falFile(answer.model_glb);
}

/** Blends the photos, then builds the whole area as one 3D scene. */
async function buildArea(
  photos: Blob[],
  screen: BuildScreen,
  alive: () => boolean,
): Promise<{picture: Blob; model: Blob; look: RoomLook | null} | null> {
  if (!hasFalKey()) {
    throw new Error('Room scans are built by fal. Add your fal key to the Jarvis address as &3dkey=…');
  }
  if (photos.length > 1) {
    screen.preview(URL.createObjectURL(photos[photos.length - 1]), false);
    screen.status(`Blending the ${photos.length} pictures into one view of the room…`);
  }
  const {picture, blended} = await mergePhotos(photos);
  if (!alive()) return null;
  if (photos.length > 1 && !blended) screen.note('Could not blend the pictures, so they were set side by side.');
  screen.preview(URL.createObjectURL(picture), false);
  screen.status("Picking out what's in the room…");
  // If Google is too busy to pick things out, SAM 3D still builds the furniture it finds itself.
  const look = await lookAtRoom(picture, await toBase64(picture)).catch(() => {
    screen.note('Google was busy, so the 3D builder is finding the furniture on its own.');
    return null;
  });
  if (!alive()) return null;
  if (look?.things.length) screen.note(`Found: ${look.things.map((t) => t.label).join(', ')}.`);
  screen.status('Building the whole room in 3D with SAM 3D on fal (a minute or two)…');
  const model = await buildScene(picture, look);
  if (!alive()) return null;
  return {picture, model, look};
}

function sizeOf(look: RoomLook | null): ObjectInfo | undefined {
  if (!look) return undefined;
  const {name, remark, heightIn, widthIn, depthIn} = look;
  return {name, remark, heightIn, widthIn, depthIn};
}

/** Builds and saves a room scan from 1–3 photos. Returns null if cancelled meanwhile. */
export async function buildRoom(photos: Blob[], screen: BuildScreen, alive: () => boolean): Promise<Built | null> {
  const area = await buildArea(photos, screen, alive);
  if (!area) return null;
  const found = sizeOf(area.look);
  screen.status('Saving…');
  const {info, cloudNote} = await saveScan(area.picture, area.model, 'SAM 3D room (fal)', found, photos.length);
  return {info, model: area.model, found, cloudNote};
}

/**
 * Adds one more photo to a finished scan: it is blended onto the right of the scan's picture
 * and the whole room is rebuilt as one scene, saved in place. Returns null if cancelled.
 */
export async function addToRoom(
  scan: {info: ScanInfo; model: Blob; found: ObjectInfo | null},
  photo: Blob,
  screen: BuildScreen,
  alive: () => boolean,
): Promise<Built | null> {
  const before = await scanFile(scan.info.id, 'photo');
  const area = await buildArea(before && before.size ? [before, photo] : [photo], screen, alive);
  if (!area) return null;
  const found = sizeOf(area.look);
  screen.status('Saving…');
  const service = /room/i.test(scan.info.service) ? scan.info.service : `${scan.info.service} + SAM 3D room (fal)`;
  const sections = (scan.info.sections ?? 1) + 1;
  const {info, cloudNote} = await updateScan(
    {...scan.info, service, object: found, sections},
    area.model,
    area.picture,
  );
  if (!alive()) return null;
  return {info, model: area.model, found, cloudNote};
}
