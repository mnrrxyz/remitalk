// Groups, with the real client and the real server. node --test test/groups.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { world } from './helpers.mjs';
import { bellOf } from '../bells.js';
import { fromB64, random, sha256, toB64 } from '../bytes.js';
import { pack } from '../files.js';
import { change, follow, isBio, isList, isName, lockChange, lockErased, lockFor, makeSigner, printOf, readBack, readOn, signOf } from '../seats.js';

const calm = (ms = 30) => new Promise((ok) => setTimeout(ok, ms));
const given = (name, run) => test(name, async () => { const w = await world(); try { await run(w); assert.deepEqual(w.errors, []); } finally { w.end(); } });
const words = (list) => list.messages.map((m) => (m.deleted ? '(deleted)' : m.content.type === 'note' ? `[${m.content.what}]` : m.content.text ?? m.content.type));
const said = async (one, id) => words(await one.history(id, Infinity)).filter((x) => !x.startsWith('['));
// Until everyone's app has done what it does by itself.
async function quiet(...all) { for (let i = 0; i < 6; i++) { await calm(25); for (const one of all) await one.groups.idle(); } }
async function elsewhere(w, one, handle) { const phone = w.device(one.keys); await phone.start(); await w.login(phone, handle); await phone.open(); await phone.chats(); return phone; }
async function again(one) { one.stop(); await calm(); await one.start(); await one.chats(); await one.groups.idle(); assert.equal(one.groups.wrong, null); }
// Four people. `friends`: whether they are, on RemiliaNET.
async function four(w, friends = true) {
  const a = await w.join('fulano');
  const all = [a];
  for (const handle of ['mengana', 'zutano', 'perengano']) all.push(await w.join(handle, a));
  for (const one of all) { await one.update(); one.isFriend = () => friends; }
  return all;
}
async function group(w, people, name = 'thursday films') {
  const id = await people[0].makeGroup({ name, subs: people.slice(1).map((p) => p.me.sub) });
  await quiet(...people);
  return id;
}
const members = async (one, id) => (await one.groupOf(id)).members.map((m) => m.sub).sort();
const g = (one, id) => one.groups.all.get(id);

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
  await c.declineGroup(id);
  assert.deepEqual(await c.chats(), []);
  await again(c);
  assert.deepEqual(await c.chats(), [], 'it does not come back');
  assert.deepEqual(await (await elsewhere(w, c, 'zutano')).chats(), []);
  await a.send(id, 'hello');
  assert.deepEqual(await said(b, id), ['hello']);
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
  const prints = await Promise.all([a, phone, b, d].map((one) => printOf(g(one, id).state.list)));
  assert.equal(new Set(prints).size, 1);
  assert.deepEqual([(await b.groupOf(id)).name, await members(b, id)], ['one', [a, b, d].map((p) => p.me.sub).sort()]);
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

// --- people who do not play by the rules
const forge = async (one, id, content, more = {}) => {      // a row made by hand, with an app of one's own
  const { state } = g(one, id);
  const locked = await lockFor({ ...one.groups.ctx(), ...more.ctx }, { ...state, ...more.state }, { once: toB64(random(16)), at: Date.now(), n: state.n + 1, k: state.k + 1, ...content });
  await one.quiet('post', { box: state.room.box, message: { ...locked, eraser: await sha256(toB64(random())) }, turn: one.turn });
  await calm();
  return locked;
};
given('nobody writes as someone else, nor changes what someone said', async (w) => {
  const [a, b, c] = await four(w);
  const id = await group(w, [a, b, c]);
  await forge(b, id, { type: 'text', text: 'i am a' }, { ctx: { me: a.me.keyId } });
  const { id: real } = await a.send(id, 'i said this');
  await calm();
  const row = (await b.quiet('read', { box: g(b, id).room.box, before: 1000, limit: 1 })).messages[0];
  assert.equal(row.id, real);
  // b puts something of theirs in its place, as whoever runs the server could let them.
  for (const make of [lockErased(b.groups.ctx(), g(b, id).state, real, { at: 1, n: 1, k: 1, once: 'x' }), lockErased({ ...b.groups.ctx(), me: a.me.keyId }, g(b, id).state, real, { at: 1, n: 1, k: 1, once: 'x' })]) {
    w.hub.sql.exec('UPDATE boxes SET data = ? WHERE id = ?', (await make).data, real);
    await again(c);
    const { messages } = await c.history(id);
    assert.ok(!messages.some((m) => m.from === a.me.sub && m.deleted), 'it does not say that a deleted it');
    assert.ok(!words({ messages }).includes('i am a'));
  }
  w.hub.sql.exec('UPDATE boxes SET data = ? WHERE id = ?', row.data, real);
  await again(c);
  assert.deepEqual(await said(c, id), ['i said this']);
});

given('a member cannot change the list, nor leave the group in pieces', async (w) => {
  const [a, b, c] = await four(w);
  const id = await group(w, [a, b, c]);
  const { state, room } = g(b, id);
  const signer = await makeSigner();
  const out = (l) => { l.members = l.members.filter((m) => m[0] !== c.me.sub); };
  const bad = await change(state.list, signer, { at: Date.now(), n: 9 }, out);
  const post = async (said, kept = true) => { await b.quiet('post', { box: room.box, message: { ...await lockChange(room, said), kept, eraser: await sha256('x') }, turn: b.turn }); await calm(); };
  await post(bad);
  for (const junk of [undefined, null, 3, {}, { next: null }, { next: { members: 3 } }, { next: state.list }, { ...bad, signature: '!' }, { ...bad, told: null }]) await post(junk);
  await b.quiet('post', { box: room.box, message: { id: await sha256('junk'), data: 'AAAA', eraser: await sha256('y') }, turn: b.turn });
  await forge(b, id, { type: 'leave' }, { state: { list: { ...state.list, members: state.list.members.filter((m) => m[0] !== c.me.sub) } } });      // only for a
  await quiet(a, c);
  assert.equal(await printOf(g(a, id).state.list), await printOf(g(c, id).state.list));
  await a.send(id, 'on we go');
  await calm();
  assert.deepEqual([await said(c, id), await members(c, id)], [['on we go'], [a.me.sub, c.me.sub].sort()]);
});

given('whoever was the admin gets nobody back, not even who was away', async (w) => {
  const [a, b, c] = await four(w);
  const id = await group(w, [a, b, c]);
  await c.seen(id);
  c.stop();
  await calm();
  const [list, signer, room] = [structuredClone(g(a, id).state.list), g(a, id).slip.data.sign, g(a, id).room];
  await a.handOver(id, b.me.sub);
  await quiet(a, b);
  await b.takeOut(id, a.me.sub);
  await quiet(a, b);
  const rival = await change(list, signer, { at: Date.now(), n: 5 }, (l) => { l.name = 'a’s'; });
  await a.quiet('post', { box: room.box, message: await lockChange(room, rival), turn: a.turn });
  await a.queue(c.me.sub, { type: 'invite', room: room.secret, seq: 1, print: await printOf(rival.next), once: 'x' });
  await c.start();
  await c.chats();
  await quiet(b, c);
  assert.deepEqual([(await c.groupOf(id)).admin, (await c.groupOf(id)).name, await members(c, id)], [b.me.sub, 'thursday films', [b.me.sub, c.me.sub].sort()]);
  // A change cannot be erased, and one that is not marked by the server is not believed.
  const [first] = (await a.quiet('read', { box: room.box, before: 2, limit: 1 })).messages;
  assert.equal(first.kept, true);
  for (const code of ['kept', '', 'x']) await assert.rejects(a.quiet('erase', { box: room.box, id: first.id, code, data: 'AAAA' }), /Only whoever wrote/);
});

given('an invitation is good only from the admin, for whoever is there, and nobody fills this up', async (w) => {
  const [a, b, c, d] = await four(w, false);
  const id = await group(w, [a, b, c]);
  await b.joinGroup(id);
  await quiet(a, b);
  const { room, state } = g(a, id);
  const send = (from, more) => from.queue(d.me.sub, { type: 'invite', room: room.secret, seq: state.where, print: 'x'.repeat(43), once: toB64(random(16)), ...more });
  await send(b, { print: await printOf(state.list) });
  await send(a, { print: await printOf(state.list) });      // d is not there
  await send(a, {}); await send(a, { room: 3 }); await send(a, { seq: -1 }); await send(a, { room: null, print: {} });
  await calm();
  assert.deepEqual((await d.chats()).filter((x) => x.asks), []);
  for (let i = 0; i < 12; i++) await a.queue(d.me.sub, { type: 'invite', room: toB64(random()), seq: 1, print: toB64(random()), once: `${i}` });
  await calm();
  assert.ok(Object.keys(d.groups.index.data.asks ?? {}).length <= 5);
  await a.send(d.me.sub, 'and chats go on');
  assert.deepEqual(words(await d.history(a.me.sub)), ['and chats go on']);
});

given('to be invited does not let anyone in among one’s messages', async (w) => {
  const [a, b] = await four(w, false);
  await b.setOnly(true);
  await b.makeGroup({ name: 'x', subs: [a.me.sub] });      // b's app wrote to a, and b did not
  await quiet(a, b);
  await a.send(b.me.sub, 'hello');
  await calm();
  assert.equal((await b.chats()).find((x) => x.with === a.me.sub).asks, true);
});

test('lists that make no sense, though the admin signs them', async () => {
  const [signer, other] = [await makeSigner(), await makeSigner()];
  const key = (c) => c.repeat(22);
  const list = { gid: 'g'.repeat(22), v: 1, prev: null, name: 'x', bio: '', photo: null, admin: key('a'), sign: signOf(signer), members: [['a', key('a'), 0], ['b', key('b'), 1], ['c', key('c'), 2]] };
  assert.ok(isList(list));
  const good = await change(list, signer, { at: 1, n: 1 }, (l) => { l.name = 'y'; });
  assert.ok(await follow(list, good));
  const sign = async (alter, made = { at: 1, n: 1 }) => {      // without the checks of an honest app
    const next = { ...structuredClone(list), v: 2, prev: await printOf(list) };
    alter(next);
    const { tell } = await import('../seats.js');
    let told = null;
    try { told = tell(list, next); } catch { /* so broken that it cannot be told */ }
    const flat = JSON.stringify([next.gid, next.v, next.prev, next.name, next.bio, next.photo, next.admin, next.sign?.x, next.sign?.y, next.members]);
    const k = await crypto.subtle.importKey('jwk', { kty: 'EC', crv: 'P-256', ...signer }, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign']);
    return { next, made, told, signature: toB64(await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, k, new TextEncoder().encode(`remitalk/v1/group/sign|${flat}|${made.at}|${made.n}`))) };
  };
  assert.ok(await follow(list, await sign((l) => { l.name = 'y'; })), 'this way of signing is good');
  const hostile = { nobody: (l) => { l.members = []; }, null: (l) => { l.members = null; }, 'a null': (l) => { l.members[1] = null; }, 'seat as text': (l) => { l.members[2][2] = '1'; }, 'half a seat': (l) => { l.members[2][2] = 1.5; }, 'same seat': (l) => { l.members[2][2] = 1; },
    'same person': (l) => { l.members[2][0] = 'b'; }, 'same key': (l) => { l.members[2][1] = key('b'); }, 'other seat': (l) => { l.members[2][2] = 8; }, 'key of one, account of other': (l) => { l.members[2][0] = 'z'; }, 'something else': (l) => { l.more = 1; }, 'long account': (l) => { l.members.push(['x'.repeat(99), key('d'), 9]); },
    'admin from outside': (l) => { l.admin = key('z'); l.sign = signOf(other); }, 'the place without its sign': (l) => { l.admin = key('b'); }, 'the sign without the place': (l) => { l.sign = signOf(other); }, 'a version ahead': (l) => { l.v = 9; }, 'other group': (l) => { l.gid = 'h'.repeat(22); }, 'long bio': (l) => { l.bio = 'x'.repeat(201); }, 'photo from anywhere': (l) => { l.photo = 'https://x.test/a.jpg'; }, 'name like a handle': (l) => { l.name = '~a'; } };
  for (const [what, alter] of Object.entries(hostile)) assert.equal(await follow(list, await sign(alter)), null, what);
  for (const made of [{ at: 0, n: 1 }, { at: 1, n: 'x' }, { at: 1 }]) assert.equal(await follow(list, { ...good, made }), null);
  assert.equal(await follow(list, { ...good, told: { by: 'b', all: [] } }), null);
  for (const name of ['cine del jueves', '¿quién va?', '🎬 cine', '電影', '(x)', 'a'.repeat(50)]) assert.ok(isName(name), name);
  for (const name of ['~ana', '～ana', '⁓ana', '∽ana', '˷ana', '˜ana', '〜ana', ' ana', '', '\u200bana', 'a\u202eb', 'a ~b', 'a'.repeat(51), null, 3]) assert.ok(!isName(name), String(name));
  assert.ok(isBio('two\nlines') && !isBio('a\u202eb'));
});

test('a message weighs the same for three people as for thirty, and the longest one fits', async () => {
  const { roomOf, newRoom } = await import('../seats.js');
  const { makeAccountKey, holdAccountKey, pairOf } = await import('../keys.js');
  const { keyId } = await import('../proof.js');
  const all = await Promise.all(Array.from({ length: 30 }, async (_, i) => { const k = await makeAccountKey(); return { sub: `person-${i}`.padEnd(36, 'x'), keyId: await keyId(k.publicKey), publicKey: k.publicKey, held: await holdAccountKey(k.privateJwk) }; }));
  const ctx = (one) => ({ me: one.keyId, whose: (id) => all.find((p) => p.keyId === id)?.sub, now: () => true, pair: (id) => { const p = all.find((x) => x.keyId === id); return pairOf(one.held, p.publicKey, [[one.sub, one.keyId], [p.sub, p.keyId]]); } });
  const [room, signer] = [await roomOf(newRoom()), await makeSigner()];
  const state = (n) => ({ room, cuts: {}, old: {}, list: { gid: room.gid, v: 1, prev: null, name: 'x', bio: '', photo: null, admin: all[0].keyId, sign: signOf(signer), members: all.slice(0, n).map((p, i) => [p.sub, p.keyId, i]) } });
  const size = async (n, text) => (await lockFor(ctx(all[0]), state(n), { type: 'text', text, once: 'x'.repeat(22), at: 1, n: 1, k: 1 })).data.length;
  assert.equal(await size(3, 'hi'), await size(30, 'hi'));
  for (const text of ['\u0001'.repeat(4000), '漢'.repeat(4000), '"'.repeat(4000)]) assert.ok(await size(30, text) <= 50_000, String(await size(30, text)));
  const row = async (n, more) => (await lockChange(room, await change(state(n).list, signer, { at: Date.now(), n: 1 }, more))).data.length;
  assert.equal(await row(3, (l) => { l.name = 'y'; }), await row(30, (l) => { Object.assign(l, { name: '🎬'.repeat(50), bio: '漢'.repeat(200) }); }));
  const gone = await lockErased(ctx(all[0]), state(30), 'x'.repeat(43), { at: Date.now(), n: 9999, k: 9999, once: 'x'.repeat(22) });
  assert.ok(gone.data.length <= 6000);
});
