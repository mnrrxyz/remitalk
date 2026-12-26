// Sends an empty push to an address copied from the page. Usage: node tools/send-notice.mjs address.json
// The signing key stays outside the repository, in ~/.remitalk-push-key.json. `--key` makes it if missing and prints
// its public half, which goes in config.js.
import { readFile, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { publicHalf, push } from '../server/push.js';

const FILE = `${homedir()}/.remitalk-push-key.json`;
const EC = { name: 'ECDSA', namedCurve: 'P-256' };
let jwk = await readFile(FILE, 'utf8').then(JSON.parse, () => null);
if (!jwk) {
  if (process.argv[2] !== '--key') throw new Error('No key yet. Run with --key first.');
  jwk = await crypto.subtle.exportKey('jwk', (await crypto.subtle.generateKey(EC, true, ['sign'])).privateKey);
  await writeFile(FILE, JSON.stringify(jwk), { mode: 0o600, flag: 'wx' });
}
if (process.argv[2] === '--key') console.log(publicHalf(jwk));
else if (process.argv[2] === '--private') process.stdout.write(JSON.stringify(jwk));      // to hand it to Cloudflare
else {
  const { endpoint } = JSON.parse(await readFile(process.argv[2], 'utf8'));
  console.log(`${new URL(endpoint).hostname}: ${await push(endpoint, { key: jwk, contact: 'https://remitalk.mnrr.xyz' })}`);
}
