// The rule: whoever runs RemiTalk must not be able to read anyone's messages, nor to look up who talks to whom, or when.
//
// First, people write marked words. Then everything the server ever had is searched for them: the database file, every byte
// that crossed the network in both directions, and whatever was printed.
// Then an accuser gets the same things, with each line to the server apart, and tries to say who talked to whom and when.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fromB64, sha256, toText } from '../bytes.js';
import { checkPermit, cover, uncover } from '../permits.js';
import { world } from './helpers.mjs';

const MARKS = ['zanahoria-violeta', 'MURCIELAGO 77', '私信秘密'];
// How a word could be hiding: as it is, or in the usual encodings, at any alignment.
function disguises(word) {
  const bytes = Buffer.from(word);
  const found = [word, JSON.stringify(word).slice(1, -1), encodeURIComponent(word), bytes.toString('hex'), Buffer.from(word, 'utf16le').toString('latin1')];
  for (let shift = 0; shift < 3; shift++) {
    const b64 = Buffer.concat([Buffer.alloc(shift), bytes]).toString('base64').slice(shift ? shift + 1 : 0).replace(/=+$/, '').slice(0, -1);
    found.push(b64, b64.replace(/\+/g, '-').replace(/\//g, '_'));
  }
  return found;
}
const search = (places, words) => Object.entries(places).flatMap(([place, content]) => words.flatMap((word) => disguises(word).filter((d) => content.includes(d)).map((d) => `${word} in ${place} as ${d}`)));

test('nothing the server had contains a message or a key', async () => {
  const folder = await mkdtemp(join(tmpdir(), 'remitalk-rule-'));
  const printed = [];
  const print = {};
  for (const name of ['log', 'info', 'warn', 'error', 'debug']) { print[name] = console[name]; console[name] = (...a) => printed.push(a.join(' ')); }
  const w = await world({ file: join(folder, 'db'), watch: true });
  let secrets;
  try {
    const a = await w.join('fulano');
    const b = await w.join('mengana', a);
    const backup = await a.addBackupKey();
    const { sub } = (await a.find('mengana')).person;
    for (const word of MARKS) { await a.send(sub, `hey ${word}`); await b.send(a.me.sub, `${word}, really?`); }
    const { id } = await a.send(sub, `${MARKS[0]} deleted`);
    await a.erase(sub, id);
    // The same in a group, with its name, what it is about, and what its admin signs with.
    b.isFriend = () => true;
    const films = await a.makeGroup({ name: `films ${MARKS[0]}`, subs: [sub] });
    await a.editGroup(films, { bio: MARKS[2] });
    for (let i = 0; i < 5; i++) { await calm(20); await a.groups.idle(); await b.groups.idle(); }
    for (const word of MARKS) { await a.send(films, `all: ${word}`); await b.send(films, `${word}!`); }
    const { id: gone } = await b.send(films, `${MARKS[1]} deleted`);
    await b.erase(films, gone);
    await calm();
    const phone = w.device(a.keys);
    await phone.start();
    await w.login(phone, 'fulano');
    await phone.open();
    assert.equal((await phone.everything(films)).filter((m) => m.content?.text).length, 6);
    const { room, slip } = phone.groups.all.get(films);
    assert.equal((await phone.everything(sub)).filter((m) => m.content).length, 6);   // they were really written, and really read
    const vault = await a.ask('vault');
    const vaultKey = await a.vaultKey(vault);
    const { openVault } = await import('../vault.js');
    secrets = [room.secret, slip.data.sign.d, films.slice(2), backup, backup.replace('REMITALK-', '').replaceAll('-', ''), (await openVault(vaultKey, vault.sealed)).d, Buffer.from(vaultKey).toString('base64url'), ...[...a.keys.secrets.values(), ...b.keys.secrets.values()].map((s) => Buffer.from(s).toString('base64url'))];
    assert.deepEqual(w.errors, []);
  } finally {
    w.end();
    w.sql.db.close();
    Object.assign(console, print);
  }
  const places = { 'what was printed': printed.join('\n'), 'the network': w.log.join('\n') };
  for (const file of await readdir(folder)) places[`the file ${file}`] = (await readFile(join(folder, file))).toString('latin1') + (await readFile(join(folder, file))).toString('utf8');
  await rm(folder, { recursive: true });
  assert.ok(places['the network'].length > 10_000 && places['the file db'].length > 10_000, 'the search looked at something');
  assert.deepEqual(search(places, MARKS), []);
  assert.deepEqual(secrets.filter((s) => Object.values(places).some((p) => p.includes(s))), []);
});

test('the search does find words when they are there', () => {
  for (const word of MARKS) {
    for (const hidden of [`x ${word} y`, Buffer.from(`ab${word}cd`).toString('base64'), Buffer.from(`a${word}`).toString('base64url'), Buffer.from(word).toString('hex')]) assert.notDeepEqual(search({ here: hidden }, [word]), [], hidden);
  }
});

test('the server’s code does not even load what opens messages or vaults', async () => {
  const code = await readFile(new URL('../server/hub.js', import.meta.url), 'utf8');
  assert.doesNotMatch(code, /openMessage|lockMessage|sharedKey|openVault|openBox|vault\.js|console\./);
});

// --- who talked to whom, and when
const calm = (ms = 40) => new Promise((ok) => setTimeout(ok, ms));
const PERSONAL = ['accounts', 'keys', 'names', 'devices', 'offers', 'tickets'];
const dump = (w) => Object.fromEntries(w.hub.rows(`SELECT name FROM sqlite_master WHERE type = 'table'`).map(({ name }) => [name, w.hub.rows(`SELECT * FROM ${name}`).map((row) => ({ ...row }))]));

// Every piece of text inside something, however deep: JSON inside JSON, and what a signed token says.
function pieces(thing, found = new Set()) {
  if (typeof thing === 'number') found.add(String(thing));
  if (typeof thing === 'string' && !found.has(thing)) {
    found.add(thing);
    if (/^[[{]/.test(thing)) try { pieces(JSON.parse(thing), found); } catch { /* it was not JSON */ }
    if (/^[\w-]+\.[\w-]+\.[\w-]+$/.test(thing)) for (const part of thing.split('.').slice(0, 2)) try { pieces(toText(fromB64(part)), found); } catch { /* it was not a token */ }
  }
  if (thing && typeof thing === 'object') for (const [key, value] of Object.entries(thing)) { if (!Array.isArray(thing)) found.add(key); pieces(value, found); }
  return found;
}

// Returns { who: [[sub, sub], ...], when: [reason, ...], whose: [sub, ...] }: that last one, of the locked notes.
// before, after: the whole database, when they started talking and at the end. lines: everything each line carried.
async function accuse({ before, after, lines, from, to, rowids }) {
  const [who, when] = [new Map(), []];
  const blame = (people, how) => { const two = [...new Set(people)].sort(); if (two.length === 2) who.set(two.join('|'), [...(who.get(two.join('|')) ?? []), how]); };

  // Which lines say whose they are, and whose is each piece of text: what is in a person's rows, or only on their lines.
  const heard = lines.map(({ said }) => ({ said, name: said.map((m) => JSON.parse(m.text)).map((m) => m.ok?.me?.sub ?? m.ok?.sub).find((sub) => typeof sub === 'string') }));
  const [named, unnamed] = [heard.filter((l) => l.name), heard.filter((l) => !l.name)];
  const owner = new Map();
  for (const table of PERSONAL) for (const row of after[table] ?? []) if (row.sub) for (const piece of pieces(row)) owner.set(piece, owner.has(piece) && owner.get(piece) !== row.sub ? null : row.sub);
  const only = new Map();
  for (const { name, said } of named) for (const { text } of said) for (const piece of pieces(JSON.parse(text))) if (!owner.has(piece)) only.set(piece, only.has(piece) && only.get(piece) !== name ? null : name);
  for (const [piece, name] of only) owner.set(piece, name);
  // Each piece as it is, and hashed, whole and cut.
  const trace = new Map();
  for (const [piece, sub] of owner) if (sub && piece.length >= 7) for (const form of [piece, await sha256(piece)]) for (const cut of [form, form.slice(0, 22)]) if (cut.length >= 7) trace.set(cut, sub);
  const traced = (thing) => [...pieces(thing)].map((piece) => trace.get(piece)).filter(Boolean);

  // Addresses that can be worked out from who the two are.
  const everyone = after.accounts;
  for (const a of everyone) for (const b of everyone) if (a.sub < b.sub) for (const what of ['sub', 'user_id', 'handle', 'key_id']) for (const start of ['', 'chat|', 'box|', 'message|', 'remitalk/v1/chat|', 'remitalk/v2/box|']) for (const join of ['|', ':', ',', '']) for (const two of [[a, b], [b, a]]) {
    const guess = await sha256(start + two.map((x) => x[what]).join(join));
    for (const box of new Set(after.boxes.map((m) => m.box))) if (guess.startsWith(box)) blame([a.sub, b.sub], 'the address of the box comes out of who they are');
  }
  // Whose is each line without a name, and what boxes it uses.
  const boxes = [...new Set(after.boxes.map((m) => m.box))];
  const users = new Map(boxes.map((box) => [box, []]));
  const whose = after.slips.flatMap((slip) => traced(slip));
  for (const { said } of unnamed) {
    const people = new Set(said.flatMap((m) => traced(m.text)));
    for (const box of boxes) if (said.some((m) => m.text.includes(box))) users.get(box).push(...people);
    for (const { address } of after.slips) if (said.some((m) => m.text.includes(address))) whose.push(...people);
    for (const { up, text } of said) if (up) { const { ask, to: list } = JSON.parse(text); if (ask === 'listen' && String(list) !== String([...list].sort())) who.set('whoever is in that place of the list', ['the order of what a line listens to']); }
  }
  // Whatever sits next to a box in any table without names.
  for (const [table, rows] of Object.entries(after)) if (!PERSONAL.includes(table)) for (const row of rows) for (const box of boxes) if (pieces(row).has(box)) users.get(box).push(...traced(row));
  for (const [box, people] of users) blame(people, `the box ${box}`);
  // Someone who says who they are, asking about someone else.
  for (const { name, said } of named) for (const { up, text } of said) if (up) for (const other of traced(text)) if (other !== name && !/"ask":"(approve|remove)"/.test(text)) blame([name, other], 'one asked about the other');

  // When: a time written next to messages, rows numbered as they came, or anything with a name that moves while they talk.
  const near = (x) => [1, 1000, 1 / 1000].some((unit) => x * unit > from - 86_400_000 && x * unit < to + 86_400_000);
  for (const [table, rows] of Object.entries(after)) if (!PERSONAL.includes(table)) for (const row of rows) for (const piece of pieces(row)) if (/^\d{9,17}(\.\d+)?$/.test(piece) ? near(Number(piece)) : /^\d{4}-\d\d-\d\d/.test(piece)) when.push(`${table} has a time`);
  for (const table of PERSONAL) if (JSON.stringify(before[table]) !== JSON.stringify(after[table])) when.push(`${table} changed while they talked`);
  for (const { said } of named) if (said.some((m) => m.at > from && m.at < to)) when.push('a line with a name was in use while they talked');
  for (const table of rowids) when.push(`${table} has its rows numbered`);
  return { who: [...who].map(([two, how]) => ({ who: two.split('|'), how: how[0] })), when: [...new Set(when)], whose: [...new Set(whose)] };
}
// What it could say of a group: which of its lines or rows have someone's name next to its box, its bell or its notes.
async function accuseGroup({ before, after, lines, from, to, rowids }, rooms) {
  const { when, whose, who } = await accuse({ before, after, lines, from, to, rowids });
  const heard = lines.map(({ said }) => ({ said, name: said.map((m) => JSON.parse(m.text)).map((m) => m.ok?.me?.sub ?? m.ok?.sub).find((sub) => typeof sub === 'string') }));
  const names = after.accounts.flatMap((a) => [a.sub, a.handle, a.key_id]);
  const near = heard.filter(({ said }) => said.some((m) => rooms.some((room) => m.text.includes(room.box))));
  const told = near.flatMap(({ said, name }) => [...(name ? [name] : []), ...names.filter((n) => said.some((m) => m.text.includes(n)))]);
  const written = Object.entries(after).filter(([table]) => PERSONAL.includes(table)).filter(([, rows]) => rooms.some((room) => JSON.stringify(rows).includes(room.box))).map(([table]) => table);
  return { who, when, whose, told: [...new Set(told)], written, lines: near.length };
}

// Four people here, all with notices. Two of them talk, on three devices. `wrong` puts back something that should not be.
async function talk(wrong = async () => {}) {
  const w = await world({ watch: true });
  try {
    const a = await w.join('fulano');
    const others = [];
    for (const handle of ['zutano', 'mengana', 'perengano']) others.push(await w.join(handle, a));
    const [, b] = others;
    const phone = w.device(a.keys);
    await phone.start();
    await w.login(phone, 'fulano');
    await phone.open();
    await wrong(w, a, b, phone);
    const all = [a, phone, ...others];
    for (const [i, one] of all.entries()) { one.stop(); await calm(5); await one.start(); await one.chats(); await one.notify(JSON.stringify({ endpoint: `https://web.push.apple.com/device-${i}`, p256dh: 'B'.repeat(87), auth: 'a'.repeat(22) })); }
    await calm(100);
    const [before, from] = [dump(w), Date.now()];
    await calm(5);
    const [toA, toB] = [a.me.sub, (await a.find('mengana')).person.sub];
    await a.typing(toB);
    await a.send(toB, 'did you see it');
    await b.watching(false);
    await b.typing(toA);
    await b.send(toA, 'four of them');
    await phone.send(toB, 'four??');
    const { id } = await b.send(toA, 'not that');
    await b.erase(toA, id);
    await calm();
    for (const [one, other] of [[a, toB], [phone, toB], [b, toA]]) { assert.equal((await one.history(other)).messages.length, 4); await one.seen(other); }
    await a.send(toB, 'now i do');
    await calm();
    const to = Date.now();
    const after = dump(w);
    const rowids = Object.keys(after).filter((table) => !PERSONAL.includes(table) && !['state', 'seals'].includes(table)).filter((table) => { try { w.hub.rows(`SELECT rowid FROM ${table}`); return true; } catch { return false; } });
    assert.deepEqual(w.errors, []);
    assert.equal(after.boxes.length, 5);
    assert.ok(w.pushed.length > 0 && after.bells.length === all.length * 3 * 2, `${after.bells.length} bells`);
    // What goes in a push, before it is locked: a bell, which is in the database too, and a number.
    for (const one of w.said) { assert.deepEqual(Object.keys(one), ['bell', 'n']); assert.ok(after.bells.some(({ bell }) => bell === one.bell) && Number.isSafeInteger(one.n)); }
    return { ...(await accuse({ before, after, lines: w.lines, from, to, rowids })), pair: [toA, toB].sort(), lines: w.lines };
  } finally { w.end(); }
}

// Three of four are in a group, on four devices.
async function crowd(wrong = async () => {}) {
  const w = await world({ watch: true });
  try {
    const a = await w.join('fulano');
    const others = [];
    for (const handle of ['zutano', 'mengana', 'perengano']) others.push(await w.join(handle, a));
    const [out, b, c] = others;
    const phone = w.device(a.keys);
    await phone.start();
    await w.login(phone, 'fulano');
    await phone.open();
    const all = [a, phone, ...others];
    await wrong(w, all);
    for (const one of all) { one.isFriend = () => true; one.stop(); await calm(5); await one.start(); await one.chats(); }
    const settle = async () => { for (let i = 0; i < 6; i++) { await calm(20); for (const one of all) await one.groups.idle(); } };
    await settle();
    const [before, from] = [dump(w), Date.now()];
    await calm(5);
    const id = await a.makeGroup({ name: 'x', subs: [b.me.sub, c.me.sub] });
    await settle();
    await a.typing(id);
    await a.send(id, 'one');
    await b.typing(id);
    await b.send(id, 'two');
    await phone.send(id, 'three');
    await a.addToGroup(id, [out.me.sub]);
    await settle();
    await a.takeOut(id, c.me.sub);
    await b.leaveGroup(id);
    await settle();
    for (const one of [a, phone, out]) { assert.equal((await one.groupOf(id)).members.length, 2); await one.seen(id); }
    const [to, after] = [Date.now(), dump(w)];
    const rowids = Object.keys(after).filter((table) => !PERSONAL.includes(table) && !['state', 'seals'].includes(table)).filter((table) => { try { w.hub.rows(`SELECT rowid FROM ${table}`); return true; } catch { return false; } });
    assert.deepEqual(w.errors, []);
    return await accuseGroup({ before, after, lines: w.lines, from, to, rowids }, [a.groups.all.get(id).room]);
  } finally { w.end(); }
}
test('nor who is in a group, who made it, who came in or left, or when', async () => {
  const { lines, ...found } = await crowd();
  assert.ok(lines >= 5, 'the accuser had something to look at');
  assert.deepEqual(found, { who: [], when: [], whose: [], told: [], written: [] });
});
test('and it would be noticed if a group went on the line with a name, or its writer were said', async () => {
  const named = await crowd(async (w, all) => { for (const one of all) { const make = one.makeGroup.bind(one); one.makeGroup = async (what) => { const id = await make(what); await one.ask('devices', { box: one.groups.all.get(id).room.box }); return id; }; } });
  assert.notDeepEqual(named.told, []);
  const signed = await crowd(async (w, all) => { for (const client of all) saying(client, { sender: client.me.sub }); });
  assert.notDeepEqual(signed.told, []);
});

test('nobody can say who talked to whom, or when, with everything the server had', async () => {
  const { who, when, whose, lines } = await talk();
  assert.ok(lines.length > 15, 'the accuser had something to look at');
  assert.deepEqual({ who, when, whose }, { who: [], when: [], whose: [] });
});

// Each device leaves its name and the day in its person's locked notes. Two people open the app on three devices, for three days.
// Returns what the server could know about that: { found, moved, whose }.
async function days(wrong = async () => {}) {
  const w = await world({ watch: true });
  const { now } = Date;
  try {
    const a = await w.join('fulano');
    const b = await w.join('mengana', a);
    const phone = w.device(a.keys);
    await phone.start();
    await w.login(phone, 'fulano');
    await phone.open();
    const all = [a, b, phone];
    for (const [i, one] of all.entries()) one.deviceName = `${MARKS[0]} ${i}`;
    await wrong(w, all);
    const [moved, marks, from] = [new Set(), [MARKS[0]], now()];
    let before = dump(w);
    for (let day = 1; day <= 3; day++) {
      Date.now = () => now() + day * 86_400_000;
      for (const one of all) { one.stop(); await calm(5); await one.start(); await one.chats(); }
      await calm();
      const after = dump(w);
      for (const table of Object.keys(after)) if (JSON.stringify(before[table]) !== JSON.stringify(after[table])) moved.add(table);
      before = after;
      marks.push(a.book.data.devices[(await a.store.get('device')).id].day);
    }
    assert.deepEqual((await a.devices()).map((d) => [d.name, d.day]).sort(), [0, 2].map((i) => [`${MARKS[0]} ${i}`, marks.at(-1)]));      // they do know
    assert.equal(new Set(marks).size, 4);
    assert.deepEqual(w.errors, []);
    const { whose } = await accuse({ before, after: before, lines: w.lines, from, to: from, rowids: [] });
    return { found: search({ 'the network': w.log.join('\n'), 'the database': JSON.stringify(before) }, marks), moved: [...moved].sort(), whose };
  } finally { Date.now = now; w.end(); }
}
test('what a device is, and the day it was used, says nothing to the server', async () => {
  const { found, moved, whose } = await days();
  assert.deepEqual({ found, whose }, { found: [], whose: [] });
  assert.deepEqual(moved.filter((table) => PERSONAL.includes(table)), []);      // nothing with a name moves when the app is opened
  assert.ok(moved.includes('slips'));
});
test('and it would be noticed if it did', async () => {
  const told = await days(async (w, all) => { for (const one of all) { const chats = one.chats.bind(one); one.chats = async () => { const list = await chats(); await one.ask('devices', { day: one.book.data.devices[(await one.store.get('device')).id].day }); return list; }; } });
  assert.notDeepEqual(told.found, []);
  const kept = await days(async (w) => { const receive = w.hub.receive.bind(w.hub); w.hub.receive = async (socket, text) => { await receive(socket, text); const { sub } = w.hub.sockets.get(socket) ?? {}; if (sub && JSON.parse(text).ask === 'enter') w.sql.exec('UPDATE accounts SET asked_at = ? WHERE sub = ?', Date.now(), sub); }; });
  assert.ok(kept.moved.includes('accounts'));
  const signed = await days(async (w, all) => { for (const one of all) { await one.talk(); one.own.address = async (what) => (await sha256(what === 'book' ? one.me.sub : `${one.me.sub}${what}`)).slice(0, 22); } });
  assert.ok(signed.whose.length > 0);
});

// Each of these is a way of getting it wrong, and the accuser has to notice.
const after = (w, what, run) => { const receive = w.hub.receive.bind(w.hub); w.hub.receive = async (socket, text) => { await receive(socket, text); const said = JSON.parse(text); if (said.ask === what) run(said, w.hub.sockets.get(socket)); }; };
const saying = (client, more) => { const quiet = client.quiet.bind(client); client.quiet = (ask, data) => quiet(ask, ask === 'post' ? { ...data, ...more } : data); };
const mistakes = {
  'the server writes down who sent each message': ['who', async (w, a, b, phone) => {
    for (const client of [a, b, phone]) saying(client, { sender: client.me.sub });
    w.sql.exec('CREATE TABLE sides (box TEXT, sender TEXT, PRIMARY KEY (box, sender)) WITHOUT ROWID');
    after(w, 'post', ({ box, sender }) => { if (sender) w.sql.exec('INSERT OR IGNORE INTO sides VALUES (?, ?)', box, sender); });
  }],
  'the box is a hash of the two accounts, as it was until December 26': ['who', async (w, a, b, phone) => {
    for (const [client, other] of [[a, b], [b, a], [phone, b]]) { const pair = client.pair.bind(client); client.pair = async (sub, id, key) => ({ ...await pair(sub, id, key), ...(id === other.me.keyId && { box: (await sha256(`chat|${[a.me.sub, b.me.sub].sort().join('|')}`)).slice(0, 22) }) }); }
  }],
  'permits go uncovered': ['who', async (w, a, b) => {
    for (const client of [a, b]) client.restock = async () => {
      const { kind, id, n } = await client.ask('permits');
      const bare = await Promise.all([1, 2, 3].map(() => cover(n, undefined, { r: 1n })));
      const { signed } = await client.ask('permits', { id, covered: bare.map((c) => c.covered) });
      const list = await Promise.all(bare.map((c, i) => uncover(n, c, signed[i])));
      assert.ok(await checkPermit(n, list[0]));      // as good as any other
      await client.store.set('permits', { kind, id, list });
      return { kind, id, list };
    };
    for (const client of [a, b]) await client.store.delete('permits');
  }],
  'the app asks about one person on the line with a name': ['who', async (w, a, b) => { const send = a.send.bind(a); a.send = async (...all) => { await a.ask('people', { since: a.members.turn, about: b.me.sub }); return send(...all); }; }],
  'the lists go in the order of the list of people': ['who', async (w, a) => { a.hearFrom = async function (addresses) { await this.quiet('listen', { to: [...addresses].sort().reverse(), ear: this.ear }); return Object.getPrototypeOf(this).hearFrom.call(this, addresses); }; }],
  'the server writes down the time of each message': ['when', async (w) => { w.sql.exec('CREATE TABLE times (box TEXT, id TEXT, at INTEGER, PRIMARY KEY (box, id)) WITHOUT ROWID'); after(w, 'post', ({ box, message }) => w.sql.exec('INSERT INTO times VALUES (?, ?, ?)', box, message.id, Date.now())); }],
  'the rows are numbered as they come': ['when', async (w) => { w.sql.exec('CREATE TABLE log (box TEXT)'); after(w, 'post', ({ box }) => w.sql.exec('INSERT INTO log VALUES (?)', box)); }],
  'the server writes down when each device was last here': ['when', async (w, a) => { const send = a.send.bind(a); a.send = async (...all) => { await a.ask('devices'); w.sql.exec('UPDATE accounts SET asked_at = ? WHERE sub = ?', Date.now(), a.me.sub); return send(...all); }; }],
};
for (const [name, [what, wrong]] of Object.entries(mistakes)) test(`the accuser notices if ${name}`, async () => {
  const { who, when, pair } = await talk(wrong);
  if (what === 'when') assert.notDeepEqual(when, []);
  else assert.ok(who.some((x) => String(x.who) === String(pair) || x.how.startsWith('the order')), JSON.stringify(who));
});
