// Turns one picture into a 3D model using free AI services on Hugging Face.
// Hugging Face gives each free account a few minutes of AI computer time a day, and each
// service books a set amount up front: TRELLIS 2 minutes, Stable Fast 3D 1 minute,
// TRELLIS.2 4 minutes (more than a free day's allowance, so it only works on a paid account).
// So they are tried cheapest-good-first: TRELLIS, then Stable Fast 3D, then TRELLIS.2.

import {getHfKey} from './hfKey';
import {falTrellis, hasFalKey} from './falTrellis';

export class ScanLimitReached extends Error {
  /** Hours until the free time comes back, when the service said. */
  hours?: number;
}

export type ScanStatus = (message: string) => void;

type HfToken = `hf_${string}`;

interface FileOut {
  url?: string;
  path?: string;
}

function asHfToken(key: string): HfToken | undefined {
  return key.startsWith('hf_') ? `hf_${key.slice(3)}` : undefined;
}

function friendly(service: string, err: unknown): Error {
  const text = err instanceof Error ? err.message : typeof err === 'object' ? JSON.stringify(err) : String(err);
  if (/quota|limit|exceeded/i.test(text)) {
    // e.g. "You have exceeded your ZeroGPU quota (120s requested vs. 85s left). Try again in 13:42:10."
    const e = new ScanLimitReached(`${service}: not enough free time left today`);
    const wait = /try again in (\d+):(\d+):(\d+)/i.exec(text);
    if (wait) e.hours = Number(wait[1]) + Number(wait[2]) / 60;
    return e;
  }
  return new Error(`${service}: ${text}`.slice(0, 160));
}

/** Picks one output, unwrapping a screen "update" (how Stable Fast 3D hands its file back). */
function firstOf(data: unknown, index: number): FileOut | null {
  const item: unknown = Array.isArray(data) ? data[index] : null;
  if (item && typeof item === 'object' && 'value' in item && '__type__' in item) {
    const value: unknown = item.value;
    return value && typeof value === 'object' ? value : null;
  }
  return item && typeof item === 'object' ? item : null;
}

/** The 3D model file in a reply, wherever the service put it (services reshuffle their outputs). */
function modelIn(data: unknown, usual: number): FileOut | null {
  const items = Array.isArray(data) ? data.map((_, i) => firstOf(data, i)) : [];
  const isModel = (f: FileOut | null) => /\.(glb|gltf|obj)(\?|$)/i.test(String(f?.url ?? ''));
  return items.find(isModel) ?? firstOf(data, usual);
}

async function fetchModel(file: FileOut | null, key: string): Promise<Blob> {
  const url = file?.url;
  if (!url) throw new Error('the service sent no model file');
  const res = await fetch(url, {headers: {Authorization: `Bearer ${key}`}});
  if (!res.ok) throw new Error(`could not download the model (error ${res.status})`);
  return res.blob();
}

type Service = {
  name: string;
  run: (picture: Blob, key: string, status: ScanStatus) => Promise<Blob>;
};

const SERVICES: Service[] = [
  {
    name: 'TRELLIS',
    run: async (picture, key, status) => {
      const {Client, handle_file} = await import('@gradio/client');
      const app = await Client.connect('trellis-community/TRELLIS', {token: asHfToken(key)});
      await app.predict('/start_session', {}).catch(() => {});
      // Squares the picture up around the subject (it uses the see-through background as the outline).
      const pre = await app.predict('/preprocess_image', {image: handle_file(picture)});
      status('Building the 3D shape (usually a minute or two)…');
      const out = await app.predict('/generate_and_extract_glb', {
        image: firstOf(pre.data, 0),
        multiimages: [],
        seed: 0,
        mesh_simplify: 0.95,
        texture_size: 1024,
      });
      return fetchModel(modelIn(out.data, 1), key);
    },
  },
  {
    name: 'Stable Fast 3D',
    run: async (picture, key, status) => {
      const {Client, handle_file} = await import('@gradio/client');
      const app = await Client.connect('stabilityai/stable-fast-3d', {token: asHfToken(key)});
      // Step 1 hands the picture over (and checks its background is already removed).
      const file = handle_file(picture);
      const check = await app.predict('/requires_bg_remove', {image: file, fr: 0.85});
      const button = Array.isArray(check.data) ? check.data[0] : null;
      const label = button && typeof button === 'object' && 'value' in button ? button.value : 'Run';
      // Step 2 presses the service's own button. Its "Remove Background" pass comes first when needed.
      const press = (name: unknown) => app.predict('/run_button', [name, file, null, 0.85, 'None', -1, 1024]);
      if (label !== 'Run') {
        status('Separating the subject from the background…');
        await press(label);
      }
      status('Building the 3D shape (usually under a minute)…');
      const out = await press('Run');
      return fetchModel(modelIn(out.data, 2), key);
    },
  },
  {
    name: 'TRELLIS.2',
    run: async (picture, key, status) => {
      const {Client, handle_file} = await import('@gradio/client');
      const app = await Client.connect('microsoft/TRELLIS.2', {token: asHfToken(key)});
      await app.predict('/start_session', {}).catch(() => {});
      const pre = await app.predict('/preprocess_image', {input: handle_file(picture)});
      status('Building the 3D shape (usually a minute or two)…');
      const out = await app.predict('/generate_glb', {
        image: firstOf(pre.data, 0),
        seed: 0,
        resolution: '512',
        decimation_target: 100000,
        texture_size: 1024,
      });
      return fetchModel(modelIn(out.data, 0), key);
    },
  },
];

/** Makes sure Hugging Face accepts the key (a wrong key is otherwise quietly treated as no key). */
async function checkKey(key: string): Promise<void> {
  let res: Response;
  try {
    res = await fetch('https://huggingface.co/api/whoami-v2', {headers: {Authorization: `Bearer ${key}`}});
  } catch {
    throw new Error('Could not reach Hugging Face. Check the internet connection.');
  }
  if (res.status === 401) {
    throw new Error('Hugging Face did not accept your key. Check it was copied in full (it starts with hf_).');
  }
}

/**
 * How flat a model is: its thinnest side divided by its longest (0 = a flat card, 1 = a cube).
 * Read from the model file's own size record, without loading the model.
 */
export async function flatness(model: Blob): Promise<number> {
  try {
    const bytes = new DataView(await model.arrayBuffer());
    const jsonLength = bytes.getUint32(12, true);
    const json = JSON.parse(new TextDecoder().decode(new Uint8Array(bytes.buffer, 20, jsonLength)));
    const lo = [Infinity, Infinity, Infinity];
    const hi = [-Infinity, -Infinity, -Infinity];
    for (const mesh of json.meshes ?? [])
      for (const part of mesh.primitives ?? []) {
        const acc = json.accessors?.[part.attributes?.POSITION];
        if (!acc?.min || !acc?.max) continue;
        for (let i = 0; i < 3; i++) {
          lo[i] = Math.min(lo[i], acc.min[i]);
          hi[i] = Math.max(hi[i], acc.max[i]);
        }
      }
    const sides = hi.map((h, i) => h - lo[i]).filter((d) => Number.isFinite(d));
    if (sides.length < 3) return 1;
    return Math.min(...sides) / (Math.max(...sides) || 1);
  } catch {
    return 1; // can't tell: assume it's fine
  }
}

/** Thinner than this (thinnest side under 18% of the longest) counts as a flat card, not a 3D model. */
const TOO_FLAT = 0.18;

type Attempt = {name: string; run: (picture: Blob, key: string, status: ScanStatus) => Promise<Blob>; paid?: boolean};

/**
 * Returns the 3D model (a .glb file) for the picture. Order: free TRELLIS (best at imagining
 * the back), then TRELLIS on fal (paid, about 2 cents, if you added a fal key), then the other
 * free services. A result that comes out flat is set aside and the next service is tried.
 */
export async function photoTo3d(picture: Blob, status: ScanStatus): Promise<{model: Blob; service: string}> {
  const key = getHfKey();
  if (!key) throw new Error('Scanning needs your free Hugging Face key. Add it to the app address as #hfkey=…');
  await checkKey(key);
  const [trellis, ...others] = SERVICES;
  const attempts: Attempt[] = [
    trellis,
    ...(hasFalKey() ? [{name: 'TRELLIS (fal)', run: (p: Blob) => falTrellis(p), paid: true}] : []),
    ...others,
  ];
  const problems: string[] = [];
  let allLimited = true;
  let hours: number | undefined;
  let flatOne: {model: Blob; service: string} | null = null;
  for (const service of attempts) {
    status(service.paid ? 'Building with TRELLIS on fal (about 2 cents)…' : `Sending to ${service.name}…`);
    try {
      const model = await service.run(picture, key, status);
      if ((await flatness(model)) >= TOO_FLAT) return {model, service: service.name};
      flatOne ??= {model, service: service.name};
      allLimited = false;
      problems.push(`${service.name}: came out flat`);
    } catch (err) {
      const e = service.paid
        ? new Error(`fal: ${err instanceof Error ? err.message : String(err)}`)
        : friendly(service.name, err);
      if (e instanceof ScanLimitReached) {
        if (e.hours !== undefined) hours = Math.min(hours ?? e.hours, e.hours);
      } else allLimited = false;
      problems.push(e.message);
    }
  }
  // Nothing better: a flat result is still better than none.
  if (flatOne) return flatOne;
  if (allLimited) {
    const back =
      hours !== undefined && hours >= 1
        ? `It comes back in about ${Math.round(hours)} hour${Math.round(hours) === 1 ? '' : 's'}.`
        : hours !== undefined && hours > 0
          ? 'It comes back within the hour.'
          : 'It comes back within a day.';
    throw new ScanLimitReached(`Today's free 3D building time on Hugging Face is used up, sir. ${back}`);
  }
  throw new Error(problems.join('; '));
}
