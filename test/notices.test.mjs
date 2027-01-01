// sw.js, with a stand-in for the browser: what it shows, and what it leaves written for the app.
// node --test test/notices.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { runInNewContext } from 'node:vm';

const code = await readFile(new URL('../sw.js', import.meta.url), 'utf8');

// IndexedDB: one place with things in it, where each transaction waits for the one before.
function database(all) {
  let last = Promise.resolve();
  const later = (request, result) => queueMicrotask(() => { request.result = result; request.onsuccess?.(); });
  const db = { createObjectStore() {}, close() {}, transaction() {
    const tx = { objectStore: () => ({ get: (key) => { const request = {}; tx.run = () => later(request, all.get(key)); return request; }, put: (value, key) => { all.set(key, structuredClone(value)); } }) };
    last = last.then(async () => { tx.run(); await new Promise((ok) => setTimeout(ok)); tx.oncomplete(); });
    return tx;
  } };
  return { open: () => { const request = {}; later(request, db); return request; } };
}
// tagWorks: false on an iPhone. closes: whether close() does something, which on iPhone takes 30 seconds.
function phone({ tagWorks = false, closes = true, page } = {}) {
  const [store, heard] = [new Map([['callers', new Map([['bell-m', { sub: 'sub-m', handle: 'mengana' }], ['bell-z', { sub: 'sub-z', handle: 'zutano' }], ['door-m', { sub: 'sub-m', handle: 'mengana', door: true }]])]]), {}];
  const [opened, told] = [[], []];
  let there = [];
  const self = {
    addEventListener: (type, run) => { heard[type] = run; }, skipWaiting() {},
    registration: {
      getNotifications: async () => [...there],
      showNotification: async (title, { body, tag, data }) => { if (tagWorks) there = there.filter((n) => n.tag !== tag); const one = { title, body, tag, data, close: () => { if (closes) there = there.filter((n) => n !== one); } }; there.push(one); },
    },
    clients: { claim() {}, matchAll: async () => (page ? [{ postMessage: (m) => told.push(m), focus: async () => {} }] : []), openWindow: async (to) => { opened.push(to); } },
  };
  runInNewContext(code, { crypto, TextEncoder, Uint8Array, btoa, self, indexedDB: database(store), caches: { delete() {} }, Map, Promise, queueMicrotask });
  const fire = async (type, more) => { let work; heard[type]({ ...more, waitUntil: (w) => { work = w; } }); await work; };
  return { self, store, opened, told, get seen() { return there.map((n) => [n.title, n.body].filter(Boolean).join(': ')); }, get all() { return there; },
    push: (said) => fire('push', { data: said === undefined ? null : { json: () => JSON.parse(typeof said === 'string' ? said : JSON.stringify(said)) } }),
    tap: (n) => fire('notificationclick', { notification: n }), sweep: (n) => { there = there.filter((x) => x !== n); return fire('notificationclose', { notification: n }); } };
}

test('a notice says who wrote and how many are unread, one for each person', async () => {
  for (const kind of [{ tagWorks: false }, { tagWorks: true }]) {
    const p = phone(kind);
    await p.push({ bell: 'bell-m', n: 1 });
    assert.deepEqual(p.seen, ['~mengana: New message']);
    await p.push({ bell: 'bell-m', n: 23 });
    await p.push({ bell: 'bell-z', n: 1 });
    assert.deepEqual(p.seen, ['~mengana: 24 new messages', '~zutano: New message']);
    p.store.set('rang', new Map([['sub-m', 2]]));      // the app was open, and read all but two
    await p.push({ bell: 'bell-m', n: 1 });
    assert.deepEqual(p.seen, ['~zutano: New message', '~mengana: 3 new messages']);
  }
});
test('someone asks to be let in, and whoever waited is in: these say it without a bell', async () => {
  const p = phone();
  await p.push({ asked: 'zutano' });
  await p.push({ in: true });
  assert.deepEqual(p.seen, ['~zutano: Asked to join', 'You’re in: Open RemiTalk to start']);
  await p.tap(p.all[0]);
  assert.equal(p.store.get('tapped').sub, 'requests');
  assert.equal(p.store.get('rang'), undefined);      // no message
});
test('being added to a group has a notice of its own, that is no message', async () => {
  const p = phone();
  await p.push({ bell: 'bell-m', n: 1 });
  await p.push({ bell: 'door-m', n: 1 });
  await p.push({ bell: 'door-m', n: 1 });
  assert.deepEqual(p.seen, ['~mengana: New message', '~mengana: Added you to a group']);
  assert.equal(p.store.get('rang').get('sub-m'), 1);
  await p.tap(p.all[1]);
  assert.equal(p.store.get('tapped').sub, 'added:sub-m');
  assert.deepEqual(p.seen, ['~mengana: New message']);
});
test('two at once are both counted', async () => {
  const p = phone();
  await Promise.all([p.push({ bell: 'bell-m', n: 2 }), p.push({ bell: 'bell-m', n: 3 })]);
  assert.equal(p.store.get('rang').get('sub-m'), 5);
});
test('if the old one does not close, the new one is shown all the same', async () => {
  const p = phone({ closes: false });
  for (const n of [1, 2]) await p.push({ bell: 'bell-m', n });
  assert.deepEqual(p.seen, ['~mengana: New message', '~mengana: 3 new messages']);
});
test('something is always shown, and without a name if it is not known', async () => {
  for (const said of [undefined, 'not json', 'null', { bell: 'another', n: 3 }, { bell: 'bell-m' }, { bell: 'bell-m', n: -4 }, { bell: 'bell-m', n: 'x' }]) {
    const p = phone();
    await p.push(said);
    assert.deepEqual(p.seen, ['You have a new message'], JSON.stringify(said));
  }
  const out = phone();      // logged out: nothing is left written
  out.store.clear();
  await out.push({ bell: 'bell-m', n: 1 });
  assert.deepEqual([out.seen, out.store.size], [['You have a new message'], 0]);
});
test('tapping one leaves written whose it was, and not in the address', async () => {
  const [closed, open] = [phone(), phone({ page: true })];
  for (const p of [closed, open]) {
    await p.push({ bell: 'bell-z', n: 1 });
    await p.tap(p.all[0]);
    assert.equal(p.store.get('tapped').sub, 'sub-z');
    assert.deepEqual(p.seen, []);
  }
  assert.deepEqual([closed.opened, open.opened, open.told], [['/'], [], ['tapped']]);
});
test('one that is swept away is not taken for a tapped one', async () => {
  const p = phone();
  await p.push({ bell: 'bell-m', n: 1 });
  await p.push({ bell: 'bell-z', n: 1 });
  assert.deepEqual([...p.store.get('shown').keys()], ['sub-m', 'sub-z']);
  await p.sweep(p.all[0]);
  assert.deepEqual([...p.store.get('shown').keys()], ['sub-z']);
});
test('being named in a group says by whom, and stays there with what is said after', async () => {
  const { callOf, markOf } = await import('../bells.js');
  const calls = 'c'.repeat(22);
  const p = phone();
  p.store.get('callers').set('bell-g', { sub: 'g:1', name: 'films' }).set('call-g', { sub: 'g:1', name: 'films', call: { calls, who: [['sub-z', 'zutano'], ['sub-m', 'mengana']] } });
  const by = await markOf(calls, 'sub-m');
  assert.match(by, /^[\w-]{20}$/);
  assert.notEqual(by, await markOf(calls, 'sub-m'));
  assert.match(await callOf(calls, 'sub-m'), /^[\w-]{22}$/);
  await p.push({ bell: 'call-g', n: 1, by });
  await p.push({ bell: 'bell-g', n: 1 });
  assert.deepEqual(p.seen, ['films: ~mengana mentioned you', 'films: 2 new group messages']);
  await p.push({ bell: 'call-g', n: 2, by });
  assert.deepEqual(p.seen, ['films: 2 new group messages', 'films: You were mentioned 2 times']);
  await p.sweep(p.all[0]);
  assert.ok(p.store.get('shown').has('g:1'));      // the other one is still there
  await p.push({ bell: 'call-g', n: 1, by: 'x'.repeat(20) });
  assert.deepEqual(p.seen, ['films: You were mentioned']);
  await p.tap(p.all[0]);
  assert.equal(p.store.get('tapped').sub, 'g:1');
});
