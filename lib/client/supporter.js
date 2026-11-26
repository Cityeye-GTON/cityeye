/**
 * This browser's «Поддержать» memory. Pure, SSR-safe: storage is passed in
 * (localStorage in the page), and every access survives a blocked storage.
 *   - cityeye_supporter: a random uuid the server counts one vote per;
 *   - cityeye_supported: the problems this browser supported (newest last).
 * The mark is local only: it is never reconciled with the server (cleared
 * storage or another browser shows «Поддержать» again; the server still
 * counts one vote per supporter id).
 */

const ID_KEY = 'cityeye_supporter';
const SET_KEY = 'cityeye_supported';
export const SUPPORTED_CAP = 500;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// Without storage the id lives as long as the page.
let pageId = null;

function randomUuid() {
  const c = globalThis.crypto;
  if (c?.randomUUID) return c.randomUUID();
  const bytes = new Uint8Array(16);
  c.getRandomValues(bytes);
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = [...bytes].map((b) => b.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

/** The page's localStorage, or null where there is none or it is blocked. */
export function browserStorage() {
  try {
    return typeof window === 'undefined' ? null : window.localStorage;
  } catch {
    return null;
  }
}

export function supporterId(storage = browserStorage()) {
  try {
    const stored = storage?.getItem(ID_KEY);
    if (stored && UUID.test(stored)) return stored;
    const id = randomUuid();
    storage?.setItem(ID_KEY, id);
    if (storage && storage.getItem(ID_KEY) === id) return id;
  } catch {
    // Blocked storage: fall through to the page's id.
  }
  pageId = pageId ?? randomUuid();
  return pageId;
}

function readList(storage) {
  try {
    const list = JSON.parse(storage?.getItem(SET_KEY) ?? '[]');
    return Array.isArray(list) ? list.filter((id) => typeof id === 'string') : [];
  } catch {
    return [];
  }
}

export function supportedSet(storage = browserStorage()) {
  return new Set(readList(storage));
}

export function isSupported(problemId, storage = browserStorage()) {
  return readList(storage).includes(String(problemId));
}

export function rememberSupport(problemId, on, storage = browserStorage()) {
  const id = String(problemId);
  const list = readList(storage).filter((item) => item !== id);
  if (on) list.push(id);
  try {
    storage?.setItem(SET_KEY, JSON.stringify(list.slice(-SUPPORTED_CAP)));
  } catch {
    // Private mode or a full storage: the mark just isn't remembered.
  }
}
