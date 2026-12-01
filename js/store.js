// IndexedDB storage for scanned pages. Everything stays on the device.
// Page record: { id, order, original: Blob, corners: [[x,y]x4], filter, rotation,
//                processed: Blob, thumb: Blob, width, height, created }

const DB_NAME = 'scan-pdf';
const STORE = 'pages';
let dbPromise;

function openDb() {
  if (!dbPromise) {
    dbPromise = new Promise((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, 1);
      req.onupgradeneeded = () => req.result.createObjectStore(STORE, { keyPath: 'id' });
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }
  return dbPromise;
}

async function tx(mode, fn) {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const t = db.transaction(STORE, mode);
    const store = t.objectStore(STORE);
    const result = fn(store);
    t.oncomplete = () => resolve(result?.result ?? result);
    t.onerror = () => reject(t.error);
    t.onabort = () => reject(t.error);
  });
}

export async function getAllPages() {
  const pages = await tx('readonly', (s) => s.getAll());
  return pages.sort((a, b) => a.order - b.order);
}

export function putPage(page) {
  return tx('readwrite', (s) => { s.put(page); });
}

export function deletePage(id) {
  return tx('readwrite', (s) => { s.delete(id); });
}

export function clearPages() {
  return tx('readwrite', (s) => { s.clear(); });
}

/** Persist new order: ids in display order. */
export async function saveOrder(ids) {
  const pages = await getAllPages();
  const byId = new Map(pages.map((p) => [p.id, p]));
  return tx('readwrite', (s) => {
    ids.forEach((id, i) => {
      const p = byId.get(id);
      if (p && p.order !== i) { p.order = i; s.put(p); }
    });
  });
}

export function newId() {
  return Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
}

// Ask the browser not to evict our data under storage pressure (best effort).
export function requestPersistence() {
  navigator.storage?.persist?.().catch(() => {});
}
