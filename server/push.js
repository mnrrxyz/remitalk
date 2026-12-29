// Sends a push. The signature tells the push service who is asking (VAPID). What it carries is locked for the phone that gets it
// (RFC 8291): the service, Apple's or Google's, sees that something arrived, and always of the same size.
import { fromB64, random, toB64, utf8 } from '../bytes.js';

const EC = { name: 'ECDSA', namedCurve: 'P-256' };
const ECDH = { name: 'ECDH', namedCurve: 'P-256' };
const SIZE = 128;
export const publicHalf = ({ x, y }) => toB64(new Uint8Array([4, ...fromB64(x), ...fromB64(y)]));

async function draw(from, salt, info, bytes) {
  const base = await crypto.subtle.importKey('raw', from, 'HKDF', false, ['deriveBits']);
  return new Uint8Array(await crypto.subtle.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt, info }, base, bytes * 8));
}
// keys: { p256dh, auth }, which the browser gave with the address. salt, pair and size: only to compare with the example of the RFC.
export async function lockPush({ p256dh, auth }, text, { salt = random(16), pair, size = SIZE } = {}) {
  pair ??= await crypto.subtle.generateKey(ECDH, true, ['deriveBits']);
  const [theirs, ours] = [fromB64(p256dh), new Uint8Array(await crypto.subtle.exportKey('raw', pair.publicKey))];
  const shared = await crypto.subtle.deriveBits({ name: 'ECDH', public: await crypto.subtle.importKey('raw', theirs, ECDH, false, []) }, pair.privateKey, 256);
  const secret = await draw(shared, fromB64(auth), new Uint8Array([...utf8('WebPush: info\0'), ...theirs, ...ours]), 32);
  const key = await crypto.subtle.importKey('raw', await draw(secret, salt, utf8('Content-Encoding: aes128gcm\0'), 16), 'AES-GCM', false, ['encrypt']);
  const padded = new Uint8Array(size);
  padded.set([...utf8(text), 2]);      // the 2 says where it ends. What follows is empty
  const locked = await crypto.subtle.encrypt({ name: 'AES-GCM', iv: await draw(secret, salt, utf8('Content-Encoding: nonce\0'), 12) }, key, padded);
  return new Uint8Array([...salt, 0, 0, 16, 0, ours.length, ...ours, ...new Uint8Array(locked)]);
}

// key: a P-256 private key as a JWK. contact: a web address for the push service, in case something goes wrong. more: { keys, said },
// to say something. Without it, the push goes empty. patience: how long a push service may take, because the others wait for it.
export async function push(address, { key, contact, more, fetch = globalThis.fetch, now = Date.now(), patience = 10_000 }) {
  const part = (o) => toB64(utf8(JSON.stringify(o)));
  const claims = `${part({ typ: 'JWT', alg: 'ES256' })}.${part({ aud: new URL(address).origin, exp: Math.floor(now / 1000) + 3600, sub: contact })}`;
  const signing = await crypto.subtle.importKey('jwk', key, EC, false, ['sign']);
  const signature = toB64(await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, signing, utf8(claims)));
  const body = more && await lockPush(more.keys, JSON.stringify(more.said));
  const headers = { TTL: '86400', Urgency: 'high', Authorization: `vapid t=${claims}.${signature}, k=${publicHalf(key)}`, ...(body && { 'Content-Encoding': 'aes128gcm', 'Content-Type': 'application/octet-stream' }) };
  const response = await fetch(address, { method: 'POST', redirect: 'manual', signal: AbortSignal.timeout(patience), headers, ...(body && { body }) });
  return response.status;
}
