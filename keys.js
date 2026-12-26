// The keys, and what locks a message.
//
// Two people's account keys give both of them the same secret, and nobody else. Everything they share comes out of it: the
// key that locks their messages, and the address of the box where the server keeps them. The reader knows a message came
// from the other person, since only the two of them can lock like that and it was not the reader. The reader cannot prove
// it to anyone else, since the reader could have locked it too. That is on purpose.

import { fromB64, must, random, toB64, toText, utf8 } from './bytes.js';

const ECDH = { name: 'ECDH', namedCurve: 'P-256' };
const ECDSA = { name: 'ECDSA', namedCurve: 'P-256' };
const SIGN = { name: 'ECDSA', hash: 'SHA-256' };
const PREFIX = 'remitalk/v1/';
const TALK = 'remitalk/v2/';      // messages, since the server stopped knowing whose they are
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

// --- what comes out of a secret. Each use has a name of its own, and knowing one says nothing about another.
async function secretWith(myPrivateKey, publicKey) {
  const theirs = await crypto.subtle.importKey('jwk', publicKey, ECDH, false, []);
  const secret = await crypto.subtle.deriveBits({ name: 'ECDH', public: theirs }, myPrivateKey, 256);
  return crypto.subtle.importKey('raw', secret, 'HKDF', false, ['deriveKey', 'deriveBits']);
}
const use = (name) => ({ name: 'HKDF', hash: 'SHA-256', salt: new Uint8Array(32), info: utf8(TALK + name) });
const lockFor = (secret, name) => crypto.subtle.deriveKey(use(name), secret, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
const codeFor = async (secret, name) => toB64(await crypto.subtle.deriveBits(use(name), secret, 128));

// What two people share. `box` is where the server keeps their messages: it looks like chance, and nobody else can work it
// out, not even knowing who the two are. `bell(keyId)` calls the devices of one of them: see bells.js.
export async function pairOf(myPrivateKey, theirPublicKey, keyIds) {
  const [secret, both] = [await secretWith(myPrivateKey, theirPublicKey), [...keyIds].sort().join('|')];
  const [key, box] = await Promise.all([lockFor(secret, `message|${both}`), codeFor(secret, `box|${both}`)]);
  return { key, box, bell: (keyId) => codeFor(secret, `bell|${both}|${keyId}`) };
}
// To show that one has the private half of an account key, which is not for signing. For each login the server makes a key that
// is used once: only the two private halves arrive at the same code, and the account's does not travel.
export const makeLoginKey = makeAccountKey;
export const loginCode = async (privateJwk, publicKey, ticket, keyId) => codeFor(await secretWith(await holdAccountKey(privateJwk), publicKey), `login|${ticket}|${keyId}`);
// What a person shares only with their own devices: the account key with itself.
export async function ownOf(myPrivateKey, myPublicKey) {
  const secret = await secretWith(myPrivateKey, myPublicKey);
  return { key: await lockFor(secret, 'slip'), address: (what) => codeFor(secret, `slip|${what}`), eraser: (id) => codeFor(secret, `erase|${id}`) };
}

// --- locking. `outside` is not locked, but it is sealed: with any of it changed, the box does not open. Lengths are rounded
// up to `block`, so the size of the box says little about what is inside.
async function lock(key, outside, content, block) {
  const body = utf8(JSON.stringify(content));
  const padded = new Uint8Array(Math.ceil((body.length + 1) / block) * block).fill(32);
  padded.set(body);
  const iv = random(12);
  const locked = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: utf8(TALK + JSON.stringify(outside)) }, key, padded));
  return toB64(new Uint8Array([...iv, ...locked]));
}
async function open(key, outside, data) {
  try {
    const bytes = fromB64(data);
    return JSON.parse(toText(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: bytes.slice(0, 12), additionalData: utf8(TALK + JSON.stringify(outside)) }, key, bytes.slice(12))));
  } catch { throw new Error('this does not open'); }
}

// A message says inside who wrote it (`from`, a keyId), when (`at`), and its place (`n` and `k`: see order.js).
const whole = (x) => Number.isSafeInteger(x) && x > 0;
export const lockMessage = (key, { box, id }, content) => lock(key, ['message', box, id], content, 256);
export async function openMessage(key, { box, id, data }) {
  const content = await open(key, ['message', box, id], data);
  must(typeof content?.type === 'string' && typeof content.from === 'string' && [content.at, content.n, content.k].every(whole), 'unknown message');
  return content;
}
// A slip is a note to one's own devices. The version is sealed, so an old one cannot pass for a new one.
export const lockSlip = (key, { address, version }, content, block) => lock(key, ['slip', address, version], content, block);
export const openSlip = (key, { address, version, data }) => open(key, ['slip', address, version], data);
