// A stand-in for RemiliaNET, with made-up people. It approves every login at once: the address you come from says who
// you are (mengana.localhost logs in as ~mengana).
import { createServer } from 'node:http';
import { random, sha256, toB64 } from '../bytes.js';
import { halfHash } from '../server/hub.js';
import { makeIssuer } from './issuer.mjs';

export const people = Object.fromEntries([
  ['fulano', 'Fulano', 215, 'runs this trial.'], ['mengana', 'Mengana', 285, 'collects beetles. loses phones.'],
  ['zutano', 'Zutano', 20, 'hunting since this morning.'], ['perengano', 'Perengano', 159, 'ok sending it later'], ['sultana', 'Sultana', 350, ''],
].map(([handle, displayName, color, bio], i) => [handle, { userId: 1000001 + i, username: handle, displayName, color, bio, sub: `00000000-0000-4000-8000-00000000000${i}` }]));

export async function makeRemilia(origin) {
  const issuer = `${origin}/oidc/realms/remilia`;
  const { jwks, sign, turn } = await makeIssuer(issuer);
  const [codes, access, sessions] = [new Map(), new Map(), new Map()];
  const shown = ({ sub, ...user }) => ({ user: { ...user, pfpUrl: `${origin}/pfp/${user.username}.svg` } });
  // (method, path, query, body, authorization) -> [status, body, headers]
  async function answer(path, query, body, authorization) {
    const end = path.split('/').pop();
    if (path.endsWith('/auth')) {
      const back = new URL(query.redirect_uri);
      if (!/(^|\.)localhost$/.test(back.hostname) || back.pathname !== '/callback') return [400, { error: 'invalid_redirect_uri' }];
      const code = toB64(random());
      codes.set(code, { ...query, who: query.login_hint ?? back.hostname.split('.')[0] });
      return [302, null, { Location: `${query.redirect_uri}?${new URLSearchParams({ code, state: query.state })}` }];
    }
    if (path.endsWith('/token')) {
      const q = codes.get(body.code);
      codes.delete(body.code);
      if (!q || q.client_id !== body.client_id || q.code_challenge !== (await sha256(body.code_verifier))) return [400, { error: 'invalid_grant' }];
      const person = people[q.who] ?? people.fulano;
      const access_token = toB64(random());
      const id_token = await sign({ aud: q.client_id, azp: q.client_id, sub: person.sub, nonce: q.nonce, at_hash: await halfHash('EdDSA', access_token), rich_data: JSON.stringify({ userHandle: person.username, displayName: person.displayName }) });
      access.set(access_token, person);
      sessions.set(id_token, person);
      return [200, { access_token, id_token, refresh_token: 'fake', expires_in: 900, scope: 'openid' }];
    }
    if (path.endsWith('/certs')) return [200, jwks];
    if (path.endsWith('/logout')) { sessions.delete(body.id_token_hint); return [200, {}]; }
    if (path.endsWith('/api/v1/me')) { const person = access.get(authorization?.replace('Bearer ', '')); return person ? [200, shown(person)] : [401, {}]; }
    if (path.includes('/api/v1/users/')) { const person = people[decodeURIComponent(end).toLowerCase()]; return person ? [200, shown(person)] : [404, {}]; }
    if (path.startsWith('/pfp/')) {
      const h = people[end.replace('.svg', '')]?.color ?? 0;
      return [200, `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 36 36"><rect width="36" height="36" fill="hsl(${h} 60% 90%)"/><path d="M5 36V17a13 13 0 0 1 26 0v19z" fill="hsl(${h} 35% 42%)"/><ellipse cx="18" cy="21" rx="9" ry="8.5" fill="#fbe6d6"/><path d="M8 19q3-9 10-8 8-1 10 8-5-4-10-4-6 0-10 4z" fill="hsl(${h} 35% 42%)"/><circle cx="14.5" cy="22" r="1.7" fill="#333"/><circle cx="21.5" cy="22" r="1.7" fill="#333"/><path d="M10 36q8-8 16 0z" fill="hsl(${(h + 180) % 360} 45% 70%)"/></svg>`, { 'Content-Type': 'image/svg+xml' }];
    }
    return [404, {}];
  }
  return { issuer, api: `${origin}/api/v1`, answer, sessions, people, jwks, sign, turn };
}

export async function start(port) {
  const remilia = await makeRemilia(`http://localhost:${port}`);
  createServer(async (req, res) => {
    const url = new URL(req.url, 'http://x');
    let raw = '';
    for await (const part of req) raw += part;
    const [status, body, headers] = await remilia.answer(url.pathname, Object.fromEntries(url.searchParams), Object.fromEntries(new URLSearchParams(raw)), req.headers.authorization);
    res.writeHead(status, { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*', ...headers }).end(typeof body === 'string' ? body : JSON.stringify(body));
  }).listen(port, 'localhost');
  return remilia;
}
