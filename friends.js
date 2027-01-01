// RemiliaNET's friends and pokes. All of it goes straight from this browser to RemiliaNET: RemiTalk's server has no part in it.
//
// It takes a session with RemiliaNET, and the one from the login is good for it. Everyone here holds the proof that came with that
// login, and whoever knows how can end the session with it, though not use it. Then this asks to connect again, and nobody
// else gets anything from the new one.
//
// RemiliaNET says whether two people are friends one person at a time, and asking only about some would tell it who one talks to.
// So this asks about everyone here, now and then, and what is on the screen comes from what was kept.

import { fromB64, random, sha256, toB64, toText } from './bytes.js';

const [OFTEN, AT_ONCE] = [6 * 3_600_000, 4];
const reach = (why) => Object.assign(new Error(why ?? 'RemiliaNET did not answer. Try again.'), { code: 'remilia' });

// RemiliaNET sent them back with a no. Which one, if it is one of its own words: an address can say anything.
export const refused = (params) => `RemiliaNET did not let you in.${/^[a-z_]{1,40}$/.test(params.get('error')) ? ` (${params.get('error')})` : ''}`;

export class Friends {
  constructor({ config, store, origin, fetch }) {
    Object.assign(this, { config, store, origin, fetch });
    this.oidc = `${config.ISSUER}/protocol/openid-connect`;
    this.api = `${new URL(config.ISSUER).origin}/api/v1`;
    this.reset();
  }
  reset() { this.session = null; this.loaded = false; this.kept = { at: 0, all: new Map() }; this.looked = 0; }
  // `all`: sub -> { friend, from, to, poke }. from: they asked to be friends. to: this person did. poke: when they can be poked.
  async load() {
    if (this.loaded) return;
    this.loaded = true;
    this.session = (await this.store.get('remilia')) ?? null;
    this.kept = (await this.store.get('friends')) ?? { at: 0, all: new Map() };
  }
  get connected() { return !!this.session; }
  of(sub) { return this.kept.all.get(sub) ?? null; }

  // --- the session. `then`: what they were about to do, to go on with it when they are back.
  async address(then) {
    const trip = { state: toB64(random()), verifier: toB64(random(48)), then };
    await this.store.set('friends trip', trip);
    return `${this.oidc}/auth?${new URLSearchParams({
      client_id: this.config.CLIENT_ID, response_type: 'code', redirect_uri: `${this.origin}/callback`, scope: 'openid',
      state: trip.state, nonce: toB64(random()), code_challenge: await sha256(trip.verifier), code_challenge_method: 'S256',
    })}`;
  }
  // Says whether this way back is from here, and not from the login.
  async isMine(params) { return !!params.get('state') && params.get('state') === (await this.store.get('friends trip'))?.state; }
  async finish(params, sub) {
    const { verifier, then } = await this.store.get('friends trip');
    await this.store.delete('friends trip');
    if (params.get('error') === 'access_denied') return { ...then, what: null };      // they changed their mind: back to where they were
    if (params.get('error')) throw reach(refused(params));
    const tokens = await this.trade({ grant_type: 'authorization_code', code: params.get('code'), redirect_uri: `${this.origin}/callback`, code_verifier: verifier });
    // It comes straight from RemiliaNET, and only says whose session this is.
    const claims = JSON.parse(toText(fromB64(tokens.id_token.split('.')[1])));
    if (claims.sub !== sub) { await this.end(); throw reach('That is another RemiliaNET account.'); }
    return then;
  }
  async trade(body) {
    const response = await this.fetch(`${this.oidc}/token`, { method: 'POST', body: new URLSearchParams({ client_id: this.config.CLIENT_ID, ...body }) }).catch(() => null);
    if (!response) throw reach();
    if (!response.ok) { if (response.status < 500) await this.close(); throw reach(); }
    const tokens = await response.json();
    await this.hold(tokens);
    return tokens;
  }
  async hold(tokens) {
    this.session = { access: tokens.access_token, refresh: tokens.refresh_token ?? null, id: tokens.id_token ?? this.session?.id, until: Date.now() + (tokens.expires_in ?? 60) * 1000 };
    await this.store.set('remilia', this.session);
  }
  async close() { this.session = null; await this.store.delete('remilia'); }
  // At RemiliaNET too. Otherwise the next login here would go straight in as the same person.
  async end() {
    const id = (this.session ?? await this.store.get('remilia'))?.id;
    await this.close();
    if (id) await this.fetch(`${this.oidc}/logout`, { method: 'POST', mode: 'no-cors', credentials: 'omit', signal: AbortSignal.timeout(4000), body: new URLSearchParams({ id_token_hint: id }) }).catch(() => {});
  }
  // One at a time: a refresh token can be good only once.
  async token() {
    if (this.session && this.session.until - Date.now() < 30_000) {
      await (this.trading ??= this.renew().finally(() => { this.trading = null; }));
    }
    if (!this.session) throw Object.assign(new Error('Log in to RemiliaNET again.'), { code: 'connect' });
    return this.session.access;
  }
  // Two windows of the same browser share it: one waits for the other, and takes what the other got.
  renew() {
    const run = async () => {
      const kept = await this.store.get('remilia');
      const newer = kept?.refresh !== this.session?.refresh;
      this.session = kept ?? null;
      if (!kept || (newer && kept.until - Date.now() >= 30_000)) return;
      if (kept.refresh) await this.trade({ grant_type: 'refresh_token', refresh_token: kept.refresh }); else await this.close();
    };
    const locks = globalThis.navigator?.locks;
    return locks ? locks.request('remitalk remilia', run) : run();
  }
  async ask(path, method = 'GET', body) {
    const response = await this.fetch(`${this.api}${path}`, { method, credentials: 'omit', headers: { Authorization: `Bearer ${await this.token()}`, ...(body && { 'Content-Type': 'application/json' }) }, ...(body && { body: JSON.stringify(body) }) }).catch((error) => { if (error.code) throw error; return null; });
    if (!response) throw reach();
    if (response.status === 401) { await this.close(); throw Object.assign(new Error('Log in to RemiliaNET again.'), { code: 'connect' }); }
    return response;
  }

  // --- who is a friend
  async check({ sub, userId, handle }) {
    const response = await this.ask(`/users/${encodeURIComponent(handle)}`);
    if (!response.ok) { if (response.status !== 404) throw reach(); return this.kept.all.delete(sub); }
    const { user, viewerContext: seen } = await response.json();
    if (user?.userId !== userId || !seen) return this.kept.all.delete(sub);      // the handle is someone else's now
    this.kept.all.set(sub, { friend: !!seen.areFriends, from: !!seen.pendingRequestFrom, to: !!seen.pendingRequestTo, poke: seen.canPoke === false ? Date.now() + (seen.pokeCooldownSeconds ?? 0) * 1000 : 0 });
  }
  // Everyone, unless it was done not long ago. `now`: true, or 'soon' for whoever is looking at a profile, where what the other
  // person did a moment ago matters. Says whether it did.
  async refresh(people, now = false) {
    const often = now === 'soon' ? Math.max(10_000, people.length * 1000) : OFTEN;
    if (!this.connected || (now !== true && Date.now() - this.kept.at < often)) return false;
    return this.refreshing ??= (async () => {
      const [left, ones] = [[...people].sort((a, b) => (a.sub < b.sub ? -1 : 1)), new Set(people.map((p) => p.sub))];
      for (const sub of this.kept.all.keys()) if (!ones.has(sub)) this.kept.all.delete(sub);
      await Promise.all(Array.from({ length: AT_ONCE }, async () => { while (left.length) await this.check(left.shift()); }));
      this.kept.at = Date.now();
      await this.keep();
      return true;
    })().finally(() => { this.refreshing = null; });
  }
  keep() { return this.store.set('friends', this.kept); }

  // --- who poked me. RemiliaNET says it among one's notifications, so all of those are asked for, which tells it nothing about whom one
  // talks to, and only the pokes of people here are kept. It takes remilia:notifications.read: without it the answer is no, and
  // there is just no line in the chat.
  pokesFrom(sub) { return this.kept.pokes?.get(sub) ?? []; }
  async pokes(people, now = false) {
    if (!this.connected || (!now && Date.now() - this.looked < 30_000)) return false;
    this.looked = Date.now();
    const response = await this.ask('/me/notifications?limit=50');
    if (response.status === 403) this.looked = Infinity;      // no permission: not asked again until the app is opened again
    if (!response.ok) return false;
    const subs = new Map(people.map((p) => [p.handle.toLowerCase(), p.sub]));
    let more = false;
    for (const { type, from, created_at: at } of (await response.json()).data?.notifications ?? []) {
      const sub = type === 'poke' && subs.get(from?.handle?.toLowerCase());
      if (!sub || !at || this.pokesFrom(sub).includes(at)) continue;
      (this.kept.pokes ??= new Map()).set(sub, [...this.pokesFrom(sub), at].sort((a, b) => a - b).slice(-20));
      more = true;
    }
    if (more) await this.keep();
    return more;
  }

  // --- what one can do. If RemiliaNET says no, it may be that something changed: it is asked again how things are.
  async change(person, path, after) {
    const response = await this.ask(`/friendship/${path}`, 'POST', { username: person.handle });
    if (response.ok) this.kept.all.set(person.sub, { ...this.of(person.sub), ...after }); else await this.check(person);
    await this.keep();
    if (response.status === 403) throw reach('RemiliaNET did not allow it.');
  }
  add(person) { return this.change(person, 'request', { friend: false, from: false, to: true }); }
  accept(person) { return this.change(person, 'accept', { friend: true, from: false, to: false }); }
  decline(person) { return this.change(person, 'reject', { friend: false, from: false, to: false }); }
  // Says whether it did; and if it was too soon, `until` when, if RemiliaNET says so.
  async poke(person) {
    const response = await this.ask(`/users/${encodeURIComponent(person.handle)}/poke`, 'POST');
    const { error } = response.ok ? {} : await response.json().catch(() => ({}));
    if (!response.ok && error?.code !== 'poke_cooldown') throw reach(response.status === 403 ? 'RemiliaNET did not allow it.' : undefined);
    this.kept.all.set(person.sub, { friend: false, from: false, to: false, ...this.of(person.sub), poke: error?.next_allowed_at ?? Date.now() + 86_400_000 });
    await this.keep();
    return { poked: response.ok, until: error?.next_allowed_at };
  }
}
