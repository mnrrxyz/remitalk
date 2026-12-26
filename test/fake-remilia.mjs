// A stand-in for RemiliaNET's login. It has no screen: it approves at once, for a made-up account.
import { createServer } from 'node:http';
import { random, sha256, toB64, utf8 } from '../bytes.js';

const RSA = { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]) };
const b64 = (o) => toB64(utf8(JSON.stringify(o)));

export async function makeIssuer(issuer) {
  const pair = await crypto.subtle.generateKey(RSA, true, ['sign', 'verify']);
  const { kty, n, e } = await crypto.subtle.exportKey('jwk', pair.publicKey);
  return {
    jwks: { keys: [{ kid: 'test', use: 'sig', alg: 'RS256', kty, n, e }] },
    async sign(claims, header = { alg: 'RS256', kid: 'test' }) {
      const now = Math.floor(Date.now() / 1000);
      const body = `${b64(header)}.${b64({ iss: issuer, sub: 'made-up-account', iat: now, exp: now + 300, ...claims })}`;
      return `${body}.${toB64(await crypto.subtle.sign(RSA.name, pair.privateKey, utf8(body)))}`;
    },
  };
}

export async function start(port) {
  const issuer = `http://localhost:${port}/oidc/realms/remilia`;
  const { jwks, sign } = await makeIssuer(issuer);
  const codes = new Map();
  const sessions = new Map();   // refresh token -> id_token
  createServer(async (req, res) => {
    const url = new URL(req.url, issuer);
    const json = (status, o) => res.writeHead(status, { 'Content-Type': 'application/json' }).end(JSON.stringify(o));
    res.setHeader('Access-Control-Allow-Origin', 'http://localhost:3000');
    let raw = '';
    for await (const part of req) raw += part;
    const body = Object.fromEntries(new URLSearchParams(raw));
    if (url.pathname.endsWith('/auth')) {
      const q = Object.fromEntries(url.searchParams);
      if (q.redirect_uri !== 'http://localhost:3000/callback') return json(400, { error: 'invalid_redirect_uri' });
      const code = toB64(random());
      codes.set(code, q);
      return res.writeHead(302, { Location: `${q.redirect_uri}?${new URLSearchParams({ code, state: q.state })}` }).end();
    }
    if (url.pathname.endsWith('/token')) {
      const answer = (id_token) => {
        const refresh_token = toB64(random());
        sessions.set(refresh_token, id_token);
        return json(200, { access_token: 'fake', expires_in: 300, scope: 'openid', refresh_token, id_token });
      };
      if (body.grant_type === 'refresh_token') {
        const id_token = sessions.get(body.refresh_token);
        sessions.delete(body.refresh_token);
        return id_token ? answer(id_token) : json(400, { error: 'invalid_grant' });
      }
      const q = codes.get(body.code);
      codes.delete(body.code);
      if (!q || q.client_id !== body.client_id || q.code_challenge !== (await sha256(body.code_verifier))) return json(400, { error: 'invalid_grant' });
      return answer(await sign({ aud: q.client_id, nonce: q.nonce, rich_data: JSON.stringify({ userHandle: 'fulano', displayName: 'Someone Else' }) }));
    }
    // Like Keycloak: a valid id_token is enough to end its session, with no cookies involved.
    if (url.pathname.endsWith('/logout')) {
      for (const [refresh, id_token] of sessions) if (id_token === body.id_token_hint) sessions.delete(refresh);
      return res.writeHead(200).end();
    }
    if (url.pathname.endsWith('/certs')) return json(200, jwks);
    json(404, {});
  }).listen(port, 'localhost');
}
