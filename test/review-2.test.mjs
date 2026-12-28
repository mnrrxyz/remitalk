// Groups: what it found the second time. node --test test/review-2.test.mjs
import assert from 'node:assert/strict';
import { bellOf } from '../bells.js';
import { random, toB64 } from '../bytes.js';
import { change, lockChange, makeSigner, printOf, readOn, signOf } from '../seats.js';
import { calm, given, said, quiet, again, four, group, members, g, rowsOf, startOver } from './crowd.mjs';

// --- and what it found the second time
given('N4: what the first change someone reads tells is looked at too', async (w) => {
  const [a, b, c] = await four(w);
  const { roomOf, newRoom, tell, nameOfChange } = await import('../seats.js');
  for (const alter of [(t) => { t.all[1].whom = null; }, (t) => { t.by = c.me.sub; }, (t) => { t.all[1] = { ...t.all[1], type: 'text', text: 'x' }; }, (t) => { t.all[1].what = 'joined'; }, (t) => { t.all = [{ what: 'named', name: { a: 1 } }]; }, (t) => { t.all[1].more = 'x'; }, (t) => { t.all = null; }, (t) => { t.all = [null]; }]) {
    const [room, signer] = [await roomOf(newRoom()), await makeSigner()];
    const said = await change(null, null, signer, { at: Date.now(), n: 1 }, (l) => Object.assign(l, { gid: room.gid, name: 'x', admin: a.me.keyId, sign: signOf(signer), members: [[a.me.sub, a.me.keyId, 0], [b.me.sub, b.me.keyId, 1]] }));
    said.told = structuredClone(tell(null, said.next));
    alter(said.told);
    assert.equal(await nameOfChange(said), null);
    await a.quiet('post', { box: room.box, message: await lockChange(room, said), turn: a.turn });
    await a.queue(b.me.sub, { type: 'invite', room: room.secret, seq: 1, print: await printOf(said), once: toB64(random(16)) });
  }
  await quiet(a, b);
  assert.deepEqual(await b.chats(), []);
});

given('N5: a group full of junk does not hold the list of chats, nor another group', async (w) => {
  const [a, b, c] = await four(w);
  const [full, other] = [await group(w, [a, b, c], 'full'), await group(w, [a, b, c], 'other')];
  await a.send(other, 'here');
  await calm();
  for (const id of [full, other]) await c.seen(id);
  c.stop();
  await calm();
  const { box } = g(b, full).room;
  let { top } = w.hub.row('SELECT MAX(seq) AS top FROM boxes WHERE box = ?', box);
  for (let i = 0; i < 1500; i++) w.sql.exec('INSERT INTO boxes VALUES (?, ?, ?, ?, ?)', box, ++top, toB64(random()), toB64(random(3000)), toB64(random()));
  const quietly = c.quiet.bind(c);
  c.quiet = async (what, data) => { if (what === 'read' && data.box === box) await calm(100); return quietly(what, data); };
  await c.start();
  const from = Date.now();
  const list = await c.chats();
  assert.ok(Date.now() - from < 2200 && list.some((x) => x.with === other), `the list took ${Date.now() - from}`);
  const then = Date.now();
  await c.send(other, 'me too');
  assert.deepEqual(await said(c, other), ['here', 'me too']);
  assert.ok(Date.now() - then < 500);
  assert.ok(g(c, full).reading, 'the other one was still being read');
  c.stop();
});

given('C1: leaving counts the second time too, though the first one was deleted', async (w) => {
  const [a, b, c] = await four(w);
  const id = await group(w, [a, b, c]);
  for (let round = 0; round < 3; round++) {
    await b.send(id, `round ${round}`);
    await b.leaveGroup(id);
    await quiet(a, b, c);
    for (const one of [a, c]) assert.deepEqual(await members(one, id), [a.me.sub, c.me.sub].sort(), `round ${round}`);
    await b.hide(id);
    await a.addToGroup(id, [b.me.sub]);
    await quiet(a, b, c);
    assert.equal((await b.groupOf(id)).status, 'in');
  }
});

given('C2: opening the app does not take down the bells of its groups', async (w) => {
  const [a, b] = await four(w);
  await b.notify(JSON.stringify({ endpoint: 'https://web.push.apple.com/b', p256dh: 'B'.repeat(87), auth: 'a'.repeat(22) }));
  const id = await group(w, [a, b]);
  const bell = await bellOf(g(b, id).room.bell);
  const hung = () => w.hub.rows('SELECT slot FROM bells WHERE bell = ?', bell).length;
  await calm();
  assert.equal(hung(), 1);
  let least = 1;
  const run = w.hub.receive.bind(w.hub);
  w.hub.receive = async (...all) => { await run(...all); least = Math.min(least, hung()); };
  for (let i = 0; i < 3; i++) { await again(b); await b.hooking; }
  assert.equal(least, 1);
  await b.leaveGroup(id);
  await quiet(a, b);
  await b.hooking;
  assert.equal(hung(), 0);
});

given('C3: what someone had written before getting another key is not lost, though it is learnt while reading', async (w) => {
  const [a, b, c] = await four(w);
  const id = await group(w, [a, b, c]);
  await c.seen(id);
  c.stop();
  await calm();
  for (let i = 0; i < 100; i++) await b.send(id, `${i}`);
  const quietly = c.quiet.bind(c);
  let done;
  c.quiet = async (what, data) => { if (what === 'read' && data.box === g(a, id).room.box) { done ??= startOver(w, b, 'mengana'); await calm(40); } return quietly(what, data); };
  await c.start();
  await c.chats();
  await done;
  await quiet(a, c);
  assert.equal((await said(c, id)).length, 100);
  await again(c);
  assert.equal((await said(c, id)).length, 100);
});

given('C4: a group there was no room to listen to is read before writing; and what is asked while the line comes back waits', async (w) => {
  const [a, b, c, d] = await four(w);
  const id = await group(w, [a, b, c, d]);
  await c.seen(id);
  c.stop();
  await calm();
  const { box } = g(a, id).room;
  const run = w.hub.receive.bind(w.hub);
  w.hub.receive = async (socket, text) => { const q = JSON.parse(text); if (q.ask === 'listen' && q.to.includes(box)) return socket.send(JSON.stringify({ n: q.n, error: 'That does not fit.' })); return run(socket, text); };
  await c.start();
  await c.chats();
  await a.takeOut(id, d.me.sub);
  await quiet(a, b, d);
  await c.send(id, 'without d');
  await calm();
  assert.deepEqual([await members(c, id), await said(b, id)], [[a.me.sub, b.me.sub, c.me.sub].sort(), ['without d']]);
  const rows = await rowsOf(a, id);
  assert.deepEqual((await readOn(d.groups.ctx(), { ...structuredClone({ ...g(d, id).state, room: null, out: null }), room: g(a, id).room }, rows)).filter((m) => m.content?.text), []);
  w.hub.receive = run;
  a.stop();
  await calm();
  const back = a.start();
  await back;
  await Promise.all([a.editGroup(id, { name: 'new name' }), a.markUnread(id), a.send(id, 'hello')]);
  await calm();
  assert.equal((await b.groupOf(id)).name, 'new name');
});

given('many false places on some bells do not delay the others', async (w) => {
  const { lockAddress } = await import('../bells.js');
  const [codes, order] = [Array.from({ length: 28 }, () => toB64(random(16))), []];
  for (const [i, code] of codes.entries()) for (let n = 0; n < (i < 27 ? 60 : 1); n++) w.sql.exec('INSERT INTO bells VALUES (?, ?, ?)', await bellOf(code), toB64(random(16)), await lockAddress(code, `https://web.push.apple.com/${i}`));
  w.hub.notify = async (address) => { order.push(address.split('/').at(-1)); return true; };
  await Promise.all(codes.map((code) => w.hub.ring(code)));
  assert.equal(order.length, 27 * 60 + 1);
  assert.ok(order.indexOf('27') < 80, `it was number ${order.indexOf('27')}`);
});
