// People who do not play by the rules: a member with an app of their own, or a server that lies. Each of these once worked.
// node --test test/attacks.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { world } from './helpers.mjs';
import { random, sha256, toB64 } from '../bytes.js';
import { holdAccountKey, lockMessage, loginCode, makeAccountKey, makeDeviceKey, pairOf, signEntry } from '../keys.js';
import { checkPermit, cover } from '../permits.js';
import { commitment, keyId } from '../proof.js';
import { backupSecret, openBox, openVault } from '../vault.js';

const calm = (ms = 40) => new Promise((ok) => setTimeout(ok, ms));
const given = (name, run) => test(name, async () => { const w = await world(); try { await run(w); assert.deepEqual(w.errors, []); } finally { w.end(); } });

// Logs `handle` in, by the book, but saying that these keys are theirs. `claim` can have only public halves: what has to be
// shown about the private ones is made with others.
async function loginWith(w, client, handle, claim = {}) {
  const own = { device: await makeDeviceKey(), account: await makeAccountKey() };
  const [deviceKey, accountKey] = [claim.device ?? own.device.publicKey, claim.account ?? own.account.publicKey];
  const { ticket, key } = await client.ask('ticket');
  const [salt, verifier] = [toB64(random()), toB64(random(48))];
  const nonce = await commitment({ ticket, salt, deviceKey, accountKey });
  const query = new URLSearchParams({ client_id: 'app', response_type: 'code', redirect_uri: 'http://localhost/callback', scope: 'openid', state: 'x', nonce, code_challenge: await sha256(verifier), code_challenge_method: 'S256', login_hint: handle });
  const code = new URL((await client.fetch(`${client.oidc}/auth?${query}`)).headers.Location).searchParams.get('code');
  const tokens = await (await client.fetch(`${client.oidc}/token`, { method: 'POST', body: new URLSearchParams({ grant_type: 'authorization_code', client_id: 'app', code, redirect_uri: 'http://localhost/callback', code_verifier: verifier }) })).json();
  const { hello } = await client.front.up;
  const held = claim.held ?? own.account.privateJwk;
  return client.ask('login', {
    proof: { idToken: tokens.id_token, ticket, salt, deviceKey, accountKey }, accessToken: tokens.access_token,
    device: await signEntry(claim.signer ?? own.device.privateKey, hello), account: await loginCode(held, key, ticket, await keyId(accountKey)),
  });
}
const publicKeyOf = (client, sub) => { const { person } = client.people.get(sub); return person.keys.get(person.keyId).publicKey; };

given('logging in with someone else’s account key changes nothing for them', async (w) => {
  const a = await w.join('fulano');
  const b = await w.join('mengana', a);
  await a.send(b.me.sub, 'before');
  const thief = w.device(a.keys);
  await thief.start();
  const account = publicKeyOf(b, a.me.sub);
  await assert.rejects(loginWith(w, thief, 'sultana', { account }), /Login refused/);
  await loginWith(w, thief, 'sultana');
  assert.equal(w.sql.exec('SELECT sub FROM keys WHERE key_id = ?', a.me.keyId)[0].sub, a.me.sub);
  a.stop();
  const again = w.device(a.keys, a.store);
  assert.equal(await again.start(), 'ready');
  const phone = w.device(a.keys);
  await phone.start();
  assert.equal(await w.login(phone, 'fulano'), 'open');
  assert.equal(await phone.open(), 'ready');
  assert.equal((await phone.everything(b.me.sub))[0].content.text, 'before');
});

given('nor does logging in with someone else’s device key', async (w) => {
  const a = await w.join('fulano');
  const thief = w.device(a.keys);
  await thief.start();
  const device = JSON.parse(w.sql.exec('SELECT public_key FROM devices WHERE sub = ?', a.me.sub)[0].public_key);
  await assert.rejects(loginWith(w, thief, 'sultana', { device }), /Login refused/);
  a.stop();
  const again = w.device(a.keys, a.store);
  assert.equal(await again.start(), 'ready');
  assert.equal(again.me.handle, 'fulano');
});

given('one key is not good for two accounts, even with its private half', async (w) => {
  const a = await w.join('fulano');
  const [device, account] = [await makeDeviceKey(), await makeAccountKey()];
  const keys = { device: device.publicKey, signer: device.privateKey, account: account.publicKey, held: account.privateJwk };
  const one = w.device(a.keys);
  await one.start();
  await loginWith(w, one, 'sultana', keys);
  const two = w.device(a.keys);
  await two.start();
  await assert.rejects(loginWith(w, two, 'zutano', keys), /Login refused/);
  await assert.rejects(loginWith(w, two, 'zutano', { ...keys, device: undefined, signer: undefined }), /Login refused/);
  await assert.rejects(loginWith(w, two, 'zutano', { ...keys, account: undefined, held: undefined }), /Login refused/);
  assert.deepEqual(w.sql.exec('SELECT handle FROM accounts ORDER BY handle').map((x) => x.handle), ['fulano', 'sultana']);
});

given('nor when starting over with it', async (w) => {
  const a = await w.join('fulano');
  const account = await makeAccountKey();
  const phones = [];
  for (const handle of ['mengana', 'zutano']) {
    await w.join(handle, a);
    const phone = w.device(a.keys);
    await phone.start();
    await loginWith(w, phone, handle, { account: account.publicKey, held: account.privateJwk });
    phones.push(phone);
  }
  await phones[0].ask('startOver');
  await assert.rejects(phones[1].ask('startOver'), /Log in again to start over/);
  assert.equal(w.sql.exec('SELECT * FROM keys WHERE key_id = ?', await keyId(account.publicKey))[0].sub, w.remilia.people.mengana.sub);
});

given('nobody can log in with a key whose private half they do not have, even one nobody uses', async (w) => {
  const thief = w.device();
  await thief.start();
  await assert.rejects(loginWith(w, thief, 'sultana', { account: (await makeAccountKey()).publicKey }), /did not show that the account key/);
  await assert.rejects(loginWith(w, thief, 'sultana', { device: (await makeDeviceKey()).publicKey }), /did not show that its key/);
  assert.equal(w.sql.exec('SELECT * FROM accounts').length, 0);
});

given('the same key written another way is not another key', async (w) => {
  const { publicKey } = await makeAccountKey();
  const letters = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
  const x = publicKey.x.slice(0, -1) + letters[letters.indexOf(publicKey.x.at(-1)) + 1];
  assert.deepEqual(Buffer.from(x, 'base64url'), Buffer.from(publicKey.x, 'base64url'));
  await assert.rejects(keyId({ ...publicKey, x }), /not a key/);
  for (const odd of [{ ...publicKey, x: `${publicKey.x}=` }, { ...publicKey, x: publicKey.x.slice(0, 20) }, { ...publicKey, crv: 'P-384' }, null]) await assert.rejects(keyId(odd));
});

given('if the server says someone else has your contact’s key, whoever RemiliaNET signed it for first keeps it', async (w) => {
  const a = await w.join('fulano');
  const b = await w.join('mengana', a);
  const c = await w.join('zutano', a);
  // What a server without the checks above would have taken: a login of perengano with mengana's key, a second later.
  const { idToken, salt, ticket, accountKey } = JSON.parse(w.sql.exec('SELECT proof FROM keys WHERE sub = ?', b.me.sub)[0].proof);
  assert.ok(idToken && salt && ticket);
  const { publicKey: deviceKey } = await makeDeviceKey();
  const later = { ticket: 't', salt: 's', deviceKey, accountKey };
  const perengano = w.remilia.people.perengano;
  later.idToken = await w.remilia.sign({ aud: 'app', azp: 'app', sub: perengano.sub, nonce: await commitment(later), iat: Math.floor(Date.now() / 1000) + 2, rich_data: JSON.stringify({ userHandle: 'perengano' }) });
  const { members } = c;
  const mine = members.all.get(b.me.sub);
  members.all.set(perengano.sub, { person: { sub: perengano.sub, userId: perengano.userId, handle: 'perengano', keyId: b.me.keyId, keys: [{ keyId: b.me.keyId, proof: later }] }, profile: mine.profile });
  await c.follow(new Set([perengano.sub]));
  await assert.rejects(c.send(perengano.sub, 'hi'), /not this person’s/);
  await c.send(b.me.sub, 'hi');
  await calm();
  assert.equal((await b.chats())[0].with, c.me.sub);
  assert.deepEqual((await c.chats()).map((x) => x.person.handle), ['mengana']);
});

// --- with an app of one's own, in a conversation
const boxWith = (client, sub) => [...client.boxes.values()].find((b) => b.sub === sub);
// Leaves in the box it has with `sub` whatever it wants, locked as it should be.
async function put(client, sub, content, line = client) {
  const { pair, box } = boxWith(client, sub);
  const message = await lockMessage(pair, client.own, { type: 'text', from: client.account.keyId, at: Date.now(), n: 1, k: 1, once: toB64(random(16)), ...content });
  await line.quiet('post', { box, message: { ...message, eraser: await sha256(toB64(random())) }, turn: line.turn });
  await calm();
  return message;
}
const shown = async (client, sub) => (await client.history(sub)).messages.map((m) => `${m.from === client.me.sub ? 'me' : 'them'}: ${m.deleted ? '(deleted)' : m.content.text}`);
const elsewhere = async (w, client, handle) => { const phone = w.device(client.keys); await phone.start(); await w.login(phone, handle); await phone.open(); await phone.talk(); return phone; };

given('nobody puts words in the mouth of whoever they are talking to', async (w) => {
  const a = await w.join('fulano');
  const b = await w.join('mengana', a);
  await a.send(b.me.sub, 'I lend you the bike');
  const heard = [];
  a.addEventListener('message', (e) => heard.push(e));
  await put(b, a.me.sub, { text: 'you can keep it', from: a.account.keyId, n: 2, k: 2 });
  assert.deepEqual(heard, []);
  for (const client of [a, await elsewhere(w, a, 'fulano')]) {
    assert.deepEqual(await shown(client, b.me.sub), ['me: I lend you the bike']);
    assert.equal((await client.everything(b.me.sub)).length, 1);
  }
  // Nor does a chat start with that alone.
  const c = await w.join('zutano', a);
  await put(b, c.me.sub, { text: 'I agree', from: c.account.keyId });
  assert.deepEqual(await c.chats(), []);
});

given('nobody changes what they already said: all they do is delete it', async (w) => {
  const a = await w.join('fulano');
  const b = await w.join('mengana', a);
  const { id, once, at } = await b.send(a.me.sub, 'I will give it back on monday');
  await calm();
  const { pair, box } = boxWith(b, a.me.sub);
  const { data } = await lockMessage(pair, b.own, { type: 'text', text: 'I never said when', from: b.account.keyId, at, n: 1, k: 1, once }, id);
  await b.quiet('erase', { box, id, code: await b.own.eraser(once), data });
  await calm();
  for (const client of [a, await elsewhere(w, a, 'fulano')]) assert.deepEqual(await shown(client, b.me.sub), ['them: (deleted)']);
  // Deleting it for real still works.
  const other = await b.send(a.me.sub, 'oops');
  await b.erase(a.me.sub, other.id);
  await calm();
  assert.equal((await shown(a, b.me.sub)).at(-1), 'them: (deleted)');
});

given('an answer to something that is not a message is only a message', async (w) => {
  const a = await w.join('fulano');
  const b = await w.join('mengana', a);
  const bad = ['"]*', '', 7, null, { a: 1 }, 'x'.repeat(5000)];
  for (const [i, to] of bad.entries()) await put(b, a.me.sub, { text: `n${i}`, to, n: i + 1, k: i + 1 });
  const { messages } = await a.history(b.me.sub);
  assert.deepEqual(messages.map((m) => [m.content.text, 'to' in m.content]), bad.map((_, i) => [`n${i}`, false]));
});

// The most anyone can do is say that they had not seen what came after their own last message.
given('nobody slips a message in before one of their own', async (w) => {
  const a = await w.join('fulano');
  const b = await w.join('mengana', a);
  await b.send(a.me.sub, 'one');
  await calm();
  await a.send(b.me.sub, 'two');
  await calm();
  await b.send(a.me.sub, 'three');
  await calm();
  await put(b, a.me.sub, { text: 'I did tell you it was broken', at: Date.now() - 3 * 86_400_000 });
  for (const client of [a, await elsewhere(w, a, 'fulano')]) {
    const { messages } = await client.history(b.me.sub);
    assert.deepEqual(messages.map((m) => m.content.text), ['one', 'two', 'three', 'I did tell you it was broken']);
    assert.ok(messages[3].when >= messages[2].when);
  }
});

given('nor by leaving room for it from the start', async (w) => {
  const a = await w.join('fulano');
  const b = await w.join('mengana', a);
  await put(b, a.me.sub, { text: 'hi', n: 2, k: 2 });
  assert.equal((await a.history(b.me.sub)).messages[0].missing, true);
  await a.send(b.me.sub, 'hello');
  await calm();
  await put(b, a.me.sub, { text: 'I did tell you', n: 1, k: 1 });
  const { messages } = await a.history(b.me.sub);
  assert.deepEqual(messages.map((m) => [m.content.text, !!m.missing]), [['hi', true], ['hello', false], ['I did tell you', false]]);
});

given('what is written with a key that was replaced does not count, once the app knows', async (w) => {
  const a = await w.join('fulano');
  const b = await w.join('mengana', a);
  const c = await w.join('zutano', a);
  await b.send(a.me.sub, 'it is me');
  await calm();
  await a.seen(b.me.sub);
  const away = await elsewhere(w, a, 'fulano');
  away.stop();
  await b.send(a.me.sub, 'I am going out');      // fulano's other device was off, and this is no less good for it
  await calm();
  // Mengana loses the phone and starts over. Whoever has it still has the old key, and zutano lends them a line.
  const thief = { account: b.account, own: b.own, boxes: new Map(b.boxes) };
  const fresh = w.device(b.keys);
  await fresh.start();
  await w.login(fresh, 'mengana');
  await fresh.startOver();
  await fresh.lock('passkey');
  await fresh.chats();
  await calm(80);
  await c.talk();
  await put(thief, a.me.sub, { text: 'what is your address', n: 3, k: 3 }, c);
  await fresh.send(a.me.sub, 'I got a new phone');
  await calm();
  const all = ['them: it is me', 'them: I am going out', 'them: I got a new phone'];
  assert.deepEqual(await shown(a, b.me.sub), all);
  a.stop();
  const again = w.device(a.keys, a.store);      // today it opens the app again, and leaves it in its book
  await again.start();
  assert.equal((await again.chats())[0].unread, 2);
  assert.deepEqual(await shown(again, b.me.sub), all);
  assert.deepEqual(await shown(await elsewhere(w, a, 'fulano'), b.me.sub), all);
  const back = w.device(a.keys, away.store);      // this one was off meanwhile
  await back.start();
  await back.talk();
  assert.deepEqual(await shown(back, b.me.sub), all);
  assert.deepEqual((await back.history(b.me.sub)).messages.map((m) => !!m.missing), [false, false, true]);      // that something was left out shows
});

given('if two of one’s devices do not agree on how far a replaced key went, the furthest is good', async (w) => {
  const a = await w.join('fulano');
  const b = await w.join('mengana', a);
  for (const [mine, book] of [[1, 3], [3, 1], [undefined, 3], [3, undefined]]) {
    a.known.get(b.me.sub).until = mine && { old: mine };
    const { keys, name, current } = a.known.get(b.me.sub);
    a.book.data.people = { [b.me.sub]: { keys: [...keys], name, current, until: book && { old: book } } };
    a.remember();
    assert.deepEqual(a.known.get(b.me.sub).until, { old: 3 });
  }
});

given('the server cannot use a new key to make old messages go away without it being seen', async (w) => {
  const a = await w.join('fulano');
  const b = await w.join('mengana', a);
  for (const text of ['one', 'two', 'three']) await b.send(a.me.sub, text);
  await calm();
  await a.seen(b.me.sub);
  const { box } = boxWith(a, b.me.sub);
  a.stop();
  await b.send(a.me.sub, 'four');
  const fresh = w.device(b.keys);
  await fresh.start();
  await w.login(fresh, 'mengana');
  await fresh.startOver();
  await fresh.lock('passkey');
  await fresh.chats();
  await fresh.send(a.me.sub, 'five');
  // It says that only one had arrived, until fulano's app knows about the new key.
  let lying = true;
  const open = w.hub.open.bind(w.hub);
  w.hub.open = (socket) => { const { send } = socket; socket.send = (text) => { const said = JSON.parse(text); if (lying && said.ok?.boxes?.[box]) said.ok.boxes[box] = 1; send(JSON.stringify(said)); }; open(socket); };
  const there = w.device(a.keys, a.store);
  await there.start();
  await there.chats();
  there.stop();
  lying = false;
  for (const client of [w.device(a.keys, a.store), await elsewhere(w, a, 'fulano')]) {
    if (!client.me) await client.start();
    const { messages } = await client.history(b.me.sub);
    assert.deepEqual(messages.map((m) => [m.content.text, !!m.missing]), [['one', false], ['two', false], ['three', false], ['five', true]]);
  }
});

given('a permit is good once, however it is written', async (w) => {
  const a = await w.join('fulano');
  const { list: [permit] } = await a.restock();
  const letters = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
  const same = [permit.token, `${permit.token}=`, ` ${permit.token}`, permit.token.slice(0, -1) + letters[letters.indexOf(permit.token.at(-1)) + 1]];
  const { jwk } = await w.hub.seal('talk');
  let entered = 0;
  for (const token of same) {
    assert.ok(await checkPermit(jwk.n, { ...permit, token }));
    const line = a.line();
    await line.ask('permit', { kind: 'talk', ...permit, token }).then(() => { entered++; }, (error) => assert.match(error.message, /was used/));
    line.close();
  }
  assert.equal(entered, 1);
});

// --- a server that was changed to find out whose is each line without a name
// Changes what the server answers to one person's requests for the list of people.
function lieTo(w, who, change) {
  const open = w.hub.open.bind(w.hub);
  w.hub.open = (socket) => {
    const send = socket.send;
    socket.send = (text) => { const said = JSON.parse(text); if (said.ok?.people && w.hub.sockets.get(socket)?.sub === who) change(said.ok); send(JSON.stringify(said)); };
    open(socket);
  };
}
const marks = {
  'a number of its own for the list': (list) => { list.turn += 1000; },
  'a list with someone made up': (list) => { list.people.push({ person: { sub: 'nobody', userId: 7, handle: 'nobody', keyId: 'x', keys: [] }, profile: {} }); list.here.push('nobody'); },
  'a list with someone missing': (list) => { const gone = '00000000-0000-4000-8000-000000000002'; list.people = list.people.filter((p) => p.person.sub !== gone); list.here = list.here.filter((s) => s !== gone); },
};
for (const [name, change] of Object.entries(marks)) given(`the app does not go on if the server gives someone ${name}`, async (w) => {
  const a = await w.join('fulano');
  const b = await w.join('mengana', a);
  await w.join('zutano', a);
  b.stop();
  lieTo(w, b.me.sub, change);
  const again = w.device(b.keys, b.store);
  await again.start();
  b.store.map.delete('members');
  await assert.rejects(again.chats(), /same list of people. Nothing was sent/);
  assert.equal([...w.hub.sockets.values()].filter((s) => s.permit && s.hears).length, 2);      // the other two
  await a.chats();
});
given('nor if it starts to do it later, when a message is about to go', async (w) => {
  const a = await w.join('fulano');
  const b = await w.join('mengana', a);
  b.members.turn += 1000;
  b.turn += 1000;
  const receive = w.hub.receive.bind(w.hub);
  const sent = [];
  w.hub.receive = (socket, text) => { if (JSON.parse(text).ask === 'post') sent.push(JSON.parse(text).turn); return receive(socket, text); };
  await b.send(a.me.sub, 'hi');
  assert.deepEqual(sent, [w.hub.turn()]);
});
given('nobody asks for the box of someone RemiliaNET did not sign for, even if everyone has them in the list', async (w) => {
  const a = await w.join('fulano');
  const b = await w.join('mengana', a);
  const made = await makeAccountKey();
  const id = await keyId(made.publicKey);
  const proof = { idToken: `${toB64(new TextEncoder().encode('{"kid":"nobody"}'))}.e30.x`, ticket: 't', salt: 's', deviceKey: made.publicKey, accountKey: made.publicKey };
  w.sql.exec(`INSERT INTO accounts (sub, user_id, handle, status, key_id, vault, profile) VALUES ('made-up', 7, 'madeup', 'in', ?, '{}', '{}')`, id);
  w.sql.exec('INSERT INTO keys VALUES (?, ?, ?, ?)', id, 'made-up', JSON.stringify(proof), 1);
  w.hub.changed('made-up');
  await calm(80);
  const held = await holdAccountKey(made.privateJwk);
  for (const client of [a, b]) {
    await client.chats();
    assert.deepEqual(client.unsettled(), ['made-up']);
    const { box } = await pairOf(held, client.me.publicKey, [['made-up', id], [client.me.sub, client.me.keyId]]);
    assert.ok(![...w.hub.sockets.values()].some((s) => s.hears?.includes(box)));
    await assert.rejects(client.send('made-up', 'hi'), /Could not check/);
  }
  await a.send(b.me.sub, 'the rest works');
});

// --- the rest
given('a new backup key leaves the one before with nothing to open', async (w) => {
  const a = await w.join('fulano');
  const first = await a.addBackupKey();
  const before = await a.ask('vault');
  const second = await a.addBackupKey();
  const now = await a.ask('vault');
  const old = await openBox(before.boxes.find((b) => b.kind === 'backup'), backupSecret(first));
  await assert.rejects(openVault(old, now.sealed), /does not open/);
  for (const typed of [second, undefined]) {
    const phone = w.device(a.keys);
    await phone.start();
    await w.login(phone, 'fulano');
    if (typed) await assert.rejects(phone.open(first), /not the backup key/);
    assert.equal(await phone.open(typed), 'ready');
  }
  await assert.rejects(a.ask('relock', { vault: now, was: before.sealed.iv }), /changed meanwhile/);
});

test('a key for permits that would never end is refused at once', async () => {
  for (const n of [new Uint8Array(256), new Uint8Array(256).fill(255, 255), new Uint8Array(1024).fill(255), new Uint8Array(256).fill(254)]) await assert.rejects(cover(toB64(n)), /not a key to sign with/);
});

given('a line that sends nonsense is closed, and nothing else happens', async (w) => {
  const a = await w.join('fulano');
  for (const text of ['null', '7', '"x"', '[]', '{', '']) await new Promise((ok) => { const s = new WebSocket(a.config.SERVER); s.onopen = () => s.send(text); s.onclose = ok; });
  assert.equal((await a.ask('devices')).length, 1);
});

// Changes what the server answers on the lines of one person.
function tamper(w, who, change) {
  const open = w.hub.open.bind(w.hub);
  w.hub.open = (socket) => {
    const send = socket.send;
    socket.send = (text) => { const said = JSON.parse(text); if (said.ok && w.hub.sockets.get(socket)?.sub === who) change(said.ok); send(JSON.stringify(said)); };
    open(socket);
  };
}

given('the server cannot tell someone that they are someone else', async (w) => {
  const a = await w.join('fulano');
  await w.join('mengana', a);
  const { sub } = a.me;
  a.stop();
  tamper(w, sub, (ok) => { if (ok.sub === sub && ok.handle) ok.sub = w.remilia.people.sultana.sub; });
  const again = w.device(a.keys, a.store);
  await again.start();
  await assert.rejects(again.chats(), /server says you are someone else/);
  assert.equal([...w.hub.sockets.values()].filter((s) => s.hears?.length).length, 1);      // only mengana's
});

given('nor hand one person a permit of another kind, to know them by it', async (w) => {
  const a = await w.join('fulano');
  const b = await w.join('mengana', a);
  const [receive, account] = [w.hub.receive.bind(w.hub), w.hub.account];
  const shownKinds = [];
  w.hub.receive = async (socket, text) => {
    const said = JSON.parse(text);
    if (said.ask === 'permit') shownKinds.push(said.kind);
    if (said.ask !== 'permits' || w.hub.sockets.get(socket)?.sub !== b.me.sub) return receive(socket, text);
    w.hub.account = (sub) => ({ ...account.call(w.hub, sub), status: 'removed' });
    try { return await receive(socket, text); } finally { w.hub.account = account; }
  };
  b.stop();
  await b.store.delete('permits');
  const again = w.device(b.keys, b.store);
  await again.start();
  await assert.rejects(again.chats(), /server’s permits/);
  assert.ok(!shownKinds.includes('read'));
});

given('a message the server keeps twice is shown once, and stays deleted', async (w) => {
  const a = await w.join('fulano');
  const b = await w.join('mengana', a);
  await a.send(b.me.sub, 'hi', 'ONCE');
  const [{ eraser }] = w.sql.exec('SELECT eraser FROM boxes');
  w.sql.exec(`UPDATE boxes SET eraser = 'another'`);      // so that the retry is taken for a new one
  await a.send(b.me.sub, 'hi', 'ONCE');
  w.sql.exec(`UPDATE boxes SET eraser = 'a third' WHERE seq = 2`);
  w.sql.exec('UPDATE boxes SET eraser = ? WHERE seq = 1', eraser);      // the first one is the one that can be erased
  await calm();
  assert.equal(w.sql.exec('SELECT * FROM boxes').length, 2);
  for (const [who, other] of [[a, b], [b, a]]) assert.equal((await who.everything(other.me.sub)).length, 1);
  await a.erase(b.me.sub, (await a.everything(b.me.sub))[0].id);
  await calm();
  assert.deepEqual(await shown(b, a.me.sub), ['them: (deleted)']);
});

given('a huge number does not pin a message to the bottom', async (w) => {
  const a = await w.join('fulano');
  const b = await w.join('mengana', a);
  await a.send(b.me.sub, 'one');
  await calm();
  await put(b, a.me.sub, { text: 'stuck', n: 2 ** 52, k: 1 });
  await a.send(b.me.sub, 'later');
  await calm();
  assert.deepEqual(await shown(a, b.me.sub), ['me: one', 'them: stuck', 'me: later']);
});

given('changing how one looks all the time does not stop the others', async (w) => {
  const a = await w.join('fulano');
  const b = await w.join('mengana', a);
  const before = w.hub.turn();
  for (let i = 0; i < 20; i++) await b.ask('looks', { user: { displayName: `n${i}` } });
  assert.ok(w.hub.turn() - before <= 4, `${w.hub.turn() - before} turns`);
  await a.send(b.me.sub, 'still here');
});

given('if the list of people stops being good, sending says why', async (w) => {
  let lying = false;
  tamper(w, w.remilia.people.fulano.sub, (ok) => { if (lying && ok.people) ok.turn += 1000; });
  const a = await w.join('fulano');
  const b = await w.join('mengana', a);
  await a.send(b.me.sub, 'one');
  lying = true;
  w.hub.changed('made-up');
  await calm(200);
  await assert.rejects(a.send(b.me.sub, 'two'), /same list of people/);
});
