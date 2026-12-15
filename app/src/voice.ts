// Jarvis's voice: George only.
// First choice: George from Jarvis's own free copy of the Kokoro voice service (georgeVoice.ts).
// If that is unavailable: George made on this device, when already downloaded (phones only).
// Last resort: the browser's free built-in voice, which sounds robotic on the glasses.

import {sayWithBackup, splitSentences} from './backupVoice';
import {georgeReady, georgeSays, georgeState, prepareGeorge, watchGeorge} from './georgeVoice';
import {saveLine, savedLine, type VoiceClip} from './voiceCache';

export type VoiceStatus = 'checking' | 'george' | 'george-waiting' | 'device' | 'built-in' | 'none';

/** Give up on George for a sentence after this long (the built-in voice takes over). */
const LINE_TIMEOUT_MS = 20000;
/** Key for George's saved lines on this device. */
const SAVED_AS = 'george';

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
/** Plain-language reason George last failed, shown on screen to help fix it. */
export let voiceProblem = '';
const listeners = new Set<(s: VoiceStatus) => void>();
function setStatus(s: VoiceStatus) {
  status = s;
  listeners.forEach(l => l(s));
}

export function watchVoice(onStatus: (s: VoiceStatus) => void): () => void {
  listeners.add(onStatus);
  onStatus(status === 'checking' ? (georgeState() === 'ready' ? 'george' : builtInAvailable() ? 'built-in' : 'none') : status);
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

// ---------- Sound ----------

let audioCtx: AudioContext | null = null;
let playing: AudioBufferSourceNode | null = null;
let inflight: AbortController | null = null;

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
      ? [
          [220, 0, 0.5],
          [330, 0.15, 0.5],
          [440, 0.3, 0.6],
          [660, 0.45, 0.7],
        ]
      : kind === 'listen'
        ? [
            [660, 0, 0.12],
            [990, 0.09, 0.16],
          ]
        : [
            [880, 0, 0.12],
            [587, 0.1, 0.2],
          ];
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

function clipToBuffer(ctx: AudioContext, clip: VoiceClip): AudioBuffer {
  const buffer = ctx.createBuffer(1, Math.max(1, clip.pcm.length), clip.rate);
  const channel = buffer.getChannelData(0);
  for (let i = 0; i < clip.pcm.length; i++) channel[i] = clip.pcm[i] / 32768;
  return buffer;
}

/** One sentence in George's voice: from this device's saved lines, or freshly made. */
async function georgeLine(text: string, ctx: AudioContext, signal: AbortSignal): Promise<VoiceClip | null> {
  const saved = await savedLine(SAVED_AS, text);
  if (saved) return saved; // said before: instant
  const timer = new AbortController();
  const stop = () => timer.abort();
  signal.addEventListener('abort', stop, {once: true});
  const clock = window.setTimeout(stop, LINE_TIMEOUT_MS);
  try {
    const clip = await georgeSays(text, ctx, timer.signal);
    void saveLine(SAVED_AS, text, clip);
    return clip;
  } catch (err) {
    if (!signal.aborted) voiceProblem = timer.signal.aborted ? 'George took too long to answer' : String(err);
    return null;
  } finally {
    window.clearTimeout(clock);
    signal.removeEventListener('abort', stop);
  }
}

// ---------- Live voice shape (for the HUD) ----------
// While George speaks, his sound is measured many times a second so the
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

/** Plays the clips in order as each becomes ready. Returns the index of the first one that failed (or -1). */
async function playInTurn(pending: Promise<VoiceClip | null>[], job: AbortController, as: VoiceStatus): Promise<number> {
  for (let i = 0; i < pending.length; i++) {
    const clip = await pending[i];
    if (inflight !== job) return -1; // stopped meanwhile
    if (!clip || !audioCtx) return i;
    if (audioCtx.state !== 'running') {
      try {
        await audioCtx.resume();
      } catch {
        /* checked below */
      }
    }
    if (audioCtx.state !== 'running') {
      voiceProblem = `glasses kept the sound channel ${audioCtx.state}`;
      return i;
    }
    setStatus(as);
    await play(clipToBuffer(audioCtx, clip));
    if (inflight !== job) return -1;
  }
  return -1;
}

/** Says the text and resolves once Jarvis has finished speaking (or was stopped). */
export async function speak(text: string): Promise<void> {
  stopSpeaking();
  let parts = splitSentences(text);
  const job = new AbortController();
  inflight = job;

  // George, sentence by sentence: each plays as soon as it's ready while the next is made.
  const ctx = audioCtx;
  // Right after start-up George's status is still being checked: give it a moment.
  const ready = await georgeReady(5000);
  if (inflight !== job) return;
  if (ctx && ready) {
    const pending = parts.map(part => georgeLine(part, ctx, job.signal));
    const failedAt = await playInTurn(pending, job, 'george');
    if (inflight !== job) return;
    if (failedAt < 0) {
      voiceProblem = '';
      inflight = null;
      return;
    }
    parts = parts.slice(failedAt);
  } else {
    prepareGeorge();
  }

  // George made on this device (only once downloaded; never on the glasses).
  const failedAt = await playInTurn(
    parts.map((part, i) => sayWithBackup(part, job.signal, i)),
    job,
    'device',
  );
  if (inflight !== job) return;
  inflight = null;
  if (failedAt < 0) return;
  setStatus(georgeState() === 'ready' ? 'built-in' : 'george-waiting');
  return speakBuiltIn(parts.slice(failedAt).join(' '));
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

// Show when George is ready. (App.tsx starts getting him ready once the keys are read.)
watchGeorge(() => {
  if (georgeState() === 'ready' && status !== 'george') setStatus('george');
});
