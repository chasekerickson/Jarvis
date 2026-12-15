// Google Cloud Text-to-Speech: Jarvis's main voice when a Cloud voice key is added.
// Same "Charon" voice (Chirp 3 HD, British English), with a much bigger free monthly allowance.
//
// SAFETY: Google does not stop at the free allowance, it starts charging. So Jarvis counts the
// characters he sends each month on this device and stops using a Cloud voice at SAFE_LIMIT,
// half the free allowance, so the phone and the glasses together stay inside it.

import {LimitReached, type VoiceClip} from './voiceSources';

const URL_TTS = 'https://texttospeech.googleapis.com/v1/text:synthesize';
const KEY_STORAGE = 'jarvis.cloudVoiceKey';
const USAGE_STORAGE = 'jarvis.cloudVoiceUsage';

/** Tried in order. Each kind has its own free monthly allowance. */
const VOICES = [
  {name: 'en-GB-Chirp3-HD-Charon', freePerMonth: 1_000_000, tuned: false},
  {name: 'en-GB-Neural2-D', freePerMonth: 1_000_000, tuned: true},
  {name: 'en-GB-Wavenet-B', freePerMonth: 1_000_000, tuned: true},
];
const SAFE_SHARE = 0.5; // of each free allowance, per device

/** Reads #voicekey=... from the address (removed from view by brain.ts afterwards). */
export function captureCloudKey(params: URLSearchParams): boolean {
  const key = params.get('voicekey')?.replace(/\s+/g, '');
  if (!key) return false;
  localStorage.setItem(KEY_STORAGE, key);
  return true;
}

/** Why the Cloud voice last failed (empty when it worked), shown on screen to help fix setup. */
export let cloudProblem = '';

export function hasCloudKey(): boolean {
  return Boolean(localStorage.getItem(KEY_STORAGE));
}

interface Usage {
  month: string;
  chars: Record<string, number>;
}

function thisMonth(): string {
  // Google's billing month runs on Pacific time.
  return new Date().toLocaleDateString('en-CA', {timeZone: 'America/Los_Angeles'}).slice(0, 7);
}

function usage(): Usage {
  try {
    const u: Usage = JSON.parse(localStorage.getItem(USAGE_STORAGE) ?? 'null');
    if (u && u.month === thisMonth()) return u;
  } catch {
    /* start fresh */
  }
  return {month: thisMonth(), chars: {}};
}

function addUsage(voice: string, chars: number) {
  const u = usage();
  u.chars[voice] = (u.chars[voice] ?? 0) + chars;
  localStorage.setItem(USAGE_STORAGE, JSON.stringify(u));
}

/** Characters used this month on this device, for the screen: e.g. "12,400 of 500,000". */
export function cloudUsageSummary(): string {
  const used = usage().chars[VOICES[0].name] ?? 0;
  return `${used.toLocaleString()} of ${(VOICES[0].freePerMonth * SAFE_SHARE).toLocaleString()}`;
}

/** Finds the sound samples inside the WAV file Google sends back. */
function wavToClip(base64: string): VoiceClip {
  const bytes = Uint8Array.from(atob(base64), c => c.charCodeAt(0));
  const view = new DataView(bytes.buffer);
  let rate = 24000;
  let offset = 0;
  let length = bytes.byteLength;
  if (bytes.byteLength > 12 && String.fromCharCode(...bytes.subarray(0, 4)) === 'RIFF') {
    let pos = 12;
    while (pos + 8 <= bytes.byteLength) {
      const id = String.fromCharCode(...bytes.subarray(pos, pos + 4));
      const size = view.getUint32(pos + 4, true);
      if (id === 'fmt ') rate = view.getUint32(pos + 12, true);
      if (id === 'data') {
        offset = pos + 8;
        length = Math.min(size, bytes.byteLength - offset);
        break;
      }
      pos += 8 + size + (size % 2);
    }
  }
  const pcm = new Int16Array(bytes.buffer.slice(offset, offset + length - (length % 2)));
  return {pcm, rate, source: 'cloud'};
}

/** Plain-language reason a Cloud voice failed, so it can be fixed from the screen. */
function explain(status: number, message: string): string {
  if (/billing/i.test(message)) return 'Cloud voice: billing is not switched on for that Google Cloud project';
  if (/has not been used|is disabled|SERVICE_DISABLED/i.test(message)) return 'Cloud voice: the Text-to-Speech API is not enabled in that project';
  if (/referer|referrer/i.test(message)) return 'Cloud voice: the key does not allow this website address';
  if (/API key not valid|API_KEY_INVALID/i.test(message)) return 'Cloud voice: the voice key was not accepted';
  return `Cloud voice error ${status} ${message}`.trim().slice(0, 140);
}

/**
 * Says the text with the best Cloud voice that still has safe free allowance left.
 * Returns null when there is no Cloud key, so the next voice source is tried.
 */
export async function fromCloud(text: string, signal: AbortSignal): Promise<VoiceClip | null> {
  const key = localStorage.getItem(KEY_STORAGE)?.replace(/\s+/g, '');
  if (!key) return null;
  const used = usage().chars;
  let lastProblem = '';
  let allUsed = true;
  for (const voice of VOICES) {
    if ((used[voice.name] ?? 0) + text.length > voice.freePerMonth * SAFE_SHARE) continue;
    allUsed = false;
    const res = await fetch(URL_TTS, {
      method: 'POST',
      signal,
      headers: {'Content-Type': 'application/json', 'x-goog-api-key': key},
      body: JSON.stringify({
        input: {text},
        voice: {languageCode: 'en-GB', name: voice.name},
        audioConfig: voice.tuned
          ? {audioEncoding: 'LINEAR16', sampleRateHertz: 24000, speakingRate: 0.95, pitch: -2}
          : {audioEncoding: 'LINEAR16', sampleRateHertz: 24000},
      }),
    });
    let data: {audioContent?: string; error?: {message?: string}} | null = null;
    try {
      data = await res.json();
    } catch {
      /* no body */
    }
    if (res.ok && data?.audioContent) {
      addUsage(voice.name, text.length);
      cloudProblem = '';
      return wavToClip(data.audioContent);
    }
    lastProblem = explain(res.status, data?.error?.message ?? '');
    // A voice this project can't use: try the next one. A key or setup problem: stop here.
    if (res.status === 400 && /voice|name/i.test(data?.error?.message ?? '')) continue;
    if (res.status === 429) continue;
    cloudProblem = lastProblem;
    throw new Error(lastProblem);
  }
  cloudProblem = allUsed ? "Cloud voice: this month's safe free allowance is used on this device" : lastProblem || 'Cloud voice unavailable';
  if (allUsed) throw new LimitReached(cloudProblem);
  throw new Error(cloudProblem);
}
