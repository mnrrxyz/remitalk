// Sends an empty push to an address copied from the page. Usage: node tools/send-notice.mjs address.json
// The signing key stays outside the repository, in ~/.remitalk-push-key.json. `--key` makes it if missing and prints
// its public half, which goes in config.js.
import { readFile, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { fromB64, toB64, utf8 } from '../bytes.js';

const FILE = `${homedir()}/.remitalk-push-key.json`;
const EC = { name: 'ECDSA', namedCurve: 'P-256' };
let jwk = await readFile(FILE, 'utf8').then(JSON.parse, () => null);
if (!jwk) {
  if (process.argv[2] !== '--key') throw new Error('No key yet. Run with --key first.');
  jwk = await crypto.subtle.exportKey('jwk', (await crypto.subtle.generateKey(EC, true, ['sign'])).privateKey);
  await writeFile(FILE, JSON.stringify(jwk), { mode: 0o600, flag: 'wx' });
}
const publicKey = toB64(new Uint8Array([4, ...fromB64(jwk.x), ...fromB64(jwk.y)]));

if (process.argv[2] === '--key') console.log(publicKey);
else {
  const { endpoint } = JSON.parse(await readFile(process.argv[2], 'utf8'));
  const { origin, protocol, hostname } = new URL(endpoint);
  if (protocol !== 'https:') throw new Error('Not a push address.');
  const part = (o) => toB64(utf8(JSON.stringify(o)));
  const claims = `${part({ typ: 'JWT', alg: 'ES256' })}.${part({ aud: origin, exp: Math.floor(Date.now() / 1000) + 3600, sub: 'https://remitalk.mnrr.xyz' })}`;
  const key = await crypto.subtle.importKey('jwk', jwk, EC, false, ['sign']);
  const signature = toB64(await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, key, utf8(claims)));
  const response = await fetch(endpoint, { method: 'POST', headers: { TTL: '300', Urgency: 'high', Authorization: `vapid t=${claims}.${signature}, k=${publicKey}` } });
  console.log(`${hostname}: ${response.status} ${response.ok ? 'accepted' : await response.text()}`);
}
