// Turns one photo into a 3D model using free AI services on Hugging Face.
// Tried in order: Microsoft TRELLIS.2 (best), TRELLIS (community copy), Stable Fast 3D.
// Each run uses a little of your free daily Hugging Face allowance (roughly 3 scans a day).

import {getHfKey} from './hfKey';

export class ScanLimitReached extends Error {}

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
  if (/quota|limit|exceeded/i.test(text)) return new ScanLimitReached(`${service}: today's free scans are used up`);
  return new Error(`${service}: ${text}`.slice(0, 160));
}

async function fetchModel(file: FileOut, key: string): Promise<Blob> {
  const url = file?.url;
  if (!url) throw new Error('the service sent no model file');
  const res = await fetch(url, {headers: {Authorization: `Bearer ${key}`}});
  if (!res.ok) throw new Error(`could not download the model (error ${res.status})`);
  return res.blob();
}

type Service = {
  name: string;
  run: (photo: Blob, key: string, status: ScanStatus) => Promise<Blob>;
};

const SERVICES: Service[] = [
  {
    name: 'TRELLIS.2',
    run: async (photo, key, status) => {
      const {Client, handle_file} = await import('@gradio/client');
      const app = await Client.connect('microsoft/TRELLIS.2', {
        token: asHfToken(key),
      });
      await app.predict('/start_session', {}).catch(() => {});
      status('Cutting the object out of the photo…');
      const pre = await app.predict('/preprocess_image', {
        input: handle_file(photo),
      });
      status('Building the 3D shape (usually a minute or two)…');
      const out = await app.predict('/generate_glb', {
        image: Array.isArray(pre.data) ? pre.data[0] : null,
        seed: 0,
        resolution: '512',
        decimation_target: 100000,
        texture_size: 1024,
      });
      return fetchModel(Array.isArray(out.data) ? out.data[0] : null, key);
    },
  },
  {
    name: 'TRELLIS',
    run: async (photo, key, status) => {
      const {Client, handle_file} = await import('@gradio/client');
      const app = await Client.connect('trellis-community/TRELLIS', {
        token: asHfToken(key),
      });
      await app.predict('/start_session', {}).catch(() => {});
      status('Building the 3D shape (usually a minute or two)…');
      const out = await app.predict('/generate_and_extract_glb', {
        image: handle_file(photo),
        multiimages: [],
        seed: 0,
        mesh_simplify: 0.95,
        texture_size: 1024,
      });
      return fetchModel(Array.isArray(out.data) ? out.data[1] : null, key);
    },
  },
  {
    name: 'Stable Fast 3D',
    run: async (photo, key, status) => {
      const {Client, handle_file} = await import('@gradio/client');
      const app = await Client.connect('stabilityai/stable-fast-3d', {
        token: asHfToken(key),
      });
      status('Building the 3D shape (usually a minute or two)…');
      const out = await app.predict('/run_button', {
        input_image: handle_file(photo),
        foreground_ratio: 0.85,
        remesh_option: 'None',
        vertex_count: -1,
        texture_size: 1024,
      });
      return fetchModel(Array.isArray(out.data) ? out.data[1] : null, key);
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

/** Returns the 3D model (a .glb file) for the photo, trying each free service in turn. */
export async function photoTo3d(photo: Blob, status: ScanStatus): Promise<{model: Blob; service: string}> {
  const key = getHfKey();
  if (!key) throw new Error('Scanning needs your free Hugging Face key. Add it to the app address as #hfkey=…');
  await checkKey(key);
  const problems: string[] = [];
  let allLimited = true;
  for (const service of SERVICES) {
    status(`Sending to ${service.name}…`);
    try {
      return {
        model: await service.run(photo, key, status),
        service: service.name,
      };
    } catch (err) {
      const e = friendly(service.name, err);
      if (!(e instanceof ScanLimitReached)) allLimited = false;
      problems.push(e.message);
    }
  }
  if (allLimited) throw new ScanLimitReached("Today's free scans are used up, sir. They refresh within a day.");
  throw new Error(problems.join('; '));
}
