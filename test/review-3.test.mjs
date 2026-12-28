// Groups: what the review found the third time. node --test test/review-3.test.mjs
import assert from 'node:assert/strict';
import { random, toB64 } from '../bytes.js';
import { change, lockChange, printOf, readOn } from '../seats.js';
import { again, calm, elsewhere, four, g, given, group, members, quiet, rowsOf, said, startOver } from './crowd.mjs';

// `away` closes the app, `meanwhile` happens, and it opens again.
async function while_(one, meanwhile) { one.stop(); await calm(); await meanwhile(); await one.start(); await one.chats(); await quiet(one); }
// What someone would read with an app of their own, from all there is in the box.
const spy = async (one, from, id) => (await readOn(one.groups.ctx(), { ...structuredClone({ ...g(one, id).state, room: null, out: null, at: 0 }), room: g(from, id).room }, await rowsOf(from, id))).filter((m) => m.content?.text).map((m) => m.content.text);

given('T1: whoever is invited again believes whoever is there now, though they had seen them go', async (w) => {
  const [a, b, c, d] = await four(w);
  const id = await group(w, [a, b, c, d]);
  await a.takeOut(id, b.me.sub);
  await quiet(a, b, c, d);
  await c.seen(id);
  await while_(c, async () => {
    await a.addToGroup(id, [b.me.sub]);
    await quiet(a, b);
    await a.handOver(id, b.me.sub);
    await quiet(a, b);
    await startOver(w, a, 'fulano');
    await quiet(b, d);
  });
  assert.equal((await c.groupOf(id)).status, 'stale');
  await b.takeOut(id, c.me.sub);
  await b.addToGroup(id, [c.me.sub]);
  await quiet(b, c);
  await c.joinGroup(id);
  await quiet(b, c, d);
  await b.takeOut(id, d.me.sub);
  await quiet(b, c, d);
  await b.send(id, 'without d');
  await c.send(id, 'i saw');
  await calm();
  for (const one of [b, c]) assert.deepEqual([await members(one, id), (await one.groupOf(id)).admin, (await said(one, id)).slice(-2)], [[b.me.sub, c.me.sub].sort(), b.me.sub, ['without d', 'i saw']]);
  assert.ok(!(await spy(d, b, id)).some((x) => ['without d', 'i saw'].includes(x)));
  assert.ok(!(await c.history(id, Infinity)).messages.some((m) => m.missing), 'nothing seems to be missing');
  await again(c);
  assert.equal(g(c, id).state.print, g(b, id).state.print);
});

given('T2: one can leave a group one cannot write in; and whoever was given the place has it, though they were away', async (w) => {
  const [a, b, c, d] = await four(w);
  const id = await group(w, [a, b, c, d]);
  for (const one of [b, c]) { await one.seen(id); one.stop(); }
  await calm();
  await a.takeOut(id, d.me.sub);
  await a.handOver(id, b.me.sub);
  await quiet(a);
  await startOver(w, a, 'fulano');
  for (const one of [b, c]) { await one.start(); await one.chats(); }
  await quiet(b, c);
  assert.deepEqual([(await b.groupOf(id)).status, (await b.groupOf(id)).admin, (await c.groupOf(id)).status], ['in', b.me.sub, 'stale']);
  await b.editGroup(id, { name: 'b’s' });
  await quiet(b, c);
  assert.deepEqual(await members(b, id), [b.me.sub, c.me.sub].sort());
  await again(b);
  assert.deepEqual([(await b.groupOf(id)).name, (await b.groupOf(id)).admin], ['b’s', b.me.sub]);
  await assert.rejects(c.hide(id), /Leave the group first/);
  await c.leaveGroup(id);
  await quiet(b, c);
  assert.deepEqual([(await c.groupOf(id)).status, await members(b, id)], ['left', [b.me.sub]]);
  await c.hide(id);
  assert.deepEqual(await c.chats(), []);
});
given('T2: but not if someone was brought in on the way: that could be whoever has the old key', async (w) => {
  const [a, b, c, d] = await four(w);
  const id = await group(w, [a, b, c]);
  const [state, signer] = [{ ...g(a, id).state }, g(a, id).slip.data.sign];
  await b.seen(id);
  await while_(b, async () => {
    await startOver(w, a, 'fulano');
    const more = await change(state.list, state.print, signer, { at: Date.now(), n: 50 }, (l) => { l.members.push([d.me.sub, d.me.keyId, 9]); });
    const place = await change(more.next, await printOf(more), signer, { at: Date.now(), n: 51 }, (l) => { l.admin = b.me.keyId; l.sign = state.signs[b.me.keyId]; });
    for (const said_ of [more, place]) await d.quiet('post', { box: state.room.box, message: await lockChange(state.room, said_), turn: d.turn });
  });
  assert.equal((await b.groupOf(id)).status, 'stale');
  assert.ok(!(await members(b, id)).includes(d.me.sub));
});

given('T3: with no room to listen when coming in, it is read before writing', async (w) => {
  const [a, b, c, d] = await four(w);
  const run = w.hub.receive.bind(w.hub);
  let box = null;
  const id = await group(w, [a, b, d]);
  ({ box } = g(a, id).room);
  w.hub.receive = async (socket, text) => { const q = JSON.parse(text); const { ear } = w.hub.sockets.get(socket) ?? {}; if (q.ask === 'listen' && q.to.includes(box) && ear === c.ear) return socket.send(JSON.stringify({ n: q.n, error: 'That does not fit.' })); return run(socket, text); };
  await a.addToGroup(id, [c.me.sub]);
  await quiet(a, b, c, d);
  assert.equal((await c.groupOf(id)).status, 'in');
  await a.takeOut(id, d.me.sub);
  await quiet(a, b, d);
  await c.send(id, 'without d');
  await calm();
  assert.deepEqual([await members(c, id), await said(b, id), await spy(d, a, id)], [[a, b, c].map((p) => p.me.sub).sort(), ['without d'], []]);
});

given('T4: what another device wrote while nobody was listening is not lost', async (w) => {
  const [a, b] = await four(w);
  const phone = await elsewhere(w, a, 'fulano');
  await quiet(a, phone);
  // Permits end, and before the phone listens again a group is made on the computer.
  const quietly = phone.quiet.bind(phone);
  let id;
  phone.quiet = async (what, data) => { if (what === 'listen' && !id) { id = 'on its way'; id = await a.makeGroup({ name: 'x', subs: [b.me.sub] }); await quiet(a, b); } return quietly(what, data); };
  for (const [socket, session] of w.hub.sockets) if (session.ear === phone.ear && session.permit) { session.hears = []; void socket; }
  w.hub.renew();
  // How long it takes to get another permit depends on the computer; that it gets there does not.
  const there = async () => id?.startsWith('g:') && (await phone.chats()).some((x) => x.with === id);
  for (let i = 0; i < 100 && !(await there()); i++) await calm(50);
  assert.ok(await there(), 'it never came');
  await quiet(a, phone);
  await b.send(id, 'hello');
  await calm();
  assert.deepEqual(await said(phone, id), ['hello']);
});

given('T5: if someone may have come in while one was away, it is said', async (w) => {
  const [a, b, c, d] = await four(w);
  const id = await group(w, [a, b, c]);
  await c.seen(id);
  assert.equal((await c.groupOf(id)).apart, false);
  await while_(c, async () => { await a.addToGroup(id, [d.me.sub]); await quiet(a, b, d); await startOver(w, a, 'fulano'); await quiet(b, d); });
  assert.deepEqual([(await c.groupOf(id)).status, (await c.groupOf(id)).apart, (await b.groupOf(id)).apart], ['in', true, false]);
  await c.send(id, 'hi');
  await calm();
  assert.deepEqual([await said(b, id), await spy(d, b, id)], [['hi'], []]);
  await again(c);
  assert.equal((await c.groupOf(id)).apart, true);
});

given('T6: whoever was taken out cannot invite someone who does not know who is in charge', async (w) => {
  const [a, b, c, d] = await four(w);
  const id = await group(w, [a, b, c, d]);
  await c.seen(id);
  await while_(c, async () => {
    await a.takeOut(id, d.me.sub);
    await a.handOver(id, b.me.sub);
    await quiet(a, b, d);
    await startOver(w, a, 'fulano');
    await quiet(b);
  });
  assert.equal((await c.groupOf(id)).status, 'stale');
  const { room } = g(b, id);
  const { makeSigner, signOf } = await import('../seats.js');
  const signer = await makeSigner();
  const theirs = await change(null, null, signer, { at: Date.now(), n: 9 }, (l) => Object.assign(l, { gid: room.gid, name: 'thursday films', admin: d.me.keyId, sign: signOf(signer), members: [[d.me.sub, d.me.keyId, 0], [b.me.sub, b.me.keyId, 1], [c.me.sub, c.me.keyId, 2]] }));
  const { seq } = await d.quiet('post', { box: room.box, message: await lockChange(room, theirs), turn: d.turn });
  await d.queue(c.me.sub, { type: 'invite', room: room.secret, seq, print: await printOf(theirs), once: toB64(random(16)) });
  await quiet(c, d);
  assert.deepEqual((await c.chats()).filter((x) => x.asks), []);
  assert.equal((await c.groupOf(id)).status, 'stale');
  await b.takeOut(id, c.me.sub);      // and the good one is good
  await b.addToGroup(id, [c.me.sub]);
  await quiet(b, c);
  assert.deepEqual((await c.chats()).filter((x) => x.asks).map((x) => x.group.by), [b.me.sub]);
});

given('V1: who left after an invitation was sent is out for whoever says yes to it later', async (w) => {
  const [a, b, c, d] = await four(w);
  const id = await group(w, [a, b, c, d]);
  await c.seen(id);
  await while_(c, async () => { await a.handOver(id, b.me.sub); await quiet(a, b, d); await startOver(w, a, 'fulano'); await quiet(b, d); });
  assert.equal((await c.groupOf(id)).status, 'stale');
  await b.takeOut(id, c.me.sub);
  await b.addToGroup(id, [c.me.sub]);
  await quiet(b, c);
  b.stop();
  await calm();
  await d.leaveGroup(id);
  await quiet(c, d);
  await c.joinGroup(id);
  await quiet(c);
  assert.deepEqual(await members(c, id), [b.me.sub, c.me.sub].sort());
  await c.send(id, 'without d');
  await calm();
  assert.ok(!(await spy(d, c, id)).includes('without d'));
});
given('V2: the first invitation of whoever got the place is good, also for someone who had been taken out', async (w) => {
  const [a, b, c] = await four(w);
  const id = await group(w, [a, b, c]);
  await a.takeOut(id, c.me.sub);
  await quiet(a, b, c);
  await a.handOver(id, b.me.sub);
  await quiet(a, b);
  await startOver(w, a, 'fulano');
  await quiet(b, c);
  await b.addToGroup(id, [c.me.sub]);
  await quiet(b, c);
  assert.equal((await c.chats()).find((x) => x.with === id).asks, true, 'they are asked');
  await c.joinGroup(id);
  await quiet(b, c);
  await b.send(id, 'hello');
  await c.send(id, 'hi');
  await calm();
  assert.deepEqual([(await c.groupOf(id)).status, (await said(b, id)).slice(-2), (await said(c, id)).slice(-2)], ['in', ['hello', 'hi'], ['hello', 'hi']]);
});
