// Bells: how a message reaches a phone that is not looking, without the server keeping whose phone it is.
//
// Each person's device leaves the server a bell for everyone else here. A bell holds the address for pushes, locked with a code
// that only comes out of the secret two people share. Whoever writes sends the code along with the message; the server opens
// that bell, rings, and forgets. What is kept says neither whose the bell is nor where it rings.

import { fromB64, random, sha256, toB64, toText, utf8 } from './bytes.js';

const PREFIX = 'remitalk/v2/';
const SIZE = 1024;
const short = async (text) => (await sha256(PREFIX + text)).slice(0, 22);
export const bellOf = (code) => short(`bell|${code}`);
// Tells apart a person's devices on the same bell. `ear` is a number at random that each device has.
export const slotOf = (ear, bell) => short(`slot|${ear}|${bell}`);

async function keyFrom(code, use) {
  const base = await crypto.subtle.importKey('raw', fromB64(code), 'HKDF', false, ['deriveKey']);
  return crypto.subtle.deriveKey({ name: 'HKDF', hash: 'SHA-256', salt: new Uint8Array(32), info: utf8(PREFIX + 'address') }, base, { name: 'AES-GCM', length: 256 }, false, [use]);
}
export async function lockAddress(code, address) {
  const [iv, padded] = [random(12), new Uint8Array(SIZE).fill(32)];
  padded.set(utf8(address));
  return toB64(new Uint8Array([...iv, ...new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, await keyFrom(code, 'encrypt'), padded))]));
}
export async function openAddress(code, data) {
  const bytes = fromB64(data);
  return toText(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: bytes.slice(0, 12) }, await keyFrom(code, 'decrypt'), bytes.slice(12))).trimEnd();
}
