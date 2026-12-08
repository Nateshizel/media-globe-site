// Everything the page keeps lives in this browser only: IndexedDB for the loaded history,
// localStorage for small edits (news sources, artist countries).
(function (root) {
  'use strict';
  const DB = 'media-globe', ST = 'kv';
  function open() {
    return new Promise((ok, no) => {
      if (!('indexedDB' in root)) return no(new Error('no IndexedDB'));
      const r = indexedDB.open(DB, 1);
      r.onupgradeneeded = () => r.result.createObjectStore(ST);
      r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error);
    });
  }
  async function op(mode, fn) {
    const db = await open();
    return new Promise((ok, no) => {
      const tx = db.transaction(ST, mode), req = fn(tx.objectStore(ST));
      tx.oncomplete = () => { db.close(); ok(req && req.result); }; tx.onerror = () => { db.close(); no(tx.error); };
    });
  }
  const get = k => op('readonly', s => s.get(k)).catch(() => null);
  const put = (k, v) => op('readwrite', s => s.put(v, k)).catch(() => null);
  const del = k => op('readwrite', s => s.delete(k)).catch(() => null);
  const LS = 'media-globe:';
  const getLocal = (k, d) => { try { const v = localStorage.getItem(LS + k); return v ? JSON.parse(v) : d; } catch (e) { return d; } };
  const setLocal = (k, v) => { try { localStorage.setItem(LS + k, JSON.stringify(v)); } catch (e) {} };
  function forgetAll() {
    try { for (const k of Object.keys(localStorage)) if (k.startsWith(LS)) localStorage.removeItem(k); } catch (e) {}
    return del('history');
  }
  root.MGStore = { get, put, del, getLocal, setLocal, forgetAll };
})(window);
