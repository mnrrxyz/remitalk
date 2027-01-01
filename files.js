// What does not fit in a message: photos, videos, voices and files. Each one is locked with a key of its own, in parts of one size. The key goes
// inside the message; the server keeps the parts and has no way to open them.

import { fromB64, must, random, sha256, toB64, utf8 } from './bytes.js';

const [PART, MOST] = [98_304, 107];      // bytes of a part, and parts
export const LARGEST = 10 * 2 ** 20;
export const ONE = PART - 4;      // the most that fits in one part, with its length

// The first four bytes say how long it is, and the rest is filled up: the server sees how many parts there are and nothing else.
const about = (file, part, parts) => utf8(`remitalk/v1/file|${file}|${part}|${parts}`);
export async function pack(bytes, more) {
  must(bytes.length <= LARGEST, 'This file is too large.');
  const [file, key] = [toB64(random(16)), random()];
  const parts = Math.ceil((bytes.length + 4) / PART);
  const all = new Uint8Array(parts * PART);
  new DataView(all.buffer).setUint32(0, bytes.length);
  all.set(bytes, 4);
  const lock = await crypto.subtle.importKey('raw', key, 'AES-GCM', false, ['encrypt']);
  const locked = await Promise.all(Array.from({ length: parts }, async (_, i) => {
    const iv = random(12);
    return toB64(new Uint8Array([...iv, ...new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: about(file, i, parts) }, lock, all.subarray(i * PART, (i + 1) * PART)))]));
  }));
  return { said: { ...more, file, key: toB64(key), parts, sum: await sha256(bytes) }, locked };
}
// The same, with a small photo of it, which goes on its own: `poster` is another one like this.
export async function packWith(bytes, more, little) {
  const poster = await pack(little);
  return { ...await pack(bytes, { ...more, poster: poster.said }), poster };
}
// `take(part)` brings one. `sum`: nobody can put something else in the place of what was sent, not even whoever sent it.
const no = () => { throw new Error('This can’t be opened.'); };
export async function unpack({ file, key, parts, sum }, take) {
  const lock = await crypto.subtle.importKey('raw', fromB64(key), 'AES-GCM', false, ['decrypt']);
  const all = new Uint8Array(parts * PART);
  for (let i = 0; i < parts; i++) {
    const bytes = fromB64(await take(i));
    const part = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: bytes.slice(0, 12), additionalData: about(file, i, parts) }, lock, bytes.slice(12)).catch(no);
    if (part.byteLength !== PART) no();
    all.set(new Uint8Array(part), i * PART);
  }
  const bytes = all.slice(4, 4 + new DataView(all.buffer).getUint32(0));
  if (await sha256(bytes) !== sum) no();
  return bytes;
}

// What a message says about what it brings, if it makes sense.
const count = (n, most) => Number.isSafeInteger(n) && n > 0 && n <= most;
// Where something is and how it opens.
const isPlace = (c) => /^[\w-]{22}$/.test(c?.file) && [c.key, c.sum].every((s) => /^[\w-]{43}$/.test(s)) && count(c.parts, MOST);
const isLittle = (c) => isPlace(c) && c.parts <= 2;
const KINDS = {
  // `poster`: a small photo of what is brought, for where there are many. Photos did not always come with one.
  photo: (c) => count(c.w, 3200) && count(c.h, 3200) && c.parts <= 16 && (c.poster === undefined || isLittle(c.poster)),
  voice: (c) => Number.isFinite(c.seconds) && c.seconds > 0 && c.seconds <= 3600 && Array.isArray(c.wave) && c.wave.length > 0 && c.wave.length <= 64 && c.wave.every((n) => Number.isSafeInteger(n) && n >= 0 && n < 32),
  // Of a video, it is of its beginning. It is kept apart: the message stays as small as the others.
  video: (c) => count(c.w, 1280) && count(c.h, 1280) && Number.isFinite(c.seconds) && c.seconds > 0 && c.seconds <= 181 && isLittle(c.poster),
  file: (c) => typeof c.name === 'string' && c.name === nameOf(c.name) && count(c.size, LARGEST),
};
export const brings = (c) => Object.hasOwn(KINDS, c?.type);
export const isWhole = (c) => isPlace(c) && ['string', 'undefined'].includes(typeof c.text) && KINDS[c.type](c);
// What someone may say in a message, in a chat or in a group. What the app says by itself (`note`, `quiet`) is not among them: otherwise anyone could
// make it say that something happened. What makes no sense is shown like what a newer app would send. A reaction that makes none is not seen: see
// gather in order.js.
const isId = (s) => typeof s === 'string' && /^[\w-]{43}$/.test(s);
// How many people one message can name: [handle, sub] of each one.
export const CALLS = 20;
export function sane(content, more = []) {
  const { type } = content;
  const good = type === 'text' ? typeof content.text === 'string' : type === 'react' ? true : brings(content) ? isWhole(content) : more.includes(type);
  if (!good) return { type: 'nothing' };
  if (content.to !== undefined && !isId(content.to)) delete content.to;      // it does not name a message
  const { calls } = content;
  if (calls !== undefined && !(Array.isArray(calls) && calls.length <= CALLS && calls.every((c) => Array.isArray(c) && c.length === 2 && c.every((s) => typeof s === 'string' && s.length <= 100)))) delete content.calls;
  return content;
}
// Everything a message has at the server.
export const filesOf = (c) => [c.file, ...(c.poster ? [c.poster.file] : [])];
// A name that is what it looks like: no folders, and nothing that cannot be seen or that turns the letters around, as in "cod.exe" passing
// for "exe.doc". If it is long, how it ends stays.
export function nameOf(name) {
  const clean = String(name).split(/[\\/]/).pop().replace(/[\p{C}\p{Zl}\p{Zp}]/gu, '').replace(/\s+/g, ' ').trim().replace(/^\.+/, '');
  const [end] = clean.match(/\.[\p{L}\p{N}]{1,8}$/u) ?? [''];
  const letters = [...clean];
  return (letters.length > 100 ? `${letters.slice(0, Math.min(90, letters.length - [...end].length)).join('').trimEnd()}…${end}` : clean) || 'file';
}
