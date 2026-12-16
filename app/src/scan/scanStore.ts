// Keeps your scans: on this device (IndexedDB) and, so the phone and the glasses
// share them, in a private folder in your own free Hugging Face account
// ("jarvis-scans", visible only to you).

import {getHfKey} from './hfKey';
import type {ObjectInfo} from './scanBrain';

export interface ScanInfo {
  id: string;
  createdAt: number;
  service: string;
  /** What Jarvis thinks the object is, and its estimated size. */
  object?: ObjectInfo;
  /** How many pictures a room scan was built from (missing means one). */
  sections?: number;
}

interface StoredScan extends ScanInfo {
  photo?: Blob;
  model?: Blob;
}

const DB_NAME = 'jarvis-scans';
const STORE = 'scans';
const CLOUD_FOLDER = 'scans';

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE, {keyPath: 'id'});
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function local<T>(mode: IDBTransactionMode, work: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const req = work(db.transaction(STORE, mode).objectStore(STORE));
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

const getLocal = (id: string) => local<StoredScan | undefined>('readonly', (s) => s.get(id));
const putLocal = (scan: StoredScan) => local('readwrite', (s) => s.put(scan));
const allLocal = () => local<StoredScan[]>('readonly', (s) => s.getAll());

// ---------- Private cloud folder ----------

let cloudRepo: Promise<string> | null = null;

/** Finds (or makes, the first time) the private "jarvis-scans" folder in your account. */
function cloudFolder(accessToken: string): Promise<string> {
  cloudRepo ??= (async () => {
    const hub = await import('@huggingface/hub');
    const me = await hub.whoAmI({accessToken});
    const repo = asRepo(`${me.name}/jarvis-scans`);
    if (!(await hub.repoExists({repo, accessToken}))) {
      await hub.createRepo({repo, accessToken, visibility: 'private'});
    }
    return repo;
  })().catch((err) => {
    cloudRepo = null;
    throw err;
  });
  return cloudRepo;
}

function asRepo(name: string): `datasets/${string}` {
  return `datasets/${name.replace(/^datasets\//, '')}`;
}

async function uploadToCloud(scan: ScanInfo & {photo: Blob; model: Blob}): Promise<void> {
  const accessToken = getHfKey();
  if (!accessToken) return;
  const hub = await import('@huggingface/hub');
  const repo = asRepo(await cloudFolder(accessToken));
  const info: ScanInfo = {
    id: scan.id,
    createdAt: scan.createdAt,
    service: scan.service,
    object: scan.object,
  };
  await hub.uploadFiles({
    repo,
    accessToken,
    commitTitle: `Scan ${new Date(scan.createdAt).toISOString()}`,
    files: [
      {path: `${CLOUD_FOLDER}/${scan.id}/model.glb`, content: scan.model},
      {path: `${CLOUD_FOLDER}/${scan.id}/photo.jpg`, content: scan.photo},
      {
        path: `${CLOUD_FOLDER}/${scan.id}/info.json`,
        content: new Blob([JSON.stringify(info)]),
      },
    ],
  });
}

async function downloadFromCloud(id: string, file: 'model.glb' | 'photo.jpg' | 'info.json'): Promise<Blob | null> {
  const accessToken = getHfKey();
  if (!accessToken) return null;
  const hub = await import('@huggingface/hub');
  const repo = asRepo(await cloudFolder(accessToken));
  return hub.downloadFile({
    repo,
    accessToken,
    path: `${CLOUD_FOLDER}/${id}/${file}`,
  });
}

async function cloudIds(): Promise<string[]> {
  const accessToken = getHfKey();
  if (!accessToken) return [];
  const hub = await import('@huggingface/hub');
  const repo = asRepo(await cloudFolder(accessToken));
  const ids: string[] = [];
  for await (const entry of hub.listFiles({
    repo,
    accessToken,
    path: CLOUD_FOLDER,
  })) {
    if (entry.type === 'directory') ids.push(entry.path.split('/').pop() ?? '');
  }
  return ids.filter(Boolean);
}

// ---------- What the app uses ----------

/** Saves a new scan. Returns a note if the cloud copy failed (the device copy is always kept). */
export async function saveScan(
  photo: Blob,
  model: Blob,
  service: string,
  object?: ObjectInfo,
  sections?: number,
): Promise<{info: ScanInfo; cloudNote: string}> {
  const info: ScanInfo = {
    id: `${Date.now().toString(36)}`,
    createdAt: Date.now(),
    service,
    object,
    sections,
  };
  await putLocal({...info, photo, model});
  let cloudNote = '';
  try {
    await uploadToCloud({...info, photo, model});
  } catch (err) {
    cloudNote = `Saved on this device only (cloud copy failed: ${err instanceof Error ? err.message : err}).`;
  }
  return {info, cloudNote};
}

/** All scans, newest first: this device's plus any made on your other device. */
export async function listScans(): Promise<{
  scans: ScanInfo[];
  cloudNote: string;
}> {
  const mine = await allLocal();
  const known = new Set(mine.map((s) => s.id));
  let cloudNote = '';
  try {
    for (const id of await cloudIds()) {
      if (known.has(id)) continue;
      const blob = await downloadFromCloud(id, 'info.json');
      if (!blob) continue;
      const info: ScanInfo = JSON.parse(await blob.text());
      await putLocal(info);
      mine.push(info);
    }
  } catch (err) {
    const text = err instanceof Error ? err.message : String(err);
    cloudNote = /invalid username|unauthori|401/i.test(text)
      ? 'Your Hugging Face key was not accepted, so only scans on this device are shown.'
      : `Could not reach your cloud scans (${text}).`;
  }
  const scans = mine.map(({id, createdAt, service, object, sections}) => ({id, createdAt, service, object, sections}));
  return {scans: scans.sort((a, b) => b.createdAt - a.createdAt), cloudNote};
}

/** The photo or the 3D model of a scan, fetched from the cloud the first time if needed. */
export async function scanFile(id: string, file: 'photo' | 'model'): Promise<Blob | null> {
  const stored = await getLocal(id);
  if (!stored) return null;
  const have = stored[file];
  if (have) return have;
  const blob = await downloadFromCloud(id, file === 'model' ? 'model.glb' : 'photo.jpg');
  if (blob) await putLocal({...stored, [file]: blob});
  return blob;
}

/** Remembers what an older scan shows, once Jarvis has looked at it (this device only). */
export async function rememberObject(id: string, object: ObjectInfo): Promise<void> {
  const stored = await getLocal(id);
  if (stored) await putLocal({...stored, object});
}

/** Replaces a scan's 3D model and picture (after more was added to it), here and in the cloud. */
export async function updateScan(
  info: ScanInfo,
  model: Blob,
  picture?: Blob,
): Promise<{info: ScanInfo; cloudNote: string}> {
  const photo = picture ?? (await scanFile(info.id, 'photo')) ?? new Blob();
  await putLocal({...info, photo, model});
  let cloudNote = '';
  try {
    await uploadToCloud({...info, photo, model});
  } catch (err) {
    cloudNote = `Updated on this device only (cloud copy failed: ${err instanceof Error ? err.message : err}).`;
  }
  return {info, cloudNote};
}
