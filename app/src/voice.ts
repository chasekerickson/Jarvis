// Jarvis's voice, using the browser's free built-in speech (if the glasses offer it).

export type VoiceStatus = 'checking' | 'british' | 'other' | 'none';

let chosen: SpeechSynthesisVoice | null = null;

function pickVoice(): VoiceStatus {
  if (!('speechSynthesis' in window)) return 'none';
  const voices = window.speechSynthesis.getVoices();
  if (voices.length === 0) return 'checking';
  const british = voices.filter(v => v.lang?.toLowerCase().replace('_', '-').startsWith('en-gb'));
  const male = british.find(v => /daniel|arthur|george|oliver|male|ryan|thomas/i.test(v.name));
  chosen = male ?? british[0] ?? voices.find(v => v.lang?.toLowerCase().startsWith('en')) ?? voices[0];
  return british.length > 0 ? 'british' : 'other';
}

/** Calls back with the voice status now, and again if the voice list loads later. */
export function watchVoice(onStatus: (s: VoiceStatus) => void): () => void {
  if (!('speechSynthesis' in window)) {
    onStatus('none');
    return () => {};
  }
  const update = () => onStatus(pickVoice());
  update();
  window.speechSynthesis.addEventListener?.('voiceschanged', update);
  // Some browsers never fire the event; give up after a few seconds.
  const timer = window.setTimeout(() => {
    const s = pickVoice();
    onStatus(s === 'checking' ? 'none' : s);
  }, 4000);
  return () => {
    window.clearTimeout(timer);
    window.speechSynthesis.removeEventListener?.('voiceschanged', update);
  };
}

export function speak(text: string): void {
  if (!('speechSynthesis' in window)) return;
  window.speechSynthesis.cancel();
  const utterance = new SpeechSynthesisUtterance(text);
  if (chosen) utterance.voice = chosen;
  utterance.lang = chosen?.lang ?? 'en-GB';
  utterance.rate = 0.95;
  utterance.pitch = 0.9;
  window.speechSynthesis.speak(utterance);
}

export function stopSpeaking(): void {
  if ('speechSynthesis' in window) window.speechSynthesis.cancel();
}
