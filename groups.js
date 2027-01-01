// The groups this person is in: making them, who is there, and what is said. What is locked, and how, is in seats.js; the lines to the server,
// the people and their keys are the client's (client.js).
//
// Which groups there are is in a note for one's own devices (`index`), and each group has a note of its own: its room, how far it was read,
// and what follows from that. The server keeps a box nobody's name is on, like those of two people.

import { bellOf, callOf, markOf, slotOf } from './bells.js';
import { fromB64, random, sha256, toB64 } from './bytes.js';
import { brings, filesOf, pack, unpack } from './files.js';
import { arrange, gather, next as place } from './order.js';
import { sizeOf } from './photos.js';
import { begin, change, changeIn, freeSeats, isApart, isBio, isIn, isName, isOut, lockChange, lockErased, lockFor, lockTyping, makeSigner, nameOfChange, newRoom, openTyping, printOf, readAgain, readBack, readOn, roomOf, SEATS, sameSign, seatOf, signOf } from './seats.js';

const [PAGE, MOST, BACK] = [40, 40, 200];      // messages at a time, groups, and how far back what was not read is looked for
const [ASKING, EACH, GONE] = [30, 5, 200];      // invitations that wait, those of one person, and those that were answered
const AT_ONCE = 5;      // how many of those a message names hear it on a bell of their own
const [INDEX, NOTE] = [8192, 12_288];
const KEPT = ['list', 'print', 'expect', 'cuts', 'at', 'seats', 'signs', 'there', 'joined', 'k', 'n', 'where', 'shadow', 'stale', 'again', 'out'];      // what follows from the box: see seats.js
const NOT_IN = 'You’re not in this group any more.';
const STALE = 'This group changed while you were away. Ask to be invited again.';
export const isGroup = (id) => String(id ?? '').startsWith('g:');
const gidOf = (id) => String(id).slice(2);
const isHash = (s) => typeof s === 'string' && /^[\w-]{43}$/.test(s);
const connection = (error) => /connection/i.test(error.message);

export class Groups {
  constructor(client) { this.client = client; this.reset(); }
  reset() { this.all = new Map(); this.boxes = new Map(); this.index = null; this.came = []; this.asks = new Map(); this.bad = new Map(); this.sending = new Map(); this.work = this.ready = Promise.resolve(); this.wrong = null; this.whole = false; }

  // --- keys: whose each one is, checked by the client.
  ctx() {
    const { client } = this;
    const keys = new Map();
    for (const [sub, { person }] of client.people) for (const [keyId, { publicKey }] of person.keys) if (sub !== client.me.sub) keys.set(keyId, { sub, publicKey, now: !person.gone && !person.stale && keyId === person.keyId, replaced: keyId !== person.keyId && person.keys.has(person.keyId) });
    keys.set(client.account.keyId, { sub: client.me.sub, publicKey: client.me.publicKey, now: true, replaced: false });
    return { me: client.account.keyId, whose: (id) => keys.get(id)?.sub, now: (id) => !!keys.get(id)?.now, replaced: (id) => !!keys.get(id)?.replaced, pair: (id) => client.pair(keys.get(id).sub, id, keys.get(id).publicKey) };
  }

  // --- beginning. One's chats do not wait for it, nor does a group for another: one of them can have a lot to read. `ready`: which groups there are is
  // known; each one has its own, of when it was read. Anything that goes wrong here leaves the rest as it is.
  begin() {
    const mine = this.ready = this.start().catch((error) => { if (this.ready === mine) this.wrong = error; });
    return mine.then(() => this.settled()).then(() => { if (this.ready === mine) this.whole = true; });
  }
  settled() { return Promise.all([...this.all.values()].map((g) => g.ready)); }
  async start() {
    this.index = await this.client.slip('groups', INDEX);
    await this.client.quiet('listen', { to: [this.index.address] }).then(({ slips }) => this.absorb(this.index, slips));
    await this.gather();
    if (!(await this.client.store.get('looked'))) {
      await this.client.lookBack();
      await this.client.store.set('looked', true);
    }
    await this.answer();
  }
  // Brings the groups the index says, and lets go of those it does not.
  async gather() {
    const { in: mine = {} } = this.index.data;
    for (const [id, g] of this.all) if (!mine[gidOf(id)]) this.forget(g);
    const fresh = [];
    for (const [gid, { room }] of Object.entries(mine)) if (!this.all.has(`g:${gid}`)) fresh.push(await this.hold(gid, room));
    if (!fresh.length) return;
    // In an order that is no order. The boxes of groups one is not in any more are not listened to.
    const { boxes, slips } = await this.listen(fresh.flatMap((g) => [g.slip.address, ...(g.slip.data.out ? [] : [g.room.box])]));
    await Promise.all(fresh.map(async (g) => {
      await this.absorb(g.slip, slips);
      this.take(g);
      if (!g.state) return this.forget(g);      // its note has not come yet
      this.heeds(g, boxes);
      this.bringUp(g, g.state.out ? g.state.out.seq : Math.max(boxes[g.room.box] ?? 0, g.state.at));
    }));
  }
  // Reads it up to there, by itself.
  bringUp(g, top) {
    g.reading = true;
    g.ready = this.reach(g, top).catch((error) => { g.wrong = error; }).then(() => { g.reading = false; return this.retireIn(g); }).catch(() => {}).then(() => this.soon(g));
    return g.ready;
  }
  async absorb(slip, slips) { if (slips[slip.address]) await this.client.absorb(slip, slips[slip.address]); }
  // If there is no room for all of them, chats go first, and then as many groups as fit.
  async listen(addresses) {
    const to = [...addresses].sort();
    try { return await this.client.quiet('listen', { to }); } catch (error) {
      if (!/does not fit/.test(error.message)) throw error;
      if (to.length < 2) return { boxes: {}, slips: {} };
      const [one, other] = [await this.listen(to.slice(0, to.length >> 1)), await this.listen(to.slice(to.length >> 1))];
      return { boxes: { ...one.boxes, ...other.boxes }, slips: { ...one.slips, ...other.slips } };
    }
  }
  async listenAgain() {
    if (!this.index) return;
    const { boxes, slips } = await this.listen([this.index.address, ...[...this.all.values()].flatMap((g) => [g.slip.address, ...(g.state?.out ? [] : [g.room.box])])]);
    // Another of one's devices may have changed a note while nobody was listening.
    for (const [address, slip] of Object.entries(slips)) {
      const mine = this.client.slips.get(address);
      const { version } = mine ?? {};
      await this.client.absorb(mine, slip);
      if (mine && mine.version !== version) await this.noted(address);
    }
    await Promise.all([...this.all.values()].filter((g) => g.state).map((g) => { this.heeds(g, boxes); return boxes[g.room.box] && this.reach(g, boxes[g.room.box]); }));
  }
  // Whether there was room to listen to it. If there was not, it has to be read before writing.
  heeds(g, boxes) { g.deaf = !g.state.out && !boxes[g.room.box]; }
  async makeRoom() { const from = [...this.all.values()].flatMap((g) => [g.slip.address, g.room.box]); if (from.length) await this.client.quiet('unhear', { from }); }
  async hold(gid, secret) {
    const room = await roomOf(secret);
    const g = { id: `g:${gid}`, room, slip: await this.client.slip(`group|${gid}`, NOTE), state: null, first: 0, last: 0, trail: null, messages: new Map(), photo: null };
    this.all.set(g.id, g);
    this.boxes.set(room.box, g);
    return g;
  }
  forget(g) { this.all.delete(g.id); this.boxes.delete(g.room.box); if (g.photo) URL.revokeObjectURL?.(g.photo.url); }
  // From the note to what is in hand.
  take(g) {
    const note = structuredClone(g.slip.data);
    if (!note.expect && !note.list) return;
    g.state ??= Object.assign(begin(g.room, note.expect, note.at), Object.fromEntries(KEPT.filter((what) => note[what] !== undefined).map((what) => [what, note[what]])));
    g.left ??= !!note.out;
    for (const [keyId, seq] of Object.entries(note.old ?? {})) g.state.old[keyId] = Math.max(g.state.old[keyId] ?? 0, seq);
  }
  // What is in hand goes to the note, unless another of one's devices has read further. `more` changes the rest of it.
  save(g, more = () => {}) {
    return this.client.change(g.slip, (note) => {
      if (!((note.at ?? -1) > g.state.at)) for (const what of KEPT) note[what] = structuredClone(g.state[what]);
      note.since ??= g.state.at;
      note.old = Object.fromEntries([...new Set([...Object.keys(note.old ?? {}), ...Object.keys(g.state.old)])].map((id) => [id, Math.max(note.old?.[id] ?? 0, g.state.old[id] ?? 0)]));
      more(note);
    });
  }
  addresses() { return new Set([...(this.index ? [this.index.address] : []), ...[...this.all.values()].map((g) => g.slip.address)]); }
  get(id) {
    const g = this.all.get(id);
    if (!g) throw new Error('That group is not here.');
    return g;
  }
  // Whoever is in: not whoever was taken out, or left.
  here(id) { const g = this.get(id); if (g.state.out || !g.state.list) throw new Error(NOT_IN); if (g.state.stale) throw new Error(STALE); return g; }
  // A group that was read to the end. What is asked while the line comes back waits for it.
  async open(id) {
    await this.client.talk();
    await this.ready;
    const g = this.get(id);
    await g.ready;
    if (g.deaf && !g.state.out) { const { messages: [last] } = await this.client.quiet('read', { box: g.room.box, limit: 1 }); if (last) await this.reach(g, last.seq); }
    return g;
  }
  async mine(id) { await this.open(id); return this.here(id); }

  // --- the box. One thing at a time in each group, so that everything is read in order and nothing is skipped.
  // The same for changes of the list: `pending` is one.
  inOrder(g, run) { const done = (g.signing ?? Promise.resolve()).then(run); g.signing = done.catch(() => {}); return done; }
  inTurn(g, run) { const done = (g.busy ?? Promise.resolve()).then(run); g.busy = done.catch(() => {}); return done; }
  async rows(g, from, to) {
    const rows = [];
    for (let before = to + 1; before > from;) {
      const { messages } = await this.client.quiet('read', { box: g.room.box, before, limit: PAGE });
      if (!messages.length) break;
      rows.unshift(...messages.filter((m) => m.seq >= from));
      before = messages[0].seq;
    }
    return rows;
  }
  // Reads what there is up to `top`. The first time, also what was seen before, for there to be something on the screen, and all that was not read yet.
  // By parts, and leaving written how far it got: what someone who floods a group leaves there is read only once.
  reach(g, top) {
    return this.inTurn(g, async () => {
      const { since = 1, seen = 0 } = g.slip.data;
      const { state } = g;
      if (!g.last) {
        const to = Math.min(state.at, top);
        const from = Math.max(since, Math.min(state.at + 1, top - PAGE + 1, Math.max(seen + 1, top - BACK)));
        const back = state.list && from <= to ? await readBack(this.ctx(), state, await this.rows(g, from, to), state.print) : { shown: [], expect: state.print };
        for (const m of back.shown) this.put(g, m);
        Object.assign(g, { trail: back.expect, first: from, last: Math.max(to, since - 1, 0) });
      }
      for (let parts = 1; g.last < top; parts++) {
        const to = Math.min(g.last + PAGE, top);
        await this.read(g, await this.rows(g, g.last + 1, to));
        g.last = to;
        if (parts % 10 === 0) await this.save(g);
        else if (parts > 1 && g.last >= top) g.behind = true;
      }
    });
  }
  // New rows. If they change who is there, it has to be written down soon: see arrived and settle.
  async read(g, rows) {
    const { state } = g;
    const had = !!state.list;
    const who = () => JSON.stringify([state.print, state.shadow?.print, state.cuts]);
    const before = who();
    for (const m of await readOn(this.ctx(), state, rows)) this.put(g, m);
    if (!had && state.list) g.trail = null;      // nothing before the first list is for this person
    if (who() !== before) g.behind = true;
  }
  put(g, m) { g.messages.set(m.id, m); }
  goBack(g, fast) {
    return this.inTurn(g, async () => {
      const since = g.slip.data.since ?? 1;
      if (g.first <= since) return;
      const { messages } = fast ? await this.client.pages(g.room.box, g.first) : await this.client.quiet('read', { box: g.room.box, before: g.first, limit: PAGE });
      const { shown, expect } = await readBack(this.ctx(), g.state, messages.filter((m) => m.seq >= since), g.trail);
      g.trail = expect;
      g.first = Math.max(since, messages[0]?.seq ?? since);
      for (const m of shown) if (!g.messages.has(m.id)) this.put(g, m);
    });
  }
  // A row by itself: a new one, or one that takes the place of another.
  async arrived(g, row) {
    const now = await this.inTurn(g, async () => {
      if (row.seq !== g.last + 1) return false;
      await this.read(g, [row]);
      return g.last = row.seq;
    });
    if (!now && row.seq > g.last) await this.reach(g, row.seq);
    else if (!now) await this.inTurn(g, async () => { const m = await readAgain(this.ctx(), g.state, row); if (m) this.put(g, m); else g.messages.delete(row.id); });
    if (g.behind) { g.behind = false; await this.save(g); }
    this.soon(g);
    return g.messages.get(row.id) ?? null;
  }
  async heard(event) {
    const g = this.boxes.get(event.box);
    if (!g?.state || g.state.out) return;
    const { list, out } = g.state;
    const there = this.there(g);
    const had = g.messages.has(event.message.id);
    const message = await this.arrived(g, event.message);
    const other = list !== g.state.list || out !== g.state.out;
    if (other) this.client.hook();
    if (other || there !== this.there(g)) this.client.emit('key', { with: g.id });
    if (!message && !had && list === g.state.list) return;      // nothing that is for this person
    const unseen = !message || (await this.client.about(message.from)).data.blocked;      // on the screen, it does not count as something new
    this.client.emit('message', { with: g.id, message: unseen ? { from: '', content: { type: 'react' } } : message });
  }
  // Who has come in and has not left. It changes without the list: whoever comes in or leaves only says so, and the admin's app may take long.
  there({ state }) { return String(state.list?.members.map(([, keyId]) => keyId).filter((keyId) => isIn(state, keyId) && !isOut(state, keyId))); }
  // That someone is writing: see typing in client.js.
  async typing(id) {
    const g = this.all.get(id);
    if (!g?.state?.list || g.state.out || g.state.stale) return;
    await this.client.quiet('typing', { box: g.room.box, data: await lockTyping(this.ctx(), g.state) });
  }
  async typed({ box, data }) {
    const g = this.boxes.get(box);
    if (!g?.state?.list || g.state.out || g.state.stale) return;
    const { last } = g;
    const from = await openTyping(this.ctx(), g.state, data);
    if (from && !(await this.client.about(from)).data.blocked && g.last === last) this.client.emit('typing', { with: g.id, from });
  }
  // Another of one's devices changed a note.
  async noted(address) {
    if (address === this.index?.address) { await this.gather(); await this.client.hook(); return this.client.emit('seen'); }
    for (const g of this.all.values()) if (g.slip.address === address) {
      if (g.state?.out && !g.slip.data.out || g.state?.stale && !g.slip.data.stale) { this.forget(g); await this.gather(); } else this.take(g);      // back in it, from another device
      this.client.hook();      // it may have been muted there
    }
    this.client.emit('seen');
  }

  // --- what the app does by itself: to say it came in, to finish what was left half done, and what only the admin's can do.
  soon(g) { this.work = this.work.then(() => this.settle(g)).catch((error) => { g.wrong = error; }); }
  async settle(g) {
    const { client } = this;
    if (g.half || this.all.get(g.id) !== g) return;      // it is being made, or it is not here any more
    if (g.state.out) {
      if (g.left) return;
      g.left = true;
      await this.save(g);
      await client.quiet('unhear', { from: [g.room.box] });
      await client.unhook(null, [], [g.room.bell, await callOf(g.room.calls, client.me.sub)]);
      return client.hook();
    }
    if (g.behind) { g.behind = false; await this.save(g); }      // not to read all of it again next time
    if (!g.state.list || g.state.stale || client.me.status !== 'in' || isOut(g.state, client.account.keyId)) return;
    const { pending, asked } = g.slip.data;
    if (pending) await this.inOrder(g, () => this.finish(g));
    // Once for each list that asks for it, whether or not it comes back.
    if (!g.state.joined && g.told !== g.state.print) {
      const signer = await this.signer(g);
      g.told = g.state.print;
      if (!g.state.joined && !g.state.out) await this.queue(g.id, { type: 'join', sign: signOf(signer), ...(asked && { asked: true }) }).catch((error) => { g.told = null; throw error; });
      if (asked) await this.save(g, (note) => { delete note.asked; });      // it is said once
    }
    if (g.state.list.admin !== client.account.keyId) return;
    await this.invite(g);
    // Whoever left, or has another key now, goes out of the list.
    const gone = g.state.list.members.filter(([, keyId]) => keyId !== client.account.keyId && isOut(g.state, keyId));
    if (gone.length) await this.sign(g, (list) => { list.members = list.members.filter((m) => !gone.some((one) => one[1] === m[1])); });
  }
  // What this person signs with in this group. All their devices have the same one.
  async signer(g) {
    if (!g.slip.data.sign) { const made = await makeSigner(); await this.save(g, (note) => { note.sign ??= made; }); }
    return g.slip.data.sign;
  }
  // The keys that were replaced: what comes with them from now on does not count. Like retire in client.js, for the box of the group.
  async retire() { await Promise.all([...this.all.values()].map(async (g) => { await g.ready; await this.retireIn(g); })); }
  // Not half way through reading it: what that key had written before would be lost.
  retireIn(g) {
    return this.inTurn(g, async () => {
      if (!g.state?.list || g.state.out) return;
      const { replaced } = this.ctx();
      const fresh = g.state.list.members.map((m) => m[1]).filter((keyId) => replaced(keyId) && g.state.old[keyId] === undefined);
      for (const keyId of fresh) g.state.old[keyId] = Math.max(g.last, g.state.at);
      if (!fresh.length) return;
      await this.save(g);
      this.client.emit('key', { with: g.id });
      this.soon(g);
    });
  }
  // Until there is nothing left to do. For tests, and for leaving.
  async idle() { await this.ready; await this.settled(); for (let now; now !== this.work;) { now = this.work; await now; } }

  // --- the list of people. Only the admin changes it.
  // The change is written down before it goes: if the line falls, the same one goes again, and never another in its place.
  // `more`: what else has to be written down with it.
  sign(g, alter, more) { return this.inOrder(g, () => this.signNow(g, alter, more)); }
  async signNow(g, alter, more = () => {}) {
    const mine = this.client.account.keyId;
    for (let tries = 0; ; tries++) {
      await this.client.talk();
      if (g.state.list?.admin !== mine || g.state.out) throw new Error('Only the admin can do that.');
      const signer = await this.signer(g);
      if (!sameSign(signer, g.state.list.sign)) throw new Error('Only the admin can do that.');
      const said = await change(g.state.list, g.state.print, signer, this.made(g), alter);
      await this.save(g, (note) => { note.pending = said; more(note); });
      if (await this.finish(g)) return;
      if (tries > 4) throw new Error('The group keeps changing. Try again.');
    }
  }
  made(g) { return { at: Date.now(), n: g.state.n + 1 }; }
  // Says whether the change that was pending is the list there is now.
  async finish(g) {
    const { pending } = g.slip.data;
    if (!pending) return true;
    const print = await printOf(pending);
    const is = () => g.state.print === print;
    if (!is() && pending.next.v > g.state.list.v) await this.post(g, await lockChange(g.room, pending));
    const done = is();
    await this.save(g, (note) => { if (JSON.stringify(note.pending) === JSON.stringify(pending)) delete note.pending; });
    return done;
  }
  async members(subs) {
    const list = [];
    for (const sub of new Set(subs)) {
      const { person } = await this.client.person(sub);
      this.client.keyFor(person);
      if (person.gone) throw new Error(`~${person.handle} is not here any more.`);
      list.push([sub, person.keyId]);
    }
    return list;
  }
  async make({ name, photo = null, subs }) {
    const { client } = this;
    await client.talk();
    await this.ready;
    if (!isName(name)) throw new Error('Start the name with a letter, a number or an emoji.');
    if (this.count() >= MOST) throw new Error(`You can be in up to ${MOST} groups.`);
    const people = await this.members(subs.filter((sub) => sub !== client.me.sub));
    if (people.length + 1 > SEATS) throw new Error(`A group can have up to ${SEATS} people.`);
    const [secret, signer, place] = [newRoom(), await makeSigner(), photo && await this.upload(photo)];
    const g = await this.hold((await roomOf(secret)).gid, secret);
    const said = await change(null, null, signer, { at: Date.now(), n: 1 }, (list) => Object.assign(list, { gid: g.room.gid, name, photo: place, admin: client.account.keyId, sign: signOf(signer), members: [[client.me.sub, client.account.keyId], ...people].map(([sub, keyId], seat) => [sub, keyId, seat]) }));
    Object.assign(g, { state: begin(g.room, await printOf(said), 0), half: true });
    // First what makes the group, and then the notes: if the line falls half way, nobody knows of it, not even oneself, and there is nothing to mend.
    try {
      await this.post(g, await lockChange(g.room, said));
      await this.save(g, (note) => Object.assign(note, { since: 1, sign: signer, inviting: people.map(([, keyId]) => keyId) }));
      await client.change(this.index, (index) => { (index.in ??= {})[g.room.gid] = { room: secret, seq: 1 }; });
    } catch (error) { this.forget(g); throw error; }
    g.half = false;
    this.heeds(g, (await this.listen([g.slip.address, g.room.box])).boxes);
    this.soon(g);
    await client.hook();
    return g.id;
  }
  async edit(id, { name, bio, photo }) {
    const g = await this.mine(id);
    const now = this.group(g);
    const place = photo === undefined || photo === now.photo ? undefined : photo && await this.upload(photo);
    if (name !== undefined && !isName(name) || bio !== undefined && !isBio(bio)) throw new Error('Start the name with a letter, a number or an emoji.');
    const before = g.state.list.photo;
    if ((name ?? now.name) === now.name && (bio ?? now.bio) === now.bio && place === undefined) return;
    await this.sign(g, (list) => { if (name !== undefined) list.name = name; if (bio !== undefined) list.bio = bio; if (place !== undefined) list.photo = place; });
    if (place !== undefined && before) await this.client.discard(before.file).catch(() => {});
  }
  async add(id, subs) {
    const g = await this.mine(id);
    const people = await this.members(subs);
    await this.sign(g, (list) => {
      const fresh = people.filter(([sub]) => !list.members.some((m) => m[0] === sub));
      if (list.members.length + fresh.length > SEATS) throw new Error(`A group can have up to ${SEATS} people.`);
      const seats = freeSeats(list);
      list.members.push(...fresh.map(([sub, keyId], i) => [sub, keyId, seats[i]]));
    }, (note) => { note.inviting = [...new Set([...(note.inviting ?? []), ...people.map(([, keyId]) => keyId)])]; });
    this.soon(g);
  }
  async remove(id, sub) { const g = await this.mine(id); await this.sign(g, (list) => { list.members = list.members.filter((m) => m[0] !== sub); }); this.soon(g); }
  async handOver(id, sub) {
    const g = await this.mine(id);
    const [, keyId] = g.state.list.members.find((m) => m[0] === sub) ?? [];
    const sign = g.state.signs[keyId];
    if (!sign || isOut(g.state, keyId)) throw new Error(`${this.client.people.get(sub)?.profile?.name ?? 'That person'} has to open the group first.`);
    await this.sign(g, (list) => Object.assign(list, { admin: keyId, sign }));
    this.soon(g);
  }
  // It counts at once, whether or not the admin is there. The admin's app takes them out of the list later.
  async leave(id) {
    const g = await this.open(id);      // also from one where one can’t write
    await this.queue(id, { type: 'leave' });
    await this.settle(g);
  }

  // --- invitations: a message of two people that is not seen. It says where the group is, and what its list is called; the list is in its box.
  // Whoever comes in begins to read at the last change of the list, which has them in it.
  async invite(g) {
    for (const keyId of g.slip.data.inviting ?? []) {
      const [sub] = g.state.list.members.find((m) => m[1] === keyId) ?? [];
      // Not in the list yet: another of one's devices is adding them, or this one is about to. It is their turn when they are.
      if (!sub && !isOut(g.state, keyId)) continue;
      if (sub) try { await this.client.queue(sub, { type: 'invite', room: g.room.secret, seq: g.state.where, print: g.state.print, once: toB64(random(16)) }); } catch (error) { if (connection(error)) throw error; }
      await this.save(g, (note) => { note.inviting = note.inviting?.filter((one) => one !== keyId); });
    }
  }
  // The client leaves here the invitations it finds among the messages of two people. They are answered once groups are in. `at`: when, by the clock
  // of whoever sent it.
  invited(sub, keyId, { content: { room, seq, print }, at }) { if (isHash(room) && isHash(print) && Number.isSafeInteger(seq) && seq > 0 && this.came.length < 1000) this.came.push({ sub, keyId, room, seq, print, at }); }
  // `asks`: { gid: [{ room, seq, print, sub, keyId, at }, ...] }, one of each person who says they are the admin. One that leads nowhere is not written
  // down: otherwise anyone could spoil the good one with it.
  async answer() {
    const { client } = this;
    if (!this.index) return;
    let unknown = false;
    for (const ask of this.came.splice(0)) {
      const { sub, seq } = ask;
      if ((this.bad.get(sub) ?? 0) >= EACH || (await client.about(sub)).data.blocked) continue;
      const found = await this.peek(ask).catch((error) => { if (connection(error)) throw error; return null; });
      if (!found || !(await this.follows(found))) { this.bad.set(sub, (this.bad.get(sub) ?? 0) + 1); continue; }
      const { gid } = found;
      if ((this.index.data.done?.[`${gid}|${sub}`] ?? 0) >= seq || this.isHere(gid)) continue;
      if (client.isFriend(sub) && this.count() < MOST && !this.all.get(`g:${gid}`)?.state?.stale) { await this.enter(found, false).catch((error) => { this.wrong = error; }); continue; }
      await this.keepAsk(found);
      unknown ||= !client.isFriend(sub);
    }
    // They may have become friends since RemiliaNET was last asked. It is asked about everyone, as when a profile is opened, so it is not told who
    // this is about. Nobody waits for it.
    if (unknown) client.refreshFriends('soon').catch(() => {});
  }
  // Once it is known who one's friends are: an invitation of theirs that was waiting for a yes does not need it.
  async answerFriends() {
    await this.ready;
    const waiting = Object.entries(this.index?.data.asks ?? {}).map(([gid, asks]) => [gid, asks.filter(({ sub }) => this.client.isFriend(sub))]).filter(([, asks]) => asks.length);
    if (!waiting.length) return;
    this.came.push(...waiting.flatMap(([, asks]) => asks));
    await this.answer();
    for (const [gid] of waiting) this.client.emit('key', { with: `g:${gid}` });      // the invitation may be on the screen
  }
  async keepAsk({ gid, room, seq, print, sub, keyId, at }) {
    await this.client.change(this.index, (index) => {
      const ask = { room: room.secret, seq, print, sub, keyId, at };
      const asks = index.asks ??= {};
      const all = Object.values(asks).flat();
      const others = (asks[gid] ?? []).filter((one) => one.sub !== sub);
      if (others.length > 2 || others.length === (asks[gid] ?? []).length && (all.length >= ASKING || all.filter((one) => one.sub === sub).length >= EACH)) return;      // nobody fills this up
      asks[gid] = [...others, ask];
    });
  }
  // If one was there, and cannot tell who is in charge now, an invitation is good only if it is to a list that comes from the one they knew: whoever was
  // taken out could make one up.
  async follows({ gid, print, seq }) {
    const g = this.all.get(`g:${gid}`);
    if (!g?.state?.stale) return true;
    await g.ready;
    if (g.last < seq) await this.reach(g, seq);
    return !!g.state.shadow?.names.includes(print);
  }
  // Whether this person is in it, and can go on there.
  isHere(gid) { const { state } = this.all.get(`g:${gid}`) ?? {}; return !!this.index.data.in?.[gid] && !state?.out && !state?.stale; }
  // What an invitation leads to, as long as it comes from whoever is the admin and this person is there. Null if it leads nowhere.
  async peek(ask) {
    if (this.asks.get(ask.print)?.keyId === ask.keyId) return this.asks.get(ask.print);      // someone else may be passing it on
    const room = await roomOf(ask.room);
    const { messages: [row] } = await this.client.quiet('read', { box: room.box, before: ask.seq + 1, limit: 1 });
    const said = row?.seq === ask.seq ? await changeIn(room, row) : null;
    if (await nameOfChange(said) !== ask.print) return null;
    const { next } = said;
    if (next.gid !== room.gid || next.admin !== ask.keyId || seatOf(next, this.client.account.keyId) === undefined) return null;
    const found = { ...ask, gid: room.gid, room, list: next };
    this.asks.set(ask.print, found);
    return found;
  }
  async look(gid) {
    for (const ask of this.index?.data.asks?.[gid] ?? []) if (!(await this.client.about(ask.sub)).data.blocked) return this.peek(ask);
    return null;
  }
  // An invitation that was answered does not come back, however many times it is read.
  async done({ gid, sub, seq }, more = () => {}) {
    await this.client.change(this.index, (index) => {
      if (index.asks?.[gid]) { index.asks[gid] = index.asks[gid].filter((one) => one.sub !== sub); if (!index.asks[gid].length) delete index.asks[gid]; }
      const name = `${gid}|${sub}`;
      index.done = Object.fromEntries([...Object.entries(index.done ?? {}).filter(([one]) => one !== name), [name, Math.max(seq, index.done?.[name] ?? 0)]].slice(-GONE));
      more(index);
    });
  }
  async join(id) {
    await this.ready;
    const ask = await this.look(gidOf(id));
    if (!ask) throw new Error('That invitation is not good any more.');
    await this.enter(ask, true);
  }
  async enter(ask, asked, again = false) {
    const { client } = this;
    if (this.count() >= MOST) throw new Error(`You can be in up to ${MOST} groups.`);
    const { gid } = ask;
    const back = this.all.get(`g:${gid}`);      // someone who had been there goes on from where they were
    const g = back ?? await this.hold(gid, ask.room.secret);
    if (!back) g.state = begin(g.room, ask.print, ask.seq - 1);
    else if (g.state.stale) {      // from the list whoever invites says there is, with what was known of the people before
      const { cuts, old, seats, k, n, again } = g.state;
      // Only what was known until there: what came after is read again.
      for (const [keyId, ranges] of Object.entries(cuts)) cuts[keyId] = ranges.filter(([from]) => from < ask.seq);
      Object.assign(g, { state: { ...begin(g.room, ask.print, ask.seq - 1), cuts, old, seats, k, n, again: [...again, ask.seq] }, last: ask.seq - 1 });
      await client.change(g.slip, (note) => { note.at = -1; });      // this goes over what was written there, though it had been read further
    }
    await this.save(g, (note) => { if (!back) note.since = ask.seq; if (asked) note.asked = true; else delete note.asked; });
    await this.done(ask, (index) => { (index.in ??= {})[gid] = { room: ask.room.secret, seq: ask.seq, sub: ask.sub }; });
    const { boxes } = await this.listen([g.slip.address, g.room.box]);
    this.heeds(g, boxes);
    await this.bringUp(g, Math.max(boxes[g.room.box] ?? 0, ask.seq));
    // On the way it turned out that one cannot tell who is in charge: this same invitation says it, if whoever got it says yes to it.
    if (g.state.stale && !again && await this.follows(ask)) return asked ? this.enter(ask, asked, true) : this.keepAsk(ask);
    if (g.state.out || !g.state.list) { g.left = false; this.soon(g); if (asked) throw new Error('That invitation is not good any more.'); return; }
    Object.assign(g, { left: false, told: null, fresh: asked ? null : ask.sub });      // `fresh`: who added this person, until it is looked at
    await this.save(g);
    this.soon(g);
    await client.hook();
  }
  async decline(id) { const ask = await this.look(gidOf(id)); if (ask) await this.done(ask); }
  count() { return [...this.all.values()].filter((g) => !g.state?.out).length; }

  // --- messages
  queue(id, content) {
    const sent = (this.sending.get(id) ?? Promise.resolve()).catch(() => {}).then(async () => this.deliver(await (content.type === 'leave' ? this.open(id) : this.mine(id)), content));
    this.sending.set(id, sent);
    return sent;
  }
  async deliver(g, content) {
    const { client } = this;
    if (g.state.out) throw new Error(NOT_IN);
    const said = { once: toB64(random(16)), ...content };
    const { row } = await this.post(g, async () => {
      const { at, n } = place([], '');      // the time; the place comes from everything that was read
      const locked = await lockFor(this.ctx(), g.state, { ...said, at, n: Math.max(n, g.state.n + 1), k: g.state.k + 1 });
      return { ...locked, ...(said.type === 'leave' ? { kept: true } : { eraser: await sha256(await client.own.eraser(said.once)) }) };
    }, !['react', 'join', 'leave'].includes(said.type), said.calls);
    return this.view(g).then(({ all }) => all.find((m) => m.id === row.id) ?? g.messages.get(row.id));
  }
  // `message`, or how to make it: it is locked again if the list of people changed meanwhile, since someone may have another key.
  async post(g, message, rings = false, calls = []) {
    const { client } = this;
    for (let tries = 0; ; tries++) {
      await client.talk();
      const { turn } = client;
      await client.settle();
      if (!(await client.isEveryones({ turn, hash: client.members?.hash }))) { if (tries > 5) throw new Error('The list of people keeps changing. Try again.'); await client.update(); continue; }
      const locked = typeof message === 'function' ? await message() : message;
      // What does not ring goes with a bell too, one that leads nowhere: it does not show.
      const [bell, skip] = [rings ? g.room.bell : toB64(random(16)), await this.places(g.room.bell)];
      const also = await this.callsFor(g, calls);
      try {
        const row = await client.quiet('post', { box: g.room.box, message: locked, bell, skip, also, turn });
        await this.arrived(g, row);
        return { row };
      } catch (error) {
        if (error.code !== 'behind' || tries > 5) throw error;
        await client.update();
      }
    }
  }
  // The bells of those it names, if they are in. Always as many, in no order: the rest lead nowhere, and how many it names does not show on the line.
  async callsFor(g, calls) {
    const { sub: me } = this.client.me;
    const inside = new Set(!calls.length ? [] : this.group(g).members.filter((m) => !m.invited && m.sub !== me).map((m) => m.sub));
    const called = [...new Set(calls.map(([, sub]) => sub))].filter((sub) => inside.has(sub)).slice(0, AT_ONCE);
    const also = await Promise.all(called.map(async (sub) => ({ bell: await callOf(g.room.calls, sub), by: await markOf(g.room.calls, me) })));
    while (also.length < AT_ONCE) also.push({ bell: toB64(random(16)), by: toB64(random(15)) });
    return also.sort((a, b) => (a.bell < b.bell ? -1 : 1));
  }
  // The places of one's own devices on a bell that many share.
  async places(code) {
    const bell = await bellOf(code);
    return Promise.all([...new Set([this.client.ear, ...Object.values(this.client.book.data.devices ?? {}).map((d) => d.ear)])].slice(0, 50).map((ear) => slotOf(ear, bell)));
  }
  async erase(id, name) {
    const g = await this.mine(id);
    const m = g.messages.get(name);
    if (!m || m.from !== this.client.me.sub || m.content?.type === 'note') throw new Error('Only whoever wrote a message can delete it.');
    const { data } = await lockErased(this.ctx(), g.state, name, m);
    await this.arrived(g, await this.client.quiet('erase', { box: g.room.box, id: name, code: await this.client.own.eraser(m.once), data }));
    if (brings(m.content)) for (const file of filesOf(m.content)) await this.client.discard(file);
  }
  // In order, with what happened in the group among what was said, and without whoever this person blocked.
  async view(g) {
    const blocked = new Set((await this.client.blocked()).map((b) => b.sub));
    // What was said while this person was out is not missing: each stretch is put in order by itself.
    const away = [...(g.state.cuts[this.client.account.keyId] ?? []).filter(([, to]) => to).map(([, to]) => to), ...g.state.again];
    const parts = [];
    for (const m of g.messages.values()) (parts[away.filter((to) => m.seq >= to).length] ??= []).push(m);
    const placed = [];
    for (const part of parts) if (part) placed.push(...arrange(part, { after: placed.at(-1)?.when ?? 0 }));
    const all = placed.map((m) => {
      if (m.content?.type === 'note') return { ...m, from: m.content.by };
      if (m.content?.type === 'leave') return { ...m, content: { type: 'note', what: 'left', by: m.from } };
      if (m.content?.type === 'join') return { ...m, content: m.content.asked === true ? { type: 'note', what: 'joined', by: m.from } : { type: 'quiet' } };
      return blocked.has(m.from) ? { ...m, deleted: false, missing: false, content: { type: 'quiet' } } : m;
    });
    return { ...gather(all), more: g.first > (g.slip.data.since ?? 1) };
  }
  unread(g, all) { return all.filter((m) => m.from !== this.client.me.sub && !m.deleted && m.content.type !== 'note' && m.seq > (g.slip.data.seen ?? 0)); }
  async history(id, count = 60) {
    await this.ready;
    if (this.index?.data.asks?.[gidOf(id)] && !this.isHere(gidOf(id))) return { messages: [], more: false, lost: false, newFrom: null, blocked: false, stranger: true };
    const g = await this.open(id);
    let { all, more, lost } = await this.view(g);
    while (all.length < count && more) { await this.goBack(g); ({ all, more, lost } = await this.view(g)); }
    return { messages: all, more, lost, newFrom: this.unread(g, all)[0]?.id ?? null, blocked: false, stranger: false };
  }
  async older(id) { return this.history(id, (await this.view(await this.open(id))).all.length + 60); }
  async every(id, tell, signal) {
    await this.ready;
    const g = await this.open(id);
    for (;;) {
      const { all, more } = await this.view(g);
      if (signal?.aborted) return all;
      tell(all, more);
      if (!more) return all;
      await this.goBack(g, true);
    }
  }
  async message(id, name) {
    const g = await this.open(id);
    for (;;) {
      const { all, more } = await this.view(g);
      const found = all.find((m) => m.id === name);
      if (found || !more) return found ?? null;
      await this.goBack(g);
    }
  }

  // --- what the screens show
  sub(g, keyId) { return g.state.list.members.find((m) => m[1] === keyId)?.[0]; }
  group(g) {
    const { list, out } = g.state;
    const [mine, boss] = [this.client.account.keyId, this.client.people.get(this.sub(g, list.admin))];
    const admin = isOut(g.state, list.admin) || boss?.person.gone ? null : list.admin;
    if (list.photo && g.photo?.file !== list.photo.file) this.bring(g, list.photo);
    return { id: g.id, name: list.name, bio: list.bio, photo: list.photo && g.photo?.file === list.photo.file ? g.photo.url : null, admin: admin && this.sub(g, admin), status: out ? out.how : g.state.stale ? 'stale' : 'in', by: null, apart: !out && isApart(g.state),
      members: list.members.filter(([, keyId]) => !isOut(g.state, keyId)).map(([sub, keyId]) => ({ sub, invited: keyId !== mine && !isIn(g.state, keyId) })) };
  }
  asked({ gid, list, sub }) { return { id: `g:${gid}`, name: list.name, bio: list.bio, photo: null, admin: sub, status: 'invited', by: sub, members: list.members.map(([one]) => ({ sub: one, invited: one === this.client.me.sub })) }; }
  async groupOf(id) {
    await this.ready;
    const g = this.all.get(id);
    if (g?.state?.list && !g.state.out && !g.state.stale) return this.group(g);
    const ask = await this.look(gidOf(id));
    if (ask) return this.asked(ask);
    return this.group(await this.open(id));
  }
  // They are waited for a little, so that they come together with the chats. If they take long, the screens are told when they are here.
  async chats() {
    let here = false;
    const done = this.ready.then(() => this.settled());
    await Promise.race([done.then(() => { here = true; }), new Promise((ok) => { const timer = setTimeout(ok, 1500); timer.unref?.(); })]);
    if (!here) done.then(() => this.client.emit('seen'));
    const list = [];
    for (const gid of Object.keys(this.index?.data.asks ?? {})) {
      const ask = await this.look(gid).catch(() => null);
      if (ask) list.push({ with: `g:${gid}`, group: this.asked(ask), last: { id: ask.print, from: ask.sub, when: Math.min(ask.at, Date.now()), content: { type: 'note', what: 'added', by: ask.sub, whom: [this.client.me.sub], more: 0 } }, latest: null, unread: 0, muted: false, marked: false, blocked: false, stranger: true, asks: true });
    }
    for (const g of this.all.values()) {
      if (!g.state?.list || list.some((c) => c.with === g.id)) continue;
      let { all, more, latest } = await this.view(g);
      while (!all.length && more && !g.reading) { await this.goBack(g); ({ all, more, latest } = await this.view(g)); }
      const { mute, unread: marked } = g.slip.data;
      list.push({ with: g.id, group: this.group(g), last: all.at(-1) ?? { id: g.id, from: '', when: 0, content: { type: 'note', what: 'created', by: this.sub(g, g.state.list.admin) } }, latest, unread: this.unread(g, all).length, muted: !!mute, marked: !!marked, blocked: false, stranger: false, asks: false, fresh: g.fresh });
    }
    return list;
  }
  // Its photo is a small file, like any other. It is brought once, and the screens are told.
  async upload(address) {
    const bytes = fromB64(address.split(',')[1]);
    sizeOf(bytes);
    const packed = await pack(bytes, {});
    if (packed.said.parts !== 1) throw new Error('This photo is too large.');
    await this.client.upload(packed);
    return packed.said;
  }
  bring(g, place) {
    g.photo = { file: place.file, url: null };
    unpack(place, async (part) => (await this.client.quiet('take', { file: place.file, part })).data).then((bytes) => {
      sizeOf(bytes);
      g.photo = { file: place.file, url: `data:image/jpeg;base64,${toB64(bytes).replace(/-/g, '+').replace(/_/g, '/')}` };
      this.client.emit('key', { with: g.id });
    }).catch(() => {});
  }
  async seen(id) { const g = this.all.get(id); if (g) g.fresh = null; if (g?.state?.list && !g.reading) await this.save(g, (note) => { delete note.unread; note.seen = Math.max(note.seen ?? 0, g.last); }); }
  async markUnread(id) { await this.save(await this.open(id), (note) => { note.unread = true; }); }
  isMuted(id) { return !!this.all.get(id)?.slip.data.mute; }
  async mute(id, on) {
    const g = await this.open(id);
    await this.save(g, (note) => { if (!!note.mute === on) return; if (on) Object.assign(note, { mute: true, downs: (note.downs ?? 0) + 1 }); else delete note.mute; });
    if (on) await this.client.unhook(null, [], [g.room.bell]);
  }
  // Only once one is out of it. Nothing of it stays here.
  async hide(id) {
    const g = await this.open(id);
    if (!g.state.out) throw new Error('Leave the group first.');
    const { seq = 0, sub = this.client.me.sub } = this.index.data.in?.[g.room.gid] ?? {};
    this.forget(g);
    await this.done({ gid: g.room.gid, sub, seq }, (index) => { delete index.in?.[g.room.gid]; });
    await this.client.quiet('drop', { addresses: [g.slip.address] });
    this.client.slips.delete(g.slip.address);
    this.client.kept.delete(g.slip.address);
  }
  // Bells: see bells.js. One for each group, that all its people share, unless it is muted; and one of this person's, for when they are named, that
  // rings all the same. `call`: to know by whom.
  async bells() {
    const all = [...this.all.values()].filter((g) => g.state?.list && !g.state.out);
    return (await Promise.all(all.map(async (g) => {
      const [{ name }, { mute, downs }, { sub: me }] = [g.state.list, g.slip.data, this.client.me];
      const who = this.group(g).members.filter((m) => m.sub !== me).map(({ sub }) => [sub, this.client.people.get(sub)?.person.handle]).filter(([, handle]) => handle);
      return [...(mute ? [] : [{ code: g.room.bell, id: g.id, name, downs }]), { code: await callOf(g.room.calls, me), id: g.id, name, call: { calls: g.room.calls, who } }];
    }))).flat();
  }
  // People whose old keys are still needed, to read what they wrote.
  needs() { const { whose } = this.ctx(); return new Set([...this.all.values()].flatMap((g) => (g.state?.list ? [...g.state.list.members.map((m) => m[0]), ...Object.keys(g.state.cuts).map(whose)] : [])).filter((sub) => { const person = this.client.people.get(sub)?.person; return person && (person.gone || person.keys.size > 1); })); }
}
