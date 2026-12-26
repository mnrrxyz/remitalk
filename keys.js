// The keys, and what locks a message.
//
// Two people's account keys give both of them the same secret, and nobody else. Every message is locked with it. The
// reader knows it came from the other person, since only the two of them can lock like that and it was not the reader.
// The reader cannot prove it to anyone else, since the reader could have locked it too. That is on purpose.

import { fromB64, must, random, toB64, toText, utf8 } from './bytes.js';

const ECDH = { name: 'ECDH', namedCurve: 'P-256' };
const ECDSA = { name: 'ECDSA', namedCurve: 'P-256' };
const SIGN = { name: 'ECDSA', hash: 'SHA-256' };
const PREFIX = 'remitalk/v1/';
const publicPart = async (key) => {
  const { kty, crv, x, y } = await crypto.subtle.exportKey('jwk', key);
  return { kty, crv, x, y };
};

// --- device: enters the server. Never leaves this browser.
export async function makeDeviceKey() {
  const pair = await crypto.subtle.generateKey(ECDSA, false, ['sign', 'verify']);
  return { privateKey: pair.privateKey, publicKey: await publicPart(pair.publicKey) };
}
export const signEntry = async (privateKey, challenge) => toB64(await crypto.subtle.sign(SIGN, privateKey, utf8(PREFIX + 'enter|' + challenge)));
export async function checkEntry(publicKey, challenge, signature) {
  const key = await crypto.subtle.importKey('jwk', publicKey, ECDSA, false, ['verify']);
  return crypto.subtle.verify(SIGN, key, fromB64(signature), utf8(PREFIX + 'enter|' + challenge));
}

// --- account: locks messages. Leaves this browser only inside the vault.
export async function makeAccountKey() {
  const pair = await crypto.subtle.generateKey(ECDH, true, ['deriveBits']);
  return { privateJwk: await crypto.subtle.exportKey('jwk', pair.privateKey), publicKey: await publicPart(pair.publicKey) };
}
// After this, not even this page can read the key: only use it.
export const holdAccountKey = (privateJwk) => crypto.subtle.importKey('jwk', { ...privateJwk, key_ops: ['deriveBits'], ext: true }, ECDH, false, ['deriveBits']);

export async function sharedKey(myPrivateKey, theirPublicKey, keyIds) {
  const theirs = await crypto.subtle.importKey('jwk', theirPublicKey, ECDH, false, []);
  const secret = await crypto.subtle.deriveBits({ name: 'ECDH', public: theirs }, myPrivateKey, 256);
  const base = await crypto.subtle.importKey('raw', secret, 'HKDF', false, ['deriveKey']);
  const info = utf8(PREFIX + 'conversation|' + [...keyIds].sort().join('|'));
  return crypto.subtle.deriveKey({ name: 'HKDF', hash: 'SHA-256', salt: new Uint8Array(32), info }, base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
}

// Everything outside the lock is still sealed by it: the server cannot change who wrote, to whom, or which message it is.
const outside = ({ id, from, to, fromKey, toKey }) => utf8(PREFIX + 'message|' + JSON.stringify([id, from, to, fromKey, toKey]));

// Lengths are rounded up, so the size of the box says little about the text.
const BLOCK = 256;
export async function lockMessage(key, envelope, content) {
  const body = utf8(JSON.stringify(content));
  const padded = new Uint8Array(Math.ceil((body.length + 1) / BLOCK) * BLOCK).fill(32);
  padded.set(body);
  const iv = random(12);
  const box = await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: outside(envelope) }, key, padded);
  return { ...envelope, iv: toB64(iv), box: toB64(box) };
}
export async function openMessage(key, message) {
  let body;
  try {
    body = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: fromB64(message.iv), additionalData: outside(message) }, key, fromB64(message.box));
  } catch { throw new Error('this message does not open'); }
  const content = JSON.parse(toText(body));
  must(typeof content?.type === 'string', 'unknown message');
  return content;
}
