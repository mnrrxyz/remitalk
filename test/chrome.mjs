// A Chrome of its own and the whole of RemiTalk, for browser.mjs and browser-groups.mjs. Each person has their own storage and a virtual passkey.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const CHROME = process.env.CHROME ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
export const wait = (ms) => new Promise((done) => setTimeout(done, ms));
export const PORT = process.env.PORT ?? '3100';
const server = spawn(process.execPath, ['--no-warnings', new URL('../tools/serve.mjs', import.meta.url).pathname], { stdio: ['ignore', 'pipe', 'inherit'], env: { ...process.env, PORT } });
await new Promise((ok) => { server.stdout.once('data', ok); });
const profile = await mkdtemp(join(tmpdir(), 'remitalk-'));
const chrome = spawn(CHROME, ['--headless=new', '--disable-audio-output', '--remote-debugging-port=0', `--user-data-dir=${profile}`, '--no-first-run', '--no-default-browser-check', '--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream', 'about:blank'], { stdio: ['ignore', 'ignore', 'pipe'] });

let next = 0;
let socket;
const waiting = new Map();
export const events = [];
export const send = (method, params = {}, sessionId) => new Promise((ok, fail) => { setTimeout(() => fail(new Error(`${method} never answered`)), 20_000).unref(); waiting.set(++next, { ok, fail, method }); socket.send(JSON.stringify({ id: next, method, params, sessionId })); });

export async function person(handle, { context, keys = true } = {}) {
  const { browserContextId } = context ?? await send('Target.createBrowserContext');
  const { targetId } = await send('Target.createTarget', { url: 'about:blank', browserContextId });
  const { sessionId } = await send('Target.attachToTarget', { targetId, flatten: true });
  const call = (method, params) => send(method, params, sessionId);
  await Promise.all(['Page.enable', 'Runtime.enable', 'WebAuthn.enable', 'Log.enable'].map((m) => call(m)));
  const authenticator = keys && await call('WebAuthn.addVirtualAuthenticator', { options: { protocol: 'ctap2', ctap2Version: 'ctap2_1', transport: 'internal', hasResidentKey: true, hasUserVerification: true, isUserVerified: true, automaticPresenceSimulation: true, hasPrf: true } });
  const js = async (expression) => {
    const { result, exceptionDetails } = await call('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true, userGesture: true });
    if (exceptionDetails) throw new Error(exceptionDetails.exception?.description ?? exceptionDetails.text);
    return result.value;
  };
  const text = () => js('document.body.innerText');
  const until = async (condition, what) => {
    for (let i = 0; i < 80; i++) { if (await js(condition).catch(() => false)) return; await wait(50); }
    throw new Error(`~${handle}: never happened: ${what ?? condition}\n${await text()}`);
  };
  const sees = (words) => until(`document.body.innerText.includes(${JSON.stringify(words)})`, words);
  const tap = async (label) => {
    const found = `[...(document.querySelector('dialog[open]') ?? document).querySelectorAll('button')].find((b) => !b.disabled && b.offsetParent && !b.closest('[inert]') && (b.textContent.trim() === ${JSON.stringify(label)} || b.ariaLabel === ${JSON.stringify(label)}))`;
    await until(`!!${found}`, `button ${label}`);
    if (/passkey/i.test(label)) await call('Page.bringToFront');      // all of them are in one Chrome, which gives no passkeys to a page that is behind
    await js(`${found}.click()`);
  };
  // A line of Settings, by how it starts. `now` is what it says at the end.
  const line = (label, now = '') => { const found = `[...document.querySelectorAll('.opt')].find((o) => !o.disabled && o.firstChild.textContent.startsWith(${JSON.stringify(label)}) && o.lastChild.textContent.includes(${JSON.stringify(now)}))`; return until(`!!${found}`, `the line ${label} ${now}`).then(() => js(`${found}.click()`)); };
  // A question on top of everything: what it asks, and what is answered.
  const answer = async (question, action, picture) => { await until(`document.querySelector('dialog[open] h2')?.textContent === ${JSON.stringify(question)}`, question); if (picture) { await js('document.activeElement.blur()'); await shot(picture); } await tap(action); await until(`!document.querySelector('dialog')`, `${question} goes away`); };
  const type = (words) => until(`!!(document.querySelector('dialog[open]') ?? document).querySelector('textarea.field, input.field')`, 'where to write').then(() => js(`(() => { const on = document.querySelector('dialog[open]') ?? document; const f = on.querySelector('textarea.field') ?? on.querySelector('input.field'); f.value = ${JSON.stringify(words)}; f.dispatchEvent(new Event('input')); })()`));
  const say = async (words) => { await type(words); await tap('Send'); };
  const size = (width, height) => call('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 2, mobile: width < 760 });
  const shot = async (name) => { if (!process.env.SHOTS) return; await wait(120); const { data } = await call('Page.captureScreenshot'); await writeFile(join(process.env.SHOTS, `${name}.png`), Buffer.from(data, 'base64')); };
  const visit = async () => { await call('Page.navigate', { url: `http://${handle}.localhost:${PORT}/` }); await until(`!!document.querySelector('.win')`, 'a screen'); };
  const tapRow = async (name) => { const found = `[...document.querySelectorAll('.row')].find((r) => r.textContent.includes(${JSON.stringify(name)}))`; await until(`!!${found}`, `row ${name}`); await js(`${found}.click()`); await until(`!!document.querySelector('.bar .who .chip')`, 'the conversation'); };
  const where = (words) => js(`(() => { const r = [...document.querySelectorAll('.bubble')].find((b) => b.textContent === ${JSON.stringify(words)}).getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`);
  const mouse = (type, at, button) => call('Input.dispatchMouseEvent', { type, ...at, button, clickCount: 1 });
  const touch = (type, at) => call('Input.dispatchTouchEvent', { type, touchPoints: at ? [at] : [] });
  const said = () => js(`[...document.querySelectorAll('#talk .bubble')].map((b) => (b.parentElement.classList.contains('mine') ? '> ' : '< ') + b.textContent)`);
  await size(390, 780);
  await call('Emulation.setSafeAreaInsetsOverride', { insets: { top: 59, bottom: 34 } });      // an iPhone's clock and home bar
  await visit();
  // The passkeys are gone, as when a keychain is lost.
  const forget = () => call('WebAuthn.clearCredentials', authenticator);
  return { forget, call, js, until, sees, tap, line, answer, tapRow, type, say, size, shot, visit, said, text, where, mouse, touch, context: { browserContextId }, sessionId };
}

export const step = (text) => console.log(`ok  ${text}`);
export function noErrors(but = /^$/) {
  const problems = events.filter((e) => (e.method === 'Log.entryAdded' && e.params.entry.level === 'error') || e.method === 'Runtime.exceptionThrown').map((e) => e.params.entry?.text ?? e.params.exceptionDetails.exception?.description ?? e.params.exceptionDetails.text);
  assert.deepEqual(problems.filter((t) => !/404|ERR_BLOCKED_BY_CLIENT/.test(t) && !but.test(t)), []);
}
// Runs `story`, and leaves nothing open behind it.
export async function tell(story) {
  try {
    const address = await new Promise((ok, fail) => { let log = ''; chrome.stderr.on('data', (d) => { log += d; const m = log.match(/ws:\/\/\S+/); if (m) ok(m[0]); }); chrome.on('error', fail); });
    socket = new WebSocket(address);
    await new Promise((ok) => { socket.onopen = ok; });
    socket.onmessage = ({ data }) => {
      const m = JSON.parse(data);
      if (!m.id) return events.push(m);
      const { ok, fail, method } = waiting.get(m.id);
      waiting.delete(m.id);
      if (m.error) fail(new Error(`${method}: ${m.error.message}`)); else ok(m.result);
    };
    await story();
  } catch (error) {
    console.error('FAILED', error);
    process.exitCode = 1;
  } finally {
    socket?.close();
    chrome.kill();
    server.kill();
    await new Promise((done) => { chrome.on('exit', done); setTimeout(done, 3000); });
    await rm(profile, { recursive: true, force: true, maxRetries: 5 }).catch(() => {});
    process.exit();
  }
}
