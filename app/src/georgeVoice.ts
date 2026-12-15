// Jarvis's voice: "George", a British voice from the free Kokoro voice model.
// Kokoro's official online service is closed to apps, but its maker set it up so anyone can
// make their own free copy. Jarvis does that once, in your Hugging Face account, using your
// Hugging Face key: a private copy on Hugging Face's free basic computer (not the GPU, so it
// never touches your free scan time). After that, Jarvis just asks it for each line.
// A free copy goes to sleep after two days without use; Jarvis wakes it on start-up
// (that takes about a minute, and the built-in voice covers in the meantime).

import {getHfKey} from './scan/hfKey';
import type {VoiceClip} from './voiceCache';

const ORIGINAL = 'hexgrad/Kokoro-TTS';
const COPY_NAME = 'jarvis-george-voice';
const VOICE = 'bm_george';
/** How often to check on the copy while it is being built or woken. */
const CHECK_EVERY_MS = 20000;
/** Building the copy the first time can take a good few minutes. */
const GIVE_UP_AFTER_MS = 30 * 60 * 1000;

export type GeorgeState = 'no-key' | 'checking' | 'setting-up' | 'waking' | 'ready' | 'failed';

let state: GeorgeState = 'checking';
let note = '';
let spaceId = '';
const listeners = new Set<() => void>();

function setState(next: GeorgeState, why = '') {
  state = next;
  note = why;
  listeners.forEach(l => l());
}

export function georgeState(): GeorgeState {
  return state;
}

/** A short line for the screen while George is not available (empty when all is well). */
export function georgeNote(): string {
  return note;
}

export function watchGeorge(onChange: () => void): () => void {
  listeners.add(onChange);
  return () => listeners.delete(onChange);
}

type HfToken = `hf_${string}`;
function asHfToken(key: string): HfToken | undefined {
  return key.startsWith('hf_') ? `hf_${key.slice(3)}` : undefined;
}

function hub(path: string, key: string, body?: object): Promise<Response> {
  return fetch(`https://huggingface.co${path}`, {
    method: body ? 'POST' : 'GET',
    headers: {Authorization: `Bearer ${key}`, ...(body ? {'Content-Type': 'application/json'} : {})},
    body: body ? JSON.stringify(body) : undefined,
  });
}

/** One look at the copy: makes it if missing, wakes it if asleep. True once it is running. */
async function checkCopy(key: string): Promise<boolean> {
  if (!spaceId) {
    const who = await hub('/api/whoami-v2', key);
    if (who.status === 401) {
      setState('failed', 'George: Hugging Face did not accept your key.');
      return true; // stop checking
    }
    const name: unknown = (await who.json())?.name;
    if (typeof name !== 'string') throw new Error('no account name');
    spaceId = `${name}/${COPY_NAME}`;
  }
  const res = await hub(`/api/spaces/${spaceId}/runtime`, key);
  if (res.status === 404) {
    // First time: make Jarvis's own private copy, on the free basic computer.
    const made = await hub(`/api/spaces/${ORIGINAL}/duplicate`, key, {
      repository: spaceId,
      private: true,
      hardware: 'cpu-basic',
    });
    if (made.status === 401 || made.status === 403) {
      setState(
        'failed',
        'George needs a Hugging Face key with "Write" access to set himself up. Make a new key with Write ticked.',
      );
      return true;
    }
    if (!made.ok && made.status !== 409) throw new Error(`could not make the copy (error ${made.status})`);
    setState('setting-up', 'Setting up George on Hugging Face (first time only, about 5–10 minutes)…');
    return false;
  }
  if (!res.ok) throw new Error(`Hugging Face said error ${res.status}`);
  const stage: unknown = (await res.json())?.stage;
  if (stage === 'RUNNING') {
    setState('ready');
    return true;
  }
  if (stage === 'SLEEPING' || stage === 'PAUSED' || stage === 'STOPPED') {
    await hub(`/api/spaces/${spaceId}/restart`, key, {});
    setState('waking', 'Waking George up (about a minute)…');
    return false;
  }
  if (typeof stage === 'string' && /ERROR/.test(stage)) {
    setState('failed', `George's copy on Hugging Face reports a problem (${stage.toLowerCase()}).`);
    return true;
  }
  if (state !== 'setting-up') setState('waking', 'Getting George ready…');
  return false;
}

let preparing = false;

/** Gets George ready in the background (makes or wakes the copy). Safe to call any time. */
export function prepareGeorge(): void {
  const key = getHfKey();
  if (!key) {
    setState('no-key', 'George needs your Hugging Face key (add #hfkey=… to the address).');
    return;
  }
  if (preparing || state === 'ready') return;
  preparing = true;
  setState('checking');
  const started = Date.now();
  const tick = async () => {
    let done = false;
    try {
      done = await checkCopy(key);
    } catch (err) {
      note =
        err instanceof TypeError
          ? 'George: could not reach Hugging Face just now. Jarvis will keep trying.'
          : `George: ${err instanceof Error ? err.message : err}`;
    }
    if (done || Date.now() - started > GIVE_UP_AFTER_MS) {
      preparing = false;
      if (!done) setState('failed', 'George took too long to get ready. Jarvis will try again next time.');
      return;
    }
    window.setTimeout(() => void tick(), CHECK_EVERY_MS);
  };
  void tick();
}

type GradioClient = Awaited<ReturnType<typeof import('@gradio/client').Client.connect>>;
let client: Promise<GradioClient> | null = null;

/** George saying one sentence. Throws if George is not ready or does not answer. */
export async function georgeSays(text: string, ctx: AudioContext, signal: AbortSignal): Promise<VoiceClip> {
  const key = getHfKey();
  if (state !== 'ready' || !key) throw new Error('George is not ready');
  if (!client) {
    client = import('@gradio/client').then(({Client}) => Client.connect(spaceId, {token: asHfToken(key)}));
    client.catch(() => (client = null));
  }
  const app = await client;
  const aborted = new Promise<never>((_, reject) =>
    signal.addEventListener('abort', () => reject(new Error('stopped')), {once: true}),
  );
  const out = await Promise.race([app.predict('/predict', {text, voice: VOICE, speed: 1}), aborted]);
  const file: unknown = Array.isArray(out.data) ? out.data[0] : null;
  const url = file && typeof file === 'object' && 'url' in file ? file.url : null;
  if (typeof url !== 'string') throw new Error('George sent no sound');
  const res = await fetch(url, {headers: {Authorization: `Bearer ${key}`}, signal});
  if (!res.ok) throw new Error(`could not fetch George's line (error ${res.status})`);
  const audio = await ctx.decodeAudioData(await res.arrayBuffer());
  const samples = audio.getChannelData(0);
  const pcm = new Int16Array(samples.length);
  for (let i = 0; i < samples.length; i++) pcm[i] = Math.max(-32768, Math.min(32767, Math.round(samples[i] * 32767)));
  return {pcm, rate: audio.sampleRate, source: 'george'};
}

/** Waits (up to maxMs) while George's status is still being checked. True if he is ready. */
export function georgeReady(maxMs: number): Promise<boolean> {
  if (state === 'ready') return Promise.resolve(true);
  if (state === 'no-key' && getHfKey()) prepareGeorge(); // the key arrived after start-up
  if (state !== 'checking') return Promise.resolve(false);
  return new Promise(resolve => {
    const done = () => {
      if (state === 'checking') return;
      window.clearTimeout(timer);
      listeners.delete(done);
      resolve(state === 'ready');
    };
    const timer = window.setTimeout(() => {
      listeners.delete(done);
      resolve(state === 'ready');
    }, maxMs);
    listeners.add(done);
  });
}
