// node --test test/invites.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { keychain, world } from './helpers.mjs';

const PHONE = (name) => JSON.stringify({ endpoint: `https://web.push.apple.com/${name}`, p256dh: 'BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4', auth: 'BTBZMqHH6r4Tts7J_aSIgg' });
const calm = (ms = 30) => new Promise((ok) => setTimeout(ok, ms));
const given = (name, run) => test(name, async () => { const w = await world(); try { await run(w); assert.deepEqual(w.errors, []); } finally { w.end(); } });
const arrive = async (w, handle) => { const c = w.device(keychain()); await c.start(); await w.login(c, handle); return c; };
const make = async (owner, more = {}) => { const { id } = await owner.ask('invite', { name: 'film club', spots: 2, hours: 48, ...more }); return (await owner.ask('invites')).all.find((i) => i.id === id); };
const look = async (owner, id) => (await owner.ask('invites')).all.find((i) => i.id === id);

given('an open invite lets in at once, and says who came', async (w) => {
  const a = await w.join('fulano');
  const invite = await make(a);
  assert.match(invite.code, /^[0-9A-HJKMNP-TV-Z]{8}$/);
  const b = w.device(keychain());
  await b.start();
  assert.equal(await b.peek(invite.code), true);      // before logging in
  assert.equal(await b.peek('NOTACODE'), false);
  assert.equal(await w.login(b, 'mengana'), 'invite');
  assert.equal(await b.join(invite.code), null);
  assert.equal(await b.where(), 'lock');
  await b.lock('passkey');
  await b.chats();
  assert.equal((await a.find('mengana')).person.sub, b.me.sub);
  const now = await look(a, invite.id);
  assert.deepEqual([now.taken, now.over, now.joined.map((j) => j.handle)], [1, null, ['mengana']]);
  assert.deepEqual((await a.ask('requests')).map((r) => [r.handle, r.status, r.came]), [['mengana', 'in', 'film club']]);
  // someone who is in takes no other spot
  assert.equal(await b.join(invite.code), null);
  assert.equal((await look(a, invite.id)).taken, 1);
});

given('two people cannot take the last spot; the other can ask, and the owner sees with which invite', async (w) => {
  const a = await w.join('fulano');
  const invite = await make(a, { spots: 1 });
  const both = await Promise.all(['mengana', 'zutano'].map((h) => arrive(w, h)));
  const said = await Promise.all(both.map((c) => c.join(invite.code)));
  assert.deepEqual([...said].sort(), ['full', null]);
  assert.equal((await look(a, invite.id)).taken, 1);
  const late = both[said.indexOf('full')];
  assert.equal(await late.where(), 'invite');
  assert.equal(await late.peek(invite.code), false);
  await late.request();
  const [asked] = (await a.ask('requests')).filter((r) => r.status === 'asked');
  assert.deepEqual([asked.handle, asked.came], [late.me.handle, 'film club']);
  await a.ask('approve', { sub: asked.sub });
  assert.deepEqual([(await look(a, invite.id)).taken, (await look(a, invite.id)).joined.length], [1, 1], 'by hand, no spot is taken');
});

given('ended and closed ones let nobody in', async (w) => {
  const a = await w.join('fulano');
  const [short, shut] = [await make(a, { hours: 1 }), await make(a)];
  await a.ask('closeInvite', { id: shut.id });
  const b = await arrive(w, 'mengana');
  assert.equal(await b.join(shut.code), 'closed');
  const { now } = w.hub;
  w.hub.now = () => now() + 61 * 60_000;
  assert.equal(await b.join(short.code), 'ended');
  w.hub.now = now;
  assert.equal(await b.join('NOTACODE'), null);
  assert.equal(await b.where(), 'invite');
});

given('whoever waited gets in with an open invite', async (w) => {
  const a = await w.join('fulano');
  const b = await arrive(w, 'mengana');
  await b.request();
  assert.equal(await b.where(), 'asked');
  assert.equal(await b.join((await make(a)).code), null);
  assert.equal(await b.where(), 'lock');
});

given('someone taken off does not come back with an invite, nor by deleting the account', async (w) => {
  const a = await w.join('fulano');
  const invite = await make(a, { spots: 10 });
  const b = await w.join('mengana', a);
  await a.ask('remove', { sub: b.me.sub });
  await b.join(invite.code);
  assert.equal(b.me.status, 'removed');
  await b.ask('leave');
  const again = await arrive(w, 'mengana');
  assert.equal(await again.join(invite.code), 'closed');
  assert.equal(await again.where(), 'invite');
  await again.request();
  await a.ask('approve', { sub: again.me.sub });      // only the owner can
  await again.start();
  assert.equal(await again.where(), 'lock');
  assert.equal(w.hub.rows('SELECT * FROM barred').length, 0);
});

given('with as many members as there can be, invites are full; by hand one can still get in', async (w) => {
  const a = await w.join('fulano');
  w.hub.env.cap = 2;
  const invite = await make(a, { spots: 10 });
  assert.equal(await (await arrive(w, 'mengana')).join(invite.code), null);
  const c = await arrive(w, 'zutano');
  assert.equal(await c.join(invite.code), 'full');
  assert.deepEqual([(await look(a, invite.id)).over, (await a.ask('invites')).members], ['full', 2]);
  await c.request();
  await a.ask('approve', { sub: c.me.sub });
  assert.equal((await a.ask('invites')).members, 3);
});

given('only the owner makes, sees and closes invites', async (w) => {
  const a = await w.join('fulano');
  const b = await w.join('mengana', a);
  const invite = await make(a);
  for (const [what, data] of [['invites'], ['invite', { name: 'x', spots: 5, hours: 5 }], ['closeInvite', { id: invite.id }], ['editInvite', { id: invite.id, name: 'mine' }]]) await assert.rejects(b.ask(what, data), /Unknown request/);
  for (const bad of [{ spots: 0 }, { spots: 1.5 }, { spots: 1000 }, { hours: 0 }, { hours: 1e9 }, { name: '' }, { name: '  ' }, { name: 'x'.repeat(41) }, { spots: '5' }]) await assert.rejects(make(a, bad), /does not fit/);
  assert.equal((await look(a, invite.id)).over, null);
});

given('an invite without limits is open until the owner closes it', async (w) => {
  const a = await w.join('fulano');
  const invite = await make(a, { spots: null, hours: null });
  assert.deepEqual([invite.spots, invite.left, invite.over], [null, null, null]);
  const { now } = w.hub;
  w.hub.now = () => now() + 400 * 24 * 60 * 60_000;
  assert.equal((await look(a, invite.id)).over, null);
  w.hub.now = now;
  for (const handle of ['mengana', 'zutano']) assert.equal(await (await arrive(w, handle)).join(invite.code), null);
  assert.equal((await look(a, invite.id)).taken, 2);
  w.hub.env.cap = 3;      // the app itself still has an end
  assert.equal(await (await arrive(w, 'perengano')).join(invite.code), 'full');
  w.hub.env.cap = undefined;
  await a.ask('closeInvite', { id: invite.id });
  assert.equal(await (await arrive(w, 'perengano')).join(invite.code), 'closed');
});

given('an invite there is can change, and its link stays', async (w) => {
  const a = await w.join('fulano');
  const invite = await make(a, { spots: 1, hours: 1 });
  const edit = (more) => a.ask('editInvite', { id: invite.id, ...more });
  assert.equal(await (await arrive(w, 'mengana')).join(invite.code), null);
  const b = await arrive(w, 'zutano');
  assert.equal(await b.join(invite.code), 'full');
  await edit({ spots: null });
  const after = await look(a, invite.id);
  assert.deepEqual([after.code, after.name, after.spots, after.taken, after.over], [invite.code, 'film club', null, 1, null]);
  assert.ok(after.left > 0 && after.left <= 60 * 60_000, 'the time is as it was');
  const { now } = w.hub;
  w.hub.now = () => now() + 2 * 60 * 60_000;
  assert.equal(await b.join(invite.code), 'ended');
  await edit({ name: ' book club ', hours: 24 });      // counts from now
  assert.deepEqual([(await look(a, invite.id)).name, Math.round((await look(a, invite.id)).left / 3_600_000)], ['book club', 24]);
  assert.equal(await b.join(invite.code), null);
  w.hub.now = now;
  await edit({ hours: null });
  assert.equal((await look(a, invite.id)).left, null);
  for (const bad of [{ spots: 1 }, { spots: 0 }, { spots: 1000 }, { spots: '5' }, { hours: 0 }, { hours: 1e9 }, { name: ' ' }, { name: null }]) await assert.rejects(edit(bad), /does not fit/);      // two are in: one spot is too few
  await edit({ spots: 2 });
  assert.equal((await look(a, invite.id)).over, 'full');
  await a.ask('closeInvite', { id: invite.id });
  await assert.rejects(edit({ spots: 10 }), /closed/);      // closed is for good
  await assert.rejects(a.ask('editInvite', { id: 'nothing' }), /closed/);
});

given('the owner is told that someone asks, and whoever waits that they are in, once', async (w) => {
  const a = await w.join('fulano');
  await a.ask('alert', { address: PHONE('owner') });
  const b = await arrive(w, 'mengana');
  await assert.rejects(b.ask('alert', { address: PHONE('b') }), /by invitation/);      // not before asking
  await b.request();
  await calm();
  assert.deepEqual([w.pushed, w.said], [['https://web.push.apple.com/owner'], [{ asked: 'mengana' }]]);
  await b.request();      // twice is once
  await b.ask('alert', { address: PHONE('b') });
  await assert.rejects(b.ask('alert', { address: PHONE('b').replace('web.push.apple.com', 'example.com') }), /not an address/);
  await a.ask('approve', { sub: b.me.sub });
  await a.ask('approve', { sub: b.me.sub });
  await calm();
  assert.deepEqual([w.pushed.slice(1), w.said.slice(1)], [['https://web.push.apple.com/b'], [{ in: true }]]);
  // nothing is left that says which phone was theirs
  assert.deepEqual(w.hub.rows('SELECT sub FROM alerts').map((x) => x.sub), [a.me.sub]);
  await assert.rejects(b.ask('alert', { address: PHONE('b') }), /by invitation/);
  await a.ask('alert', { address: null });
  assert.equal(w.hub.rows('SELECT * FROM alerts').length, 0);
});
