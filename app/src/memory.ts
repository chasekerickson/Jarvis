// Jarvis's memory: notes, reminders and facts, kept on this device only (local storage).

export type MemoryKind = 'note' | 'reminder' | 'fact';

export interface MemoryItem {
  id: string;
  kind: MemoryKind;
  text: string;
  created: string; // ISO date-time
  due?: string; // ISO date-time, reminders only
  shown?: boolean; // reminder already shown on screen once it came due
}

const STORAGE = 'jarvis.memory';
const MAX_ITEMS = 300;

const listeners = new Set<() => void>();

export function loadMemory(): MemoryItem[] {
  try {
    const items = JSON.parse(localStorage.getItem(STORAGE) ?? '[]');
    return Array.isArray(items) ? items : [];
  } catch {
    return [];
  }
}

function saveMemory(items: MemoryItem[]) {
  localStorage.setItem(STORAGE, JSON.stringify(items.slice(-MAX_ITEMS)));
  listeners.forEach(l => l());
}

export function watchMemory(onChange: () => void): () => void {
  listeners.add(onChange);
  return () => listeners.delete(onChange);
}

function newId(items: MemoryItem[]): string {
  let n = items.length + 1;
  const ids = new Set(items.map(i => i.id));
  while (ids.has(`m${n}`)) n++;
  return `m${n}`;
}

export function addMemories(newItems: {kind: MemoryKind; text: string; due?: string}[]): MemoryItem[] {
  const items = loadMemory();
  const added: MemoryItem[] = [];
  for (const raw of newItems) {
    const text = raw.text?.trim();
    if (!text) continue;
    const due = raw.kind === 'reminder' && raw.due && !Number.isNaN(Date.parse(raw.due)) ? new Date(raw.due).toISOString() : undefined;
    const item: MemoryItem = {id: newId(items), kind: raw.kind, text, created: new Date().toISOString(), due};
    items.push(item);
    added.push(item);
  }
  if (added.length) saveMemory(items);
  return added;
}

export function forgetMemories(ids: string[]): number {
  if (!ids.length) return 0;
  const items = loadMemory();
  const kept = items.filter(i => !ids.includes(i.id));
  if (kept.length !== items.length) saveMemory(kept);
  return items.length - kept.length;
}

/** Reminders whose time has come and that have not been shown yet; marks them shown. */
export function takeDueReminders(now = new Date()): MemoryItem[] {
  const items = loadMemory();
  const due = items.filter(i => i.kind === 'reminder' && i.due && !i.shown && Date.parse(i.due) <= now.getTime());
  if (due.length) {
    due.forEach(i => (i.shown = true));
    saveMemory(items);
  }
  return due;
}

/** Compact listing for Gemini to read. */
export function memoryForPrompt(): string {
  const items = loadMemory();
  if (!items.length) return 'Memory is empty.';
  return items
    .map(i => {
      const when = new Date(i.created).toLocaleDateString();
      const due = i.due ? `, due ${new Date(i.due).toLocaleString()}` : '';
      return `[${i.id}] ${i.kind} (saved ${when}${due}): ${i.text}`;
    })
    .join('\n');
}
