// The server: keeps locked messages, puts them in order and hands them out. It has no way to open one.
//
// Runs in a Cloudflare Durable Object (server/worker.js) or on a computer (server/node.mjs). It needs `sql.exec(query,
// ...values)`, which returns rows, and sockets with `send`, `close` and `keep`: a session has to outlive this object,
// because Cloudflare puts it to sleep when nobody is writing. It writes no logs.

import { must, random, sha256, toB64, utf8 } from '../bytes.js';
import { checkEntry } from '../keys.js';
import { checkProof, handleOf, keyId } from '../proof.js';

const TABLES = `
  CREATE TABLE IF NOT EXISTS accounts (sub TEXT PRIMARY KEY, user_id INTEGER UNIQUE, handle TEXT, status TEXT, asked_at INTEGER, key_id TEXT, vault TEXT, profile TEXT);
  CREATE TABLE IF NOT EXISTS keys (key_id TEXT PRIMARY KEY, sub TEXT, proof TEXT, at INTEGER);
  CREATE TABLE IF NOT EXISTS names (sub TEXT PRIMARY KEY, proof TEXT, at INTEGER);
  CREATE TABLE IF NOT EXISTS devices (id TEXT PRIMARY KEY, sub TEXT, public_key TEXT, name TEXT, seen_at INTEGER);
  CREATE TABLE IF NOT EXISTS offers (device TEXT PRIMARY KEY, key_id TEXT, proof TEXT, until INTEGER);
  CREATE TABLE IF NOT EXISTS notices (device TEXT PRIMARY KEY, sub TEXT, address TEXT, at INTEGER DEFAULT 0);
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
  // env: { issuer, api, clientId, owner, invited } — owner is the userId of whoever lets people in; invited, a list of
  // userIds that do not have to ask.
  // notify(address): sends an empty push, and says whether the address still exists.
  constructor({ sql, env, fetch = (...a) => globalThis.fetch(...a), now = Date.now, onError, notify = async () => true }) {
    Object.assign(this, { sql, env, fetch, now, onError, notify });
    this.sockets = new Map();       // socket -> { challenge, sub, device, away }
    for (const table of TABLES.trim().split(/;\s*/).filter(Boolean)) sql.exec(table);
  }
  rows(query, ...values) { return [...this.sql.exec(query, ...values)]; }
  row(query, ...values) { return this.rows(query, ...values)[0]; }

  // --- sockets
  open(socket) {
    const session = { challenge: toB64(random()) };
    this.sockets.set(socket, session);
    socket.keep?.(session);
    socket.send(JSON.stringify({ hello: session.challenge }));
  }
  back(socket, session) { this.sockets.set(socket, session); }
  closed(socket) { this.sockets.delete(socket); }
  async receive(socket, text) {
    const session = this.sockets.get(socket);
    if (!session) return socket.close();
    let request;
    try { request = JSON.parse(text); } catch { return socket.close(); }
    const { n, ask, ...data } = request;
    const reply = (answer) => socket.send(JSON.stringify({ n, ...answer }));
    try {
      const [who, run] = Object.hasOwn(ASKS, ask) ? ASKS[ask] : refuse('Unknown request.');
      if (who !== 'anyone') {
        need(session.sub, 'Log in first.');
        const account = this.account(session.sub);
        need(account, 'Log in first.');
        if (who === 'talker') need(account.status === 'in' && account.vault, 'This trial is by invitation.');
        if (who === 'reader') need(['in', 'removed'].includes(account.status), 'This trial is by invitation.');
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
  tell(sub, event, except) {
    for (const [socket, session] of this.sockets) if (session.sub === sub && socket !== except) socket.send(JSON.stringify(event));
  }

  // A push for each of a person's devices that is not looking. It says nothing: only that something arrived.
  async wake(sub) {
    const looking = new Set([...this.sockets.values()].filter((s) => s.sub === sub && !s.away).map((s) => s.device));
    const devices = this.rows('SELECT * FROM notices WHERE sub = ? AND at < ?', sub, this.now() - 3000).filter((d) => !looking.has(d.device));
    await Promise.all(devices.map(async ({ device, address }) => {
      this.sql.exec('UPDATE notices SET at = ? WHERE device = ?', this.now(), device);
      const exists = await this.notify(address).catch((error) => { this.onError?.(error); return true; });
      if (!exists) this.sql.exec('DELETE FROM notices WHERE device = ?', device);
    }));
  }

  // --- people
  account(sub) { return this.row('SELECT * FROM accounts WHERE sub = ?', sub); }
  isOwner(account) { return account.user_id === this.env.owner; }
  me(account) {
    return { sub: account.sub, handle: account.handle, status: account.status, owner: this.isOwner(account), keyId: account.key_id, hasVault: !!account.vault, profile: JSON.parse(account.profile) };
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
    need(account, 'That person is not here.');
    const profile = account.status === 'gone' ? null : JSON.parse(account.profile);
    const keys = this.rows('SELECT key_id, proof FROM keys WHERE sub = ? ORDER BY at', sub).map((k) => ({ keyId: k.key_id, proof: JSON.parse(k.proof) }));
    const last = this.row('SELECT proof FROM names WHERE sub = ?', sub);
    return { person: { sub, userId: account.user_id, handle: account.handle, keyId: account.key_id, gone: account.status === 'gone', keys, ...(last && { named: JSON.parse(last.proof) }) }, profile };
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
    this.sql.exec('DELETE FROM offers WHERE until < ?', this.now());
    const ticket = toB64(random());
    this.sql.exec('INSERT INTO tickets VALUES (?, ?)', ticket, this.now() + TICKET_LIFE);
    return ticket;
  }],
  enter: ['anyone', async function (session, { device, signature }) {
    const known = this.row('SELECT * FROM devices WHERE id = ?', String(device));
    need(known && isText(signature, 200) && await checkEntry(JSON.parse(known.public_key), session.challenge, signature), 'Log in again.');
    this.sql.exec('UPDATE devices SET seen_at = ? WHERE id = ?', this.now(), known.id);
    Object.assign(session, { sub: known.sub, device: known.id });
    this.welcome(known.sub);
    return this.me(this.account(known.sub));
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
    const returns = this.account(sub)?.status === 'gone';
    const profile = { userId: user.userId, handle: user.username, ...this.looks(user) };
    this.sql.exec(`INSERT INTO accounts (sub, user_id, handle, status, profile) VALUES (?, ?, ?, ?, ?)
      ON CONFLICT (sub) DO UPDATE SET handle = excluded.handle, profile = excluded.profile, status = CASE status WHEN 'gone' THEN 'out' ELSE status END`, sub, user.userId, user.username, user.userId === this.env.owner ? 'in' : 'out', JSON.stringify(profile));
    this.welcome(sub);
    const device = await keyId(proof.deviceKey);
    this.sql.exec('INSERT OR REPLACE INTO devices VALUES (?, ?, ?, ?, ?)', device, sub, JSON.stringify(proof.deviceKey), String(name ?? '').slice(0, 40), this.now());
    Object.assign(session, { sub, device });
    const offered = { id: await keyId(proof.accountKey), proof: { idToken: proof.idToken, ticket: proof.ticket, salt: proof.salt, deviceKey: proof.deviceKey, accountKey: proof.accountKey } };
    const account = this.account(sub);
    this.sql.exec('INSERT OR REPLACE INTO names VALUES (?, ?, ?)', sub, JSON.stringify(offered.proof), this.now());
    // Only used if the person decides to start over.
    if (account.vault) this.sql.exec('INSERT OR REPLACE INTO offers VALUES (?, ?, ?, ?)', device, offered.id, JSON.stringify(offered.proof), this.now() + 60 * 60_000);
    else {
      // Without a vault, the current key never locked a message, and nobody will miss it. Unless there was a vault, and it
      // went with a deleted account: the people who kept those conversations still need that key.
      if (!returns) this.sql.exec('DELETE FROM keys WHERE key_id = ?', account.key_id);
      this.adopt(sub, offered);
    }
    return { me: this.me(this.account(sub)), device };
  }],
  // The person's own app brings today's looks. The handle and the userId only change by logging in.
  looks: ['someone', function (session, { user }) {
    const { sub, profile, handle } = this.account(session.sub);
    this.sql.exec('UPDATE accounts SET profile = ? WHERE sub = ?', JSON.stringify({ ...JSON.parse(profile), ...this.looks({ ...user, username: handle }) }), sub);
    return this.me(this.account(sub));
  }],
  startOver: ['someone', function (session) {
    const offer = this.row('DELETE FROM offers WHERE device = ? AND until >= ? RETURNING *', session.device, this.now());
    need(offer, 'Log in again to start over.');
    this.adopt(session.sub, { id: offer.key_id, proof: JSON.parse(offer.proof) });
    for (const other of this.others(session.sub)) this.tell(other, { event: 'key', sub: session.sub });
    return this.me(this.account(session.sub));
  }],

  // --- invitation
  request: ['someone', function (session) {
    if (this.account(session.sub).status === 'out') {
      this.sql.exec(`UPDATE accounts SET status = 'asked', asked_at = ? WHERE sub = ?`, this.now(), session.sub);
      const owner = this.row('SELECT sub FROM accounts WHERE user_id = ?', this.env.owner);
      if (owner) this.tell(owner.sub, { event: 'request' });
    }
    return this.me(this.account(session.sub));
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
  vault: ['someone', function (session) { return JSON.parse(this.account(session.sub).vault); }],
  lock: ['someone', function (session, { vault }) {
    need(this.account(session.sub).status === 'in' && !this.account(session.sub).vault, 'This account already has a vault.');
    const text = JSON.stringify(vault);
    need(vault?.sealed && vault.boxes?.length === 1 && text.length < 4000, 'That is not a vault.');
    this.sql.exec('UPDATE accounts SET vault = ? WHERE sub = ?', text, session.sub);
    return this.me(this.account(session.sub));
  }],
  addBox: ['someone', function (session, { box }) {
    const vault = JSON.parse(this.account(session.sub).vault);
    need(['passkey', 'backup'].includes(box?.kind) && JSON.stringify(box).length < 1500 && vault.boxes.length < 10, 'That box does not fit.');
    vault.boxes = [...vault.boxes.filter((b) => b.kind !== 'backup' || box.kind !== 'backup'), box];   // one backup key at a time
    this.sql.exec('UPDATE accounts SET vault = ? WHERE sub = ?', JSON.stringify(vault), session.sub);
  }],

  // --- people
  // Two accounts can have the same handle here, if one dropped it, the other took it, and the first has not logged in since.
  find: ['talker', function (session, { handle }) {
    need(isText(handle, 60), 'Write a ~handle.');
    const account = this.row(`SELECT sub FROM accounts LEFT JOIN names USING (sub) WHERE handle = ? COLLATE NOCASE AND status = 'in' AND vault IS NOT NULL ORDER BY names.at DESC LIMIT 1`, handle.trim().replace(/^~/, ''));
    return account ? this.person(account.sub) : null;
  }],
  // People already here whose handle, or the name they show, contains what was typed.
  search: ['talker', function (session, { text }) {
    const typed = String(text ?? '').trim().replace(/^~/, '').toLowerCase();
    if (typed.length < 2 || typed.length > 60) return [];
    return this.rows(`SELECT sub, handle, profile FROM accounts WHERE status = 'in' AND vault IS NOT NULL AND sub != ?
      AND (instr(lower(handle), ?) > 0 OR instr(lower(json_extract(profile, '$.name')), ?) > 0) ORDER BY length(handle), handle LIMIT 20`, session.sub, typed, typed)
      .map(({ sub, handle, profile }) => ({ person: { sub, handle }, profile: JSON.parse(profile) }));
  }],
  person: ['reader', function (session, { sub }) {
    const around = this.account(session.sub).status === 'in' && this.row(`SELECT 1 FROM accounts WHERE sub = ? AND status = 'in'`, String(sub));
    need(sub === session.sub || around || this.others(session.sub).includes(sub), 'That person is not here.');
    return this.person(sub);
  }],

  // --- talking
  send: ['talker', async function (session, { to, message }) {
    need(isText(to, 80) && to !== session.sub && isText(message?.id, 40) && isText(message.box, 14_000) && isText(message.iv, 40), 'That message cannot be sent.');
    const other = this.account(to);
    need(other?.status === 'in', 'That person is not here any more.');
    if (message.fromKey !== this.account(session.sub).key_id || message.toKey !== other.key_id) throw Object.assign(new Refusal('The keys changed.'), { code: 'keys' });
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
    if (!theirs.blocked) {
      this.tell(to, { event: 'message', with: session.sub, message: sent });
      this.later(this.wake(to));
    }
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
  // Whether this device is being looked at, and where to send it a push when it is not.
  away: ['someone', function (session, { on }) { session.away = !!on; }],
  notify: ['someone', function (session, { address }) {
    this.sql.exec('DELETE FROM notices WHERE device = ?', session.device);
    if (address === null) return;
    need(isText(address, 1000) && isPushService(address), 'That is not a notification address.');
    this.sql.exec('INSERT INTO notices (device, sub, address) VALUES (?, ?, ?)', session.device, session.sub, address);
  }],
  forget: ['someone', function (session, { device }) {
    this.sql.exec('DELETE FROM notices WHERE device = ? AND sub = ?', String(device), session.sub);
    this.sql.exec('DELETE FROM devices WHERE id = ? AND sub = ?', String(device), session.sub);
    for (const [socket, other] of this.sockets) if (other.sub === session.sub && other.device === device && other !== session) { this.sockets.delete(socket); socket.close(); }
  }],
  leave: ['someone', function (session) {
    // The other person keeps the conversation, so the messages, the handle and the public keys stay.
    this.sql.exec('DELETE FROM devices WHERE sub = ?', session.sub);
    this.sql.exec('DELETE FROM notices WHERE sub = ?', session.sub);
    this.sql.exec(`UPDATE accounts SET status = 'gone', vault = NULL, asked_at = NULL, profile = NULL WHERE sub = ?`, session.sub);
    for (const other of this.others(session.sub)) this.tell(other, { event: 'key', sub: session.sub });
    for (const [socket, other] of this.sockets) if (other.sub === session.sub && other !== session) { this.sockets.delete(socket); socket.close(); }
    session.sub = null;
  }],
};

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
