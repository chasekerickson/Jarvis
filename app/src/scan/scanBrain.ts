// What Jarvis says about a scan: what the object is and roughly how big it is
// (worked out from the photo, since the AI's 3D model has no real-world scale),
// and understanding spoken commands while the hologram is showing.

import {askJson} from '../brain';

export interface ObjectInfo {
  name: string;
  /** One short spoken remark about the object. */
  remark: string;
  heightIn: number;
  widthIn: number;
  depthIn: number;
}

export async function toBase64(blob: Blob): Promise<string> {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let text = '';
  for (let i = 0; i < bytes.length; i += 0x8000) text += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(text);
}

/** Names the main object in the photo and estimates its real size. */
export async function identifyObject(photo: Blob): Promise<ObjectInfo> {
  return askJson<ObjectInfo>(
    [
      "The photo was taken through the user's smart glasses so the object can be turned into a 3D model.",
      'Identify the single main object: give a short everyday "name" with an article (e.g. "a Fresnel light on a stand").',
      'Estimate its real-world height, width and depth in inches, using clues such as known product sizes, hands or nearby items.',
      'Give "remark": one short, useful or quietly witty spoken line about it, at most 15 words.',
    ].join(' '),
    [
      {inlineData: {mimeType: photo.type || 'image/jpeg', data: await toBase64(photo)}},
      {text: 'What is this, and how big is it?'},
    ],
    {
      type: 'OBJECT',
      properties: {
        name: {type: 'STRING'},
        remark: {type: 'STRING'},
        heightIn: {type: 'NUMBER'},
        widthIn: {type: 'NUMBER'},
        depthIn: {type: 'NUMBER'},
      },
      required: ['name', 'remark', 'heightIn', 'widthIn', 'depthIn'],
    },
  );
}

/** "14 inches" or "about 5 and a half feet", the way a person says it. */
function spokenLength(inches: number): string {
  if (!(inches > 0)) return 'unknown';
  if (inches < 24) return `${Math.max(1, Math.round(inches))} inch${Math.round(inches) === 1 ? '' : 'es'}`;
  const halfFeet = Math.round(inches / 6) / 2;
  const whole = Math.floor(halfFeet);
  return `${whole}${halfFeet % 1 ? ' and a half' : ''} feet`;
}

/** "14 in" or "5½ ft", for the screen. */
function shortLength(inches: number): string {
  if (!(inches > 0)) return '?';
  if (inches < 24) return `${Math.max(1, Math.round(inches))} in`;
  const halfFeet = Math.round(inches / 6) / 2;
  return `${Math.floor(halfFeet)}${halfFeet % 1 ? '½' : ''} ft`;
}

/** Short on-screen size, e.g. "About 5½ ft tall · 20 in wide". */
export function sizeLabel(o: ObjectInfo): string {
  return `About ${shortLength(o.heightIn)} tall · ${shortLength(o.widthIn)} wide`;
}

export function introLine(o: ObjectInfo | null): string {
  if (!o) return 'Scan complete, sir. Say colour, spin, save, or back.';
  return `Scan complete, sir. That appears to be ${o.name}, roughly ${spokenLength(o.heightIn)} tall and ${spokenLength(o.widthIn)} wide. ${o.remark}`;
}

export type HologramAction =
  | 'none'
  | 'colour'
  | 'hologram'
  | 'spin'
  | 'stop_spin'
  | 'turn_left'
  | 'turn_right'
  | 'turn_around'
  | 'save'
  | 'hand_on'
  | 'hand_off'
  | 'new_scan'
  | 'add_to_scan'
  | 'show_scans'
  | 'back'
  | 'stop_listening';

const ACTIONS: HologramAction[] = [
  'none',
  'colour',
  'hologram',
  'spin',
  'stop_spin',
  'turn_left',
  'turn_right',
  'turn_around',
  'save',
  'hand_on',
  'hand_off',
  'new_scan',
  'add_to_scan',
  'show_scans',
  'back',
  'stop_listening',
];

export interface HologramReply {
  action: HologramAction;
  reply: string;
  /** False when the clip was only noise or other people talking. */
  forJarvis: boolean;
}

/** Works out what the user said while looking at the hologram. */
export async function hologramCommand(
  wav: string,
  object: ObjectInfo | null,
  mode: 'wire' | 'color',
): Promise<HologramReply> {
  const about = object
    ? `The model shows ${object.name}, about ${object.heightIn} by ${object.widthIn} by ${object.depthIn} inches.`
    : 'The object has not been identified.';
  return askJson<HologramReply>(
    [
      `The user is looking at a 3D scan shown as a ${mode === 'wire' ? 'blue outline hologram' : 'full-colour model'} on their glasses. ${about}`,
      'The audio clip is what they just said. Choose one "action":',
      'colour (show full colour), hologram (show the blue outline), spin (start spinning), stop_spin (stop/hold it still),',
      'turn_left, turn_right, turn_around (show the back), save (save/download the 3D file), hand_on / hand_off (start or stop hand tracking, "hand mode"), new_scan (scan something else), add_to_scan (take another picture and add it to this scan, e.g. "add this to the scan", "add this", "add that too"),',
      'show_scans (list saved scans), back (done, close, exit, go back to Jarvis), stop_listening (stop listening / mute), or none.',
      'For questions about the object (size, what it is, what it is used for), use action "none" and answer in "reply".',
      'For an action, "reply" is a very short spoken confirmation (2 to 6 words), or empty for spin and turn commands.',
      'If the clip has no clear speech meant for Jarvis (noise, silence, other people talking), set "forJarvis" false and "reply" empty.',
    ].join(' '),
    [{inlineData: {mimeType: 'audio/wav', data: wav}}, {text: '(Spoken command while viewing the hologram.)'}],
    {
      type: 'OBJECT',
      properties: {
        action: {type: 'STRING', enum: ACTIONS},
        reply: {type: 'STRING'},
        forJarvis: {type: 'BOOLEAN'},
      },
      required: ['action', 'reply', 'forJarvis'],
    },
  );
}

export type AimAction = 'scan' | 'build' | 'room' | 'object' | 'back' | 'none';
const AIM_ACTIONS: AimAction[] = ['scan', 'build', 'room', 'object', 'back', 'none'];

/** While lining up a scan: did the user just say to take it, build it, switch kind, or cancel? */
export async function aimCommand(wav: string, kind: 'object' | 'room'): Promise<AimAction> {
  const r = await askJson<{action: string}>(
    [
      `The user is lining up their smart-glasses camera to scan ${kind === 'room' ? 'part of a room (up to 3 photos)' : 'one object'} into 3D. The audio clip is what they just said.`,
      'Set "action" to "scan" if they are telling Jarvis to take the picture now (for example "scan this", "scan it", "scan", "add this", "add this to the scan", "take it", "go ahead", "now", "next one").',
      'Set it to "build" if they say they are finished taking pictures (for example "build it", "that\'s it", "done", "that\'s all").',
      'Set it to "room" if they want to scan the room, area or environment, and "object" if they want to scan a single object instead.',
      'Set it to "back" if they want to cancel or go back. Otherwise "none", including noise, silence or other people talking.',
    ].join(' '),
    [{inlineData: {mimeType: 'audio/wav', data: wav}}, {text: '(Spoken while aiming the camera.)'}],
    {
      type: 'OBJECT',
      properties: {action: {type: 'STRING', enum: AIM_ACTIONS}},
      required: ['action'],
    },
  );
  return AIM_ACTIONS.find((a) => a === r.action) ?? 'none';
}
