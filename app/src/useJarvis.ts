// Jarvis's behaviour: answering questions, the voice-chat loop, reminders and memory.
// The screen (App.tsx) only draws what this hook reports.

import {useEffect, useRef, useState} from 'react';
import {ask, hasKey, JarvisError, type Answer, type Question, type Turn} from './brain';
import {loadMemory, takeDueReminders, watchMemory, type MemoryItem} from './memory';
import {
  getAudioContext,
  playCue,
  primeAudio,
  speak,
  stopSpeaking,
  watchSpeaking,
  watchVoice,
  watchVoiceShape,
  type VoiceStatus,
} from './voice';
import {pickGreeting} from './greetings';
import {startHand, stopHand} from './hand/handControl';

function setHandControl(on: boolean) {
  if (on) startHand();
  else stopHand();
}
import {MicError, startListening, type Listener} from './listen';
import {setHudLevel, setHudVoice} from './Hud';

/** How often Jarvis checks whether a reminder has come due while the app is open. */
const REMINDER_CHECK_MS = 30000;

/** End voice chat after this many failed answers in a row (usually Google's free limit). */
const MAX_ERRORS_IN_A_ROW = 2;

export interface Exchange extends Answer {
  question: string;
}

export type ChatState = 'off' | 'starting' | 'listening' | 'hearing' | 'thinking' | 'speaking';

/** onScan runs when the user asks Jarvis (by voice or typing) to scan something. */
export function useJarvis(onScan: () => void) {
  const onScanRef = useRef(onScan);
  onScanRef.current = onScan;
  const [question, setQuestion] = useState('');
  const [busy, setBusy] = useState(false); // answering a typed question
  const [searching, setSearching] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [voice, setVoice] = useState<VoiceStatus>('checking');
  const [talking, setTalking] = useState(false);
  const [latest, setLatest] = useState<Exchange | null>(null);
  const [memoryCount, setMemoryCount] = useState(() => loadMemory().length);
  const [dueReminders, setDueReminders] = useState<MemoryItem[]>([]);
  const [chat, setChatView] = useState<ChatState>('off');
  const [greeting, setGreeting] = useState<string | null>(null);
  // True when the glasses blocked sound at start-up, so the greeting is said at the first pinch.
  const greetingUnsaid = useRef(false);
  const [keyReady] = useState(hasKey);

  // Values the voice-chat loop reads while it waits on the microphone and Google.
  const chatRef = useRef<ChatState>('off');
  const listener = useRef<Listener | null>(null);
  const turns = useRef<Turn[]>([]);
  const pending = useRef<AbortController | null>(null);
  const errorsInRow = useRef(0);

  // Read through a function so TypeScript doesn't assume it can't change while we wait.
  const chatNow = (): ChatState => chatRef.current;
  const setChat = (s: ChatState) => {
    chatRef.current = s;
    setChatView(s);
  };

  useEffect(() => watchVoice(setVoice), []);
  useEffect(() => watchSpeaking(setTalking), []);
  // The HUD follows the shape of Jarvis's actual voice while he speaks.
  useEffect(() => watchVoiceShape(setHudVoice), []);
  useEffect(() => watchMemory(() => setMemoryCount(loadMemory().length)), []);

  // Start-up sound, if the glasses allow sound before the first pinch.
  useEffect(() => {
    const opened = performance.now();
    getAudioContext()
      ?.resume()
      .then(() => {
        if (performance.now() - opened < 1500) playCue('boot');
      })
      .catch(() => {});
  }, []);

  // Show reminders that have come due (on opening, when the glasses wake, and while open).
  useEffect(() => {
    let intervalId = 0;
    const check = () => {
      const due = takeDueReminders();
      if (due.length) setDueReminders(prev => [...due, ...prev]);
    };
    const start = () => {
      check();
      intervalId = window.setInterval(check, REMINDER_CHECK_MS);
    };
    const onVisibility = () => {
      window.clearInterval(intervalId);
      if (document.visibilityState === 'visible') start();
    };
    start();
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      window.clearInterval(intervalId);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, []);

  // Stop talking, listening and any work when the app is hidden.
  useEffect(() => {
    const onHide = () => {
      if (document.visibilityState === 'hidden') {
        endChat(false);
        stopSpeaking();
        pending.current?.abort();
      }
    };
    document.addEventListener('visibilitychange', onHide);
    window.addEventListener('pagehide', onHide);
    return () => {
      document.removeEventListener('visibilitychange', onHide);
      window.removeEventListener('pagehide', onHide);
    };
  }, []);

  /** Sends a question to Google and records the exchange. Returns null if it was cancelled. */
  async function getAnswer(q: Question): Promise<Answer | null> {
    pending.current?.abort();
    const controller = new AbortController();
    pending.current = controller;
    setSearching(false);
    try {
      const answer = await ask(turns.current, q, controller.signal, () => setSearching(true));
      if (controller.signal.aborted) return null;
      if (!answer.ignored) {
        const heard = answer.heard ?? (typeof q === 'string' ? q : '');
        const added: Turn[] = [
          {role: 'user', text: heard},
          {role: 'model', text: answer.text},
        ];
        turns.current = [...turns.current, ...added].slice(-16);
        setLatest({...answer, question: heard});
        setError(null);
        setDueReminders([]);
      }
      errorsInRow.current = 0;
      return answer;
    } catch (err) {
      if (controller.signal.aborted) return null;
      errorsInRow.current++;
      throw err;
    } finally {
      if (pending.current === controller) setSearching(false);
    }
  }

  // ---------- Typed or dictated questions (the "Type or dictate" box) ----------

  async function handleSend(text: string) {
    const q = text.trim();
    if (!q || busy) return;
    primeAudio();
    greetingUnsaid.current = false;
    endChat(false);
    setQuestion('');
    setError(null);
    setBusy(true);
    stopSpeaking();
    try {
      const answer = await getAnswer(q);
      if (answer) void speak(answer.text);
      if (answer?.scan) onScanRef.current();
      if (answer?.hand) setHandControl(answer.hand === 'on');
    } catch (err) {
      const message = err instanceof JarvisError ? err.message : 'Something went wrong, sir.';
      setError(message);
      void speak(message);
    } finally {
      setBusy(false);
    }
  }

  // ---------- Voice chat: listen, answer out loud, listen again ----------

  /** Called once the start-up animation finishes: show and (if sound is allowed yet) say hello. */
  function greet() {
    if (!keyReady) return;
    const line = pickGreeting(new Date(), dueReminders.length);
    setGreeting(line);
    if (getAudioContext()?.state === 'running') void speak(line);
    else greetingUnsaid.current = true;
  }

  async function startChat() {
    primeAudio();
    if (!keyReady) {
      setError('I need my Gemini key before we can talk, sir.');
      return;
    }
    stopSpeaking();
    setError(null);
    setDueReminders([]);
    errorsInRow.current = 0;
    setChat('starting');
    let mic: Listener;
    try {
      mic = await startListening({
        onLevel: setHudLevel,
        onSpeechStart: () => {
          if (chatRef.current === 'listening') setChat('hearing');
        },
        onUtterance: wav => void handleUtterance(wav),
        onIdle: () => {
          endChat(true);
          setError('Voice chat ended after two quiet minutes, sir. Pinch Voice chat to resume.');
        },
      });
    } catch (err) {
      setChat('off');
      setError(err instanceof MicError ? err.message : 'The microphone would not start, sir.');
      return;
    }
    if (chatRef.current !== 'starting') {
      mic.stop(); // ended while the microphone was starting
      return;
    }
    listener.current = mic;
    if (greetingUnsaid.current && greeting) {
      // First pinch after opening: say hello, then start listening.
      greetingUnsaid.current = false;
      mic.pause();
      setChat('speaking');
      await speak(greeting);
      if (chatNow() !== 'speaking') return;
    }
    listenAgain();
  }

  function listenAgain() {
    setChat('listening');
    playCue('listen');
    listener.current?.resume();
  }

  async function handleUtterance(wav: string) {
    if (chatRef.current === 'off') return;
    setChat('thinking');
    let reply: string;
    let finish = false;
    try {
      const answer = await getAnswer({audioWav: wav});
      if (!answer || chatRef.current !== 'thinking') return;
      if (answer.ignored) {
        // Just noise or someone else talking: keep listening quietly.
        setChat('listening');
        listener.current?.resume();
        return;
      }
      if (answer.hand) setHandControl(answer.hand === 'on');
      if (answer.scan) {
        endChat(false);
        void speak(answer.text);
        onScanRef.current();
        return;
      }
      reply = answer.text;
      finish = Boolean(answer.endChat);
    } catch (err) {
      if (chatRef.current !== 'thinking') return;
      reply = err instanceof JarvisError ? err.message : 'Something went wrong, sir.';
      setError(reply);
      finish = errorsInRow.current >= MAX_ERRORS_IN_A_ROW;
    }
    setChat('speaking');
    await speak(reply);
    if (chatNow() !== 'speaking') return; // interrupted or ended meanwhile
    if (finish) endChat(true);
    else listenAgain();
  }

  /** Cut Jarvis off mid-sentence and go straight back to listening. */
  function interrupt() {
    if (chatRef.current !== 'speaking') return;
    setChat('listening');
    stopSpeaking();
    listenAgain();
  }

  function endChat(withCue: boolean) {
    if (chatRef.current === 'off') return;
    setChat('off');
    listener.current?.stop();
    listener.current = null;
    pending.current?.abort();
    setHudLevel(0);
    if (withCue) playCue('end');
  }

  return {
    greeting,
    greet,
    question,
    setQuestion,
    busy,
    searching,
    error,
    voice,
    talking,
    latest,
    memoryCount,
    dueReminders,
    chat,
    keyReady,
    handleSend,
    startChat,
    interrupt,
    endChat,
  };
}
