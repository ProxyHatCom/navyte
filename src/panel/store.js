// IndexedDB of the extension (shared by the panel and the document page):
//   docs  — {id, sid, title, md, created, updated}: long answers and reports, opened in doc.html
//   files — {id, sid, name, type, size, text?, data?, ...}: attachments sent to the agent
// chrome.storage.local keeps settings and chats; big blobs live here.

const DB = 'navyte';
const STORES = ['docs', 'files'];
let dbp = null;

function open() {
  if (dbp) return dbp;
  dbp = new Promise((resolve, reject) => {
    const r = indexedDB.open(DB, 1);
    r.onupgradeneeded = () => {
      for (const s of STORES) if (!r.result.objectStoreNames.contains(s)) r.result.createObjectStore(s, { keyPath: 'id' }).createIndex('sid', 'sid');
    };
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => { dbp = null; reject(r.error); };
  });
  return dbp;
}

async function tx(store, mode, fn) {
  const db = await open();
  return new Promise((resolve, reject) => {
    const t = db.transaction(store, mode);
    let out;
    Promise.resolve(fn(t.objectStore(store))).then((v) => { out = v; });
    t.oncomplete = () => resolve(out);
    t.onerror = () => reject(t.error);
    t.onabort = () => reject(t.error || new Error('aborted'));
  });
}
const req = (r) => new Promise((resolve, reject) => { r.onsuccess = () => resolve(r.result); r.onerror = () => reject(r.error); });

export const newId = (p) => p + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
export const put = (store, rec) => tx(store, 'readwrite', (s) => req(s.put(rec)));
// writes only if the record is still there: an open document tab must not bring back a deleted chat's document
export const update = (store, rec) => tx(store, 'readwrite', (s) => req(s.getKey(rec.id)).then((k) => (k === undefined ? false : req(s.put(rec)).then(() => true))));
export const get = (store, id) => tx(store, 'readonly', (s) => req(s.get(id)));
export const del = (store, id) => tx(store, 'readwrite', (s) => req(s.delete(id)));
export const bySession = (store, sid) => tx(store, 'readonly', (s) => req(s.index('sid').getAll(sid)));
export const clear = (store) => tx(store, 'readwrite', (s) => req(s.clear()));
export async function delSession(sid) {
  for (const store of STORES) {
    await tx(store, 'readwrite', (s) => req(s.index('sid').getAllKeys(sid)).then((keys) => Promise.all(keys.map((k) => req(s.delete(k))))));
  }
}
