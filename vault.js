// A vault is something locked with a passkey. The passkey never leaves the phone's keychain; what it gives this page is
// a secret value (the WebAuthn PRF extension) that is always the same for the same passkey and the same input.
// Here the vault only holds a random test value. In RemiTalk it would hold the key to your messages.

import { fromB64, random, sha256, toB64, utf8 } from './bytes.js';

const LABEL = 'remitalk/v0/vault';
const prf = { eval: { first: utf8(LABEL) } };

async function lockKey(passkeySecret, salt) {
  const base = await crypto.subtle.importKey('raw', passkeySecret, 'HKDF', false, ['deriveKey']);
  return crypto.subtle.deriveKey({ name: 'HKDF', hash: 'SHA-256', salt, info: utf8(LABEL) }, base,
    { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
}

export async function lock(passkeySecret, content) {
  const salt = random(16);
  const iv = random(12);
  const box = await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: utf8(LABEL) }, await lockKey(passkeySecret, salt), content);
  return { v: 0, salt: toB64(salt), iv: toB64(iv), box: toB64(box) };
}

export async function unlock(passkeySecret, vault) {
  if (vault?.v !== 0) throw new Error('unknown vault version');
  const key = await lockKey(passkeySecret, fromB64(vault.salt));
  try {
    return new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: fromB64(vault.iv), additionalData: utf8(LABEL) }, key, fromB64(vault.box)));
  } catch { throw new Error('this passkey does not open this vault'); }
}

// Short code to compare by eye: the same on every device that opened the same vault.
export const fingerprint = async (content) => (await sha256(content)).replace(/[-_]/g, '').slice(0, 8).toUpperCase().replace(/(.{4})/, '$1 ');

const secretOf = (credential) => credential.getClientExtensionResults().prf?.results?.first;

// Asks for a passkey tied to this exact address. Returns its secret and how many times the person had to confirm.
export async function createPasskey({ handle, userId }) {
  const credential = await navigator.credentials.create({
    publicKey: {
      rp: { id: location.hostname, name: 'RemiTalk' },
      user: { id: userId, name: `~${handle}`, displayName: `~${handle}` },
      challenge: random(),
      pubKeyCredParams: [{ type: 'public-key', alg: -7 }, { type: 'public-key', alg: -257 }],
      authenticatorSelection: { residentKey: 'required', userVerification: 'required' },
      extensions: { prf },
    },
  });
  const id = toB64(credential.rawId);
  const secret = secretOf(credential);
  if (secret) return { id, secret, confirmations: 1 };
  // Some devices only give the secret when the passkey is used, not when it is made.
  return { id, secret: await usePasskey(id), confirmations: 2 };
}

export async function usePasskey(id) {
  const credential = await navigator.credentials.get({
    publicKey: {
      rpId: location.hostname,
      challenge: random(),
      userVerification: 'required',
      allowCredentials: [{ type: 'public-key', id: fromB64(id) }],
      extensions: { prf },
    },
  });
  const secret = secretOf(credential);
  if (!secret) throw new Error('this device’s passkeys cannot lock things');
  return secret;
}
