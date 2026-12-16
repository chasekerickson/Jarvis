// Jarvis's voice: "George" (bm_george), the British voice of the Kokoro voice model,
// made online by DeepInfra. Pay-as-you-go: about $1 per million letters spoken, so a few dollars
// of credit lasts a very long time (and lines George has said before are replayed from this device).
// The DeepInfra key arrives once in the address as #voicekey=... and is kept on this device only.

import type {VoiceClip} from './voiceCache';

const VOICE = 'bm_george';
const STORAGE = 'jarvis.deepinfraKey';
const ENDPOINT = 'https://api.deepinfra.com/v1/inference/hexgrad/Kokoro-82M';

export type GeorgeState = 'no-key' | 'checking' | 'ready' | 'failed';

let state: GeorgeState = 'checking';
let note = '';
const listeners = new Set<() => void>();

function setState(next: GeorgeState, why = '') {
  state = next;
  note = why;
  listeners.forEach((l) => l());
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

/** Reads #voicekey=... (the DeepInfra key) from the address. True if one was there. */
export function captureVoiceKey(params: URLSearchParams): boolean {
  const key = params.get('voicekey')?.replace(/\s+/g, '');
  if (!key) return false;
  localStorage.setItem(STORAGE, key);
  return true;
}

function getVoiceKey(): string | null {
  return localStorage.getItem(STORAGE)?.replace(/\s+/g, '') || null;
}

/** Gets George ready (he just needs the key). Safe to call any time. */
export function prepareGeorge(): void {
  if (!getVoiceKey()) {
    setState('no-key', 'George needs your DeepInfra key (add &voicekey=… to the address).');
    return;
  }
  if (state !== 'ready' && state !== 'failed') setState('ready');
}

/** Turns DeepInfra's reply ("data:audio/mp3;base64,..." or plain base64) into sound bytes. */
async function audioBytes(audio: string): Promise<ArrayBuffer> {
  const url = audio.startsWith('data:') ? audio : `data:audio/mp3;base64,${audio}`;
  return (await fetch(url)).arrayBuffer();
}

/** George saying one sentence. Throws if George is not ready or does not answer. */
export async function georgeSays(text: string, ctx: AudioContext, signal: AbortSignal): Promise<VoiceClip> {
  const key = getVoiceKey();
  if (state !== 'ready' || !key) throw new Error('George is not ready');
  const res = await fetch(ENDPOINT, {
    method: 'POST',
    headers: {Authorization: `bearer ${key}`, 'Content-Type': 'application/json'},
    body: JSON.stringify({text, preset_voice: [VOICE], output_format: 'mp3', speed: 1}),
    signal,
  });
  if (res.status === 401 || res.status === 402 || res.status === 403) {
    const said: unknown = await res
      .json()
      .then((j) => j?.detail)
      .catch(() => '');
    const reason = typeof said === 'string' && said ? said : `error ${res.status}`;
    setState('failed', `George: DeepInfra said "${reason}" (${res.status}).`);
    throw new Error(`DeepInfra: ${reason}`);
  }
  if (!res.ok) throw new Error(`DeepInfra said error ${res.status}`);
  const audio: unknown = (await res.json())?.audio;
  if (typeof audio !== 'string' || !audio) throw new Error('George sent no sound');
  const sound = await ctx.decodeAudioData(await audioBytes(audio));
  const samples = sound.getChannelData(0);
  const pcm = new Int16Array(samples.length);
  for (let i = 0; i < samples.length; i++) pcm[i] = Math.max(-32768, Math.min(32767, Math.round(samples[i] * 32767)));
  return {pcm, rate: sound.sampleRate, source: 'george'};
}

/** True if George can speak now (picks up a key that arrived after start-up). */
export function georgeReady(): Promise<boolean> {
  if (state === 'no-key' || state === 'checking') prepareGeorge();
  return Promise.resolve(state === 'ready');
}
