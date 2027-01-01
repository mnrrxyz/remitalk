// Everything the app does, without a screen: getting in, the vault, and messages. Locking and opening happen here, in
// the person's browser, and nowhere else.
//
// There are two lines to the server. The `front` one says who this is: it brings the vault, the list of people and permits. The
// `back` one says nothing: there go the messages, and nothing on it has a name. Which boxes are whose, and who wrote what, is
// only known here.

import { bellOf, callOf, lockAddress, slotOf } from './bells.js';
import { fromB64, random, sha256, toB64, toText, utf8 } from './bytes.js';
import { Friends, refused } from './friends.js';
import { checkProof, commitment, handleOf, hashOfList, keyId } from './proof.js';
import { holdAccountKey, lockMessage, lockSlip, lockTyping, loginCode, makeAccountKey, makeDeviceKey, openMessage, openSlip, openTyping, ownOf, pairOf, signEntry, together } from './keys.js';
import { Line } from './line.js';
import { arrange, gather, next } from './order.js';
import { brings, CALLS, filesOf, sane, unpack } from './files.js';
import { namedIn } from './words.js';
import { Groups, isGroup } from './groups.js';
import { sizeOf } from './photos.js';
import { cover, sealId, uncover } from './permits.js';
import { backupSecret, createPasskey, makeBackupKey, makeBox, makeVault, openBox, openVault, usePasskey } from './vault.js';

const [PAGE, STOCK] = [60, 5];
const [LARGE, AT_ONCE] = [100, 4];      // for a whole conversation: as many as the server gives, and several pages at a time
const TYPING = 4000;      // between one word that someone is writing and the next
const NOT_YOU = 'The server says you are someone else. Nothing was sent.';
const NOT_HERE = 'That person is not here any more.';

// The day, where this person is.
const today = () => new Date(Date.now() - new Date(Date.now()).getTimezoneOffset() * 60_000).toISOString().slice(0, 10);

export class Client extends EventTarget {
  // store: { get, set, delete, clear }, all async, able to keep CryptoKeys.
  constructor({ config, store, origin, deviceName = '', passkeys = { create: createPasskey, use: usePasskey }, fetch = (...a) => globalThis.fetch(...a) }) {
    super();
    Object.assign(this, { config, store, origin, deviceName, passkeys, fetch });
    this.oidc = `${config.ISSUER}/protocol/openid-connect`;
    this.api = `${new URL(config.ISSUER).origin}/api/v1`;
    this.me = null;
    this.friends = new Friends({ config, store, origin, fetch });
    this.groups = new Groups(this);
    this.reset();
  }
  // What is only good for one account key.
  reset() {
    this.own = this.known = this.members = this.kept = this.named = null;
    this.people = new Map();      // sub -> { person, profile, wrong }
    this.pairs = new Map();       // keyId -> what this person shares with whoever has that key
    this.slips = new Map();       // address -> { address, version, was, data, size }
    this.boxes = new Map();       // address -> { box, sub, keyId, pair, first, last, messages, busy }
    this.sending = new Map();
    this.typed = new Map();       // who was told that this person is writing, and when
    this.groups?.reset();
  }
  emit(type, detail) { this.dispatchEvent(Object.assign(new Event(type), { detail })); }

  // --- the lines. If one falls, both do.
  line() { return new Line(this.config.SERVER, { heard: (event) => this.heard(event).catch(() => {}), down: (line) => this.fell(line) }); }
  fell(line) {
    if (line !== this.front && line !== this.back) return;
    const both = [this.front, this.back];
    this.front = this.back = this.talking = null;
    this.gone = !!this.wanted;
    this.boxes = new Map();
    for (const other of both) if (other && !other.closed) other.close();
    this.emit('line', { up: false });
    if (this.wanted) this.again = setTimeout(() => this.start().catch(() => {}), Math.min(30_000, 500 * 2 ** (this.tries = (this.tries ?? 0) + 1)));
  }
  // After a fall, nothing is asked until the new line has said who it is: the server would answer that nobody logged in.
  async ask(what, data) {
    if (this.gone && what !== 'enter') throw new Error('No connection.');
    return (this.front ??= this.line()).ask(what, data);
  }
  // On the line without a name. When someone has to stop getting in, everyone's permits are void: this one brings another.
  async quiet(what, data) {
    for (let tries = 0; ; tries++) {
      try { return await this.unnamed().ask(what, data); } catch (error) {
        if (error.code !== 'permit' || tries > 2) throw error;
        this.let = false;
        await this.renew();
      }
    }
  }
  unnamed() { if (!this.back) throw new Error('No connection.'); return this.back; }
  stop() {
    this.wanted = this.gone = false;
    clearTimeout(this.again);
    const both = [this.front, this.back];
    this.front = this.back = this.talking = null;
    for (const line of both) line?.close();
  }

  // --- where this person stands. login, invite, asked, lock, open, ready
  async start() {
    this.wanted = true;
    clearTimeout(this.again);
    this.front ??= this.line();
    const { hello, now } = await this.front.up;
    this.tries = 0;
    this.clock = Date.now() - now;      // how far this device's clock is from the server's. Only to warn whose clock is wrong
    const device = await this.store.get('device');
    if (device) {
      try { this.me = await this.ask('enter', { device: device.id, signature: await signEntry(device.privateKey, hello) }); } catch (error) {
        if (error.message !== 'Log in again.') throw error;
        await this.forgetEverything();
      }
    }
    this.gone = false;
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
    this.me = this.account = this.talking = this.ear = this.drafts = null;
    const { back } = this;
    this.back = null;
    back?.close();
    this.reset();
    await this.friends.end();
    this.friends.reset();
    await this.store.clear();
  }

  // --- login
  async loginAddress() {
    const { ticket, key } = await this.ask('ticket');
    const [device, account] = [await makeDeviceKey(), await makeAccountKey()];
    const trip = { ticket, key, salt: toB64(random()), state: toB64(random()), verifier: toB64(random(48)), device, account };
    await this.store.set('trip', trip);
    const nonce = await commitment({ ticket, salt: trip.salt, deviceKey: device.publicKey, accountKey: account.publicKey });
    return `${this.oidc}/auth?${new URLSearchParams({
      client_id: this.config.CLIENT_ID, response_type: 'code', redirect_uri: `${this.origin}/callback`, scope: 'openid',
      state: trip.state, nonce, code_challenge: await sha256(trip.verifier), code_challenge_method: 'S256',
    })}`;
  }
  async isMine(params) { return !!params.get('state') && params.get('state') === (await this.store.get('trip'))?.state; }
  async finishLogin(params) {
    const trip = await this.store.get('trip');
    await this.store.delete('trip');
    if (!trip || params.get('state') !== trip.state) throw new Error('This is not where the login started. Try again from here.');
    if (params.get('error') === 'access_denied') return this.where();      // they changed their mind
    if (params.get('error')) throw new Error(refused(params));
    const response = await this.fetch(`${this.oidc}/token`, { method: 'POST', body: new URLSearchParams({ grant_type: 'authorization_code', client_id: this.config.CLIENT_ID, code: params.get('code'), redirect_uri: `${this.origin}/callback`, code_verifier: trip.verifier }) });
    if (!response.ok) throw new Error('RemiliaNET did not confirm the login. Try again.');
    const tokens = await response.json();
    const proof = { idToken: tokens.id_token, ticket: trip.ticket, salt: trip.salt, deviceKey: trip.device.publicKey, accountKey: trip.account.publicKey };
    // The keys are in everyone's sight: this shows that their private halves are here.
    const { hello } = await (this.front ??= this.line()).up;
    const shown = { device: await signEntry(trip.device.privateKey, hello), account: await loginCode(trip.account.privateJwk, trip.key, trip.ticket, await keyId(trip.account.publicKey)) };
    const { me, device } = await this.ask('login', { proof, accessToken: tokens.access_token, ...shown });
    this.me = me;
    const { sub } = JSON.parse(toText(fromB64(tokens.id_token.split('.')[1])));
    if (me.sub !== sub) throw new Error(NOT_YOU);
    await this.store.set('device', { id: device, privateKey: trip.device.privateKey, sub });
    await this.store.set('fresh', { keyId: await keyId(trip.account.publicKey), privateJwk: trip.account.privateJwk });
    await this.friends.hold(tokens);      // for friends and pokes. See friends.js
    return this.where();
  }
  // This browser asks RemiliaNET how its own person looks now, at most every ten minutes. Says false if the handle is not
  // theirs any more, and null if it did not find out.
  async refreshLooks() {
    if (Date.now() - ((await this.store.get('looked')) ?? 0) < 10 * 60_000) return null;
    const response = await this.fetch(`${this.api}/users/${encodeURIComponent(this.me.handle)}`);
    if (!response.ok && response.status !== 404) return null;
    const user = response.ok ? (await response.json()).user : null;
    if (user?.userId !== this.me.profile.userId) return false;
    const { displayName, pfpUrl, bio, color } = user;
    this.me = await this.ask('looks', { user: { displayName, pfpUrl, bio, color } });
    await this.store.set('looked', Date.now());
    return true;
  }
  async request() { this.me = await this.ask('request'); return this.where(); }
  // An invite lets in at once. If it does not, says why: 'full', 'ended' or 'closed'.
  async join(code) { const { me, over } = await this.ask('join', { code }); this.me = me; return over ?? null; }
  async peek(code) { return (await this.ask('peek', { code })).open; }

  // --- vault
  async hold(privateJwk) {
    const { kty, crv, x, y } = privateJwk;
    this.reset();
    this.talking = null;
    for (const old of ['permits', 'slips']) await this.store.delete(old);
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
    this.me = await this.ask('lock', { vault: { sealed, boxes: [box] }, keyId: this.me.keyId });
    await this.hold(privateJwk);
    return backupKey;
  }
  async vaultKey(vault, typed) {
    if (typed !== undefined) {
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
  // Whoever is asking can open the vault, and not only use a device that was left open.
  async prove(typed) {
    const vault = await this.ask('vault');
    await openVault(await this.vaultKey(vault, typed), vault.sealed);
  }
  async ways() { return (await this.ask('vault')).boxes.map((b) => b.kind); }
  // The vault gets a new lock too: otherwise the backup key of before would still lead to it. `keep`: if there is one already, nothing
  // is done, and there is no new one to give back.
  async addBackupKey({ keep = false } = {}) {
    const vault = await this.ask('vault');
    if (keep && vault.boxes.some((b) => b.kind === 'backup')) return null;
    const boxes = vault.boxes.filter((b) => b.kind === 'passkey');
    if (!boxes.length) throw new Error('This account has no passkey. Use the backup key.');
    const { id, secret } = await this.passkeys.use(boxes.map((b) => b.id));
    const privateJwk = await openVault(await openBox(boxes.find((b) => b.id === id) ?? boxes[0], secret), vault.sealed);
    const { vaultKey, sealed } = await makeVault(privateJwk);
    const backupKey = makeBackupKey();
    await this.ask('relock', { vault: { sealed, boxes: [await makeBox('passkey', secret, vaultKey, { id }), await makeBox('backup', backupSecret(backupKey), vaultKey)] }, was: vault.sealed.iv });
    return backupKey;
  }
  // One more box for the same vault, for whoever got in with the backup key because the passkey is gone. Nothing else changes:
  // the messages, the account key and the backup key stay. The key is tried first, so that no passkey is made for nothing.
  // With nine boxes there is no room for more (the server takes fewer than ten): the oldest passkey goes.
  async addPasskey(typed) {
    const vault = await this.ask('vault');
    const vaultKey = await this.vaultKey(vault, typed);
    await openVault(vaultKey, vault.sealed);
    const known = vault.boxes.filter((b) => b.kind === 'passkey').map((b) => b.id);
    const { id, secret } = await this.passkeys.create({ handle: this.me.handle, userId: await this.userId(), known });
    const boxes = [...vault.boxes, await makeBox('passkey', secret, vaultKey, { id })];
    if (boxes.length > 9) boxes.splice(boxes.findIndex((b) => b.kind === 'passkey'), 1);
    await this.ask('relock', { vault: { sealed: vault.sealed, boxes }, was: vault.sealed.iv });
  }
  async startOver() { this.me = await this.ask('startOver'); return this.where(); }

  // --- talking: the list of people, a line without a name, and this person's boxes and slips
  talk() {
    if (this.talking) return this.talking;
    const mine = this.begin().catch((error) => { if (this.talking === mine) this.talking = null; throw error; });
    return this.talking = mine;
  }
  async begin() {
    if (!this.account || this.account.keyId !== this.me?.keyId) throw new Error('This trial is by invitation.');
    if ((await keyId(this.me.publicKey)) !== this.account.keyId) throw new Error('The server gave a key that is not yours.');
    this.groups.reset();      // before reading anything: there may be invitations among the messages
    // Who one is goes into the address of every box and into the safety codes. RemiliaNET said it at login: the server cannot change it.
    const device = await this.store.get('device');
    if (!device.sub) await this.store.set('device', { ...device, sub: this.me.sub });      // logged in before this was kept
    else if (device.sub !== this.me.sub) throw new Error(NOT_YOU);
    this.own ??= await ownOf(this.account.privateKey, this.me.publicKey);
    this.ear ??= (await this.store.get('ear')) ?? toB64(random(16));
    await this.store.set('ear', this.ear);
    this.known ??= (await this.store.get('known')) ?? new Map();
    this.kept ??= (await this.store.get('slips')) ?? new Map();
    this.drafts ??= (await this.store.get('drafts')) ?? new Map();
    await this.friends.load();
    const { back } = this;
    this.back = null;
    back?.close();
    this.back = this.line();
    await this.back.up;
    await this.present();
    if (this.me.status === 'in') await this.bring();
    this.boxes = new Map();
    this.book = await this.slip('book', 4096);
    await this.hearFrom([this.book.address]);
    await this.follow();
    this.turn = this.members?.turn;      // which list the keys in use are from. Only once all of it was checked
    await this.tidy().catch(() => {});
    this.hook();
    // Groups go by themselves. People who are gone can only be forgotten once it is known whom they need.
    this.groups.begin().then(() => this.groups.wrong || this.tidy(true)).then(() => this.hook()).catch(() => {});
  }

  // --- permits: see permits.js
  async present() {
    let seals = await this.unnamed().ask('seals');
    for (let tries = 0; ; tries++) {
      // Which kind one gets follows from where one stands, and everyone who stands there gets the same. A different one would tell
      // this line apart on the other one.
      const kind = this.me.status === 'in' ? 'talk' : 'read';
      let stock = await this.store.get('permits');
      if (!stock?.list.length || stock.kind !== kind || stock.id !== seals[kind]) stock = await this.restock();
      if (stock.kind !== kind) throw new Error('The server’s permits do not match. Nothing was sent.');
      if (stock.id !== seals[stock.kind]) {
        // Either it has just changed, or the server signs with a different one for each person, to tell who is who.
        if (tries > 2) throw new Error('The server’s permits do not match. Nothing was sent.');
        seals = await this.unnamed().ask('seals');
        continue;
      }
      const permit = stock.list.pop();
      await this.store.set('permits', stock);
      try { await this.unnamed().ask('permit', { kind: stock.kind, ...permit }); } catch (error) {
        if (error.code !== 'permit' || tries > 6) throw error;
        seals = await this.unnamed().ask('seals');
        continue;
      }
      this.let = true;
      if (stock.list.length < 2) this.restock().catch(() => {});      // for next time, so that asking and using are far apart
      return;
    }
  }
  async restock() {
    const { kind, id, n } = await this.ask('permits');
    if ((await sealId(n)) !== id) throw new Error('The server’s permits do not match. Nothing was sent.');
    const covered = await Promise.all(Array.from({ length: STOCK }, () => cover(n)));
    const { signed } = await this.ask('permits', { id, covered: covered.map((c) => c.covered) });
    const stock = { kind, id, list: await Promise.all(covered.map((c, i) => uncover(n, c, signed[i]))) };
    await this.store.set('permits', stock);
    return stock;
  }
  renew() {
    return this.renewing ??= (async () => {
      if (this.let) return;
      await this.present();
      // Not waited for: whoever is reading a box right now waits for this permit, and to listen again waits for its turn in that box.
      const apart = this.groups.addresses();
      if (this.boxes.size) this.hearFrom([...[...this.slips.keys()].filter((address) => !apart.has(address)), ...this.boxes.keys()]).then(() => this.groups.listenAgain()).catch(() => {});
    })().finally(() => { this.renewing = null; });
  }

  // --- people. Everyone's app has the whole list, so the server is never asked about one person.
  async bring() {
    this.members ??= (await this.store.get('members')) ?? { turn: 0, all: new Map() };
    const { members } = this;
    const changed = new Set();
    for (let tries = 0; ; tries++) {
      for (let more = true; more;) {
        const answer = await this.ask('people', { since: members.turn });
        if (answer.again) members.all.clear();
        for (const one of answer.people) { members.all.set(one.person.sub, one); changed.add(one.person.sub); }
        for (const sub of members.all.keys()) if (!answer.here.includes(sub)) { members.all.delete(sub); changed.add(sub); }
        members.turn = answer.turn;
        more = answer.more;
      }
      members.hash = await hashOfList(members.turn, [...members.all.values()].map((one) => one.person));
      if (await this.isEveryones(members)) break;
      // Either it has just changed, or this one is only for this person: with it, the server could tell which line is theirs.
      if (tries > 2) { this.members = null; throw new Error('The server does not give everyone the same list of people. Nothing was sent.'); }
      if (tries) members.turn = -1;      // all of it again
    }
    if (changed.size) await this.store.set('members', members);
    return changed;
  }
  // Asked on the line without a name, where the server cannot tell who wants to know.
  async isEveryones({ turn, hash }) { const list = await this.quiet('list'); return list.turn === turn && list.hash === hash; }
  // One at a time, and once more if something changed meanwhile.
  update() {
    this.stale = true;
    return this.updating ??= (async () => {
      while (this.stale) {
        this.stale = false;
        const changed = await this.bring();
        await this.follow(changed);
        this.turn = this.members.turn;
        await this.groups.retire().catch(() => {});
        this.hook();
        for (const sub of changed) if (sub !== this.me.sub) this.emit('key', { with: sub });
      }
    })().finally(() => { this.updating = null; });
  }
  // Checks everyone, or only those who changed, and listens to the box this person has with each. All of them, used or not: so
  // that listening says nothing about who talks to whom. Only with keys that were checked: the server could make someone up, and
  // whoever asked for their box would be giving themselves away.
  async follow(changed) {
    const print = () => JSON.stringify([...this.known].map(([sub, k]) => [sub, k.current, k.name, k.keys.size, k.until]));
    const before = print();
    this.remember();
    for (const sub of new Set([...this.members?.all.keys() ?? [], ...this.known.keys()])) if (sub !== this.me.sub && (!changed || changed.has(sub) || !this.people.has(sub))) await this.look(sub);
    for (const sub of changed ?? []) if (!this.members?.all.has(sub) && !this.known.has(sub)) this.people.delete(sub);
    this.disown();
    const addresses = [];
    let fresh = false;
    for (const [sub, { person }] of this.people) {
      addresses.push((await this.about(sub)).address);
      for (const [id, { publicKey }] of person.keys) {
        const pair = await this.pair(sub, id, publicKey);
        if (this.boxes.has(pair.box)) continue;
        this.boxes.set(pair.box, { box: pair.box, sub, keyId: id, pair, first: 1, last: 0, messages: new Map() });
        fresh = true;
      }
    }
    // All of them again, and not only the new ones, which would say whose they are.
    if (fresh) await this.hearFrom([...addresses, ...this.boxes.keys()]).catch(async (error) => {
      if (!/does not fit/.test(error.message)) throw error;
      await this.groups.makeRoom();      // chats of two go first
      await this.hearFrom([...addresses, ...this.boxes.keys()]);
      this.groups.listenAgain().catch(() => {});
    });
    await this.retire();
    if (before !== print()) await this.store.set('known', this.known);
  }
  // A key can be replaced because someone else has it. What had arrived when this app found out stays; whatever is written with it
  // after that does not count. `until` says how far it went. The server says how much has arrived, and could say less: so it is
  // never before what this person had read, and of what two devices say, the furthest is good.
  async retire() {
    for (const { box, sub, keyId: id, last } of this.boxes.values()) {
      const [known, person] = [this.known.get(sub), this.people.get(sub)?.person];
      if (!known || !person?.keys.has(person.keyId) || id === person.keyId || known.until?.[id] !== undefined) continue;
      known.until = { ...known.until, [id]: Math.max(last, (await this.about(sub)).data.boxes?.[box]?.seen ?? 0) };
    }
  }
  // Listens, and brings whatever is new since the last time. In the order of the addresses, which is no order: the order of the
  // list of people would say whose box is each.
  async hearFrom(addresses) {
    const { boxes, slips } = await this.quiet('listen', { to: [...new Set(addresses)].sort(), ear: this.ear });
    for (const [address, slip] of Object.entries(slips)) await this.absorb(this.slips.get(address), slip);
    await Promise.all(Object.entries(boxes).sort().map(([address, top]) => { const box = this.boxes.get(address); return box && this.inTurn(box, () => this.reach(box, top)); }));
  }
  // This person and another one, with one of the other's keys.
  two(sub, id) { return [[this.me.sub, this.account.keyId], [sub, id]]; }
  pair(sub, id, publicKey) {
    const name = `${sub}|${id}`;
    if (!this.pairs.has(name)) this.pairs.set(name, pairOf(this.account.privateKey, publicKey, this.two(sub, id)));
    return this.pairs.get(name);
  }
  async look(sub) {
    const raw = this.members?.all.get(sub);
    const known = this.known.get(sub);
    const profile = raw?.profile ?? null;
    if (!raw) return this.people.set(sub, { person: { sub, handle: known.name?.handle, keyId: known.current, keys: known.keys, gone: true, settled: true }, profile });
    try { this.people.set(sub, { person: await this.check(raw.person), profile }); } catch (wrong) {
      this.people.set(sub, { person: { sub, handle: known?.name?.handle ?? raw.person.handle, keyId: known?.current, keys: known?.keys ?? new Map(), settled: true }, profile, wrong });
    }
  }
  // A key is only used after checking RemiliaNET's signature here, with keys asked from RemiliaNET itself.
  // What was checked once is remembered here, so messages open even if RemiliaNET does not answer or signs with another key.
  // The handle is only a label, and it comes from the newest signature: what the server says it is does not count.
  async check({ sub, keys, named, ...person }) {
    const known = this.known.get(sub);
    const checked = new Map(known?.keys);
    let settled = true;
    let name = known?.name ?? [...checked.values()].sort((a, b) => b.at - a.at)[0];
    const print = named && await sha256(String(named.idToken));
    for (const { keyId: id, proof } of [...keys, ...(named && print !== name?.print ? [{ proof: named }] : [])]) {
      if (checked.has(id)) continue;
      const signers = await this.signers();
      const { kid } = JSON.parse(toText(fromB64(proof.idToken.split('.')[0])));
      if (id && (await keyId(proof.accountKey)) !== id) throw new Error('The server gave a key that is not this person’s.');
      if (!signers.some((k) => k.kid === kid)) {      // cannot tell yet: ask again next time
        settled = false;
        continue;
      }
      const { claims } = await checkProof(proof, { jwks: { keys: signers }, issuer: this.config.ISSUER, clientId: this.config.CLIENT_ID });
      if (claims.sub !== sub) throw new Error('The server gave a key that is not this person’s.');
      if (!name || claims.iat >= name.at) name = { handle: handleOf(claims), at: claims.iat, print: id ? null : print };
      if (id) checked.set(id, { publicKey: proof.accountKey, handle: handleOf(claims), at: claims.iat });
    }
    person.handle = name?.handle ?? person.handle;      // without any signature nothing opens and nothing is sent
    if (!keys.some((k) => k.keyId === person.keyId)) throw new Error('The server gave a key that is not this person’s.');
    // A key that was replaced does not come back: it may have been replaced because someone else had it.
    const [now, last] = [checked.get(person.keyId), checked.get(known?.current)];
    const stale = !!now && !!last && person.keyId !== known.current && (known.keys.has(person.keyId) || now.at < last.at);
    if (stale) return { sub, ...person, keyId: known.current, keys: checked, stale, settled: true };
    if (checked.size) this.known.set(sub, { keys: checked, name, current: now ? person.keyId : known?.current, until: known?.until });
    return { sub, ...person, keys: checked, settled };
  }
  // A key belongs to whoever RemiliaNET signed it for first. Everyone sees it after that, so anyone else can only have copied it.
  // The server does not take a key twice; this is in case it does.
  disown() {
    const first = new Map([[this.account.keyId, { sub: this.me.sub, at: 0 }]]);
    for (const [sub, { person }] of this.people) for (const [id, { at }] of person.keys) if (!(first.get(id)?.at <= at)) first.set(id, { sub, at });
    for (const [sub, one] of this.people) {
      const keys = new Map([...one.person.keys].filter(([id]) => first.get(id).sub === sub));
      if (keys.size < one.person.keys.size) this.people.set(sub, { ...one, person: { ...one.person, keys }, wrong: one.wrong ?? new Error('The server gave a key that is not this person’s.') });
    }
  }
  // The keys RemiliaNET signs with: today's, and the copy that comes with this app.
  async signers() {
    this.jwks ??= this.fetch(`${this.oidc}/certs`).then(async (response) => (response.ok ? (await response.json()).keys : null)).catch(() => null);
    const today = await this.jwks;
    if (!today) this.jwks = null;
    return [...(today ?? []), ...(this.config.REMILIA_KEYS ?? [])];
  }
  // Everyone's pictures, in an order that says nothing.
  pictures() { return [...this.people.keys()].sort().map((sub) => this.people.get(sub).profile?.picture).filter(Boolean); }
  // Whoever could not be checked is tried again, and what they wrote comes then.
  unsettled() { return [...this.people].filter(([, { person }]) => !person.settled).map(([sub]) => sub); }
  async settle() {
    if (!this.settling && !this.unsettled().length) return;
    await (this.settling ??= (async () => { this.jwks = null; await this.follow(new Set(this.unsettled())); this.hook(); })().finally(() => { this.settling = null; }));
  }
  // The key to write to someone with, or the reason not to.
  keyFor(person) {
    if (person.stale) throw new Error(`The server gave an old key of ~${person.handle}. It was not used.`);
    if (!person.keys.has(person.keyId)) throw new Error(`Could not check ~${person.handle}’s key with RemiliaNET. Try again later.`);
    return person.keys.get(person.keyId);
  }
  async person(sub) {
    await this.talk();
    await this.settle();
    const found = this.people.get(sub);
    if (!found) throw new Error('That person is not here.');
    if (found.wrong) throw found.wrong;
    return found;
  }
  // Whoever can be added to a group.
  async everyone() { await this.talk(); const no = new Set((await this.blocked()).map((b) => b.sub)); return [...this.people.values()].filter(({ person, wrong }) => !person.gone && !wrong && person.keys.has(person.keyId) && !no.has(person.sub)); }
  async groupOf(id) { await this.talk(); return this.groups.groupOf(id); }
  async makeGroup(what) { return this.groups.make(what); }
  async editGroup(id, what) { return this.groups.edit(id, what); }
  async addToGroup(id, subs) { return this.groups.add(id, subs); }
  async takeOut(id, sub) { return this.groups.remove(id, sub); }
  async handOver(id, sub) { return this.groups.handOver(id, sub); }
  async leaveGroup(id) { return this.groups.leave(id); }
  async joinGroup(id) { return this.groups.join(id); }
  async declineGroup(id) { return this.groups.decline(id); }
  // The search happens here: the server does not learn who anyone looks for.
  async search(text) {
    await this.talk();
    const typed = text.trim().replace(/^~/, '').toLowerCase();
    if (typed.length < 2) return [];
    return [...this.people.values()].filter(({ person, profile }) => !person.gone && [person.handle, profile.name].some((s) => s.toLowerCase().includes(typed)))
      .sort((a, b) => a.person.handle.length - b.person.handle.length || (a.person.handle < b.person.handle ? -1 : 1)).slice(0, 20);
  }
  // Handles change hands. Before writing to someone for the first time, this browser asks RemiliaNET whose the handle is
  // today. RemiliaNET says it with a userId, and which userId a person here has, only the server says. Two people here can have had it, if one dropped it and never came back.
  async find(handle) {
    await this.talk();
    const typed = handle.trim().replace(/^~/, '').toLowerCase();
    const all = [...this.people.values()].filter(({ person }) => !person.gone && person.handle.toLowerCase() === typed);
    if (!all.length) return null;
    const response = await this.fetch(`${this.api}/users/${encodeURIComponent(all[0].person.handle)}`).catch(() => null);
    if (!response?.ok && response?.status !== 404) throw new Error('RemiliaNET did not answer. Try again.');
    const today = response.ok ? (await response.json()).user : null;
    const { person, profile } = await this.person((all.find((one) => one.person.userId === today?.userId) ?? all[0]).person.sub);
    this.keyFor(person);
    if (today?.userId !== person.userId) throw new Error(`~${person.handle} is someone else’s handle now. Whoever had it has to log in again.`);
    return { person, profile };
  }
  // The same on both sides if nobody is in the middle.
  async safetyCode(sub) {
    const { person } = await this.person(sub);
    this.keyFor(person);
    const digest = new Uint8Array(await crypto.subtle.digest('SHA-512', utf8(`remitalk/v2/safety|${together(this.two(sub, person.keyId))}`)));
    return Array.from({ length: 12 }, (_, i) => String(digest.slice(i * 5, i * 5 + 5).reduce((sum, byte) => sum * 256 + byte, 0) % 100_000).padStart(5, '0')).join(' ');
  }

  // --- slips: what a person tells their own devices, locked. There is one about each person (how far it was read, what was
  // deleted, whether they are blocked), and a book: whose keys were checked, and what each device is called.
  async slip(what, size) {
    const address = await this.own.address(what);
    if (!this.slips.has(address)) this.slips.set(address, { address, size, was: 0, version: 0, data: {}, ...this.kept.get(address) });
    return this.slips.get(address);
  }
  about(sub) { return this.slip(`about|${sub}`, 256); }
  // What the server has. If it is older than what this device saw, this device's stays, and goes up again with the next change.
  async absorb(slip, { version, data }) {
    if (!slip || slip.was >= version) return;
    const opened = version > slip.version && await openSlip(this.own.key, { address: slip.address, version, data }).catch(() => null);
    if (slip.was >= version) return;      // someone else brought it meanwhile
    slip.was = version;      // together with what it says: otherwise a change could go on top of it without having seen it
    if (opened && version > slip.version) { Object.assign(slip, { version, data: opened }); await this.keep(slip); }
  }
  async keep({ address, version, data }) { this.kept.set(address, { version, data }); await this.store.set('slips', this.kept); }
  // `work` gets a copy of what the slip says and changes it. If another device wrote first, it is done again on top of that.
  async change(slip, work) {
    for (;;) {
      const data = structuredClone(slip.data);
      work(data);
      if (JSON.stringify(data) === JSON.stringify(slip.data)) return false;
      const [was, version] = [slip.was, Math.max(slip.was, slip.version) + 1];
      const { now } = await this.quiet('slip', { address: slip.address, was, version, data: await lockSlip(this.own.key, { address: slip.address, version }, data, slip.size) });
      if (now) { if (now.version < slip.was) slip.was = now.version; else await this.absorb(slip, now); continue; }
      if (version > slip.version) { Object.assign(slip, { was: version, version, data }); await this.keep(slip); }
      return true;
    }
  }
  // The keys this person's other devices already checked are as good as checked here.
  remember() {
    for (const [sub, { keys, name, current, until }] of Object.entries(this.book.data.people ?? {})) {
      const mine = this.known.get(sub);
      const all = new Map([...keys, ...(mine?.keys ?? [])]);
      this.known.set(sub, { keys: all, name: !mine?.name || name?.at > mine.name.at ? name : mine.name, current: mine?.current && (!current || mine.keys.has(current)) ? mine.current : current, until: Object.fromEntries(Object.keys({ ...until, ...mine?.until }).map((id) => [id, Math.max(until?.[id] ?? 0, mine?.until?.[id] ?? 0)])) });
    }
  }
  // The book is put up to date when the app opens, and not when someone writes: what the server sees change at the same time
  // would go together.
  async tidy(all = false) {
    if (this.me.status !== 'in') return;
    const { id } = await this.store.get('device');
    const talked = new Set([...[...this.boxes.values()].filter((b) => b.last).map((b) => b.sub), ...this.groups.needs()]);
    if (all) for (const sub of this.known.keys()) if (!talked.has(sub) && this.people.get(sub)?.person.gone) { this.known.delete(sub); this.people.delete(sub); }
    await this.change(this.book, (book) => {
      (book.devices ??= {})[id] = { name: this.deviceName, ear: this.ear, day: today() };
      book.people ??= {};
      for (const sub of talked) { const k = this.known.get(sub); if (k) book.people[sub] = { keys: [...k.keys], name: k.name, current: k.current, until: k.until }; }
    });
  }

  // --- messages
  boxesOf(sub) {
    const order = [...(this.people.get(sub)?.person.keys.keys() ?? [])];
    const place = (box) => (order.includes(box.keyId) ? order.indexOf(box.keyId) : order.length);
    return [...this.boxes.values()].filter((b) => b.sub === sub).sort((a, b) => place(a) - place(b));
  }
  // What does not open, what someone else wrote in this person's name and what comes with a key that was replaced is as if it had
  // not arrived. If it took the place of something real, the next message shows that one is missing.
  async unlock(where, { seq, id, data }) {
    const { box, sub, keyId: theirKey, pair } = where;
    const message = { seq, id, data, box, theirKey };
    try {
      const { from, at, n, k, once, ...content } = await openMessage(pair, this.own, this.account.keyId, message);
      if (from !== this.account.keyId && from !== theirKey) return null;
      if (from === theirKey && seq > (this.known.get(sub)?.until?.[theirKey] ?? Infinity)) { where.cut = Math.max(where.cut ?? 0, seq); return null; }
      return { ...message, from: from === theirKey ? sub : this.me.sub, at, n, k, once, ...(content.type === 'deleted' ? { deleted: true } : { content: sane(content, ['invite']) }) };
    } catch { return null; }
  }
  // One thing at a time in each box, so that what is loaded never has holes: it goes from `first` to `last`.
  inTurn(box, run) { const done = (box.busy ?? Promise.resolve()).then(run); box.busy = done.catch(() => {}); return done; }
  // Brings what is new in a box, up to `top`.
  async reach(box, top) {
    if (top <= box.last) return;
    const { seen = 0 } = (await this.about(box.sub)).data.boxes?.[box.box] ?? {};
    const new_ = box.last ? top - box.last : Math.max(1, top - seen + 1);
    const { messages } = await this.quiet('read', { box: box.box, before: top + 1, limit: Math.min(100, new_) });
    if (!messages.length) return;
    const opened = (await Promise.all(messages.map((m) => this.unlock(box, m)))).filter(Boolean);
    if (messages[0].seq > box.last + 1) { box.messages.clear(); box.first = messages[0].seq; }
    box.last = top;
    for (const m of opened) { box.messages.set(m.id, m); this.invitation(box, m); }
  }
  invitation(box, m) { if (m.content?.type === 'invite' && m.from === box.sub) this.groups.invited(box.sub, box.keyId, m); }
  // Invitations that came to an app from before there were groups, which took them as read. Only once.
  async lookBack() {
    for (const box of [...this.boxes.values()].filter((b) => b.last)) await this.inTurn(box, async () => {
      if (box.first === 1) return;
      const { messages } = await this.quiet('read', { box: box.box, before: box.first, limit: 100 });
      for (const m of messages) { const opened = await this.unlock(box, m); if (opened) this.invitation(box, opened); }
    });
  }
  // `fast`: for whoever wants all of it.
  goBack(box, fast) {
    return this.inTurn(box, async () => {
      const { messages, more } = fast ? await this.pages(box.box, box.first) : await this.quiet('read', { box: box.box, before: box.first, limit: PAGE });
      const opened = (await Promise.all(messages.map((m) => this.unlock(box, m)))).filter(Boolean);
      box.first = more ? messages[0].seq : 1;
      for (const m of opened) if (!box.messages.has(m.id)) box.messages.set(m.id, m);
    });
  }
  // Several pages of a box at the same time, as if they were one. Its messages are numbered one by one, so it is known where each page begins.
  async pages(box, before) {
    const from = Array.from({ length: AT_ONCE }, (_, i) => before - i * LARGE).filter((one) => one > 1);
    const rows = new Map();
    for (const { messages } of await Promise.all(from.map((one) => this.quiet('read', { box, before: one, limit: LARGE })))) for (const m of messages) rows.set(m.seq, m);
    const messages = [...rows.values()].sort((a, b) => a.seq - b.seq);
    return { messages, more: messages.length > 0 && messages[0].seq > 1 };
  }
  // What this person may see: not what they deleted for themselves, nor what came while the other person was blocked.
  async view(sub) {
    const { boxes: marks = {}, blocked } = (await this.about(sub)).data;
    const [all, now] = [[], Date.now()];
    const boxes = this.boxesOf(sub).filter((b) => b.last);
    const whole = boxes.findLastIndex((b) => b.first > 1);      // above one that is not all here, there would be a hole
    let cut = false;      // whether something at the end of the box above was left out
    for (const box of boxes.slice(Math.max(0, whole))) {
      const { hidden = 0, from = 0, skips = [] } = marks[box.box] ?? {};
      const list = arrange(box.messages.values(), { whole: box.first === 1, after: all.at(-1)?.when, now });
      const seen = list.filter((m) => m.seq > hidden && (m.from === this.me.sub || !(blocked && m.seq > from) && !skips.some(([a, b]) => m.seq > a && m.seq <= b)));
      if (cut && seen.length) seen[0].missing = true;
      cut = cut && !seen.length || !blocked && box.cut > hidden;
      all.push(...seen);
    }
    return { ...gather(all), more: whole >= 0 && boxes[whole].first > (marks[boxes[whole].box]?.hidden ?? 0) + 1 ? boxes[whole] : null };
  }
  // From here on, what a screen asks about a chat may be about a group: see groups.js.
  async unread(sub, all) {
    const { boxes: marks = {} } = (await this.about(sub)).data;
    return all.filter((m) => m.from !== this.me.sub && !m.deleted && m.seq > (marks[m.box]?.seen ?? 0));
  }
  async chats() {
    await this.talk();
    await this.settle();
    const list = [];
    // By address, which is no order: see hearFrom.
    for (const sub of new Set([...this.boxes.values()].filter((b) => b.last).sort((x, y) => (x.box < y.box ? -1 : 1)).map((b) => b.sub))) {
      let { all, more, latest } = await this.view(sub);
      while (!all.length && more) { await this.goBack(more); ({ all, more, latest } = await this.view(sub)); }
      if (!all.length) continue;
      const { person, profile, wrong } = this.people.get(sub);
      const [stranger, blocked] = [await this.isStranger(sub), !!(await this.about(sub)).data.blocked];
      // `asks`: waiting to be let in. To block someone is an answer too.
      list.push({ with: sub, last: all.at(-1), latest, unread: (await this.unread(sub, all)).length, blocked, muted: await this.isMuted(sub), marked: !!(await this.about(sub)).data.unread, stranger, asks: stranger && !blocked, person, ...(!wrong && { profile }) });
    }
    list.push(...await this.groups.chats().catch(() => []));
    const when = (c) => c.latest?.when || c.last.when || Infinity;
    return list.sort((a, b) => when(b) - when(a) || 0);
  }
  // The end of a conversation, and `older` for more of it.
  async history(sub, count = PAGE) {
    await this.talk();
    await this.settle();
    if (isGroup(sub)) return this.groups.history(sub, count);
    let { all, more, lost } = await this.view(sub);
    while (all.length < count && more) { await this.goBack(more); ({ all, more, lost } = await this.view(sub)); }
    return { messages: all, more: !!more, lost, newFrom: (await this.unread(sub, all))[0]?.id ?? null, blocked: !!(await this.about(sub)).data.blocked, stranger: all.length > 0 && await this.isStranger(sub) };
  }
  // One message, however far back it is. Null if it is not there.
  async message(sub, id) {
    await this.talk();
    if (isGroup(sub)) return this.groups.message(sub, id);
    for (;;) {
      const { all, more } = await this.view(sub);
      const found = all.find((m) => m.id === id);
      if (found || !more) return found ?? null;
      await this.goBack(more);
    }
  }
  async older(sub) { return isGroup(sub) ? this.groups.older(sub) : this.history(sub, (await this.view(sub)).all.length + PAGE); }
  // All of it. `tell(all, more)`: what there is until then, each time more comes. `signal`: to stop.
  async whole(sub, tell = () => {}, signal) {
    await this.talk();
    await this.settle();
    if (isGroup(sub)) return this.groups.every(sub, tell, signal);
    for (;;) {
      const { all, more } = await this.view(sub);
      if (signal?.aborted) return all;
      tell(all, !!more);
      if (!more) return all;
      await this.goBack(more, true);
    }
  }
  async everything(sub) { return this.whole(sub); }

  // One at a time in each conversation: the place of each one depends on the one before. `once` tells this message from any
  // other: if there is no way to know whether it arrived, it can be sent again with the same one. `to`: the message it answers, by
  // its name. What that one said does not go along, so nobody can quote someone saying what they did not say.
  send(sub, text, once = toB64(random(16)), to) { return this.queue(sub, { type: 'text', text, once, ...(to && { to }) }); }
  // What does not fit in a message goes first, in parts, and then the message that says where it is and how it opens. `packed`: from pack,
  // in files.js. If it is tried again, it goes on from the part that was missing. `far(share)`: how much of it has gone, or come.
  async sendFile(sub, packed, text, once, to, far = () => {}) {
    await this.talk();
    if (packed.poster) await this.upload(packed.poster);      // the small photo of a photo or a video: see files.js
    await this.upload(packed, far);
    return this.queue(sub, { ...packed.said, ...(text && { text }), once, ...(to && { to }) });
  }
  async upload(packed, far = () => {}) {
    const { file } = packed.said;
    const eraser = await sha256(await this.own.eraser(`file|${file}`));
    for (packed.sent ??= 0; packed.sent < packed.locked.length; packed.sent++) { far(packed.sent / packed.locked.length); await this.quiet('put', { file, part: packed.sent, data: packed.locked[packed.sent], eraser }); }
    far(1);
  }
  async file(content, far = () => {}) {
    await this.talk();
    const bytes = await unpack(content, async (part) => { far(part / content.parts); return (await this.quiet('take', { file: content.file, part })).data; });
    if (content.type === 'photo') sizeOf(bytes);
    return bytes;
  }
  // `emoji`: one of REACTIONS, or null to take it back. For the server it is one more message.
  react(sub, to, emoji) { return this.queue(sub, { type: 'react', to, emoji, once: toB64(random(16)) }); }
  // The same, with whom it names, if they are here.
  naming(content) {
    if (typeof content.text !== 'string' || !content.text.includes('~')) return content;
    const here = new Map([...this.people.values()].filter(({ person }) => !person.gone).map(({ person }) => [person.handle.toLowerCase(), person.sub]));
    here.set(this.me.handle.toLowerCase(), this.me.sub);
    const calls = namedIn(content.text).filter((name) => here.has(name)).slice(0, CALLS).map((name) => [name, here.get(name)]);
    return calls.length ? { ...content, calls } : content;
  }
  queue(sub, said) {
    const content = this.naming(said);
    this.typed.delete(sub);      // whatever is written next is something else
    if (isGroup(sub)) return this.talk().then(() => this.groups.ready).then(() => this.groups.queue(sub, content));
    const sent = (this.sending.get(sub) ?? Promise.resolve()).catch(() => {}).then(() => this.deliver(sub, content));
    this.sending.set(sub, sent);
    return sent;
  }
  async deliver(sub, content) {
    for (let tries = 0; ; tries++) {
      await this.talk();
      const { turn } = this;      // before choosing the key, not after
      const { person } = await this.person(sub);
      if ((await this.about(sub)).data.blocked) throw new Error('You blocked this person.');
      if (person.gone) throw new Error(NOT_HERE);
      this.keyFor(person);
      const box = this.boxesOf(sub).find((b) => b.keyId === person.keyId);
      const { keyId: from } = this.account;
      while (box.first > 1 && ![...box.messages.values()].some((m) => m.from === this.me.sub)) await this.goBack(box);      // to know how many I wrote
      if (!(await this.isEveryones({ turn, hash: this.members?.hash }))) { if (tries > 5) throw new Error('The list of people keeps changing. Try again.'); await this.update(); continue; }
      const locked = await lockMessage(box.pair, this.own, { ...content, from, ...next([...box.messages.values()], this.me.sub) });
      const message = { ...locked, eraser: await sha256(await this.own.eraser(content.once)) };
      try {
        // A reaction rings on nobody's phone. So that it does not show, it goes with a bell too: one that leads nowhere.
        const bell = content.type === 'react' ? toB64(random(16)) : await box.pair[content.type === 'invite' ? 'door' : 'bell'](person.keyId);
        const sent = await this.quiet('post', { box: box.box, message, bell, turn });
        if (this.only) this.hook();      // whoever one writes to is not a stranger any more, and may ring
        return await this.arrived(box, sent);
      } catch (error) {
        if (error.code !== 'behind' || tries > 5) throw error;
        await this.update();      // someone started over: maybe this person. Get their new key, check it and lock again
      }
    }
  }
  async arrived(box, message) {
    const opened = await this.inTurn(box, async () => {
      if (message.seq > box.last + 1) await this.reach(box, message.seq);
      const had = message.seq <= box.last;
      const m = await this.unlock(box, message);
      box.last = Math.max(box.last, message.seq);
      if (m) { box.messages.set(message.id, m); if (!had) this.invitation(box, m); }
      return m;
    });
    return (await this.view(box.sub)).all.find((m) => m.id === message.id) ?? opened;
  }
  // For both: what takes its place says that whoever wrote it erased it.
  async erase(sub, id) {
    if (isGroup(sub)) return this.groups.erase(sub, id);
    const box = this.boxesOf(sub).find((b) => b.messages.has(id));
    const { from, at, n, k, once, content } = box?.messages.get(id) ?? {};
    if (from !== this.me.sub) throw new Error('Only whoever wrote a message can delete it.');
    const { data } = await lockMessage(box.pair, this.own, { type: 'deleted', from: this.account.keyId, at, n, k, once }, id);
    await this.arrived(box, await this.quiet('erase', { box: box.box, id, code: await this.own.eraser(once), data }));
    if (brings(content)) for (const file of filesOf(content)) await this.discard(file);
  }
  async discard(file) { await this.quiet('discard', { file, code: await this.own.eraser(`file|${file}`) }); }
  // Notes about each box of a person. `last` is how far it goes now.
  async mark(sub, work) { return this.change(await this.about(sub), (about) => { about.boxes ??= {}; work(about, (run) => { for (const { box, last } of this.boxesOf(sub)) if (last || about.boxes[box]) run(about.boxes[box] ??= {}, last); }); }); }
  async seen(sub) { if (isGroup(sub)) return this.groups.seen(sub); await this.mark(sub, (about, each) => { delete about.unread; each((mark, last) => { mark.seen = Math.max(mark.seen ?? 0, last); }); }); }
  // To come back to it. It goes when the chat is opened.
  async markUnread(sub) { if (isGroup(sub)) return this.groups.markUnread(sub); await this.change(await this.about(sub), (about) => { about.unread = true; }); }
  // What someone was writing and did not send. It stays on this device, and goes when logging out.
  keepDraft(sub, draft) { if (draft?.text) this.drafts?.set(sub, draft); else this.drafts?.delete(sub); }
  async saveDrafts() { if (this.drafts) await this.store.set('drafts', this.drafts); }
  async hide(sub) { this.keepDraft(sub, null); await this.saveDrafts(); if (isGroup(sub)) return this.groups.hide(sub); await this.mark(sub, (about, each) => { delete about.unread; each((mark, last) => { mark.hidden = mark.seen = last; }); }); }
  async block(sub, on) {
    await this.mark(sub, (about, each) => {
      if (!!about.blocked === on) return;
      about.blocked = on;
      if (on) about.downs = (about.downs ?? 0) + 1;
      each((mark, last) => {
        if (on) { mark.from = last; return; }
        if (last > (mark.from ?? 0)) (mark.skips ??= []).push([mark.from ?? 0, last]);
        delete mark.from;
      });
    });
    if (on) await this.unhook(null, [sub]);
    this.hook();
  }
  // Their messages come as always, and ring on none of this person's devices. `downs` counts the times their bells were taken down:
  // a device that was closed all along finds that its own is not there any more, and leaves another.
  async mute(sub, on) {
    if (isGroup(sub)) { await this.groups.mute(sub, on); return this.hook(); }
    await this.change(await this.about(sub), (about) => {
      if (!!about.mute === on) return;
      if (on) Object.assign(about, { mute: true, downs: (about.downs ?? 0) + 1 }); else delete about.mute;
    });
    if (on) await this.unhook(null, [sub]);
    await this.hook();
  }
  async isMuted(sub) { return isGroup(sub) ? this.groups.isMuted(sub) : !!(await this.about(sub)).data.mute; }
  async blocked() {
    await this.talk();
    const list = [];
    for (const [sub, { person }] of this.people) if ((await this.about(sub)).data.blocked) list.push({ sub, handle: person.handle });
    return list;
  }

  // --- who is writing. Those who have the chat with this person see it while it goes on: the app says so every few seconds, and nothing says that it
  // is over. It is not a message: it is not kept anywhere, and if it does not arrive nobody misses it. Whoever turns it off does not see others' either.
  get types() { return !this.book?.data.silent; }
  async setTypes(on) { await this.talk(); await this.change(this.book, (book) => { if (on) delete book.silent; else book.silent = true; }); }
  async typing(sub) {
    const now = performance.now();
    if (!this.types || !this.back || !this.turn || this.me?.status !== 'in' || now - (this.typed.get(sub) ?? -Infinity) < TYPING) return;
    this.typed.set(sub, now);
    if (isGroup(sub)) return this.groups.typing(sub);
    const { person, wrong } = this.people.get(sub) ?? {};
    if (!person || person.gone || wrong || !await this.hears(sub)) return;
    this.keyFor(person);
    const box = this.boxesOf(sub).find((b) => b.keyId === person.keyId);
    await this.quiet('typing', { box: box.box, data: await lockTyping(box.pair, this.account.keyId) });
  }
  // Neither blocked nor waiting to be let in: they are not told that someone is there, and they are not seen writing.
  async hears(sub) { return !(await this.about(sub)).data.blocked && !await this.isStranger(sub); }
  async typedIn({ box: address, data }) {
    if (!this.types) return;
    if (this.groups.boxes.has(address)) return this.groups.typed({ box: address, data });
    const box = this.boxes.get(address);
    if (!box || this.people.get(box.sub)?.person.keyId !== box.keyId) return;
    const { last } = box;
    await openTyping(box.pair, box.keyId, data);
    if (!await this.hears(box.sub) || box.last !== last) return;      // what they were writing has already come
    this.emit('typing', { with: box.sub, from: box.sub });
  }

  // --- strangers. Someone can ask to get messages only from their friends on RemiliaNET. The server does not know who writes to
  // whom, so it is their own app that puts the others apart: they are not lost, and whoever wrote is not told. The choice, and who
  // the friends are, go in the book, for the other devices.
  get only() { return this.book?.data.only === 'friends'; }
  isFriend(sub) { return this.friends.of(sub)?.friend ?? !!this.book?.data.friends?.includes(sub); }
  // Not a friend, not let in, and never written to.
  async isStranger(sub) {
    if (!this.only || this.isFriend(sub) || (await this.about(sub)).data.ok) return false;
    for (;;) {
      const { all, more } = await this.view(sub);
      if (all.some((m) => m.from === this.me.sub)) return false;
      if (!more) return true;
      await this.goBack(more);
    }
  }
  async setOnly(on) {
    await this.talk();
    await this.change(this.book, (book) => { if (on) Object.assign(book, { only: 'friends', friends: this.theirs() }); else { delete book.only; delete book.friends; } });
    await this.hook();
  }
  theirs() { return [...this.friends.kept.all].filter(([, f]) => f.friend).map(([sub]) => sub).sort(); }
  async letIn(sub) {
    await this.change(await this.about(sub), (about) => { about.ok = true; });
    await this.hook();
  }
  async here() {
    await this.talk();
    return [...this.people.values()].map((p) => p.person).filter((p) => !p.gone && p.keys.size).map(({ sub, userId, handle }) => ({ sub, userId, handle }));
  }
  async refreshPokes(now) { return this.friends.pokes(await this.here(), now); }
  // Asks RemiliaNET about everyone here, so that it does not learn who matters.
  async refreshFriends(now) {
    const people = await this.here();
    if (!(await this.friends.refresh(people, now))) return false;
    this.groups.answerFriends().catch(() => {});
    if (this.only && String(this.theirs().sort()) !== String([...this.book.data.friends ?? []].sort())) { await this.change(this.book, (book) => { book.friends = this.theirs(); }); await this.hook(); }
    return true;
  }

  // --- bells: see bells.js. This device leaves one for everyone here, so that having one says nothing. Whose each one is stays here, in
  // `callers`, for sw.js to say who wrote.
  notify(address) {
    return this.hook(async () => {
      const held = await this.store.get('bells');
      if (address || held) await this.store.set('bells', { address, hung: held?.hung ?? {} });
    });
  }
  hook(first = () => {}) { return this.hooking = (this.hooking ?? Promise.resolve()).then(first).then(() => this.hang()).catch(() => {}); }
  async hang() {
    const held = await this.store.get('bells');
    if (!held || !this.back || this.me?.status !== 'in') return;
    const [wanted, callers] = [new Map(), new Map()];
    if (held.address) {
      for (const [sub, { person }] of this.people) {
        const key = !person.gone && !person.stale && person.keys.get(person.keyId);
        const { blocked, mute, downs } = (await this.about(sub)).data;
        if (!key || blocked || mute || await this.isStranger(sub)) continue;
        const pair = await this.pair(sub, person.keyId, key.publicKey);
        for (const kind of ['bell', 'door']) {
          const code = await pair[kind](this.account.keyId);
          const bell = await bellOf(code);
          wanted.set(bell, { code, hung: `${held.address}${downs ? `#${downs}` : ''}` });
          callers.set(bell, { sub, handle: person.handle, ...(kind === 'door' && { door: true }) });
        }
      }
      for (const { code, id, name, downs, call } of await this.groups.bells()) {
        const bell = await bellOf(code);
        wanted.set(bell, { code, hung: `${held.address}${downs ? `#${downs}` : ''}` });
        callers.set(bell, { sub: id, name, ...(call && { call }) });
      }
    }
    const named = JSON.stringify([...callers]);
    if (named !== this.named) { await this.store.set('callers', callers); this.named = named; }
    // Until groups have been read, it is not known which bells are theirs: none is taken down.
    const { whole } = this.groups;
    const down = whole ? Object.keys(held.hung).filter((bell) => !wanted.has(bell)).sort() : [];
    const up = [...wanted].filter(([bell, { hung }]) => held.hung[bell] !== hung).sort(([a], [b]) => (a < b ? -1 : 1));
    for (let i = 0; i < down.length; i += 200) await this.quiet('unhook', { bells: await this.slots(down.slice(i, i + 200), this.ear) });
    for (let i = 0; i < up.length; i += 50) await this.quiet('bells', { bells: await Promise.all(up.slice(i, i + 50).map(async ([bell, { code }]) => ({ bell, slot: await slotOf(this.ear, bell), data: await lockAddress(code, held.address) }))) });
    if (!down.length && !up.length) return;
    if (held.address) await this.store.set('bells', { address: held.address, hung: { ...(!whole && held.hung), ...Object.fromEntries([...wanted].map(([bell, { hung }]) => [bell, hung])) } });
    else await this.store.delete('bells');
  }
  slots(bells, ear) { return Promise.all(bells.map(async (bell) => ({ bell, slot: await slotOf(ear, bell) }))); }
  // Takes down bells: those of some devices, or of all of this person's. `codes`: of groups. Muted ones too, and those one left: a device that was
  // closed all along may still have them.
  async unhook(some, subs = [...this.people.keys()], codes) {
    codes ??= subs.length === this.people.size ? (await Promise.all([...this.groups.all.values()].map(async (g) => [g.room.bell, await callOf(g.room.calls, this.me.sub)]))).flat() : [];
    const [bells, ears] = [[], some ?? [...new Set([this.ear, ...Object.values(this.book.data.devices ?? {}).map((d) => d.ear)])]];
    for (const sub of subs) for (const [id, { publicKey }] of this.people.get(sub).person.keys) for (const kind of ['bell', 'door']) bells.push(await bellOf(await (await this.pair(sub, id, publicKey))[kind](this.account.keyId)));
    for (const code of codes) bells.push(await bellOf(code));
    const slots = (await Promise.all(ears.map((e) => this.slots(bells.sort(), e)))).flat();
    for (let i = 0; i < slots.length; i += 200) await this.quiet('unhook', { bells: slots.slice(i, i + 200) });
  }
  // Whether this device is being looked at.
  async watching(on) {
    await this.talk();
    await this.quiet('look', { away: !on });
    if (!on || this.me.status !== 'in') return;
    const { id } = await this.store.get('device');      // it may have been left open since yesterday
    await this.change(this.book, (book) => { if (book.devices?.[id]) book.devices[id].day = today(); });
  }

  // --- devices. The server knows how many there are. What they are called, and the last day each was used, is in the book: the day
  // and not the hour, so that the book is written once a day at most.
  async devices() {
    await this.talk();
    const notes = this.book.data.devices ?? {};
    return (await this.ask('devices')).map(({ id, here }) => ({ id, here, name: notes[id]?.name ?? '', day: notes[id]?.day ?? '' }))
      .sort((a, b) => b.here - a.here || !!b.name - !!a.name || (a.day < b.day ? 1 : a.day > b.day ? -1 : 0));
  }
  // Logs out one of this person's other devices, or all of them. Nothing rings on them any more. It takes the passkey, or
  // the backup key: otherwise, whoever picks up one device could leave its owner without the rest.
  async forget(device, typed) {
    await this.prove(typed);
    return this.forgetThese([device], { device });
  }
  async forgetOthers(typed) {
    await this.prove(typed);
    const { id } = await this.store.get('device');
    await this.talk();
    return this.forgetThese(Object.keys(this.book.data.devices ?? {}).filter((one) => one !== id), { others: true });
  }
  async forgetThese(devices, which) {
    await this.talk();
    const ears = devices.map((id) => this.book.data.devices?.[id]?.ear).filter((ear) => ear && ear !== this.ear);
    await this.ask('forget', which);
    if (ears.length) await this.unhook(ears);
    await this.change(this.book, (book) => { for (const id of devices) delete book.devices?.[id]; });
  }
  async logOut() {
    const { id } = await this.store.get('device');
    if (await this.where() === 'ready') await this.talk().then(() => this.unhook([this.ear])).then(() => this.change(this.book, (book) => { delete book.devices?.[id]; })).catch(() => {});
    await this.ask('forget', { device: id });
    await this.forgetEverything();
  }
  // The other people keep the conversations. What was only this person's goes. It takes the passkey, or the backup key.
  async leave(typed) {
    await this.prove(typed);
    if (await this.where() === 'ready') {
      await this.talk();
      await this.unhook();
      const addresses = [...this.slips.keys()].sort();
      await this.quiet('drop', { addresses });
    }
    await this.ask('leave');
    await this.forgetEverything();
  }

  // --- what the server says by itself
  async heard(event) {
    if (event.event === 'status') { this.talking = null; await this.start().catch(() => {}); return this.emit('status'); }
    if (event.event === 'people') { if (this.talking) await this.talking.then(() => this.update()).catch(() => {}); return; }
    if (event.event === 'renew') { this.let = false; if (this.talking) await this.talking.then(() => this.renew()).catch(() => {}); return; }
    if (event.event === 'slip') {
      await this.absorb(this.slips.get(event.address), event.slip);
      if (this.groups.addresses().has(event.address)) return this.groups.noted(event.address);
      this.hook();
      return this.emit('seen');
    }
    if (event.event === 'message') {
      if (this.groups.boxes.has(event.box)) return this.groups.heard(event);
      const box = this.boxes.get(event.box);
      const message = box && await this.arrived(box, event.message);
      if (this.groups.came.length) { await this.groups.answer(); this.emit('seen'); }
      if (message && message.content?.type !== 'invite') this.emit('message', { with: box.sub, message });
      return;
    }
    if (event.event === 'typing') return this.typedIn(event);
    this.emit(event.event, event);
  }
}
