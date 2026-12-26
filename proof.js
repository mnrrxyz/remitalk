// Ties two keys made in a browser to a RemiliaNET account: the device's, to enter the server, and the account's, to
// lock messages. A hash of both goes into the login's `nonce`; RemiliaNET returns it signed. Anyone can check the
// result with RemiliaNET's public keys, without trusting RemiTalk's server. The idea is OpenPubkey's.
//
// The nonce also carries a ticket the server gave out for this login only. People you write to hold your proof, and
// without the ticket they could use it to enter as you.

import { fromB64, must, sha256, toB64, toText, utf8 } from './bytes.js';

const PREFIX = 'remitalk/v1/';
// A key can be written in one way only. Otherwise the same key could pass for another.
const isNumber = (s) => typeof s === 'string' && s.length === 43 && toB64(fromB64(s)) === s;
function plain({ kty, crv, x, y }) {
  must(kty === 'EC' && crv === 'P-256' && isNumber(x) && isNumber(y), 'not a key');
  return [kty, crv, x, y];
}

export const keyId = async (publicKey) => (await sha256(PREFIX + 'key|' + JSON.stringify(plain(publicKey)))).slice(0, 22);

export const commitment = ({ ticket, salt, deviceKey, accountKey }) =>
  sha256(PREFIX + 'nonce|' + JSON.stringify([ticket, salt, plain(deviceKey), plain(accountKey)]));

// One number for a whole list of people, so that two can tell whether they have the same.
export const hashOfList = (turn, people) => sha256(PREFIX + 'list|' + JSON.stringify([turn, ...people.sort((a, b) => (a.sub < b.sub ? -1 : 1))]));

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

// Returns { claims, alg }, or throws with the reason. The server checks a login as it happens (`now`, in seconds); a
// contact checks it later, as of the moment RemiliaNET signed it.
export async function checkProof(proof, { jwks, issuer, clientId, now }) {
  const parts = proof.idToken.split('.');
  must(parts.length === 3, 'malformed id_token');
  const [header, claims] = parts.slice(0, 2).map((p) => JSON.parse(toText(fromB64(p))));
  must(await signedByRemilia(header, utf8(parts[0] + '.' + parts[1]), fromB64(parts[2]), jwks), 'RemiliaNET’s signature is not valid');
  must(claims.iss === issuer, 'issued by another server');
  const audiences = [].concat(claims.aud);
  must(audiences.includes(clientId), 'made for another app');
  must(audiences.length === 1 || claims.azp === clientId, 'made for another app');
  must(typeof claims.sub === 'string' && claims.sub, 'does not say which account');
  must(claims.iat < Date.now() / 1000 + 60, 'dated in the future');
  if (now !== undefined) must(claims.exp > now - 60, 'expired');
  must(claims.nonce === (await commitment(proof)), 'RemiliaNET signed other keys');
  return { claims, alg: header.alg };
}

// The handle is inside `rich_data`, a JSON string. Never use displayName: anyone can set it to someone else's handle.
export function handleOf(claims) {
  try {
    const { userHandle } = JSON.parse(claims.rich_data);
    return typeof userHandle === 'string' && userHandle ? userHandle : null;
  } catch { return null; }
}
