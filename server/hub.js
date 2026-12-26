// The server: keeps locked messages, puts them in order and hands them out. It has no way to open one.
//
// Written for a Cloudflare Durable Object with SQLite: `sql.exec(query, ...values)` returns rows, and sockets have
// `send` and `close`. server/node.mjs gives it the same things on a computer. It writes no logs.

import { must, random, sha256, toB64, utf8 } from '../bytes.js';
import { checkEntry } from '../keys.js';
import { checkProof, handleOf, keyId } from '../proof.js';

const TABLES = `
  CREATE TABLE IF NOT EXISTS accounts (sub TEXT PRIMARY KEY, user_id INTEGER UNIQUE, handle TEXT, status TEXT, asked_at INTEGER, key_id TEXT, vault TEXT);
  CREATE TABLE IF NOT EXISTS keys (key_id TEXT PRIMARY KEY, sub TEXT, proof TEXT, at INTEGER);
  CREATE TABLE IF NOT EXISTS devices (id TEXT PRIMARY KEY, sub TEXT, public_key TEXT, name TEXT, seen_at INTEGER);
  CREATE TABLE IF NOT EXISTS tickets (ticket TEXT PRIMARY KEY, until INTEGER);
  CREATE TABLE IF NOT EXISTS messages (chat TEXT, seq INTEGER, id TEXT, sender TEXT, at INTEGER, envelope TEXT, PRIMARY KEY (chat, seq), UNIQUE (chat, id));
  CREATE TABLE IF NOT EXISTS sides (chat TEXT, sub TEXT, other TEXT, seen INTEGER DEFAULT 0, hidden INTEGER DEFAULT 0, blocked INTEGER DEFAULT 0, PRIMARY KEY (chat, sub));
  CREATE TABLE IF NOT EXISTS unwanted (chat TEXT, seq INTEGER, PRIMARY KEY (chat, seq));
`;
const TICKET_LIFE = 10 * 60_000;
const PAGE = 60;
const isText = (s, max) => typeof s === 'string' && s.length > 0 && s.length <= max;
const same = (a, b) => a.toLowerCase() === b.toLowerCase();

// What a person may be told when something fails. Anything else is reported as "Something went wrong."
class Refusal extends Error {}
const refuse = (reason) => { throw new Refusal(reason); };
const need = (ok, reason) => { if (!ok) refuse(reason); };

export class Hub {
  // env: { issuer, api, clientId, owner } — owner is the userId of whoever lets people in.
  constructor({ sql, env, fetch = (...a) => globalThis.fetch(...a), now = Date.now, onError }) {
    Object.assign(this, { sql, env, fetch, now, onError });
    this.sockets = new Map();       // socket -> { challenge, sub, device, pending }
    this.profiles = new Map();      // handle -> { until, profile }
    for (const table of TABLES.trim().split(/;\s*/).filter(Boolean)) sql.exec(table);
  }
  rows(query, ...values) { return [...this.sql.exec(query, ...values)]; }
  row(query, ...values) { return this.rows(query, ...values)[0]; }

  // --- sockets
  open(socket) {
    const session = { challenge: toB64(random()) };
    this.sockets.set(socket, session);
    socket.send(JSON.stringify({ hello: session.challenge }));
  }
  closed(socket) { this.sockets.delete(socket); }
  async receive(socket, text) {
    const session = this.sockets.get(socket);
    let request;
    try { request = JSON.parse(text); } catch { return socket.close(); }
    const { n, ask, ...data } = request;
    const reply = (answer) => socket.send(JSON.stringify({ n, ...answer }));
    try {
      const [who, run] = Object.hasOwn(ASKS, ask) ? ASKS[ask] : refuse('Unknown request.');
      if (who !== 'anyone') {
        need(session.sub, 'Log in first.');
        session.account = this.row('SELECT * FROM accounts WHERE sub = ?', session.sub);
        need(session.account, 'Log in first.');
        if (who === 'talker') need(session.account.status === 'in' && session.account.vault, 'This trial is by invitation.');
        if (who === 'reader') need(['in', 'removed'].includes(session.account.status), 'This trial is by invitation.');
        if (who === 'owner') need(this.isOwner(session.account), 'Unknown request.');
      }
      reply({ ok: (await run.call(this, session, data, socket)) ?? null });
    } catch (error) {
      if (!(error instanceof Refusal)) this.onError?.(error);
      reply({ error: error instanceof Refusal ? error.message : 'Something went wrong.', ...(error.code && { code: error.code }) });
    }
  }
  tell(sub, event, except) {
    for (const [socket, session] of this.sockets) if (session.sub === sub && socket !== except) socket.send(JSON.stringify(event));
  }

  // --- people
  isOwner(account) { return account.user_id === this.env.owner; }
  me(account) {
    return { sub: account.sub, handle: account.handle, status: account.status, owner: this.isOwner(account), keyId: account.key_id, hasVault: !!account.vault };
  }
  async remilia(path, headers) {
    const response = await this.fetch(path, { headers });
    need(response.ok, response.status === 404 ? 'Nobody has that handle.' : 'RemiliaNET did not answer.');
    return response.json();
  }
  // Asked from here and not from people's browsers, so that RemiliaNET does not learn who looks up whom.
  async profile(handle) {
    const known = this.profiles.get(handle.toLowerCase());
    if (known?.until > this.now()) return known.profile;
    const { user } = await this.remilia(`${this.env.api}/users/${encodeURIComponent(handle)}`);
    const profile = { userId: user.userId, handle: user.username, name: user.displayName || user.username, bio: user.bio ?? '', picture: user.pfpUrl ?? '', hue: Number(user.color) || 0 };
    this.profiles.set(handle.toLowerCase(), { until: this.now() + 10 * 60_000, profile });
    return profile;
  }
  // All of a person's keys, each with the proof that it is theirs. The old ones still open old messages.
  person(sub) {
    const account = this.row('SELECT * FROM accounts WHERE sub = ?', sub);
    need(account, 'That person is not here.');
    const keys = this.rows('SELECT key_id, proof FROM keys WHERE sub = ? ORDER BY at', sub).map((k) => ({ keyId: k.key_id, proof: JSON.parse(k.proof) }));
    return { sub, handle: account.handle, keyId: account.key_id, gone: account.status === 'gone', keys };
  }
  adopt(sub, { id, proof }) {
    this.sql.exec('INSERT OR REPLACE INTO keys VALUES (?, ?, ?, ?)', id, sub, JSON.stringify(proof), this.now());
    this.sql.exec('UPDATE accounts SET key_id = ?, vault = NULL WHERE sub = ?', id, sub);
  }
  others(sub) { return this.rows('SELECT DISTINCT other FROM sides WHERE sub = ?', sub).map((s) => s.other); }

  // --- messages
  async chat(a, b) { return (await sha256(`chat|${[a, b].sort().join('|')}`)).slice(0, 22); }
  async sides(me, other) {
    const chat = await this.chat(me, other);
    this.sql.exec('INSERT OR IGNORE INTO sides (chat, sub, other) VALUES (?, ?, ?)', chat, me, other);
    this.sql.exec('INSERT OR IGNORE INTO sides (chat, sub, other) VALUES (?, ?, ?)', chat, other, me);
    return { chat, mine: this.row('SELECT * FROM sides WHERE chat = ? AND sub = ?', chat, me), theirs: this.row('SELECT * FROM sides WHERE chat = ? AND sub = ?', chat, other) };
  }
  // What `sub` may see of a chat: not what they hid, nor what was sent while they had the other person blocked.
  visible(chat, sub, hidden, { before = Number.MAX_SAFE_INTEGER, limit = PAGE } = {}) {
    return this.rows(`SELECT m.* FROM messages m LEFT JOIN unwanted u ON u.chat = m.chat AND u.seq = m.seq
      WHERE m.chat = ? AND m.seq > ? AND m.seq < ? AND (u.seq IS NULL OR m.sender = ?) ORDER BY m.seq DESC LIMIT ?`, chat, hidden, before, sub, limit).reverse().map(asMessage);
  }
}
const asMessage = (m) => ({ seq: m.seq, id: m.id, from: m.sender, at: m.at, ...(m.envelope ? { envelope: JSON.parse(m.envelope) } : { deleted: true }) });

// Who may ask, and what happens. anyone; someone (logged in); reader; talker; owner.
const ASKS = {
  // --- getting in
  ticket: ['anyone', function () {
    this.sql.exec('DELETE FROM tickets WHERE until < ?', this.now());
    const ticket = toB64(random());
    this.sql.exec('INSERT INTO tickets VALUES (?, ?)', ticket, this.now() + TICKET_LIFE);
    return ticket;
  }],
  enter: ['anyone', async function (session, { device, signature }) {
    const known = this.row('SELECT * FROM devices WHERE id = ?', String(device));
    need(known && isText(signature, 200) && await checkEntry(JSON.parse(known.public_key), session.challenge, signature), 'Log in again.');
    this.sql.exec('UPDATE devices SET seen_at = ? WHERE id = ?', this.now(), known.id);
    Object.assign(session, { sub: known.sub, device: known.id });
    return this.me(this.row('SELECT * FROM accounts WHERE sub = ?', known.sub));
  }],
  login: ['anyone', async function (session, { proof, accessToken, name }) {
    need(proof && [proof.idToken, accessToken].every((t) => isText(t, 8000)) && isText(proof.ticket, 60) && isText(proof.salt, 60), 'Log in again.');
    const fresh = this.row('DELETE FROM tickets WHERE ticket = ? AND until >= ? RETURNING ticket', proof.ticket, this.now());
    need(fresh, 'That login took too long. Try again.');
    const jwks = await this.remilia(`${this.env.issuer}/protocol/openid-connect/certs`);
    const { claims, alg } = await checkProof(proof, { jwks, issuer: this.env.issuer, clientId: this.env.clientId, now: this.now() / 1000 }).catch((e) => refuse(`Login refused: ${e.message}.`));
    // The access token says which userId this is. `at_hash` ties it to the same login. It is used once and not kept.
    need(claims.at_hash === (await halfHash(alg, accessToken)), 'Login refused: the tokens are from different logins.');
    const { user } = await this.remilia(`${this.env.api}/me`, { Authorization: `Bearer ${accessToken}` });
    const handle = handleOf(claims);
    need(handle && same(handle, user.username), 'Login refused: the handles do not match.');

    const { sub } = claims;
    this.sql.exec(`INSERT INTO accounts (sub, user_id, handle, status) VALUES (?, ?, ?, ?)
      ON CONFLICT (sub) DO UPDATE SET handle = excluded.handle, status = CASE status WHEN 'gone' THEN 'out' ELSE status END`, sub, user.userId, user.username, user.userId === this.env.owner ? 'in' : 'out');
    const device = await keyId(proof.deviceKey);
    this.sql.exec('INSERT OR REPLACE INTO devices VALUES (?, ?, ?, ?, ?)', device, sub, JSON.stringify(proof.deviceKey), String(name ?? '').slice(0, 40), this.now());
    Object.assign(session, { sub, device });
    const offered = { id: await keyId(proof.accountKey), proof: { idToken: proof.idToken, ticket: proof.ticket, salt: proof.salt, deviceKey: proof.deviceKey, accountKey: proof.accountKey } };
    const account = this.row('SELECT * FROM accounts WHERE sub = ?', sub);
    if (account.vault) session.pending = offered;   // only used if the person decides to start over
    else {
      // Without a vault, the current key never locked a message. Nobody will miss it.
      this.sql.exec('DELETE FROM keys WHERE key_id = ?', account.key_id);
      this.adopt(sub, offered);
    }
    return { me: this.me(this.row('SELECT * FROM accounts WHERE sub = ?', sub)), device };
  }],
  startOver: ['someone', function (session) {
    need(session.pending, 'Log in again to start over.');
    this.adopt(session.sub, session.pending);
    session.pending = null;
    for (const other of this.others(session.sub)) this.tell(other, { event: 'key', sub: session.sub });
    return this.me(this.row('SELECT * FROM accounts WHERE sub = ?', session.sub));
  }],

  // --- invitation
  request: ['someone', function (session) {
    if (session.account.status === 'out') {
      this.sql.exec(`UPDATE accounts SET status = 'asked', asked_at = ? WHERE sub = ?`, this.now(), session.sub);
      const owner = this.row('SELECT sub FROM accounts WHERE user_id = ?', this.env.owner);
      if (owner) this.tell(owner.sub, { event: 'request' });
    }
    return this.me(this.row('SELECT * FROM accounts WHERE sub = ?', session.sub));
  }],
  requests: ['owner', function () { return this.rows(`SELECT sub, handle, status, asked_at AS at FROM accounts WHERE status IN ('asked', 'in', 'removed') AND user_id != ? ORDER BY status = 'asked' DESC, asked_at DESC`, this.env.owner); }],
  approve: ['owner', function (session, { sub }) {
    this.sql.exec(`UPDATE accounts SET status = 'in' WHERE sub = ? AND status IN ('asked', 'removed')`, String(sub));
    this.tell(sub, { event: 'status' });
  }],
  remove: ['owner', function (session, { sub }) {
    this.sql.exec(`UPDATE accounts SET status = 'removed' WHERE sub = ? AND status = 'in' AND user_id != ?`, String(sub), this.env.owner);
    this.tell(sub, { event: 'status' });
  }],

  // --- vault
  vault: ['someone', (session) => JSON.parse(session.account.vault)],
  lock: ['someone', function (session, { vault }) {
    need(session.account.status === 'in' && !session.account.vault, 'This account already has a vault.');
    const text = JSON.stringify(vault);
    need(vault?.sealed && vault.boxes?.length === 1 && text.length < 4000, 'That is not a vault.');
    this.sql.exec('UPDATE accounts SET vault = ? WHERE sub = ?', text, session.sub);
    return this.me(this.row('SELECT * FROM accounts WHERE sub = ?', session.sub));
  }],
  addBox: ['someone', function (session, { box }) {
    const vault = JSON.parse(session.account.vault);
    need(['passkey', 'backup'].includes(box?.kind) && JSON.stringify(box).length < 1500 && vault.boxes.length < 10, 'That box does not fit.');
    vault.boxes = [...vault.boxes.filter((b) => b.kind !== 'backup' || box.kind !== 'backup'), box];   // one backup key at a time
    this.sql.exec('UPDATE accounts SET vault = ? WHERE sub = ?', JSON.stringify(vault), session.sub);
  }],

  // --- people
  find: ['talker', async function (session, { handle }) {
    need(isText(handle, 60), 'Write a ~handle.');
    const profile = await this.profile(handle.trim().replace(/^~/, ''));
    const account = this.row(`SELECT sub FROM accounts WHERE user_id = ? AND status = 'in' AND vault IS NOT NULL`, profile.userId);
    return { profile, person: account ? this.person(account.sub) : null };
  }],
  // People already here whose handle contains what was typed.
  search: ['talker', async function (session, { text }) {
    const typed = String(text ?? '').trim().replace(/^~/, '');
    if (typed.length < 2 || typed.length > 60) return [];
    const like = `%${typed.replace(/[\\%_]/g, '\\$&')}%`;
    const found = this.rows(`SELECT sub, handle FROM accounts WHERE status = 'in' AND vault IS NOT NULL AND sub != ? AND handle LIKE ? ESCAPE '\\' ORDER BY length(handle), handle LIMIT 20`, session.sub, like);
    return Promise.all(found.map(async ({ sub, handle }) => ({ person: { sub, handle }, profile: await this.profile(handle).catch(() => null) })));
  }],
  person: ['reader', async function (session, { sub }) {
    const around = session.account.status === 'in' && this.row(`SELECT 1 FROM accounts WHERE sub = ? AND status = 'in'`, String(sub));
    need(sub === session.sub || around || this.others(session.sub).includes(sub), 'That person is not here.');
    const person = this.person(sub);
    return { person, profile: person.gone ? null : await this.profile(person.handle).catch(() => null) };
  }],

  // --- talking
  send: ['talker', async function (session, { to, message }) {
    need(isText(to, 80) && to !== session.sub && isText(message?.id, 40) && isText(message.box, 14_000) && isText(message.iv, 40), 'That message cannot be sent.');
    const other = this.row('SELECT * FROM accounts WHERE sub = ?', to);
    need(other?.status === 'in', 'That person is not here any more.');
    if (message.fromKey !== session.account.key_id || message.toKey !== other.key_id) throw Object.assign(new Refusal('The keys changed.'), { code: 'keys' });
    const { chat, mine, theirs } = await this.sides(session.sub, to);
    need(!mine.blocked, 'You blocked this person.');
    const envelope = JSON.stringify({ fromKey: message.fromKey, toKey: message.toKey, iv: message.iv, box: message.box });
    const twice = this.row('SELECT * FROM messages WHERE chat = ? AND id = ?', chat, message.id);
    if (twice) return asMessage(twice);   // a retry: it had arrived
    const { seq } = this.row('SELECT COALESCE(MAX(seq), 0) + 1 AS seq FROM messages WHERE chat = ?', chat);
    this.sql.exec('INSERT INTO messages VALUES (?, ?, ?, ?, ?, ?)', chat, seq, message.id, session.sub, this.now(), envelope);
    // The sender is not told about the block.
    if (theirs.blocked) this.sql.exec('INSERT INTO unwanted VALUES (?, ?)', chat, seq);
    const sent = asMessage(this.row('SELECT * FROM messages WHERE chat = ? AND seq = ?', chat, seq));
    this.sql.exec('UPDATE sides SET seen = ? WHERE chat = ? AND sub = ?', seq, chat, session.sub);
    this.tell(session.sub, { event: 'message', with: to, message: sent });
    if (!theirs.blocked) this.tell(to, { event: 'message', with: session.sub, message: sent });
    return sent;
  }],
  chats: ['reader', async function (session) {
    const list = [];
    for (const side of this.rows('SELECT * FROM sides WHERE sub = ?', session.sub)) {
      const [last] = this.visible(side.chat, session.sub, side.hidden, { limit: 1 });
      if (!last) continue;
      const unread = this.visible(side.chat, session.sub, Math.max(side.hidden, side.seen), { limit: 100 }).filter((m) => m.from !== session.sub && !m.deleted).length;
      list.push({ with: side.other, last, unread, blocked: !!side.blocked });
    }
    return list.sort((a, b) => b.last.at - a.last.at);
  }],
  history: ['reader', async function (session, { with: other, before }) {
    const { chat, mine } = await this.sides(session.sub, String(other));
    const messages = this.visible(chat, session.sub, mine.hidden, { before: Number(before) || undefined });
    return { messages, seen: mine.seen, blocked: !!mine.blocked, more: messages.length === PAGE };
  }],
  seen: ['reader', async function (session, { with: other, seq }, socket) {
    const { chat } = await this.sides(session.sub, String(other));
    this.sql.exec('UPDATE sides SET seen = MAX(seen, ?) WHERE chat = ? AND sub = ?', Number(seq) || 0, chat, session.sub);
    this.tell(session.sub, { event: 'seen', with: other }, socket);
  }],
  erase: ['reader', async function (session, { with: other, id }) {
    const { chat } = await this.sides(session.sub, String(other));
    const gone = this.row('UPDATE messages SET envelope = NULL WHERE chat = ? AND id = ? AND sender = ? RETURNING seq', chat, String(id), session.sub);
    need(gone, 'Only whoever wrote a message can delete it.');
    for (const [sub, about] of [[session.sub, other], [other, session.sub]]) this.tell(sub, { event: 'erased', with: about, seq: gone.seq });
  }],
  hide: ['reader', async function (session, { with: other }) {
    const { chat } = await this.sides(session.sub, String(other));
    this.sql.exec('UPDATE sides SET hidden = (SELECT COALESCE(MAX(seq), 0) FROM messages WHERE chat = ?) WHERE chat = ? AND sub = ?', chat, chat, session.sub);
  }],
  block: ['reader', async function (session, { with: other, on }) {
    const { chat } = await this.sides(session.sub, String(other));
    this.sql.exec('UPDATE sides SET blocked = ? WHERE chat = ? AND sub = ?', on ? 1 : 0, chat, session.sub);
  }],
  blocked: ['reader', function (session) { return this.rows('SELECT s.other AS sub, a.handle FROM sides s JOIN accounts a ON a.sub = s.other WHERE s.sub = ? AND s.blocked = 1', session.sub); }],

  // --- devices and leaving
  devices: ['someone', function (session) {
    return this.rows('SELECT id, name, seen_at AS at FROM devices WHERE sub = ? ORDER BY seen_at DESC', session.sub).map((d) => ({ ...d, here: d.id === session.device }));
  }],
  forget: ['someone', function (session, { device }) {
    this.sql.exec('DELETE FROM devices WHERE id = ? AND sub = ?', String(device), session.sub);
    for (const [socket, other] of this.sockets) if (other.sub === session.sub && other.device === device && other !== session) { this.sockets.delete(socket); socket.close(); }
  }],
  leave: ['someone', function (session) {
    // The other person keeps the conversation, so the messages, the handle and the public keys stay.
    this.sql.exec('DELETE FROM devices WHERE sub = ?', session.sub);
    this.sql.exec(`UPDATE accounts SET status = 'gone', vault = NULL, asked_at = NULL WHERE sub = ?`, session.sub);
    for (const other of this.others(session.sub)) this.tell(other, { event: 'key', sub: session.sub });
    for (const [socket, other] of this.sockets) if (other.sub === session.sub && other !== session) { this.sockets.delete(socket); socket.close(); }
    session.sub = null;
  }],
};

// OpenID Connect's at_hash: the first half of the hash that goes with the signature.
export async function halfHash(alg, token) {
  const digest = new Uint8Array(await crypto.subtle.digest(alg === 'EdDSA' ? 'SHA-512' : 'SHA-256', utf8(token)));
  must(digest.length, 'no digest');
  return toB64(digest.slice(0, digest.length / 2));
}
