import {useEffect, useRef, useState} from 'react';
import {
  App as WearablesApp,
  Button,
  ButtonRail,
  InputTextView,
  Page,
  Panel,
  ScrollView,
  TextColor,
  TextStyle,
  TextView,
} from '@wearables-ui-toolkit/mrbd';
import {ask, captureKeyFromAddress, hasKey, JarvisError, type Answer, type Turn} from './brain';
import {loadMemory, takeDueReminders, watchMemory, type MemoryItem} from './memory';
import {primeAudio, speak, stopSpeaking, voiceProblem, watchSpeaking, watchVoice, type VoiceStatus} from './voice';
import {Hud, type HudMode} from './Hud';

const APP_VERSION = 'v6';

/** How often Jarvis checks whether a reminder has come due while the app is open. */
const REMINDER_CHECK_MS = 30000;

interface Exchange extends Answer {
  question: string;
}

captureKeyFromAddress();

const HUD_VOICE: Record<VoiceStatus, string> = {
  checking: 'VOICE · CHECKING',
  google: 'VOICE · NATURAL',
  'google-limit': 'VOICE · BACKUP (LIMIT)',
  'built-in': 'VOICE · BACKUP',
  none: 'VOICE · OFFLINE',
};

const VOICE_LABEL: Record<VoiceStatus, string> = {
  checking: 'Voice: checking…',
  google: 'Voice: Google natural voice',
  'google-limit': 'Voice: built-in (Google voice limit reached, try again shortly)',
  'built-in': 'Voice: built-in (Google voice unavailable)',
  none: 'Voice: not available on this device',
};

export default function App() {
  const [turns, setTurns] = useState<Turn[]>([]);
  const [question, setQuestion] = useState('');
  const [thinking, setThinking] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [voice, setVoice] = useState<VoiceStatus>('checking');
  const [talking, setTalking] = useState(false);
  const [searching, setSearching] = useState(false);
  const [answers, setAnswers] = useState<Exchange[]>([]);
  const [memoryCount, setMemoryCount] = useState(() => loadMemory().length);
  const [dueReminders, setDueReminders] = useState<MemoryItem[]>([]);
  const [keyReady] = useState(hasKey);
  const pending = useRef<AbortController | null>(null);

  useEffect(() => watchVoice(setVoice), []);
  useEffect(() => watchSpeaking(setTalking), []);
  useEffect(() => watchMemory(() => setMemoryCount(loadMemory().length)), []);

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

  // Stop talking and cancel work when the app is hidden.
  useEffect(() => {
    const onHide = () => {
      if (document.visibilityState === 'hidden') {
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

  async function handleSend(text: string) {
    const q = text.trim();
    if (!q || thinking) return;
    primeAudio();
    setQuestion('');
    setError(null);
    setThinking(true);
    setSearching(false);
    setDueReminders([]);
    stopSpeaking();
    pending.current?.abort();
    const controller = new AbortController();
    pending.current = controller;
    try {
      const answer = await ask(turns, q, controller.signal, () => setSearching(true));
      setTurns(prev => [...prev, {role: 'user', text: q}, {role: 'model', text: answer.text}]);
      setAnswers(prev => [{...answer, question: q}, ...prev]);
      void speak(answer.text);
    } catch (err) {
      if (controller.signal.aborted) return;
      const message = err instanceof JarvisError ? err.message : 'Something went wrong, sir.';
      setError(message);
      void speak(message);
    } finally {
      if (pending.current === controller) {
        setThinking(false);
        setSearching(false);
      }
    }
  }

  function lastSpoken(): string {
    if (error) return error;
    if (dueReminders.length) return `A reminder, sir: ${dueReminders.map(r => r.text).join('. ')}`;
    return answers[0]?.text ?? 'At your service, sir.';
  }

  const hudMode: HudMode = !keyReady
    ? 'offline'
    : searching
      ? 'searching'
      : thinking
        ? 'thinking'
        : talking
          ? 'speaking'
          : 'standby';

  return (
    <WearablesApp>
      <Page headerText="JARVIS" enableSystemBarInset={false}>
        <div className="action-page-shell">
          <ScrollView insetForHeader ariaLabel="Jarvis answers" tabIndex={0}>
            <Panel width="100%">
              <div className="content-inset" aria-live="polite">
                <Hud
                  mode={hudMode}
                  voiceLabel={`${HUD_VOICE[voice]} · ${APP_VERSION.toUpperCase()}`}
                  memoryLabel={dueReminders.length ? `REMINDER · ${dueReminders.length}` : `MEMORY · ${memoryCount}`}
                  description={`Jarvis ${hudMode}. ${VOICE_LABEL[voice]}.`}
                />
                {!keyReady ? (
                  <>
                    <TextView as="p" textStyle={TextStyle.BODY2_EMPHASIZED}>
                      Awaiting my key, sir.
                    </TextView>
                    <TextView as="p" textStyle={TextStyle.BODY2}>
                      Add your Gemini key to the end of this app&apos;s address as #key=… in the Meta AI app.
                    </TextView>
                  </>
                ) : null}

                {error ? (
                  <TextView as="p" textStyle={TextStyle.BODY2_EMPHASIZED}>
                    {error}
                  </TextView>
                ) : null}

                {dueReminders.map(r => (
                  <TextView as="p" key={r.id} textStyle={TextStyle.BODY2_EMPHASIZED}>
                    {`Reminder: ${r.text}`}
                  </TextView>
                ))}

                {thinking ? (
                  <TextView as="p" textStyle={TextStyle.BODY2}>
                    {searching ? 'Searching the web, sir…' : 'One moment, sir…'}
                  </TextView>
                ) : null}

                {keyReady && answers.length === 0 && dueReminders.length === 0 && !thinking && !error ? (
                  <TextView as="p" textStyle={TextStyle.BODY2_EMPHASIZED}>
                    Good day, sir. Pinch the box below and speak your question.
                  </TextView>
                ) : null}

                {answers.map((ex, i) => (
                  <div className="exchange" key={answers.length - i}>
                    <TextView as="p" textStyle={TextStyle.META1}>
                      {ex.question}
                    </TextView>
                    <TextView as="p" textStyle={i === 0 ? TextStyle.BODY2_EMPHASIZED : TextStyle.BODY2}>
                      {ex.text}
                    </TextView>
                    {ex.memoryNote ? (
                      <TextView as="p" textStyle={TextStyle.META2} textColor={TextColor.SECONDARY}>
                        {ex.memoryNote}
                      </TextView>
                    ) : null}
                    {ex.sources.length ? (
                      <TextView as="p" textStyle={TextStyle.META2} textColor={TextColor.SECONDARY}>
                        {`Source: ${ex.sources.join(', ')}`}
                      </TextView>
                    ) : null}
                    {ex.webProblem ? (
                      <TextView as="p" textStyle={TextStyle.META2} textColor={TextColor.SECONDARY}>
                        {`Reason: ${ex.webProblem}`}
                      </TextView>
                    ) : null}
                  </div>
                ))}

                {voice !== 'google' && voiceProblem ? (
                  <TextView as="p" textStyle={TextStyle.META2}>
                    {`Reason: ${voiceProblem}`}
                  </TextView>
                ) : null}
              </div>
            </Panel>
          </ScrollView>
          <div className="action-dock">
            <ButtonRail>
              <Button
                title="Speak again"
                onClick={() => {
                  primeAudio();
                  void speak(lastSpoken());
                }}
                aria-label="Speak the last answer again"
              />
            </ButtonRail>
            <InputTextView
              text={question}
              hint="Ask Jarvis"
              actionLabel="Ask"
              onTextChange={setQuestion}
              onSend={handleSend}
              showLoader={thinking}
              loadingLabel="Jarvis is thinking"
              inputProps={{'aria-label': 'Your question for Jarvis', maxLength: 500}}
            />
          </div>
        </div>
      </Page>
    </WearablesApp>
  );
}
