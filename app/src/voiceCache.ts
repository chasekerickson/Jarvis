// Lines Jarvis has already said are kept on this device (up to MAX_SAVED_LINES),
// so saying them again is instant and costs nothing.

export interface VoiceClip {
  pcm: Int16Array; // 16-bit mono samples
  rate: number;
  source: 'george' | 'saved' | 'device';
}


const DB_NAME = 'jarvis-voice';
const STORE = 'lines';
const MAX_SAVED_LINES = 80;

function openDb(): Promise<IDBDatabase | null> {
  return new Promise(resolve => {
    try {
      const req = indexedDB.open(DB_NAME, 1);
      req.onupgradeneeded = () => req.result.createObjectStore(STORE);
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

interface SavedLine {
  pcm: ArrayBuffer;
  rate: number;
  used: number;
}

export async function savedLine(voiceName: string, text: string): Promise<VoiceClip | null> {
  const db = await openDb();
  if (!db) return null;
  const id = `${voiceName}|${text}`;
  return new Promise(resolve => {
    const tx = db.transaction(STORE, 'readwrite');
    const req = tx.objectStore(STORE).get(id);
    req.onsuccess = () => {
      const line: SavedLine | undefined = req.result;
      if (!line) {
        resolve(null);
        return;
      }
      tx.objectStore(STORE).put({...line, used: Date.now()}, id);
      resolve({pcm: new Int16Array(line.pcm), rate: line.rate, source: 'saved'});
    };
    req.onerror = () => resolve(null);
  });
}

export async function saveLine(voiceName: string, text: string, clip: VoiceClip): Promise<void> {
  const db = await openDb();
  if (!db) return;
  const tx = db.transaction(STORE, 'readwrite');
  const store = tx.objectStore(STORE);
  const pcm = clip.pcm.slice().buffer;
  store.put({pcm, rate: clip.rate, used: Date.now()} satisfies SavedLine, `${voiceName}|${text}`);
  // Keep only the most recently used lines.
  const all = store.getAll();
  const keys = store.getAllKeys();
  tx.oncomplete = () => {
    const lines: SavedLine[] = all.result ?? [];
    if (lines.length <= MAX_SAVED_LINES) return;
    const order = lines.map((l, i) => ({used: l.used, key: keys.result[i]})).sort((a, b) => a.used - b.used);
    const prune = db.transaction(STORE, 'readwrite').objectStore(STORE);
    order.slice(0, lines.length - MAX_SAVED_LINES).forEach(o => prune.delete(o.key));
  };
}
