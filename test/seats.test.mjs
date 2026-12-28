// Groups, and people who do not play by the rules. node --test test/seats.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { random, sha256, toB64 } from '../bytes.js';
import { change, follow, isBio, isList, isName, lockChange, lockErased, lockFor, makeSigner, printOf, signOf } from '../seats.js';
import { calm, given, words, said, quiet, elsewhere, again, four, group, members, g } from './crowd.mjs';

// --- people who do not play by the rules
const forge = async (one, id, content, more = {}) => {      // a row made by hand, with an app of one's own
  const { state } = g(one, id);
  const locked = await lockFor({ ...one.groups.ctx(), ...more.ctx }, { ...state, ...more.state }, { once: toB64(random(16)), at: Date.now(), n: state.n + 1, k: state.k + 1, ...content });
  await one.quiet('post', { box: state.room.box, message: { ...locked, kept: more.kept, eraser: await sha256(toB64(random())) }, turn: one.turn });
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
  const bad = await change(state.list, state.print, signer, { at: Date.now(), n: 9 }, out);
  const post = async (said, kept = true) => { await b.quiet('post', { box: room.box, message: { ...await lockChange(room, said), kept, eraser: await sha256('x') }, turn: b.turn }); await calm(); };
  await post(bad);
  for (const junk of [undefined, null, 3, {}, { next: null }, { next: { members: 3 } }, { next: state.list }, { ...bad, signature: '!' }, { ...bad, told: null }]) await post(junk);
  await b.quiet('post', { box: room.box, message: { id: await sha256('junk'), data: 'AAAA', eraser: await sha256('y') }, turn: b.turn });
  await forge(b, id, { type: 'leave' }, { state: { list: { ...state.list, members: state.list.members.filter((m) => m[0] !== c.me.sub) } }, kept: true });      // only for a
  await quiet(a, c);
  assert.equal(await g(a, id).state.print, await g(c, id).state.print);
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
  const [list, print, signer, room] = [structuredClone(g(a, id).state.list), g(a, id).state.print, g(a, id).slip.data.sign, g(a, id).room];
  await a.handOver(id, b.me.sub);
  await quiet(a, b);
  await b.takeOut(id, a.me.sub);
  await quiet(a, b);
  const rival = await change(list, print, signer, { at: Date.now(), n: 5 }, (l) => { l.name = 'a’s'; });
  await a.quiet('post', { box: room.box, message: await lockChange(room, rival), turn: a.turn });
  await a.queue(c.me.sub, { type: 'invite', room: room.secret, seq: 1, print: await printOf(rival), once: 'x' });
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
  await send(b, { print: state.print });
  await send(a, { print: state.print });      // d is not there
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

// --- what a review found on December 28, 2026, each with the name it had there
const rowsOf = async (one, id) => (await one.quiet('read', { box: g(one, id).room.box, before: 1e9, limit: 100 })).messages;
async function startOver(w, one, handle) { const fresh = w.device(one.keys); await fresh.start(); await w.login(fresh, handle); await fresh.startOver(); await fresh.lock('passkey'); await fresh.chats(); fresh.isFriend = () => true; await fresh.groups.idle(); return fresh; }

given('S1: with the key an admin no longer uses, nobody gets anyone who was away', async (w) => {
  const [a, b, c, d] = await four(w);
  const id = await group(w, [a, b, c]);
  c.stop();
  await calm();
  const [state, signer] = [{ ...g(a, id).state }, g(a, id).slip.data.sign];
  await startOver(w, a, 'fulano');
  await quiet(b);
  // Whoever has the old key puts themselves in the group.
  const theirs = await change(state.list, state.print, signer, { at: Date.now(), n: 50 }, (l) => { l.members.push([d.me.sub, d.me.keyId, 9]); });
  await d.quiet('post', { box: state.room.box, message: await lockChange(state.room, theirs), turn: d.turn });
  await c.start();
  await c.chats();
  await quiet(b, c);
  await c.send(id, 'a secret');
  await b.send(id, 'mine too');
  await quiet(b, c);
  for (const one of [b, c]) assert.deepEqual([await members(one, id), (await one.groupOf(id)).admin, await said(one, id)], [[b.me.sub, c.me.sub].sort(), null, ['a secret', 'mine too']]);
  // Neither by saying that they have that list.
  await d.quiet('post', { box: state.room.box, message: { ...await lockFor(d.groups.ctx(), { ...state, list: theirs.next, print: await printOf(theirs), cuts: {}, old: {} }, { type: 'text', text: 'x', once: 'x', at: Date.now(), n: 60, k: 1 }), eraser: await sha256('d') }, turn: d.turn });
  await again(c);
  assert.deepEqual(await members(c, id), [b.me.sub, c.me.sub].sort());
});
given('S1: and what an admin did before that is believed when someone who was there speaks', async (w) => {
  const [a, b, c, d] = await four(w);
  const id = await group(w, [a, b, c, d]);
  await c.seen(id);
  c.stop();
  await calm();
  await a.takeOut(id, d.me.sub);
  await a.handOver(id, b.me.sub);
  await quiet(a, b);
  await b.editGroup(id, { name: 'b’s' });
  await startOver(w, a, 'fulano');
  await quiet(b);
  await b.send(id, 'it is still us');
  await c.start();
  await c.chats();
  await quiet(b, c);
  assert.deepEqual([(await c.groupOf(id)).name, (await c.groupOf(id)).admin, await members(c, id)], ['b’s', b.me.sub, [b.me.sub, c.me.sub].sort()]);
  assert.equal(g(c, id).state.print, g(b, id).state.print);
  assert.equal((await said(c, id)).at(-1), 'it is still us');
});

given('S2: nobody can make the app say that something happened, nor stop it from showing', async (w) => {
  const [a, b, c] = await four(w);
  const id = await group(w, [a, b, c]);
  const bad = [{ type: 'note', what: 'removed', by: a.me.sub, whom: [c.me.sub] }, { type: 'note', whom: null }, { type: 'quiet' }, { type: 'invite' }, { type: 'nothing-known' }, { type: 'text' }, { type: 'text', text: null }, { type: 'text', text: ['x'] }, { type: 'text', text: { a: 1 } }, { type: 'photo', text: {} }, { type: 'react', to: 'x', emoji: 5 }];
  for (const content of bad) { await forge(b, id, structuredClone(content)); await b.queue(c.me.sub, { ...structuredClone(content), once: toB64(random(16)) }); }
  await calm();
  for (const one of [c, await elsewhere(w, c, 'zutano')]) for (const chat of [id, b.me.sub]) {
    const { messages } = await one.history(chat);
    assert.deepEqual(messages.filter((m) => m.from === b.me.sub).map((m) => m.content.type).filter((t) => t !== 'nothing'), []);
    assert.ok(messages.filter((m) => m.from === b.me.sub).length >= 8);
    assert.ok(!messages.some((m) => m.content.type === 'note' && m.content.what === 'removed'));
  }
  assert.equal((await c.chats()).length, 2);
});

given('S3: what happened in a group cannot be told in another way later', async (w) => {
  const [a, b, c] = await four(w);
  const id = await group(w, [a, b, c]);
  await a.editGroup(id, { name: 'films' });
  await a.send(id, 'x');
  await calm();
  const before = (await c.history(id, Infinity)).messages.map((m) => m.content);
  const { room } = g(b, id);
  const real = (await rowsOf(b, id)).filter((r) => r.kept);
  const { changeIn } = await import('../seats.js');
  for (const row of real) {
    const it = await changeIn(room, row);
    for (const other of [{ ...it, told: { by: c.me.sub, all: [{ what: 'removed', whom: [a.me.sub], more: 0 }] } }, { ...it, made: { at: 1, n: 1 } }]) await b.quiet('post', { box: room.box, message: await lockChange(room, other), turn: b.turn });
  }
  await calm();
  assert.deepEqual((await c.history(id, Infinity)).messages.map((m) => m.content), before);
  await again(c);
  assert.deepEqual((await c.history(id, Infinity)).messages.map((m) => m.content), before);
  assert.deepEqual((await (await elsewhere(w, c, 'zutano')).history(id, Infinity)).messages.map((m) => m.content), before);
});

given('S4: leaving cannot be erased, and one that can be does not count', async (w) => {
  const [a, b, c] = await four(w);
  const id = await group(w, [a, b, c]);
  await forge(b, id, { type: 'leave' });
  assert.equal((await c.groupOf(id)).members.length, 3);
  a.stop();
  await calm();
  await b.leaveGroup(id);
  await calm();
  const row = (await rowsOf(c, id)).at(-1);
  assert.equal(row.kept, true);
  await assert.rejects(b.quiet('erase', { box: g(c, id).room.box, id: row.id, code: await b.own.eraser('x'), data: 'AAAA' }), /Only whoever wrote/);
  assert.equal((await c.groupOf(id)).members.length, 2);
  // The same one again, by a server that lies, does not take out whoever came back.
  await a.start(); await a.chats(); await quiet(a, c);
  await a.addToGroup(id, [b.me.sub]);
  await quiet(a, b, c);
  await g(c, id).busy;
  await c.groups.read(g(c, id), [{ ...row, seq: g(c, id).last + 1 }]);
  assert.equal((await c.groupOf(id)).members.length, 3);
});

given('S5: a group full of junk does not hold one’s chats, and is read only once', async (w) => {
  const [a, b, c] = await four(w);
  const id = await group(w, [a, b, c]);
  await a.send(c.me.sub, 'just us');
  await a.send(id, 'before');
  await calm();
  c.stop();
  await calm();
  const { box } = g(b, id).room;
  let { top } = w.hub.row('SELECT MAX(seq) AS top FROM boxes WHERE box = ?', box);
  for (let i = 0; i < 1500; i++) w.sql.exec('INSERT INTO boxes VALUES (?, ?, ?, ?, ?)', box, ++top, toB64(random()), toB64(random(3000)), toB64(random()));
  await a.send(id, 'after');
  let slow = 0;
  const quietly = c.quiet.bind(c);
  c.quiet = async (what, data) => { if (what === 'read' && data.box === box) { slow++; await calm(60); } return quietly(what, data); };
  await c.start();
  const from = Date.now();
  await c.talk();
  assert.equal((await c.history(a.me.sub)).messages.at(-1).content.text, 'just us');
  assert.ok(Date.now() - from < 1000, 'the chats of two were there at once');
  await c.groups.idle();
  assert.deepEqual((await said(c, id)).slice(-1), ['after']);
  assert.ok(slow >= 30);
  slow = 0;
  await c.seen(id);
  c.stop(); await calm(); await c.start(); await c.chats(); await c.groups.idle();
  assert.ok(slow <= 2, `it read ${slow} times again`);
});

given('S6: a false invitation does not spoil the good one', async (w) => {
  const [a, b, c, d] = await four(w, false);
  const id = await group(w, [a, b]);
  await b.joinGroup(id);
  await quiet(a, b);
  const { room } = g(b, id);
  for (const seq of [1, 2, 10 ** 12]) await b.queue(d.me.sub, { type: 'invite', room: room.secret, seq, print: g(b, id).state.print, once: toB64(random(16)) });
  await calm();
  assert.deepEqual(await d.chats(), []);
  await a.addToGroup(id, [d.me.sub]);
  await quiet(a, b, d);
  const [chat] = (await d.chats()).filter((x) => x.asks);
  assert.deepEqual([chat.with, chat.group.by], [id, a.me.sub]);
  await d.joinGroup(id);
  assert.equal((await d.groupOf(id)).status, 'in');
});

given('S7: the app does not talk by itself without end', async (w) => {
  const [a, b, c] = await four(w);
  const id = await group(w, [a, b, c]);
  const settle = async () => { await quiet(a, b, c); const { n } = w.hub.row('SELECT COUNT(*) AS n FROM boxes WHERE box = ?', g(a, id).room.box); return n; };
  const { state } = g(a, id);
  // What an app says when it comes in never gets back to it, and it is asked for again.
  const read = b.groups.read.bind(b.groups);
  b.groups.read = async (one, rows) => { await read(one, rows); one.state.joined = false; };
  await a.send(id, 'x');
  const before = await settle();
  for (let i = 0; i < 5; i++) { await a.send(id, `${i}`); }
  assert.ok(await settle() <= before + 7, 'at most one more for each list');
  assert.ok(state);
});

given('S8: what someone wrote before coming in is not shown, now or later', async (w) => {
  const [a, b, c, d] = await four(w);
  const id = await group(w, [a, b, c]);
  const { state } = g(b, id);
  const locked = await lockFor(d.groups.ctx(), { ...state, list: { ...state.list, members: [...state.list.members, [d.me.sub, d.me.keyId, 9]] } }, { type: 'text', text: 'i was here', once: 'x', at: Date.now(), n: state.n + 1, k: 1 });
  await d.quiet('post', { box: state.room.box, message: { ...locked, eraser: await sha256('x') }, turn: d.turn });
  await a.addToGroup(id, [d.me.sub]);
  await quiet(a, b, c, d);
  await d.send(id, 'hello');
  await calm();
  await c.seen(id);
  assert.deepEqual(await said(c, id), ['hello']);
  await again(c);
  assert.deepEqual(await said(c, id), ['hello']);
});

given('B1: an invitation that comes while the app is closed, to someone who never had a group', async (w) => {
  for (const friends of [true, false]) {
    const who = friends ? ['fulano', 'mengana'] : ['zutano', 'perengano'];
    const a = friends ? await w.join(who[0]) : await w.join(who[0], w.owner);
    if (friends) w.owner = a;
    const b = await w.join(who[1], w.owner);
    await a.update();
    b.isFriend = () => friends;
    b.stop();
    await calm();
    const id = await a.makeGroup({ name: 'x', subs: [b.me.sub] });
    await quiet(a);
    await a.send(id, 'hello');
    await b.start();
    await b.chats();
    await quiet(a, b);
    assert.equal(b.groups.wrong, null);
    const [chat] = await b.chats();
    assert.deepEqual([chat.with, chat.asks], [id, !friends]);
    if (!friends) await b.joinGroup(id);
    assert.deepEqual(await said(b, id), ['hello']);
  }
});
given('B1: a group whose note is not there does not take the others with it', async (w) => {
  const [a, b] = await four(w);
  const [one, two] = [await group(w, [a, b], 'one'), await group(w, [a, b], 'two')];
  w.sql.exec('DELETE FROM slips WHERE address = ?', g(b, one).slip.address);
  const phone = await elsewhere(w, b, 'mengana');
  await phone.groups.idle();
  assert.deepEqual((await phone.chats()).map((c) => c.with), [two]);
});

// The line falls once, at the first request that `when` says.
const fallsAt = (one, when) => { const quietly = one.quiet.bind(one); one.quiet = async (what, data) => { if (when(what, data)) { one.quiet = quietly; throw new Error('No connection.'); } return quietly(what, data); }; };
given('B2: a line that falls while making a group leaves nothing behind, and while adding someone, nothing half done', async (w) => {
  const [a, b, c] = await four(w);
  let slips = 0;
  for (const when of [(what, data) => what === 'post' && data.message.kept, (what) => what === 'slip', (what) => what === 'slip' && slips++ === 1]) {
    fallsAt(a, when);
    await assert.rejects(a.makeGroup({ name: 'x', subs: [b.me.sub] }), /No connection/, String(when));
    await quiet(a, b);
    assert.deepEqual([await a.chats(), await b.chats(), a.groups.count()], [[], [], 0]);
  }
  const id = await group(w, [a, b]);
  fallsAt(a, (what, data) => what === 'post' && data.box !== g(a, id).room.box);      // the invitation
  await a.addToGroup(id, [c.me.sub]);
  await quiet(a, b, c);
  await again(a);
  await quiet(a, c);
  assert.equal((await c.groupOf(id)).status, 'in');
  await a.takeOut(id, c.me.sub);
  await quiet(a, c);
  const slip = g(a, id).slip.address;
  let kept = false;
  fallsAt(a, (what, data) => { if (what === 'post' && data.message.kept) kept = true; return kept && what === 'slip' && data.address === slip; });      // right after the change
  await a.addToGroup(id, [c.me.sub]).catch(() => {});
  await again(a);
  await quiet(a, b, c);
  assert.equal((await c.groupOf(id)).status, 'in');
});

given('B3: what is written down is always of one moment', async (w) => {
  const [a, b, c] = await four(w);
  const id = await group(w, [a, b, c]);
  const { state } = g(b, id);
  const moments = new Map();
  let { at } = state;
  Object.defineProperty(state, 'at', { enumerable: true, configurable: true, get: () => at, set: (seq) => { at = seq; moments.set(seq, state.where); } });
  for (let i = 0; i < 12; i++) await a.editGroup(id, { name: `n${i}` });
  await quiet(a, b);
  const changes = (await rowsOf(b, id)).filter((r) => r.kept && moments.has(r.seq));
  assert.equal(changes.length, 12);
  for (const { seq } of changes) assert.equal(moments.get(seq), seq, 'the list was there before saying that it had been read');
});

given('B4: an invitation rings nowhere; who comes back misses nothing; and what is unread stays so', async (w) => {
  const [a, b, c] = await four(w);
  await b.notify(JSON.stringify({ endpoint: 'https://web.push.apple.com/b', p256dh: 'B'.repeat(87), auth: 'a'.repeat(22) }));
  await b.watching(false);
  await calm();
  const id = await group(w, [a, b, c]);
  assert.deepEqual(w.pushed, []);
  for (let i = 0; i < 3; i++) await a.send(id, `${i}`);
  await a.takeOut(id, c.me.sub);
  await quiet(a, c);
  for (let i = 3; i < 6; i++) await a.send(id, `${i}`);
  await a.addToGroup(id, [c.me.sub]);
  await quiet(a, b, c);
  await a.send(id, 'back');
  await calm();
  const { messages } = await c.history(id);
  assert.deepEqual([messages.filter((m) => m.content.text).map((m) => m.content.text), messages.some((m) => m.missing)], [['0', '1', '2', 'back'], false]);
  await b.seen(id);
  for (let i = 0; i < 90; i++) await a.send(id, `u${i}`);
  await calm();
  assert.equal((await b.chats())[0].unread, 90);
  await again(b);
  assert.equal((await b.chats())[0].unread, 90);
});

given('B4: near the most addresses there can be, someone new still gets through', async (w) => {
  const a = await w.join('fulano');
  const b = await w.join('mengana', a);
  await a.update();
  for (const one of [a, b]) one.isFriend = () => true;
  const id = await group(w, [a, b]);
  const [line] = [...w.hub.sockets.values()].filter((s) => s.permit && s.ear === b.ear);
  line.hears.push(...Array.from({ length: 499 - line.hears.length }, () => toB64(random(16))));
  const filler = line.hears.slice(-400);
  // Only the groups can make room: here, the filler is theirs.
  const makeRoom = b.groups.makeRoom.bind(b.groups);
  b.groups.makeRoom = async () => { await makeRoom(); await b.quiet('unhear', { from: filler }); };
  const c = await w.join('zutano', a);
  await calm(100);
  await c.send(b.me.sub, 'hello');
  await calm();
  assert.equal((await b.history(c.me.sub)).messages.at(-1).content.text, 'hello');
  await a.send(id, 'and here');
  await calm(80);
  assert.deepEqual(await said(b, id), ['and here']);
});

test('lists that make no sense, though the admin signs them', async () => {
  const [signer, other] = [await makeSigner(), await makeSigner()];
  const key = (c) => c.repeat(22);
  const list = { gid: 'g'.repeat(22), v: 1, prev: null, name: 'x', bio: '', photo: null, admin: key('a'), sign: signOf(signer), members: [['a', key('a'), 0], ['b', key('b'), 1], ['c', key('c'), 2]] };
  assert.ok(isList(list));
  const print = 'p'.repeat(43);
  const good = await change(list, print, signer, { at: 1, n: 1 }, (l) => { l.name = 'y'; });
  assert.ok(await follow(list, print, good));
  const sign = async (alter, made = { at: 1, n: 1 }) => {      // without the checks of an honest app
    const next = { ...structuredClone(list), v: 2, prev: print };
    alter(next);
    const { tell } = await import('../seats.js');
    let told = null;
    try { told = tell(list, next); } catch { /* so broken that it cannot be told */ }
    const flat = JSON.stringify([next.gid, next.v, next.prev, next.name, next.bio, next.photo, next.admin, next.sign?.x, next.sign?.y, next.members]);
    const k = await crypto.subtle.importKey('jwk', { kty: 'EC', crv: 'P-256', ...signer }, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign']);
    return { next, made, told, signature: toB64(await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, k, new TextEncoder().encode(`remitalk/v1/group/sign|${flat}|${made.at}|${made.n}`))) };
  };
  assert.ok(await follow(list, print, await sign((l) => { l.name = 'y'; })), 'this way of signing is good');
  const hostile = { nobody: (l) => { l.members = []; }, null: (l) => { l.members = null; }, 'a null': (l) => { l.members[1] = null; }, 'seat as text': (l) => { l.members[2][2] = '1'; }, 'half a seat': (l) => { l.members[2][2] = 1.5; }, 'same seat': (l) => { l.members[2][2] = 1; },
    'same person': (l) => { l.members[2][0] = 'b'; }, 'same key': (l) => { l.members[2][1] = key('b'); }, 'other seat': (l) => { l.members[2][2] = 8; }, 'key of one, account of other': (l) => { l.members[2][0] = 'z'; }, 'something else': (l) => { l.more = 1; }, 'long account': (l) => { l.members.push(['x'.repeat(99), key('d'), 9]); },
    'admin from outside': (l) => { l.admin = key('z'); l.sign = signOf(other); }, 'the place without its sign': (l) => { l.admin = key('b'); }, 'the sign without the place': (l) => { l.sign = signOf(other); }, 'a version ahead': (l) => { l.v = 9; }, 'other group': (l) => { l.gid = 'h'.repeat(22); }, 'long bio': (l) => { l.bio = 'x'.repeat(201); }, 'photo from anywhere': (l) => { l.photo = 'https://x.test/a.jpg'; }, 'name like a handle': (l) => { l.name = '~a'; } };
  for (const [what, alter] of Object.entries(hostile)) assert.equal(await follow(list, print, await sign(alter)), null, what);
  for (const made of [{ at: 0, n: 1 }, { at: 1, n: 'x' }, { at: 1 }]) assert.equal(await follow(list, print, { ...good, made }), null);
  assert.equal(await follow(list, print, { ...good, told: { by: 'b', all: [] } }), null);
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
  const row = async (n, more) => (await lockChange(room, await change(state(n).list, 'p'.repeat(43), signer, { at: Date.now(), n: 1 }, more))).data.length;
  assert.equal(await row(3, (l) => { l.name = 'y'; }), await row(30, (l) => { Object.assign(l, { name: '🎬'.repeat(50), bio: '漢'.repeat(200) }); }));
  const gone = await lockErased(ctx(all[0]), state(30), 'x'.repeat(43), { at: Date.now(), n: 9999, k: 9999, once: 'x'.repeat(22) });
  assert.ok(gone.data.length <= 6000);
});
