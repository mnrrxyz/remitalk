// The pictures iPhone shows while there is no page yet, one for each size of screen that index.html names. They are the page itself as it comes,
// before the app is there, so that nothing moves when it takes their place. And card.png, the same again, which chats show under a link to RemiTalk: 1200 by 630,
// with the logo inside the square that some of them cut out of the middle. Needs Chrome: node tools/opening.mjs   (CHROME to use another one)
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { extname, join } from 'node:path';

const here = (name) => new URL(`../${name}`, import.meta.url);
const types = { '.html': 'text/html', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.woff2': 'font/woff2' };
const page = (await readFile(here('index.html'), 'utf8')).replace(/<script.*<\/script>/, '').replace('Loading…', '');
const server = createServer(async (req, res) => {
  const { pathname } = new URL(req.url, 'http://x');
  const body = pathname === '/' ? page : types[extname(pathname)] && await readFile(here(pathname.slice(1))).catch(() => null);
  res.writeHead(body ? 200 : 404, { 'Content-Type': types[extname(pathname) || '.html'] ?? 'text/plain' }).end(body || '');
});
await new Promise((ok) => server.listen(0, 'localhost', ok));
const profile = await mkdtemp(join(tmpdir(), 'opening-'));
const chrome = spawn(process.env.CHROME ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', ['--headless=new', '--remote-debugging-port=0', `--user-data-dir=${profile}`, '--no-first-run', 'about:blank'], { stdio: ['ignore', 'ignore', 'pipe'] });
const socket = new WebSocket(await new Promise((ok) => { let log = ''; chrome.stderr.on('data', (d) => { log += d; const m = log.match(/ws:\/\/\S+/); if (m) ok(m[0]); }); }));
await new Promise((ok) => { socket.onopen = ok; });
const waiting = new Map();
let n = 0;
socket.onmessage = ({ data }) => { const { id, result, error } = JSON.parse(data); if (error) throw new Error(error.message); waiting.get(id)?.(result); };
const send = (method, params, sessionId) => new Promise((ok) => { waiting.set(++n, ok); socket.send(JSON.stringify({ id: n, method, params, sessionId })); });
const { targetId } = await send('Target.createTarget', { url: 'about:blank' });
const { sessionId } = await send('Target.attachToTarget', { targetId, flatten: true });
await send('Emulation.setScrollbarsHidden', { hidden: true }, sessionId);
await mkdir(here('brand/opening'), { recursive: true });
const pictures = [...page.matchAll(/brand\/opening\/(\d+)x(\d+)@(\d)\.png/g)];
for (const [name, w, h, d] of [...pictures, ['card.png', 600, 315, 2]]) {
  await send('Emulation.setDeviceMetricsOverride', { width: Number(w), height: Number(h), deviceScaleFactor: Number(d), mobile: true }, sessionId);
  await send('Page.navigate', { url: `http://localhost:${server.address().port}/` }, sessionId);
  await send('Runtime.evaluate', { expression: `new Promise((ok) => (document.readyState === 'complete' ? ok() : addEventListener('load', ok))).then(() => document.querySelector('.logo').decode()).then(() => new Promise((ok) => setTimeout(ok, 150)))`, awaitPromise: true }, sessionId);
  // The card says under the logo what RemiTalk is, and both together are in the middle.
  if (name === 'card.png') await send('Runtime.evaluate', { expression: `(() => { const p = document.querySelector('.opening p'); p.textContent = 'Unofficial beta'; p.className = 'now'; p.style.cssText = 'font-size: 14px; letter-spacing: .06em; translate: 0 -19px'; document.querySelector('.logo').style.translate = '-50% calc(-50% - 14px)'; })()` }, sessionId);
  const { data } = await send('Page.captureScreenshot', { format: 'png' }, sessionId);
  await writeFile(here(name), Buffer.from(data, 'base64'));
  console.log(name);
}
chrome.kill();
server.close();
await rm(profile, { recursive: true, force: true, maxRetries: 5 }).catch(() => {});
process.exit(0);
