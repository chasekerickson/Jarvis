// The words shown on the scan screen: its heading, and what to do while lining up.

import {MAX_ROOM_PHOTOS} from './roomScan';
import type {Phase, ScanKind} from './ScanDock';
import type {HologramMode} from './hologram';

/** What to tell the user while lining up. */
export function aimLine(ready: boolean, ears: string, kind: ScanKind, shots: number, adding: boolean): string {
  if (!ready) return 'Opening the camera…';
  if (ears === 'thinking') return 'One moment…';
  const say = ears === 'off' ? '' : ' Say “scan this”, or'; // no microphone: pinching still works
  if (adding) return `Adding to the scan: frame the new part.${say || ' Then'} pinch Scan.`;
  if (kind === 'object') return `Put the subject in the middle.${say || ' Then'} pinch Scan.`;
  if (!shots) return `Room scan: frame a part of the room.${say || ' Then'} pinch Scan (up to ${MAX_ROOM_PHOTOS}).`;
  if (shots >= MAX_ROOM_PHOTOS)
    return `All ${MAX_ROOM_PHOTOS} taken. ${ears === 'off' ? 'Pinch' : 'Say “build it” or pinch'} Build.`;
  return `${shots} of ${MAX_ROOM_PHOTOS} taken. Frame the next part and scan, or ${ears === 'off' ? 'pinch' : 'say “build it” or pinch'} Build.`;
}

/** The small heading at the top. */
export function screenHeading(phase: Phase, mode: HologramMode, kind: ScanKind, adding: boolean): string {
  if (phase === 'viewer') return mode === 'wire' ? 'HOLOGRAM' : 'FULL COLOUR';
  if (phase === 'list') return 'YOUR SCANS';
  if (phase === 'aiming' && adding) return 'ADD TO SCAN';
  return phase === 'aiming' && kind === 'room' ? 'ROOM SCAN' : 'SCAN';
}
