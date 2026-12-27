// RemiliaNET's friends, pokes, and getting messages only from friends.
// node --test test/friends.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { memory, world } from './helpers.mjs';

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

given('one connects once, comes back to what one was doing, and it has to be the same account', async (w) => {
  const a = await w.join('fulano');
  assert.equal(a.friends.connected, false);
  assert.deepEqual(await connect(w, a, 'fulano', { what: 'poke', sub: 'x' }), { what: 'poke', sub: 'x' });
  assert.equal(a.friends.connected, true);
  assert.equal(await a.friends.isMine(new URLSearchParams({ state: 'other' })), false);
  assert.equal(await a.friends.isMine(new URLSearchParams()), false);
  const again = await reopened(w, a);
  assert.equal(again.friends.connected, true);
  const b = await w.join('mengana', again);
  await assert.rejects(connect(w, b, 'zutano'), /another RemiliaNET account/);
  assert.equal(b.friends.connected, false);
});

given('asking, accepting, declining and poking, seen from both sides', async (w) => {
  const a = await w.join('fulano');
  const b = await w.join('mengana', a);
  const c = await w.join('zutano', a);
  await calm(80);
  for (const [one, handle] of [[a, 'fulano'], [b, 'mengana'], [c, 'zutano']]) { await connect(w, one, handle); await one.refreshFriends(true); }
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
  await a.friends.poke(person(a, b));
  assert.equal(saw(a, b).poke, true);
  await a.friends.poke(person(a, b));      // too soon: it is only told when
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
  assert.equal(await a.refreshFriends(), false);      // not connected: nothing is asked
  await connect(w, a, 'fulano');
  await a.refreshFriends();
  assert.deepEqual([...w.remilia.asked].sort(), ['fulano mengana', 'fulano perengano', 'fulano zutano']);
  assert.equal(await a.refreshFriends(), false);
  assert.equal(await (await reopened(w, a)).refreshFriends(), false);
  assert.equal(w.remilia.asked.length, 3);
});

given('the session is renewed by itself, once however many ask, and when it is over it says so', async (w) => {
  const a = await w.join('fulano');
  await w.join('mengana', a);
  await w.join('zutano', a);
  await calm(80);
  await connect(w, a, 'fulano');
  const before = a.friends.session;
  a.friends.session.until = 0;
  await a.refreshFriends(true);      // two people at once
  assert.notEqual(a.friends.session.refresh, before.refresh);
  assert.equal(a.friends.kept.all.size, 2);
  w.remilia.renewals.clear();
  a.friends.session.until = 0;
  await assert.rejects(a.refreshFriends(true));
  assert.equal(a.friends.connected, false);
  assert.equal(a.friends.kept.all.size, 2);      // what was known stays
  await assert.rejects(a.friends.token(), { code: 'connect' });
});

given('going to RemiliaNET and saying no leaves everything as it was, and any other no says which', async (w) => {
  const a = await w.join('fulano');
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

given('nobody can end that session with what they hold, and RemiTalk’s server hears nothing of it', async (w) => {
  const a = await w.join('fulano');
  const b = await w.join('mengana', a);
  await calm(80);
  await connect(w, a, 'fulano');
  const proof = b.members.all.get(a.me.sub).person.keys[0].proof;
  await b.fetch(`${b.oidc}/logout`, { method: 'POST', body: new URLSearchParams({ id_token_hint: proof.idToken }) });
  a.friends.session.until = 0;
  await a.refreshFriends(true);
  await a.friends.add(person(a, b));
  await a.friends.poke(person(a, b));
  await a.setOnly(true);
  const heard = w.lines.flatMap((l) => l.said).map((m) => m.text).join('\n');
  for (const secret of [a.friends.session.access, a.friends.session.refresh, 'friendship', 'poke', 'areFriends', '"only"']) assert.ok(!heard.includes(secret), secret);
  await a.logOut();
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
  await connect(w, a, 'fulano');
  await a.refreshFriends(true);
  await a.notify('https://web.push.apple.com/fulano');
  await a.setOnly(true);
  assert.equal(w.hub.row('SELECT COUNT(*) AS n FROM bells').n, 1);
  await a.watching(false);
  await b.send(a.me.sub, 'from a friend');
  await c.send(a.me.sub, 'from someone else');
  await calm(80);
  assert.equal(w.pushed.length, 1);
  const apart = async (one) => (await one.chats()).map((x) => [x.person.handle, x.stranger, x.unread]).sort();
  assert.deepEqual(await apart(a), [['mengana', false, 1], ['zutano', true, 1]]);
  assert.equal((await a.history(c.me.sub)).stranger, true);
  assert.equal((await a.history(d.me.sub)).stranger, false);      // nobody wrote yet: one can write first
  // Another device knows too, though it never went through RemiliaNET.
  const phone = w.device(a.keys, memory());
  await phone.start();
  await w.login(phone, 'fulano');
  await phone.open();
  assert.deepEqual([phone.friends.connected, await apart(phone)], [false, [['mengana', false, 1], ['zutano', true, 1]]]);
  // Whoever one writes to first is no stranger, and nor is whoever one lets in.
  await a.send(d.me.sub, 'hello');
  await d.send(a.me.sub, 'hello back');
  await a.letIn(c.me.sub);
  await calm(80);
  assert.deepEqual((await apart(a)).map((x) => x[1]), [false, false, false]);
  assert.equal(w.hub.row('SELECT COUNT(*) AS n FROM bells').n, 3);
  assert.deepEqual((await c.history(a.me.sub)).messages.map((m) => m.content.text), ['from someone else']);      // nothing tells them
  await a.setOnly(false);
  assert.equal(a.only, false);
  assert.equal(a.book.data.friends, undefined);
});
