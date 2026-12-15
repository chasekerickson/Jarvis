// Jarvis's voice.
// First choice: Google's natural AI voice (Gemini text-to-speech, free tier, tighter limits).
// Fallback: the browser's free built-in voice, which sounds robotic on the glasses.

import {getKey} from './brain';

export type VoiceStatus =
  | 'checking'
  | 'google'
  | 'google-limit'
  | 'built-in'
  | 'none';

const TTS_MODEL_STORAGE = 'jarvis.ttsModel';
const VOICE_NAME_STORAGE = 'jarvis.voiceName';
const DEFAULT_VOICE_NAME = 'Charon'; // a calm, lower-pitched Google voice; change with #voice=Name
const API = 'https://generativelanguage.googleapis.com/v1beta';

const STYLE =
  'Read this aloud in a calm, warm, unhurried voice with a refined southern English accent, ' +
  'like a composed and quietly witty butler. Read only the words after the colon: ';

let status: VoiceStatus = 'checking';

// Lets the HUD know when Jarvis is talking.
let speaking = false;
const speakingListeners = new Set<(on: boolean) => void>();
function setSpeaking(on: boolean) {
  if (speaking === on) return;
  speaking = on;
  speakingListeners.forEach(l => l(on));
}
// Resolves the promise returned by speak() once Jarvis has finished (or been stopped).
let finishSpeech: (() => void) | null = null;
function endSpeech() {
  setSpeaking(false);
  const done = finishSpeech;
  finishSpeech = null;
  done?.();
}
function waitForSpeechEnd(): Promise<void> {
  finishSpeech?.();
  return new Promise(resolve => {
    finishSpeech = resolve;
  });
}

export function watchSpeaking(onChange: (on: boolean) => void): () => void {
  speakingListeners.add(onChange);
  onChange(speaking);
  return () => speakingListeners.delete(onChange);
}
/** Plain-language reason the Google voice last failed, shown on screen to help fix it. */
export let voiceProblem = '';
const listeners = new Set<(s: VoiceStatus) => void>();
function setStatus(s: VoiceStatus) {
  status = s;
  listeners.forEach(l => l(s));
}

export function watchVoice(onStatus: (s: VoiceStatus) => void): () => void {
  listeners.add(onStatus);
  onStatus(status === 'checking' ? (getKey() ? 'google' : builtInAvailable() ? 'built-in' : 'none') : status);
  return () => listeners.delete(onStatus);
}

// ---------- Built-in browser voice (fallback) ----------

function builtInAvailable(): boolean {
  return 'speechSynthesis' in window;
}

function pickBuiltInVoice(): SpeechSynthesisVoice | null {
  if (!builtInAvailable()) return null;
  const voices = window.speechSynthesis.getVoices();
  const british = voices.filter(v => v.lang?.toLowerCase().replace('_', '-').startsWith('en-gb'));
  return (
    british.find(v => /daniel|arthur|george|oliver|male|ryan|thomas/i.test(v.name)) ??
    british[0] ??
    voices.find(v => v.lang?.toLowerCase().startsWith('en')) ??
    null
  );
}

function speakBuiltIn(text: string): Promise<void> {
  if (!builtInAvailable()) return Promise.resolve();
  window.speechSynthesis.cancel();
  const done = waitForSpeechEnd();
  const u = new SpeechSynthesisUtterance(text);
  const v = pickBuiltInVoice();
  if (v) u.voice = v;
  u.lang = v?.lang ?? 'en-GB';
  u.rate = 0.95;
  u.pitch = 0.9;
  u.onstart = () => setSpeaking(true);
  u.onend = endSpeech;
  u.onerror = endSpeech;
  window.speechSynthesis.speak(u);
  return done;
}

// ---------- Google AI voice ----------

let audioCtx: AudioContext | null = null;
let playing: AudioBufferSourceNode | null = null;
let inflight: AbortController | null = null;
let cache: {text: string; buffer: AudioBuffer} | null = null;

/** The shared sound channel (also used by the microphone for voice chat). */
export function getAudioContext(): AudioContext | null {
  primeAudio();
  return audioCtx;
}

/** Short synthesized sound cues (free, no internet): start-up, listening, and goodbye. */
export function playCue(kind: 'boot' | 'listen' | 'end'): void {
  if (!audioCtx || audioCtx.state !== 'running') return;
  const notes: [number, number, number][] =
    kind === 'boot'
      ? [[220, 0, 0.5], [330, 0.15, 0.5], [440, 0.3, 0.6], [660, 0.45, 0.7]]
      : kind === 'listen'
        ? [[660, 0, 0.12], [990, 0.09, 0.16]]
        : [[880, 0, 0.12], [587, 0.1, 0.2]];
  const t0 = audioCtx.currentTime + 0.02;
  for (const [freq, at, len] of notes) {
    const osc = audioCtx.createOscillator();
    const gain = audioCtx.createGain();
    osc.type = 'sine';
    osc.frequency.value = freq;
    gain.gain.setValueAtTime(0, t0 + at);
    gain.gain.linearRampToValueAtTime(kind === 'boot' ? 0.08 : 0.12, t0 + at + 0.02);
    gain.gain.exponentialRampToValueAtTime(0.0001, t0 + at + len);
    osc.connect(gain).connect(audioCtx.destination);
    osc.start(t0 + at);
    osc.stop(t0 + at + len + 0.05);
  }
}

/** Must be called directly inside a pinch/tap so the glasses allow sound to play later. */
export function primeAudio() {
  try {
    if (typeof window.AudioContext !== 'function') return;
    audioCtx ??= new window.AudioContext();
    if (audioCtx.state === 'suspended') void audioCtx.resume();
  } catch {
    audioCtx = null;
  }
}

async function findTtsModel(key: string, signal: AbortSignal): Promise<string[]> {
  const saved = localStorage.getItem(TTS_MODEL_STORAGE);
  if (saved) return [saved];
  try {
    const res = await fetch(`${API}/models?pageSize=1000`, {headers: {'x-goog-api-key': key}, signal});
    if (res.ok) {
      const data = await res.json();
      const names: string[] = (data?.models ?? [])
        .map((m: {name?: string}) => (m.name ?? '').replace(/^models\//, ''))
        .filter((n: string) => /tts/i.test(n));
      const score = (n: string) =>
        (/flash/i.test(n) ? 0 : 10) + (/lite/i.test(n) ? 2 : 0) + (/pro/i.test(n) ? 5 : 0) + (/preview/i.test(n) ? 1 : 0);
      const ranked = names.sort((a, b) => score(a) - score(b) || b.localeCompare(a, undefined, {numeric: true}));
      if (ranked.length) return ranked.slice(0, 3);
    }
  } catch (err) {
    if (signal.aborted) throw err;
  }
  return ['gemini-2.5-flash-preview-tts'];
}

function pcmToBuffer(ctx: AudioContext, base64: string, sampleRate: number): AudioBuffer {
  const bytes = Uint8Array.from(atob(base64), c => c.charCodeAt(0));
  const samples = new Int16Array(bytes.buffer, 0, Math.floor(bytes.byteLength / 2));
  const buffer = ctx.createBuffer(1, samples.length, sampleRate);
  const channel = buffer.getChannelData(0);
  for (let i = 0; i < samples.length; i++) channel[i] = samples[i] / 32768;
  return buffer;
}

class LimitReached extends Error {}

async function fetchGoogleVoice(text: string, signal: AbortSignal): Promise<AudioBuffer> {
  const key = getKey();
  if (!key) throw new Error('no key saved');
  if (!audioCtx) throw new Error('glasses would not open a sound channel');
  const problems: string[] = [];
  const voiceName = localStorage.getItem(VOICE_NAME_STORAGE) || DEFAULT_VOICE_NAME;

  for (const model of await findTtsModel(key, signal)) {
    const res = await fetch(`${API}/models/${encodeURIComponent(model)}:generateContent`, {
      method: 'POST',
      signal,
      headers: {'Content-Type': 'application/json', 'x-goog-api-key': key},
      body: JSON.stringify({
        contents: [{parts: [{text: STYLE + text}]}],
        generationConfig: {
          responseModalities: ['AUDIO'],
          speechConfig: {voiceConfig: {prebuiltVoiceConfig: {voiceName}}},
        },
      }),
    });
    if (res.status === 429) throw new LimitReached();
    if (!res.ok) {
      let msg = '';
      try {
        msg = (await res.json())?.error?.message ?? '';
      } catch {
        /* ignore */
      }
      problems.push(`${model} error ${res.status} ${msg}`.trim().slice(0, 120));
      continue; // try the next model
    }
    const data = await res.json();
    const part = (data?.candidates?.[0]?.content?.parts ?? []).find(
      (p: {inlineData?: {data?: string}}) => p.inlineData?.data,
    );
    if (!part) {
      problems.push(`${model} sent no audio`);
      continue;
    }
    localStorage.setItem(TTS_MODEL_STORAGE, model);
    const mime: string = part.inlineData.mimeType ?? '';
    if (/wav|mpeg|mp3|ogg/i.test(mime)) {
      const bytes = Uint8Array.from(atob(part.inlineData.data), c => c.charCodeAt(0));
      return audioCtx.decodeAudioData(bytes.buffer);
    }
    const rate = Number(/rate=(\d+)/.exec(mime)?.[1] ?? 24000);
    return pcmToBuffer(audioCtx, part.inlineData.data, rate);
  }
  throw new Error(problems.join('; ') || 'no voice model found for this key');
}

// ---------- Live voice shape (for the HUD) ----------
// While the Google voice plays, its sound is measured many times a second so the
// HUD can move with Jarvis's actual speech. The built-in backup voice can't be measured.

/** Loudness 0..1 and 30 frequency bands 0..1 (low to high pitch), or null when not measurable. */
export type VoiceShape = {level: number; bands: number[]} | null;
const shapeListeners = new Set<(shape: VoiceShape) => void>();
export function watchVoiceShape(onShape: (shape: VoiceShape) => void): () => void {
  shapeListeners.add(onShape);
  return () => shapeListeners.delete(onShape);
}
const BANDS = 30;
let analyser: AnalyserNode | null = null;
let shapeFrame = 0;

function measureVoice() {
  if (!analyser) return;
  const freq = new Uint8Array(analyser.frequencyBinCount);
  const wave = new Uint8Array(analyser.fftSize);
  // Speech lives between about 80 Hz and 4 kHz: split that range on a musical (log) scale,
  // so the low voice notes get as many bars as the high consonants.
  const binHz = analyser.context.sampleRate / 2 / analyser.frequencyBinCount;
  const edges = Array.from({length: BANDS + 1}, (_, b) =>
    Math.min(freq.length - 1, Math.max(1, Math.round((80 * Math.pow(4000 / 80, b / BANDS)) / binHz))),
  );
  const tick = () => {
    if (!analyser) return;
    analyser.getByteFrequencyData(freq);
    analyser.getByteTimeDomainData(wave);
    let sum = 0;
    for (let i = 0; i < wave.length; i++) {
      const v = (wave[i] - 128) / 128;
      sum += v * v;
    }
    const level = Math.min(1, Math.sqrt(Math.sqrt(sum / wave.length)) * 1.6);
    const bands: number[] = [];
    for (let b = 0; b < BANDS; b++) {
      let peak = 0;
      for (let i = edges[b]; i <= Math.max(edges[b], edges[b + 1] - 1); i++) peak = Math.max(peak, freq[i]);
      // Higher pitches are naturally quieter: give them a gentle boost so the whole ring moves.
      const boosted = peak * (1 + (b / BANDS) * 0.6);
      bands.push(Math.min(1, Math.max(0, (boosted - 80) / 160)));
    }
    shapeListeners.forEach(l => l({level, bands}));
    shapeFrame = requestAnimationFrame(tick);
  };
  shapeFrame = requestAnimationFrame(tick);
}

function stopMeasuring() {
  cancelAnimationFrame(shapeFrame);
  if (analyser) shapeListeners.forEach(l => l(null));
  analyser = null;
}

function play(buffer: AudioBuffer): Promise<void> {
  if (!audioCtx) return Promise.resolve();
  playing?.stop();
  stopMeasuring();
  const done = waitForSpeechEnd();
  const src = audioCtx.createBufferSource();
  src.buffer = buffer;
  const meter = audioCtx.createAnalyser();
  meter.fftSize = 1024;
  meter.smoothingTimeConstant = 0.6;
  src.connect(meter);
  meter.connect(audioCtx.destination);
  src.onended = () => {
    if (playing === src) {
      stopMeasuring();
      endSpeech();
    }
  };
  src.start();
  setSpeaking(true);
  playing = src;
  analyser = meter;
  measureVoice();
  return done;
}

// ---------- Public ----------

/** Says the text and resolves once Jarvis has finished speaking (or was stopped). */
export async function speak(text: string): Promise<void> {
  stopSpeaking();
  if (cache?.text === text && audioCtx) {
    return play(cache.buffer); // replay without using up the free allowance
  }
  if (getKey()) {
    const controller = new AbortController();
    inflight = controller;
    const timer = window.setTimeout(() => controller.abort(), 20000);
    try {
      const buffer = await fetchGoogleVoice(text, controller.signal);
      if (inflight !== controller) return; // a newer request (or stop) replaced this one
      if (audioCtx && audioCtx.state !== 'running') {
        try {
          await audioCtx.resume();
        } catch {
          /* checked below */
        }
      }
      if (!audioCtx || audioCtx.state !== 'running') {
        throw new Error(`glasses kept the sound channel ${audioCtx?.state ?? 'closed'}`);
      }
      cache = {text, buffer};
      voiceProblem = '';
      setStatus('google');
      return play(buffer);
    } catch (err) {
      if (inflight !== controller) return;
      voiceProblem = controller.signal.aborted
        ? 'Google took too long to answer'
        : err instanceof Error
          ? err.message
          : String(err);
      setStatus(err instanceof LimitReached ? 'google-limit' : builtInAvailable() ? 'built-in' : 'none');
    } finally {
      window.clearTimeout(timer);
    }
  }
  return speakBuiltIn(text);
}

export function stopSpeaking(): void {
  inflight?.abort();
  inflight = null;
  try {
    playing?.stop();
  } catch {
    /* already stopped */
  }
  playing = null;
  stopMeasuring();
  if (builtInAvailable()) window.speechSynthesis.cancel();
  endSpeech();
}
