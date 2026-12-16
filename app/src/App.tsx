import {useEffect, useReducer, useState} from 'react';
import {App as WearablesApp, Button, ButtonRail, InputTextView, Page} from '@wearables-ui-toolkit/mrbd';
import {
  cameraBadgeAIFilled,
  bookmarkStackFilled,
  microphoneFilled,
  microphoneSlashFilled,
  gestureIndexThumbTapRHFilled,
  gestureIndexThumbTapRHOutline,
} from '@wearables-ui-toolkit/icons';
import {setHandCanvas, setShortcuts} from './hand/handControl';
import {useHand} from './hand/useHand';
import {ScanScreen} from './scan/ScanScreen';
import {captureKeyFromAddress} from './brain';
import {primeAudio, voiceProblem, type VoiceStatus} from './voice';
import {Hud, type HudMode} from './Hud';
import {Caption} from './Caption';
import {useJarvis} from './useJarvis';
import {backupVoiceNote, watchBackupVoice} from './backupVoice';
import {georgeNote, prepareGeorge, watchGeorge} from './georgeVoice';

const APP_VERSION = 'v34';

captureKeyFromAddress();
prepareGeorge(); // make or wake George's voice service now, so he is ready to speak

const HUD_VOICE: Record<VoiceStatus, string> = {
  checking: 'VOICE · CHECKING',
  george: 'VOICE · GEORGE',
  'george-waiting': 'VOICE · BACKUP',
  device: 'VOICE · ON-DEVICE',
  'built-in': 'VOICE · BACKUP',
  none: 'VOICE · OFFLINE',
};

const VOICE_LABEL: Record<VoiceStatus, string> = {
  checking: 'Voice: checking',
  george: 'Voice: George',
  'george-waiting': 'Voice: built-in while George gets ready',
  device: 'Voice: George, made on this device',
  'built-in': 'Voice: built-in, George did not answer',
  none: 'Voice: not available on this device',
};

export default function App() {
  const [booting, setBooting] = useState(true);
  // Which screen: Jarvis himself, or the scanner (a new scan, or your earlier scans).
  const [scanView, setScanView] = useState<'new' | 'list' | null>(null);
  // Counts openings, so asking for a new scan from the scan screen starts afresh.
  const [scanRun, setScanRun] = useState(0);
  const openScan = (which: 'new' | 'list') => {
    if (history.state?.scan) history.replaceState({scan: which}, '');
    else history.pushState({scan: which}, '');
    setScanView(which);
    setScanRun((n) => n + 1);
  };
  const closeScan = () => {
    if (history.state?.scan) history.back();
    else setScanView(null);
  };
  useEffect(() => {
    const onPop = () => setScanView(history.state?.scan ?? null);
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, []);
  // Redraw when the backup voice's download progresses.
  const [, refresh] = useReducer((n: number) => n + 1, 0);
  useEffect(() => watchBackupVoice(refresh), []);
  useEffect(() => watchGeorge(refresh), []);
  const {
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
  } = useJarvis(() => openScan('new'));

  // Hand control shortcuts: two fingers up for Scan, three for your scans.
  const hand = useHand();
  useEffect(() =>
    setShortcuts({
      scan: () => {
        endChat(false);
        openScan('new');
      },
      scans: () => {
        endChat(false);
        openScan('list');
      },
    }),
  );

  // ---------- Screen ----------

  const inChat = chat !== 'off';
  const hudMode: HudMode = booting
    ? 'boot'
    : !keyReady
      ? 'offline'
      : searching
        ? 'searching'
        : chat === 'listening' || chat === 'starting'
          ? 'listening'
          : chat === 'hearing'
            ? 'hearing'
            : chat === 'thinking' || busy
              ? 'thinking'
              : chat === 'speaking' || talking
                ? 'speaking'
                : 'standby';

  const primary =
    chat === 'off'
      ? {
          title: 'Voice chat',
          icon: microphoneFilled,
          label: 'Start a voice conversation with Jarvis',
          onClick: () => void startChat(),
        }
      : chat === 'speaking'
        ? {
            title: 'Interrupt',
            icon: microphoneFilled,
            label: 'Stop Jarvis talking and listen again',
            onClick: interrupt,
          }
        : {
            title: 'End chat',
            icon: microphoneSlashFilled,
            label: 'End the voice conversation',
            onClick: () => endChat(true),
          };

  return (
    <WearablesApp>
      <Page showHeader={false} enableSystemBarInset={false}>
        {scanView ? (
          <ScanScreen key={`${scanView}-${scanRun}`} start={scanView} onClose={closeScan} />
        ) : (
          <div className="stage">
            <Hud
              mode={hudMode}
              leftLabel={dueReminders.length ? `REMINDER · ${dueReminders.length}` : `MEMORY · ${memoryCount}`}
              rightLabel={`${HUD_VOICE[voice]} · ${APP_VERSION.toUpperCase()}`}
              description={`Jarvis is ${hudMode}. ${VOICE_LABEL[voice]}.`}
              onBootDone={() => {
                setBooting(false);
                greet();
              }}
            />

            <Caption
              booting={booting}
              greeting={greeting}
              keyReady={keyReady}
              chat={chat}
              busy={busy}
              searching={searching}
              error={error}
              latest={latest}
              dueReminders={dueReminders}
              voiceNote={
                voice === 'george'
                  ? ''
                  : georgeNote() || backupVoiceNote() || (voiceProblem ? `Voice reason: ${voiceProblem}` : '')
              }
            />

            <div className="action-dock">
              <ButtonRail>
                <Button
                  title={primary.title}
                  icon={primary.icon}
                  onClick={primary.onClick}
                  showLoader={chat === 'starting'}
                  aria-label={primary.label}
                />
                <Button
                  title="Scan"
                  icon={cameraBadgeAIFilled}
                  onClick={() => {
                    endChat(false);
                    primeAudio();
                    openScan('new');
                  }}
                  aria-label="Scan what you are looking at into a 3D hologram"
                />
                <Button
                  title="Scans"
                  icon={bookmarkStackFilled}
                  onClick={() => {
                    endChat(false);
                    primeAudio();
                    openScan('list');
                  }}
                  aria-label="Show your saved 3D scans"
                />
                <Button
                  title={hand.on ? 'Hand on' : 'Hand'}
                  icon={hand.on ? gestureIndexThumbTapRHFilled : gestureIndexThumbTapRHOutline}
                  showLoader={hand.state === 'starting'}
                  onClick={() => {
                    primeAudio();
                    hand.toggle();
                  }}
                  aria-label={hand.on ? 'Stop hand control' : 'Control Jarvis with your hand (uses the camera)'}
                />
              </ButtonRail>
              {!inChat ? (
                <InputTextView
                  text={question}
                  hint="Type or dictate"
                  actionLabel="Ask"
                  onTextChange={setQuestion}
                  onSend={handleSend}
                  showLoader={busy}
                  loadingLabel="Jarvis is thinking"
                  inputProps={{
                    'aria-label': 'Type a question for Jarvis',
                    maxLength: 500,
                  }}
                />
              ) : null}
            </div>
          </div>
        )}
      </Page>
      <canvas ref={setHandCanvas} className="hand-overlay" aria-hidden="true" />
    </WearablesApp>
  );
}
