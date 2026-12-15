// The free, unlimited, on-device British backup voice (Kokoro).
// Used when Google's free natural voice runs out, instead of the robotic built-in voice.
// The first time it's needed it downloads (about 90 MB, once); until then the built-in
// voice covers. If this device turns out too slow to speak promptly, it is switched off
// here and the built-in voice is used instead.

import type {VoiceClip} from './voiceSources';

export type BackupState = 'idle' | 'loading' | 'ready' | 'failed' | 'slow';

const VOICE_STORAGE = 'jarvis.backupVoice';
const SLOW_STORAGE = 'jarvis.backupVoiceSlow';
const DEFAULT_VOICE = 'bm_george';
const VOICES = ['george', 'fable', 'lewis', 'daniel'];
/** Give up on a line (and use the built-in voice) if the backup takes longer than this. */
const LINE_TIMEOUT_MS = 20000;
/** Making speech slower than this many times its own length counts as "too slow". */
const TOO_SLOW_RATIO = 4;
const SLOW_STRIKES = 3;

let worker: Worker | null = null;
let state: BackupState = localStorage.getItem(SLOW_STORAGE) ? 'slow' : 'idle';
let percent = 0;
let problem = '';
let strikes = 0;
let nextId = 1;
const waiting = new Map<number, (clip: VoiceClip | null) => void>();
const listeners = new Set<() => void>();

function changed() {
  listeners.forEach(l => l());
}

export function watchBackupVoice(onChange: () => void): () => void {
  listeners.add(onChange);
  return () => listeners.delete(onChange);
}

/** For the screen: e.g. "Downloading backup voice 40%". Empty when there's nothing to say. */
export function backupVoiceNote(): string {
  if (state === 'loading') return `Downloading the free backup voice (one time only): ${percent}%`;
  if (state === 'failed') return `Backup voice: ${problem}`;
  return '';
}

export function backupVoiceState(): BackupState {
  return state;
}

/** Reads #backupvoice=fable (george, fable, lewis or daniel) from the address. */
export function captureBackupVoiceChoice(params: URLSearchParams): boolean {
  const choice = params.get('backupvoice')?.trim().toLowerCase();
  if (!choice || !VOICES.includes(choice)) return false;
  localStorage.setItem(VOICE_STORAGE, `bm_${choice}`);
  localStorage.removeItem(SLOW_STORAGE); // give it a fresh chance
  if (state === 'slow') state = 'idle';
  return true;
}

function startWorker(): Worker {
  const w = new Worker(new URL('./kokoroWorker.ts', import.meta.url), {type: 'module'});
  w.onmessage = event => {
    const msg = event.data;
    if (msg.type === 'progress') {
      percent = msg.pct;
      changed();
    } else if (msg.type === 'ready') {
      state = 'ready';
      changed();
    } else if (msg.type === 'audio') {
      const samples: Float32Array = msg.samples;
      const pcm = new Int16Array(samples.length);
      for (let i = 0; i < samples.length; i++)
        pcm[i] = Math.max(-32767, Math.min(32767, Math.round(samples[i] * 32767)));
      waiting.get(msg.id)?.({pcm, rate: msg.rate, source: 'device'});
      waiting.delete(msg.id);
    } else if (msg.type === 'error') {
      if (msg.id) {
        waiting.get(msg.id)?.(null);
        waiting.delete(msg.id);
      } else {
        state = 'failed';
        problem = String(msg.message).slice(0, 120);
        worker?.terminate();
        worker = null;
        changed();
      }
    }
  };
  w.onerror = () => {
    state = 'failed';
    problem = 'the backup voice engine crashed';
    worker = null;
    changed();
  };
  return w;
}

/** Starts the one-time download in the background (does nothing if already done or not usable). */
export function prepareBackupVoice(): void {
  if (state !== 'idle' || typeof Worker !== 'function') return;
  state = 'loading';
  percent = 0;
  changed();
  worker = startWorker();
  worker.postMessage({type: 'load'});
}

/** Splits an answer into sentences, so Jarvis can start talking after the first one is made. */
export function splitSentences(text: string): string[] {
  const parts = text.match(/[^.!?]+(?:[.!?]+["')\]]*|$)\s*/g) ?? [text];
  const out: string[] = [];
  for (const part of parts.map(p => p.trim()).filter(Boolean)) {
    // Keep very short bits ("Yes, sir.") together with the next sentence.
    if (out.length && out[out.length - 1].length < 25) out[out.length - 1] += ` ${part}`;
    else out.push(part);
  }
  return out.length ? out : [text];
}

/**
 * Speech from the backup voice, or null if it isn't ready, fails, or is too slow.
 * queuePosition: how many sentences are queued ahead of this one (they're made one at a time).
 */
export function sayWithBackup(text: string, signal: AbortSignal, queuePosition = 0): Promise<VoiceClip | null> {
  if (state !== 'ready' || !worker) return Promise.resolve(null);
  const id = nextId++;
  const started = performance.now();
  const voice = localStorage.getItem(VOICE_STORAGE) || DEFAULT_VOICE;
  return new Promise(resolve => {
    const finish = (clip: VoiceClip | null) => {
      window.clearTimeout(timer);
      signal.removeEventListener('abort', onAbort);
      waiting.delete(id);
      if (clip && queuePosition === 0) {
        const took = (performance.now() - started) / 1000;
        const length = clip.pcm.length / clip.rate;
        if (length > 0 && took / length > TOO_SLOW_RATIO) strike();
      }
      resolve(clip);
    };
    const onAbort = () => finish(null);
    const timer = window.setTimeout(
      () => {
        strike();
        finish(null);
      },
      LINE_TIMEOUT_MS * (queuePosition + 1),
    );
    signal.addEventListener('abort', onAbort);
    waiting.set(id, finish);
    worker?.postMessage({type: 'say', id, text, voice});
  });
}

function strike() {
  strikes++;
  if (strikes < SLOW_STRIKES) return;
  state = 'slow';
  localStorage.setItem(SLOW_STORAGE, '1');
  worker?.terminate();
  worker = null;
  changed();
}
