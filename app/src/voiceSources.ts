// Where Jarvis's natural British voice comes from, in order:
//   0. Google Cloud Text-to-Speech (cloudVoice.ts), when a Cloud voice key has been added.
// Then, all on the free Gemini key:
//   1. Every Gemini text-to-speech model the key can use. Each has its own free allowance,
//      so when one runs out the next takes over. A model that hit its limit is rested until
//      Google says it is available again.
//   2. Gemini "Live" voice: the same Charon voice through Google's real-time voice service,
//      which has its own, separate free allowance.
//   3. Lines Jarvis has already said are kept on this device (up to MAX_SAVED_LINES), so
//      saying them again costs nothing.
// If all of these are used up, voice.ts falls back to the built-in robotic voice.

import {getKey} from './brain';
import {fromCloud} from './cloudVoice';

const API = 'https://generativelanguage.googleapis.com/v1beta';
const LIVE_URL = 'wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContent';
const MODELS_STORAGE = 'jarvis.voiceModels';
const REST_STORAGE = 'jarvis.voiceRest';
const MODELS_REFRESH_MS = 24 * 60 * 60 * 1000;
const DEFAULT_TTS = ['gemini-2.5-flash-preview-tts', 'gemini-2.5-pro-preview-tts'];
const DEFAULT_LIVE = ['gemini-2.5-flash-native-audio-preview-09-2025', 'gemini-live-2.5-flash-preview'];

export class LimitReached extends Error {}

export interface VoiceClip {
  pcm: Int16Array; // 16-bit mono samples
  rate: number;
  source: 'cloud' | 'tts' | 'live' | 'saved' | 'device';
}

// ---------- Which models this key can use ----------

interface ModelLists {
  tts: string[];
  live: string[];
  checked: number;
}

async function voiceModels(key: string, signal: AbortSignal): Promise<ModelLists> {
  try {
    const saved: ModelLists = JSON.parse(localStorage.getItem(MODELS_STORAGE) ?? 'null');
    if (saved && Date.now() - saved.checked < MODELS_REFRESH_MS && saved.tts.length + saved.live.length) return saved;
  } catch {
    /* re-check below */
  }
  const lists: ModelLists = {tts: [], live: [], checked: Date.now()};
  try {
    const res = await fetch(`${API}/models?pageSize=1000`, {headers: {'x-goog-api-key': key}, signal});
    if (res.ok) {
      const data = await res.json();
      for (const m of data?.models ?? []) {
        const name = String(m?.name ?? '').replace(/^models\//, '');
        const methods: string[] = m?.supportedGenerationMethods ?? [];
        if (/tts/i.test(name)) lists.tts.push(name);
        else if (methods.includes('bidiGenerateContent') && /audio|live/i.test(name)) lists.live.push(name);
      }
    }
  } catch (err) {
    if (signal.aborted) throw err;
  }
  // Cheapest and fastest first: flash before pro, newest first.
  const score = (n: string) => (/flash/i.test(n) ? 0 : 10) + (/lite/i.test(n) ? 2 : 0) + (/pro/i.test(n) ? 5 : 0);
  const rank = (names: string[]) => names.sort((a, b) => score(a) - score(b) || b.localeCompare(a, undefined, {numeric: true}));
  lists.tts = lists.tts.length ? rank(lists.tts) : DEFAULT_TTS;
  lists.live = lists.live.length ? rank(lists.live) : DEFAULT_LIVE;
  localStorage.setItem(MODELS_STORAGE, JSON.stringify(lists));
  return lists;
}

// ---------- Resting models that hit their free limit ----------

function restTimes(): Record<string, number> {
  try {
    return JSON.parse(localStorage.getItem(REST_STORAGE) ?? '{}') ?? {};
  } catch {
    return {};
  }
}

function isResting(model: string): boolean {
  return (restTimes()[model] ?? 0) > Date.now();
}

/** Next midnight in California, when Google resets daily free allowances. */
function nextPacificMidnight(): number {
  const now = new Date();
  const pacific = new Date(now.toLocaleString('en-US', {timeZone: 'America/Los_Angeles'}));
  const msToMidnight = ((24 - pacific.getHours()) * 60 - pacific.getMinutes()) * 60 * 1000 - pacific.getSeconds() * 1000;
  return now.getTime() + msToMidnight + 60 * 1000;
}

/** Works out how long Google wants this model left alone, from its "limit reached" reply. */
function restModel(model: string, error: unknown) {
  const text = JSON.stringify(error ?? '');
  const retry = /"retryDelay"\s*:\s*"(\d+(?:\.\d+)?)s"/.exec(text);
  const perDay = /PerDay|per day|daily/i.test(text);
  const until = perDay ? nextPacificMidnight() : Date.now() + (retry ? Number(retry[1]) * 1000 + 1000 : 60 * 1000);
  const times = restTimes();
  times[model] = until;
  localStorage.setItem(REST_STORAGE, JSON.stringify(times));
}

// ---------- Source 1: text-to-speech models ----------

function base64ToPcm(base64: string): Int16Array {
  const bytes = Uint8Array.from(atob(base64), c => c.charCodeAt(0));
  return new Int16Array(bytes.buffer, 0, Math.floor(bytes.byteLength / 2));
}

async function fromTts(model: string, key: string, voiceName: string, prompt: string, signal: AbortSignal): Promise<VoiceClip> {
  const res = await fetch(`${API}/models/${encodeURIComponent(model)}:generateContent`, {
    method: 'POST',
    signal,
    headers: {'Content-Type': 'application/json', 'x-goog-api-key': key},
    body: JSON.stringify({
      contents: [{parts: [{text: prompt}]}],
      generationConfig: {
        responseModalities: ['AUDIO'],
        speechConfig: {voiceConfig: {prebuiltVoiceConfig: {voiceName}}},
      },
    }),
  });
  let data: any = null;
  try {
    data = await res.json();
  } catch {
    /* no body */
  }
  if (res.status === 429) {
    restModel(model, data);
    throw new LimitReached(`${model} free limit reached`);
  }
  if (!res.ok) throw new Error(`${model} error ${res.status} ${data?.error?.message ?? ''}`.trim().slice(0, 120));
  const part = (data?.candidates?.[0]?.content?.parts ?? []).find((p: {inlineData?: {data?: string}}) => p.inlineData?.data);
  if (!part) throw new Error(`${model} sent no audio`);
  const rate = Number(/rate=(\d+)/.exec(part.inlineData.mimeType ?? '')?.[1] ?? 24000);
  return {pcm: base64ToPcm(part.inlineData.data), rate, source: 'tts'};
}

// ---------- Source 2: Gemini Live voice ----------

function fromLive(model: string, key: string, voiceName: string, text: string, signal: AbortSignal): Promise<VoiceClip> {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(`${LIVE_URL}?key=${encodeURIComponent(key)}`);
    const chunks: Int16Array[] = [];
    let rate = 24000;
    let settled = false;
    const finish = (err?: Error) => {
      if (settled) return;
      settled = true;
      signal.removeEventListener('abort', onAbort);
      try {
        ws.close();
      } catch {
        /* already closed */
      }
      if (err) {
        reject(err);
        return;
      }
      const total = chunks.reduce((n, c) => n + c.length, 0);
      if (!total) {
        reject(new Error(`${model} sent no audio`));
        return;
      }
      const pcm = new Int16Array(total);
      let at = 0;
      for (const c of chunks) {
        pcm.set(c, at);
        at += c.length;
      }
      resolve({pcm, rate, source: 'live'});
    };
    const onAbort = () => finish(new DOMException('Aborted', 'AbortError'));
    signal.addEventListener('abort', onAbort);

    ws.onopen = () => {
      ws.send(
        JSON.stringify({
          setup: {
            model: `models/${model}`,
            generationConfig: {
              responseModalities: ['AUDIO'],
              speechConfig: {voiceConfig: {prebuiltVoiceConfig: {voiceName}}},
            },
            systemInstruction: {
              parts: [
                {
                  text:
                    'You are a voice actor reading lines for Jarvis, a calm, warm, quietly witty English butler with a refined southern English accent. ' +
                    'Read each line you are given aloud exactly as written, word for word. Do not answer it, comment on it, or add anything.',
                },
              ],
            },
          },
        }),
      );
    };
    ws.onmessage = async event => {
      let msg: any;
      try {
        msg = JSON.parse(event.data instanceof Blob ? await event.data.text() : String(event.data));
      } catch {
        return;
      }
      if (msg.setupComplete) {
        ws.send(JSON.stringify({clientContent: {turns: [{role: 'user', parts: [{text: `Read this line: ${text}`}]}], turnComplete: true}}));
        return;
      }
      for (const part of msg.serverContent?.modelTurn?.parts ?? []) {
        if (part.inlineData?.data) {
          rate = Number(/rate=(\d+)/.exec(part.inlineData.mimeType ?? '')?.[1] ?? rate);
          chunks.push(base64ToPcm(part.inlineData.data));
        }
      }
      if (msg.serverContent?.turnComplete || msg.serverContent?.generationComplete) finish();
    };
    ws.onerror = () => finish(new Error(`${model} live connection failed`));
    ws.onclose = event => {
      if (settled) return;
      if (chunks.length) {
        finish();
        return;
      }
      const why = event.reason || `closed ${event.code}`;
      if (event.code === 1011 || /quota|exceeded|limit|resource_exhausted/i.test(why)) {
        restModel(model, why);
        finish(new LimitReached(`${model} free limit reached`));
      } else {
        finish(new Error(`${model} live: ${why}`.slice(0, 120)));
      }
    };
  });
}

// ---------- Source 3: lines already said, saved on this device ----------

const DB_NAME = 'jarvis-voice';
const STORE = 'lines';
const MAX_SAVED_LINES = 80;

function openDb(): Promise<IDBDatabase | null> {
  return new Promise(resolve => {
    try {
      const req = indexedDB.open(DB_NAME, 1);
      req.onupgradeneeded = () => req.result.createObjectStore(STORE);
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

interface SavedLine {
  pcm: ArrayBuffer;
  rate: number;
  used: number;
}

export async function savedLine(voiceName: string, text: string): Promise<VoiceClip | null> {
  const db = await openDb();
  if (!db) return null;
  const id = `${voiceName}|${text}`;
  return new Promise(resolve => {
    const tx = db.transaction(STORE, 'readwrite');
    const req = tx.objectStore(STORE).get(id);
    req.onsuccess = () => {
      const line: SavedLine | undefined = req.result;
      if (!line) {
        resolve(null);
        return;
      }
      tx.objectStore(STORE).put({...line, used: Date.now()}, id);
      resolve({pcm: new Int16Array(line.pcm), rate: line.rate, source: 'saved'});
    };
    req.onerror = () => resolve(null);
  });
}

export async function saveLine(voiceName: string, text: string, clip: VoiceClip): Promise<void> {
  const db = await openDb();
  if (!db) return;
  const tx = db.transaction(STORE, 'readwrite');
  const store = tx.objectStore(STORE);
  const pcm = clip.pcm.slice().buffer;
  store.put({pcm, rate: clip.rate, used: Date.now()} satisfies SavedLine, `${voiceName}|${text}`);
  // Keep only the most recently used lines.
  const all = store.getAll();
  const keys = store.getAllKeys();
  tx.oncomplete = () => {
    const lines: SavedLine[] = all.result ?? [];
    if (lines.length <= MAX_SAVED_LINES) return;
    const order = lines.map((l, i) => ({used: l.used, key: keys.result[i]})).sort((a, b) => a.used - b.used);
    const prune = db.transaction(STORE, 'readwrite').objectStore(STORE);
    order.slice(0, lines.length - MAX_SAVED_LINES).forEach(o => prune.delete(o.key));
  };
}

// ---------- All sources in order ----------

/** Gets Jarvis's natural voice for the text, trying every free source. */
export async function fetchNaturalVoice(text: string, prompt: string, voiceName: string, signal: AbortSignal): Promise<VoiceClip> {
  const problems: string[] = [];
  let limited = false;

  // First choice: Google Cloud voice (big free monthly allowance), if its key was added.
  try {
    const clip = await fromCloud(text, signal);
    if (clip) return clip;
  } catch (err) {
    if (signal.aborted) throw err;
    if (err instanceof LimitReached) limited = true;
    problems.push(err instanceof Error ? err.message : String(err));
  }

  const key = getKey();
  if (!key) throw new Error(problems.join('; ') || 'no key saved');
  const models = await voiceModels(key, signal);

  const attempt = async (model: string, get: () => Promise<VoiceClip>): Promise<VoiceClip | null> => {
    if (isResting(model)) {
      limited = true;
      return null;
    }
    try {
      return await get();
    } catch (err) {
      if (signal.aborted) throw err;
      if (err instanceof LimitReached) limited = true;
      problems.push(err instanceof Error ? err.message : String(err));
      return null;
    }
  };

  for (const model of models.tts) {
    const clip = await attempt(model, () => fromTts(model, key, voiceName, prompt, signal));
    if (clip) return clip;
  }
  if (typeof WebSocket === 'function') {
    for (const model of models.live) {
      const clip = await attempt(model, () => fromLive(model, key, voiceName, text, signal));
      if (clip) return clip;
    }
  }
  if (limited) {
    const times = restTimes();
    const back = [...models.tts, ...models.live].map(m => times[m] ?? 0).filter(t => t > Date.now());
    const when = back.length
      ? new Date(Math.min(...back)).toLocaleTimeString([], {hour: 'numeric', minute: '2-digit'})
      : 'shortly';
    throw new LimitReached(`Google's free natural voice is used up for now; it should be back around ${when}`);
  }
  throw new Error(problems.join('; ') || 'no voice model found for this key');
}
