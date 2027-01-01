// Groups, with the real client and the real server. node --test test/groups.test.mjs
import assert from 'node:assert/strict';
import { bellOf } from '../bells.js';
import { random, sha256, toB64 } from '../bytes.js';
import { pack } from '../files.js';
import { change, lockFor, readOn } from '../seats.js';
import { calm, given, words, said, quiet, elsewhere, again, four, group, members, g, startOver } from './crowd.mjs';

given('a group of friends: everyone is in, and reads what is said', async (w) => {
  const [a, b, c] = await four(w);
  const id = await group(w, [a, b, c]);
  for (const one of [a, b, c]) {
    const now = await one.groupOf(id);
    assert.deepEqual([now.name, now.status, now.admin, now.members.length, now.members.filter((m) => m.invited).length], ['thursday films', 'in', a.me.sub, 3, 0]);
  }
  await a.send(id, 'hello');
  await b.send(id, 'hi there');
  const { id: first } = (await c.history(id)).messages.find((m) => m.content?.text === 'hello');
  await c.send(id, 'an answer', undefined, first);
  await c.react(id, first, '🔥');
  await a.react(id, first, '🔥');
  await calm();
  for (const one of [a, b, c]) {
    const { messages } = await one.history(id);
    assert.deepEqual(words({ messages }), ['[created]', '[added]', 'hello', 'hi there', 'an answer']);
    assert.deepEqual(messages.map((m) => m.from), [a.me.sub, a.me.sub, a.me.sub, b.me.sub, c.me.sub]);
    assert.equal(messages[4].content.to, first);
    assert.deepEqual(messages[2].reactions.map((r) => r.from).sort(), [a.me.sub, c.me.sub].sort());
    assert.ok(!messages.some((m) => m.missing));
  }
  const [chat] = await b.chats();      // and no chat of two came out of the invitation
  assert.deepEqual([(await b.chats()).length, chat.with, chat.unread, chat.asks], [1, id, 2, false]);
  await b.seen(id);
  assert.equal((await b.chats())[0].unread, 0);
});

given('all of it is there after closing the app, and on another device', async (w) => {
  const [a, b, c] = await four(w);
  const id = await group(w, [a, b, c]);
  for (const text of ['one', 'two', 'three']) await a.send(id, text);
  await b.send(id, 'four');
  await calm();
  const before = words(await b.history(id));
  await again(b);
  assert.deepEqual(words(await b.history(id)), before);
  const phone = await elsewhere(w, b, 'mengana');
  assert.equal(phone.groups.wrong, null);
  assert.deepEqual(words(await phone.history(id)), before);
  await phone.send(id, 'from the phone');
  await calm();
  for (const one of [a, b, c]) assert.equal(words(await one.history(id)).at(-1), 'from the phone');
  assert.ok(!(await a.history(id)).messages.some((m) => m.missing));
});

given('if someone who is not a friend adds them, they have to say yes', async (w) => {
  const [a, b, c] = await four(w, false);
  const id = await group(w, [a, b, c]);
  const [chat] = await b.chats();
  assert.deepEqual([chat.with, chat.asks, chat.stranger, chat.group.status, chat.group.by, chat.group.members.length], [id, true, true, 'invited', a.me.sub, 3]);
  assert.ok(!w.hub.sockets.values().some((s) => s.permit && s.hears?.includes(g(a, id).room.box) && s.ear !== a.ear), 'nobody listens to it before saying yes');
  await assert.rejects(b.send(id, 'x'), /not here/);
  assert.deepEqual((await a.groupOf(id)).members.map((m) => m.invited).sort(), [false, true, true]);
  await b.joinGroup(id);
  await quiet(a, b);
  assert.deepEqual((await a.groupOf(id)).members.find((m) => m.sub === b.me.sub).invited, false);
  assert.deepEqual(words(await a.history(id)), ['[created]', '[added]', '[joined]']);
  await a.handOver(id, b.me.sub);      // everyone’s app says again what they sign with, and nobody sees it
  await quiet(a, b);
  await b.handOver(id, a.me.sub);
  await quiet(a, b);
  assert.deepEqual(words(await a.history(id)), ['[created]', '[added]', '[joined]', '[admin]', '[admin]']);
  await c.declineGroup(id);
  assert.deepEqual(await c.chats(), []);
  await again(c);
  assert.deepEqual(await c.chats(), [], 'it does not come back');
  assert.deepEqual(await (await elsewhere(w, c, 'zutano')).chats(), []);
  await a.send(id, 'hello');
  assert.deepEqual(await said(b, id), ['hello']);
});

// Who is a friend comes here from RemiliaNET, as in the app: in the other tests it is just said.
const friendsAre = (w, one, other) => w.remilia.friends.add([one, other].sort().join(' '));
const waits = async (one, id) => (await one.chats()).find((c) => c.with === id).asks;

given('an invitation read before knowing that it is from a friend lets them in as soon as it is known', async (w) => {
  const a = await w.join('fulano');
  friendsAre(w, 'fulano', 'mengana');
  const b = await w.join('mengana', a);      // an account just made: nobody has asked RemiliaNET yet
  const c = await w.join('zutano', a);
  for (const one of [a, b, c]) await one.update();
  const refresh = b.friends.refresh;
  b.friends.refresh = async () => false;      // RemiliaNET takes long
  const id = await group(w, [a, b, c]);
  assert.deepEqual([await waits(b, id), await waits(c, id)], [true, true]);
  b.friends.refresh = refresh;
  let told = 0;
  b.addEventListener('key', ({ detail }) => { if (detail.with === id) told++; });
  await b.refreshFriends();
  await quiet(a, b, c);
  assert.deepEqual([await waits(b, id), await waits(c, id)], [false, true], 'whoever is not a friend still has to say yes');
  assert.ok(told, 'and a screen with the invitation finds out');
  assert.deepEqual((await a.groupOf(id)).members.filter((m) => m.invited).map((m) => m.sub), [c.me.sub]);
  await a.send(id, 'hello');
  assert.deepEqual(await said(b, id), ['hello']);
});

given('a screen with the group finds out when someone comes in, leaves or starts over, with the admin there or not', async (w) => {
  const [a, b, c, d] = await four(w, false);
  const id = await group(w, [a, b, c, d]);
  await b.joinGroup(id);
  await quiet(a, b);
  const told = [];
  const inside = async (one) => (await one.groupOf(id)).members.filter((m) => !m.invited).length;
  for (const one of [a, b]) one.addEventListener('key', async ({ detail }) => { if (detail.with === id) told.push([one.me.handle, await inside(one)]); });
  const heard = async () => { await quiet(b); return told.splice(0).sort(); };
  await c.joinGroup(id);
  assert.deepEqual(await heard(), [['fulano', 3], ['mengana', 3]]);
  await d.joinGroup(id);
  assert.deepEqual(await heard(), [['fulano', 4], ['mengana', 4]]);
  await c.send(id, 'hello');
  assert.deepEqual(await heard(), [], 'what is only said changes nobody');
  // Without the admin, whose app is the one that takes them out of the list.
  a.stop();
  await calm();
  await c.leaveGroup(id);
  assert.deepEqual(await heard(), [['mengana', 3]]);
  await startOver(w, d, 'perengano');
  assert.deepEqual(await heard(), [['mengana', 2]]);
});

given('someone who became a friend after the last look: it is asked again when they add this person, about everyone', async (w) => {
  const a = await w.join('fulano');
  const b = await w.join('mengana', a);
  const c = await w.join('zutano', a);
  for (const one of [a, b, c]) await one.update();
  await b.refreshFriends();
  friendsAre(w, 'fulano', 'mengana');
  b.friends.kept.at -= 60_000;
  assert.equal(await b.refreshFriends(), false, 'by itself it would take hours');
  w.remilia.asked.length = 0;
  const id = await group(w, [a, b]);
  assert.equal(await waits(b, id), false);
  assert.deepEqual(w.remilia.asked.filter((x) => x.startsWith('mengana ')).sort(), ['mengana fulano', 'mengana zutano']);
});

given('saying yes by hand at the same time as it is known, or having said no', async (w) => {
  const a = await w.join('fulano');
  const b = await w.join('mengana', a);
  for (const one of [a, b]) await one.update();
  b.friends.refresh = async () => false;
  const [one, other] = [await group(w, [a, b]), await group(w, [a, b], 'another')];
  await b.declineGroup(other);
  b.friends.refresh = async () => true;
  b.isFriend = () => true;
  await Promise.all([b.joinGroup(one), b.refreshFriends()]);
  await quiet(a, b);
  assert.deepEqual((await b.chats()).map((c) => [c.with, c.asks]), [[one, false]]);
  assert.deepEqual(words(await a.history(one)).filter((x) => x === '[joined]').length <= 1, true);
  await b.send(one, 'here');
  assert.deepEqual(await said(a, one), ['here']);
});

given('someone who comes in later reads from there on, and nothing seems to be missing', async (w) => {
  const [a, b, c] = await four(w);
  const id = await group(w, [a, b]);
  for (let i = 0; i < 5; i++) { await a.send(id, `before ${i}`); await b.send(id, `also ${i}`); }
  await a.addToGroup(id, [c.me.sub]);
  await quiet(a, b, c);
  await a.send(id, 'welcome');
  await b.send(id, 'hello');
  await c.send(id, 'thanks');
  await calm();
  const { messages } = await c.history(id, Infinity);
  assert.deepEqual(words({ messages }), ['[added]', 'welcome', 'hello', 'thanks']);
  assert.ok(!messages.some((m) => m.missing));
  assert.deepEqual((await said(b, id)).slice(-3), ['welcome', 'hello', 'thanks']);
});

given('whoever is taken out reads nothing else, and what they said before stays', async (w) => {
  const [a, b, c] = await four(w);
  const id = await group(w, [a, b, c]);
  await c.send(id, 'from c');
  await a.takeOut(id, c.me.sub);
  await quiet(a, b, c);
  await a.send(id, 'without c');
  await calm();
  assert.equal((await c.groupOf(id)).status, 'removed');
  assert.deepEqual(await said(c, id), ['from c']);
  assert.equal(words(await c.history(id)).at(-1), '[removed]');
  await assert.rejects(c.send(id, 'x'), /not in this group/);
  for (const one of [a, b]) assert.deepEqual([await said(one, id), await members(one, id)], [['from c', 'without c'], [a.me.sub, b.me.sub].sort()]);
  // Not even with an app that goes on listening.
  const rows = (await c.quiet('read', { box: g(a, id).room.box, before: 1000, limit: 100 })).messages;
  const state = structuredClone({ ...g(c, id).state, room: null, out: null });
  state.room = g(a, id).room;
  assert.deepEqual((await readOn(c.groups.ctx(), state, rows)).filter((m) => m.content?.text), []);
  // Nor does what they write count.
  const locked = await lockFor(c.groups.ctx(), { ...state, cuts: {}, list: { ...state.list, members: [...state.list.members, [c.me.sub, c.me.keyId, 2]] } }, { type: 'text', text: 'still here', once: 'x', at: Date.now(), n: 99, k: 9 });
  await c.quiet('post', { box: state.room.box, message: { ...locked, eraser: await sha256('x') }, turn: c.turn });
  await calm();
  for (const one of [a, b]) assert.deepEqual(await said(one, id), ['from c', 'without c']);
  // And back in the same group.
  await a.addToGroup(id, [c.me.sub]);
  await quiet(a, b, c);
  await c.send(id, 'back');
  await calm();
  for (const one of [a, b]) assert.deepEqual(await said(one, id), ['from c', 'without c', 'back']);
  assert.deepEqual(await said(c, id), ['from c', 'back']);
  await again(c);
  assert.deepEqual(await said(c, id), ['from c', 'back']);
});

given('leaving counts at once, though the admin is not there', async (w) => {
  const [a, b, c] = await four(w);
  const id = await group(w, [a, b, c]);
  a.stop();
  await calm();
  await b.leaveGroup(id);
  await c.send(id, 'bye b');
  await calm();
  assert.deepEqual([(await b.groupOf(id)).status, await said(b, id)], ['left', []]);
  assert.deepEqual(await members(c, id), [a.me.sub, c.me.sub].sort());
  await a.start();
  await a.chats();
  await quiet(a, c);
  for (const one of [a, c]) { assert.deepEqual(await members(one, id), [a.me.sub, c.me.sub].sort()); assert.equal(g(one, id).state.list.members.length, 2); }
  // It says that they left, and not that the admin removed them; also after opening the app again.
  for (const one of [a, c]) { await again(one); assert.deepEqual(words(await one.history(id, Infinity)).filter((x) => ['[left]', '[removed]'].includes(x)), ['[left]']); }
  await b.hide(id);
  assert.deepEqual(await b.chats(), []);
  await again(b);
  assert.deepEqual(await b.chats(), []);
});

given('the admin gives the place to someone, and leaves', async (w) => {
  const [a, b, c, d] = await four(w);
  const id = await group(w, [a, b, c]);
  await assert.rejects(b.takeOut(id, c.me.sub), /Only the admin/);
  await a.handOver(id, b.me.sub);
  await quiet(a, b, c);
  for (const one of [a, b, c]) assert.equal((await one.groupOf(id)).admin, b.me.sub);
  await assert.rejects(a.editGroup(id, { name: 'mine' }), /Only the admin/);
  await a.leaveGroup(id);
  await quiet(b, c);
  await b.addToGroup(id, [d.me.sub]);
  await quiet(b, c, d);
  assert.deepEqual(await members(d, id), [b, c, d].map((p) => p.me.sub).sort());
  await b.handOver(id, c.me.sub);      // whoever got the place knows what the others sign with
  await quiet(b, c, d);
  await c.editGroup(id, { name: 'c’s', bio: 'now' });
  await calm();
  assert.deepEqual([(await d.groupOf(id)).name, (await d.groupOf(id)).bio], ['c’s', 'now']);
});

given('without an admin it goes on, and nobody comes in or is taken out', async (w) => {
  const [a, b, c] = await four(w);
  const id = await group(w, [a, b, c]);
  await a.leaveGroup(id);
  await quiet(b, c);
  await b.send(id, 'alone');
  await calm();
  assert.deepEqual([(await c.groupOf(id)).admin, await members(c, id), await said(c, id)], [null, [b.me.sub, c.me.sub].sort(), ['alone']]);
  await assert.rejects(b.takeOut(id, c.me.sub), /Only the admin/);
});

given('two of the admin’s devices at once: the first one counts for all, and the other is done on top', async (w) => {
  const [a, b, c, d] = await four(w);
  const id = await group(w, [a, b, c]);
  const phone = await elsewhere(w, a, 'fulano');
  await Promise.all([a.editGroup(id, { name: 'one' }), phone.takeOut(id, c.me.sub), a.addToGroup(id, [d.me.sub])]);
  await quiet(a, phone, b, d);
  const prints = await Promise.all([a, phone, b, d].map((one) => g(one, id).state.print));
  assert.equal(new Set(prints).size, 1);
  assert.deepEqual([(await b.groupOf(id)).name, await members(b, id)], ['one', [a, b, d].map((p) => p.me.sub).sort()]);
});

given('whoever is added is invited, though the app does something else between writing it down and doing it', async (w) => {
  const [a, b, c] = await four(w);
  const id = await group(w, [a, b]);
  const send = a.quiet.bind(a);
  a.quiet = async (what, data) => {
    if (what === 'post' && data.message.kept) { a.quiet = send; await a.groups.invite(g(a, id)); }      // they are to be invited, and not in the list yet
    return send(what, data);
  };
  await a.addToGroup(id, [c.me.sub]);
  await quiet(a, b, c);
  assert.equal((await c.groupOf(id)).status, 'in');
  assert.deepEqual(g(a, id).slip.data.inviting, []);
  // Whoever was taken out before that is not invited.
  c.stop();
  await a.takeOut(id, c.me.sub);
  await a.groups.save(g(a, id), (note) => { note.inviting = [c.me.keyId]; });
  await a.groups.invite(g(a, id));
  assert.deepEqual(g(a, id).slip.data.inviting, []);
});

given('a change that was cut half way goes again, the same one', async (w) => {
  const [a, b, c] = await four(w);
  const id = await group(w, [a, b, c]);
  const send = a.quiet.bind(a);
  a.quiet = async (what, data) => { if (what === 'post' && data.message.kept) { a.quiet = send; throw new Error('No connection.'); } return send(what, data); };
  await assert.rejects(a.takeOut(id, c.me.sub), /No connection/);
  assert.equal((await b.groupOf(id)).members.length, 3);
  await again(a);
  await quiet(a, b);
  assert.deepEqual([(await b.groupOf(id)).members.length, (await a.groupOf(id)).members.length, g(a, id).slip.data.pending], [2, 2, undefined]);
});

given('whoever starts over is out until the admin adds them, and their old key does not count', async (w) => {
  const [a, b, c] = await four(w);
  const id = await group(w, [a, b, c]);
  await b.send(id, 'before');
  const [old, state] = [b.groups.ctx(), { ...g(b, id).state }];
  const fresh = w.device(b.keys);
  await fresh.start();
  await w.login(fresh, 'mengana');
  await fresh.startOver();
  await fresh.lock('passkey');
  await fresh.chats();
  fresh.isFriend = () => true;
  await quiet(a, c);
  for (const one of [a, c]) assert.deepEqual(await members(one, id), [a.me.sub, c.me.sub].sort());
  assert.deepEqual(await fresh.chats(), []);
  await a.send(id, 'after');
  const locked = await lockFor(old, state, { type: 'text', text: 'i am b', once: 'x', at: Date.now(), n: 50, k: 2 });
  await c.quiet('post', { box: state.room.box, message: { ...locked, eraser: await sha256('x') }, turn: c.turn });
  await calm();
  for (const one of [a, c]) assert.deepEqual(await said(one, id), ['before', 'after']);
  for (const one of [a, c]) assert.deepEqual(words(await one.history(id, Infinity)).filter((x) => ['[anew]', '[removed]'].includes(x)), ['[anew]']);
  await a.addToGroup(id, [fresh.me.sub]);
  await quiet(a, fresh, c);
  await fresh.send(id, 'me again');
  await calm();
  for (const one of [a, c]) assert.deepEqual(await said(one, id), ['before', 'after', 'me again']);
  assert.deepEqual(await said(fresh, id), ['me again']);
});

given('erasing is for all, and only of one’s own', async (w) => {
  const [a, b, c] = await four(w);
  const id = await group(w, [a, b, c]);
  const { id: mine } = await a.send(id, 'oops');
  await a.send(id, 'better');
  await calm();
  await assert.rejects(b.erase(id, mine), /Only whoever wrote/);
  await a.erase(id, mine);
  await calm();
  for (const one of [a, b, c]) { const { messages } = await one.history(id); assert.deepEqual(words({ messages }).slice(-2), ['(deleted)', 'better']); assert.ok(!messages.some((m) => m.missing)); }
  await again(c);
  assert.deepEqual(await said(c, id), ['(deleted)', 'better']);
});

given('whoever is blocked is not seen in a group, and nothing seems to be missing', async (w) => {
  const [a, b, c] = await four(w);
  const id = await group(w, [a, b, c]);
  await a.send(id, 'one');
  await b.send(id, 'two');
  await calm();
  await c.block(b.me.sub, true);
  await b.send(id, 'three');
  await a.send(id, 'four');
  await calm();
  assert.deepEqual(await said(c, id), ['one', 'four']);
  assert.ok(!(await c.history(id)).messages.some((m) => m.missing));
  await c.block(b.me.sub, false);
  assert.deepEqual(await said(c, id), ['one', 'two', 'three', 'four']);
  // Someone blocked does not put anyone in a group.
  await c.block(b.me.sub, true);
  const other = await b.makeGroup({ name: 'another', subs: [c.me.sub] });
  await quiet(b, c);
  assert.ok(!(await c.chats()).some((x) => x.with === other));
});

given('many messages, with changes in the middle: nothing is skipped', async (w) => {
  const [a, b, c, d] = await four(w);
  const id = await group(w, [a, b, c]);
  await b.seen(id);
  b.stop();
  await calm();
  for (let i = 0; i < 60; i++) await a.send(id, `m${i}`);
  await a.addToGroup(id, [d.me.sub]);
  await a.takeOut(id, c.me.sub);
  for (let i = 60; i < 110; i++) await a.send(id, `m${i}`);
  await b.start();
  await b.chats();
  await quiet(a, b, d);
  assert.deepEqual(await members(b, id), [a, b, d].map((p) => p.me.sub).sort());
  const all = Array.from({ length: 110 }, (_, i) => `m${i}`);
  assert.deepEqual(await said(b, id), all);
  const phone = await elsewhere(w, b, 'mengana');
  assert.deepEqual(await said(phone, id), all);
  assert.deepEqual(words(await phone.history(id, Infinity)).filter((x) => x.startsWith('[')), ['[created]', '[added]', '[added]', '[removed]']);
  assert.ok(!(await phone.history(id, Infinity)).messages.some((m) => m.missing));
});

given('its photo is seen by all, and goes when there is another', async (w) => {
  const [a, b] = await four(w);
  const jpeg = Buffer.from('ffd8ffc0000b080010001001011100ffda0008010100003f00d2ffd9', 'hex');
  const photo = `data:image/jpeg;base64,${jpeg.toString('base64').replace(/=+$/, '')}`;
  const id = await a.makeGroup({ name: 'x', photo, subs: [b.me.sub] });
  await quiet(a, b);
  const shown = async (one) => { await one.groupOf(id); await calm(); return (await one.groupOf(id)).photo; };
  for (const one of [a, b]) assert.equal(await shown(one), photo);
  const files = () => w.hub.rows('SELECT file FROM files').length;
  assert.equal(files(), 1);
  await a.editGroup(id, { photo: null });
  await quiet(a, b);
  assert.deepEqual([files(), await shown(b)], [0, null]);
});

given('photos and files go once for all', async (w) => {
  const [a, b, c] = await four(w);
  const id = await group(w, [a, b, c]);
  const bytes = new Uint8Array(150_000).map((_, i) => i * 7);
  const packed = await pack(bytes, { type: 'file', name: 'a.bin', size: bytes.length });
  const { id: sent } = await a.sendFile(id, packed, 'look');
  await calm();
  assert.equal(w.hub.rows('SELECT DISTINCT file FROM files').length, 1);
  for (const one of [b, c]) { const m = (await one.history(id)).messages.at(-1); assert.deepEqual(await one.file(m.content), bytes); }
  await a.erase(id, sent);
  assert.equal(w.hub.rows('SELECT file FROM files').length, 0);
});

given('a bell for all: not for whoever writes, nor who has it muted, nor who left', async (w) => {
  let now = Date.now();
  const ring = w.hub.ring.bind(w.hub);
  w.hub.now = () => now;
  w.hub.ring = (...all) => { now += 60_000; return ring(...all); };
  const [a, b, c] = await four(w);
  const phone = await elsewhere(w, a, 'fulano');
  const id = await group(w, [a, b, c]);
  await quiet(a, phone, b, c);
  const at = (name) => JSON.stringify({ endpoint: `https://web.push.apple.com/${name}`, p256dh: 'B'.repeat(87), auth: 'a'.repeat(22) });
  for (const [one, name] of [[a, 'a'], [phone, 'a-phone'], [b, 'b'], [c, 'c']]) { await one.notify(at(name)); await one.watching(false); }
  await calm();
  const rings = async (from, text = 'x') => { w.pushed.length = 0; await from.send(id, text); await calm(60); return w.pushed.map((x) => x.split('/').at(-1)).sort(); };
  assert.deepEqual(await rings(a), ['b', 'c']);      // and not on the writer's own phone
  assert.deepEqual(await rings(b), ['a', 'a-phone', 'c']);
  const callers = await b.store.get('callers');
  const { bell } = w.said.at(-1);
  assert.deepEqual(callers.get(bell), { sub: id, name: 'thursday films' });
  await c.mute(id, true);
  await calm();
  assert.deepEqual(await rings(a), ['b']);
  await c.mute(id, false);
  await calm();
  assert.deepEqual(await rings(a), ['b', 'c']);
  w.pushed.length = 0;
  await a.react(id, (await a.history(id)).messages.at(-1).id, '🔥');
  await calm(60);
  assert.deepEqual(w.pushed, []);
  await a.takeOut(id, c.me.sub);
  await quiet(a, b, c);
  assert.deepEqual(await rings(a), ['b']);
});

given('whoever is named hears it once, on a bell of their own, also with the group muted; and how many were named does not show', async (w) => {
  const [a, b, c, d] = await four(w);
  const id = await group(w, [a, b, c]);
  const phone = await elsewhere(w, b, 'mengana');
  await quiet(a, b, phone, c);
  let now = Date.now();
  const ring = w.hub.ringAll.bind(w.hub);
  w.hub.now = () => now;
  w.hub.ringAll = (...all) => { now += 60_000; return ring(...all); };
  for (const [one, name] of [[a, 'a'], [b, 'b'], [phone, 'b-phone'], [c, 'c'], [d, 'd']]) { await one.notify(JSON.stringify({ endpoint: `https://web.push.apple.com/${name}`, p256dh: 'B'.repeat(87), auth: 'a'.repeat(22) })); await one.watching(false); }
  await calm(80);
  const names = (one) => one.me.handle;
  const lines = [];
  const receive = w.hub.receive.bind(w.hub);
  w.hub.receive = (socket, text) => { lines.push(String(text)); return receive(socket, text); };
  const send = async (from, text) => { w.pushed.length = w.said.length = 0; await from.send(id, text); await calm(80); return w.pushed.map((x, i) => `${x.split('/').at(-1)}${w.said[i].by ? ' named' : ''}`).sort(); };
  assert.deepEqual(await send(a, `hey ~${names(b)}`), ['b named', 'b-phone named', 'c']);
  const { bell, by } = w.said.find((s) => s.by);
  const caller = (await b.store.get('callers')).get(bell);
  assert.deepEqual([caller.sub, caller.name, caller.call.who.some(([sub, handle]) => sub === a.me.sub && handle === names(a))], [id, 'thursday films', true]);
  const { markOf } = await import('../bells.js');
  assert.equal(await markOf(caller.call.calls, a.me.sub, by.slice(0, 8)), by);
  assert.deepEqual((await b.history(id)).messages.at(-1).content.calls, [[names(b).toLowerCase(), b.me.sub]]);
  await c.mute(id, true);
  await calm(80);
  assert.deepEqual(await send(a, 'nobody'), ['b', 'b-phone']);
  assert.deepEqual(await send(a, `~${names(c)} ~${names(b)}`), ['b named', 'b-phone named', 'c named']);
  assert.deepEqual(await send(a, `~${names(a)} and ~${names(d)}, who is not here`), ['b', 'b-phone']);
  // Always five on the line, and the secret they come from never is.
  const posts = lines.map((t) => t.match(/"also":(\[.*?\])/)?.[1]).filter(Boolean).map((t) => JSON.parse(t));
  assert.ok(posts.length >= 4 && posts.every((p) => p.length === 5));
  assert.ok(!lines.some((t) => t.includes(a.groups.all.get(id).room.calls)));
  await a.takeOut(id, c.me.sub);
  await quiet(a, b, c);
  assert.deepEqual(await send(a, `~${names(c)}`), ['b', 'b-phone']);
});

given('whoever is added hears of it, closed or not a friend; not from someone muted or blocked', async (w) => {
  const [a, b, c, d] = await four(w);
  c.isFriend = () => false;
  for (const [one, name] of [[b, 'b'], [c, 'c'], [d, 'd']]) await one.notify(JSON.stringify({ endpoint: `https://web.push.apple.com/${name}`, p256dh: 'B'.repeat(87), auth: 'a'.repeat(22) }));
  await d.mute(a.me.sub, true);
  await calm(80);
  for (const one of [b, c, d]) one.stop();
  await calm(60);
  const added = async (subs) => { w.pushed.length = w.said.length = 0; w.hub.rung.clear(); const id = await a.makeGroup({ name: 'films', subs }); await quiet(a); await calm(60); return [id, w.pushed.map((p) => p.split('/').pop()).sort()]; };
  const [id, rang] = await added([b.me.sub, c.me.sub, d.me.sub]);
  assert.deepEqual(rang, ['b', 'c']);
  for (const said of w.said) assert.deepEqual(Object.keys(said), ['bell', 'n']);
  assert.equal((await b.store.get('callers')).get(w.said[w.pushed.findIndex((p) => p.endsWith('/b'))].bell).door, true);
  await again(b); await again(c);
  // Who added them, until they look at it.
  const [inB, inC] = [(await b.chats()).find((x) => x.with === id), (await c.chats()).find((x) => x.with === id)];
  assert.deepEqual([inB.fresh, inB.asks, inC.asks, inC.group.by], [a.me.sub, false, true, a.me.sub]);
  await b.seen(id);
  assert.equal((await b.chats()).find((x) => x.with === id).fresh, null);
  await b.block(a.me.sub, true); await b.watching(false); await c.watching(false); await calm(60);
  assert.deepEqual((await added([b.me.sub, c.me.sub]))[1], ['c']);
});

given('many pushes go in turns, and none is lost', async (w) => {
  const a = await w.join('fulano');
  await a.chats();
  const code = toB64(random(16));
  const { lockAddress } = await import('../bells.js');
  const bell = await bellOf(code);
  for (let i = 0; i < 58; i++) w.sql.exec('INSERT INTO bells VALUES (?, ?, ?)', bell, toB64(random(16)), await lockAddress(code, `https://web.push.apple.com/${i}`));
  const turns = [];
  w.hub.env.nextTurn = () => { turns.push(w.pushed.length); setTimeout(() => w.hub.send(), 5); };
  await w.hub.ring(code);
  assert.deepEqual([turns, new Set(w.pushed).size], [[40], 58]);
});

given('a push that waited its minute goes in a turn of its own, not in that of the message that made it wait', async (w) => {
  const a = await w.join('fulano');
  await a.chats();
  const code = toB64(random(16));
  const { lockAddress } = await import('../bells.js');
  const bell = await bellOf(code);
  for (let i = 0; i < 3; i++) w.sql.exec('INSERT INTO bells VALUES (?, ?, ?)', bell, toB64(random(16)), await lockAddress(code, `https://web.push.apple.com/${i}`));
  const [clocks, turns] = [[], []];
  w.hub.after = (ms, run) => { clocks.push(run); return {}; };
  w.hub.stop = () => {};
  w.hub.env.nextTurn = async () => { turns.push(w.pushed.length); };
  await w.hub.ring(code);
  await w.hub.ring(code);
  assert.deepEqual([w.pushed.length, clocks.length, turns], [3, 3, []]);
  for (const run of clocks) run();
  await calm();
  assert.deepEqual([w.pushed.length, new Set(turns)], [3, new Set([3])]);      // the clock asks for a turn, and sends nothing itself
  await w.hub.send();
  assert.equal(w.pushed.length, 6);
});

given('with no room for more addresses, one’s chats go on as they are', async (w) => {
  const [a, b, c] = await four(w);
  const id = await group(w, [a, b, c]);
  await a.send(b.me.sub, 'just us');
  const listen = w.hub.receive.bind(w.hub);
  w.hub.receive = async (socket, text) => { const q = JSON.parse(text); if (q.ask === 'listen' && q.to.includes(g(a, id).room.box)) return socket.send(JSON.stringify({ n: q.n, error: 'That does not fit.' })); return listen(socket, text); };
  await calm();
  b.stop(); await calm(); await b.start();
  assert.ok((await b.chats()).some((x) => x.with === a.me.sub && x.last.content.text === 'just us'));
  await b.send(a.me.sub, 'still here');
  assert.equal(words(await a.history(b.me.sub)).at(-1), 'still here');
});

