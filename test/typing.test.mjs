// Who is writing: who sees it, who does not, and that the server keeps nothing of it.
// node --test test/typing.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { lockTyping, openTyping } from '../keys.js';
import { calm, given, four, g, group, quiet } from './crowd.mjs';

// What each one sees from here on: [chat, who].
const watch = (one) => { const all = []; one.addEventListener('typing', ({ detail }) => all.push([detail.with, detail.from])); return all; };
const writes = async (one, id) => { one.typed.clear(); await one.typing(id); await calm(); };
const stored = (w) => JSON.stringify(['boxes', 'slips', 'bells', 'files', 'state', 'accounts'].map((t) => [...w.hub.sql.exec(`SELECT * FROM ${t}`)]));

given('the other person sees it, whoever writes does not, and nothing is kept nor rings', async (w) => {
  const [a, b, c] = await four(w);
  await a.notify('https://web.push.apple.com/fulano');
  await b.send(a.me.sub, 'hi');
  await a.watching(false);
  await calm();
  const [seenA, seenB, seenC, before, rang] = [watch(a), watch(b), watch(c), stored(w), w.pushed.length];
  await writes(b, a.me.sub);
  assert.deepEqual([seenA, seenB, seenC], [[[b.me.sub, b.me.sub]], [], []]);
  assert.equal(stored(w), before);
  assert.equal(w.pushed.length, rang);
  assert.deepEqual((await a.chats()).map((x) => [x.last.content.text, x.unread]), [['hi', 1]]);
});

given('it is said once every few seconds, and again after a message', async (w) => {
  const [a, b] = await four(w);
  const seen = watch(a);
  for (let i = 0; i < 5; i++) await b.typing(a.me.sub);
  await calm();
  assert.equal(seen.length, 1);
  await b.send(a.me.sub, 'hi');
  await b.typing(a.me.sub);
  await calm();
  assert.equal(seen.length, 2);
});

given('nobody passes for someone else, and it is not good in another chat', async (w) => {
  const [a, b] = await four(w);
  const seen = watch(a);
  const box = a.boxesOf(b.me.sub)[0], back = b.boxesOf(a.me.sub)[0];
  const mine = await lockTyping(box.pair, a.account.keyId);
  for (const data of [mine, 'AAAA', '', await lockTyping({ ...back.pair, box: 'other' }, b.account.keyId)]) a.heard({ event: 'typing', box: box.box, data }).catch(() => {});
  await calm();
  assert.deepEqual(seen, []);
  await openTyping(box.pair, b.account.keyId, await lockTyping(back.pair, b.account.keyId));
  for (const data of [undefined, 7, '', 'A'.repeat(8001)]) await assert.rejects(b.quiet('typing', { box: back.box, data }), /does not fit/);
});

given('blocked people neither see it nor are seen', async (w) => {
  const [a, b] = await four(w);
  await b.send(a.me.sub, 'hi');
  await a.block(b.me.sub, true);
  const [seenA, seenB] = [watch(a), watch(b)];
  await writes(b, a.me.sub);
  await writes(a, b.me.sub);
  assert.deepEqual([seenA, seenB], [[], []]);
});

given('whoever waits to be let in neither sees it nor is seen, until they are', async (w) => {
  const [a, b] = await four(w, false);
  await b.send(a.me.sub, 'hi');
  await a.setOnly(true);
  const [seenA, seenB] = [watch(a), watch(b)];
  await writes(b, a.me.sub);
  await writes(a, b.me.sub);
  assert.deepEqual([seenA, seenB], [[], []]);
  await a.letIn(b.me.sub);
  await writes(b, a.me.sub);
  await writes(a, b.me.sub);
  assert.deepEqual([seenA.length, seenB.length], [1, 1]);
});

given('whoever turns it off does not say it nor see it, on any of their devices', async (w) => {
  const [a, b] = await four(w);
  const other = w.device(a.keys);
  await other.start();
  await w.login(other, 'fulano');
  await other.start();
  await other.open();
  await other.chats();
  await a.setTypes(false);
  await calm();
  assert.equal(other.types, false);
  const [seenA, seenB] = [watch(a), watch(b)];
  await writes(b, a.me.sub);
  await writes(a, b.me.sub);
  await writes(other, b.me.sub);
  assert.deepEqual([seenA, seenB], [[], []]);
  await other.setTypes(true);
  await calm();
  await writes(b, a.me.sub);
  await writes(a, b.me.sub);
  assert.deepEqual([seenA.length, seenB.length], [1, 1]);
});

given('in a group everyone sees who it is, and whoever was taken out does not', async (w) => {
  const [a, b, c] = await four(w);
  const id = await group(w, [a, b, c]);
  const [seenA, seenB, seenC] = [watch(a), watch(b), watch(c)];
  await writes(b, id);
  assert.deepEqual([seenA, seenB, seenC], [[[id, b.me.sub]], [], [[id, b.me.sub]]]);
  const old = g(c, id);
  const { state, room } = old;
  const before = structuredClone({ list: state.list, cuts: state.cuts, old: state.old });
  await a.takeOut(id, c.me.sub);
  await quiet(a, b);
  // c goes on listening, with the room in hand and the list of before, and says it too.
  await c.quiet('listen', { to: [room.box] });
  const heard = [];
  const was = c.heard.bind(c);
  c.heard = async (event) => { if (event.event === 'typing') heard.push(event); return was(event); };
  const { lockTyping: lock, openTyping: undo } = await import('../seats.js');
  await writes(a, id);
  assert.equal(heard.length, 1, 'it does reach that line');
  assert.equal(await undo(c.groups.ctx(), { room, ...before }, heard[0].data), null);
  const count = seenB.length;
  await c.quiet('typing', { box: room.box, data: await lock(c.groups.ctx(), { room, ...before }) });
  await calm();
  assert.equal(seenB.length, count);
  await b.block(a.me.sub, true);
  await writes(a, id);
  assert.equal(seenB.length, count, 'nor someone blocked');
});
