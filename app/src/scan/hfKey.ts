// The free Hugging Face access key: pays for 3D scans with your free daily allowance
// and stores your scans privately in your own account so phone and glasses share them.
// It arrives once in the address as #hfkey=... and is kept on this device only.

const STORAGE = 'jarvis.hfKey';

export function captureHfKey(params: URLSearchParams): boolean {
  const key = params.get('hfkey')?.replace(/\s+/g, '');
  if (!key) return false;
  localStorage.setItem(STORAGE, key);
  return true;
}

export function getHfKey(): string | null {
  return localStorage.getItem(STORAGE)?.replace(/\s+/g, '') || null;
}
