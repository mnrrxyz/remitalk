// Sends an empty push. The signature tells the push service who is asking (VAPID); there is no content to encrypt.
import { fromB64, toB64, utf8 } from '../bytes.js';

const EC = { name: 'ECDSA', namedCurve: 'P-256' };
export const publicHalf = ({ x, y }) => toB64(new Uint8Array([4, ...fromB64(x), ...fromB64(y)]));

// key: a P-256 private key as a JWK. contact: a web address for the push service, in case something goes wrong.
export async function push(address, { key, contact, fetch = globalThis.fetch, now = Date.now() }) {
  const part = (o) => toB64(utf8(JSON.stringify(o)));
  const claims = `${part({ typ: 'JWT', alg: 'ES256' })}.${part({ aud: new URL(address).origin, exp: Math.floor(now / 1000) + 3600, sub: contact })}`;
  const signing = await crypto.subtle.importKey('jwk', key, EC, false, ['sign']);
  const signature = toB64(await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, signing, utf8(claims)));
  const response = await fetch(address, { method: 'POST', redirect: 'manual', headers: { TTL: '86400', Urgency: 'high', Authorization: `vapid t=${claims}.${signature}, k=${publicHalf(key)}` } });
  return response.status;
}
