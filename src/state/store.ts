/**
 * The browser's storage, behind one seam. Every read and write in the game goes through here, so a browser
 * that refuses storage (private mode, blocked site data) or has run out of room never throws into the game:
 * reads come back empty and writes report false. Tests pass their own `KeyValue` in place of the browser's.
 */

export type KeyValue = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

/** The page's storage, or null where the browser refuses it. */
export function browserStorage(): KeyValue | null {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

export function readText(key: string, kv: KeyValue | null = browserStorage()): string | null {
  try {
    return kv?.getItem(key) ?? null;
  } catch {
    return null;
  }
}

/** The stored value parsed as JSON, or null if it is missing or not JSON. The shape is not checked. */
export function readJson<T>(key: string, kv: KeyValue | null = browserStorage()): T | null {
  const raw = readText(key, kv);
  if (!raw) return null;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return null;
  }
}

/** Writes a value; false if storage is refused or full. */
export function writeText(key: string, text: string, kv: KeyValue | null = browserStorage()): boolean {
  if (!kv) return false;
  try {
    kv.setItem(key, text);
    return true;
  } catch {
    return false;
  }
}

export function remove(key: string, kv: KeyValue | null = browserStorage()): void {
  try {
    kv?.removeItem(key);
  } catch {
    // Storage refused: nothing was kept, so there is nothing to remove.
  }
}

/**
 * Writes a value, and while storage is full, removes the spare keys one at a time, trying again after
 * each. False if it still does not fit, or storage is refused.
 */
export function saveWithRoom(kv: KeyValue | null, key: string, text: string, spare: readonly string[]): boolean {
  if (!kv) return false;
  for (let i = 0; ; i++) {
    if (writeText(key, text, kv)) return true;
    if (i >= spare.length) return false;
    remove(spare[i], kv);
  }
}

/**
 * A remembered on/off choice. With `defaultOn`, it is on unless it was turned off; without, off unless it
 * was turned on.
 */
export function loadFlag(key: string, defaultOn: boolean, kv: KeyValue | null = browserStorage()): boolean {
  const value = readText(key, kv);
  return defaultOn ? value !== 'false' : value === 'true';
}

/** Remembers a choice. Where storage is refused, the choice lasts until the page closes. */
export function saveFlag(key: string, on: boolean, kv: KeyValue | null = browserStorage()): void {
  writeText(key, String(on), kv);
}
