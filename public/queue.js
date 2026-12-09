import { api, base64 } from './ui.js';

// Cards captured on this phone that are not yet saved to the server.
// Photos, read results and review drafts live in IndexedDB so a reload,
// a dropped connection or a busy moment at the event never loses a card.

const DB_NAME = 'webingo-cards';
const STORE = 'cards';
const memory = new Map();
const listeners = new Set();
const inflight = new Map();
const removed = new Set();
let dbPromise;
let owner = null;
let retryTimer;
let draining = false;

function openDb() {
  dbPromise ??= new Promise(resolve => {
    if (!('indexedDB' in window)) return resolve(null);
    const request = indexedDB.open(DB_NAME, 1);
    request.onupgradeneeded = () => {
      const store = request.result.createObjectStore(STORE, { keyPath: 'id' });
      store.createIndex('staff', 'staffId');
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => resolve(null);
    request.onblocked = () => resolve(null);
  });
  return dbPromise;
}

async function run(mode, action) {
  const db = await openDb();
  if (!db) return action(null);
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE, mode);
    const result = action(tx.objectStore(STORE));
    tx.oncomplete = () => resolve(result?.result ?? result);
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error);
  });
}

export async function get(id) {
  return run('readonly', store => store ? store.get(id) : memory.get(id)).catch(() => memory.get(id));
}

export async function list(staffId) {
  const items = await run('readonly', store => store ? store.index('staff').getAll(staffId)
    : [...memory.values()].filter(item => item.staffId === staffId)).catch(() =>
    [...memory.values()].filter(item => item.staffId === staffId));
  return items.sort((a, b) => b.createdAt - a.createdAt);
}

async function put(item) {
  // A card deleted while Gemini was still reading it must not come back.
  if (removed.has(item.id)) return null;
  try {
    await run('readwrite', store => store ? store.put(item) : memory.set(item.id, item));
  } catch {
    memory.set(item.id, item);
  }
  notify();
  return item;
}

export async function update(id, change) {
  const item = await get(id);
  if (!item) return null;
  return put({ ...item, ...(typeof change === 'function' ? change(item) : change) });
}

export async function remove(id) {
  removed.add(id);
  memory.delete(id);
  await run('readwrite', store => store?.delete(id)).catch(() => {});
  notify();
}

// Puts back a card removed a moment ago (Undo).
export async function restore(item) {
  removed.delete(item.id);
  return put(item);
}

export function subscribe(listener) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function notify() {
  listeners.forEach(listener => listener());
}

export function isReading(id) {
  return inflight.has(id);
}

export async function add(staffId, photos, replaceId) {
  const previous = replaceId ? await get(replaceId) : null;
  const item = {
    id: previous?.id ?? crypto.randomUUID(),
    staffId,
    createdAt: previous?.createdAt ?? Date.now(),
    front: photos[0].blob,
    back: photos[1]?.blob ?? null,
    status: 'pending',
    error: '',
    contact: null,
    draft: previous?.draft ? { voice: previous.draft.voice ?? null, remark: previous.draft.contact?.remark ?? '' } : null,
    revealed: false,
    requestKey: crypto.randomUUID(),
    snapshot: null
  };
  await put(item);
  navigator.storage?.persist?.().catch(() => {});
  return item;
}

const transient = error => !error.status || error.status === 429 || error.status >= 500;

// Read one card with Gemini. Concurrent callers share the same request.
export function extract(id) {
  if (inflight.has(id)) return inflight.get(id);
  const job = (async () => {
    const item = await get(id);
    if (!item || item.status === 'ready') return item;
    notify();
    try {
      const front = await base64(item.front);
      const back = item.back ? await base64(item.back) : undefined;
      const { contact } = await api('extract', { method: 'POST', body: { front, back } });
      return await update(id, { status: 'ready', contact, error: '' });
    } catch (error) {
      if (error.status === 401) return update(id, { status: 'pending', error: '' });
      const offline = !navigator.onLine;
      const retry = offline || transient(error);
      const message = offline
        ? 'No connection. This card is saved on your phone and will be read when you are back online.'
        : error.message;
      const saved = await update(id, { status: retry ? 'pending' : 'failed', error: message });
      if (retry) {
        // Follow the server's wait time (up to a full day for the daily quota) instead of retrying blindly.
        const fallback = error.status === 429 ? 60_000 : 20_000;
        scheduleRetry(error.retryAfter ? Math.min(error.retryAfter * 1000 + 1000, 86_400_000) : fallback);
      }
      return saved;
    } finally {
      inflight.delete(id);
      notify();
    }
  })();
  inflight.set(id, job);
  return job;
}

function scheduleRetry(delay) {
  clearTimeout(retryTimer);
  retryTimer = setTimeout(drain, delay);
}

// Read every waiting card for the signed-in staff member, one at a time.
export async function drain() {
  if (!owner || draining || !navigator.onLine) return;
  draining = true;
  try {
    for (const item of await list(owner)) {
      if (!owner || !navigator.onLine) break;
      if (item.status !== 'pending') continue;
      const result = await extract(item.id);
      if (result?.status === 'pending' && result.error) break;
    }
  } finally {
    draining = false;
  }
}

window.addEventListener('online', () => drain());

export function start(staffId) {
  owner = staffId;
  drain();
}

export function stop() {
  owner = null;
  clearTimeout(retryTimer);
}
