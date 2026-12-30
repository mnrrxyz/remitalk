// A whole conversation, several pages at a time: for looking for words in it, and for exporting it. node --test test/whole.test.mjs
import assert from 'node:assert/strict';
import { calm, given, words, quiet, again, elsewhere, four, group, startOver } from './crowd.mjs';

const counted = (one) => { const seen = { reads: 0, most: 0, now: 0 }; const quiet = one.quiet.bind(one); one.quiet = async (what, more) => { if (what !== 'read') return quiet(what, more); seen.reads++; seen.most = Math.max(seen.most, ++seen.now); try { return await quiet(what, more); } finally { seen.now--; } }; return seen; };
// What it says on the way: always the end of the conversation, longer each time.
const followed = async (one, id) => { const told = []; const all = await one.whole(id, (some, more) => told.push([words({ messages: some }), more])); return { all, told }; };
const grows = (told, all) => { told.forEach(([some, more], i) => { assert.deepEqual(some, all.slice(all.length - some.length)); assert.equal(more, i < told.length - 1); if (i) assert.ok(some.length > told[i - 1][0].length); }); };

given('a chat of two comes whole, in order, with several pages at a time', async (w) => {
  const [a, b] = await four(w);
  for (let i = 0; i < 950; i++) await a.send(b.me.sub, `m${i}`);
  await a.erase(b.me.sub, (await a.history(b.me.sub, Infinity)).messages.find((m) => m.content?.text === 'm100').id);
  const phone = await elsewhere(w, b, 'mengana');
  const seen = counted(phone);
  const { all, told } = await followed(phone, a.me.sub);
  const should = Array.from({ length: 950 }, (_, i) => (i === 100 ? '(deleted)' : `m${i}`));
  assert.deepEqual(words({ messages: all }), should);
  assert.ok(!all.some((m) => m.missing));
  grows(told, should);
  assert.ok(seen.reads <= 12 && seen.most === 4, JSON.stringify(seen));
  seen.reads = 0;
  assert.equal((await phone.whole(a.me.sub)).length, 950);
  assert.equal(seen.reads, 0, 'it is brought once');
  // The screen gets the same as going back little by little.
  const slow = await elsewhere(w, b, 'mengana');
  let past = await slow.history(a.me.sub);
  while (past.more) past = await slow.older(a.me.sub);
  assert.deepEqual(past.messages.map((m) => [m.id, m.when]), all.map((m) => [m.id, m.when]));
});

given('it stops when nobody wants it any more, and new ones come in meanwhile', async (w) => {
  const [a, b] = await four(w);
  for (let i = 0; i < 1200; i++) await a.send(b.me.sub, `m${i}`);
  const phone = await elsewhere(w, b, 'mengana');
  const seen = counted(phone);
  const stop = new AbortController();
  let times = 0;
  await phone.whole(a.me.sub, () => { if (++times === 2) stop.abort(); }, stop.signal);
  assert.equal(times, 2);
  assert.ok(seen.reads <= 8);
  const [all] = await Promise.all([phone.whole(a.me.sub), a.send(b.me.sub, 'last'), phone.send(a.me.sub, 'an answer')]);
  assert.ok(all.length >= 1200);
  await calm();
  const said = words({ messages: await phone.whole(a.me.sub) });
  assert.deepEqual([said.length, said[0], said.slice(-2).sort()], [1202, 'm0', ['an answer', 'last']]);
});

given('it goes on over whoever started over, and over a line that fell', async (w) => {
  const [a, b] = await four(w);
  for (let i = 0; i < 250; i++) await b.send(a.me.sub, `before ${i}`);
  const other = await startOver(w, b, 'mengana');
  await a.update();
  for (let i = 0; i < 250; i++) await other.send(a.me.sub, `after ${i}`);
  await calm();
  await again(a);
  const seen = a.quiet.bind(a);
  a.quiet = async (what, more) => { if (what === 'read') { a.quiet = seen; throw new Error('No connection.'); } return seen(what, more); };
  await assert.rejects(a.whole(b.me.sub), /No connection/);
  const all = await a.whole(b.me.sub);
  assert.deepEqual(words({ messages: all }), [...Array.from({ length: 250 }, (_, i) => `before ${i}`), ...Array.from({ length: 250 }, (_, i) => `after ${i}`)]);
  assert.ok(!all.some((m) => m.missing));
});

given('a server that keeps one back is found out, as always', async (w) => {
  const [a, b] = await four(w);
  for (let i = 0; i < 420; i++) await a.send(b.me.sub, `m${i}`);
  const hidden = (await a.history(b.me.sub, Infinity)).messages.find((m) => m.content.text === 'm150').id;
  w.sql.exec('DELETE FROM boxes WHERE id = ?', hidden);
  const phone = await elsewhere(w, b, 'mengana');
  const all = await phone.whole(a.me.sub);
  assert.equal(all.length, 419);
  assert.deepEqual(all.filter((m) => m.missing).map((m) => m.content.text), ['m151']);
});

given('a group comes whole too, with people that come and go in the middle', async (w) => {
  const [a, b, c, d] = await four(w);
  const id = await group(w, [a, b, c]);
  for (let i = 0; i < 260; i++) await [a, b, c][i % 3].send(id, `one ${i}`);
  await a.takeOut(id, c.me.sub);
  await a.addToGroup(id, [d.me.sub]);
  await quiet(a, b, c, d);
  for (let i = 0; i < 260; i++) await [a, b, d][i % 3].send(id, `two ${i}`);
  await b.seen(id);
  await quiet(a, b, d);
  const should = words({ messages: (await a.history(id, Infinity)).messages });
  await again(b);
  const { all, told } = await followed(b, id);
  assert.deepEqual(words({ messages: all }), should);
  assert.equal(all.filter((m) => /^(one|two) /.test(m.content.text ?? '')).length, 520);
  assert.ok(!all.some((m) => m.missing));
  grows(told, should);
  // Who came later has it from there on.
  await again(d);
  const his = words({ messages: await d.whole(id) }).filter((x) => !x.startsWith('['));
  assert.deepEqual([his.length, his[0]], [260, 'two 0']);
});
