// Paid backup for 3D scans: TRELLIS run by fal (about 2 cents a scan, from prepaid credit).
// Only used when the free Hugging Face services can't build the model (usually because the
// free daily time is used up). The fal key arrives once in the address as #3dkey=... and is
// kept on this device only.

const STORAGE = 'jarvis.falKey';
const QUEUE = 'https://queue.fal.run/fal-ai/trellis';
const CHECK_EVERY_MS = 3000;
const GIVE_UP_AFTER_MS = 6 * 60 * 1000;

export function captureFalKey(params: URLSearchParams): boolean {
  const key = params.get('3dkey')?.replace(/\s+/g, '');
  if (!key) return false;
  localStorage.setItem(STORAGE, key);
  return true;
}

export function hasFalKey(): boolean {
  return Boolean(localStorage.getItem(STORAGE));
}

function toDataUrl(picture: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new Error('could not read the picture'));
    reader.readAsDataURL(picture);
  });
}

/** fal's own reason for a refusal, in its words. */
async function falReason(res: Response): Promise<string> {
  const said: unknown = await res
    .json()
    .then((j) => j?.detail)
    .catch(() => '');
  const text = typeof said === 'string' ? said : said ? JSON.stringify(said) : '';
  if (res.status === 401 || res.status === 403) return `fal did not accept your 3D key (${text || res.status})`;
  return text ? `fal said "${text.slice(0, 120)}"` : `fal said error ${res.status}`;
}

const wait = (ms: number) => new Promise((resolve) => window.setTimeout(resolve, ms));

/** Builds the 3D model (a .glb file) with fal's TRELLIS. */
export async function falTrellis(picture: Blob): Promise<Blob> {
  const key = localStorage.getItem(STORAGE)?.replace(/\s+/g, '');
  if (!key) throw new Error('no fal key');
  const auth = {Authorization: `Key ${key}`};
  const sent = await fetch(QUEUE, {
    method: 'POST',
    headers: {...auth, 'Content-Type': 'application/json'},
    body: JSON.stringify({image_url: await toDataUrl(picture), mesh_simplify: 0.95}),
  });
  if (!sent.ok) throw new Error(await falReason(sent));
  const job: unknown = await sent.json();
  const statusUrl = job && typeof job === 'object' && 'status_url' in job ? String(job.status_url) : '';
  const resultUrl = job && typeof job === 'object' && 'response_url' in job ? String(job.response_url) : '';
  if (!statusUrl || !resultUrl) throw new Error('fal did not start the job');

  const started = Date.now();
  for (;;) {
    await wait(CHECK_EVERY_MS);
    const check = await fetch(statusUrl, {headers: auth});
    if (!check.ok) throw new Error(await falReason(check));
    const status: unknown = (await check.json())?.status;
    if (status === 'COMPLETED') break;
    if (Date.now() - started > GIVE_UP_AFTER_MS) throw new Error('fal took too long');
  }

  const result = await fetch(resultUrl, {headers: auth});
  if (!result.ok) throw new Error(await falReason(result));
  const url: unknown = (await result.json())?.model_mesh?.url;
  if (typeof url !== 'string' || !url) throw new Error('fal sent no model file');
  const model = await fetch(url);
  if (!model.ok) throw new Error(`could not download the model from fal (error ${model.status})`);
  return model.blob();
}
