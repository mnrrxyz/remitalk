// Groups: what locks a message for several people, and who those people are. Nothing here talks to the server: see groups.js.
//
// There is no key of the group: it would have to change every time someone leaves, and two changes at once would break it in two. Each
// message is locked with a key that is used once, and a copy of that key goes with it for each member, locked with the secret whoever
// writes and that member already share. To take someone out is to stop making their copy. A copy opens only for its message, its writer
// and its reader, so whoever gets one can neither change what was said nor pass for someone else.
//
// A group has one box, always the same. Messages go there, and so do the changes of its list of people. Everyone reads all of it, in the
// same order, so everyone ends up with the same list. A change is signed by the admin, and can be opened by anyone who has the room: nobody
// can be left without knowing. The server does not let anyone erase one (`kept`).

import { fromB64, random, sha256, toB64, toText, utf8 } from './bytes.js';
import { sane } from './files.js';

export const SEATS = 30;
const TALK = 'remitalk/v1/group/';
const EC = { name: 'ECDSA', namedCurve: 'P-256' };
const SIGN = { name: 'ECDSA', hash: 'SHA-256' };
const ENDLESS = 2 ** 50;      // see order.js
// What is inside a short message, and inside any change of the list: whoever sees how long they are does not learn how many people there are.
const [LEAST, LIST] = [3584, 5120];

const work = async (what, key, iv, outside, data) => new Uint8Array(await crypto.subtle[what]({ name: 'AES-GCM', iv, additionalData: utf8(TALK + JSON.stringify(outside)) }, key, data));
const shut = async (key, outside, bytes) => { const iv = random(12); return toB64(new Uint8Array([...iv, ...await work('encrypt', key, iv, outside, bytes)])); };
const undo = (key, outside, data) => { const bytes = fromB64(data); return work('decrypt', key, bytes.slice(0, 12), outside, bytes.slice(12)); };
const keyFrom = (bytes) => crypto.subtle.importKey('raw', bytes, 'AES-GCM', false, ['encrypt', 'decrypt']);
function pad(text, least = 0) {
  const body = utf8(text);
  const padded = new Uint8Array(Math.max(least, Math.ceil((body.length + 1) / 512) * 512)).fill(32);
  padded.set(body);
  return padded;
}

// --- the room: a secret all members have. The address of the box, the bell and what goes around each message come out of it. It does not
// protect what is said: whoever leaves still knows it.
export const newRoom = () => toB64(random());
export async function roomOf(secret) {
  const base = await crypto.subtle.importKey('raw', fromB64(secret), 'HKDF', false, ['deriveKey', 'deriveBits']);
  const use = (name) => ({ name: 'HKDF', hash: 'SHA-256', salt: new Uint8Array(32), info: utf8(TALK + name) });
  const code = async (name) => toB64(await crypto.subtle.deriveBits(use(name), base, 128));
  const [gid, box, bell, calls, key] = await Promise.all([code('gid'), code('box'), code('bell'), code('calls'), crypto.subtle.deriveKey(use('outer'), base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt'])]);
  return { secret, gid, box, bell, calls, key };      // `calls`: for the bells of its people, and it never goes to the server. See bells.js
}

// --- what an admin signs with. Each member makes one for each group, and tells the others its public half: whoever gets the admin's place
// signs with their own.
export async function makeSigner() {
  const pair = await crypto.subtle.generateKey(EC, true, ['sign', 'verify']);
  const { x, y, d } = await crypto.subtle.exportKey('jwk', pair.privateKey);
  return { x, y, d };
}
export const signOf = ({ x, y }) => ({ x, y });
export const sameSign = (a, b) => !!a && !!b && a.x === b.x && a.y === b.y;

// --- the list: { gid, v, prev, name, bio, photo, admin, sign, members: [[sub, keyId, seat], ...] }. Whether it makes sense does not depend
// on whom each one knows: otherwise it would be good for some and not for others.
const isHash = (s) => typeof s === 'string' && /^[\w-]{43}$/.test(s);
const isCode = (s) => typeof s === 'string' && /^[\w-]{22}$/.test(s);
const only = (o, ...keys) => !!o && typeof o === 'object' && !Array.isArray(o) && Object.keys(o).sort().join() === keys.sort().join();
const differ = (all) => new Set(all).size === all.length;
const hidden = /[\p{Cc}\p{Zl}\p{Zp}\u200b\u200e\u200f\u202a-\u202e\u2060-\u206f\ufeff]/u;
export const isSign = (s) => only(s, 'x', 'y') && isHash(s.x) && isHash(s.y);
// It begins with a letter, a number or an emoji that can be seen: no sign that looks like ~ can make it pass for someone's handle.
export const isName = (s) => typeof s === 'string' && s === s.trim() && [...s].length <= 50 && !/^\u3030|[\u115f\u1160\u3164\uffa0]/u.test(s) && /^[\p{L}\p{N}\p{Extended_Pictographic}¿¡("«#]/u.test(s) && !hidden.test(s) && !s.includes('~');
// A name anyone gives themselves, that would pass for a handle.
export const looksSigned = (s) => /^[\s\p{DI}]*[~\u02dc\u2053\u223c\u223d\u301c\u3030\uff5e]/u.test(s);
export const isBio = (s) => typeof s === 'string' && s === s.trim() && [...s].length <= 200 && !hidden.test(s.replaceAll('\n', ''));
const isPhoto = (p) => p === null || only(p, 'file', 'key', 'parts', 'sum') && isCode(p.file) && isHash(p.key) && isHash(p.sum) && p.parts === 1;
export function isList(l) {
  return only(l, 'gid', 'v', 'prev', 'name', 'bio', 'photo', 'admin', 'sign', 'members') && isCode(l.gid) && Number.isSafeInteger(l.v) && l.v > 0 && (l.v === 1 ? l.prev === null : isHash(l.prev))
    && isName(l.name) && isBio(l.bio) && isPhoto(l.photo) && isSign(l.sign) && Array.isArray(l.members) && l.members.length > 0 && l.members.length <= SEATS
    && l.members.every((m) => Array.isArray(m) && m.length === 3 && typeof m[0] === 'string' && /^[\w-]{1,64}$/.test(m[0]) && isCode(m[1]) && Number.isSafeInteger(m[2]) && m[2] >= 0 && m[2] < SEATS)
    && [0, 1, 2].every((i) => differ(l.members.map((m) => m[i]))) && l.members.some((m) => m[1] === l.admin);
}
const flat = (l) => JSON.stringify([l.gid, l.v, l.prev, l.name, l.bio, l.photo && [l.photo.file, l.photo.key, l.photo.parts, l.photo.sum], l.admin, l.sign.x, l.sign.y, l.members]);
// The name of a change: what it leads to, when, and what it says that happened. Each one has the name of the one before (`prev`), so nobody can tell
// any of them in another way later.
export const printOf = ({ next, made, told }) => sha256(`${TALK}list|${flat(next)}|${made.at}|${made.n}|${JSON.stringify(told)}`);
export const seatOf = (list, keyId) => list?.members.find((m) => m[1] === keyId)?.[2];
export const freeSeats = (list) => Array.from({ length: SEATS }, (_, i) => i).filter((i) => !list.members.some((m) => m[2] === i));

// What changed from one list to the next, for people to read: { by, all: [{ what, whom, more }] }. It goes with the change, and has to be what
// really changed.
export function tell(was, now) {
  const some = (what, members) => (members.length ? [{ what, whom: members.slice(0, 3).map((m) => m[0]), more: Math.max(0, members.length - 3) }] : []);
  const missing = (one, other) => one.members.filter((m) => !other?.members.some((o) => o[1] === m[1]));
  const by = (was ?? now).members.find((m) => m[1] === (was ?? now).admin)[0];
  if (!was) return { by, all: [{ what: 'created' }, ...some('added', now.members.filter((m) => m[0] !== by))] };
  return { by, all: [
    ...some('added', missing(now, was)), ...some('removed', missing(was, now)), ...(now.name !== was.name ? [{ what: 'named', name: now.name }] : []), ...(now.photo?.file !== was.photo?.file ? [{ what: 'photo' }] : []),
    ...(now.admin !== was.admin ? some('admin', now.members.filter((m) => m[1] === now.admin)) : []),
  ] };
}
const signed = (next, { at, n }) => utf8(`${TALK}sign|${flat(next)}|${at}|${n}`);
// `alter` changes a copy of the list. `was`: the list there is, and `print`, the name of what made it; null for the first one. `made`: { at, n }, its
// time and its place: see order.js.
export async function change(was, print, signer, made, alter) {
  const next = was ? { ...structuredClone(was), v: was.v + 1, prev: print } : { v: 1, prev: null, bio: '', photo: null };
  alter(next);
  if (!isList(next)) throw new Error('That can’t be done to this group.');
  const key = await crypto.subtle.importKey('jwk', { kty: 'EC', crv: 'P-256', ...signer }, EC, false, ['sign']);
  return { next, made, told: tell(was, next), signature: toB64(await crypto.subtle.sign(SIGN, key, signed(next, made))) };
}
const isMade = (m) => only(m, 'at', 'n') && [m.at, m.n].every((x) => Number.isSafeInteger(x) && x > 0);
const isTold = (told, was, next) => JSON.stringify(told) === JSON.stringify(tell(was, next));
// The list that comes after `was`, or null.
export async function follow(was, print, said) {
  try {
    const { next, made, told, signature } = said;
    if (!isList(next) || !isMade(made) || next.gid !== was.gid || next.v !== was.v + 1 || next.prev !== print || !isTold(told, was, next)) return null;
    const before = new Map(was.members.map((m) => [m[1], m]));
    if (next.members.some((m) => before.has(m[1]) && String(before.get(m[1])) !== String(m))) return null;      // nobody changes seats
    if ((next.admin === was.admin) !== sameSign(next.sign, was.sign)) return null;      // the place and what signs for it go together
    const key = await crypto.subtle.importKey('jwk', { kty: 'EC', crv: 'P-256', ...was.sign }, EC, false, ['verify']);
    return await crypto.subtle.verify(SIGN, key, fromB64(signature), signed(next, made)) ? next : null;
  } catch { return null; }
}
export async function lockChange(room, said) {
  const id = await sha256(`${TALK}change|${room.box}|${JSON.stringify(said)}`);
  return { id, kept: true, data: await shut(room.key, ['message', room.box, id], pad(JSON.stringify({ change: said }), LIST)) };
}

// --- cuts: { keyId: [[from, to, id], ...] }, places in this box. What a key wrote between them does not count: whoever had it left, was taken out,
// or had not come in yet. `id`: that of the message they left with, so that the same one is not good again if they come back. `old`: { keyId: from }, of keys that were replaced, which do not come back.
const isCut = ({ cuts, old }, keyId, seq) => seq > (old[keyId] ?? Infinity) || (cuts[keyId] ?? []).some(([from, to]) => seq > from && seq < (to ?? Infinity));
export const isOut = ({ cuts, old }, keyId) => old[keyId] !== undefined || (cuts[keyId] ?? []).some(([, to]) => to === undefined || to === null);
const cut = (state, keyId, seq, id = null) => { if (!isOut({ ...state, old: {} }, keyId)) (state.cuts[keyId] ??= []).push([seq, null, id]); };
const hasLeft = (state, keyId, id) => (state.cuts[keyId] ?? []).some((range) => range[2] === id);
const mend = (state, keyId, seq) => { for (const range of state.cuts[keyId] ?? []) range[1] ??= seq; };

// --- messages. `ctx`, from groups.js: { me, whose(keyId), pair(keyId), now(keyId), replaced(keyId) }: my key, who has each one, what I
// share with them, and whether it is the one they use now, or they have another. All of them were checked with RemiliaNET's signature.
const nameFor = (room, said) => sha256(`${TALK}name|${room.gid}|${room.box}|${said}`);
async function seal(ctx, { room, list, ...state }, said, id, kind) {
  const once = random();
  const copies = Array.from({ length: SEATS }, () => toB64(random(60)));      // an empty seat has something in it too
  await Promise.all(list.members.map(async ([sub, keyId, seat]) => {
    if (ctx.whose(keyId) !== sub || !ctx.now(keyId) || isOut(state, keyId)) return;
    copies[seat] = await shut((await ctx.pair(keyId)).key, [kind, room.gid, room.box, id, ctx.me, keyId], once);
  }));
  const body = await shut(await keyFrom(once), ['body', id], pad(said));
  return { id, data: await shut(room.key, ['message', room.box, id], pad(JSON.stringify({ copies, body }), LEAST)) };
}
// `content` has `at`, `n`, `k` and `once`, as in keys.js. It also says which list its writer has.
export async function lockFor(ctx, state, content) {
  const said = JSON.stringify({ ...content, list: state.print, from: ctx.me });
  return seal(ctx, state, said, await nameFor(state.room, said), 'copy');
}
// What takes the place of a message that was erased. That it was erased, and by whom, is what each copy says.
export const lockErased = (ctx, state, id, { at, n, k, once }) => seal(ctx, state, JSON.stringify({ type: 'deleted', from: ctx.me, at, n, k, once }), id, 'erased');

// That someone is writing. Whoever left still has the room, so it is not enough to lock it with that: there is a copy for each member, as in a
// message, with nothing in it. That a copy opens says who made it.
export async function lockTyping(ctx, { room, list, ...state }) {
  const copies = Array.from({ length: SEATS }, () => toB64(random(60)));
  await Promise.all(list.members.map(async ([sub, keyId, seat]) => {
    if (keyId === ctx.me || ctx.whose(keyId) !== sub || !ctx.now(keyId) || isOut(state, keyId)) return;
    copies[seat] = await shut((await ctx.pair(keyId)).key, ['typing', room.gid, room.box, ctx.me, keyId], random());
  }));
  return shut(room.key, ['typing', room.box], pad(JSON.stringify({ copies }), LEAST));
}
// Who it is, among those who are in the group now, or null.
export async function openTyping(ctx, { room, list, ...state }, data) {
  try {
    const { copies } = JSON.parse(toText(await undo(room.key, ['typing', room.box], data)));
    const mine = copies[seatOf(list, ctx.me)];
    for (const [sub, keyId] of list.members) {
      if (keyId === ctx.me || ctx.whose(keyId) !== sub || !ctx.now(keyId) || isOut(state, keyId)) continue;
      try { await undo((await ctx.pair(keyId)).key, ['typing', room.gid, room.box, keyId, ctx.me], mine); return sub; } catch { /* someone else */ }
    }
  } catch { /* it is not for this person */ }
  return null;
}

const whole = (x) => Number.isSafeInteger(x) && x > 0;
// Who wrote it is not said outside. It is tried with everyone who is, or was, in the group. What does not open is as if it had not come: if it
// took the place of something real, the next one from the same person shows that one is missing (`k`, in order.js).
async function openRow(ctx, state, { id, seq, data }, inner) {
  const { room, list, cuts, old, seats } = state;
  if (!Array.isArray(inner?.copies)) return null;
  for (const from of new Set([...list.members.map((m) => m[1]), ...Object.keys(cuts), ...Object.keys(old)])) {
    const sub = ctx.whose(from);
    if (!sub || isCut(state, from, seq)) continue;
    const { key } = await ctx.pair(from);
    for (const seat of seats) for (const kind of ['copy', 'erased']) {
      let once;
      try { once = await undo(key, [kind, room.gid, room.box, id, from, ctx.me], inner.copies[seat]); } catch { continue; }
      try {
        const said = toText(await undo(await keyFrom(once), ['body', id], inner.body)).trimEnd();
        const { from: name, at, n, k, once: mark, list: print, ...content } = JSON.parse(said);
        if (name !== from || ![at, n, k].every(whole) || typeof content.type !== 'string') return null;
        const message = { id, seq, data, from: sub, key: from, at, n, k, once: mark, print };
        if (kind === 'erased') return { ...message, deleted: true };
        return content.type !== 'deleted' && id === await nameFor(room, said) ? { ...message, content: sane(content, ['join', 'leave']) } : null;
      } catch { return null; }
    }
  }
  return null;
}
const inside = async (room, { id, data }) => { try { return JSON.parse(toText(await undo(room.key, ['message', room.box, id], data))); } catch { return null; } };
// Only what a row says about the list, if that is what it is.
export async function changeIn(room, row) { return row.kept === true ? (await inside(room, row))?.change ?? null : null; }
// The name of what may be a change, or null.
// What it tells is looked at too: whoever comes in cannot compare the first one they read with the list before.
const isPlainTold = (told, { members }) => {
  const [here, isSub] = [(sub) => members.some((m) => m[0] === sub), (sub) => typeof sub === 'string' && /^[\w-]{1,64}$/.test(sub)];
  return only(told, 'by', 'all') && here(told.by) && Array.isArray(told.all) && told.all.length <= 6 && differ(told.all.map((one) => one?.what)) && told.all.every((one) => {
    if (['created', 'photo'].includes(one?.what)) return only(one, 'what');
    if (one?.what === 'named') return only(one, 'what', 'name') && isName(one.name);
    return ['added', 'removed', 'admin'].includes(one?.what) && only(one, 'what', 'whom', 'more') && Array.isArray(one.whom) && one.whom.length > 0 && one.whom.length <= 3 && one.whom.every(one.what === 'removed' ? isSub : here) && Number.isSafeInteger(one.more) && one.more >= 0 && one.more < SEATS;
  });
};
export const nameOfChange = async (said) => (isList(said?.next) && isMade(said.made) && isPlainTold(said.told, said.next) ? printOf(said) : null);
// Whoever left, or started over, is taken out of the list by the admin's app and not by the admin: it does not say that they removed them.
function notes(ctx, { cuts, old }, { id, seq }, { made, told }) {
  const keys = (sub) => [...Object.keys(cuts), ...Object.keys(old)].filter((keyId) => ctx.whose(keyId) === sub);
  const left = (sub) => keys(sub).some((keyId) => (cuts[keyId] ?? []).some(([from, to, by]) => by && from < seq && seq <= (to ?? Infinity)));
  const anew = (sub) => keys(sub).some((keyId) => old[keyId] < seq && (cuts[keyId] ?? []).some(([from]) => from === seq));      // the key that goes now, and not one from before
  const all = told.all.flatMap((one) => {
    if (one.what !== 'removed' || one.more) return [{ ...one, by: told.by }];
    const whom = one.whom.filter((sub) => !left(sub) && !anew(sub));
    return [...one.whom.filter((sub) => !left(sub) && anew(sub)).map((sub) => ({ what: 'anew', by: sub })), ...(whom.length ? [{ ...one, whom, by: told.by }] : [])];
  });
  return all.map(({ what, by, whom, more, name }, i) => ({ id: `${id}.${i}`, seq, from: `*${i}`, at: made.at, n: made.n, k: 0, content: { type: 'note', by, what, whom, more, name } }));
}

// --- reading. `state`: { room, list, expect, cuts, old, at, seats, signs, there, joined, k, n, where, out }. All but `old` follows from what is in the box, so
// all of one's devices, and everyone's, get to the same. `at`: how far it was read. `where`: the place of the
// change that made the list, and `print` its name. `shadow` and `stale`: see readOn. `again`: the
// places where it began again from another list.
export const begin = (room, expect, at) => ({ room, list: null, print: null, expect, cuts: {}, old: {}, at, seats: [], signs: {}, there: [], joined: false, k: 0, n: 0, where: 0, shadow: null, stale: false, again: [], out: null });
// Whether someone in the list has come in. Of those who were there before oneself, there is no way to know.
export const isIn = (state, keyId) => !!state.signs[keyId] || state.there.includes(keyId);

// New rows, in order. Changes `state`, and returns the messages.
//
// An admin who gets another key may have done so because someone took the one they had. Whoever was there knows which changes came before that, and
// whoever was away does not. So a change signed with a key that was replaced only takes people out: it never brings anyone in, nor gives the
// place to someone. To be wrong that way shows nothing to anybody. They are followed apart (`shadow`), and if the place was given to someone, one cannot
// tell any more who is in the group: it is `stale`, and nothing is written there until whoever got it invites this person again. Unless it was given to
// oneself, and nobody had been brought in before that.
export async function readOn(ctx, state, rows) {
  const shown = [];
  for (const row of rows) {
    if (row.seq <= state.at) continue;
    const done = () => { state.at = row.seq; };      // at the end, together with what follows from it: someone may be writing `state` down meanwhile
    const inner = await inside(state.room, row);
    if (inner?.change !== undefined) {
      if (row.kept !== true) { done(); continue; }
      // The first one is known by its name, which came from whoever is the admin. From there on, by the signature.
      const print = await nameOfChange(inner.change);
      if (state.list && (state.shadow || ctx.replaced(state.list.admin))) { await doubt(ctx, state, row, inner.change, print); done(); continue; }
      const next = state.list ? !isCut(state, state.list.admin, row.seq) && await follow(state.list, state.print, inner.change)
        : print && print === state.expect && inner.change.next.gid === state.room.gid && inner.change.next;
      if (!next) { done(); continue; }
      const [before, after] = [state.list?.members ?? [], next.members];
      for (const [, keyId] of before) if (!after.some((m) => m[1] === keyId)) { cut(state, keyId, row.seq); delete state.signs[keyId]; }
      // What someone wrote before coming in does not count either.
      if (state.list) for (const [, keyId] of after) if (!before.some((m) => m[1] === keyId)) { if (state.cuts[keyId]) mend(state, keyId, row.seq); else state.cuts[keyId] = [[0, row.seq, null]]; }
      // Beginning again from a list, whoever is in it is in, whatever was known of them.
      if (!state.list) for (const [, keyId] of after) mend(state, keyId, row.seq);
      // Whoever gets the place has to know what each one signs with, and learns it from them: everyone says it again.
      if (state.list && next.admin !== state.list.admin) state.joined = false;
      if (!state.list) state.there = next.v === 1 ? [next.admin] : after.map((m) => m[1]).filter((keyId) => keyId !== ctx.me);
      const seat = seatOf(next, ctx.me);
      if (seat === undefined) state.out ??= { how: 'removed', seq: row.seq };
      else {
        if (!before.some((m) => m[1] === ctx.me)) Object.assign(state, { out: null, joined: false });
        if (!state.seats.includes(seat)) state.seats.push(seat);
      }
      Object.assign(state, { list: next, print, where: row.seq, n: Math.max(state.n, inner.change.made.n < ENDLESS ? inner.change.made.n : 0) });
      done();
      shown.push(...notes(ctx, state, row, inner.change));
      continue;
    }
    const message = state.list && await openRow(ctx, state, row, inner);
    if (!message) { done(); continue; }
    const { key, content, n, k } = message;
    if (n < ENDLESS) state.n = Math.max(state.n, n);
    if (key === ctx.me && k < ENDLESS) state.k = Math.max(state.k, k);
    if (content?.type === 'join') { if (isSign(content.sign)) state.signs[key] = content.sign; if (key === ctx.me) state.joined = true; }
    // Leaving cannot be taken back, so it has to be one of those nobody can erase.
    if (content?.type === 'leave') {
      if (row.kept !== true || hasLeft(state, key, row.id)) { done(); continue; }
      cut(state, key, row.seq, row.id);
      if (key === ctx.me) state.out = { how: 'left', seq: row.seq };
    }
    done();
    shown.push(message);
  }
  return shown;
}
const NAMES = 60;
async function doubt(ctx, state, row, said, print) {
  const { list, print: before, names = [], grew = false } = state.shadow ?? state;
  if (isCut({ cuts: {}, old: state.old }, list.admin, row.seq)) return;
  const next = await follow(list, before, said);
  if (!next) return;
  // `names`: those of the changes that came after, for an invitation to be good only if it is to one of them.
  state.shadow = { list: next, print, names: [...names, print].slice(-NAMES), grew: grew || next.members.some((m) => !list.members.some((o) => o[1] === m[1])) };
  for (const [, keyId] of state.list.members) if (seatOf(next, keyId) === undefined) { cut(state, keyId, row.seq); if (keyId === ctx.me) state.out ??= { how: 'removed', seq: row.seq }; }
  if (next.admin === list.admin) return;
  if (next.admin === ctx.me && !state.stale && !state.shadow.grew && !state.out && sameSign(next.sign, state.signs[ctx.me])) Object.assign(state, { list: next, print, where: row.seq, joined: false, shadow: null });
  else state.stale = true;
}
// Whether someone was brought in whom this person cannot be sure of.
export const isApart = ({ list, shadow }) => !!shadow?.list.members.some((m) => !list.members.some((o) => o[1] === m[1]));
// Rows from before, of which `state` already knows how they ended. Of the changes, those that counted lead from one to the one before.
// `expect`: the name of the list there was after these. Returns { shown, expect }.
export async function readBack(ctx, state, rows, expect) {
  const shown = [];
  for (const row of [...rows].reverse()) {
    const inner = await inside(state.room, row);
    if (inner?.change === undefined) { const message = await openRow(ctx, state, row, inner); if (message && !(message.content?.type === 'leave' && row.kept !== true)) shown.push(message); continue; }
    if (row.kept !== true || await nameOfChange(inner.change) !== expect) continue;
    expect = inner.change.next.prev;
    shown.push(...notes(ctx, state, row, inner.change));
  }
  return { shown, expect };
}
// One that took the place of another.
export async function readAgain(ctx, state, row) { return openRow(ctx, state, row, await inside(state.room, row)); }
