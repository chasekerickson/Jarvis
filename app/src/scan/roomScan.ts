// Room scans: 1 to 3 photos of parts of a room (or any area) become one 3D scene.
// For each photo, Jarvis (Gemini) picks out the main things in it, then fal's SAM 3D builds each
// one as a full 3D object (the AI imagines the sides you can't see) and lays them out as they
// stand in the photo. With more than one photo, the sections are set side by side, in the order
// they were taken, angled slightly towards you like a panorama.

import * as THREE from 'three';
import {GLTFLoader} from 'three/examples/jsm/loaders/GLTFLoader.js';
import {GLTFExporter} from 'three/examples/jsm/exporters/GLTFExporter.js';
import {askJson} from '../brain';
import {toBase64, type ObjectInfo} from './scanBrain';
import {falFile, falRun, hasFalKey, toDataUrl} from './falTrellis';
import {saveScan} from './scanStore';
import type {BuildScreen, Built} from './buildScan';

export const MAX_ROOM_PHOTOS = 3;
/** At most this many things are built from each photo (each one costs a little on fal). */
const MAX_THINGS = 6;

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
      'The photo shows part of a room or area, taken through smart glasses, to be rebuilt as a 3D scene.',
      `List up to ${MAX_THINGS} main physical things to build in 3D (furniture, large decor, appliances, plants, people-sized objects), biggest first.`,
      'Skip walls, floors, ceilings, windows, screens showing pictures, and tiny clutter.',
      'For each give "label" and "box": [top, left, bottom, right] as whole numbers from 0 to 1000 across the photo.',
      'Also give "name": a short everyday description of the area with an article (e.g. "the fireplace corner of a living room"),',
      '"remark": one short, quietly witty spoken line about it (at most 15 words), and the area\'s rough size in inches as heightIn, widthIn, depthIn.',
    ].join(' '),
    [{inlineData: {mimeType: photo.type || 'image/jpeg', data}}, {text: 'What is in this part of the room?'}],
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

/** One photo → one 3D section (a .glb with every picked-out thing in place). */
async function buildSection(photo: Blob, look: RoomLook): Promise<Blob> {
  const bitmap = await createImageBitmap(photo);
  const boxes = pixelBoxes(look.things, bitmap.width, bitmap.height);
  bitmap.close();
  const answer = await falRun('fal-ai/sam-3/3d-objects', {
    image_url: await toDataUrl(photo),
    ...(boxes.length ? {box_prompts: boxes} : {prompt: 'furniture'}),
  });
  return falFile(answer.model_glb);
}

/** Sets the sections side by side (each scaled to the same width) and makes them one file. */
async function joinSections(sections: Blob[]): Promise<Blob> {
  if (sections.length === 1) return sections[0];
  const scene = new THREE.Scene();
  const loader = new GLTFLoader();
  const middle = (sections.length - 1) / 2;
  for (let i = 0; i < sections.length; i++) {
    const part = (await loader.parseAsync(await sections[i].arrayBuffer(), '')).scene;
    const box = new THREE.Box3().setFromObject(part);
    const size = box.getSize(new THREE.Vector3());
    const holder = new THREE.Group();
    part.position.sub(box.getCenter(new THREE.Vector3()));
    holder.add(part);
    holder.scale.setScalar(2 / (Math.max(size.x, size.z) || 1));
    // Like turning your head: the outer sections are angled in towards the middle.
    const turn = (middle - i) * 0.35;
    holder.rotation.y = turn;
    holder.position.set((i - middle) * 2.1, 0, Math.abs(i - middle) * 0.45);
    scene.add(holder);
  }
  const glb = await new GLTFExporter().parseAsync(scene, {binary: true});
  if (!(glb instanceof ArrayBuffer)) throw new Error('could not join the room sections');
  return new Blob([glb], {type: 'model/gltf-binary'});
}

/** Builds and saves a room scan from 1–3 photos. Returns null if cancelled meanwhile. */
export async function buildRoom(photos: Blob[], screen: BuildScreen, alive: () => boolean): Promise<Built | null> {
  if (!hasFalKey()) {
    throw new Error('Room scans are built by fal. Add your fal key to the Jarvis address as &3dkey=…');
  }
  const sections: Blob[] = [];
  let first: RoomLook | null = null;
  for (let i = 0; i < photos.length; i++) {
    const of = photos.length > 1 ? ` (section ${i + 1} of ${photos.length})` : '';
    screen.preview(URL.createObjectURL(photos[i]), false);
    screen.status(`Picking out what's in the room${of}…`);
    const look = await lookAtRoom(photos[i], await toBase64(photos[i]));
    if (!alive()) return null;
    first ??= look;
    screen.note(look.things.length ? `Found: ${look.things.map((t) => t.label).join(', ')}.` : '');
    screen.status(`Building it in 3D with SAM 3D on fal${of} (a minute or two)…`);
    sections.push(await buildSection(photos[i], look));
    if (!alive()) return null;
  }
  screen.status('Putting the room together…');
  const model = await joinSections(sections);
  const found: ObjectInfo | undefined = first
    ? {
        name: first.name,
        remark: first.remark,
        heightIn: first.heightIn,
        widthIn: first.widthIn,
        depthIn: first.depthIn,
      }
    : undefined;
  screen.status('Saving…');
  const {info, cloudNote} = await saveScan(photos[0], model, 'SAM 3D room (fal)', found);
  return {info, model, found, cloudNote};
}
