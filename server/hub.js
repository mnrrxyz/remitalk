// The server: keeps locked messages and hands them out. It has no way to open one, and it is not told whose they are.
//
// People come in on two lines. On one they say who they are: there the server knows their account, their vault and how many
// devices they have. On the other they say nothing, and show a permit (permits.js): there it keeps boxes of messages, slips and
// bells, each at an address that means nothing to it. No line can be both, and nothing said on one is written down with the
// other. No table with messages, slips or bells has a person or a time in it.
//
// Runs in a Cloudflare Durable Object (server/worker.js) or on a computer (server/node.mjs). It needs `sql.exec(query,
// ...values)`, which returns rows, and sockets with `send`, `close` and `keep`: a session has to outlive this object,
// because Cloudflare puts it to sleep when nobody is writing. It writes no logs.

import { fromB64, must, random, sha256, toB64, utf8 } from '../bytes.js';
import { bellOf, openAddress, slotOf } from '../bells.js';
import { checkEntry, loginCode, makeLoginKey } from '../keys.js';
import { checkPermit, makeSeal, signCovered } from '../permits.js';
import { checkProof, handleOf, hashOfList, keyId } from '../proof.js';

// WITHOUT ROWID: otherwise SQLite numbers the rows as they come, and the numbers would say what happened before what.
const TABLES = `
  CREATE TABLE IF NOT EXISTS accounts (sub TEXT PRIMARY KEY, user_id INTEGER UNIQUE, handle TEXT, status TEXT, asked_at INTEGER, key_id TEXT, vault TEXT, profile TEXT, turn INTEGER DEFAULT 0);
  CREATE TABLE IF NOT EXISTS keys (key_id TEXT PRIMARY KEY, sub TEXT, proof TEXT, at INTEGER);
  CREATE TABLE IF NOT EXISTS names (sub TEXT PRIMARY KEY, proof TEXT, at INTEGER);
  CREATE TABLE IF NOT EXISTS devices (id TEXT PRIMARY KEY, sub TEXT, public_key TEXT);
  CREATE TABLE IF NOT EXISTS offers (device TEXT PRIMARY KEY, key_id TEXT, proof TEXT, until INTEGER);
  CREATE TABLE IF NOT EXISTS tickets (ticket TEXT PRIMARY KEY, secret TEXT, until INTEGER);
  CREATE TABLE IF NOT EXISTS state (name TEXT PRIMARY KEY, value INTEGER);
  CREATE TABLE IF NOT EXISTS seals (kind TEXT PRIMARY KEY, id TEXT, jwk TEXT);
  CREATE TABLE IF NOT EXISTS spent (permit TEXT PRIMARY KEY) WITHOUT ROWID;
  CREATE TABLE IF NOT EXISTS boxes (box TEXT, seq INTEGER, id TEXT, data TEXT, eraser TEXT, PRIMARY KEY (box, seq), UNIQUE (box, id), UNIQUE (box, eraser)) WITHOUT ROWID;
  CREATE TABLE IF NOT EXISTS slips (address TEXT PRIMARY KEY, version INTEGER, data TEXT) WITHOUT ROWID;
  CREATE TABLE IF NOT EXISTS bells (bell TEXT, slot TEXT, data TEXT, PRIMARY KEY (bell, slot)) WITHOUT ROWID;
  CREATE TABLE IF NOT EXISTS invites (id TEXT PRIMARY KEY, code TEXT UNIQUE, name TEXT, spots INTEGER, taken INTEGER, at INTEGER, until INTEGER, closed INTEGER) WITHOUT ROWID;
  CREATE TABLE IF NOT EXISTS barred (user_id INTEGER PRIMARY KEY) WITHOUT ROWID;
  CREATE TABLE IF NOT EXISTS alerts (device TEXT PRIMARY KEY, sub TEXT, address TEXT) WITHOUT ROWID;
  CREATE TABLE IF NOT EXISTS files (file TEXT, part INTEGER, data BLOB, eraser TEXT, PRIMARY KEY (file, part)) WITHOUT ROWID;
`;
const FORMAT = 3;      // of messages
const EVERY = 60_000;      // between one push and the next, from the same bell to the same device
const TICKET_LIFE = 10 * 60_000;
const [BATCH, DEVICES] = [40, 150];      // pushes in one turn, and devices one bell can ring: whoever hangs false ones does not delay the rest
const [PAGE, CROWD, EARS] = [100, 20, 500];      // messages at a time, people at a time, addresses a line can listen to
export const CAP = 150;      // members that invites can fill up to. The owner can still let someone in by hand
const [INVITES, LONGEST_INVITE] = [100, 30 * 24];      // how many are kept, and for how many hours one can last
const upTo = (n, most) => n === null || (Number.isSafeInteger(n) && n > 0 && n <= most);      // null: no limit
export const LONGEST = 262_144;       // of what one line says at once
const [PARTS, PART, ROOM] = [107, 98_400, 3 * 2 ** 30];      // of a file: how many, how long, and for all of them. Messages need room too
const LETTERS = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';      // of a code: none that looks like another
const isText = (s, max) => typeof s === 'string' && s.length > 0 && s.length <= max;
const isCode = (s) => typeof s === 'string' && /^[\w-]{22}$/.test(s);
const isHash = (s) => typeof s === 'string' && /^[\w-]{43}$/.test(s);
const listOf = (list, max, fits) => (Array.isArray(list) && list.length <= max && list.every(fits) ? list : refuse('That does not fit.'));
const same = (a, b) => a.toLowerCase() === b.toLowerCase();
// Who the others can find: people let in who finished getting in, or who are starting over right now.
const HERE = `status = 'in' AND (vault IS NOT NULL OR (SELECT COUNT(*) FROM keys WHERE keys.sub = accounts.sub) > 1)`;

// What a person may be told when something fails. Anything else is reported as "Something went wrong."
class Refusal extends Error {}
const refuse = (reason, code) => { throw Object.assign(new Refusal(reason), { code }); };
const need = (ok, reason, code) => { if (!ok) refuse(reason, code); };

export class Hub {
  // env: { issuer, api, clientId, owner, invited } — owner is the userId of whoever lets people in; invited, a list of
  // userIds that do not have to ask.
  // notify(address, more): sends a push, and says whether the address still exists. more: { keys, said }, or nothing for an empty one.
  // after(ms, run) and stop(timer): a clock.
  constructor({ sql, env, fetch = (...a) => globalThis.fetch(...a), now = Date.now, onError, notify = async () => true, after = (ms, run) => { const timer = setTimeout(run, ms); timer.unref?.(); return timer; }, stop = (timer) => clearTimeout(timer) }) {
    Object.assign(this, { sql, env, fetch, now, onError, notify, after, stop });
    this.sockets = new Map();       // socket -> { challenge, sub, device }, or { challenge, permit, hears, ear, away }
    this.making = new Map();        // seals on their way
    this.rung = new Map();          // slot -> { bell, at, more, timer }. Only here, for about a minute, and only to not ring all the time
    this.leaving = [];      // pushes that wait for their turn
    this.looked = new Map();      // sub -> when how they look changed, lately
    this.makeTables();
    this.leaveBehind();
  }
  makeTables() { for (const table of TABLES.trim().split(/;\s*/).filter(Boolean)) this.sql.exec(table); }
  // What was kept in ways that are no longer used.
  leaveBehind() {
    // The boxes and bells of before are at addresses that nobody looks at any more. Accounts, vaults and slips stay.
    if (this.row(`SELECT value FROM state WHERE name = 'format'`)?.value !== FORMAT) {
      for (const table of ['boxes', 'bells', 'tickets', 'seals', 'spent']) this.sql.exec(`DROP TABLE ${table}`);
      this.makeTables();
      this.sql.exec(`INSERT OR REPLACE INTO state VALUES ('format', ?)`, FORMAT);
    }
    // Until December 26, 2026, the server kept who talked to whom, when, and the name of each device.
    for (const table of ['messages', 'sides', 'unwanted', 'notices']) this.sql.exec(`DROP TABLE IF EXISTS ${table}`);
    const has = (table, column) => this.row(`SELECT sql FROM sqlite_master WHERE type = 'table' AND name = ?`, table).sql.includes(column);
    if (has('devices', 'seen_at')) for (const column of ['name', 'seen_at']) this.sql.exec(`ALTER TABLE devices DROP COLUMN ${column}`);
    // Which invite someone came with, and whether they got in with it.
    for (const [column, type] of [['came', 'TEXT'], ['joined', 'INTEGER']]) if (!has('accounts', column)) this.sql.exec(`ALTER TABLE accounts ADD COLUMN ${column} ${type}`);
    if (has('accounts', 'turn')) return;
    this.sql.exec('ALTER TABLE accounts ADD COLUMN turn INTEGER DEFAULT 0');
    for (const { sub, status } of this.rows('SELECT sub, status FROM accounts')) { if (status === 'gone') this.erase(sub); else this.changed(sub); }
  }
  rows(query, ...values) { return [...this.sql.exec(query, ...values)]; }
  row(query, ...values) { return this.rows(query, ...values)[0]; }

  // --- sockets
  open(socket) {
    const session = { challenge: toB64(random()) };
    this.sockets.set(socket, session);
    socket.keep?.(session);
    socket.send(JSON.stringify({ hello: session.challenge, now: this.now() }));
  }
  back(socket, session) { this.sockets.set(socket, session); }
  closed(socket) { this.sockets.delete(socket); }
  async receive(socket, text) {
    const session = this.sockets.get(socket);
    if (!session) return socket.close();
    let request;
    try { request = JSON.parse(text); } catch { /* closed below */ }
    if (typeof request?.ask !== 'string') return socket.close();
    const { n, ask, ...data } = request;
    const reply = (answer) => socket.send(JSON.stringify({ n, ...answer }));
    try {
      const [who, run] = Object.hasOwn(ASKS, ask) ? ASKS[ask] : refuse('Unknown request.');
      if (who === 'holder' || who === 'writer') {
        need(session.permit, 'This line needs a permit.', 'permit');
        need(who === 'holder' || session.permit === 'talk', 'This trial is by invitation.');
      } else if (who !== 'anyone') {
        const account = session.sub && this.account(session.sub);
        need(account, 'Log in first.');
        if (who === 'talker') need(account.status === 'in' && account.vault, 'This trial is by invitation.');
        if (who === 'reader') need(['in', 'removed'].includes(account.status) && account.vault, 'This trial is by invitation.');
        if (who === 'owner') need(this.isOwner(account), 'Unknown request.');
      }
      const answer = await run.call(this, session, data, socket);
      socket.keep?.(session);
      reply({ ok: answer ?? null });
    } catch (error) {
      if (!(error instanceof Refusal)) this.onError?.(error);
      reply({ error: error instanceof Refusal ? error.message : 'Something went wrong.', ...(error.code && { code: error.code }) });
    }
  }
  // What nobody has to wait for. Cloudflare needs to know about it to stay awake.
  later(work) { (this.env.waitUntil ?? (() => {}))(work); }
  say(event, to, except) { for (const [socket, session] of this.sockets) if (socket !== except && to(session)) socket.send(JSON.stringify(event)); }
  tell(sub, event) { this.say(event, (s) => s.sub === sub); }
  hear(address, event, except) { this.say(event, (s) => s.permit && s.hears?.includes(address), except); }

  // --- permits. There are two kinds: to talk, and only to read, for whoever was taken off the list.
  async seal(kind) {
    const seal = this.row('SELECT * FROM seals WHERE kind = ?', kind);
    if (seal) return { id: seal.id, jwk: JSON.parse(seal.jwk) };
    if (!this.making.has(kind)) this.making.set(kind, makeSeal());
    const made = await this.making.get(kind);
    this.making.delete(kind);
    this.sql.exec('INSERT OR IGNORE INTO seals VALUES (?, ?, ?)', kind, made.id, JSON.stringify(made.jwk));
    return this.seal(kind);
  }
  // When someone has to stop getting in, the server cannot tell which line is theirs. So every permit is void from now on, and
  // everyone has to bring a new one, which needs a line with a name.
  renew() {
    this.making.clear();
    this.sql.exec('DELETE FROM seals');
    this.sql.exec('DELETE FROM spent');
    for (const [socket, session] of this.sockets) {
      if (!session.permit) continue;
      session.permit = null;
      socket.keep?.(session);
      socket.send(JSON.stringify({ event: 'renew' }));
    }
  }

  // Whoever has a bell of their own among `also` hears that one, and not the one for all too.
  async ringAll(code, skip, also) {
    const called = new Set();
    for (const { bell, by } of also) {
      const mine = this.rows('SELECT data FROM bells WHERE bell = ? LIMIT ?', await bellOf(bell), DEVICES);
      if (!mine.length) continue;
      for (const { data } of mine) called.add(await openAddress(bell, data).catch(() => null));
      await this.ring(bell, [], { by });
    }
    called.delete(null);
    await this.ring(code, skip, { called });
  }
  // Rings a bell: a push for each device it leads to that is not being looked at. It says which bell it was and how many times it rang,
  // locked for that device, which is the only one that knows whose bell it is. The first time it rings at once. If it goes on, once a
  // minute at most, and what is waiting is only counted here, in memory.
  async ring(code, skip = [], { by, called } = {}) {
    const bell = await bellOf(code);
    const looking = await this.lookingAt(bell);
    for (const [slot, last] of this.rung) if (!last.more && this.now() - last.at >= EVERY) this.rung.delete(slot);
    await Promise.all(this.rows('SELECT slot, data FROM bells WHERE bell = ? ORDER BY random() LIMIT ?', bell, DEVICES).map(async ({ slot, data }) => {
      if (skip.includes(slot) || called?.size && called.has(await openAddress(code, data).catch(() => ''))) return;
      if (looking.has(slot)) return this.hush(slot);
      const last = this.rung.get(slot);
      const left = last ? last.at + EVERY - this.now() : 0;
      if (left <= 0) return this.strike(code, bell, slot, 1 + (last?.more ?? 0), by);
      last.more++;
      last.by = by;
      last.timer ??= this.after(left, () => this.later(this.again(code, bell, slot, last)));
    }));
  }
  async again(code, bell, slot, last) {
    const looking = await this.lookingAt(bell);
    if (this.rung.get(slot) !== last) return;      // someone looked meanwhile, or it has already rung
    if (looking.has(slot)) this.hush(slot); else await this.strike(code, bell, slot, last.more, last.by, true);
  }
  strike(code, bell, slot, n, by, waited) {
    this.hush(slot);
    this.rung.set(slot, { bell, at: this.now(), more: 0 });
    return new Promise((done) => { this.leaving.push({ bell, go: () => this.push(code, bell, slot, n, by).finally(done) }); this.go(waited); });
  }
  // Cloudflare only lets a server call others so many times at once, and a group can have more devices than that. The first ones go now, and the
  // rest in the next turn, which starts the count again. Those that waited their minute start there too: the clock that woke them still counts
  // with the message that set it. They wait in memory: what opens an address is never written down.
  go(waited) { if (waited && this.env.nextTurn) this.later(this.env.nextTurn()); else this.send(); }
  send() {
    return this.sending ??= (async () => {
      await null;      // so that all those of one bell are there
      // One of each bell at a time: many on one do not make the others wait.
      const now = [];
      for (let bells; now.length < BATCH && this.leaving.length;) {
        bells = new Set();
        const later = [];
        for (const one of this.leaving) if (now.length < BATCH && !bells.has(one.bell)) { bells.add(one.bell); now.push(one); } else later.push(one);
        this.leaving = later;
      }
      await Promise.all(now.map(({ go }) => go()));
      this.sending = null;
      if (this.leaving.length) this.env.nextTurn ? await this.env.nextTurn() : this.after(0, () => this.send());
    })();
  }
  async push(code, bell, slot, n, by) {
    const { data } = this.row('SELECT data FROM bells WHERE bell = ? AND slot = ?', bell, slot) ?? {};
    if (!data) return;      // it was taken down while it waited
    const { endpoint, keys } = whereTo(await openAddress(code, data).catch(() => ''));
    const exists = isPushService(endpoint) && await this.notify(endpoint, keys && { keys, said: { bell, n, ...(by && { by }) } }).catch((error) => { this.onError?.(error); return true; });
    if (!exists) this.sql.exec('DELETE FROM bells WHERE bell = ? AND slot = ?', bell, slot);
  }
  async lookingAt(bell) { return new Set(await Promise.all([...this.sockets.values()].filter((s) => s.permit && s.ear && !s.away).map((s) => slotOf(s.ear, bell)))); }
  // Whoever looks has nothing waiting, and hears the next one at once.
  hush(slot) { this.stop(this.rung.get(slot)?.timer); this.rung.delete(slot); }
  async hushAll({ ear }) { if (ear) for (const [slot, { bell }] of [...this.rung]) if (await slotOf(ear, bell) === slot) this.hush(slot); }

  // --- people
  account(sub) { return this.row('SELECT * FROM accounts WHERE sub = ?', sub); }
  isOwner(account) { return account.user_id === this.env.owner; }
  me(account) {
    return { sub: account.sub, handle: account.handle, status: account.status, owner: this.isOwner(account), keyId: account.key_id, publicKey: JSON.parse(this.row('SELECT proof FROM keys WHERE key_id = ?', account.key_id).proof).accountKey, hasVault: !!account.vault, profile: JSON.parse(account.profile) };
  }
  async remilia(path, headers) {
    const response = await this.fetch(path, { headers });
    need(response.ok, response.status === 404 ? 'Nobody has that handle.' : 'RemiliaNET did not answer.');
    return response.json();
  }
  // Lets in whoever was invited. Someone taken off the list stays out.
  welcome(sub) {
    const account = this.account(sub);
    if (['out', 'asked'].includes(account?.status) && this.env.invited?.includes(account.user_id)) this.sql.exec(`UPDATE accounts SET status = 'in' WHERE sub = ?`, sub);
  }
  // --- invites: links of the owner's, for a number of people and for some time. Without a number (null) there is room until the app is full,
  // and without an end (null) it is open until the owner closes it
  until(hours) { return hours === null ? null : this.now() + hours * 60 * 60_000; }
  members() { return this.row(`SELECT COUNT(*) AS n FROM accounts WHERE status = 'in'`).n; }
  isOver({ closed, until, taken, spots }) { return closed ? 'closed' : until !== null && until <= this.now() ? 'ended' : (spots !== null && taken >= spots) || this.members() >= (this.env.cap ?? CAP) ? 'full' : null; }
  tellOwner(event) { const owner = this.row('SELECT sub FROM accounts WHERE user_id = ?', this.env.owner); if (owner) this.tell(owner.sub, event); return owner?.sub; }
  // A push for a person and not for a bell: that someone asks to be let in, for the owner, and that one is in, for whoever waited. For these the
  // server has to know whose address it is. Whoever waited loses theirs here, and their app gets another for their chats: nothing ties them.
  async alert(sub, said, once) {
    const all = this.rows('SELECT device, address FROM alerts WHERE sub = ?', sub);
    if (once) this.sql.exec('DELETE FROM alerts WHERE sub = ?', sub);
    await Promise.all(all.map(async ({ device, address }) => {
      const { endpoint, keys } = whereTo(address);
      const exists = await this.notify(endpoint, { keys, said }).catch((error) => { this.onError?.(error); return true; });
      if (!exists) this.sql.exec('DELETE FROM alerts WHERE device = ?', device);
    }));
  }
  // How a person looks: the parts anyone can change on RemiliaNET, and that prove nothing.
  looks({ displayName, username, pfpUrl, bio, color }) {
    const text = (s, max) => (typeof s === 'string' ? s.slice(0, max) : '');
    let picture = '';
    try { picture = pfpUrl ? new URL(pfpUrl, this.env.api) : ''; } catch { /* no picture */ }
    const ours = picture && (picture.origin === new URL(this.env.api).origin || picture.href.startsWith('https://pfp.remilia.net/'));
    return { name: text(displayName, 80) || username, bio: text(bio, 500), picture: ours ? picture.href.slice(0, 500) : '', hue: Number(color) || 0 };
  }
  // All of a person's keys, each with the proof that it is theirs. The old ones still open old messages. `named` is the
  // proof from the last login: it says the person's handle since then, whatever it was when the keys were made.
  person(sub) {
    const account = this.account(sub);
    const keys = this.rows('SELECT key_id, proof FROM keys WHERE sub = ? ORDER BY at', sub).map((k) => ({ keyId: k.key_id, proof: JSON.parse(k.proof) }));
    const last = this.row('SELECT proof FROM names WHERE sub = ?', sub);
    return { person: { sub, userId: account.user_id, handle: account.handle, keyId: account.key_id, keys, ...(last && { named: JSON.parse(last.proof) }) }, profile: JSON.parse(account.profile) };
  }
  // Keys and devices are of whoever brought them first. Nobody can take one from someone else, nor erase it.
  isTaken(sub, { key, device }) {
    return !!this.row('SELECT 1 FROM keys WHERE key_id = ? AND sub != ?', key, sub) || !!this.row('SELECT 1 FROM devices WHERE id = ? AND sub != ?', device ?? '', sub);
  }
  adopt(sub, { id, proof }) {
    need(!this.isTaken(sub, { key: id }), 'Log in again to start over.');
    this.sql.exec('INSERT OR REPLACE INTO keys VALUES (?, ?, ?, ?)', id, sub, JSON.stringify(proof), this.now());
    this.sql.exec('UPDATE accounts SET key_id = ?, vault = NULL WHERE sub = ?', id, sub);
  }
  // Everyone's app keeps the whole list of people, so that it never has to ask about one of them. `turn` counts its changes.
  turn() { return this.row(`SELECT value FROM state WHERE name = 'turn'`)?.value ?? 0; }
  changed(sub) {
    const turn = this.turn() + 1;
    this.sql.exec(`INSERT OR REPLACE INTO state VALUES ('turn', ?)`, turn);
    if (sub) this.sql.exec('UPDATE accounts SET turn = ? WHERE sub = ?', turn, sub);
    this.say({ event: 'people', turn }, (s) => s.sub);
  }
  // The list everyone has to have, in one number. See `list` below.
  async listed() {
    const turn = this.turn();
    if (this.whole?.turn !== turn) this.whole = { turn, hash: hashOfList(turn, this.rows(`SELECT sub FROM accounts WHERE ${HERE}`).map(({ sub }) => this.person(sub).person)) };
    return { turn, hash: await this.whole.hash };
  }
  isHere(sub) { return !!this.row(`SELECT 1 FROM accounts WHERE sub = ? AND ${HERE}`, sub); }
  // Closes the lines of a person's devices, and forgets them. Not the one asking.
  shut(sub, session, device) {
    const those = this.rows('SELECT id FROM devices WHERE sub = ?', sub).map((d) => d.id).filter((id) => id !== session.device && (!device || id === device));
    for (const id of those) for (const table of ['devices WHERE id', 'offers WHERE device', 'alerts WHERE device']) this.sql.exec(`DELETE FROM ${table} = ?`, id);
    for (const [socket, other] of this.sockets) if (those.includes(other.device)) { this.sockets.delete(socket); socket.close(); }
    return those.length > 0;
  }
  erase(sub) {
    this.sql.exec('DELETE FROM offers WHERE device IN (SELECT id FROM devices WHERE sub = ?)', sub);
    for (const table of ['accounts', 'keys', 'names', 'devices', 'alerts']) this.sql.exec(`DELETE FROM ${table} WHERE sub = ?`, sub);
  }
}
// `kept`: nobody can erase it, not even whoever wrote it. The app only believes a change in the list of a group if it is one of these.
// In the place of what erases it there is something that no code can lead to.
const KEPT = 'kept|';
const asMessage = ({ seq, id, data, eraser }) => ({ seq, id, data, ...(eraser.startsWith(KEPT) && { kept: true }) });

// Who may ask, and what happens. On the line with a name: anyone; someone (logged in); reader; talker; owner. On the line
// without one: holder (of any permit); writer (of a permit to talk).
const ASKS = {
  // --- getting in
  ticket: ['anyone', async function () {
    const { privateJwk, publicKey } = await makeLoginKey();      // good for one login: see keys.js
    this.sql.exec('DELETE FROM tickets WHERE until < ?', this.now());
    this.sql.exec('DELETE FROM offers WHERE until < ?', this.now());
    const ticket = toB64(random());
    this.sql.exec('INSERT INTO tickets VALUES (?, ?, ?)', ticket, JSON.stringify(privateJwk), this.now() + TICKET_LIFE);
    return { ticket, key: publicKey };
  }],
  enter: ['anyone', async function (session, { device, signature }) {
    const known = this.row('SELECT * FROM devices WHERE id = ?', String(device));
    need(!session.permit, 'One line cannot be both.');
    need(known && isText(signature, 200) && await checkEntry(JSON.parse(known.public_key), session.challenge, signature), 'Log in again.');
    Object.assign(session, { sub: known.sub, device: known.id });
    this.welcome(known.sub);
    return this.me(this.account(known.sub));
  }],
  // RemiliaNET's signature says who is logging in, and which keys they say are theirs. `device` and `account` show that they have
  // the private halves: everyone here knows the public ones.
  login: ['anyone', async function (session, { proof, accessToken, device: signature, account: code }) {
    need(!session.permit, 'One line cannot be both.');
    need(proof && [proof.idToken, accessToken].every((t) => isText(t, 8000)) && isText(proof.ticket, 60) && isText(proof.salt, 60), 'Log in again.');
    const fresh = this.row('DELETE FROM tickets WHERE ticket = ? AND until >= ? RETURNING secret', proof.ticket, this.now());
    need(fresh, 'That login took too long. Try again.');
    const jwks = await this.remilia(`${this.env.issuer}/protocol/openid-connect/certs`);
    const { claims, alg } = await checkProof(proof, { jwks, issuer: this.env.issuer, clientId: this.env.clientId, now: this.now() / 1000 }).catch((e) => refuse(`Login refused: ${e.message}.`));
    // The access token says which userId this is. `at_hash` ties it to the same login. It is used once and not kept.
    need(claims.at_hash === (await halfHash(alg, accessToken)), 'Login refused: the tokens are from different logins.');
    const { user } = await this.remilia(`${this.env.api}/me`, { Authorization: `Bearer ${accessToken}` });
    const handle = handleOf(claims);
    need(handle && same(handle, user.username), 'Login refused: the handles do not match.');

    const { sub } = claims;
    const [device, key] = [await keyId(proof.deviceKey), await keyId(proof.accountKey)];
    need(isText(signature, 200) && await checkEntry(proof.deviceKey, session.challenge, signature).catch(() => false), 'Login refused: this device did not show that its key is its own.');
    need(code === (await loginCode(JSON.parse(fresh.secret), proof.accountKey, proof.ticket, key)), 'Login refused: this device did not show that the account key is its own.');
    need(!this.isTaken(sub, { key, device }), 'Login refused: that key is someone else’s.');

    // From here on there is nothing to wait for, so nobody gets in between.
    const profile = { userId: user.userId, handle: user.username, ...this.looks(user) };
    this.sql.exec(`INSERT INTO accounts (sub, user_id, handle, status, profile) VALUES (?, ?, ?, ?, ?)
      ON CONFLICT (sub) DO UPDATE SET handle = excluded.handle, profile = excluded.profile`, sub, user.userId, user.username, user.userId === this.env.owner ? 'in' : 'out', JSON.stringify(profile));
    this.welcome(sub);
    if (session.sub === sub) this.sql.exec('DELETE FROM devices WHERE id = ?', session.device);      // it was here with another key
    this.sql.exec('INSERT OR REPLACE INTO devices VALUES (?, ?, ?)', device, sub, JSON.stringify(proof.deviceKey));
    Object.assign(session, { sub, device });
    const offered = { id: key, proof: { idToken: proof.idToken, ticket: proof.ticket, salt: proof.salt, deviceKey: proof.deviceKey, accountKey: proof.accountKey } };
    const account = this.account(sub);
    this.sql.exec('INSERT OR REPLACE INTO names VALUES (?, ?, ?)', sub, JSON.stringify(offered.proof), this.now());
    // Only used if the person decides to start over.
    if (account.vault) this.sql.exec('INSERT OR REPLACE INTO offers VALUES (?, ?, ?, ?)', device, offered.id, JSON.stringify(offered.proof), this.now() + 60 * 60_000);
    else {
      // Without a vault, the current key never locked a message, and nobody will miss it.
      this.sql.exec('DELETE FROM keys WHERE key_id = ? AND sub = ?', account.key_id, sub);
      this.adopt(sub, offered);
    }
    if (this.isHere(sub)) this.changed(sub);
    return { me: this.me(this.account(sub)), device };
  }],
  // The person's own app brings today's looks. The handle and the userId only change by logging in.
  looks: ['someone', function (session, { user }) {
    const { sub, profile, handle } = this.account(session.sub);
    const today = JSON.stringify({ ...JSON.parse(profile), ...this.looks({ ...user, username: handle }) });
    // Only when something changed. Otherwise this would say who opened the app last.
    // Each change makes everyone's app fetch the list again, and whoever is sending start over. So only a few in ten minutes.
    // When they were is only in memory.
    const lately = (this.looked.get(sub) ?? []).filter((at) => this.now() - at < 10 * 60_000);
    if (today !== profile && lately.length < 4) {
      this.looked.set(sub, [...lately, this.now()]);
      this.sql.exec('UPDATE accounts SET profile = ? WHERE sub = ?', today, sub);
      if (this.isHere(sub)) this.changed(sub);
    }
    return this.me(this.account(sub));
  }],
  // Whoever starts over lost something: a passkey, or a phone. Their other devices have to log in again.
  startOver: ['someone', function (session) {
    const offer = this.row('DELETE FROM offers WHERE device = ? AND until >= ? RETURNING *', session.device, this.now());
    need(offer, 'Log in again to start over.');
    this.adopt(session.sub, { id: offer.key_id, proof: JSON.parse(offer.proof) });
    this.shut(session.sub, session);
    this.renew();
    this.changed(session.sub);
    return this.me(this.account(session.sub));
  }],

  // --- invitation
  request: ['someone', function (session) {
    if (this.account(session.sub).status === 'out') {
      this.sql.exec(`UPDATE accounts SET status = 'asked', asked_at = ? WHERE sub = ?`, this.now(), session.sub);
      const owner = this.tellOwner({ event: 'request' });
      if (owner) this.later(this.alert(owner, { asked: this.account(session.sub).handle.slice(0, 60) }));
    }
    return this.me(this.account(session.sub));
  }],
  requests: ['owner', function () { return this.rows(`SELECT sub, handle, status, asked_at AS at, (SELECT name FROM invites WHERE id = came) AS came FROM accounts WHERE status IN ('asked', 'in', 'removed') AND user_id != ? ORDER BY status = 'asked' DESC, asked_at DESC`, this.env.owner); }],
  approve: ['owner', function (session, { sub }) {
    const was = this.account(String(sub));
    if (!['asked', 'removed'].includes(was?.status)) return;
    this.sql.exec(`UPDATE accounts SET status = 'in' WHERE sub = ?`, sub);
    this.sql.exec('DELETE FROM barred WHERE user_id = ?', was.user_id);
    if (this.isHere(sub)) this.changed(sub);
    this.tell(sub, { event: 'status' });
    this.later(this.alert(sub, { in: true }, true));
  }],
  remove: ['owner', function (session, { sub }) {
    this.sql.exec(`UPDATE accounts SET status = 'removed' WHERE sub = ? AND status = 'in' AND user_id != ?`, String(sub), this.env.owner);
    // Whoever is taken off does not come back with an invite, not even by deleting the account and making it again.
    this.sql.exec(`INSERT OR IGNORE INTO barred SELECT user_id FROM accounts WHERE sub = ? AND status = 'removed'`, String(sub));
    this.renew();
    this.changed();
    this.tell(sub, { event: 'status' });
  }],

  // Where to send the pushes that are for a person: see `alert`. Only for the owner, and for whoever waits.
  alert: ['someone', function (session, { address }) {
    const account = this.account(session.sub);
    if (address === null) { this.sql.exec('DELETE FROM alerts WHERE device = ?', session.device); return; }
    need(this.isOwner(account) || account.status === 'asked', 'This trial is by invitation.');
    const { endpoint, keys } = whereTo(isText(address, 2000) ? address : '');
    need(isPushService(endpoint) && keys, 'That is not an address for notices.');
    if (this.row('SELECT address FROM alerts WHERE device = ?', session.device)?.address !== address) this.sql.exec('INSERT OR REPLACE INTO alerts VALUES (?, ?, ?)', session.device, session.sub, address);
  }],
  // Whether an invite would let someone in now. Asked before logging in.
  peek: ['anyone', function (session, { code }) { const invite = isText(code, 20) && this.row('SELECT * FROM invites WHERE code = ?', code); return { open: !!invite && !this.isOver(invite) }; }],
  // Nothing here waits, so two people cannot take the last spot. `over`: why it did not let them in.
  join: ['someone', function (session, { code }) {
    const account = this.account(session.sub);
    const invite = isText(code, 20) && this.row('SELECT * FROM invites WHERE code = ?', code);
    if (!invite || !['out', 'asked'].includes(account.status)) return { me: this.me(account) };
    const over = this.isOver(invite);
    const barred = !!this.row('SELECT 1 FROM barred WHERE user_id = ?', account.user_id);
    if (over || barred) {
      if (account.status === 'out' && account.came !== invite.id) this.sql.exec('UPDATE accounts SET came = ? WHERE sub = ?', invite.id, session.sub);
      return { me: this.me(account), over: over ?? 'closed' };
    }
    this.sql.exec('UPDATE invites SET taken = taken + 1 WHERE id = ?', invite.id);
    this.sql.exec(`UPDATE accounts SET status = 'in', asked_at = ?, came = ?, joined = 1 WHERE sub = ?`, this.now(), invite.id, session.sub);
    this.sql.exec('DELETE FROM alerts WHERE sub = ?', session.sub);
    if (this.isHere(session.sub)) this.changed(session.sub);
    this.tellOwner({ event: 'request' });
    return { me: this.me(this.account(session.sub)) };
  }],
  invites: ['owner', function () {
    const all = this.rows('SELECT * FROM invites ORDER BY at DESC').map((i) => ({ id: i.id, code: i.code, name: i.name, spots: i.spots, taken: i.taken, left: i.until === null ? null : i.until - this.now(), over: this.isOver(i),
      joined: this.rows(`SELECT sub, handle FROM accounts WHERE came = ? AND joined = 1 AND status = 'in' ORDER BY asked_at DESC`, i.id) }));
    return { all, members: this.members(), cap: this.env.cap ?? CAP };
  }],
  invite: ['owner', function (session, { name, spots, hours }) {
    need(isText(name, 40) && name.trim() && upTo(spots, CAP) && upTo(hours, LONGEST_INVITE), 'That does not fit.');
    need(this.row('SELECT COUNT(*) AS n FROM invites').n < INVITES, 'There are too many invites.');
    const id = toB64(random(9));
    const code = [...random(8)].map((byte) => LETTERS[byte & 31]).join('');
    this.sql.exec('INSERT INTO invites VALUES (?, ?, ?, ?, 0, ?, ?, 0)', id, code, name.trim(), spots, this.now(), this.until(hours));
    return { id };
  }],
  // The link stays the same. What does not come stays as it was; `hours` count from now. A closed one is not opened again.
  editInvite: ['owner', function (session, { id, name, spots, hours }) {
    const invite = this.row('SELECT * FROM invites WHERE id = ?', String(id));
    need(invite && !invite.closed, 'This invite is closed.');
    const now = { name: name === undefined ? invite.name : name, spots: spots === undefined ? invite.spots : spots };
    need(isText(now.name, 40) && now.name.trim() && upTo(now.spots, CAP) && (now.spots === null || now.spots >= invite.taken) && (hours === undefined || upTo(hours, LONGEST_INVITE)), 'That does not fit.');
    this.sql.exec('UPDATE invites SET name = ?, spots = ?, until = ? WHERE id = ?', now.name.trim(), now.spots, hours === undefined ? invite.until : this.until(hours), invite.id);
  }],
  closeInvite: ['owner', function (session, { id }) { this.sql.exec('UPDATE invites SET closed = 1 WHERE id = ?', String(id)); }],

  // --- vault
  vault: ['someone', function (session) { return JSON.parse(this.account(session.sub).vault); }],
  lock: ['someone', function (session, { vault, keyId: id }) {
    need(this.account(session.sub).status === 'in' && !this.account(session.sub).vault, 'This account already has a vault.');
    need(id === this.account(session.sub).key_id, 'Log in again.');
    const text = JSON.stringify(vault);
    need(vault?.sealed && vault.boxes?.length === 1 && text.length < 4000, 'That is not a vault.');
    this.sql.exec('UPDATE accounts SET vault = ? WHERE sub = ?', text, session.sub);
    this.changed(session.sub);
    return this.me(this.account(session.sub));
  }],
  // The same key in another vault. `was`: the one it takes the place of, in case another device was faster.
  relock: ['someone', function (session, { vault, was }) {
    const { vault: old } = this.account(session.sub);
    need(old && JSON.parse(old).sealed.iv === was, 'Your vault changed meanwhile. Try again.');
    const text = JSON.stringify(vault);
    need(vault?.sealed?.iv && vault.boxes?.length > 0 && vault.boxes.length < 10 && text.length < 8000, 'That is not a vault.');
    this.sql.exec('UPDATE accounts SET vault = ? WHERE sub = ?', text, session.sub);
  }],

  // --- people. Always the whole list, or what changed in it: never one person, which would say who someone is looking for.
  people: ['talker', function (session, { since }) {
    const turn = this.turn();
    const from = Number.isSafeInteger(since) && since <= turn ? since : 0;
    const subs = this.rows(`SELECT sub, turn FROM accounts WHERE ${HERE} AND turn > ? ORDER BY turn LIMIT ?`, from, CROWD);
    const more = subs.length === CROWD;
    return { people: subs.map(({ sub }) => this.person(sub)), again: from !== since, more, turn: more ? subs.at(-1).turn : turn, here: this.rows(`SELECT sub FROM accounts WHERE ${HERE}`).map((a) => a.sub) };
  }],

  // --- devices and leaving
  devices: ['someone', function (session) { return this.rows('SELECT id FROM devices WHERE sub = ?', session.sub).map(({ id }) => ({ id, here: id === session.device })); }],
  // A device that was thrown out still knows where the messages are. Without a permit, that is no use to it.
  forget: ['someone', function (session, { device, others }) {
    if (others) { if (this.shut(session.sub, session)) this.renew(); } else if (device === session.device) for (const table of ['devices WHERE id', 'alerts WHERE device']) this.sql.exec(`DELETE FROM ${table} = ?`, device);
    else if (this.shut(session.sub, session, String(device))) this.renew();
  }],
  leave: ['someone', function (session) {
    this.shut(session.sub, session);
    this.erase(session.sub);
    session.sub = null;
    this.renew();
    this.changed();
  }],

  // --- permits
  permits: ['reader', async function (session, { id, covered }) {
    const kind = this.account(session.sub).status === 'in' ? 'talk' : 'read';
    const { id: today, jwk } = await this.seal(kind);
    if (!covered) return { kind, id: today, n: jwk.n };
    need(id === today, 'That permit is from before.', 'permit');
    return { signed: listOf(covered, 10, (c) => isText(c, 400)).map((c) => signCovered(jwk, c)) };
  }],
  // Asked without saying who one is, so that the server cannot use a different one for each person.
  seals: ['anyone', async function () { return { talk: (await this.seal('talk')).id, read: (await this.seal('read')).id }; }],
  permit: ['anyone', async function (session, { kind, token, signature }) {
    need(!session.sub, 'One line cannot be both.');
    need(['talk', 'read'].includes(kind) && isText(token, 60) && isText(signature, 400), 'That is not a permit.');
    const { id, jwk } = await this.seal(kind);
    need(await checkPermit(jwk.n, { token, signature }).catch(() => false), 'That permit is not good.', 'permit');
    const permit = await sha256(fromB64(token));      // what it is, not how it is written
    need((await this.seal(kind)).id === id && !this.row('SELECT 1 FROM spent WHERE permit = ?', permit), 'That permit was used.', 'permit');
    this.sql.exec('INSERT INTO spent VALUES (?)', permit);
    session.permit = kind;
  }],

  // --- without a name from here on. The server could give someone a list of people of their own, and recognize them here by what
  // they do with it. So the app asks again which list it is, where the server cannot tell who wants to know.
  list: ['holder', function () { return this.listed(); }],

  // Listening to an address: a box, or a slip.
  listen: ['holder', function (session, { to, ear }) {
    listOf(to, EARS, isCode);
    session.hears = listOf([...new Set([...(session.hears ?? []), ...to])], EARS, isCode);
    if (isCode(ear)) session.ear = ear;
    if (!session.away) this.later(this.hushAll(session));
    const boxes = Object.fromEntries(to.map((box) => [box, this.row('SELECT MAX(seq) AS top FROM boxes WHERE box = ?', box).top]).filter(([, top]) => top));
    const slips = Object.fromEntries(to.map((address) => [address, this.row('SELECT version, data FROM slips WHERE address = ?', address)]).filter(([, slip]) => slip));
    return { boxes, slips };
  }],
  // What it does not need to hear any more: there is room for so many addresses.
  unhear: ['holder', function (session, { from }) { listOf(from, EARS, isCode); session.hears = (session.hears ?? []).filter((address) => !from.includes(address)); }],
  // Whether this line's device is being looked at. If it is, there is no need to ring.
  look: ['holder', function (session, { away }) { session.away = !!away; if (!away) this.later(this.hushAll(session)); }],

  read: ['holder', function (session, { box, before, limit }) {
    need(isCode(box), 'That box is not here.');
    const size = Math.min(Math.max(1, Number(limit) || 1), PAGE);
    const messages = this.rows('SELECT * FROM boxes WHERE box = ? AND seq < ? ORDER BY seq DESC LIMIT ?', box, Number(before) || Number.MAX_SAFE_INTEGER, size).reverse().map(asMessage);
    return { messages, more: messages.length > 0 && messages[0].seq > 1 };
  }],
  // `turn`: which list of people the writer has. If it is not today's, the message may be locked with a key that is no longer
  // in use, and the server has no way to tell whose. The writer's app gets the list and tries again.
  // `skip`: places on that bell that do not ring. They are those of the writer's own devices, when many share a bell.
  // `also`: bells of some of them, that ring apart and first. Most lead nowhere. `by`: a mark that goes along, and that says nothing here.
  post: ['writer', function (session, { box, message, bell, skip = [], also = [], turn }, socket) {
    need(isCode(box) && isHash(message?.id) && isText(message.data, 50_000) && (message.kept === true || isHash(message.eraser)), 'That message cannot be sent.');
    listOf(skip, 50, isCode);
    listOf(also, 5, (a) => isCode(a?.bell) && /^[\w-]{20}$/.test(a.by));
    const eraser = message.kept === true ? KEPT + message.id : message.eraser;
    need(turn === this.turn(), 'The list of people changed.', 'behind');
    // A retry: it had arrived. It may be locked again since, but the eraser of a message is always the same.
    const twice = this.row('SELECT * FROM boxes WHERE box = ? AND (id = ? OR eraser = ?)', box, message.id, eraser);
    if (twice) return asMessage(twice);
    const seq = (this.row('SELECT MAX(seq) AS top FROM boxes WHERE box = ?', box).top ?? 0) + 1;
    this.sql.exec('INSERT INTO boxes VALUES (?, ?, ?, ?, ?)', box, seq, message.id, message.data, eraser);
    const sent = asMessage({ seq, id: message.id, data: message.data, eraser });
    this.hear(box, { event: 'message', box, message: sent }, socket);
    if (isCode(bell)) this.later(this.ringAll(bell, skip, also));
    return sent;
  }],
  // Someone is writing. It goes to whoever listens to that box right now, and nowhere else: it is not kept, it rings on nobody's phone, and what
  // it says is locked.
  typing: ['writer', function (session, { box, data }, socket) {
    need(isCode(box) && isText(data, 8000), 'That does not fit.');
    this.hear(box, { event: 'typing', box, data }, socket);
  }],
  // Whoever wrote a message keeps a code that erases it; here there is a hash. What takes its place is locked too, and says to the
  // other person that it was erased by whoever wrote it.
  erase: ['writer', async function (session, { box, id, code, data }, socket) {
    const mark = isText(code, 60) && await sha256(code);
    const erased = isText(data, 6000) && this.row('UPDATE boxes SET data = ? WHERE box = ? AND id = ? AND eraser = ? RETURNING seq, id, data', data, String(box), String(id), String(mark));
    need(erased, 'Only whoever wrote a message can delete it.');
    this.hear(box, { event: 'message', box, message: erased }, socket);
    return erased;
  }],

  // Photos, voices and files, locked and in parts of one size, at an address that whoever sent them made up. Which message they go with, and how they
  // open, is inside that message. A part that is there stays as it is: only whoever put it there can take it away.
  put: ['writer', function (session, { file, part, data, eraser }) {
    need(isCode(file) && Number.isSafeInteger(part) && part >= 0 && part < PARTS && isText(data, PART * 1.4) && isHash(eraser), 'That does not fit.');
    const there = this.rows('SELECT part, eraser FROM files WHERE file = ? AND part IN (0, ?)', file, part);
    need(there.every((p) => p.eraser === eraser), 'That address is taken.');
    if (there.some((p) => p.part === part)) return;      // a retry: it had arrived
    const bytes = fromB64(data);
    const stored = this.row(`SELECT value FROM state WHERE name = 'files'`)?.value ?? 0;
    need(bytes.length <= PART, 'That does not fit.');
    need(stored + bytes.length <= (this.env.room ?? ROOM), 'There is no room for more photos or files.', 'room');
    this.sql.exec('INSERT INTO files VALUES (?, ?, ?, ?)', file, part, bytes.buffer, eraser);
    this.sql.exec(`INSERT OR REPLACE INTO state VALUES ('files', ?)`, stored + bytes.length);
  }],
  take: ['holder', function (session, { file, part }) {
    const found = isCode(file) && this.row('SELECT data FROM files WHERE file = ? AND part = ?', file, Number(part));
    need(found, 'That is not here any more.', 'gone');
    return { data: toB64(found.data) };
  }],
  discard: ['writer', async function (session, { file, code }) {
    const mark = isText(code, 60) && await sha256(code);
    const gone = this.rows('SELECT part, LENGTH(data) AS size FROM files WHERE file = ? AND eraser = ?', String(file), String(mark));
    if (!gone.length) return;
    this.sql.exec('DELETE FROM files WHERE file = ? AND eraser = ?', String(file), mark);
    this.sql.exec(`UPDATE state SET value = value - ? WHERE name = 'files'`, gone.reduce((sum, p) => sum + p.size, 0));
  }],

  // Locked notes from a person to their own devices. Two of them may write at once: whoever has not seen the last version gets it,
  // and tries again with both changes.
  slip: ['writer', function (session, { address, was, version, data }, socket) {
    need(isCode(address) && Number.isSafeInteger(version) && version > was && isText(data, 200_000), 'That does not fit.');
    const now = this.row('SELECT version, data FROM slips WHERE address = ?', address);
    if ((now?.version ?? 0) !== was) return { now: now ?? { version: 0 } };
    this.sql.exec('INSERT OR REPLACE INTO slips VALUES (?, ?, ?)', address, version, data);
    this.hear(address, { event: 'slip', address, slip: { version, data } }, socket);
    return {};
  }],
  drop: ['holder', function (session, { addresses }) { for (const address of listOf(addresses, EARS, isCode)) this.sql.exec('DELETE FROM slips WHERE address = ?', address); }],

  bells: ['writer', function (session, { bells }) {
    for (const { bell, slot, data } of listOf(bells, 50, (b) => isCode(b?.bell) && isCode(b.slot) && isText(b.data, 2000))) this.sql.exec('INSERT OR REPLACE INTO bells VALUES (?, ?, ?)', bell, slot, data);
  }],
  unhook: ['holder', function (session, { bells }) { for (const { bell, slot } of listOf(bells, 200, (b) => isCode(b?.bell) && isCode(b.slot))) this.sql.exec('DELETE FROM bells WHERE bell = ? AND slot = ?', bell, slot); }],
};

// What a bell leads to: the address for pushes, and the keys to lock what they say. Those left before December 28, 2026 are only the
// address, and get empty pushes.
function whereTo(text) {
  if (!text.startsWith('{')) return { endpoint: text };
  let said = {};
  try { said = JSON.parse(text); } catch { /* it leads nowhere */ }
  const { endpoint, p256dh, auth } = said;
  return { endpoint, keys: /^[\w-]{87}$/.test(p256dh) && isCode(auth) ? { p256dh, auth } : undefined };
}
// The server only ever calls the push services of browsers, whatever address it is given.
export function isPushService(address) {
  let url;
  try { url = new URL(address); } catch { return false; }
  return url.protocol === 'https:' && !url.port && /^(web\.push\.apple\.com|fcm\.googleapis\.com|updates\.push\.services\.mozilla\.com|[a-z0-9-]+\.notify\.windows\.com)$/.test(url.hostname);
}

// OpenID Connect's at_hash: the first half of the hash that goes with the signature.
export async function halfHash(alg, token) {
  const digest = new Uint8Array(await crypto.subtle.digest(alg === 'EdDSA' ? 'SHA-512' : 'SHA-256', utf8(token)));
  must(digest.length, 'no digest');
  return toB64(digest.slice(0, digest.length / 2));
}
