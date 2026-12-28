// Groups, and people who do not play by the rules. node --test test/seats.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { random, sha256, toB64 } from '../bytes.js';
import { change, follow, isBio, isList, isName, lockChange, lockErased, lockFor, makeSigner, printOf, signOf } from '../seats.js';
import { calm, given, words, said, quiet, again, four, group, members, g, forge } from './crowd.mjs';

// --- people who do not play by the rules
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
