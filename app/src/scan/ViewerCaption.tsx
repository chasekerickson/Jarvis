// The words under the hologram: what the object is, its size, and one status line
// (hand tracking or voice, whichever is more useful right now).

import {TextColor, TextStyle, TextView} from '@wearables-ui-toolkit/mrbd';
import {sizeLabel, type ObjectInfo} from './scanBrain';
import type {HoloVoiceState} from './useHologramVoice';
import type {HandState} from '../hand/handControl';

const VOICE_LINE: Record<HoloVoiceState, string> = {
  off: 'Mic off. Pinch Talk to give voice commands.',
  speaking: '',
  listening: 'Listening: say colour, turn it around, stop spinning, save, or back.',
  hearing: 'Listening…',
  thinking: 'One moment…',
};

const HAND_LINE: Record<HandState, string> = {
  off: '',
  starting: '',
  paused: '',
  'no-hand': 'Hand control: hold your hand up in front of you.',
  hand: 'Pinch empty space to grab and turn · open hand to stop',
  pinch: 'Grabbed: move to turn, closer or further to zoom',
  palm: 'Hold still to stop or start · sweep to turn',
};

export function ViewerCaption({
  object,
  hand,
  voice,
}: {
  object: ObjectInfo | null;
  hand: {state: HandState; note: string};
  voice: {state: HoloVoiceState; note: string};
}) {
  const line = hand.note || HAND_LINE[hand.state] || voice.note || VOICE_LINE[voice.state];
  return (
    <>
      {object ? (
        <div className="clamp-1">
          <TextView as="p" textStyle={TextStyle.BODY2_EMPHASIZED}>
            {object.name.replace(/^(a|an|the) /i, '').replace(/^./, (c) => c.toUpperCase())}
          </TextView>
          <TextView as="p" textStyle={TextStyle.META2} textColor={TextColor.SECONDARY}>
            {sizeLabel(object)}
          </TextView>
        </div>
      ) : null}
      {line ? (
        <div className="clamp-1">
          <TextView as="p" textStyle={TextStyle.META2} textColor={TextColor.SECONDARY}>
            {line}
          </TextView>
        </div>
      ) : null}
    </>
  );
}
