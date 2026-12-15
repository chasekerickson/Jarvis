// Jarvis's ears for voice chat.
// Listens to the microphone, notices when you start and stop talking, and hands
// each thing you said to Jarvis as a small sound clip (16 kHz WAV), which Gemini
// understands directly. Nothing is recorded while Jarvis is thinking or talking.

import {getAudioContext} from './voice';

export interface Listener {
  /** Stop hearing (while Jarvis thinks or talks). */
  pause(): void;
  /** Start hearing again. */
  resume(): void;
  /** Turn the microphone off completely. */
  stop(): void;
}

export interface ListenCallbacks {
  /** Loudness 0..1, several times a second, for the animation. */
  onLevel(level: number): void;
  /** You started talking. */
  onSpeechStart(): void;
  /** You finished a sentence. Base64 WAV audio. */
  onUtterance(wavBase64: string): void;
  /** Nobody has spoken for a long while. */
  onIdle(): void;
}

const FRAME = 2048; // samples per chunk (about 1/20 of a second)
const TARGET_RATE = 16000;
const END_SILENCE_SEC = 1.1; // pause that counts as "finished talking"
const MIN_SPEECH_SEC = 0.35; // ignore clicks and bumps shorter than this
const MAX_SPEECH_SEC = 20; // cut very long speeches here
const PRE_ROLL_SEC = 0.3; // keep a little audio from just before speech started
const IDLE_SEC = 120; // end voice chat after two minutes of nobody speaking

export class MicError extends Error {}

export async function startListening(cb: ListenCallbacks): Promise<Listener> {
  const ctx = getAudioContext();
  if (!ctx) throw new MicError('This device would not open a sound channel.');
  if (!navigator.mediaDevices?.getUserMedia) {
    throw new MicError('This browser does not allow microphone access.');
  }
  let stream: MediaStream;
  try {
    stream = await navigator.mediaDevices.getUserMedia({
      audio: {echoCancellation: true, noiseSuppression: true, autoGainControl: true},
    });
  } catch (err) {
    const name = err instanceof DOMException ? err.name : '';
    throw new MicError(
      name === 'NotAllowedError'
        ? 'Microphone permission was refused. Allow the microphone for Jarvis and try again.'
        : `The microphone would not start (${name || 'unknown problem'}).`,
    );
  }
  if (ctx.state !== 'running') await ctx.resume().catch(() => {});

  const source = ctx.createMediaStreamSource(stream);
  const processor = ctx.createScriptProcessor(FRAME, 1, 1);
  const mute = ctx.createGain();
  mute.gain.value = 0; // the processor must be connected to run, but we don't want to hear ourselves
  source.connect(processor);
  processor.connect(mute);
  mute.connect(ctx.destination);

  const rate = ctx.sampleRate;
  const frameSec = FRAME / rate;
  const preRollFrames = Math.ceil(PRE_ROLL_SEC / frameSec);

  let active = true;
  let noiseFloor = 0.01;
  let inSpeech = false;
  let speechFrames = 0;
  let silenceFrames = 0;
  let idleFrames = 0;
  let chunks: Float32Array[] = [];
  let rmsSum = 0;
  const preRoll: Float32Array[] = [];

  const reset = () => {
    inSpeech = false;
    speechFrames = 0;
    silenceFrames = 0;
    chunks = [];
    rmsSum = 0;
    preRoll.length = 0;
  };

  processor.onaudioprocess = e => {
    const input = e.inputBuffer.getChannelData(0);
    let sum = 0;
    for (let i = 0; i < input.length; i++) sum += input[i] * input[i];
    const rms = Math.sqrt(sum / input.length);
    cb.onLevel(active ? Math.min(1, rms * 12) : 0);
    if (!active) return;

    const frame = new Float32Array(input); // copy: the browser reuses its buffer
    const threshold = Math.max(0.012, noiseFloor * 3);
    const loud = rms > threshold;

    if (!inSpeech) {
      // Slowly learn how noisy the room is.
      noiseFloor = noiseFloor * 0.95 + Math.min(rms, 0.05) * 0.05;
      preRoll.push(frame);
      if (preRoll.length > preRollFrames) preRoll.shift();
      if (loud) {
        inSpeech = true;
        chunks = [...preRoll];
        speechFrames = 1;
        silenceFrames = 0;
        idleFrames = 0;
        cb.onSpeechStart();
      } else if (++idleFrames * frameSec > IDLE_SEC) {
        idleFrames = 0;
        cb.onIdle();
      }
      return;
    }

    chunks.push(frame);
    rmsSum += rms;
    if (loud) {
      speechFrames++;
      silenceFrames = 0;
    } else {
      silenceFrames++;
    }
    const finished = silenceFrames * frameSec >= END_SILENCE_SEC;
    const tooLong = chunks.length * frameSec >= MAX_SPEECH_SEC;
    if (tooLong && !finished) {
      // A sound that never stops (generator, traffic, music) is background, not speech:
      // raise the bar above it so it doesn't keep triggering.
      noiseFloor = Math.max(noiseFloor, (rmsSum / Math.max(1, chunks.length)) * 0.9);
    }
    if (finished || tooLong) {
      const clip = chunks;
      const realSpeech = speechFrames * frameSec >= MIN_SPEECH_SEC;
      reset();
      if (realSpeech) {
        active = false; // wait until Jarvis has answered
        cb.onUtterance(toWavBase64(clip, rate));
      }
    }
  };

  return {
    pause() {
      active = false;
      reset();
    },
    resume() {
      reset();
      idleFrames = 0;
      active = true;
    },
    stop() {
      active = false;
      processor.onaudioprocess = null;
      try {
        source.disconnect();
        processor.disconnect();
        mute.disconnect();
      } catch {
        /* already disconnected */
      }
      stream.getTracks().forEach(t => t.stop());
      cb.onLevel(0);
    },
  };
}

/** Joins the chunks, lowers the sample rate to 16 kHz and wraps it as a WAV file. */
function toWavBase64(chunks: Float32Array[], rate: number): string {
  const total = chunks.reduce((n, c) => n + c.length, 0);
  const ratio = rate / TARGET_RATE;
  const outLen = Math.floor(total / ratio);
  const pcm = new Int16Array(outLen);
  let ci = 0;
  let offset = 0; // start of chunks[ci] in the joined signal
  for (let i = 0; i < outLen; i++) {
    // Average the input samples that fall into this output sample (simple anti-aliasing).
    const start = Math.floor(i * ratio);
    const end = Math.max(start + 1, Math.floor((i + 1) * ratio));
    let acc = 0;
    for (let j = start; j < end; j++) {
      while (ci < chunks.length && j >= offset + chunks[ci].length) {
        offset += chunks[ci].length;
        ci++;
      }
      if (ci >= chunks.length) break;
      acc += chunks[ci][j - offset];
    }
    const v = Math.max(-1, Math.min(1, acc / (end - start)));
    pcm[i] = v < 0 ? v * 0x8000 : v * 0x7fff;
  }

  const header = new DataView(new ArrayBuffer(44));
  const write = (pos: number, s: string) => [...s].forEach((ch, k) => header.setUint8(pos + k, ch.charCodeAt(0)));
  write(0, 'RIFF');
  header.setUint32(4, 36 + pcm.byteLength, true);
  write(8, 'WAVE');
  write(12, 'fmt ');
  header.setUint32(16, 16, true);
  header.setUint16(20, 1, true); // PCM
  header.setUint16(22, 1, true); // mono
  header.setUint32(24, TARGET_RATE, true);
  header.setUint32(28, TARGET_RATE * 2, true);
  header.setUint16(32, 2, true);
  header.setUint16(34, 16, true);
  write(36, 'data');
  header.setUint32(40, pcm.byteLength, true);

  const bytes = new Uint8Array(44 + pcm.byteLength);
  bytes.set(new Uint8Array(header.buffer), 0);
  bytes.set(new Uint8Array(pcm.buffer), 44);
  let binary = '';
  const STEP = 0x8000;
  for (let i = 0; i < bytes.length; i += STEP) {
    binary += String.fromCharCode(...bytes.subarray(i, i + STEP));
  }
  return btoa(binary);
}
