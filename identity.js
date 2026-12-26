// Ties a key made in this browser to a RemiliaNET account.
//
// 1. The browser makes a signing key. A hash of its public half goes into the login's `nonce`.
// 2. RemiliaNET returns a signed id_token with that nonce: this key belongs to this account.
// 3. The key signs that id_token, which proves that whoever presents it holds the private half.
// Anyone can check all three with RemiliaNET's public keys, without trusting RemiTalk. The idea is OpenPubkey's.

import { fromB64, sha256, toB64, utf8 } from './bytes.js';

const ECDSA = { name: 'ECDSA', namedCurve: 'P-256' };
const ECDSA_SIGN = { name: 'ECDSA', hash: 'SHA-256' };
const PREFIX = 'remitalk/v0/';

export async function makeKey() {
  // `false`: the private half cannot be exported, not even by this page.
  const pair = await crypto.subtle.generateKey(ECDSA, false, ['sign', 'verify']);
  const { kty, crv, x, y } = await crypto.subtle.exportKey('jwk', pair.publicKey);
  return { privateKey: pair.privateKey, publicKey: { kty, crv, x, y } };
}

export const commitment = ({ kty, crv, x, y }, salt) =>
  sha256(PREFIX + 'nonce|' + JSON.stringify([kty, crv, x, y, salt]));

const possession = (idToken) => utf8(PREFIX + 'possession|' + idToken);

export async function makeProof({ idToken, privateKey, publicKey, salt }) {
  const signature = toB64(await crypto.subtle.sign(ECDSA_SIGN, privateKey, possession(idToken)));
  return { idToken, publicKey, salt, signature };
}

const must = (ok, reason) => { if (!ok) throw new Error(reason); };

async function signedByRemilia(header, data, signature, jwks) {
  const jwk = jwks.keys.find((k) => k.kid === header.kid && (k.use ?? 'sig') === 'sig');
  must(jwk, 'the signing key is not one of RemiliaNET’s');
  // The algorithm comes from a closed list, never from what the token asks for.
  const algorithms = {
    RS256: ['RSA', { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }],
    EdDSA: ['OKP', { name: 'Ed25519' }],
  };
  const [type, alg] = Object.hasOwn(algorithms, header.alg) ? algorithms[header.alg] : [];
  must(type && type === jwk.kty, `algorithm not accepted: ${header.alg}`);
  const pub = type === 'RSA' ? { kty: jwk.kty, n: jwk.n, e: jwk.e } : { kty: jwk.kty, crv: jwk.crv, x: jwk.x };
  const key = await crypto.subtle.importKey('jwk', pub, alg, false, ['verify']);
  return crypto.subtle.verify(alg.name, key, signature, data);
}

// Returns the account's claims, or throws with the reason. `now` is in seconds.
export async function checkProof(proof, { jwks, issuer, clientId, now = Date.now() / 1000 }) {
  const { idToken, publicKey, salt, signature } = proof;
  const parts = idToken.split('.');
  must(parts.length === 3, 'malformed id_token');
  const [header, claims] = parts.slice(0, 2).map((p) => JSON.parse(new TextDecoder().decode(fromB64(p))));

  must(await signedByRemilia(header, utf8(parts[0] + '.' + parts[1]), fromB64(parts[2]), jwks), 'RemiliaNET’s signature is not valid');
  must(claims.iss === issuer, 'issued by another server');
  const audiences = [].concat(claims.aud);
  must(audiences.includes(clientId), 'made for another app');
  must(audiences.length === 1 || claims.azp === clientId, 'made for another app');
  must(typeof claims.sub === 'string' && claims.sub, 'does not say which account');
  must(claims.exp > now - 60, 'expired');
  must(claims.iat < now + 60, 'dated in the future');
  must(claims.nonce === (await commitment(publicKey, salt)), 'RemiliaNET signed another key');

  const key = await crypto.subtle.importKey('jwk', publicKey, ECDSA, false, ['verify']);
  must(await crypto.subtle.verify(ECDSA_SIGN, key, fromB64(signature), possession(idToken)), 'the presenter does not hold the private key');
  return claims;
}

// The handle is inside `rich_data`, a JSON string. Never use displayName: anyone can set it to someone else's handle.
export function handleOf(claims) {
  try {
    const { userHandle } = JSON.parse(claims.rich_data);
    return typeof userHandle === 'string' && userHandle ? userHandle : null;
  } catch { return null; }
}
