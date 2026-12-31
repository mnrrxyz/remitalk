// node --test test/server.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { keychain, memory, world } from './helpers.mjs';
import { makeAccountKey } from '../keys.js';
import { Line } from '../line.js';
import { keyId } from '../proof.js';
import { cover, uncover } from '../permits.js';
import { random } from '../bytes.js';
import { makeBackupKey } from '../vault.js';

const texts = (list) => list.messages.map((m) => m.content?.text ?? '(deleted)');
const calm = (ms = 30) => new Promise((r) => setTimeout(r, ms));
const PHONE = JSON.stringify({ endpoint: 'https://web.push.apple.com/phone', p256dh: 'BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4', auth: 'BTBZMqHH6r4Tts7J_aSIgg' });
const given = (name, run) => test(name, async () => { const w = await world(); try { await run(w); assert.deepEqual(w.errors, []); } finally { w.end(); } });

// Each time a bell rings, a minute has gone by: none waits.
function aMinuteApart(w) {
  let now = Date.now();
  const ring = w.hub.ring.bind(w.hub);
  w.hub.now = () => now;
  w.hub.ring = (code) => { now += 60_000; return ring(code); };
}

given('getting in: invitation, request, approval, passkey', async (w) => {
  const owner = await w.join('fulano');
  const client = w.device({ create: async () => ({ id: 'p', secret: new Uint8Array(32) }) });
  assert.equal(await client.start(), 'login');
  assert.equal(await w.login(client, 'zutano'), 'invite');
  await assert.rejects(client.ask('people'), /by invitation/);
  await assert.rejects(client.ask('permits'), /by invitation/);
  await assert.rejects(client.find('fulano'), /by invitation/);
  await assert.rejects(client.ask('requests'), /Unknown request/);
  const asked = w.next(owner, 'request');
  assert.equal(await client.request(), 'asked');
  await asked;
  assert.deepEqual((await owner.ask('requests')).map((r) => [r.handle, r.status]), [['zutano', 'asked']]);
  const told = w.next(client, 'status');
  await owner.ask('approve', { sub: client.me.sub });
  await told;
  assert.equal(await client.where(), 'lock');
  await client.lock('passkey');
  assert.equal(await client.where(), 'ready');
});

given('whoever is invited does not have to ask, and whoever was taken off stays out', async (w) => {
  const owner = await w.join('fulano');
  w.hub.env.invited = [w.remilia.people.mengana.userId, w.remilia.people.perengano.userId];
  const b = w.device({ create: async () => ({ id: 'p', secret: new Uint8Array(32) }) });
  await b.start();
  assert.equal(await w.login(b, 'mengana'), 'lock');
  await b.lock('passkey');
  const c = w.device(owner.keys);
  await c.start();
  assert.equal(await w.login(c, 'zutano'), 'invite');
  await c.request();
  w.hub.env.invited.push(w.remilia.people.zutano.userId);       // invited after asking: gets in the next time it opens
  assert.equal(await c.start(), 'lock');
  await owner.ask('remove', { sub: b.me.sub });
  await b.start();
  assert.equal(b.me.status, 'removed');
});

given('two people write to each other, and it arrives by itself', async (w) => {
  const a = await w.join('fulano');
  const b = await w.join('mengana', a);
  const { person, profile } = await a.find('~Mengana');
  assert.equal(profile.name, 'Mengana');
  const arrives = w.next(b, 'message');
  await a.send(person.sub, 'did you see the new beetle');
  assert.equal((await arrives).message.content.text, 'did you see the new beetle');
  await b.send(a.me.sub, 'four of them');
  for (const [me, other] of [[a, b], [b, a]]) assert.deepEqual(texts(await me.history(other.me.sub)), ['did you see the new beetle', 'four of them']);
  assert.equal((await a.chats())[0].unread, 1);
  await a.seen(b.me.sub);
  assert.equal((await a.chats())[0].unread, 0);
  assert.equal(await a.safetyCode(b.me.sub), await b.safetyCode(a.me.sub));
});

given('a second device reads everything, with the passkey and with the backup key', async (w) => {
  const a = await w.join('fulano');
  const b = await w.join('mengana', a);
  await a.send((await a.find('mengana')).person.sub, 'before the new phone');
  const backup = await a.addBackupKey();
  for (const typed of [undefined, backup.toLowerCase()]) {
    const phone = w.device(a.keys);
    await phone.start();
    assert.equal(await w.login(phone, 'fulano'), 'open');
    await phone.open(typed);
    assert.deepEqual(texts(await phone.history(b.me.sub)), ['before the new phone']);
  }
  const stranger = w.device(b.keys);
  await stranger.start();
  await w.login(stranger, 'fulano');
  await assert.rejects(stranger.open(), /No passkey here/);
  await assert.rejects(stranger.open(await b.addBackupKey()), /not the backup key/);
});

given('a lost passkey: the backup key lets in, a new passkey is added, and nothing else changes', async (w) => {
  const a = await w.join('fulano');
  const b = await w.join('mengana', a);
  await a.send((await a.find('mengana')).person.sub, 'before the passkey was lost');
  const backup = await a.addBackupKey();
  const before = await a.ask('vault');
  let made = 0;
  const keys = keychain();
  const create = keys.create;
  keys.create = (...args) => { made++; return create(...args); };
  const phone = w.device(keys);
  await phone.start();
  await w.login(phone, 'fulano');
  await assert.rejects(phone.addPasskey(makeBackupKey()), /not the backup key/);
  assert.equal(made, 0, 'no passkey is made for a key that does not open');
  await phone.open(backup);
  await phone.addPasskey(backup);
  const after = await phone.ask('vault');
  assert.deepEqual(after.sealed, before.sealed);
  assert.deepEqual(after.boxes.slice(0, before.boxes.length), before.boxes, 'the old passkey and the backup key stay');
  assert.equal(after.boxes.length, before.boxes.length + 1);
  for (const [chain, typed] of [[keys, undefined], [a.keys, undefined], [keychain(), backup]]) {
    const other = w.device(chain);
    await other.start();
    await w.login(other, 'fulano');
    await other.open(typed);
    assert.deepEqual(texts(await other.history(b.me.sub)), ['before the passkey was lost']);
  }
});

given('starting over: an empty list, the other keeps everything, and nothing sent meanwhile is lost', async (w) => {
  const a = await w.join('fulano');
  const b = await w.join('mengana', a);
  const { sub } = (await a.find('mengana')).person;
  await a.send(sub, 'old');
  await b.send(a.me.sub, 'older than the change');
  const fresh = w.device(b.keys);
  await fresh.start();
  assert.equal(await w.login(fresh, 'mengana'), 'open');
  await calm();
  const told = w.next(a, 'key');
  assert.equal(await fresh.startOver(), 'lock');
  assert.equal((await told).with, sub);
  await a.send(sub, 'before the new passkey');
  await fresh.lock('passkey');
  await a.send(sub, 'new');
  assert.deepEqual(texts(await fresh.history(a.me.sub)), ['before the new passkey', 'new']);
  await fresh.send(a.me.sub, 'hi again');
  const all = (await a.history(sub)).messages;
  assert.deepEqual(texts({ messages: all }), ['old', 'older than the change', 'before the new passkey', 'new', 'hi again']);
  assert.equal(new Set(all.map((m) => m.theirKey)).size, 2);
  assert.deepEqual(all.filter((m) => m.missing), []);
  assert.deepEqual(texts(await (await elsewhere(w, a, 'fulano')).history(sub)), texts({ messages: all }));
  await assert.rejects(b.start().then(() => b.chats()));      // the device from before has to log in again
});

given('a sender with an outdated key gets the new one, checks it and locks again', async (w) => {
  const a = await w.join('fulano');
  const b = await w.join('mengana', a);
  const { sub } = (await a.find('mengana')).person;
  a.heard = async () => {};      // nobody tells
  const fresh = await startOver(w, b, 'mengana');
  assert.notEqual((await a.person(sub)).person.keyId, fresh.me.keyId);
  await a.send(sub, 'sent with the old key in hand');
  assert.deepEqual(texts(await fresh.history(a.me.sub)), ['sent with the old key in hand']);
});

given('delete for both, hide for one, block without telling', async (w) => {
  const a = await w.join('fulano');
  const b = await w.join('mengana', a);
  const [toB, toA] = [(await a.find('mengana')).person.sub, a.me.sub];
  const { id, box, once } = await a.send(toB, 'oops');
  await calm();
  await assert.rejects(b.erase(toA, id), /Only whoever wrote/);
  await assert.rejects(b.quiet('erase', { box, id, code: await b.own.eraser(once), data: 'x' }), /Only whoever wrote/);
  await a.erase(toB, id);
  assert.deepEqual([texts(await b.history(toA)), texts(await a.history(toB))], [['(deleted)'], ['(deleted)']]);
  await b.hide(toA);
  assert.equal((await b.chats()).length, 0);
  assert.equal((await a.chats()).length, 1);
  await b.block(toA, true);
  await a.send(toB, 'are you there');
  await calm();
  assert.deepEqual(texts(await b.history(toA)), []);
  assert.deepEqual(texts(await a.history(toB)), ['(deleted)', 'are you there']);
  await assert.rejects(b.send(toA, 'x'), /You blocked/);
  assert.deepEqual(await b.blocked(), [{ sub: toA, handle: 'fulano' }]);
  await b.block(toA, false);
  assert.deepEqual(texts(await b.history(toA)), []);
  await a.send(toB, 'now?');
  await b.send(toA, 'now');
  assert.deepEqual(texts(await b.history(toA)), ['now?', 'now']);
  assert.deepEqual((await b.history(toA)).messages.filter((m) => m.missing), []);
  const phone = await elsewhere(w, b, 'mengana');      // all of it holds on another device
  assert.deepEqual(texts(await phone.history(toA)), ['now?', 'now']);
});

given('to block someone who asks to be let in is an answer: they do not ask any more, until they are unblocked', async (w) => {
  const a = await w.join('fulano');
  const b = await w.join('mengana', a);
  const [toB, toA] = [(await a.find('mengana')).person.sub, a.me.sub];
  await b.setOnly(true);
  const came = w.next(b, 'message');
  await a.send(toB, 'hi');
  await came;
  const asks = async (one = b) => (await one.chats()).map((c) => [c.with, c.asks]);
  assert.deepEqual(await asks(), [[toA, true]]);
  await b.block(toA, true);
  assert.deepEqual(await asks(), [[toA, false]]);
  assert.deepEqual((await b.search('fulano')).map(({ person }) => person.sub), [toA]);      // they can still be found, to be unblocked
  assert.deepEqual(await asks(await elsewhere(w, b, 'mengana')), [[toA, false]]);
  await b.block(toA, false);
  assert.deepEqual(await asks(), [[toA, true]]);
});

given('permits that end while a box is being read do not leave the app waiting for itself', async (w) => {
  const a = await w.join('fulano');
  const b = await w.join('mengana', a);
  const toB = (await a.find('mengana')).person.sub;
  for (const text of ['one', 'two']) await a.send(toB, text);
  b.stop();
  await calm();
  const quiet = b.quiet.bind(b);
  let ended = false;
  b.quiet = async (what, data) => { if (what === 'read' && !ended) { ended = true; w.hub.renew(); await calm(); } return quiet(what, data); };
  await b.start();
  const list = await Promise.race([b.chats(), calm(3000)]);
  assert.equal(list?.[0]?.last.content.text, 'two');
  await a.send(toB, 'three');      // and it goes on listening
  await calm();
  assert.deepEqual(texts(await b.history(a.me.sub)), ['one', 'two', 'three']);
});

given('someone blocked stays blocked if they start over', async (w) => {
  const a = await w.join('fulano');
  const b = await w.join('mengana', a);
  const { sub } = (await a.find('mengana')).person;
  await b.send((await b.find('fulano')).person.sub, 'one');
  await calm();
  await a.block(sub, true);
  const fresh = await startOver(w, b, 'mengana');
  await fresh.send(a.me.sub, 'two');
  await calm();
  assert.deepEqual(texts(await a.history(sub)), ['one']);
  assert.equal((await a.chats())[0].unread, 1);
  await a.block(sub, false);
  assert.deepEqual(texts(await a.history(sub)), ['one']);
  await fresh.send(a.me.sub, 'three');
  await calm();
  assert.deepEqual(texts(await a.history(sub)), ['one', 'three']);
});

given('the search finds people who are in, by part of the handle, and nobody else', async (w) => {
  const a = await w.join('fulano');
  await w.join('mengana', a);
  await w.join('perengano', a);
  const out = w.device(a.keys);
  await out.start();
  await w.login(out, 'zutano');
  assert.equal((await a.search('mengana'))[0].profile.name, 'Mengana');
  const found = async (text) => (await a.search(text)).map((f) => f.person.handle);
  assert.deepEqual(await found('ENGAN'), ['mengana', 'perengano']);
  assert.deepEqual(await found('~meng'), ['mengana']);
  for (const nothing of ['zutano', 'fulano', 'm', '', '%%', '__', "' OR 1=1 --"]) assert.deepEqual(await found(nothing), [], nothing);
  assert.equal(await a.find('zutano'), null);
  await assert.rejects(out.search('men'), /by invitation/);
});

given('a handle that changed hands does not lead to whoever had it before', async (w) => {
  const a = await w.join('fulano');
  await w.join('mengana', a);
  await a.find('mengana');
  const [mengana, zutano] = [w.remilia.people.mengana, w.remilia.people.zutano];
  try {
    w.remilia.people.mengana = { ...zutano, username: 'mengana' };       // someone else took it, and does not use RemiTalk
    await assert.rejects(a.find('mengana'), /someone else’s handle now/);
    delete w.remilia.people.mengana;                                     // or nobody did
    await assert.rejects(a.find('mengana'), /someone else’s handle now/);
  } finally { w.remilia.people.mengana = mengana; }
});

given('a person’s app brings today’s name and picture, but cannot change whose account it is', async (w) => {
  const a = await w.join('fulano');
  const b = await w.join('mengana', a);
  const before = w.remilia.people.mengana;
  try {
    w.remilia.people.mengana = { ...before, displayName: 'Mengana 2027', color: 90 };
    const told = w.next(a, 'key');
    assert.equal(await b.refreshLooks(), true);
    await told;
    assert.deepEqual([b.me.profile.name, b.me.profile.hue, b.me.profile.userId], ['Mengana 2027', 90, before.userId]);
    assert.equal((await a.find('mengana')).profile.name, 'Mengana 2027');
    await b.ask('looks', { user: { displayName: 'x', pfpUrl: 'https://example.com/spy.png', username: 'fulano', userId: 1, handle: 'fulano' } });
    const { profile, handle } = await b.ask('looks', { user: { pfpUrl: 'https://example.com/spy.png', userId: 1, handle: 'fulano' } });
    assert.deepEqual([profile.picture, profile.userId, profile.handle, handle, profile.name], ['', before.userId, 'mengana', 'mengana', 'mengana']);
    await b.store.delete('looked');
    delete w.remilia.people.mengana;
    assert.equal(await b.refreshLooks(), false);
  } finally { w.remilia.people.mengana = before; }
});

given('pushes go only to devices that are not looking, and to nobody who is blocked', async (w) => {
  const a = await w.join('fulano');
  const b = await w.join('mengana', a);
  const { sub } = (await a.find('mengana')).person;
  aMinuteApart(w);
  await b.notify('https://web.push.apple.com/phone');
  await a.send(sub, 'looking');
  await calm();
  assert.deepEqual(w.pushed, []);
  await b.watching(false);
  await a.send(sub, 'not looking');
  await calm();
  assert.deepEqual(w.pushed, ['https://web.push.apple.com/phone']);
  const phone = await elsewhere(w, b, 'mengana');      // another device, looking: only the first one rings
  await phone.notify('https://fcm.googleapis.com/other');
  await a.send(sub, 'one of them');
  await calm();
  assert.deepEqual(w.pushed.slice(1), ['https://web.push.apple.com/phone']);
  phone.stop();
  await calm();
  await a.send(sub, 'both');
  await calm();
  assert.deepEqual(w.pushed.slice(2).sort(), ['https://fcm.googleapis.com/other', 'https://web.push.apple.com/phone']);
  await b.block(a.me.sub, true);      // on one device, while the other is closed
  await a.send(sub, 'blocked');
  await calm();
  assert.equal(w.pushed.length, 4);
  await b.block(a.me.sub, false);
  await b.notify(null);
  await a.send(sub, 'off');
  await calm();
  assert.equal(w.pushed.length, 4);
});

given('a muted chat rings on no device, not even one that was closed; and rings again on all of them afterwards', async (w) => {
  const a = await w.join('fulano');
  const b = await w.join('mengana', a);
  const { sub } = (await a.find('mengana')).person;
  aMinuteApart(w);
  const phone = await elsewhere(w, b, 'mengana');
  await b.notify('https://web.push.apple.com/desk');
  await phone.notify('https://web.push.apple.com/phone');
  await b.watching(false);
  phone.stop();
  await calm();
  const rings = async (text) => { const before = w.pushed.length; await a.send(sub, text); await calm(); return w.pushed.slice(before).map((p) => p.split('/').at(-1)).sort(); };
  assert.deepEqual(await rings('before'), ['desk', 'phone']);
  await b.mute(a.me.sub, true);
  assert.deepEqual(await rings('muted'), []);
  assert.deepEqual((await b.chats()).map((c) => [c.muted, c.unread]), [[true, 2]]);      // it comes all the same
  assert.equal(await a.isMuted(sub), false);
  await b.mute(a.me.sub, false);
  assert.deepEqual(await rings('again'), ['desk']);
  // The phone never knew: when it is opened it leaves its bell again.
  const open = await reopened(w, phone);
  await open.hook();
  await open.watching(false);
  assert.equal(await open.isMuted(a.me.sub), false);
  assert.deepEqual(await rings('both'), ['desk', 'phone']);
  open.stop();
  await calm();
  await b.block(a.me.sub, true);      // the same with whoever was blocked for a while
  await b.block(a.me.sub, false);
  const later = await reopened(w, phone);
  await later.hook();
  await later.watching(false);
  assert.deepEqual(await rings('unblocked'), ['desk', 'phone']);
});

// The clock of the server, moved by hand: `pass(ms)` runs what was left for then.
function clock(w) {
  let now = Date.now();
  const left = new Set();
  w.hub.now = () => now;
  w.hub.after = (ms, run) => { const timer = { at: now + ms, run }; left.add(timer); return timer; };
  w.hub.stop = (timer) => left.delete(timer);
  return { left, pass: async (ms) => { now += ms; for (const timer of [...left]) if (timer.at <= now) { left.delete(timer); timer.run(); } await calm(); } };
}
given('the first message rings at once; the rest, once a minute at most, all counted', async (w) => {
  const a = await w.join('fulano');
  const b = await w.join('mengana', a);
  const c = await w.join('zutano', a);
  await calm(80);
  const { sub } = (await a.find('mengana')).person;
  const { pass, left } = clock(w);
  await b.notify('https://web.push.apple.com/fromanold');      // an address of before, without keys: it rings empty
  await b.watching(false);
  await a.send(sub, 'hi');
  await calm();
  assert.deepEqual(w.said, [undefined]);
  await pass(60_000);
  await b.notify(PHONE);
  await calm();
  const says = async () => { const callers = await b.store.get('callers'); return w.said.splice(0).filter(Boolean).map(({ bell, n, ...more }) => { assert.deepEqual(more, {}); return `${callers.get(bell).handle} ${n}`; }); };
  w.said.length = 0;
  await a.send(sub, 'one');
  await calm();
  assert.deepEqual(await says(), ['fulano 1']);
  for (const text of ['two', 'three', 'four']) await a.send(sub, text);
  await c.send(sub, 'someone else does not wait for them');
  await calm();
  assert.deepEqual(await says(), ['zutano 1']);
  await pass(59_000);
  assert.deepEqual(await says(), []);
  await pass(1000);
  assert.deepEqual(await says(), ['fulano 3']);
  await pass(60_000);
  assert.deepEqual([await says(), left.size], [[], 0]);      // nobody wrote again: silence
  // Whoever looks has nothing waiting, and the next one rings at once.
  await a.send(sub, 'five');
  await a.send(sub, 'six');
  await calm();
  assert.deepEqual([await says(), left.size], [['fulano 1'], 1]);
  await b.watching(true);
  await calm();
  assert.equal(left.size, 0);
  await b.watching(false);
  await a.send(sub, 'seven');
  await calm();
  assert.deepEqual(await says(), ['fulano 1']);
  // Muted while it waited: it does not ring.
  await a.send(sub, 'eight');
  await calm();
  await b.mute(a.me.sub, true);
  await pass(60_000);
  assert.deepEqual(await says(), []);
  assert.deepEqual([...(await b.store.get('callers')).values()].map((who) => who.handle), ['zutano', 'zutano']);
});
given('who each bell is, only their own device knows, and it says today’s handle', async (w) => {
  const a = await w.join('fulano');
  const b = await w.join('mengana', a);
  await b.notify(PHONE);
  const callers = await b.store.get('callers');
  assert.deepEqual([...callers.values()], [{ sub: a.me.sub, handle: 'fulano' }, { sub: a.me.sub, handle: 'fulano', door: true }]);
  for (const bell of callers.keys()) assert.equal(w.hub.row('SELECT COUNT(*) AS n FROM bells WHERE bell = ?', bell).n, 1);
  const kept = JSON.stringify(w.hub.rows('SELECT * FROM bells'));
  for (const word of ['fulano', a.me.sub, b.me.sub, 'web.push']) assert.ok(!kept.includes(word));
  await b.notify(null);
  assert.equal((await b.store.get('callers')).size, 0);
});

given('a chat can be marked as unread, on every device, until it is opened', async (w) => {
  const a = await w.join('fulano');
  const b = await w.join('mengana', a);
  const { sub } = (await a.find('mengana')).person;
  await a.send(sub, 'hello');
  await calm();
  const phone = await elsewhere(w, b, 'mengana');
  const seen = async (one) => { await calm(); return (await one.chats()).map((c) => [c.unread, c.marked]); };
  await b.seen(a.me.sub);
  await b.markUnread(a.me.sub);
  for (const one of [b, phone]) assert.deepEqual(await seen(one), [[0, true]]);
  await phone.seen(a.me.sub);
  for (const one of [b, phone]) assert.deepEqual(await seen(one), [[0, false]]);
  await b.markUnread(a.me.sub);
  await b.hide(a.me.sub);
  await a.send(sub, 'and again');
  for (const one of [b, phone]) assert.deepEqual(await seen(one), [[1, false]]);
});

given('the server only calls push services, and drops the addresses that are gone', async (w) => {
  const a = await w.join('fulano');
  const b = await w.join('mengana', a);
  const { sub } = (await a.find('mengana')).person;
  await b.watching(false);
  const bells = () => w.hub.row('SELECT COUNT(*) AS n FROM bells').n;
  for (const address of ['http://web.push.apple.com/x', 'https://example.com/x', 'https://web.push.apple.com.example.com/x', 'https://web.push.apple.com:8443/x', 'nonsense']) {
    await b.notify(address);
    assert.equal(bells(), 2);
    await a.send(sub, 'x');
    await calm();
    assert.deepEqual([w.pushed, bells()], [[], 1], address);      // the one that rang
    w.hub.rung.clear();
    await b.notify(null);
  }
  await b.notify('https://web.push.apple.com/gone');
  await a.send(sub, 'x');
  await calm();
  assert.deepEqual([w.pushed.length, bells()], [1, 1]);
});

given('someone new is heard too, once the app was open after they came', async (w) => {
  const a = await w.join('fulano');
  const b = await w.join('mengana', a);
  await b.notify('https://web.push.apple.com/phone');
  const c = await w.join('zutano', a);
  await calm(100);
  b.stop();
  await calm();
  await c.send((await c.find('mengana')).person.sub, 'we never spoke');
  await calm();
  assert.equal(w.pushed.length, 1);
  const again = await reopened(w, b);
  assert.deepEqual((await again.chats()).map((chat) => [chat.person.handle, chat.unread]), [['zutano', 1]]);
});

given('the server can go to sleep and wake up without anyone noticing', async (w) => {
  const a = await w.join('fulano');
  const b = await w.join('mengana', a);
  const { sub } = (await a.find('mengana')).person;
  const lines = [...w.hub.sockets].map(([socket, session]) => [socket, structuredClone(session)]);
  assert.ok(lines.length === 4 && lines.every(([, session]) => JSON.stringify(session).length < 1000));
  w.hub.sockets = new Map();
  for (const [socket, session] of lines) w.hub.back(socket, session);
  const arrives = w.next(b, 'message');
  await a.send(sub, 'after the nap');
  assert.equal((await arrives).message.content.text, 'after the nap');
});

given('a retry does not send twice', async (w) => {
  const a = await w.join('fulano');
  const b = await w.join('mengana', a);
  const { sub } = (await a.find('mengana')).person;
  await a.send(sub, 'once', 'same-id');
  await a.send(sub, 'once', 'same-id');
  assert.deepEqual(texts(await b.history(a.me.sub)), ['once']);
});

given('an answer says which message it answers, and that one is found however far back it is', async (w) => {
  const a = await w.join('fulano');
  const b = await w.join('mengana', a);
  const { id } = await a.send(b.me.sub, 'the first one');
  for (let i = 0; i < 130; i++) await a.send(b.me.sub, `number ${i}`);
  await calm();
  await b.send(a.me.sub, 'about that', undefined, id);
  const phone = await elsewhere(w, b, 'mengana');
  const last = (await phone.history(a.me.sub)).messages.at(-1);
  assert.deepEqual([last.content.text, last.content.to], ['about that', id]);
  assert.ok(!(await phone.history(a.me.sub)).messages.some((m) => m.id === id));      // it was not brought yet
  assert.equal((await phone.message(a.me.sub, id)).content.text, 'the first one');
  assert.equal(await phone.message(a.me.sub, 'nothing'), null);
  await a.erase(b.me.sub, id);
  await calm();
  assert.equal((await phone.message(a.me.sub, id)).deleted, true);      // it says what that message says now
});

given('what was being written stays on this device, and goes with the account', async (w) => {
  const a = await w.join('fulano');
  const b = await w.join('mengana', a);
  a.keepDraft(b.me.sub, { text: 'half writ' });
  await a.saveDrafts();
  const again = await reopened(w, a);
  await again.chats();
  assert.equal(again.drafts.get(b.me.sub).text, 'half writ');
  assert.equal((await elsewhere(w, a, 'fulano')).drafts.size, 0);
  again.keepDraft(b.me.sub, { text: '' });
  assert.equal(again.drafts.size, 0);
  again.keepDraft(b.me.sub, { text: 'more' });
  await again.saveDrafts();
  await again.logOut();
  assert.equal(await again.store.get('drafts'), undefined);
  assert.equal(again.drafts, null);
});

given('a long conversation comes in parts, in order, with nothing missing', async (w) => {
  const a = await w.join('fulano');
  const b = await w.join('mengana', a);
  const { sub } = (await a.find('mengana')).person;
  await b.send((await b.find('fulano')).person.sub, 'first');
  const all = ['first', ...Array.from({ length: 149 }, (_, i) => `number ${i + 2}`)];
  b.stop();
  await calm();
  for (const text of all.slice(1)) await a.send(sub, text);
  const again = await reopened(w, b);
  assert.equal((await again.chats())[0].unread, 100);      // as many as are brought at once
  await again.seen(a.me.sub);
  assert.equal((await again.chats())[0].unread, 0);
  const phone = await elsewhere(w, b, 'mengana');
  assert.equal((await phone.chats())[0].unread, 0);
  const sizes = [];
  let part = await phone.history(a.me.sub);
  for (; ; part = await phone.older(a.me.sub)) {
    sizes.push(part.messages.length);
    assert.deepEqual(texts(part), all.slice(-part.messages.length));
    assert.deepEqual(part.messages.filter((m) => m.missing), []);
    if (!part.more) break;
  }
  assert.ok(sizes.length > 1 && sizes[0] < 150 && sizes.at(-1) === 150, String(sizes));
  // A device that has only the end of it still knows how many this person wrote.
  const third = await elsewhere(w, b, 'mengana');
  await third.send(a.me.sub, 'second of mine');
  assert.deepEqual((await a.everything(sub)).filter((m) => m.missing), []);
  assert.equal((await a.everything(sub)).at(-1).k, 2);
  await a.send(sub, 'x'.repeat(4000));
  await a.send(sub, '信'.repeat(4000));      // as long as the field lets anyone write, in any alphabet
  await calm();
  assert.equal((await third.history(a.me.sub)).messages.at(-1).content.text.length, 4000);
});

given('when the line drops, it comes back by itself and nothing is lost', async (w) => {
  const a = await w.join('fulano');
  const b = await w.join('mengana', a);
  const { sub } = (await a.find('mengana')).person;
  const [down, up] = [w.next(b, 'line'), new Promise((ok) => b.addEventListener('line', (e) => e.detail.up && ok()))];
  for (const [socket, session] of w.hub.sockets) if (session.sub === sub) socket.close();      // and the other one goes with it
  assert.equal((await down).up, false);
  await a.send(sub, 'while you were away');
  await up;
  assert.deepEqual(texts(await b.history(a.me.sub)), ['while you were away']);
  assert.equal(w.hub.sockets.size, 4);
  const arrives = w.next(b, 'message');
  await a.send(sub, 'and back');
  assert.equal((await arrives).message.content.text, 'and back');
});

given('a removed device stays out, and does not read what comes later', async (w) => {
  const a = await w.join('fulano');
  const b = await w.join('mengana', a);
  const { sub } = (await a.find('mengana')).person;
  const { box } = await a.send(sub, 'before');
  const phone = await elsewhere(w, a, 'fulano');
  assert.deepEqual(texts(await phone.history(sub)), ['before']);
  const permits = structuredClone(await phone.store.get('permits'));
  assert.ok(permits.list.length > 0);
  const spy = phone.back;      // whoever has the phone keeps this line open
  const out = (await a.devices()).find((d) => !d.here);
  await a.forget(out.id);
  await calm(50);
  await assert.rejects(spy.ask('read', { box, limit: 9 }), /permit|connection/i);
  phone.stop();
  // It knows the box, and has permits left from before.
  const line = phone.line();
  await assert.rejects(line.ask('read', { box, limit: 9 }), /needs a permit/);
  for (const permit of permits.list) await assert.rejects(line.ask('permit', { kind: permits.kind, ...permit }), /not good/);
  assert.equal(await w.device(a.keys, phone.store).start(), 'login');
  await b.send(a.me.sub, 'after');      // everyone else goes on as if nothing happened
  assert.deepEqual(texts(await a.history(sub)), ['before', 'after']);
  assert.equal((await a.devices()).length, 1);
});

// Someone whose clock says it is some days later.
const later = async (days, run) => { const { now } = Date; Date.now = () => now() + days * 86_400_000; try { return await run(); } finally { Date.now = now; } };
const dayIn = (days) => { const d = new Date(); d.setDate(d.getDate() + days); return [d.getFullYear(), d.getMonth() + 1, d.getDate()].map((n) => String(n).padStart(2, '0')).join('-'); };
const bookOf = (w, client) => w.hub.row('SELECT * FROM slips WHERE address = ?', client.book.address);

given('each device says what it is and the last day it was used, to this person’s own devices', async (w) => {
  const a = await w.join('fulano');
  const phone = await elsewhere(w, a, 'fulano');
  await calm();
  assert.deepEqual((await a.devices()).map((d) => [d.here, d.name, d.day]), [[true, 'test', dayIn(0)], [false, 'test', dayIn(0)]]);
  phone.stop();
  const again = await later(3, () => reopened(w, a).then(async (one) => { await one.chats(); return one; }));
  assert.deepEqual((await again.devices()).map((d) => [d.here, d.day]), [[true, dayIn(3)], [false, dayIn(0)]]);
  // One that logged in and did not open the messages has nothing to say, and goes last.
  const stranger = w.device();
  await stranger.start();
  await w.login(stranger, 'fulano');
  assert.deepEqual((await again.devices()).map((d) => [d.name, d.day]), [['test', dayIn(3)], ['test', dayIn(0)], ['', '']]);
});

given('the book is written once a day, however many times the app is opened, and also if it was left open', async (w) => {
  const a = await w.join('fulano');
  let one = await reopened(w, a);
  await one.chats();
  const { version } = bookOf(w, one);
  for (let i = 0; i < 3; i++) { one = await reopened(w, one); await one.chats(); await one.watching(false); await one.watching(true); }
  assert.equal(bookOf(w, one).version, version);
  await later(1, async () => { for (let i = 0; i < 3; i++) await one.watching(true); });
  assert.equal(bookOf(w, one).version, version + 1);
  assert.equal((await one.devices())[0].day, dayIn(1));
});

given('logging out all the other devices leaves this one, and nothing rings on them any more', async (w) => {
  const a = await w.join('fulano');
  const b = await w.join('mengana', a);
  await a.notify('https://web.push.apple.com/this');
  const others = [await elsewhere(w, a, 'fulano'), await elsewhere(w, a, 'fulano')];
  for (const [i, one] of others.entries()) await one.notify(`https://web.push.apple.com/other-${i}`);
  const stranger = w.device(a.keys);
  await stranger.start();
  await w.login(stranger, 'fulano');
  await calm();
  assert.equal(w.hub.row('SELECT COUNT(*) AS n FROM bells').n, 6);
  await a.forgetOthers();
  await calm();
  assert.deepEqual((await a.devices()).map((d) => [d.here, d.name]), [[true, 'test']]);
  assert.deepEqual(Object.keys(a.book.data.devices), [(await a.store.get('device')).id]);
  assert.equal(w.hub.row('SELECT COUNT(*) AS n FROM bells').n, 2);
  for (const one of [...others, stranger]) { one.stop(); assert.equal(await w.device(a.keys, one.store).start(), 'login'); }
  await a.watching(false);
  await b.send(a.me.sub, 'hi');
  await calm(80);
  assert.deepEqual(w.pushed, ['https://web.push.apple.com/this']);
  assert.deepEqual(texts(await a.history(b.me.sub)), ['hi']);
  assert.equal((await b.devices()).length, 1);      // nobody else's
});

given('after the line falls, nothing is asked until the new one has said who it is', async (w) => {
  const a = await w.join('fulano');
  await a.start();
  a.front.close();
  await assert.rejects(a.ask('devices'), /No connection/);
  await a.start();
  assert.equal((await a.devices()).length, 1);
  a.stop();
});

given('logging out one device, and deleting the account, take the passkey or the backup key too', async (w) => {
  const a = await w.join('fulano');
  await a.addBackupKey();
  await elsewhere(w, a, 'fulano');
  const { id } = (await a.devices()).find((d) => !d.here);
  const use = a.keys.use;
  const cancelled = Object.assign(new Error('cancelled'), { name: 'NotAllowedError' });
  a.keys.use = async () => { throw cancelled; };
  await assert.rejects(a.forget(id), cancelled);
  await assert.rejects(a.leave(), cancelled);
  await assert.rejects(a.leave(makeBackupKey()), /not the backup key/);
  await calm();
  assert.equal((await a.devices()).length, 2);      // nothing happened
  a.keys.use = use;
  await a.forget(id);
  assert.equal((await a.devices()).length, 1);
});

given('logging out all the other devices takes the passkey, or the backup key', async (w) => {
  const a = await w.join('fulano');
  const backup = await a.addBackupKey();
  const other = await elsewhere(w, a, 'fulano');
  const use = a.keys.use;
  const cancelled = Object.assign(new Error('cancelled'), { name: 'NotAllowedError' });
  a.keys.use = async () => { throw cancelled; };
  await assert.rejects(a.forgetOthers(), cancelled);
  a.keys.use = async (ids) => ({ id: ids[0], secret: random() });
  await assert.rejects(a.forgetOthers(), /does not open this account/);
  await assert.rejects(a.forgetOthers(makeBackupKey()), /not the backup key/);
  a.keys.use = use;
  for (const typed of ['hello', '']) await assert.rejects(a.forgetOthers(typed), /starts with REMITALK/);      // left empty, it is not the passkey
  await calm();
  assert.equal((await a.devices()).length, 2);
  assert.equal((await other.devices()).length, 2);      // it is still in
  await a.forgetOthers(backup.toLowerCase());
  assert.equal((await a.devices()).length, 1);
  await elsewhere(w, a, 'fulano');
  await a.forgetOthers();
  assert.equal((await a.devices()).length, 1);
});

given('someone taken off the list can read and export, but not write, from that moment', async (w) => {
  const a = await w.join('fulano');
  let b = await w.join('mengana', a);
  const { sub } = (await a.find('mengana')).person;
  await a.send(sub, 'hi');
  b = await reopened(w, b);
  await b.chats();
  const permits = structuredClone(await b.store.get('permits'));
  const told = w.next(b, 'status');
  await a.ask('remove', { sub });
  await told;
  assert.deepEqual((await b.everything(a.me.sub)).map((m) => m.content.text), ['hi']);
  await assert.rejects(b.send(a.me.sub, 'x'), /not here|by invitation/);
  await assert.rejects(b.quiet('post', { box: 'x'.repeat(22), message: { id: 'x', data: 'x', eraser: 'x' }, turn: w.hub.turn() }), /by invitation/);
  const line = b.line();
  for (const permit of permits.list) await assert.rejects(line.ask('permit', { kind: 'talk', ...permit }), /not good/);
  await calm();
  await assert.rejects(a.send(sub, 'x'), /not here any more/);
  assert.deepEqual([texts(await a.history(sub)), await a.find('mengana')], [['hi'], null]);
  const phone = await elsewhere(w, b, 'mengana');
  assert.deepEqual(texts(await phone.history(a.me.sub)), ['hi']);
  await a.ask('approve', { sub });
  await calm(50);
  await b.send(a.me.sub, 'thanks');
  assert.deepEqual(texts(await a.history(sub)), ['hi', 'thanks']);
});

given('someone who deletes the account leaves the conversation to the other, and nothing else', async (w) => {
  const a = await w.join('fulano');
  const b = await w.join('mengana', a);
  await a.join;
  await b.send((await b.find('fulano')).person.sub, 'bye');
  await b.notify('https://web.push.apple.com/phone');
  const { sub } = b.me;
  await calm();
  await (await reopened(w, a)).chats();      // the book is put up to date when the app opens
  await b.leave();
  await calm();
  const phone = await elsewhere(w, a, 'fulano');      // one that never saw mengana
  const [chat] = await phone.chats();
  assert.deepEqual([chat.last.content.text, chat.person.gone, chat.person.handle], ['bye', true, 'mengana']);
  await assert.rejects(phone.send(sub, 'x'), /not here any more/);
  for (const table of ['accounts', 'keys', 'names', 'devices']) assert.equal(w.hub.row(`SELECT COUNT(*) AS n FROM ${table} WHERE sub = ?`, sub).n, 0, table);
  assert.equal(w.hub.row('SELECT COUNT(*) AS n FROM bells').n, 0);
  assert.equal(w.hub.row('SELECT COUNT(*) AS n FROM slips').n, 1);      // fulano's book
});

given('a contact’s copy of a proof does not let them in', async (w) => {
  const a = await w.join('fulano');
  await w.join('mengana', a);
  const proof = (await a.ask('people', { since: 0 })).people.find((p) => p.person.handle === 'mengana').person.keys[0].proof;
  const thief = w.device(a.keys);
  await thief.start();
  await assert.rejects(thief.ask('login', { proof, accessToken: 'x' }), /took too long/);
  await assert.rejects(thief.ask('login', { proof: { ...proof, ticket: (await thief.ask('ticket')).ticket }, accessToken: 'x' }), /signed other keys/);
});

given('a line that never opens, or that stops answering, is given up, and what was being sent can go out again', async (w) => {
  const usual = { ...Line.patience };
  try {
    const a = await w.join('fulano');
    const b = await w.join('mengana', a);
    await calm(80);
    const { receive, open } = w.hub;
    Object.assign(Line.patience, { open: 150, answer: 150, long: 150 });
    const back = () => new Promise((ok) => a.addEventListener('line', ({ detail }) => { if (detail.up) ok(); }));
    // It stops answering, and says nothing.
    w.hub.receive = () => {};
    let up = back();
    await assert.rejects(a.send(b.me.sub, 'one'), /No connection/);
    w.hub.receive = receive;
    await up;
    await a.send(b.me.sub, 'two');
    // It falls, and the new one never opens.
    w.hub.open = () => {};
    up = back();
    a.back.socket.close();
    await calm(20);
    await assert.rejects(a.send(b.me.sub, 'three'), /No connection/);
    w.hub.open = open;
    await up;
    await a.send(b.me.sub, 'four');
    await calm(80);
    assert.deepEqual((await b.history(a.me.sub)).messages.map((m) => m.content.text), ['two', 'four']);
  } finally { Object.assign(Line.patience, usual); }
});

given('logging in leaves one RemiliaNET session, and logging out ends it there too', async (w) => {
  const a = await w.join('fulano');
  assert.equal(w.remilia.sessions.size, 1);
  await a.logOut();
  assert.equal(w.remilia.sessions.size, 0);
});

// --- whoever runs the server tries to get in the middle
// The server says something else about people, and everyone hears that something changed.
const lie = async (w, person) => { if (person) w.hub.person = person; for (const { sub } of w.hub.rows('SELECT sub FROM accounts')) w.hub.changed(sub); await calm(80); };

given('the server cannot pass its own key for someone else’s', async (w) => {
  const a = await w.join('fulano');
  await w.join('mengana', a);
  const mine = await makeAccountKey();
  const { sub, key_id } = w.hub.row(`SELECT sub, key_id FROM accounts WHERE handle = 'mengana'`);
  const proof = JSON.parse(w.hub.row('SELECT proof FROM keys WHERE key_id = ?', key_id).proof);
  const id = await keyId(mine.publicKey);
  w.sql.exec('INSERT INTO keys VALUES (?, ?, ?, ?)', id, sub, JSON.stringify({ ...proof, accountKey: mine.publicKey }), Date.now());
  w.sql.exec('UPDATE accounts SET key_id = ? WHERE sub = ?', id, sub);
  await lie(w);
  for (const client of [a, await elsewhere(w, a, 'fulano')]) {
    await assert.rejects(client.find('mengana'), /RemiliaNET signed other keys/);
    await assert.rejects(client.send(sub, 'secret'), /RemiliaNET signed other keys/);
  }
});
given('nor give the real key of another person', async (w) => {
  const a = await w.join('fulano');
  await w.join('mengana', a);
  await w.join('zutano', a);
  const zutano = w.hub.row(`SELECT * FROM accounts WHERE handle = 'zutano'`);
  const [real, person] = [w.hub.person(zutano.sub), w.hub.person.bind(w.hub)];
  await lie(w, (sub) => (person(sub).person.handle === 'mengana' ? { ...real, person: { ...real.person, sub } } : person(sub)));
  await assert.rejects(a.find('mengana'), /not this person/);
  await lie(w, (sub) => (person(sub).person.handle === 'mengana' ? person(sub) : { ...person(sub), person: { ...person(sub).person, handle: 'mengana' } }));
  assert.notEqual((await a.find('mengana')).person.sub, zutano.sub);      // the handle comes from the signature
});
given('nor change, move or forge a message without it showing', async (w) => {
  const a = await w.join('fulano');
  const b = await w.join('mengana', a);
  const { sub } = (await a.find('mengana')).person;
  for (const text of ['one', 'two', 'three', 'four']) await a.send(sub, text);
  const read = async () => { const again = await elsewhere(w, b, 'mengana'); const { messages } = await again.history(a.me.sub); again.stop(); return messages; };
  assert.deepEqual(texts({ messages: await read() }), ['one', 'two', 'three', 'four']);
  const rows = w.hub.rows('SELECT * FROM boxes ORDER BY seq');
  const put = (list) => { w.sql.exec('DELETE FROM boxes'); list.forEach((m, i) => w.sql.exec('INSERT INTO boxes VALUES (?, ?, ?, ?, ?)', m.box, i + 1, m.id, m.data, m.eraser)); };
  // Another order: it shows.
  put([rows[1], rows[0], rows[2], rows[3]]);
  assert.deepEqual((await read()).map((m) => !!m.missing), [true, false, false, false]);
  // One kept back: the next one shows it.
  put(rows.toSpliced(1, 1));
  assert.deepEqual((await read()).map((m) => !!m.missing), [false, true, false]);
  // One emptied, or in the place of another: it is as if it had not come.
  put(rows.with(1, { ...rows[1], data: '' }));
  assert.deepEqual((await read()).map((m) => [m.content.text, !!m.missing]), [['one', false], ['three', true], ['four', false]]);
  put(rows.with(1, { ...rows[1], data: rows[0].data }));
  assert.deepEqual((await read()).map((m) => [m.content.text, !!m.missing]), [['one', false], ['three', true], ['four', false]]);
});

given('a clock that is wrong does not change the order, and never shows a time to come', async (w) => {
  const a = await w.join('fulano');
  const b = await w.join('mengana', a);
  const { sub } = (await a.find('mengana')).person;
  const { now } = Date;
  const at = async (shift, run) => { Date.now = () => now() + shift; try { return await run(); } finally { Date.now = now; } };
  await a.send(sub, 'one');
  await calm();
  await at(3 * 86_400_000, () => b.send(a.me.sub, 'from the future'));
  await calm();
  await at(-3 * 86_400_000, () => a.send(sub, 'from the past'));
  await calm();
  await b.send(a.me.sub, 'four');
  await calm();
  for (const [me, other] of [[a, b], [b, a]]) {
    const { messages } = await me.history(other.me.sub);
    assert.deepEqual(texts({ messages }), ['one', 'from the future', 'from the past', 'four']);
    const times = messages.map((m) => m.when);
    assert.deepEqual(times, [...times].sort());
    assert.ok(times.every((t) => t <= now() + 1000 && t > now() - 5000));
  }
});

// --- permits
given('a permit is good once, on a line that says no name, and nothing can be done there without one', async (w) => {
  const a = await w.join('fulano');
  const { kind, id, n } = await a.ask('permits');
  const covered = await cover(n);
  const { signed: [signed] } = await a.ask('permits', { id, covered: [covered.covered] });
  const permit = await uncover(n, covered, signed);
  await assert.rejects(a.ask('permit', { kind, ...permit }), /cannot be both/);
  const line = a.line();
  for (const [what, data] of Object.entries({ listen: { to: [] }, read: {}, post: {}, erase: {}, slip: {}, drop: {}, bells: {}, unhook: {}, look: {} })) await assert.rejects(line.ask(what, data), /needs a permit/, what);
  await assert.rejects(line.ask('permit', { kind: 'read', ...permit }), /not good/);
  await assert.rejects(line.ask('permit', { kind, ...permit, token: covered.under.slice(0, 43) }), /not good/);
  await line.ask('permit', { kind, ...permit });
  await assert.rejects(line.ask('enter', { device: 'x', signature: 'x' }), /cannot be both/);
  await assert.rejects(line.ask('people', {}), /Log in first/);
  await assert.rejects(a.line().ask('permit', { kind, ...permit }), /was used/);
  await assert.rejects(a.ask('permits', { id, covered: Array(11).fill(covered.covered) }), /does not fit/);
  await assert.rejects(a.ask('read', { box: 'x'.repeat(22) }), /needs a permit/);
});

given('the server cannot give each person permits of their own kind, to tell them apart', async (w) => {
  const a = await w.join('fulano');
  await w.join('mengana', a);
  const seal = w.hub.seal.bind(w.hub);
  const { makeSeal } = await import('../permits.js');
  const theirs = await makeSeal();
  let named = 0;
  w.hub.seal = async (kind) => (named-- > 0 ? theirs : seal(kind));
  const receive = w.hub.receive.bind(w.hub);
  w.hub.receive = (socket, text) => { if (JSON.parse(text).ask === 'permits') named = 1; return receive(socket, text); };      // only when it knows who is asking
  await a.store.delete('permits');
  a.stop();
  await a.start();
  await assert.rejects(a.chats(), /permits do not match/);
});

// --- slips
given('two devices that write their notes at once lose nothing, and tell each other', async (w) => {
  const a = await w.join('fulano');
  await w.join('mengana', a);
  await w.join('zutano', a);
  const phone = await elsewhere(w, a, 'fulano');
  const [b, c] = [(await a.find('mengana')).person.sub, (await a.find('zutano')).person.sub];
  await Promise.all([a.block(b, true), phone.block(c, true), a.change(a.book, (book) => { book.one = 1; }), phone.change(phone.book, (book) => { book.two = 2; }), a.change(a.book, (book) => { book.three = 3; })]);
  await calm(50);
  for (const client of [a, phone, await elsewhere(w, a, 'fulano')]) {
    assert.deepEqual([client.book.data.one, client.book.data.two, client.book.data.three], [1, 2, 3]);
    assert.deepEqual((await client.blocked()).map((x) => x.handle).sort(), ['mengana', 'zutano']);
  }
  assert.deepEqual((await a.devices()).map((d) => [d.name, d.here]), [['test', true], ['test', false], ['test', false]]);
});

given('the server cannot bring back an older note to a device that saw the new one', async (w) => {
  const a = await w.join('fulano');
  const b = await w.join('mengana', a);
  await a.send((await a.find('mengana')).person.sub, 'x');
  await calm();
  await b.seen(a.me.sub);
  const old = w.hub.rows('SELECT * FROM slips');
  await b.block(a.me.sub, true);
  for (const { address, version, data } of old) w.sql.exec('UPDATE slips SET version = ?, data = ? WHERE address = ?', version, data, address);
  const again = await reopened(w, b);
  assert.equal((await again.blocked()).length, 1);
  await again.hide(a.me.sub);      // and the next change puts it back
  assert.equal((await (await elsewhere(w, b, 'mengana')).blocked()).length, 1);
  // One that is not even a note is as good as none.
  w.sql.exec(`UPDATE slips SET data = 'nonsense', version = version + 50`);
  assert.equal((await (await reopened(w, again)).blocked()).length, 1);
});

given('logging in again on the same device does not add one', async (w) => {
  const a = await w.join('fulano');
  assert.equal(await w.login(a, 'fulano'), 'ready');
  assert.equal((await a.devices()).length, 1);
  await a.logOut();
  assert.equal(w.hub.row('SELECT COUNT(*) AS n FROM devices').n, 0);
});

// --- keys already checked are remembered
const reopened = async (w, client, store = client.store, more) => { client.stop(); const again = Object.assign(w.device(client.keys, store, more), { keys: client.keys }); await again.start(); return again; };
const elsewhere = async (w, client, handle, more) => { const phone = w.device(client.keys, memory(), more); await phone.start(); await w.login(phone, handle); await phone.open(); await phone.chats(); return phone; };
const startOver = async (w, client, handle) => { const fresh = w.device(client.keys); await fresh.start(); await w.login(fresh, handle); await fresh.startOver(); await fresh.lock('passkey'); await fresh.chats(); return fresh; };

given('messages open and go out while RemiliaNET does not answer', async (w) => {
  const a = await w.join('fulano');
  const b = await w.join('mengana', a);
  const { sub } = (await a.find('mengana')).person;
  await a.send(sub, 'one');
  const phone = w.device(a.keys);      // never saw mengana's key
  await phone.start();
  await w.login(phone, 'fulano');
  await phone.open();
  w.remilia.down = true;
  assert.deepEqual([texts(await phone.history(sub)), await phone.chats(), phone.unsettled()], [[], [], [sub]]);      // nothing was even asked for
  await assert.rejects(phone.send(sub, 'x'), /Could not check ~mengana’s key/);
  await assert.rejects(phone.safetyCode(sub), /Could not check/);
  const again = await reopened(w, a);
  await again.send(sub, 'two');
  assert.deepEqual(texts(await again.history(sub)), ['one', 'two']);
  await calm();
  assert.deepEqual(texts(await phone.history(sub)), ['one', 'two']);      // its other device had checked her, and left a note
  await assert.rejects(again.find('mengana'), /RemiliaNET did not answer/);
  w.remilia.down = false;
  const third = w.device(a.keys);
  await third.start();
  await w.login(third, 'fulano');
  await third.open();
  w.remilia.down = true;
  assert.deepEqual(texts(await third.history(sub)), ['one', 'two']);      // the others had checked it, and left a note
  w.remilia.down = false;
  await phone.send(sub, 'three');
  assert.deepEqual(texts(await b.history(a.me.sub)), ['one', 'two', 'three']);
});

given('whoever could not be checked is tried again by itself, and what they wrote comes then', async (w) => {
  const a = await w.join('fulano');
  const b = await w.join('mengana', a);
  a.stop();
  a.store.map.delete('known');
  w.remilia.down = true;
  const again = await reopened(w, a);
  assert.deepEqual([await again.chats(), again.unsettled()], [[], [b.me.sub]]);
  const heard = [];
  again.addEventListener('message', () => heard.push(1));
  await b.send(a.me.sub, 'hello?');
  await calm();
  assert.deepEqual(heard, []);
  w.remilia.down = false;
  assert.equal((await again.chats())[0].last.content.text, 'hello?');
  await b.send(a.me.sub, 'there you are');
  await calm();
  assert.deepEqual([heard.length, again.unsettled()], [1, []]);
});

given('RemiliaNET can retire the key it signs with', async (w) => {
  const a = await w.join('fulano');
  const b = await w.join('mengana', a);
  const { sub } = (await a.find('mengana')).person;
  await a.send(sub, 'signed before');
  const REMILIA_KEYS = w.remilia.jwks.keys;
  await w.remilia.turn('next');
  const again = await reopened(w, a);
  assert.deepEqual(texts(await again.history(sub)), ['signed before']);
  assert.deepEqual(texts(await (await elsewhere(w, a, 'fulano')).history(sub)), ['signed before']);      // the other device had checked it
  const phone = await elsewhere(w, a, 'fulano', { REMILIA_KEYS });      // the copy that comes with the app
  assert.deepEqual(texts(await phone.history(sub)), ['signed before']);
  const c = await w.join('zutano', again);
  await again.send((await again.find('zutano')).person.sub, 'signed after');
  assert.deepEqual([texts(await c.history(a.me.sub)), c.unsettled().sort()], [[], [a.me.sub, sub]]);
  await startOver(w, b, 'mengana');
  await phone.send(sub, 'to the new one');
  assert.deepEqual(texts(await phone.history(sub)), ['signed before', 'to the new one']);
});

given('the server cannot bring back a key that was replaced', async (w) => {
  const a = await w.join('fulano');
  const b = await w.join('mengana', a);
  const { sub } = (await a.find('mengana')).person;
  await a.send(sub, 'old');
  const old = b.me.keyId;
  const fresh = await startOver(w, b, 'mengana');
  await a.send(sub, 'new');
  await (await reopened(w, a)).chats();
  await a.start();
  w.sql.exec('UPDATE accounts SET key_id = ? WHERE sub = ?', old, sub);
  await lie(w);
  for (const open of [() => a, () => reopened(w, a), () => elsewhere(w, a, 'fulano')]) {
    const client = await open();
    await assert.rejects(client.send(sub, 'secret'), /gave an old key of ~mengana/);
    assert.deepEqual(texts(await client.history(sub)), ['old', 'new']);
    assert.equal((await client.person(sub)).person.keyId, fresh.me.keyId);
  }
  assert.equal(w.hub.row('SELECT COUNT(*) AS n FROM boxes').n, 2);
  w.sql.exec('UPDATE accounts SET key_id = ? WHERE sub = ?', fresh.me.keyId, sub);
  await lie(w);
  const again = await reopened(w, a);
  await again.send(sub, 'back to normal');
  assert.deepEqual(texts(await fresh.history(a.me.sub)), ['new', 'back to normal']);
});

given('nor pass off as new an old key that this browser never saw', async (w) => {
  const a = await w.join('fulano');
  const b = await w.join('mengana', a);
  const old = b.me.keyId;
  await startOver(w, b, 'mengana');
  const row = w.hub.row('SELECT * FROM keys WHERE key_id = ?', old);
  w.sql.exec('DELETE FROM keys WHERE key_id = ?', old);
  const { sub } = (await a.find('mengana')).person;
  const known = a.known.get(sub);
  known.keys.delete(old);
  known.keys.get(known.current).at += 2 * 3600;      // as if starting over had been two hours after the old login
  w.sql.exec('INSERT INTO keys VALUES (?, ?, ?, ?)', row.key_id, row.sub, row.proof, row.at);
  w.sql.exec('UPDATE accounts SET key_id = ? WHERE sub = ?', old, sub);
  await lie(w);
  await assert.rejects(a.send(sub, 'secret'), /gave an old key/);
});

given('whoever starts over puts out every other device, even one that had just logged in', async (w) => {
  const a = await w.join('fulano');
  const b = await w.join('mengana', a);
  const { sub } = (await a.find('mengana')).person;
  const [first, second] = [w.device(b.keys), w.device(b.keys)];
  for (const client of [first, second]) { await client.start(); await w.login(client, 'mengana'); }
  await second.startOver();
  await second.lock('passkey');
  await assert.rejects(first.startOver(), /Log in|connection/);
  assert.equal(await first.start(), 'login');
  assert.equal(await b.start(), 'login');
  assert.equal((await second.devices()).length, 1);
  await a.send(sub, 'to the only one');
  assert.deepEqual(texts(await second.history(a.me.sub)), ['to the only one']);
});

// --- the handle is a label: it can change every day, and only RemiliaNET says what it is
// Runs with other handles on RemiliaNET, and puts everyone back.
const renamed = async (w, changes, run) => {
  const { people } = w.remilia;
  const before = { ...people };
  const [gone, come] = [Object.keys(changes), Object.entries(changes).map(([from, to]) => [to, { ...before[from], username: to }])];
  for (const handle of gone) delete people[handle];
  Object.assign(people, Object.fromEntries(come));
  try { await run(); } finally { for (const handle of Object.keys(people)) delete people[handle]; Object.assign(people, before); }
};

given('someone who changes handle keeps the conversations, and is found by the new one after logging in', async (w) => {
  const a = await w.join('fulano');
  const b = await w.join('mengana', a);
  const c = await w.join('zutano', a);
  const { sub } = (await a.find('mengana')).person;
  await a.send(sub, 'before');
  await renamed(w, { mengana: 'menganita' }, async () => {
    await a.send(sub, 'she did not log in yet');
    assert.equal(await c.find('menganita'), null);
    assert.equal((await a.person(sub)).person.handle, 'mengana');
    const told = w.next(a, 'key');
    assert.equal(await w.login(b, 'menganita'), 'ready');
    assert.equal((await told).with, sub);      // whoever is there sees it at once
    await calm();
    assert.equal((await a.person(sub)).person.handle, 'menganita');
    assert.equal((await c.find('menganita')).person.sub, sub);
    await a.send(sub, 'after');
    assert.equal((await a.person(sub)).person.handle, 'menganita');
    assert.deepEqual(texts(await b.history(a.me.sub)), ['before', 'she did not log in yet', 'after']);
    // The server says less than it knows: this browser does not go back to the old handle.
    w.sql.exec('DELETE FROM names');
    w.sql.exec(`UPDATE accounts SET handle = 'mengana' WHERE sub = ?`, sub);
    await lie(w);
    assert.equal((await (await reopened(w, a)).person(sub)).person.handle, 'menganita');
  });
});

given('whoever takes a handle that was dropped is found, even if the one before never came back', async (w) => {
  const a = await w.join('fulano');
  const b = await w.join('mengana', a);
  await a.send((await a.find('mengana')).person.sub, 'to the first');
  await renamed(w, { mengana: 'menganita', zutano: 'mengana' }, async () => {
    const c = await w.join('mengana', a);
    await calm();
    const { person } = await a.find('mengana');
    assert.equal(person.sub, c.me.sub);
    assert.notEqual(person.sub, b.me.sub);
    await a.send(person.sub, 'to the second');
    assert.deepEqual([texts(await b.history(a.me.sub)), texts(await c.history(a.me.sub))], [['to the first'], ['to the second']]);
  });
});

given('the server cannot dress someone up as another, not even when they write first', async (w) => {
  const a = await w.join('fulano');
  const b = await w.join('mengana', a);
  const c = await w.join('zutano', a);
  const real = w.hub.person.bind(w.hub);
  const lies = [
    (it) => ({ ...it, person: { ...it.person, handle: 'mengana' }, profile: real(b.me.sub).profile }),
    (it) => { const { named, ...person } = it.person; return { ...it, person: { ...person, handle: 'mengana' } }; },
  ];
  await c.send((await c.find('fulano')).person.sub, 'hi, it is mengana');
  for (const say of lies) {
    await lie(w, (sub) => (sub === c.me.sub ? say(real(sub)) : real(sub)));
    const fresh = await elsewhere(w, a, 'fulano');
    assert.deepEqual([(await fresh.chats())[0].person.handle, (await fresh.find('mengana')).person.sub], ['zutano', b.me.sub]);
  }
  await lie(w, (sub) => (sub === c.me.sub ? { ...real(sub), person: { ...real(sub).person, named: real(b.me.sub).person.named } } : real(sub)));
  const fresh = await elsewhere(w, a, 'fulano');
  await assert.rejects(fresh.person(c.me.sub), /not this person/);
  await assert.rejects(fresh.send(c.me.sub, 'secret'), /not this person/);
});

given('someone who deletes the account and comes back does not take the other’s messages along', async (w) => {
  let a = await w.join('fulano');
  const b = await w.join('mengana', a);
  const { sub } = (await a.find('mengana')).person;
  await a.send(sub, 'one');
  await b.send(a.me.sub, 'two');
  await b.leave();
  const back = w.device(b.keys);
  await back.start();
  await calm();
  a = await reopened(w, a);
  assert.equal((await a.chats())[0].person.gone, true);
  for (const time of [1, 2]) assert.equal(await w.login(back, 'mengana'), 'invite', `login ${time}`);
  await back.request();
  await a.ask('approve', { sub });
  await back.start();
  await back.lock('passkey');
  assert.deepEqual(texts(await (await elsewhere(w, a, 'fulano')).history(sub)), ['one', 'two']);
  assert.deepEqual(await back.chats(), []);
  assert.equal(w.hub.rows('SELECT 1 FROM keys WHERE sub = ?', sub).length, 1);
});

given('accounts from before names were kept work as they are, and RemiliaNET is not asked twice about the same thing', async (w) => {
  const a = await w.join('fulano');
  const b = await w.join('mengana', a);
  const { sub } = (await a.find('mengana')).person;
  await a.send(sub, 'hi');
  await b.history(a.me.sub);      // b also asks, the first time
  const asked = () => w.log.filter((line) => line.includes('/certs')).length;
  const before = asked();
  const again = await reopened(w, a);
  assert.deepEqual(texts(await again.history(sub)), ['hi']);
  assert.equal(asked(), before);
  w.sql.exec('DELETE FROM names');
  const fresh = await elsewhere(w, b, 'mengana');
  assert.equal((await fresh.person(a.me.sub)).person.handle, 'fulano');
  assert.equal((await fresh.find('fulano')).person.sub, a.me.sub);
});

given('whoever was not there when a handle changed sees it when the line comes back', async (w) => {
  const a = await w.join('fulano');
  const b = await w.join('mengana', a);
  const { sub } = (await a.find('mengana')).person;
  await a.send(sub, 'hi');
  await renamed(w, { mengana: 'menganita' }, async () => {
    a.stop();
    await w.login(b, 'menganita');
    await a.start();
    assert.equal((await a.chats())[0].person.handle, 'menganita');
  });
});

given('an app asks about its own handle again after ten minutes, not before, and does not guess', async (w) => {
  const a = await w.join('fulano');
  assert.equal(await a.refreshLooks(), true);
  await renamed(w, { fulano: 'fulanito' }, async () => {
    assert.equal(await a.refreshLooks(), null);
    await a.store.set('looked', Date.now() - 11 * 60_000);
    assert.equal(await a.refreshLooks(), false);
    assert.equal(await a.refreshLooks(), false);
    const { fetch } = a;
    a.fetch = async () => ({ ok: false, status: 503 });
    assert.equal(await a.refreshLooks(), null);
    a.fetch = fetch;
  });
  assert.equal(await a.refreshLooks(), true);
});

given('what the server kept until December 26, 2026, goes away, and nobody has to log in again', async (w) => {
  const a = await w.join('fulano');
  const b = await w.join('mengana', a);
  const c = await w.join('zutano', a);
  for (const client of [a, b, c]) client.stop();
  await calm();
  // The same database, as that version had it.
  for (const table of ['state', 'seals', 'spent', 'boxes', 'slips', 'bells']) w.sql.exec(`DROP TABLE ${table}`);
  w.sql.exec('ALTER TABLE accounts DROP COLUMN turn');
  for (const column of ['name TEXT', 'seen_at INTEGER']) w.sql.exec(`ALTER TABLE devices ADD COLUMN ${column}`);
  w.sql.exec(`UPDATE devices SET name = 'iPhone, app', seen_at = 1798263077476`);
  for (const table of ['notices (device TEXT PRIMARY KEY, sub TEXT, address TEXT, at INTEGER DEFAULT 0)', 'messages (chat TEXT, seq INTEGER, id TEXT, sender TEXT, at INTEGER, envelope TEXT, PRIMARY KEY (chat, seq), UNIQUE (chat, id))', 'sides (chat TEXT, sub TEXT, other TEXT, seen INTEGER DEFAULT 0, hidden INTEGER DEFAULT 0, blocked INTEGER DEFAULT 0, PRIMARY KEY (chat, sub))', 'unwanted (chat TEXT, seq INTEGER, PRIMARY KEY (chat, seq))']) w.sql.exec(`CREATE TABLE ${table}`);
  w.sql.exec(`INSERT INTO messages VALUES ('chat', 1, 'id', ?, 1798263077476, '{}')`, a.me.sub);
  w.sql.exec(`INSERT INTO sides (chat, sub, other) VALUES ('chat', ?, ?)`, a.me.sub, b.me.sub);
  w.sql.exec(`INSERT INTO notices (device, sub, address) VALUES ('d', ?, 'https://web.push.apple.com/x')`, a.me.sub);
  w.sql.exec(`UPDATE accounts SET status = 'gone', vault = NULL, profile = NULL WHERE sub = ?`, c.me.sub);
  for (const time of [1, 2]) {      // and it only happens once
    new w.hub.constructor({ sql: w.sql, env: w.hub.env });
    assert.deepEqual(w.hub.rows(`SELECT name FROM sqlite_master WHERE type = 'table' AND name IN ('messages', 'sides', 'unwanted', 'notices')`), []);
    assert.deepEqual(Object.keys(w.hub.row('SELECT * FROM devices')), ['id', 'sub', 'public_key']);
    assert.deepEqual(w.hub.rows('SELECT handle, turn FROM accounts ORDER BY turn').map((x) => [x.handle, x.turn]), [['fulano', 1], ['mengana', 2]], `time ${time}`);
  }
  for (const table of ['keys', 'names', 'devices']) assert.equal(w.hub.row(`SELECT COUNT(*) AS n FROM ${table} WHERE sub = ?`, c.me.sub).n, 0);
  const [one, two] = [await reopened(w, a), await reopened(w, b)];
  assert.deepEqual([await one.where(), await two.where()], ['ready', 'ready']);
  await one.send(two.me.sub, 'still me');
  assert.deepEqual(texts(await two.history(one.me.sub)), ['still me']);
});
