// Jarvis's "brain": talks to Google's Gemini API.
// The API key is never stored in this code. It arrives once in the address
// (after a # sign, which browsers never send over the internet) and is then
// kept in this device's local storage.

const KEY_STORAGE = 'jarvis.apiKey';
const MODEL_STORAGE = 'jarvis.model';

// Tried in order. "gemini-flash-latest" is Google's always-current alias.
const DEFAULT_MODELS = ['gemini-flash-latest', 'gemini-2.5-flash', 'gemini-2.5-flash-lite'];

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
  if (key || model || voice) {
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
  if (status === 400 && /api key/i.test(detail)) {
    return new JarvisError('Google did not accept the key, sir. It may need re-entering.');
  }
  if (status === 401 || status === 403) {
    return new JarvisError(`Google refused the key, sir (error ${status}). ${detail}`.trim());
  }
  return new JarvisError(`Something went wrong reaching Google (error ${status}). ${detail}`.trim());
}

export async function ask(history: Turn[], question: string, signal?: AbortSignal): Promise<string> {
  const key = getKey();
  if (!key) throw new JarvisError('I have no key yet, sir. Please add it to the app address.');

  const saved = localStorage.getItem(MODEL_STORAGE);
  const models = saved ? [saved, ...DEFAULT_MODELS.filter(m => m !== saved)] : DEFAULT_MODELS;

  const contents = [...history.slice(-8), {role: 'user' as const, text: question}].map(t => ({
    role: t.role,
    parts: [{text: t.text}],
  }));

  let lastError: JarvisError | null = null;
  for (const model of models) {
    let response: Response;
    try {
      response = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`,
        {
          method: 'POST',
          signal,
          headers: {'Content-Type': 'application/json', 'x-goog-api-key': key},
          body: JSON.stringify({
            systemInstruction: {parts: [{text: PERSONA}]},
            contents,
            generationConfig: {maxOutputTokens: 300, temperature: 0.7},
          }),
        },
      );
    } catch (err) {
      if (signal?.aborted) throw err;
      throw new JarvisError("I can't reach the internet just now, sir.");
    }

    if (response.ok) {
      const data = await response.json();
      const text: string = (data?.candidates?.[0]?.content?.parts ?? [])
        .map((p: {text?: string}) => p.text ?? '')
        .join('')
        .trim();
      if (!text) throw new JarvisError('I had nothing to say to that, sir. Perhaps rephrase?');
      localStorage.setItem(MODEL_STORAGE, model); // remember the model that works
      return text;
    }

    let detail = '';
    try {
      detail = (await response.json())?.error?.message ?? '';
    } catch {
      /* ignore */
    }
    lastError = friendlyError(response.status, detail);
    // Model not found or not offered on this tier: try the next one.
    if (response.status === 404 || (response.status === 400 && /model/i.test(detail))) continue;
    throw lastError;
  }
  throw lastError ?? new JarvisError('No Gemini model was available, sir.');
}
