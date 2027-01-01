// RemiliaNET's friends, pokes, and getting messages only from friends.
// node --test test/friends.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { memory, world } from './helpers.mjs';

// Browsers make the windows of one page wait for each other. Node 22 does not.
let last = Promise.resolve();
if (!navigator.locks) Object.defineProperty(navigator, 'locks', { value: { request: (name, run) => { const mine = last.then(run); last = mine.catch(() => {}); return mine; } } });
const calm = (ms = 40) => new Promise((ok) => setTimeout(ok, ms));
const given = (name, run) => test(name, async () => { const w = await world({ watch: true }); try { await run(w); assert.deepEqual(w.errors, []); } finally { w.end(); } });
// Goes through RemiliaNET as `handle` and comes back.
async function connect(w, client, handle, then) {
  const { headers } = await client.fetch(`${await client.friends.address(then)}&login_hint=${handle}`);
  const params = new URL(headers.Location).searchParams;
  assert.equal(await client.friends.isMine(params), true);
  return client.friends.finish(params, client.me.sub);
}
const person = (client, other) => client.people.get(other.me.sub).person;
const saw = (client, other) => { const { friend, from, to, poke } = client.friends.of(other.me.sub); return { friend, from, to, poke: poke > Date.now() }; };
const nothing = { friend: false, from: false, to: false, poke: false };
const reopened = async (w, client) => { client.stop(); const again = Object.assign(w.device(client.keys, client.store), { keys: client.keys }); await again.start(); await again.chats(); return again; };

given('the login is enough; and if one has to connect again, one comes back to what one was doing, with the same account', async (w) => {
  const a = await w.join('fulano');
  assert.equal(a.friends.connected, true);
  assert.equal((await reopened(w, a)).friends.connected, true);
  await a.friends.close();
  assert.deepEqual(await connect(w, a, 'fulano', { what: 'poke', sub: 'x' }), { what: 'poke', sub: 'x' });
  assert.equal(a.friends.connected, true);
  assert.equal(await a.friends.isMine(new URLSearchParams({ state: 'other' })), false);
  assert.equal(await a.friends.isMine(new URLSearchParams()), false);
  const again = await reopened(w, a);
  assert.equal(again.friends.connected, true);
  const b = await w.join('mengana', again);
  const before = w.remilia.sessions.size;
  await assert.rejects(connect(w, b, 'zutano'), /another RemiliaNET account/);
  assert.equal(b.friends.connected, false);
  assert.equal(w.remilia.sessions.size, before);      // the other account does not stay open there
});

given('asking, accepting, declining and poking, seen from both sides', async (w) => {
  const a = await w.join('fulano');
  const b = await w.join('mengana', a);
  const c = await w.join('zutano', a);
  await calm(80);
  for (const one of [a, b, c]) await one.refreshFriends(true);
  assert.deepEqual(saw(a, b), nothing);
  await a.friends.add(person(a, b));
  assert.deepEqual(saw(a, b), { ...nothing, to: true });
  await b.refreshFriends(true);
  assert.deepEqual(saw(b, a), { ...nothing, from: true });
  await b.friends.accept(person(b, a));
  await a.refreshFriends(true);
  for (const [one, other] of [[a, b], [b, a]]) assert.deepEqual(saw(one, other), { ...nothing, friend: true });
  await c.friends.add(person(c, a));
  await a.refreshFriends(true);
  await a.friends.decline(person(a, c));
  assert.deepEqual(saw(a, c), nothing);
  // What was on the screen was old: it is put right.
  await b.friends.add(person(b, a));
  assert.deepEqual(saw(b, a), { ...nothing, friend: true });
  assert.equal((await a.friends.poke(person(a, b))).poked, true);
  assert.equal(saw(a, b).poke, true);
  const again = await a.friends.poke(person(a, b));      // too soon: it is only told when
  assert.ok(!again.poked && again.until > Date.now());
  assert.equal(saw(a, b).poke, true);
  await a.refreshFriends(true);
  assert.deepEqual(saw(a, b), { ...nothing, friend: true, poke: true });
});

given('RemiliaNET is asked about everyone here, now and then, and not about who one talks to', async (w) => {
  const a = await w.join('fulano');
  const others = [];
  for (const handle of ['mengana', 'zutano', 'perengano']) others.push(await w.join(handle, a));
  await calm(80);
  await a.send(others[0].me.sub, 'hi');
  await a.friends.close();
  assert.equal(await a.refreshFriends(), false);      // not connected: nothing is asked
  await connect(w, a, 'fulano');
  await a.refreshFriends();
  assert.deepEqual([...w.remilia.asked].sort(), ['fulano mengana', 'fulano perengano', 'fulano zutano']);
  assert.equal(await a.refreshFriends(), false);
  const again = await reopened(w, a);
  assert.equal(await again.refreshFriends(), false);
  assert.equal(w.remilia.asked.length, 3);
  // Looking at a profile asks again, and still about everyone; but not every time.
  assert.equal(await again.refreshFriends('soon'), false);
  again.friends.kept.at -= 11_000;
  assert.equal(await again.refreshFriends(), false);
  assert.equal(await again.refreshFriends('soon'), true);
  assert.equal(w.remilia.asked.length, 6);
});

given('the session is renewed by itself, once however many ask, and when it is over it says so', async (w) => {
  const a = await w.join('fulano');
  await w.join('mengana', a);
  await w.join('zutano', a);
  await calm(80);
  const before = a.friends.session;
  a.friends.session.until = 0;
  await a.refreshFriends(true);      // two people at once
  assert.notEqual(a.friends.session.refresh, before.refresh);
  assert.equal(a.friends.kept.all.size, 2);
  // Two windows of the same browser: the second takes what the first got.
  const other = await reopened(w, a);
  const old = other.friends.session.refresh;
  a.friends.session.until = 0;
  await a.store.set('remilia', a.friends.session);
  other.friends.session = { ...a.friends.session };
  await Promise.all([a.friends.token(), other.friends.token()]);
  assert.notEqual(a.friends.session.refresh, old);
  assert.equal(other.friends.session.refresh, a.friends.session.refresh);
  w.remilia.renewals.clear();
  a.friends.session.until = 0;
  await a.store.set('remilia', a.friends.session);
  other.friends.session.until = 0;
  await assert.rejects(other.refreshFriends(true), { code: 'remilia' });
  assert.equal(other.friends.connected, false);
  assert.equal(other.friends.kept.all.size, 2);      // what was known stays
  await assert.rejects(other.friends.token(), { code: 'connect' });
});

given('going to RemiliaNET and saying no leaves everything as it was, and any other no says which', async (w) => {
  const a = await w.join('fulano');
  await a.friends.close();
  const back = async (address, error) => new URLSearchParams({ error, state: new URL(await address).searchParams.get('state') });
  const then = { what: 'poke', sub: 'someone' };
  assert.deepEqual(await a.friends.finish(await back(a.friends.address(then), 'access_denied'), a.me.sub), { what: null, sub: 'someone' });
  assert.equal(a.friends.connected, false);
  await assert.rejects(a.friends.finish(await back(a.friends.address(then), 'temporarily_unavailable'), a.me.sub), { message: 'RemiliaNET did not let you in. (temporarily_unavailable)' });
  await assert.rejects(a.friends.finish(await back(a.friends.address(then), 'Call 555 now'), a.me.sub), { message: 'RemiliaNET did not let you in.' });
  const { sub } = a.me;
  assert.equal(await a.finishLogin(await back(a.loginAddress(), 'access_denied')), 'ready');
  assert.equal(a.me.sub, sub);
  await assert.rejects(a.finishLogin(await back(a.loginAddress(), 'server_error')), /server_error/);
});

given('whoever holds the proof can end that session, but only once, and gets nothing else; and RemiTalk’s server hears nothing of it', async (w) => {
  const a = await w.join('fulano');
  const b = await w.join('mengana', a);
  await calm(80);
  const { proof } = b.members.all.get(a.me.sub).person.keys[0];
  const end = () => b.fetch(`${b.oidc}/logout`, { method: 'POST', body: new URLSearchParams({ id_token_hint: proof.idToken }) });
  const renew = async () => { a.friends.session.until = 0; await a.store.set('remilia', a.friends.session); await a.refreshFriends(true); };
  assert.equal((await b.fetch(`${b.api}/users/zutano`, { headers: { Authorization: `Bearer ${proof.idToken}` } })).status, 401);      // it is not a way in
  await end();
  await assert.rejects(renew());
  assert.equal(a.friends.connected, false);
  await a.send(b.me.sub, 'still here');      // messages do not need it
  await calm(80);
  assert.equal((await b.history(a.me.sub)).messages.at(-1).content.text, 'still here');
  await connect(w, a, 'fulano');
  await end();
  await renew();      // this one is nobody else's
  await a.friends.add(person(a, b));
  await a.friends.poke(person(a, b));
  await a.setOnly(true);
  const heard = w.lines.flatMap((l) => l.said).map((m) => m.text).join('\n');
  for (const secret of [a.friends.session.access, a.friends.session.refresh, 'friendship', 'poke', 'areFriends', '"only"']) assert.doesNotMatch(heard, new RegExp(`(?<![\\w-])${secret.replace(/[.]/g, '\\.')}(?![\\w-])`), secret);      // as a word: what is locked can have any four letters together
  assert.equal([...w.remilia.sessions.values()].filter((s) => s.person.username === 'fulano').length, 1);
  await a.logOut();
  assert.equal([...w.remilia.sessions.values()].filter((s) => s.person.username === 'fulano').length, 0);
  assert.equal(await a.store.get('remilia'), undefined);
  assert.equal(a.friends.connected, false);
});

given('with messages only from friends, the others are put apart, and do not ring', async (w) => {
  const a = await w.join('fulano');
  const b = await w.join('mengana', a);
  const c = await w.join('zutano', a);
  const d = await w.join('perengano', a);
  await calm(80);
  w.remilia.friends.add('fulano mengana');
  await a.refreshFriends(true);
  await a.notify('https://web.push.apple.com/fulano');
  await a.setOnly(true);
  assert.equal(w.hub.row('SELECT COUNT(*) AS n FROM bells').n, 2);      // two of each person: for messages, and for being added to a group
  await a.watching(false);
  await b.send(a.me.sub, 'from a friend');
  await c.send(a.me.sub, 'from someone else');
  await calm(80);
  assert.equal(w.pushed.length, 1);
  const apart = async (one) => (await one.chats()).map((x) => [x.person.handle, x.stranger, x.unread]).sort();
  assert.deepEqual(await apart(a), [['mengana', false, 1], ['zutano', true, 1]]);
  assert.equal((await a.history(c.me.sub)).stranger, true);
  assert.equal((await a.history(d.me.sub)).stranger, false);      // nobody wrote yet: one can write first
  // Another device knows too, though it asked RemiliaNET nothing.
  const phone = w.device(a.keys, memory());
  await phone.start();
  await w.login(phone, 'fulano');
  await phone.open();
  assert.deepEqual([phone.friends.kept.at, await apart(phone)], [0, [['mengana', false, 1], ['zutano', true, 1]]]);
  // Whoever one writes to first is no stranger, and nor is whoever one lets in.
  await a.send(d.me.sub, 'hello');
  await d.send(a.me.sub, 'hello back');
  await a.letIn(c.me.sub);
  await calm(80);
  assert.deepEqual((await apart(a)).map((x) => x[1]), [false, false, false]);
  assert.equal(w.hub.row('SELECT COUNT(*) AS n FROM bells').n, 6);
  assert.deepEqual((await c.history(a.me.sub)).messages.map((m) => m.content.text), ['from someone else']);      // nothing tells them
  await a.setOnly(false);
  assert.equal(a.only, false);
  assert.equal(a.book.data.friends, undefined);
});

given('a poke shows to who got it, once, and without the permission to read notifications there is nothing and nothing breaks', async (w) => {
  const a = await w.join('fulano');
  const b = await w.join('mengana', a);
  await calm(80);
  await b.refreshFriends(true);
  assert.equal(await a.refreshPokes(true), false);
  await b.friends.poke(person(b, a));
  w.remilia.unscoped.add('fulano');
  assert.equal(await a.refreshPokes(true), false);
  assert.equal(a.friends.connected, true);
  assert.deepEqual(a.friends.pokesFrom(b.me.sub), []);
  w.remilia.unscoped.delete('fulano');
  assert.equal(await a.refreshPokes(), false);      // asked a moment ago
  assert.equal(await a.refreshPokes(true), true);
  assert.equal(a.friends.pokesFrom(b.me.sub).length, 1);
  assert.equal(await a.refreshPokes(true), false);
  assert.deepEqual(b.friends.pokesFrom(a.me.sub), []);
  assert.equal((await reopened(w, a)).friends.pokesFrom(b.me.sub).length, 1);
});
