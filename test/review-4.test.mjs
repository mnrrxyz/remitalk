// What someone who had not seen any of this found in groups, the last time before they were published. node --test test/review-4.test.mjs
import assert from 'node:assert/strict';
import test from 'node:test';
import { random, toB64 } from '../bytes.js';
import { isName, looksSigned } from '../seats.js';
import { calm, given, words, quiet, elsewhere, four, group, g, startOver } from './crowd.mjs';

const JPEG = `data:image/jpeg;base64,${Buffer.from([0xff, 0xd8, 0xff, 0xc0, 0, 17, 8, 0, 32, 0, 32, 3, 1, 0x11, 0, 2, 0x11, 0, 3, 0x11, 0, 0xff, 0xda, 0, 2, 1, 2, 3, 0xff, 0xd9]).toString('base64')}`;
const place = (name) => JSON.stringify({ endpoint: `https://fcm.googleapis.com/${name}` });

for (const closed of [true, false]) given(`a group that is muted, or left, on one device rings on none of them, ${closed ? 'though the other is closed' : 'though nobody looks at the other'}`, async (w) => {
  const [a, b, c, d] = await four(w);
  const id = await group(w, [a, b, c, d]);
  const phone = await elsewhere(w, b, 'mengana');
  await phone.groups.idle();
  await b.notify(place('computer')); await phone.notify(place('phone'));
  await calm(100);
  await b.watching(false); await phone.watching(false);
  if (closed) { phone.stop(); await calm(60); }
  const rings = async () => { w.hub.rung.clear(); w.pushed.length = 0; await a.send(id, 'x'); await calm(120); return w.pushed.map((p) => p.split('/').pop()).sort(); };
  assert.deepEqual(await rings(), ['computer', 'phone']);
  await b.mute(id, true); await calm(150);
  assert.deepEqual(await rings(), []);
  await b.mute(id, false); await calm(150);
  if (closed) { await phone.start(); await phone.chats(); await phone.groups.idle(); await calm(100); await phone.watching(false); }
  assert.deepEqual(await rings(), ['computer', 'phone']);
  if (closed) { phone.stop(); await calm(60); }
  await b.leaveGroup(id); await calm(200);
  assert.deepEqual(await rings(), []);
});

given('a device that was logged out hears of no group, muted ones included', async (w) => {
  const [a, b, c] = await four(w);
  const id = await group(w, [a, b, c]);
  const phone = await elsewhere(w, b, 'mengana');
  await phone.groups.idle();
  await phone.notify(place('phone')); await phone.watching(false); await calm(100);
  phone.stop(); await calm(60);
  await b.mute(id, true); await calm(100);
  await b.forgetOthers(); await calm(150);
  w.hub.rung.clear(); w.pushed.length = 0;
  await a.send(id, 'x'); await calm(120);
  assert.deepEqual(w.pushed, []);
});

given('an invitation that came to an app from before groups is found, though it was read and answered there', async (w) => {
  const [a, b] = await four(w);
  // An app from before: it knows nothing of groups, and takes the invitation for one more message.
  b.groups.invited = () => {};
  await a.send(b.me.sub, 'hi');
  const id = await a.makeGroup({ name: 'films', subs: [b.me.sub] });
  await quiet(a);
  await calm(100);
  await b.send(a.me.sub, 'it says I have to update');
  await calm(); await b.seen(a.me.sub);
  assert.ok(!(await b.chats()).some((c) => c.with === id));
  b.stop(); await calm();
  delete b.groups.invited;
  await b.store.delete('looked');
  await b.start(); await b.chats(); await b.groups.idle(); await quiet(a, b);
  assert.equal((await b.groupOf(id)).status, 'in');
  assert.deepEqual((await a.groupOf(id)).members.map((m) => m.invited), [false, false]);
});

given('whoever started over once, came back and is taken out, is said to have been taken out', async (w) => {
  const [a, b, c] = await four(w);
  const id = await group(w, [a, b, c]);
  const again = await startOver(w, c, 'zutano');
  await calm(200); await quiet(a, b);
  await a.addToGroup(id, [again.me.sub]); await quiet(a, b, again);
  await a.takeOut(id, again.me.sub); await quiet(a, b, again);
  for (const one of [a, b]) {
    const all = await one.history(id, Infinity);
    assert.deepEqual(words(all).filter((x) => /anew|removed/.test(x)), ['[anew]', '[removed]']);
    assert.equal(all.messages.at(-1).content.by, a.me.sub);
  }
});

given('whoever is blocked is nothing new on the screen of a group, and their invitation is not there', async (w) => {
  const [a, b, c, d] = await four(w);
  const id = await group(w, [a, b, c]);
  await b.block(c.me.sub, true);
  const came = [];
  b.addEventListener('message', ({ detail }) => came.push(detail.message.content.type));
  await c.send(id, 'x'); await a.send(id, 'y'); await calm(100);
  assert.deepEqual(came, ['react', 'text']);
  b.isFriend = () => false;
  const other = await d.makeGroup({ name: 'more', subs: [b.me.sub] }); await quiet(d, b);
  const there = async () => (await b.chats()).some((x) => x.with === other);
  assert.equal(await there(), true);
  await b.block(d.me.sub, true); await quiet(b);
  assert.equal(await there(), false);
  await b.block(d.me.sub, false); await quiet(b);
  assert.equal(await there(), true);
});

given('an invitation passed on by a friend is still from whoever made it', async (w) => {
  const [a, b, , d] = await four(w);
  d.isFriend = (sub) => sub === b.me.sub;
  const id = await a.makeGroup({ name: 'films', subs: [b.me.sub, d.me.sub] }); await quiet(a, b, d);
  const status = async () => (await d.chats()).find((c) => c.with === id)?.group.status;
  assert.equal(await status(), 'invited');
  const { state } = g(a, id);
  await b.queue(d.me.sub, { type: 'invite', room: state.room.secret, seq: state.where, print: state.print, once: toB64(random(16)) }); await quiet(b, d);
  assert.equal(await status(), 'invited');
});

given('without its admin, who deleted the account, a group has none; and one hears of having left it elsewhere', async (w) => {
  const [a, b, c, d] = await four(w);
  const id = await group(w, [b, c, d]);
  const phone = await elsewhere(w, c, 'zutano'); await phone.groups.idle();
  const keys = [];
  phone.addEventListener('key', ({ detail }) => keys.push(detail.with));
  await b.leave(); await calm(200); await quiet(c, d);
  assert.equal((await d.groupOf(id)).admin, null);
  await c.leaveGroup(id); await quiet(c, phone);
  assert.equal((await phone.groupOf(id)).status, 'left');
  assert.ok(keys.includes(id));
  void a;
});

given('its photo is told apart from everything else: a new name does not touch it, and the screen of the group hears of it', async (w) => {
  const [a, b] = await four(w);
  const id = await a.makeGroup({ name: 'films', photo: JPEG, subs: [b.me.sub] }); await quiet(a, b);
  const keys = [];
  b.addEventListener('key', ({ detail }) => keys.push(detail.with));
  await b.groupOf(id); await calm(100);
  assert.ok((await b.groupOf(id)).photo.startsWith('data:image/jpeg'));
  assert.ok(keys.includes(id));
  await a.editGroup(id, { name: 'films 2', bio: '' }); await quiet(a, b);
  assert.ok(g(b, id).state.list.photo);
});

test('the name of a group cannot begin with something that is not seen, nor with what looks like a handle', () => {
  for (const name of ['~mengana', '\u223cmengana', '\u3030mengana', '\u3164\u223cmengana', '\u115f\u02dcmengana', '\uffa0\uff5emengana', '\u3164', 'a\u3164b']) assert.equal(isName(name), false, JSON.stringify(name));
  for (const name of ['~mengana', ' ～mengana', '\u200b\u223cmengana', '\u3164\u3030mengana']) assert.ok(looksSigned(name), JSON.stringify(name));
  for (const name of ['mengana', '夏～', 'a~b', '★ ana']) assert.ok(!looksSigned(name), name);
  for (const name of ['films', 'ñandú', '夏～', '🔥 fire', '❤️ us', '👨‍👩‍👧 home', '¿y?', '3 of us']) assert.equal(isName(name), true, name);
});
