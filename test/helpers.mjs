// A whole RemiTalk without browsers: the server, a stand-in for RemiliaNET, and people with their devices.
import { createServer } from 'node:http';
import { Client } from '../client.js';
import { random, toB64 } from '../bytes.js';
import { attach, makeSql } from '../server/node.mjs';
import { makeRemilia, people } from './fake-remilia.mjs';

export const memory = () => { const m = new Map(); return { map: m, get: async (k) => structuredClone(m.get(k)), set: async (k, v) => { m.set(k, structuredClone(v)); }, delete: async (k) => { m.delete(k); }, clear: async () => m.clear() }; };

// A keychain, synced among a person's devices.
export function keychain() {
  const secrets = new Map();
  return { secrets, create: async () => { const id = toB64(random(8)); secrets.set(id, random()); return { id, secret: secrets.get(id) }; }, use: async (ids) => { const id = ids.find((i) => secrets.has(i)); if (!id) throw new Error('No passkey here.'); return { id, secret: secrets.get(id) }; } };
}

export async function world({ file, watch } = {}) {
  const remilia = await makeRemilia('http://remilia.test');
  const log = [];     // everything that crosses the network, both ways
  const fetch = async (address, { method = 'GET', headers = {}, body = '' } = {}) => {
    const url = new URL(address);
    log.push(`${method} ${address} ${JSON.stringify(headers)} ${body}`);
    if (remilia.down) throw new TypeError('Failed to fetch');
    const [status, answer, more] = await remilia.answer(url.pathname, Object.fromEntries(url.searchParams), String(body).startsWith('{') ? JSON.parse(body) : Object.fromEntries(new URLSearchParams(String(body))), headers.Authorization);
    return { ok: status < 300, status, headers: more, json: async () => answer };
  };
  const sql = makeSql(file);
  const server = createServer();
  const errors = [];
  const hub = attach(server, { sql, env: { issuer: remilia.issuer, api: remilia.api, clientId: 'app', owner: people.fulano.userId }, origins: () => true });
  hub.fetch = fetch;
  hub.onError = (e) => errors.push(e);
  const pushed = [];
  const said = [];      // what went inside each one
  hub.notify = async (address, more) => { pushed.push(address); said.push(more?.said); return !address.endsWith('gone'); };
  const lines = [];   // the same, one list for each line to the server: { socket, said: [{ at, up, text }] }
  if (watch) {
    const [open, receive] = [hub.open.bind(hub), hub.receive.bind(hub)];
    const write = (line, up, text) => { log.push(text); line.said.push({ at: Date.now(), up, text }); };
    hub.open = (socket) => { const [send, line] = [socket.send, { socket, said: [] }]; lines.push(line); socket.send = (t) => { write(line, false, t); send(t); }; open(socket); };
    hub.receive = (socket, text) => { write(lines.find((l) => l.socket === socket), true, text); return receive(socket, text); };
  }
  await new Promise((ok) => server.listen(0, 'localhost', ok));
  const config = { SERVER: `ws://localhost:${server.address().port}/socket`, ISSUER: remilia.issuer, CLIENT_ID: 'app' };
  const clients = [];
  const device = (keys, store = memory(), more = {}) => { const c = new Client({ config: { ...config, ...more }, store, origin: 'http://localhost', deviceName: 'test', passkeys: keys, fetch }); clients.push(c); return c; };
  const login = async (client, handle) => {
    const { headers } = await fetch(`${await client.loginAddress()}&login_hint=${handle}`);
    return client.finishLogin(new URL(headers.Location).searchParams);
  };
  const join = async (handle, owner) => {
    const keys = keychain();
    const client = device(keys);
    await client.start();
    if (await login(client, handle) !== 'lock') { await client.request(); await owner.ask('approve', { sub: client.me.sub }); await client.start(); }
    await client.lock('passkey');
    await client.chats();
    return Object.assign(client, { keys });
  };
  const next = (client, type) => new Promise((ok, fail) => { const t = setTimeout(() => fail(new Error(`no ${type}`)), 2000); client.addEventListener(type, (e) => { clearTimeout(t); ok(e.detail); }, { once: true }); });
  return { remilia, hub, sql, log, lines, errors, pushed, said, device, login, join, next, end: () => { clients.forEach((c) => c.stop()); [...hub.sockets.keys()].forEach((socket) => socket.close()); server.close(); server.closeAllConnections(); } };
}
