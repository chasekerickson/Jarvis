// The words under the HUD: status, the latest question and answer, reminders and notes.
// Kept short (clamped) so everything fits on one glasses screen without scrolling.

import {TextColor, TextStyle, TextView} from '@wearables-ui-toolkit/mrbd';
import type {MemoryItem} from './memory';
import type {ChatState, Exchange} from './useJarvis';

export function Caption({
  booting,
  greeting,
  keyReady,
  chat,
  busy,
  searching,
  error,
  latest,
  dueReminders,
  voiceNote,
  cloudUsage,
}: {
  booting: boolean;
  greeting: string | null;
  keyReady: boolean;
  chat: ChatState;
  busy: boolean;
  searching: boolean;
  error: string | null;
  latest: Exchange | null;
  dueReminders: MemoryItem[];
  voiceNote: string;
  cloudUsage: string;
}) {
  const note = latest
    ? [
        latest.memoryNote,
        latest.sources.length ? `Source: ${latest.sources.join(', ')}` : '',
        latest.webProblem ? `Reason: ${latest.webProblem}` : '',
      ]
        .filter(Boolean)
        .join(' · ')
    : '';

  let status = '';
  if (booting) status = 'Systems coming online…';
  else if (!keyReady && !error)
    status = 'Awaiting my key, sir. Add your Gemini key to the end of this app’s address as #key=…';
  else if (chat === 'starting') status = 'Opening the microphone…';
  else if ((chat === 'thinking' || busy) && !latest)
    status = searching ? 'Searching the web, sir…' : 'One moment, sir…';
  else if ((chat === 'listening' || chat === 'hearing') && !latest) status = 'I’m listening, sir.';
  else if (!latest && !error && !dueReminders.length) status = greeting ?? 'At your service, sir.';
  const hint = !booting && keyReady && chat === 'off' && !latest ? 'Pinch Voice chat to talk.' : '';
  // Shown in the bottom note line when nothing more important is there.
  const usageNote = !booting && !latest && !voiceNote ? cloudUsage : '';

  return (
    <div className="caption" aria-live="polite">
      {status ? (
        <TextView as="p" textStyle={TextStyle.BODY2_EMPHASIZED}>
          {status}
        </TextView>
      ) : null}

      {hint ? (
        <TextView as="p" textStyle={TextStyle.META2} textColor={TextColor.SECONDARY}>
          {hint}
        </TextView>
      ) : null}

      {!status && error ? (
        <div className="clamp-3">
          <TextView as="p" textStyle={TextStyle.BODY2_EMPHASIZED}>
            {error}
          </TextView>
        </div>
      ) : null}

      {!status && !error && dueReminders.length ? (
        <div className="clamp-3">
          <TextView as="p" textStyle={TextStyle.BODY2_EMPHASIZED}>
            {`Reminder: ${dueReminders.map(r => r.text).join('. ')}`}
          </TextView>
        </div>
      ) : null}

      {!status && !error && !dueReminders.length && latest ? (
        <>
          {latest.question ? (
            <div className="clamp-1">
              <TextView as="p" textStyle={TextStyle.META1} textColor={TextColor.SECONDARY}>
                {`“${latest.question}”`}
              </TextView>
            </div>
          ) : null}
          <div className="clamp-3">
            <TextView as="p" textStyle={TextStyle.BODY2_EMPHASIZED}>
              {latest.text}
            </TextView>
          </div>
        </>
      ) : null}

      {!booting && (note || voiceNote || usageNote) ? (
        <div className="clamp-1">
          <TextView as="p" textStyle={TextStyle.META2} textColor={TextColor.SECONDARY}>
            {note || voiceNote || usageNote}
          </TextView>
        </div>
      ) : null}
    </div>
  );
}
