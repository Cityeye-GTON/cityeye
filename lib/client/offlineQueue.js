/**
 * Offline report queue backed by IndexedDB.
 *
 * Why IndexedDB over localStorage:
 *  - reports include base64 images → easily > 5MB localStorage cap
 *  - we need async access without blocking the camera UI
 *  - IndexedDB survives aggressive browser cache eviction better
 *
 * Public API:
 *   enqueueOfflineReport(payload) → Promise<id>
 *   flushOfflineReports({ submit }) → Promise<{ sent, failed, remaining }>
 *   listOfflineReports() → Promise<Array<{id, payload, queued_at}>>
 *   registerOfflineFlushHandler(handler) — subscribe to SW sync trigger
 */

const DB_NAME = 'cityeye';
const DB_VERSION = 1;
const STORE = 'offline_reports';

function openDb() {
  if (typeof indexedDB === 'undefined') {
    return Promise.reject(new Error('IndexedDB unavailable'));
  }
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE)) {
        db.createObjectStore(STORE, { keyPath: 'id', autoIncrement: true });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function withStore(mode, fn) {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE, mode);
    const store = tx.objectStore(STORE);
    const result = fn(store);
    tx.oncomplete = () => resolve(result);
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error);
  });
}

function generateIdempotencyKey() {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  // Fallback for older browsers — collision-resistant enough for our scope
  // (keyed scope is per-user × route × 24h).
  return `oq-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;
}

export async function enqueueOfflineReport(payload) {
  const entry = {
    payload,
    queued_at: new Date().toISOString(),
    attempts: 0,
    // Stable key for the lifetime of the queued entry — every retry of this
    // entry sends the same key so the server collapses duplicates via the
    // idempotency_keys table.
    idempotency_key: generateIdempotencyKey(),
  };
  return withStore('readwrite', (store) => {
    const req = store.add(entry);
    return new Promise((resolve, reject) => {
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  });
}

export async function listOfflineReports() {
  return withStore('readonly', (store) => {
    return new Promise((resolve, reject) => {
      const req = store.getAll();
      req.onsuccess = () => resolve(req.result || []);
      req.onerror = () => reject(req.error);
    });
  });
}

async function deleteEntry(id) {
  return withStore('readwrite', (store) => {
    return new Promise((resolve, reject) => {
      const req = store.delete(id);
      req.onsuccess = () => resolve();
      req.onerror = () => reject(req.error);
    });
  });
}

async function persistEntry(entry) {
  return withStore('readwrite', (store) => {
    return new Promise((resolve, reject) => {
      const req = store.put(entry);
      req.onsuccess = () => resolve();
      req.onerror = () => reject(req.error);
    });
  });
}

async function markAttempt(id, attempts) {
  return withStore('readwrite', (store) => {
    return new Promise((resolve, reject) => {
      const getReq = store.get(id);
      getReq.onsuccess = () => {
        const entry = getReq.result;
        if (!entry) return resolve();
        entry.attempts = attempts;
        const put = store.put(entry);
        put.onsuccess = () => resolve();
        put.onerror = () => reject(put.error);
      };
      getReq.onerror = () => reject(getReq.error);
    });
  });
}

/**
 * Attempt to flush queued reports.
 *
 * @param {{ submit: (payload) => Promise<any> }} options
 *   `submit` is caller-supplied so this module stays auth-agnostic. Usually
 *   passed from api.js: `submit: createReport`.
 */
export async function flushOfflineReports({ submit }) {
  if (typeof submit !== 'function') {
    throw new Error('flushOfflineReports requires a submit function');
  }
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    const entries = await listOfflineReports();
    return { sent: 0, failed: 0, remaining: entries.length, offline: true };
  }

  const entries = await listOfflineReports();
  let sent = 0;
  let failed = 0;

  for (const entry of entries) {
    // Backfill key for entries enqueued before idempotency was added — the
    // first attempt happens *now*, so a freshly minted key is still safe.
    if (!entry.idempotency_key) {
      entry.idempotency_key = generateIdempotencyKey();
      await persistEntry(entry).catch(() => {});
    }
    try {
      await submit(entry.payload, { idempotencyKey: entry.idempotency_key });
      await deleteEntry(entry.id);
      sent += 1;
    } catch (err) {
      failed += 1;
      await markAttempt(entry.id, (entry.attempts ?? 0) + 1).catch(() => {});
      // Don't hammer on failures — stop at first error.
      break;
    }
  }

  const remaining = (await listOfflineReports()).length;
  return { sent, failed, remaining };
}

/**
 * Register a handler that fires when the service worker notifies us it's
 * time to retry pending reports (triggered by Background Sync on
 * connectivity recovery).
 */
export function registerOfflineFlushHandler(handler) {
  if (typeof navigator === 'undefined' || !navigator.serviceWorker) return () => {};
  const onMessage = (event) => {
    if (event?.data?.type === 'cityeye.flush-offline-queue') {
      handler();
    }
  };
  navigator.serviceWorker.addEventListener('message', onMessage);
  return () => navigator.serviceWorker.removeEventListener('message', onMessage);
}

/**
 * Request a background-sync flush. No-op on browsers without Background
 * Sync API (Safari); the page should also flush on `online` events.
 */
export async function scheduleOfflineFlush() {
  if (typeof navigator === 'undefined' || !navigator.serviceWorker) return false;
  try {
    const reg = await navigator.serviceWorker.ready;
    if ('sync' in reg) {
      await reg.sync.register('cityeye-flush-offline-reports');
      return true;
    }
  } catch {
    // Ignore — caller should fall back to online-event flushing.
  }
  return false;
}
