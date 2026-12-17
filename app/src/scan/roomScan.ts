// Room scans: 1 to 3 photos of a room (or any area) become ONE 3D environment.
// The photos are first blended into a single wide picture (see panorama.ts), then MoGe on fal
// turns that picture into one textured 3D mesh of the whole place: walls, floor, furniture and
// all, nothing cut out (see environment.ts). Jarvis (Gemini) names the room and guesses its size.
// "Add this to the scan" blends a new photo onto the right of that picture and rebuilds it.

import {askJson} from '../brain';
import {toBase64, type ObjectInfo} from './scanBrain';
import {hasFalKey} from './falTrellis';
import {buildEnvironment} from './environment';
import {saveScan, scanFile, updateScan, type ScanInfo} from './scanStore';
import {mergePhotos} from './panorama';
import type {BuildScreen, Built} from './buildScan';

/** A room scan holds at most this many pictures, including any added later. */
export const MAX_ROOM_PHOTOS = 3;
export const LIMIT_LINE = `Remember, sir, we can only add ${MAX_ROOM_PHOTOS} scans.`;

/** Names the area and guesses its size, for Jarvis to say. */
function lookAtRoom(photo: Blob, data: string): Promise<ObjectInfo> {
  return askJson<ObjectInfo>(
    [
      'The photo shows a room or area (it may be a wide panorama), taken through smart glasses, rebuilt as a 3D environment.',
      'Give "name": a short everyday description of the area with an article (e.g. "the fireplace corner of a living room"),',
      '"remark": one short, quietly witty spoken line about it (at most 15 words), and the area\'s rough size in inches as heightIn, widthIn, depthIn.',
    ].join(' '),
    [{inlineData: {mimeType: photo.type || 'image/jpeg', data}}, {text: 'What is this place?'}],
    {
      type: 'OBJECT',
      properties: {
        name: {type: 'STRING'},
        remark: {type: 'STRING'},
        heightIn: {type: 'NUMBER'},
        widthIn: {type: 'NUMBER'},
        depthIn: {type: 'NUMBER'},
      },
      required: ['name', 'remark', 'heightIn', 'widthIn', 'depthIn'],
    },
  );
}

/** Blends the photos, then builds the whole area as one 3D environment. */
async function buildArea(
  photos: Blob[],
  screen: BuildScreen,
  alive: () => boolean,
): Promise<{picture: Blob; model: Blob; found?: ObjectInfo} | null> {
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
  screen.status('Building the whole room as a 3D environment with MoGe on fal (about a minute)…');
  // Naming the room (Gemini) runs alongside; if Google is busy, the room is still built.
  const naming = toBase64(picture)
    .then((data) => lookAtRoom(picture, data))
    .catch(() => undefined);
  const model = await buildEnvironment(picture);
  const found = await naming;
  if (!alive()) return null;
  return {picture, model, found};
}

/** Builds and saves a room scan from 1–3 photos. Returns null if cancelled meanwhile. */
export async function buildRoom(photos: Blob[], screen: BuildScreen, alive: () => boolean): Promise<Built | null> {
  const area = await buildArea(photos, screen, alive);
  if (!area) return null;
  const found = area.found;
  screen.status('Saving…');
  const {info, cloudNote} = await saveScan(area.picture, area.model, 'MoGe 3D room (fal)', found, photos.length);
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
  const found = area.found;
  screen.status('Saving…');
  const service = /room/i.test(scan.info.service) ? scan.info.service : `${scan.info.service} + MoGe 3D room (fal)`;
  const sections = (scan.info.sections ?? 1) + 1;
  const {info, cloudNote} = await updateScan(
    {...scan.info, service, object: found, sections},
    area.model,
    area.picture,
  );
  if (!alive()) return null;
  return {info, model: area.model, found, cloudNote};
}
