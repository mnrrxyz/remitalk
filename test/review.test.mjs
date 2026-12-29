// Groups: what a review found. node --test test/review.test.mjs
import assert from 'node:assert/strict';
import { random, sha256, toB64 } from '../bytes.js';
import { change, lockChange, lockFor, printOf, readOn } from '../seats.js';
import { calm, given, said, quiet, elsewhere, again, four, group, members, g, forge, rowsOf, startOver } from './crowd.mjs';

// --- what a review found on December 28, 2026, each with the name it had there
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
given('S1: what an admin did before that only takes people out, for whoever was away', async (w) => {
  const [a, b, c, d] = await four(w);
  const id = await group(w, [a, b, c, d]);
  await c.seen(id);
  c.stop();
  await calm();
  await a.takeOut(id, d.me.sub);
  await quiet(a, b);
  await startOver(w, a, 'fulano');
  await c.start();
  await c.chats();
  await quiet(b, c);
  assert.deepEqual([await members(c, id), (await c.groupOf(id)).admin], [[b.me.sub, c.me.sub].sort(), null]);
  await c.send(id, 'without d');
  await calm();
  assert.deepEqual([await said(b, id), (await readOn(d.groups.ctx(), { ...structuredClone({ ...g(d, id).state, room: null, out: null }), room: g(b, id).room }, await rowsOf(b, id))).filter((m) => m.content?.text)], [['without d'], []]);
  await again(c);
  assert.deepEqual(await members(c, id), [b.me.sub, c.me.sub].sort());
});
given('S1: if the place was given to someone meanwhile, nothing is written until that one invites again', async (w) => {
  const [a, b, c] = await four(w);
  const id = await group(w, [a, b, c]);
  await a.send(id, 'before');
  await calm();
  await c.seen(id);
  c.stop();
  await calm();
  await a.handOver(id, b.me.sub);
  await quiet(a, b);
  await startOver(w, a, 'fulano');
  await quiet(b);
  await b.send(id, 'while away');
  await c.start();
  await c.chats();
  await quiet(b, c);
  assert.equal((await c.groupOf(id)).status, 'stale');
  await assert.rejects(c.send(id, 'x'), /changed while you were away/);
  await again(c);
  assert.equal((await c.groupOf(id)).status, 'stale');
  await b.takeOut(id, c.me.sub);
  await b.addToGroup(id, [c.me.sub]);
  await quiet(b, c);
  assert.equal((await c.chats()).find((x) => x.with === id).asks, true, 'they are asked, though b is a friend');
  await c.joinGroup(id);
  await quiet(b, c);
  await c.send(id, 'here again');
  await calm();
  assert.deepEqual([(await c.groupOf(id)).admin, g(c, id).state.print, (await said(b, id)).at(-1)], [b.me.sub, g(b, id).state.print, 'here again']);
  await again(c);
  assert.deepEqual([(await c.groupOf(id)).status, (await said(c, id)).at(-1)], ['in', 'here again']);
});
given('N1: whoever was taken out does not come back when everyone opens the app again', async (w) => {
  const [a, b, c, d] = await four(w);
  const id = await group(w, [a, b, c, d]);
  for (const one of [b, c]) await one.seen(id);
  await a.takeOut(id, d.me.sub);
  await calm();
  for (const one of [b, c]) one.stop();
  await startOver(w, a, 'fulano');
  for (const one of [b, c]) { await one.start(); await one.chats(); }
  await quiet(b, c);
  await b.send(id, 'without d');
  await c.send(id, 'yes');
  await calm();
  for (const one of [b, c]) assert.deepEqual([await members(one, id), await said(one, id)], [[b.me.sub, c.me.sub].sort(), ['without d', 'yes']]);
});
given('N2 and N3: a member with the admin’s old key brings nobody in, says what they say', async (w) => {
  const [a, b, c, d] = await four(w);
  const id = await group(w, [a, b, c]);
  const [state, signer] = [{ ...g(a, id).state }, g(a, id).slip.data.sign];
  await startOver(w, a, 'fulano');
  await quiet(b, c);
  const theirs = await change(state.list, state.print, signer, { at: Date.now(), n: 50 }, (l) => { l.members.push([d.me.sub, d.me.keyId, 9]); });
  const place = await change(theirs.next, await printOf(theirs), signer, { at: Date.now(), n: 51 }, (l) => { l.admin = b.me.keyId; l.sign = g(a, id).state.signs[b.me.keyId]; });
  for (const said of [theirs, place]) await b.quiet('post', { box: state.room.box, message: await lockChange(state.room, said), turn: b.turn });
  await forge(b, id, { type: 'text', text: 'i have this list' }, { state: { print: await printOf(place) } });
  await calm();
  for (const again_ of [false, true]) {
    if (again_) await again(c);
    assert.deepEqual([await members(c, id), (await c.groupOf(id)).status, (await c.groupOf(id)).admin], [[b.me.sub, c.me.sub].sort(), 'in', null]);
  }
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

given('B4: an invitation does not ring as a message; who comes back misses nothing; and what is unread stays so', async (w) => {
  const [a, b, c] = await four(w);
  await b.notify(JSON.stringify({ endpoint: 'https://web.push.apple.com/b', p256dh: 'B'.repeat(87), auth: 'a'.repeat(22) }));
  await b.watching(false);
  await calm();
  const id = await group(w, [a, b, c]);
  assert.deepEqual([w.pushed.length, (await b.store.get('callers')).get(w.said[0].bell)], [1, { sub: a.me.sub, handle: 'fulano', door: true }]);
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
