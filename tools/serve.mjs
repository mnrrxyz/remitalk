// RemiTalk on this computer, with made-up people. Everyone has an address of their own:
// With TALK=ws://localhost:8787 the pages use a server that is already running there (Cloudflare's own, locally).
//   http://fulano.localhost:3000  (lets people in)   http://mengana.localhost:3000   zutano, perengano, sultana
// Messages last until this stops, unless a file is given: node tools/serve.mjs messages.db
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { start, people } from '../test/fake-remilia.mjs';
import { attach, makeSql } from '../server/node.mjs';

const port = Number(process.env.PORT ?? 3000);        // the next one is for the stand-in for RemiliaNET
const remilia = await start(port + 1);
const types = { html: 'text/html; charset=utf-8', js: 'text/javascript; charset=utf-8', css: 'text/css', png: 'image/png', webmanifest: 'application/manifest+json', svg: 'image/svg+xml', woff2: 'font/woff2' };
const files = new Set(['index.html', 'callback.html', 'callback.js', 'app.js', 'bells.js', 'bytes.js', 'client.js', 'config.js', 'files.js', 'find.js', 'friends.js', 'groups.js', 'keys.js', 'line.js', 'order.js', 'permits.js', 'photos.js', 'proof.js', 'seats.js', 'store.js', 'vault.js', 'version.js', 'video.js', 'voice.js', 'words.js', 'sw.js', 'style.css', 'manifest.webmanifest', 'iphone.webmanifest', 'manifest.js', 'icon-180.png', 'icon-192.png', 'icon-512.png', 'favicon.png', 'card.png', 'logo.svg', 'paper.png', 'brand/remilianet-login.css', 'brand/mark/remilianet-mark.svg', 'brand/fonts/RemiliaMincho-Latin.woff2']);
const ours = (host = '') => new RegExp(`^([a-z]+\\.)?localhost:${port}$`).test(host);

const server = createServer(async (req, res) => {
  const path = new URL(req.url, 'http://x').pathname;
  const name = { '/': 'index.html', '/callback': 'callback.html' }[path] ?? path.slice(1);
  if (!files.has(name) || !ours(req.headers.host)) return res.writeHead(404).end();
  let body = await readFile(new URL(`../${name}`, import.meta.url));
  if (/\.(html|js)$/.test(name)) {
    body = body.toString().replaceAll('https://pfp.remilia.net', `http://localhost:${port + 1}`).replaceAll('https://www.remilia.net/~', '#~').replaceAll('https://www.remilia.net', `http://localhost:${port + 1}`).replaceAll('wss://remitalk-server.mnrr.xyz', process.env.TALK ?? `ws://${req.headers.host}`);
  }
  res.writeHead(200, { 'Content-Type': types[name.split('.').pop()], 'Cache-Control': 'no-store' }).end(body);
});
const hub = process.env.TALK ? {} : attach(server, { sql: makeSql(process.argv[2]), env: { issuer: remilia.issuer, api: remilia.api, clientId: 'tpa-dm-login-test', owner: people.fulano.userId }, origins: (origin) => ours(origin?.replace('http://', '')) });
hub.onError = (error) => console.error('server:', error.stack.split('\n').slice(0, 3).join(' | '));
server.listen(port, 'localhost', () => console.log(`http://fulano.localhost:${port}`));
