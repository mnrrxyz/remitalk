// Keeps this browser's keys. IndexedDB can hold keys that not even the page can read back.
function run(mode, work) {
  return new Promise((ok, fail) => {
    const open = indexedDB.open('remitalk', 1);
    open.onupgradeneeded = () => open.result.createObjectStore('all');
    open.onerror = () => fail(open.error);
    open.onsuccess = () => {
      const tx = open.result.transaction('all', mode);
      const request = work(tx.objectStore('all'));
      tx.oncomplete = () => { open.result.close(); ok(request.result); };
      tx.onerror = () => fail(tx.error);
    };
  });
}
export const store = {
  get: (key) => run('readonly', (all) => all.get(key)),
  set: (key, value) => run('readwrite', (all) => all.put(value, key)),
  delete: (key) => run('readwrite', (all) => all.delete(key)),
  clear: () => run('readwrite', (all) => all.clear()),
};
