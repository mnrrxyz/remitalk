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
  const [codes, access, sessions, renewals] = [new Map(), new Map(), new Map(), new Map()];
  // Who is a friend of whom, who asked, and when each one was poked. `asked`: every profile someone looked at with their session.
  const [friends, requests, pokes, asked] = [new Set(), new Set(), new Map(), []];
  const unscoped = new Set();      // whose session is from before the app could read notifications
  const two = (a, b) => [a.username, b.username].sort().join(' ');
  const seen = (me, other) => ({ areFriends: friends.has(two(me, other)), pendingRequestFrom: requests.has(`${other.username} ${me.username}`), pendingRequestTo: requests.has(`${me.username} ${other.username}`),
    canPoke: !(pokes.get(`${me.username} ${other.username}`) > Date.now()), pokeCooldownSeconds: Math.max(0, Math.ceil(((pokes.get(`${me.username} ${other.username}`) ?? 0) - Date.now()) / 1000)), mutualFriends: [] });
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
    const viewer = access.get(authorization?.replace('Bearer ', ''));
    if (authorization && path.includes('/api/') && !viewer) return [401, { error: { code: 'invalid_token' } }];
    if (path.endsWith('/token') && body.grant_type === 'refresh_token') {
      const session = renewals.get(body.refresh_token);
      renewals.delete(body.refresh_token);
      if (!session) return [400, { error: 'invalid_grant' }];
      const [access_token, refresh_token] = [toB64(random()), toB64(random())];
      access.set(access_token, session.person);
      renewals.set(refresh_token, session);
      return [200, { access_token, refresh_token, expires_in: 900, scope: 'openid' }];
    }
    if (path.includes('/api/v1/friendship/')) {
      const other = people[body.username];
      const [mine, theirs] = [`${viewer.username} ${body.username}`, `${body.username} ${viewer.username}`];
      if (!other || other === viewer) return [400, 'no'];
      if (end === 'request') { if (friends.has(two(viewer, other)) || requests.has(mine) || requests.has(theirs)) return [400, 'already']; requests.add(mine); return [200, { success: true }]; }
      if (!requests.delete(theirs)) return [400, 'no request'];
      if (end === 'accept') friends.add(two(viewer, other));
      return [200, { success: true }];
    }
    if (path.endsWith('/me/notifications')) {
      if (unscoped.has(viewer.username)) return [403, { error: { code: 'insufficient_scope' } }];
      const notifications = [...pokes].map(([key, until]) => [...key.split(' '), until - 86_400_000]).filter(([, to]) => to === viewer.username)
        .map(([from, , at]) => ({ type: 'poke', read: false, count: 1, from: { handle: from }, created_at: at }));
      return [200, { data: { notifications: [{ type: 'page_view', read: false, count: 1, from: { handle: 'zutano' }, created_at: 1 }, ...notifications], page: 1, limit: 50, has_more: false } }];
    }
    if (path.endsWith('/poke')) {
      const other = people[path.split('/').at(-2)];
      const key = `${viewer.username} ${other.username}`;
      if (pokes.get(key) > Date.now()) return [429, { error: { code: 'poke_cooldown', next_allowed_at: pokes.get(key) } }];
      pokes.set(key, Date.now() + 86_400_000);
      return [200, { data: { target_handle: other.username, poked_at: Date.now() } }];
    }
    if (path.endsWith('/token')) {
      const q = codes.get(body.code);
      codes.delete(body.code);
      if (!q || q.client_id !== body.client_id || q.code_challenge !== (await sha256(body.code_verifier))) return [400, { error: 'invalid_grant' }];
      const person = people[q.who] ?? people.fulano;
      const access_token = toB64(random());
      const id_token = await sign({ aud: q.client_id, azp: q.client_id, sub: person.sub, nonce: q.nonce, at_hash: await halfHash('EdDSA', access_token), rich_data: JSON.stringify({ userHandle: person.username, displayName: person.displayName }) });
      access.set(access_token, person);
      const refresh_token = toB64(random());
      const session = { person };
      sessions.set(id_token, session);
      renewals.set(refresh_token, session);
      return [200, { access_token, id_token, refresh_token, expires_in: 900, scope: 'openid' }];
    }
    if (path.endsWith('/certs')) return [200, jwks];
    if (path.endsWith('/logout')) { const over = sessions.get(body.id_token_hint); for (const [token, session] of renewals) if (session === over) renewals.delete(token); sessions.delete(body.id_token_hint); return [200, {}]; }
    if (path.endsWith('/api/v1/me')) { const person = access.get(authorization?.replace('Bearer ', '')); return person ? [200, shown(person)] : [401, {}]; }
    if (path.includes('/api/v1/users/')) { const person = people[decodeURIComponent(end).toLowerCase()]; if (viewer) asked.push(`${viewer.username} ${end}`); return person ? [200, { ...shown(person), ...(viewer && { viewerContext: seen(viewer, person) }) }] : [404, {}]; }
    if (path.startsWith('/pfp/')) {
      const h = people[end.replace('.svg', '')]?.color ?? 0;
      return [200, `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 36 36"><rect width="36" height="36" fill="hsl(${h} 60% 90%)"/><path d="M5 36V17a13 13 0 0 1 26 0v19z" fill="hsl(${h} 35% 42%)"/><ellipse cx="18" cy="21" rx="9" ry="8.5" fill="#fbe6d6"/><path d="M8 19q3-9 10-8 8-1 10 8-5-4-10-4-6 0-10 4z" fill="hsl(${h} 35% 42%)"/><circle cx="14.5" cy="22" r="1.7" fill="#333"/><circle cx="21.5" cy="22" r="1.7" fill="#333"/><path d="M10 36q8-8 16 0z" fill="hsl(${(h + 180) % 360} 45% 70%)"/></svg>`, { 'Content-Type': 'image/svg+xml' }];
    }
    return [404, {}];
  }
  return { issuer, api: `${origin}/api/v1`, answer, sessions, access, renewals, friends, requests, pokes, asked, unscoped, people, jwks, sign, turn };
}

export async function start(port) {
  const remilia = await makeRemilia(`http://localhost:${port}`);
  createServer(async (req, res) => {
    const url = new URL(req.url, 'http://x');
    if (req.method === 'OPTIONS') return res.writeHead(204, { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'Authorization, Content-Type', 'Access-Control-Allow-Methods': '*' }).end();
    let raw = '';
    for await (const part of req) raw += part;
    const [status, body, headers] = await remilia.answer(url.pathname, Object.fromEntries(url.searchParams), raw.startsWith('{') ? JSON.parse(raw) : Object.fromEntries(new URLSearchParams(raw)), req.headers.authorization);
    res.writeHead(status, { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*', ...headers }).end(typeof body === 'string' ? body : JSON.stringify(body));
  }).listen(port, 'localhost');
  return remilia;
}
