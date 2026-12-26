// Everything the app does, without a screen: getting in, the vault, and messages. Locking and opening happen here, in
// the person's browser, and nowhere else.

import { fromB64, random, sha256, toB64, toText } from './bytes.js';
import { checkProof, commitment, handleOf, keyId } from './proof.js';
import { holdAccountKey, lockMessage, makeAccountKey, makeDeviceKey, openMessage, sharedKey, signEntry } from './keys.js';
import { backupSecret, createPasskey, makeBackupKey, makeBox, makeVault, openBox, openVault, usePasskey } from './vault.js';

// Someone can log in on two devices and start over on the older login, up to an hour later (`offers`, in server/hub.js).
const LATE = 3600;

export class Client extends EventTarget {
  // store: { get, set, delete, clear }, all async, able to keep CryptoKeys.
  constructor({ config, store, origin, deviceName = '', passkeys = { create: createPasskey, use: usePasskey }, fetch = (...a) => globalThis.fetch(...a) }) {
    super();
    Object.assign(this, { config, store, origin, deviceName, passkeys, fetch });
    this.oidc = `${config.ISSUER}/protocol/openid-connect`;
    this.api = `${new URL(config.ISSUER).origin}/api/v1`;
    this.asked = new Map();
    this.people = new Map();
    this.shared = new Map();
    this.count = 0;
    this.me = null;
  }
  emit(type, detail) { this.dispatchEvent(Object.assign(new Event(type), { detail })); }

  // --- line to the server
  connect() {
    this.line ??= new Promise((ready, fail) => {
      const socket = new WebSocket(this.config.SERVER);
      socket.onmessage = ({ data }) => {
        const message = JSON.parse(data);
        if (message.hello) { this.socket = socket; this.tries = 0; return ready(message.hello); }
        if (message.event) return this.heard(message);
        const { ok, fail: no } = this.asked.get(message.n) ?? {};
        this.asked.delete(message.n);
        if (message.error) no?.(Object.assign(new Error(message.error), { code: message.code })); else ok?.(message.ok);
      };
      socket.onclose = () => {
        fail(new Error('No connection.'));
        this.socket = this.line = null;
        for (const { fail: no } of this.asked.values()) no(new Error('No connection.'));
        this.asked.clear();
        this.emit('line', { up: false });
        if (this.wanted) this.again = setTimeout(() => this.start().catch(() => {}), Math.min(30_000, 500 * 2 ** (this.tries = (this.tries ?? 0) + 1)));
      };
    });
    return this.line;
  }
  async ask(what, data = {}) {
    await this.connect();
    return new Promise((ok, fail) => {
      const n = ++this.count;
      this.asked.set(n, { ok, fail });
      this.socket.send(JSON.stringify({ n, ask: what, ...data }));
    });
  }
  stop() { this.wanted = false; clearTimeout(this.again); this.socket?.close(); }

  // --- where this person stands. login, invite, asked, lock, open, ready
  async start() {
    this.wanted = true;
    const hello = await this.connect();
    const device = await this.store.get('device');
    if (device) {
      try { this.me = await this.ask('enter', { device: device.id, signature: await signEntry(device.privateKey, hello) }); } catch (error) {
        if (error.message !== 'Log in again.') throw error;
        await this.forgetEverything();
      }
    }
    this.account = await this.store.get('account');
    this.emit('line', { up: true });
    return this.where();
  }
  async where() {
    if (!this.me) return 'login';
    if (this.me.status === 'out') return 'invite';
    if (this.me.status === 'asked') return 'asked';
    if (this.account?.keyId === this.me.keyId) return 'ready';
    if (this.me.hasVault) return 'open';
    return (await this.store.get('fresh'))?.keyId === this.me.keyId ? 'lock' : 'login';
  }
  async forgetEverything() {
    this.me = this.account = null;
    this.people.clear();
    this.shared.clear();
    await this.store.clear();
  }

  // --- login
  async loginAddress() {
    const ticket = await this.ask('ticket');
    const [device, account] = [await makeDeviceKey(), await makeAccountKey()];
    const trip = { ticket, salt: toB64(random()), state: toB64(random()), verifier: toB64(random(48)), device, account };
    await this.store.set('trip', trip);
    const nonce = await commitment({ ticket, salt: trip.salt, deviceKey: device.publicKey, accountKey: account.publicKey });
    return `${this.oidc}/auth?${new URLSearchParams({
      client_id: this.config.CLIENT_ID, response_type: 'code', redirect_uri: `${this.origin}/callback`, scope: 'openid',
      state: trip.state, nonce, code_challenge: await sha256(trip.verifier), code_challenge_method: 'S256',
    })}`;
  }
  async finishLogin(params) {
    const trip = await this.store.get('trip');
    await this.store.delete('trip');
    if (!trip || params.get('state') !== trip.state) throw new Error('This is not where the login started. Try again from here.');
    if (params.get('error')) throw new Error('RemiliaNET did not let you in.');
    const response = await this.fetch(`${this.oidc}/token`, { method: 'POST', body: new URLSearchParams({ grant_type: 'authorization_code', client_id: this.config.CLIENT_ID, code: params.get('code'), redirect_uri: `${this.origin}/callback`, code_verifier: trip.verifier }) });
    if (!response.ok) throw new Error('RemiliaNET did not confirm the login. Try again.');
    const tokens = await response.json();
    const proof = { idToken: tokens.id_token, ticket: trip.ticket, salt: trip.salt, deviceKey: trip.device.publicKey, accountKey: trip.account.publicKey };
    const { me, device } = await this.ask('login', { proof, accessToken: tokens.access_token, name: this.deviceName });
    this.me = me;
    await this.store.set('device', { id: device, privateKey: trip.device.privateKey });
    await this.store.set('fresh', { keyId: await keyId(trip.account.publicKey), privateJwk: trip.account.privateJwk });
    // People you write to will hold this proof, and with it could end the RemiliaNET session it came from. So it ends now.
    await this.fetch(`${this.oidc}/logout`, { method: 'POST', mode: 'no-cors', credentials: 'omit', body: new URLSearchParams({ id_token_hint: tokens.id_token }) }).catch(() => {});
    return this.where();
  }
  // Once a day, this browser asks RemiliaNET how its own person looks now. Says false if the handle is not theirs any more.
  async refreshLooks() {
    if (Date.now() - ((await this.store.get('looked')) ?? 0) < 20 * 3_600_000) return true;
    const response = await this.fetch(`${this.api}/users/${encodeURIComponent(this.me.handle)}`);
    if (!response.ok && response.status !== 404) return true;
    const user = response.ok ? (await response.json()).user : null;
    if (user?.userId !== this.me.profile.userId) return false;
    const { displayName, pfpUrl, bio, color } = user;
    this.me = await this.ask('looks', { user: { displayName, pfpUrl, bio, color } });
    await this.store.set('looked', Date.now());
    return true;
  }
  async request() { this.me = await this.ask('request'); return this.where(); }

  // --- vault
  async hold(privateJwk) {
    const { kty, crv, x, y } = privateJwk;
    this.account = { keyId: await keyId({ kty, crv, x, y }), privateKey: await holdAccountKey(privateJwk) };
    if (this.account.keyId !== this.me.keyId) throw new Error('That vault is from another account.');
    await this.store.set('account', this.account);
    await this.store.delete('fresh');
    return this.where();
  }
  userId() { return sha256(`remitalk/v1/user|${this.me.sub}`); }
  async lock(kind) {
    const { privateJwk } = await this.store.get('fresh');
    const { vaultKey, sealed } = await makeVault(privateJwk);
    let [box, backupKey] = [];
    if (kind === 'backup') {
      backupKey = makeBackupKey();
      box = await makeBox('backup', backupSecret(backupKey), vaultKey);
    } else {
      const { id, secret } = await this.passkeys.create({ handle: this.me.handle, userId: await this.userId() });
      box = await makeBox('passkey', secret, vaultKey, { id });
    }
    this.me = await this.ask('lock', { vault: { sealed, boxes: [box] } });
    await this.hold(privateJwk);
    return backupKey;
  }
  async vaultKey(vault, typed) {
    if (typed) {
      const box = vault.boxes.find((b) => b.kind === 'backup');
      if (!box) throw new Error('This account has no backup key.');
      return openBox(box, backupSecret(typed));
    }
    const boxes = vault.boxes.filter((b) => b.kind === 'passkey');
    if (!boxes.length) throw new Error('This account has no passkey. Use the backup key.');
    const { id, secret } = await this.passkeys.use(boxes.map((b) => b.id));
    return openBox(boxes.find((b) => b.id === id) ?? boxes[0], secret);
  }
  async open(typed) {
    const vault = await this.ask('vault');
    return this.hold(await openVault(await this.vaultKey(vault, typed), vault.sealed));
  }
  async ways() { return (await this.ask('vault')).boxes.map((b) => b.kind); }
  async addBackupKey() {
    const vault = await this.ask('vault');
    const vaultKey = await this.vaultKey(vault);
    const backupKey = makeBackupKey();
    await this.ask('addBox', { box: await makeBox('backup', backupSecret(backupKey), vaultKey) });
    return backupKey;
  }
  async startOver() { this.me = await this.ask('startOver'); return this.where(); }

  // --- people. A key is only used after checking RemiliaNET's signature here, with keys asked from RemiliaNET itself.
  // What was checked once is remembered here, so messages open even if RemiliaNET does not answer or signs with another key.
  // The handle is only a label, and it comes from the newest signature: what the server says it is does not count.
  async check({ sub, keys, named, ...person }) {
    const known = await this.store.get(`person|${sub}`);
    const checked = new Map(known?.keys);
    let settled = true;
    let name = known?.name ?? [...checked.values()].sort((a, b) => b.at - a.at)[0];
    const print = named && await sha256(String(named.idToken));
    for (const { keyId: id, proof } of [...keys, ...(named && print !== name?.print ? [{ proof: named }] : [])]) {
      if (checked.has(id)) continue;
      const signers = await this.signers();
      const { kid } = JSON.parse(toText(fromB64(proof.idToken.split('.')[0])));
      if (!signers.some((k) => k.kid === kid)) { settled = false; this.jwks = null; continue; }      // cannot tell yet: ask again next time
      const { claims } = await checkProof(proof, { jwks: { keys: signers }, issuer: this.config.ISSUER, clientId: this.config.CLIENT_ID });
      if (claims.sub !== sub || (id && (await keyId(proof.accountKey)) !== id)) throw new Error('The server gave a key that is not this person’s.');
      if (!name || claims.iat >= name.at) name = { handle: handleOf(claims), at: claims.iat, print: id ? null : print };
      if (id) checked.set(id, { publicKey: proof.accountKey, handle: handleOf(claims), at: claims.iat });
    }
    person.handle = name?.handle ?? person.handle;      // without any signature nothing opens and nothing is sent
    if (!keys.some((k) => k.keyId === person.keyId)) throw new Error('The server gave a key that is not this person’s.');
    // A key that was replaced does not come back: it may have been replaced because someone else had it.
    const [now, last] = [checked.get(person.keyId), checked.get(known?.current)];
    const stale = !!now && !!last && person.keyId !== known.current && (known.keys.has(person.keyId) || now.at < last.at - LATE);
    if (stale) return { sub, ...person, keyId: known.current, keys: checked, stale };
    await this.store.set(`person|${sub}`, { keys: checked, name, current: now ? person.keyId : known?.current });
    return { sub, ...person, keys: checked, settled };
  }
  // The keys RemiliaNET signs with: today's, and the copy that comes with this app.
  async signers() {
    this.jwks ??= this.fetch(`${this.oidc}/certs`).then(async (response) => (response.ok ? (await response.json()).keys : null)).catch(() => null);
    const today = await this.jwks;
    if (!today) this.jwks = null;
    return [...(today ?? []), ...(this.config.REMILIA_KEYS ?? [])];
  }
  // The key to write to someone with, or the reason not to.
  keyFor(person) {
    if (person.stale) throw new Error(`The server gave an old key of ~${person.handle}. It was not used.`);
    if (!person.keys.has(person.keyId)) throw new Error(`Could not check ~${person.handle}’s key with RemiliaNET. Try again later.`);
    return person.keys.get(person.keyId);
  }
  // Handles change hands. Before writing to someone for the first time, this browser asks RemiliaNET whose the handle is
  // today, and does not take the server's word for it.
  async find(handle) {
    const found = await this.ask('find', { handle });
    if (!found) return null;
    const person = await this.check(found.person);
    const { handle: written } = person;
    this.keyFor(person);
    if (written.toLowerCase() !== handle.trim().replace(/^~/, '').toLowerCase()) throw new Error('The server gave another person.');
    const response = await this.fetch(`${this.api}/users/${encodeURIComponent(written)}`).catch(() => null);
    if (!response?.ok && response?.status !== 404) throw new Error('RemiliaNET did not answer. Try again.');
    const today = response.ok ? (await response.json()).user : null;
    if (today?.userId !== person.userId) throw new Error(`~${written} is someone else’s handle now. Whoever had it has to log in again.`);
    this.people.set(person.sub, Promise.resolve({ person, profile: found.profile }));
    return { person, profile: found.profile };
  }
  person(sub) {
    if (!this.people.has(sub)) this.people.set(sub, this.ask('person', { sub }).then(async ({ person, profile }) => ({ person: await this.check(person), profile })));
    const found = this.people.get(sub);
    const forget = () => { if (this.people.get(sub) === found) this.people.delete(sub); };
    found.then(({ person }) => { if (!person.settled) forget(); }, forget);
    return found;
  }
  secretWith(theirKeyId, publicKey) {
    if (!this.shared.has(theirKeyId)) this.shared.set(theirKeyId, sharedKey(this.account.privateKey, publicKey, [this.account.keyId, theirKeyId]));
    return this.shared.get(theirKeyId);
  }
  // The same on both sides if nobody is in the middle.
  async safetyCode(sub) {
    const { person } = await this.person(sub);
    this.keyFor(person);
    const digest = fromB64(await sha256(`remitalk/v1/safety|${[this.account.keyId, person.keyId].sort().join('|')}`));
    return Array.from({ length: 6 }, (_, i) => String(((digest[i * 3] << 16) | (digest[i * 3 + 1] << 8) | digest[i * 3 + 2]) % 100_000).padStart(5, '0')).join(' ');
  }

  // --- messages
  async read(sub, { envelope, ...message }) {
    if (!envelope) return message;
    const mine = message.from === this.me.sub;
    const [myKey, theirKey] = mine ? [envelope.fromKey, envelope.toKey] : [envelope.toKey, envelope.fromKey];
    // Locked with a key from before starting over. If the keys come crossed, the server changed who wrote.
    if (myKey !== this.account.keyId) return { ...message, theirKey, [theirKey === this.account.keyId ? 'broken' : 'lost']: true };
    const known = await this.person(sub).then(({ person }) => person.keys.get(theirKey), () => null);
    if (!known) return { ...message, theirKey, unchecked: true };
    try {
      const key = await this.secretWith(theirKey, known.publicKey);
      return { ...message, theirKey, content: await openMessage(key, { ...envelope, id: message.id, from: message.from, to: mine ? sub : this.me.sub }) };
    } catch { return { ...message, theirKey, broken: true }; }
  }
  async send(sub, text, id = toB64(random(12))) {
    for (let tries = 0; ; tries++) {
      const { person } = await this.person(sub);
      const key = await this.secretWith(person.keyId, this.keyFor(person).publicKey);
      const envelope = { id, from: this.me.sub, to: sub, fromKey: this.account.keyId, toKey: person.keyId };
      const { iv, box, fromKey, toKey } = await lockMessage(key, envelope, { type: 'text', text });
      try { return await this.read(sub, await this.ask('send', { to: sub, message: { id, fromKey, toKey, iv, box } })); } catch (error) {
        if (error.code !== 'keys' || tries) throw error;
        this.people.delete(sub);   // they started over: get the new key, check it and lock again
      }
    }
  }
  async chats() {
    return Promise.all((await this.ask('chats')).map(async (chat) => ({ ...chat, last: await this.read(chat.with, chat.last), ...(await this.person(chat.with).catch(() => ({}))) })));
  }
  async history(sub, before) {
    const { messages, ...rest } = await this.ask('history', { with: sub, before });
    return { ...rest, messages: await Promise.all(messages.map((m) => this.read(sub, m))) };
  }
  async everything(sub) {
    const all = [];
    for (let before; ;) {
      const { messages, more } = await this.history(sub, before);
      all.unshift(...messages);
      if (!more) return all;
      before = messages[0].seq;
    }
  }
  async heard(event) {
    if (event.event === 'key') { this.people.delete(event.sub); return this.emit('key', { with: event.sub }); }
    if (event.event === 'status') { await this.start().catch(() => {}); return this.emit('status'); }
    if (event.event === 'message' && !this.account) return;      // logged in, with the vault still closed
    if (event.event === 'message') return this.emit('message', { with: event.with, message: await this.read(event.with, event.message) });
    this.emit(event.event, event);
  }
  async leave() { await this.ask('leave'); await this.forgetEverything(); }
  async logOut() { await this.ask('forget', { device: (await this.store.get('device')).id }); await this.forgetEverything(); }
}
