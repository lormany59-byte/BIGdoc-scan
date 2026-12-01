// IndexedDB storage. Everything stays on the device.
// Document: { id, name, created, updated }
// Page:     { id, docId, order, original: Blob, corners: [[x,y]x4], filter, rotation,
//             processed: Blob, thumb: Blob, width, height, created }

const DB_NAME = 'scan-pdf';
const PAGES = 'pages';
const DOCS = 'docs';
let dbPromise;

function openDb() {
  if (!dbPromise) {
    dbPromise = new Promise((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, 2);
      req.onupgradeneeded = (e) => {
        const db = req.result;
        const pages = e.oldVersion < 1
          ? db.createObjectStore(PAGES, { keyPath: 'id' })
          : req.transaction.objectStore(PAGES);
        if (e.oldVersion < 2) {
          db.createObjectStore(DOCS, { keyPath: 'id' });
          pages.createIndex('docId', 'docId');
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }
  return dbPromise;
}

async function tx(stores, mode, fn) {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const t = db.transaction(stores, mode);
    const result = fn(...[].concat(stores).map((s) => t.objectStore(s)));
    t.oncomplete = () => resolve(result?.result ?? result);
    t.onerror = () => reject(t.error);
    t.onabort = () => reject(t.error);
  });
}

export function newId() {
  return Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
}

/* ---------- documents ---------- */

/** All documents, newest activity first. */
export async function getDocs() {
  const docs = await tx(DOCS, 'readonly', (s) => s.getAll());
  return docs.sort((a, b) => b.updated - a.updated);
}

export function getDoc(id) {
  return tx(DOCS, 'readonly', (s) => s.get(id));
}

export function putDoc(doc) {
  return tx(DOCS, 'readwrite', (s) => { s.put(doc); });
}

/** Mark a document as just changed (moves it to the top of the list). */
export async function touchDoc(id) {
  const doc = await getDoc(id);
  if (doc) { doc.updated = Date.now(); await putDoc(doc); }
}

/** Delete a document and all of its pages. */
export async function deleteDoc(id) {
  const ids = (await getPages(id)).map((p) => p.id);
  return tx([DOCS, PAGES], 'readwrite', (docs, pages) => {
    docs.delete(id);
    ids.forEach((pid) => pages.delete(pid));
  });
}

/* ---------- pages ---------- */

export async function getPages(docId) {
  const pages = await tx(PAGES, 'readonly', (s) => s.index('docId').getAll(docId));
  return pages.sort((a, b) => a.order - b.order);
}

/** Cover thumbnail and page count per document: Map(docId → {count, cover}). */
export async function getDocSummaries() {
  const pages = await tx(PAGES, 'readonly', (s) => s.getAll());
  const map = new Map();
  for (const p of pages) {
    const e = map.get(p.docId) || { count: 0, cover: null, coverOrder: Infinity };
    e.count++;
    if (p.order < e.coverOrder) { e.cover = p.thumb; e.coverOrder = p.order; }
    map.set(p.docId, e);
  }
  return map;
}

export function putPage(page) {
  return tx(PAGES, 'readwrite', (s) => { s.put(page); });
}

export function deletePage(id) {
  return tx(PAGES, 'readwrite', (s) => { s.delete(id); });
}

/** Persist new order: page ids in display order. */
export async function saveOrder(docId, ids) {
  const byId = new Map((await getPages(docId)).map((p) => [p.id, p]));
  return tx(PAGES, 'readwrite', (s) => {
    ids.forEach((id, i) => {
      const p = byId.get(id);
      if (p && p.order !== i) { p.order = i; s.put(p); }
    });
  });
}

/**
 * Pages saved by the first version of the app had no document. Gather them into
 * one document so nothing is lost after the update.
 */
export async function migrateLoosePages(makeName) {
  const loose = (await tx(PAGES, 'readonly', (s) => s.getAll())).filter((p) => !p.docId);
  if (!loose.length) return;
  const created = Math.min(...loose.map((p) => p.created || Date.now()));
  const doc = { id: newId(), name: makeName(new Date(created)), created, updated: Date.now() };
  await tx([DOCS, PAGES], 'readwrite', (docs, pages) => {
    docs.put(doc);
    loose.forEach((p) => { p.docId = doc.id; pages.put(p); });
  });
}

// Ask the browser not to evict our data under storage pressure (best effort).
export function requestPersistence() {
  navigator.storage?.persist?.().catch(() => {});
}
