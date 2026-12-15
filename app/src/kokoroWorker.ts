// Runs the on-device Kokoro voice in the background, so the HUD animation never freezes.
// Free and unlimited: the voice model (about 90 MB) is downloaded once from Hugging Face,
// then kept by the browser. The speech engine files are published with this app.

import {env} from '@huggingface/transformers';
import {KokoroTTS} from 'kokoro-js';
// The speech engine files, published with this app (so nothing loads from a third-party site).
import engineMjsUrl from '../node_modules/onnxruntime-web/dist/ort-wasm-simd-threaded.jsep.mjs?url';
import engineWasmUrl from '../node_modules/onnxruntime-web/dist/ort-wasm-simd-threaded.jsep.wasm?url';

type KokoroVoice = NonNullable<NonNullable<Parameters<KokoroTTS['generate']>[1]>['voice']>;
type Incoming = {type: 'load'} | {type: 'say'; id: number; text: string; voice: KokoroVoice};

const MODEL = 'onnx-community/Kokoro-82M-v1.0-ONNX';
const EXPECTED_BYTES = 95_000_000;
let tts: Promise<KokoroTTS> | null = null;

function post(message: object, transfer: Transferable[] = []) {
  self.postMessage(message, {transfer});
}

function load(): Promise<KokoroTTS> {
  if (tts) return tts;
  const wasm = env.backends.onnx.wasm;
  if (wasm) {
    wasm.wasmPaths = {mjs: new URL(engineMjsUrl, self.location.href).href, wasm: new URL(engineWasmUrl, self.location.href).href};
    wasm.numThreads = 1; // GitHub Pages can't enable multi-threading
  }
  const files: Record<string, {loaded: number; total: number}> = {};
  tts = KokoroTTS.from_pretrained(MODEL, {
    dtype: 'q8',
    device: 'wasm',
    progress_callback: (p: {status?: string; file?: string; loaded?: number; total?: number}) => {
      if (p.status !== 'progress' || !p.file || !p.total) return;
      files[p.file] = {loaded: p.loaded ?? 0, total: p.total};
      const all = Object.values(files);
      // The model file is about 92 MB; count it before it starts so the bar doesn't jump to 100%.
      const total = Math.max(EXPECTED_BYTES, all.reduce((n, f) => n + f.total, 0));
      const pct = Math.min(99, Math.round((100 * all.reduce((n, f) => n + f.loaded, 0)) / total));
      post({type: 'progress', pct});
    },
  });
  tts.then(
    async model => {
      // Warm up the engine once (the very first line is always slow), then report ready.
      try {
        await model.generate('Ready.', {voice: 'bm_george'});
      } catch {
        /* a real line will show any problem */
      }
      post({type: 'ready'});
    },
    err => {
      tts = null;
      post({type: 'error', message: `backup voice would not load: ${err instanceof Error ? err.message : err}`});
    },
  );
  return tts;
}

self.onmessage = async (event: MessageEvent<Incoming>) => {
  const msg = event.data;
  if (msg.type === 'load') {
    void load();
    return;
  }
  try {
    const model = await load();
    const audio = await model.generate(msg.text, {voice: msg.voice, speed: 0.95});
    const samples = new Float32Array(audio.audio);
    post({type: 'audio', id: msg.id, samples, rate: audio.sampling_rate}, [samples.buffer]);
  } catch (err) {
    post({type: 'error', id: msg.id, message: err instanceof Error ? err.message : String(err)});
  }
};
