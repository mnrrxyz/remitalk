// Serves the page at http://localhost:3000. With --fake, logs in against test/fake-remilia.mjs instead of RemiliaNET.
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';

const fake = process.argv.includes('--fake');
const REMILIA = 'https://www.remilia.net';
const FAKE = 'http://localhost:3001';
if (fake) await (await import('../test/fake-remilia.mjs')).start(3001);

const types = { html: 'text/html; charset=utf-8', js: 'text/javascript; charset=utf-8', css: 'text/css', png: 'image/png', webmanifest: 'application/manifest+json' };
const files = new Set(['index.html', 'callback.html', 'callback.js', 'app.js', 'bytes.js', 'config.js', 'identity.js', 'vault.js', 'sw.js', 'style.css', 'manifest.webmanifest', 'icon-180.png', 'icon-192.png', 'icon-512.png']);

createServer(async (req, res) => {
  const path = new URL(req.url, 'http://localhost').pathname;
  const name = { '/': 'index.html', '/callback': 'callback.html' }[path] ?? path.slice(1);   // GitHub Pages does the same
  if (!files.has(name)) return res.writeHead(404).end();
  let body = await readFile(new URL(`../${name}`, import.meta.url));
  if (fake && /\.(html|js)$/.test(name)) body = body.toString().replaceAll(REMILIA, FAKE);
  res.writeHead(200, { 'Content-Type': types[name.split('.').pop()], 'Cache-Control': 'no-store' }).end(body);
}).listen(3000, 'localhost', () => console.log(`http://localhost:3000${fake ? '  (fake login)' : ''}`));
