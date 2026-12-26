// node --test test/server.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { memory, world } from './helpers.mjs';
import { makeAccountKey } from '../keys.js';
import { keyId } from '../proof.js';

const texts = (list) => list.messages.map((m) => m.content?.text ?? (m.deleted ? '(deleted)' : m.lost ? '(lost)' : m.unchecked ? '(unchecked)' : '(broken)'));
const given = (name, run) => test(name, async () => { const w = await world(); try { await run(w); assert.deepEqual(w.errors, []); } finally { w.end(); } });

given('getting in: invitation, request, approval, passkey', async (w) => {
  const owner = await w.join('fulano');
  const client = w.device({ create: async () => ({ id: 'p', secret: new Uint8Array(32) }) });
  assert.equal(await client.start(), 'login');
  assert.equal(await w.login(client, 'zutano'), 'invite');
  await assert.rejects(client.ask('chats'), /by invitation/);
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
  await a.ask('seen', { with: b.me.sub, seq: 2 });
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

given('starting over: old messages stay locked, the other person is told, and nothing sent meanwhile is lost', async (w) => {
  const a = await w.join('fulano');
  const b = await w.join('mengana', a);
  await a.send((await a.find('mengana')).person.sub, 'old');
  const fresh = w.device(b.keys);
  await fresh.start();
  assert.equal(await w.login(fresh, 'mengana'), 'open');
  const told = w.next(a, 'key');
  assert.equal(await fresh.startOver(), 'lock');
  await told;
  await fresh.lock('passkey');
  await a.send(b.me.sub, 'new');
  assert.deepEqual(texts(await fresh.history(a.me.sub)), ['(lost)', 'new']);
  assert.deepEqual(texts(await a.history(b.me.sub)), ['old', 'new']);
  const [first, second] = (await a.history(b.me.sub)).messages;
  assert.notEqual(first.theirKey, second.theirKey);
});

given('a sender with an outdated key gets the new one, checks it and locks again', async (w) => {
  const a = await w.join('fulano');
  const b = await w.join('mengana', a);
  const { person } = await a.find('mengana');
  const stale = a.people.get(person.sub);
  const fresh = w.device(b.keys);
  await fresh.start();
  await w.login(fresh, 'mengana');
  await fresh.startOver();
  await fresh.lock('passkey');
  a.people.set(person.sub, stale);
  await a.send(person.sub, 'sent with the old key in hand');
  assert.deepEqual(texts(await fresh.history(a.me.sub)), ['sent with the old key in hand']);
});

given('delete for both, hide for one, block without telling', async (w) => {
  const a = await w.join('fulano');
  const b = await w.join('mengana', a);
  const [toB, toA] = [(await a.find('mengana')).person.sub, a.me.sub];
  const { id } = await a.send(toB, 'oops');
  await assert.rejects(b.ask('erase', { with: toA, id }), /Only whoever wrote/);
  await a.ask('erase', { with: toB, id });
  assert.deepEqual(texts(await b.history(toA)), ['(deleted)']);
  await b.ask('hide', { with: toA });
  assert.equal((await b.chats()).length, 0);
  assert.equal((await a.chats()).length, 1);
  await b.ask('block', { with: toA, on: true });
  await a.send(toB, 'are you there');
  assert.deepEqual(texts(await b.history(toA)), []);
  assert.deepEqual(texts(await a.history(toB)), ['(deleted)', 'are you there']);
  await assert.rejects(b.send(toA, 'x'), /You blocked/);
  await b.ask('block', { with: toA, on: false });
  assert.deepEqual(texts(await b.history(toA)), []);
});

given('the search finds people who are in, by part of the handle, and nobody else', async (w) => {
  const a = await w.join('fulano');
  await w.join('mengana', a);
  await w.join('perengano', a);
  const out = w.device(a.keys);
  await out.start();
  await w.login(out, 'zutano');
  assert.equal((await a.ask('search', { text: 'mengana' }))[0].profile.name, 'Mengana');
  const found = async (text) => (await a.ask('search', { text })).map((f) => f.person.handle);
  assert.deepEqual(await found('ENGAN'), ['mengana', 'perengano']);
  assert.deepEqual(await found('~meng'), ['mengana']);
  for (const nothing of ['zutano', 'fulano', 'm', '', '%%', '__', "' OR 1=1 --"]) assert.deepEqual(await found(nothing), [], nothing);
  assert.equal(await a.find('zutano'), null);
  await assert.rejects(out.ask('search', { text: 'men' }), /by invitation/);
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
    assert.equal(await b.refreshLooks(), true);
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

given('pushes go only to devices that are not looking, and forgotten addresses are dropped', async (w) => {
  const a = await w.join('fulano');
  const b = await w.join('mengana', a);
  const { sub } = (await a.find('mengana')).person;
  let now = Date.now();
  w.hub.now = () => (now += 10_000);
  const calm = () => new Promise((r) => setTimeout(r, 20));
  for (const address of ['http://web.push.apple.com/x', 'https://example.com/x', 'https://web.push.apple.com.example.com/x', 'https://web.push.apple.com:8443/x', 'nonsense']) await assert.rejects(b.ask('notify', { address }), /not a notification address/, address);
  await b.ask('notify', { address: 'https://web.push.apple.com/phone' });
  await a.send(sub, 'looking');
  await calm();
  assert.deepEqual(w.pushed, []);
  await b.ask('away', { on: true });
  await a.send(sub, 'not looking');
  await calm();
  assert.deepEqual(w.pushed, ['https://web.push.apple.com/phone']);
  await b.ask('notify', { address: 'https://web.push.apple.com/gone' });
  await a.send(sub, 'x');
  await calm();
  await a.send(sub, 'y');
  await calm();
  assert.equal(w.pushed.length, 2);
  await b.ask('notify', { address: 'https://web.push.apple.com/phone' });
  await b.ask('block', { with: a.me.sub, on: true });
  await a.send(sub, 'blocked');
  await calm();
  assert.equal(w.pushed.length, 2);
});

given('the server can go to sleep and wake up without anyone noticing', async (w) => {
  const a = await w.join('fulano');
  const b = await w.join('mengana', a);
  const { sub } = (await a.find('mengana')).person;
  const lines = [...w.hub.sockets].map(([socket, { challenge, sub: who, device, away }]) => [socket, JSON.parse(JSON.stringify({ challenge, sub: who, device, away }))]);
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

given('when the line drops, it comes back by itself and nothing is lost', async (w) => {
  const a = await w.join('fulano');
  const b = await w.join('mengana', a);
  const { sub } = (await a.find('mengana')).person;
  const [down, up] = [w.next(b, 'line'), new Promise((ok) => b.addEventListener('line', (e) => e.detail.up && ok()))];
  for (const [socket, session] of w.hub.sockets) if (session.sub === sub) socket.close();
  assert.equal((await down).up, false);
  await a.send(sub, 'while you were away');
  await up;
  assert.deepEqual(texts(await b.history(a.me.sub)), ['while you were away']);
  const arrives = w.next(b, 'message');
  await a.send(sub, 'and back');
  assert.equal((await arrives).message.content.text, 'and back');
});

given('a removed device stays out', async (w) => {
  const a = await w.join('fulano');
  const phone = w.device(a.keys);
  await phone.start();
  await w.login(phone, 'fulano');
  await phone.open();
  const out = (await a.ask('devices')).find((d) => !d.here);
  await a.ask('forget', { device: out.id });
  await new Promise((r) => setTimeout(r, 50));
  phone.stop();
  const again = w.device(a.keys, phone.store);
  assert.equal(await again.start(), 'login');
});

given('someone taken off the list can read and export, but not write', async (w) => {
  const a = await w.join('fulano');
  const b = await w.join('mengana', a);
  await a.send((await a.find('mengana')).person.sub, 'hi');
  await a.ask('remove', { sub: b.me.sub });
  assert.deepEqual((await b.everything(a.me.sub)).map((m) => m.content.text), ['hi']);
  await assert.rejects(b.send(a.me.sub, 'x'), /by invitation/);
});

given('someone who deletes the account leaves the conversation to the other', async (w) => {
  const a = await w.join('fulano');
  const b = await w.join('mengana', a);
  await b.send((await b.find('fulano')).person.sub, 'bye');
  const { sub } = b.me;
  await b.leave();
  const [chat] = await a.chats();
  assert.deepEqual([chat.last.content.text, chat.person.gone, chat.person.handle], ['bye', true, 'mengana']);
  await assert.rejects(a.send(sub, 'x'), /not here any more/);
});

given('a contact’s copy of a proof does not let them in', async (w) => {
  const a = await w.join('fulano');
  await w.join('mengana', a);
  const proof = (await a.ask('find', { handle: 'mengana' })).person.keys[0].proof;
  const thief = w.device(a.keys);
  await thief.start();
  await assert.rejects(thief.ask('login', { proof, accessToken: 'x' }), /took too long/);
  await assert.rejects(thief.ask('login', { proof: { ...proof, ticket: await thief.ask('ticket') }, accessToken: 'x' }), /signed other keys/);
});

given('logging in ends that RemiliaNET session, so the proof cannot be used to end it later', async (w) => {
  await w.join('fulano');
  assert.equal(w.remilia.sessions.size, 0);
});

// --- whoever runs the server tries to get in the middle
given('the server cannot pass its own key for someone else’s', async (w) => {
  const a = await w.join('fulano');
  await w.join('mengana', a);
  const mine = await makeAccountKey();
  const { sub, key_id } = w.hub.row(`SELECT sub, key_id FROM accounts WHERE handle = 'mengana'`);
  const proof = JSON.parse(w.hub.row('SELECT proof FROM keys WHERE key_id = ?', key_id).proof);
  const id = await keyId(mine.publicKey);
  w.sql.exec('INSERT INTO keys VALUES (?, ?, ?, ?)', id, sub, JSON.stringify({ ...proof, accountKey: mine.publicKey }), Date.now());
  w.sql.exec('UPDATE accounts SET key_id = ? WHERE sub = ?', id, sub);
  await assert.rejects(a.find('mengana'), /RemiliaNET signed other keys/);
});
given('nor give the real key of another person', async (w) => {
  const a = await w.join('fulano');
  await w.join('mengana', a);
  await w.join('zutano', a);
  const zutano = w.hub.row(`SELECT * FROM accounts WHERE handle = 'zutano'`);
  const real = w.hub.person(zutano.sub);
  w.hub.person = (sub) => ({ ...real, person: { ...real.person, sub, handle: 'mengana' } });
  await assert.rejects(a.find('mengana'), /not this person/);
  w.hub.person = () => real;
  await assert.rejects(a.find('mengana'), /gave another person/);
  w.hub.person = () => ({ ...real, person: { ...real.person, handle: 'mengana' } });
  await assert.rejects(a.find('mengana'), /gave another person/);
});
given('nor change, move or forge a message without it showing', async (w) => {
  const a = await w.join('fulano');
  const b = await w.join('mengana', a);
  const { sub } = (await a.find('mengana')).person;
  await a.send(sub, 'one');
  await b.send(a.me.sub, 'two');
  w.sql.exec(`UPDATE messages SET sender = CASE sender WHEN ? THEN ? ELSE ? END`, a.me.sub, sub, a.me.sub);
  assert.deepEqual(texts(await b.history(a.me.sub)), ['(broken)', '(broken)']);
});

// --- keys already checked are remembered
const reopened = async (w, client, store = client.store, more) => { client.stop(); const again = w.device(client.keys, store, more); await again.start(); return again; };
const elsewhere = async (w, client, handle, more) => { const phone = w.device(client.keys, memory(), more); await phone.start(); await w.login(phone, handle); await phone.open(); return phone; };
const startOver = async (w, client, handle) => { const fresh = w.device(client.keys); await fresh.start(); await w.login(fresh, handle); await fresh.startOver(); await fresh.lock('passkey'); return fresh; };

given('messages open and go out while RemiliaNET does not answer', async (w) => {
  const a = await w.join('fulano');
  const b = await w.join('mengana', a);
  const { sub } = (await a.find('mengana')).person;
  await a.send(sub, 'one');
  const phone = await elsewhere(w, a, 'fulano');      // never saw mengana's key
  w.remilia.down = true;
  const again = await reopened(w, a);
  await again.send(sub, 'two');
  assert.deepEqual(texts(await again.history(sub)), ['one', 'two']);
  assert.deepEqual(texts(await phone.history(sub)), ['(unchecked)', '(unchecked)']);
  await assert.rejects(phone.send(sub, 'x'), /Could not check ~mengana’s key/);
  await assert.rejects(phone.safetyCode(sub), /Could not check/);
  await assert.rejects(again.find('mengana'), /RemiliaNET did not answer/);
  w.remilia.down = false;
  assert.deepEqual(texts(await phone.history(sub)), ['one', 'two']);      // by itself, without opening the app again
  await phone.send(sub, 'three');
  assert.deepEqual(texts(await b.history(a.me.sub)), ['one', 'two', 'three']);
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
  assert.deepEqual(texts(await (await elsewhere(w, a, 'fulano')).history(sub)), ['(unchecked)']);
  const phone = await elsewhere(w, a, 'fulano', { REMILIA_KEYS });      // the copy that comes with the app
  assert.deepEqual(texts(await phone.history(sub)), ['signed before']);
  const c = await w.join('zutano', again);
  await again.send((await again.find('zutano')).person.sub, 'signed after');
  assert.deepEqual(texts(await c.history(a.me.sub)), ['(unchecked)']);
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
  w.sql.exec('UPDATE accounts SET key_id = ? WHERE sub = ?', old, sub);
  for (const open of [() => a, () => reopened(w, a)]) {
    const client = await open();
    client.people.clear();
    await assert.rejects(client.send(sub, 'secret'), /gave an old key of ~mengana/);
    assert.deepEqual(texts(await client.history(sub)), ['old', 'new']);
    assert.equal((await client.person(sub)).person.keyId, fresh.me.keyId);
  }
  assert.equal(w.hub.row('SELECT COUNT(*) AS n FROM messages').n, 2);
  w.sql.exec('UPDATE accounts SET key_id = ? WHERE sub = ?', fresh.me.keyId, sub);
  const again = await reopened(w, a);
  await again.send(sub, 'back to normal');
  assert.deepEqual(texts(await fresh.history(a.me.sub)), ['(lost)', 'new', 'back to normal']);
});

given('nor pass off as new an old key that this browser never saw', async (w) => {
  const a = await w.join('fulano');
  const b = await w.join('mengana', a);
  const old = b.me.keyId;
  await startOver(w, b, 'mengana');
  const row = w.hub.row('SELECT * FROM keys WHERE key_id = ?', old);
  w.sql.exec('DELETE FROM keys WHERE key_id = ?', old);
  const { sub } = (await a.find('mengana')).person;
  const known = await a.store.get(`person|${sub}`);
  known.keys.get(known.current).at += 2 * 3600;      // as if starting over had been two hours after the old login
  w.sql.exec('INSERT INTO keys VALUES (?, ?, ?, ?)', row.key_id, row.sub, row.proof, row.at);
  w.sql.exec('UPDATE accounts SET key_id = ? WHERE sub = ?', old, sub);
  a.people.clear();
  await assert.rejects(a.send(sub, 'secret'), /gave an old key/);
});

given('starting over twice, the second time from the older login, is not taken for an old key', async (w) => {
  const a = await w.join('fulano');
  const b = await w.join('mengana', a);
  const { sub } = (await a.find('mengana')).person;
  const [first, second] = [w.device(b.keys), w.device(b.keys)];
  for (const client of [first, second]) { await client.start(); await w.login(client, 'mengana'); }
  await second.startOver();
  await second.lock('passkey');
  await a.send(sub, 'to the second');
  await first.startOver();
  await first.lock('passkey');
  await a.send(sub, 'to the first');
  assert.deepEqual(texts(await first.history(a.me.sub)), ['(lost)', 'to the first']);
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
    assert.equal(await w.login(b, 'menganita'), 'ready');
    assert.equal((await c.find('menganita')).person.sub, sub);
    a.people.clear();
    await a.send(sub, 'after');
    assert.equal((await a.person(sub)).person.handle, 'menganita');
    assert.deepEqual(texts(await b.history(a.me.sub)), ['before', 'she did not log in yet', 'after']);
    // The server says less than it knows: this browser does not go back to the old handle.
    w.sql.exec('DELETE FROM names');
    w.sql.exec(`UPDATE accounts SET handle = 'mengana' WHERE sub = ?`, sub);
    assert.equal((await (await reopened(w, a)).person(sub)).person.handle, 'menganita');
  });
});

given('whoever takes a handle that was dropped is found, even if the one before never came back', async (w) => {
  const a = await w.join('fulano');
  const b = await w.join('mengana', a);
  await a.send((await a.find('mengana')).person.sub, 'to the first');
  await renamed(w, { mengana: 'menganita', zutano: 'mengana' }, async () => {
    const c = await w.join('mengana', a);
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
  for (const lie of lies) {
    w.hub.person = (sub) => (sub === c.me.sub ? lie(real(sub)) : real(sub));
    const fresh = await elsewhere(w, a, 'fulano');
    assert.equal((await fresh.chats())[0].person.handle, 'zutano');
  }
  w.hub.person = (sub) => (sub === c.me.sub ? { ...real(sub), person: { ...real(sub).person, named: real(b.me.sub).person.named } } : real(sub));
  const fresh = await elsewhere(w, a, 'fulano');
  await assert.rejects(fresh.person(c.me.sub), /not this person/);
  await assert.rejects(fresh.send(c.me.sub, 'secret'), /not this person/);
  // A browser that remembers this person from before names were kept.
  const known = await a.store.get(`person|${c.me.sub}`) ?? (await a.person(c.me.sub), await a.store.get(`person|${c.me.sub}`));
  delete known.name;
  a.people.clear();
  w.hub.person = (sub) => (sub === c.me.sub ? lies[1](real(sub)) : real(sub));
  assert.equal((await a.person(c.me.sub)).person.handle, 'zutano');
});

given('someone who deletes the account and comes back does not take the other’s messages along', async (w) => {
  const a = await w.join('fulano');
  const b = await w.join('mengana', a);
  const { sub } = (await a.find('mengana')).person;
  await a.send(sub, 'one');
  await b.send(a.me.sub, 'two');
  await b.leave();
  const back = w.device(b.keys);
  await back.start();
  for (const time of [1, 2]) assert.equal(await w.login(back, 'mengana'), 'invite', `login ${time}`);
  await back.request();
  await a.ask('approve', { sub });
  await back.start();
  await back.lock('passkey');
  assert.deepEqual(texts(await (await elsewhere(w, a, 'fulano')).history(sub)), ['one', 'two']);
  assert.deepEqual(texts(await back.history(a.me.sub)), ['(lost)', '(lost)']);
  assert.equal(w.hub.rows('SELECT 1 FROM keys WHERE sub = ?', sub).length, 2);      // the one that was never used is not kept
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
  w.sql.exec('DROP TABLE names');
  w.sql.exec('CREATE TABLE names (sub TEXT PRIMARY KEY, proof TEXT, at INTEGER)');
  const fresh = await elsewhere(w, b, 'mengana');
  assert.equal((await fresh.person(a.me.sub)).person.handle, 'fulano');
  assert.equal((await fresh.find('fulano')).person.sub, a.me.sub);
});
