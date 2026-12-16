// After the photo is taken: cut the subject out, have it built in 3D, work out what it is, save it.

import {cutOut} from './cutout';
import {photoTo3d} from './scan3d';
import {saveScan, type ScanInfo} from './scanStore';
import {identifyObject, type ObjectInfo} from './scanBrain';

/** "0:42" */
export function formatElapsed(ms: number): string {
  const sec = Math.floor(ms / 1000);
  return `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, '0')}`;
}

/** Asks Jarvis what the object is, but never lets that hold up or break the scan. */
export function identifyQuietly(photo: Blob): Promise<ObjectInfo | undefined> {
  return identifyObject(photo)
    .then((o) => (o && typeof o.name === 'string' && o.name ? o : undefined))
    .catch(() => undefined);
}

export interface BuildScreen {
  status(message: string): void;
  /** The picture to show while building, and whether it is a cut-out. */
  preview(url: string, cut: boolean): void;
  /** A one-line note under the status. */
  note(text: string): void;
}

export interface Built {
  info: ScanInfo;
  model: Blob;
  found?: ObjectInfo;
  cloudNote: string;
}

/** Returns null if the scan was cancelled meanwhile (alive() turned false). */
export async function buildScan(photo: Blob, screen: BuildScreen, alive: () => boolean): Promise<Built | null> {
  screen.status('Photo taken. Separating the subject from the background…');
  screen.preview(URL.createObjectURL(photo), false);
  // Meanwhile Jarvis works out what the object is and its size.
  const identifying = identifyQuietly(photo);
  const subject = await cutOut(photo);
  if (!alive()) return null;
  if (subject) screen.preview(URL.createObjectURL(subject.image), subject.kind === 'cut');
  screen.note(
    subject?.kind === 'cut'
      ? 'Subject separated from the background.'
      : 'Could not trace its outline; the 3D service will remove the background.',
  );
  const {model, service} = await photoTo3d(subject?.image ?? photo, (s) => alive() && screen.status(s));
  if (!alive()) return null;
  screen.status('Saving…');
  const found = await identifying;
  const {info, cloudNote} = await saveScan(photo, model, service, found);
  return {info, model, found, cloudNote};
}
