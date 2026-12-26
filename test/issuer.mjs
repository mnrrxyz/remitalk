// Signs id_tokens like RemiliaNET's, with a key of its own.
import { toB64, utf8 } from '../bytes.js';

const b64 = (o) => toB64(utf8(JSON.stringify(o)));
export async function makeIssuer(issuer) {
  const jwks = { keys: [] };
  let pair;
  // Signs with a new key from now on, and stops showing the one before.
  async function turn(kid) {
    pair = await crypto.subtle.generateKey('Ed25519', true, ['sign', 'verify']);
    const { kty, crv, x } = await crypto.subtle.exportKey('jwk', pair.publicKey);
    jwks.keys = [{ kid, use: 'sig', alg: 'EdDSA', kty, crv, x }];
  }
  await turn('test');
  return {
    jwks, turn,
    async sign(claims, header = { alg: 'EdDSA', kid: jwks.keys[0].kid }) {
      const now = Math.floor(Date.now() / 1000);
      const body = `${b64(header)}.${b64({ iss: issuer, iat: now, exp: now + 300, ...claims })}`;
      return `${body}.${toB64(await crypto.subtle.sign('Ed25519', pair.privateKey, utf8(body)))}`;
    },
  };
}
