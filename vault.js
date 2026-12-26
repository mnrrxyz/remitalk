// The vault holds the account key, so that a person's other devices can read the same messages. The server keeps it, and
// cannot open it.
//
// It is locked with a random key. That key is kept in boxes, one for each way of opening: a passkey, a backup key. Any
// box opens the vault, and boxes come and go without touching the messages. There is no PIN and no password: whoever
// runs the server could guess those.

import { fromB64, random, toB64, toText, utf8 } from './bytes.js';

const PREFIX = 'remitalk/v1/';
const prf = { eval: { first: utf8(PREFIX + 'vault') } };

async function lockWith(secret, salt, use) {
  const base = await crypto.subtle.importKey('raw', secret, 'HKDF', false, ['deriveKey']);
  return crypto.subtle.deriveKey({ name: 'HKDF', hash: 'SHA-256', salt, info: utf8(PREFIX + use) }, base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
}
async function close(secret, use, content) {
  const [salt, iv] = [random(16), random(12)];
  const box = await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: utf8(PREFIX + use) }, await lockWith(secret, salt, use), content);
  return { salt: toB64(salt), iv: toB64(iv), box: toB64(box) };
}
async function open(secret, use, { salt, iv, box }, reason) {
  const key = await lockWith(secret, fromB64(salt), use);
  try {
    return new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: fromB64(iv), additionalData: utf8(PREFIX + use) }, key, fromB64(box)));
  } catch { throw new Error(reason); }
}

export async function makeVault(privateJwk) {
  const vaultKey = random();
  return { vaultKey, sealed: await close(vaultKey, 'vault', utf8(JSON.stringify(privateJwk))) };
}
export const openVault = async (vaultKey, sealed) => JSON.parse(toText(await open(vaultKey, 'vault', sealed, 'the vault does not open')));
export const makeBox = async (kind, secret, vaultKey, more = {}) => ({ kind, ...more, ...(await close(secret, `box|${kind}`, vaultKey)) });
export const openBox = (box, secret) => open(secret, `box|${box.kind}`, box, box.kind === 'backup' ? 'That is not the backup key of this account.' : 'That passkey does not open this account.');

// --- backup key: 160 random bits. It does not look like a wallet's seed phrase, so that nobody gets used to typing one
// into a web page.
const LETTERS = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
export function makeBackupKey() {
  const letters = [...random(32)].map((byte) => LETTERS[byte & 31]).join('');
  return 'REMITALK-' + letters.match(/.{4}/g).join('-');
}
export function backupSecret(typed) {
  const letters = typed.toUpperCase().replace(/[^0-9A-Z]/g, '').replace(/^REMITALK/, '').replace(/O/g, '0').replace(/[IL]/g, '1');
  if (letters.length !== 32 || [...letters].some((c) => !LETTERS.includes(c))) throw new Error('A backup key starts with REMITALK and has eight groups of four.');
  return utf8(letters);
}

// --- passkey: gives a secret that is always the same for the same passkey (the WebAuthn PRF extension).
const secretOf = (credential) => credential.getClientExtensionResults().prf?.results?.first;
const bytesOf = (secret) => (secret ? new Uint8Array(secret.buffer ?? secret) : null);

export async function createPasskey({ handle, userId, known = [] }) {
  const credential = await navigator.credentials.create({
    publicKey: {
      rp: { id: location.hostname, name: 'RemiTalk' },
      user: { id: fromB64(userId), name: `~${handle}`, displayName: `~${handle}` },
      challenge: random(),
      pubKeyCredParams: [{ type: 'public-key', alg: -7 }, { type: 'public-key', alg: -257 }],
      authenticatorSelection: { residentKey: 'required', userVerification: 'required' },
      // A keychain holds one passkey per account and address. Without this, a second one would replace the first.
      excludeCredentials: known.map((id) => ({ type: 'public-key', id: fromB64(id) })),
      extensions: { prf },
    },
  });
  const id = toB64(credential.rawId);
  return { id, secret: bytesOf(secretOf(credential)) ?? (await usePasskey([id])).secret };
}

export async function usePasskey(ids) {
  const credential = await navigator.credentials.get({
    publicKey: {
      rpId: location.hostname,
      challenge: random(),
      userVerification: 'required',
      allowCredentials: ids.map((id) => ({ type: 'public-key', id: fromB64(id) })),
      extensions: { prf },
    },
  });
  const secret = bytesOf(secretOf(credential));
  if (!secret) throw new Error('This device’s passkeys cannot lock things.');
  return { id: toB64(credential.rawId), secret };
}
