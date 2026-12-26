// Permits: how the server lets someone in to talk without knowing who it is.
//
// A person's browser makes a number at random, covers it, and sends it on the line where the server knows who they are. The
// server signs it covered. The browser takes the cover off, and shows number and signature on another line, that says no name.
// The server sees that the signature is its own, and cannot tell which of the numbers it signed this is: not now, and not
// later, whatever it wrote down. These are RSA blind signatures, RFC 9474 (RSABSSA-SHA384-PSS-Deterministic, 2048 bits).
//
// If the server signed with a different key for each person, the key would give them away. So it has to say on the line without
// a name which key it is using, before it is shown anything (client.js).

import { fromB64, must, random, sha256, toB64 } from './bytes.js';

const PSS = { name: 'RSA-PSS', hash: 'SHA-384' };
const [BITS, HASH] = [2048, 48];
const E = 65537n;

const toInt = (bytes) => bytes.reduce((sum, byte) => (sum << 8n) | BigInt(byte), 0n);
// As long as the key, even if it starts with zeros.
const toBytes = (x, N) => Uint8Array.from(x.toString(16).padStart(size(N) * 2, '0').match(/../g), (pair) => parseInt(pair, 16));
const size = (N) => Math.ceil(N.toString(16).length / 2);
const number = (b64) => toInt(fromB64(b64));
const mod = (a, n) => ((a % n) + n) % n;
function power(base, exponent, n) {
  const table = [1n];
  for (let i = 1; i < 16; i++) table[i] = (table[i - 1] * base) % n;
  let result = 1n;
  for (const digit of exponent.toString(16)) {
    for (let i = 0; i < 4; i++) result = (result * result) % n;
    result = (result * table[parseInt(digit, 16)]) % n;
  }
  return result;
}
function inverse(a, n) {
  let [r, next, t, after] = [n, mod(a, n), 0n, 1n];
  while (next) { const q = r / next; [r, next, t, after] = [next, r - q * next, after, t - q * after]; }
  must(r === 1n, 'no inverse');
  return mod(t, n);
}
function below(n) { for (;;) { const r = toInt(random(size(n))); if (r > 1n && r < n) return r; } }
const sha384 = async (...parts) => new Uint8Array(await crypto.subtle.digest('SHA-384', join(...parts)));
const join = (...parts) => { const all = new Uint8Array(parts.reduce((sum, p) => sum + p.length, 0)); let at = 0; for (const p of parts) { all.set(p, at); at += p.length; } return all; };

// EMSA-PSS (RFC 8017, 9.1.1): what an RSA signature really signs.
async function encode(message, length, salt = random(HASH)) {
  const hash = await sha384(new Uint8Array(8), await sha384(message), salt);
  const block = join(new Uint8Array(length - 2 * HASH - 2), new Uint8Array([1]), salt);
  const mask = join(...await Promise.all(Array.from({ length: Math.ceil(block.length / HASH) }, (_, i) => sha384(hash, new Uint8Array([0, 0, 0, i])))));
  const masked = block.map((byte, i) => byte ^ mask[i]);
  masked[0] &= 0x7f;
  return join(masked, hash, new Uint8Array([0xbc]));
}

// --- the server's side. `n` is the public half, and its name is a hash of it.
export const sealId = async (n) => (await sha256(`remitalk/v2/seal|${n}`)).slice(0, 22);
export async function makeSeal() {
  const pair = await crypto.subtle.generateKey({ ...PSS, modulusLength: BITS, publicExponent: new Uint8Array([1, 0, 1]) }, true, ['sign', 'verify']);
  const jwk = await crypto.subtle.exportKey('jwk', pair.privateKey);
  return { id: await sealId(jwk.n), n: jwk.n, jwk };
}
export function signCovered({ n, d, p, q, dp, dq, qi }, covered) {
  const [N, P, Q, message] = [number(n), number(p), number(q), number(covered)];
  must(message > 1n && message < N, 'not a covered number');
  const r = below(N);      // covered once more, so that how long this takes says nothing about the key
  const work = (message * power(r, E, N)) % N;
  const [a, b] = [power(work % P, number(dp), P), power(work % Q, number(dq), Q)];
  const signed = (b + Q * mod((a - b) * number(qi), P)) % N;
  must(power(signed, E, N) === work, 'signed wrong');
  return toB64(toBytes((signed * inverse(r, N)) % N, N));
}
export async function checkPermit(n, { token, signature }) {
  const key = await crypto.subtle.importKey('jwk', { kty: 'RSA', n, e: 'AQAB' }, PSS, false, ['verify']);
  return crypto.subtle.verify({ name: 'RSA-PSS', saltLength: HASH }, key, fromB64(signature), fromB64(token));
}

// --- the browser's side
export async function cover(n, token = random(), { salt, r } = {}) {
  const N = number(n);
  must(size(N) * 8 >= BITS && size(N) <= 512 && N & 1n, 'not a key to sign with');      // before anything else: with some numbers this would never end
  r ??= below(N);
  const message = toInt(await encode(token, size(N), salt));
  return { token: toB64(token), covered: toB64(toBytes((message * power(r, E, N)) % N, N)), under: toB64(toBytes(inverse(r, N), N)) };
}
export async function uncover(n, { token, under }, signed) {
  const N = number(n);
  const permit = { token, signature: toB64(toBytes((number(signed) * number(under)) % N, N)) };
  must(await checkPermit(n, permit), 'The server did not sign what it was given.');
  return permit;
}
