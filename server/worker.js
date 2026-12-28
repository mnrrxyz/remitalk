// RemiTalk's server on Cloudflare: one Durable Object, with its own SQLite, that holds everyone's line.
import { DurableObject } from 'cloudflare:workers';
import { random, toB64 } from '../bytes.js';
import { Hub, LONGEST } from './hub.js';
import { push } from './push.js';

export default {
  fetch(request, env) {
    if (new URL(request.url).pathname !== '/socket') return new Response('RemiTalk', { status: 404 });
    if (request.headers.get('Upgrade') !== 'websocket' || !env.PAGES.split(' ').includes(request.headers.get('Origin'))) return new Response('No.', { status: 403 });
    return env.TALK.get(env.TALK.idFromName('everyone')).fetch(request);
  },
};

export class Talk extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    const key = JSON.parse(env.PUSH_KEY ?? 'null');
    this.hub = new Hub({
      sql: ctx.storage.sql,
      env: { issuer: env.ISSUER, api: env.API, clientId: env.CLIENT_ID, owner: Number(env.OWNER), invited: (env.INVITED ?? '').split(' ').filter(Boolean).map(Number), waitUntil: (work) => ctx.waitUntil(work), nextTurn: () => ctx.storage.setAlarm(Date.now()) },
      fetch: (address, init) => fetch(address, { ...init, headers: { 'User-Agent': `RemiTalk (${env.PAGES.split(' ')[0]})`, Accept: 'application/json', ...init?.headers } }),
      notify: key ? async (address, more) => ![404, 410].includes(await push(address, { key, more, contact: env.PAGES.split(' ')[0] })) : undefined,
    });
    // Cloudflare may have put this object to sleep with the lines still open. What each one was is written on it.
    this.lines = new Map();
    for (const socket of ctx.getWebSockets()) this.hub.back(this.line(socket), socket.deserializeAttachment().session);
  }
  line(socket, id = socket.deserializeAttachment().id) {
    if (!this.lines.has(id)) {
      const line = {
        queue: Promise.resolve(),
        send: (text) => { try { socket.send(text); } catch { /* it closed meanwhile */ } },
        close: () => { try { socket.close(1000); } catch { /* it was closed */ } },
        keep: (session) => socket.serializeAttachment({ id, session }),      // up to 16 KB: hub.js says how many addresses
      };
      this.lines.set(id, line);
    }
    return this.lines.get(id);
  }
  fetch() {
    const [theirs, ours] = Object.values(new WebSocketPair());
    this.ctx.acceptWebSocket(ours);
    this.hub.open(this.line(ours, toB64(random(9))));
    return new Response(null, { status: 101, webSocket: theirs });
  }
  webSocketMessage(socket, text) {
    const line = this.line(socket);
    if (typeof text !== 'string' || text.length > LONGEST) return line.close();
    line.queue = line.queue.then(() => this.hub.receive(line, text));     // one at a time, in order
    return line.queue;
  }
  webSocketClose(socket) {
    const { id } = socket.deserializeAttachment();
    this.hub.closed(this.line(socket));
    this.lines.delete(id);
  }
  alarm() { return this.hub.send(); }      // see send in hub.js
  webSocketError(socket) { this.webSocketClose(socket); }
}
