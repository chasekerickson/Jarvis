import {useEffect, useRef, useState} from 'react';
import {
  App as WearablesApp,
  Button,
  ButtonRail,
  InputTextView,
  Page,
  Panel,
  ScrollView,
  TextStyle,
  TextView,
} from '@wearables-ui-toolkit/mrbd';
import {ask, captureKeyFromAddress, hasKey, JarvisError, type Turn} from './brain';
import {primeAudio, speak, stopSpeaking, voiceProblem, watchSpeaking, watchVoice, type VoiceStatus} from './voice';
import {Hud, type HudMode} from './Hud';

const APP_VERSION = 'v5';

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
  const [keyReady] = useState(hasKey);
  const pending = useRef<AbortController | null>(null);

  useEffect(() => watchVoice(setVoice), []);
  useEffect(() => watchSpeaking(setTalking), []);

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
    stopSpeaking();
    pending.current?.abort();
    const controller = new AbortController();
    pending.current = controller;
    try {
      const answer = await ask(turns, q, controller.signal);
      setTurns(prev => [...prev, {role: 'user', text: q}, {role: 'model', text: answer}]);
      void speak(answer);
    } catch (err) {
      if (controller.signal.aborted) return;
      const message = err instanceof JarvisError ? err.message : 'Something went wrong, sir.';
      setError(message);
      void speak(message);
    } finally {
      if (pending.current === controller) setThinking(false);
    }
  }

  function lastSpoken(): string {
    if (error) return error;
    const last = turns[turns.length - 1];
    return last?.role === 'model' ? last.text : 'At your service, sir.';
  }

  const hudMode: HudMode = !keyReady ? 'offline' : thinking ? 'thinking' : talking ? 'speaking' : 'standby';

  // Newest exchange first, so the latest answer is always at the top.
  const exchanges: {q: string; a: string}[] = [];
  for (let i = 0; i + 1 < turns.length; i += 2) exchanges.unshift({q: turns[i].text, a: turns[i + 1].text});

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

                {thinking ? (
                  <TextView as="p" textStyle={TextStyle.BODY2}>
                    One moment, sir…
                  </TextView>
                ) : null}

                {keyReady && exchanges.length === 0 && !thinking && !error ? (
                  <TextView as="p" textStyle={TextStyle.BODY2_EMPHASIZED}>
                    Good day, sir. Pinch the box below and speak your question.
                  </TextView>
                ) : null}

                {exchanges.map((ex, i) => (
                  <div className="exchange" key={exchanges.length - i}>
                    <TextView as="p" textStyle={TextStyle.META1}>
                      {ex.q}
                    </TextView>
                    <TextView as="p" textStyle={i === 0 ? TextStyle.BODY2_EMPHASIZED : TextStyle.BODY2}>
                      {ex.a}
                    </TextView>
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
