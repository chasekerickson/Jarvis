import {captureHfKey} from './scan/hfKey';
import {captureFalKey} from './scan/falTrellis';
import {captureVoiceKey} from './georgeVoice';
import {weatherReport, WeatherError} from './weather';
import {captureBackupVoiceChoice} from './backupVoice';
import {addMemories, forgetMemories, memoryForPrompt, type MemoryKind} from './memory';

// Jarvis's "brain": talks to Google's Gemini API.
// The API key is never stored in this code. It arrives once in the address
// (after a # sign, which browsers never send over the internet) and is then
// kept in this device's local storage.

const KEY_STORAGE = 'jarvis.apiKey';
// Only set by an explicit #model= in the address. (The old 'jarvis.model' remembered
// whichever model last worked, which kept Jarvis stuck on a slow one; it is cleared.)
const MODEL_STORAGE = 'jarvis.modelChoice';
localStorage.removeItem('jarvis.model');

// Tried in order, fastest first. Flash-Lite answers in about a second; the full
// Flash model is smarter but often takes 6 seconds or more, and is kept as a backup.
const DEFAULT_MODELS = ['gemini-flash-lite-latest', 'gemini-3.5-flash-lite', 'gemini-flash-latest', 'gemini-3.1-flash-lite'];
/** A model that hasn't answered by then is skipped for the next one. */
const MODEL_WAIT_MS = 12000;

const PERSONA = [
  'You are Jarvis, a personal AI assistant shown on smart glasses and heard through small speakers.',
  'Personality: a calm, courteous, quietly witty British butler. Unflappable, precise, loyal.',
  'Address the user as "sir" now and then, not in every sentence.',
  'Answer in one or two short sentences, at most 25 words, unless the user explicitly asks for more detail.',
  'Use plain spoken English only: no markdown, no lists, no emoji, no symbols that do not read aloud well.',
  'If you do not know something or it needs live information you lack, say so briefly and honestly.',
  'You are an original character. Never claim to be from any film, comic or franchise.',
].join(' ');

export interface Turn {
  role: 'user' | 'model';
  text: string;
}

/** Reads #key=... (and optional #model=... / #voice=...) from the address, saves it, then hides it. */
export function captureKeyFromAddress(): void {
  const hash = window.location.hash.replace(/^#/, '');
  if (!hash) return;
  const params = new URLSearchParams(hash);
  // Remove any spaces or line breaks that sneak in when copying the key.
  const key = params.get('key')?.replace(/\s+/g, '');
  const model = params.get('model')?.trim();
  const voice = params.get('voice')?.trim();
  if (key) localStorage.setItem(KEY_STORAGE, key);
  if (model) localStorage.setItem(MODEL_STORAGE, model);
  if (voice) localStorage.setItem('jarvis.voiceName', voice);
  // #voicekey=... is the DeepInfra key for George's voice. (The old Google voice key is tidied away.)
  const voiceKey = captureVoiceKey(params);
  localStorage.removeItem('jarvis.cloudVoiceKey');
  const backupChoice = captureBackupVoiceChoice(params);
  const hfKey = captureHfKey(params);
  const falKey = captureFalKey(params);
  if (key || model || voice || voiceKey || backupChoice || hfKey || falKey) {
    // Remove the key from the visible address so it is not left lying around.
    history.replaceState(history.state, '', window.location.pathname + window.location.search);
  }
}

export function getKey(): string | null {
  return localStorage.getItem(KEY_STORAGE)?.replace(/\s+/g, '') || null;
}

export function hasKey(): boolean {
  return Boolean(localStorage.getItem(KEY_STORAGE));
}

export class JarvisError extends Error {}

function friendlyError(status: number, detail: string): JarvisError {
  if (status === 429) {
    return new JarvisError(
      "I'm afraid we've reached Google's free limit for the moment, sir. Do try again in a minute.",
    );
  }
  if (status === 503 || status === 500 || status === 504) {
    return new JarvisError("Google's AI is very busy at the moment, sir. Do try again in a minute.");
  }
  if (status === 400 && /api key/i.test(detail)) {
    return new JarvisError('Google did not accept the key, sir. It may need re-entering.');
  }
  if (status === 401 || status === 403) {
    return new JarvisError(`Google refused the key, sir (error ${status}). ${detail}`.trim());
  }
  return new JarvisError(`Something went wrong reaching Google (error ${status}). ${detail}`.trim());
}

export interface Answer {
  text: string;
  /** Websites the answer came from, when Jarvis searched the web. */
  sources: string[];
  /** Set when a web search was wanted but Google would not run it. */
  webProblem?: string;
  /** Short note about memory changes, e.g. "Saved: call Mum at 5". */
  memoryNote?: string;
  /** For spoken questions: what Jarvis heard you say. */
  heard?: string;
  /** You said goodbye, so voice chat should end. */
  endChat?: boolean;
  /** The user asked Jarvis to scan what they are looking at. */
  scan?: boolean;
  /** The user asked to turn hand control on or off. */
  hand?: 'on' | 'off';
  /** The sound clip held no clear speech for Jarvis (noise, other people): say nothing. */
  ignored?: boolean;
}

/** A question typed or dictated as text, or a spoken clip from voice chat. */
export type Question = string | {audioWav: string};

const MEMORY_RULES = [
  'You also manage a small personal memory for the user (notes, reminders, facts), listed below with ids.',
  'When the user asks you to remember, note, or save something, add it to "remember" and confirm briefly.',
  'Use kind "reminder" when there is a time to be reminded; give "due" as a full ISO 8601 date-time with the local offset, worked out from the current time below. Otherwise leave "due" empty.',
  'Use kind "fact" for lasting facts about the user or their world (names, preferences, gear), and "note" for anything else.',
  'When the user asks you to forget or delete something, put the matching ids in "forget".',
  'Answer questions about what you remember using only the memory list.',
  'Some user messages are audio clips from a live voice conversation. For those, write exactly what the user said in "heard".',
  'If an audio clip has no clear speech meant for you (silence, noise, music, other people talking among themselves, or only a few unclear words), set "heard" and "reply" to empty strings and do nothing else.',
  'Set "end_chat" to true only when the user clearly ends the conversation (for example "goodbye", "that will be all", "stop listening"), and reply with a brief farewell.',
  'Set "scan" to true when the user asks you to scan something, or to make a 3D model or hologram of what they are looking at (for example "scan this", "Jarvis, scan that", "make a hologram of this"). Then reply with a brief line such as "Scanning now, sir." and set nothing else.',
  'Set "hand_mode" to "on" or "off" when the user asks to turn hand control (hand tracking, hand mode, controlling Jarvis with their hand) on or off, with a brief reply such as "Hand control on, sir."; otherwise "none".',
  'Set "weather" to true when the user asks about the weather, temperature, forecast, rain, snow, wind, sunrise or sunset. Put the place they named in "weather_place", or leave it empty for where they are now. Keep "reply" to a brief holding line, and leave "needs_web" false.',
  'Set "needs_web" to true only when answering properly needs current or live information from the internet (news, scores, prices, opening hours, recent events, facts you are unsure of). Then give a short Google-style "web_query" and keep "reply" to a brief holding line.',
].join(' ');

const RESPONSE_SCHEMA = {
  type: 'OBJECT',
  properties: {
    heard: {type: 'STRING'},
    reply: {type: 'STRING'},
    end_chat: {type: 'BOOLEAN'},
    scan: {type: 'BOOLEAN'},
    hand_mode: {type: 'STRING', enum: ['on', 'off', 'none']},
    needs_web: {type: 'BOOLEAN'},
    web_query: {type: 'STRING'},
    weather: {type: 'BOOLEAN'},
    weather_place: {type: 'STRING'},
    remember: {
      type: 'ARRAY',
      items: {
        type: 'OBJECT',
        properties: {
          kind: {type: 'STRING', enum: ['note', 'reminder', 'fact']},
          text: {type: 'STRING'},
          due: {type: 'STRING'},
        },
        required: ['kind', 'text'],
      },
    },
    forget: {type: 'ARRAY', items: {type: 'STRING'}},
  },
  required: ['reply', 'needs_web'],
};

const API = 'https://generativelanguage.googleapis.com/v1beta/models';

/** How long to wait before going round the models again when Google was busy for all of them. */
const BUSY_RETRY_MS = 2500;

function pause(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    const timer = window.setTimeout(resolve, ms);
    signal?.addEventListener('abort', () => (window.clearTimeout(timer), reject(new DOMException('Aborted', 'AbortError'))), {once: true});
  });
}

/**
 * Sends one request, trying each Gemini model in turn until one is available. If Google is
 * busy for every model, it waits a moment and goes round once more before giving up.
 */
async function callGemini(body: object, signal?: AbortSignal, onlyModels?: string[]): Promise<{data: any; status: number; detail: string}> {
  const first = await tryModels(body, signal, onlyModels);
  if (![500, 503, 504].includes(first.status)) return first;
  await pause(BUSY_RETRY_MS, signal);
  return tryModels(body, signal, onlyModels);
}

async function tryModels(body: object, signal?: AbortSignal, onlyModels?: string[]): Promise<{data: any; status: number; detail: string}> {
  const key = getKey();
  if (!key) throw new JarvisError('I have no key yet, sir. Please add it to the app address.');
  const saved = localStorage.getItem(MODEL_STORAGE);
  const models = onlyModels ?? (saved ? [saved, ...DEFAULT_MODELS.filter(m => m !== saved)] : DEFAULT_MODELS);

  let last: {data: any; status: number; detail: string} = {data: null, status: 0, detail: ''};
  for (const model of models) {
    let response: Response;
    const slow = new AbortController();
    const stopSlow = () => slow.abort();
    signal?.addEventListener('abort', stopSlow);
    const timer = window.setTimeout(stopSlow, MODEL_WAIT_MS);
    try {
      response = await fetch(`${API}/${encodeURIComponent(model)}:generateContent`, {
        method: 'POST',
        signal: slow.signal,
        headers: {'Content-Type': 'application/json', 'x-goog-api-key': key},
        body: JSON.stringify(body),
      });
      if (response.ok) return {data: await response.json(), status: 200, detail: ''};
    } catch (err) {
      if (signal?.aborted) throw err;
      if (slow.signal.aborted) {
        last = {data: null, status: 504, detail: 'took too long'};
        continue; // too slow: try the next model
      }
      throw new JarvisError("I can't reach the internet just now, sir.");
    } finally {
      window.clearTimeout(timer);
      signal?.removeEventListener('abort', stopSlow);
    }
    let detail = '';
    try {
      detail = (await response.json())?.error?.message ?? '';
    } catch {
      /* ignore */
    }
    last = {data: null, status: response.status, detail};
    // Model not found or not offered on this tier: try the next one.
    if (response.status === 404 || (response.status === 400 && /model/i.test(detail))) continue;
    // Google busy (503 "overloaded") or a hiccup (500): try the next model.
    if (response.status === 503 || response.status === 500) continue;
    return last;
  }
  return last;
}

function textOf(data: any): string {
  return (data?.candidates?.[0]?.content?.parts ?? [])
    .filter((p: {thought?: boolean}) => !p.thought)
    .map((p: {text?: string}) => p.text ?? '')
    .join('')
    .trim();
}

function nowLine(): string {
  const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
  return `Current local date and time: ${new Date().toString()} (time zone ${tz}).`;
}

export async function ask(
  history: Turn[],
  question: Question,
  signal?: AbortSignal,
  onSearching?: () => void,
): Promise<Answer> {
  const spoken = typeof question !== 'string';
  const past = history.slice(-8).map(t => ({role: t.role, parts: [{text: t.text}] as object[]}));
  const contents = [
    ...past,
    {
      role: 'user',
      parts: spoken
        ? [{inlineData: {mimeType: 'audio/wav', data: question.audioWav}}, {text: '(Spoken message from the user in our voice conversation.)'}]
        : [{text: question}],
    },
  ];

  // Step 1: answer from Jarvis's own knowledge and memory, and decide if the web is needed.
  const first = await callGemini(
    {
      systemInstruction: {
        parts: [{text: `${PERSONA}\n\n${MEMORY_RULES}\n\n${nowLine()}\n\nMEMORY:\n${memoryForPrompt()}`}],
      },
      contents,
      generationConfig: {
        maxOutputTokens: 2048,
        temperature: 0.7,
        responseMimeType: 'application/json',
        responseSchema: RESPONSE_SCHEMA,
      },
    },
    signal,
  );
  if (first.status !== 200) throw friendlyError(first.status, first.detail);

  let plan: {heard?: string; end_chat?: boolean; scan?: boolean; hand_mode?: string; reply?: string; needs_web?: boolean; web_query?: string; weather?: boolean; weather_place?: string; remember?: {kind: MemoryKind; text: string; due?: string}[]; forget?: string[]};
  try {
    plan = JSON.parse(textOf(first.data));
  } catch {
    plan = {reply: textOf(first.data)};
  }

  const heard = spoken ? plan.heard?.trim() ?? '' : question;
  if (spoken && (!heard || !plan.reply?.trim() && !plan.needs_web && !plan.weather)) {
    return {text: '', sources: [], ignored: true};
  }
  const endChat = Boolean(plan.end_chat);
  if (plan.scan) return {text: plan.reply?.trim() || 'Scanning now, sir.', sources: [], heard, scan: true};
  if (plan.hand_mode === 'on' || plan.hand_mode === 'off') {
    const hand = plan.hand_mode;
    return {text: plan.reply?.trim() || `Hand control ${hand}, sir.`, sources: [], heard, hand, endChat: Boolean(plan.end_chat)};
  }

  // Apply memory changes.
  const notes: string[] = [];
  const added = addMemories(plan.remember ?? []);
  if (added.length) notes.push(`Saved: ${added.map(a => a.text).join('; ')}`);
  const removed = forgetMemories(plan.forget ?? []);
  if (removed) notes.push(`Forgot ${removed} item${removed === 1 ? '' : 's'}`);
  const memoryNote = notes.join(' · ') || undefined;

  // Weather comes from a free weather service (no web search needed).
  if (plan.weather) {
    onSearching?.();
    try {
      const {report, place} = await weatherReport(plan.weather_place ?? '');
      const answer = await callGemini(
        {
          systemInstruction: {parts: [{text: `${PERSONA} Answer the user's weather question using only this report. ${nowLine()}\n\n${report}`}]},
          contents: [...past, {role: 'user', parts: [{text: heard}]}],
          generationConfig: {maxOutputTokens: 512, temperature: 0.4},
        },
        signal,
      );
      const text = answer.status === 200 ? textOf(answer.data).trim() : '';
      return {text: text || report.split('\n').slice(0, 2).join(' '), sources: [`Open-Meteo · ${place}`], memoryNote, heard, endChat};
    } catch (err) {
      if (signal?.aborted) throw err;
      const text = err instanceof WeatherError ? err.message : "I'm afraid the weather service isn't answering just now, sir.";
      return {text, sources: [], memoryNote, heard, endChat};
    }
  }

  if (!plan.needs_web) {
    const text = plan.reply?.trim();
    if (!text) throw new JarvisError('I had nothing to say to that, sir. Perhaps rephrase?');
    return {text, sources: [], memoryNote, heard, endChat};
  }

  // Step 2: search the web with Google (grounding), then answer briefly.
  onSearching?.();
  const query = plan.web_query?.trim() || heard;
  const second = await callGemini(
    {
      systemInstruction: {
        parts: [{text: `${PERSONA} Use Google Search to answer with current information. ${nowLine()}`}],
      },
      contents: [...past, {role: 'user', parts: [{text: `${heard}\n(Search for: ${query})`}]}],
      tools: [{google_search: {}}],
      generationConfig: {maxOutputTokens: 2048, temperature: 0.4},
    },
    signal,
  );

  if (second.status !== 200) {
    const why = second.status === 429 ? 'Google’s free search limit was reached' : second.status === 503 ? 'Google is very busy right now; try again in a minute' : `Google search refused (error ${second.status}) ${second.detail}`.trim();
    return {
      text: "I'm afraid I can't search the web just now, sir, so I'd rather not guess.",
      sources: [],
      webProblem: why.slice(0, 160),
      memoryNote,
      heard,
      endChat,
    };
  }

  const text = textOf(second.data);
  const chunks: {web?: {title?: string; uri?: string}}[] = second.data?.candidates?.[0]?.groundingMetadata?.groundingChunks ?? [];
  const sources = [...new Set(chunks.map(c => c.web?.title?.trim()).filter((t): t is string => Boolean(t)))].slice(0, 3);
  if (!text) throw new JarvisError('The search came back empty, sir. Perhaps rephrase?');
  return {text, sources, memoryNote, heard, endChat};
}

/**
 * One structured request to Gemini in Jarvis's persona: give it text, photos or voice clips
 * (as Gemini "parts") and a JSON schema, get the parsed reply back.
 */
export async function askJson<T>(instructions: string, parts: object[], schema: object, signal?: AbortSignal): Promise<T> {
  const res = await callGemini(
    {
      systemInstruction: {parts: [{text: `${PERSONA}\n\n${instructions}`}]},
      contents: [{role: 'user', parts}],
      generationConfig: {responseMimeType: 'application/json', responseSchema: schema},
    },
    signal,
  );
  if (res.status !== 200) throw friendlyError(res.status, res.detail);
  try {
    return JSON.parse(textOf(res.data));
  } catch {
    throw new JarvisError('Google sent back something I could not read, sir.');
  }
}

/**
 * A plain request to particular Gemini models, for special jobs (such as tracing an
 * object's outline, which only some models can do). Returns the reply text.
 */
export async function askGeminiText(body: object, models: string[], signal?: AbortSignal): Promise<string> {
  const res = await callGemini(body, signal, models);
  if (res.status !== 200) throw friendlyError(res.status, res.detail);
  return textOf(res.data);
}
