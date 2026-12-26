// Walks through the whole page in a separate Chrome, with a virtual passkey and the fake login.
// node test/browser.mjs    (set CHROME to use another browser; ports 3000 and 3001 must be free)
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const CHROME = process.env.CHROME ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const PAGE = 'http://localhost:3000/';
const wait = (ms) => new Promise((done) => setTimeout(done, ms));

const server = spawn(process.execPath, [new URL('../tools/serve.mjs', import.meta.url).pathname, '--fake'], { stdio: ['ignore', 'pipe', 'inherit'] });
const profile = await mkdtemp(join(tmpdir(), 'remitalk-'));
const chrome = spawn(CHROME, ['--headless=new', '--remote-debugging-port=0', `--user-data-dir=${profile}`, '--no-first-run', '--no-default-browser-check', 'about:blank'], { stdio: ['ignore', 'ignore', 'pipe'] });

let next = 0;
const waiting = new Map();
const events = [];
let socket;
const send = (method, params = {}, sessionId) => new Promise((ok, fail) => {
  waiting.set(++next, { ok, fail, method });
  socket.send(JSON.stringify({ id: next, method, params, sessionId }));
});

async function openPage(contextId, url) {
  const { targetId } = await send('Target.createTarget', { url: 'about:blank', browserContextId: contextId });
  const { sessionId } = await send('Target.attachToTarget', { targetId, flatten: true });
  const call = (method, params) => send(method, params, sessionId);
  await Promise.all(['Page.enable', 'Runtime.enable', 'WebAuthn.enable', 'ServiceWorker.enable', 'Log.enable'].map((m) => call(m)));
  const js = async (expression) => {
    const { result, exceptionDetails } = await call('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true, userGesture: true });
    if (exceptionDetails) throw new Error(exceptionDetails.exception?.description ?? exceptionDetails.text);
    return result.value;
  };
  const until = async (expression, what) => {
    for (let i = 0; i < 60; i++) { if (await js(expression).catch(() => false)) return; await wait(100); }
    throw new Error(`never happened: ${what}\n${await js('document.body.innerText')}`);
  };
  const ready = () => until(`document.readyState === 'complete' && document.querySelector('#summary')?.textContent.includes('build')`, 'page ready');
  await call('Page.navigate', { url });
  await ready();
  return {
    call, js, until, sessionId,
    click: (name) => js(`document.querySelector('[data-do="${name}"]').click()`),
    state: (section) => js(`document.querySelector('#${section} .state').textContent`),
    report: async () => JSON.parse(await js(`document.querySelector('#summary').textContent`)),
    reload: async () => { await call('Page.reload'); await wait(300); await ready(); },
    addPasskeys: async (hasPrf = true) => (await call('WebAuthn.addVirtualAuthenticator', { options: { protocol: 'ctap2', ctap2Version: 'ctap2_1', transport: 'internal', hasResidentKey: true, hasUserVerification: true, isUserVerified: true, automaticPresenceSimulation: true, hasPrf } })).authenticatorId,
  };
}

const step = (text) => console.log(`ok  ${text}`);
try {
  const address = await new Promise((ok, fail) => {
    let log = '';
    chrome.stderr.on('data', (d) => { log += d; const m = log.match(/ws:\/\/\S+/); if (m) ok(m[0]); });
    chrome.on('error', fail);
  });
  socket = new WebSocket(address);
  await new Promise((ok) => { socket.onopen = ok; });
  socket.onmessage = ({ data }) => {
    const m = JSON.parse(data);
    if (!m.id) return events.push(m);
    const { ok, fail, method } = waiting.get(m.id);
    waiting.delete(m.id);
    if (m.error) fail(new Error(`${method}: ${m.error.message}`)); else ok(m.result);
  };
  await wait(300);

  const phone = await openPage(undefined, PAGE);
  const passkeys = await phone.addPasskeys();

  await phone.click('login');
  await phone.until(`document.querySelector('#login .state').textContent.includes('~fulano')`, 'login');
  assert.equal(await phone.js('location.href'), PAGE);
  assert.equal((await phone.report()).login.key_signed_by_remilia, true);
  step('logs in, shows ~userHandle and not displayName, and leaves no code in the address');

  await phone.click('create');
  await phone.until(`document.querySelector('#passkey .state').textContent.startsWith('Locked')`, 'passkey');
  const code = (await phone.state('passkey')).match(/Code (\S+ \S+)\./)[1];
  const made = (await phone.report()).passkey;
  assert.equal(made.created, true);
  step(`makes a passkey and locks the vault (${made.confirmations} confirmation)`);
  const { credentials } = await phone.call('WebAuthn.getCredentials', { authenticatorId: passkeys });
  assert.deepEqual(credentials.map((c) => c.rpId), ['localhost']);
  step('the passkey is tied to this exact address');

  await phone.reload();
  await phone.click('open');
  await phone.until(`document.querySelector('#passkey .state').textContent.startsWith('Opened')`, 'open');
  assert.ok((await phone.state('passkey')).includes(code));
  step('after a reload, the passkey opens the vault with the same code');

  const stored = await phone.js('JSON.stringify(localStorage)');
  assert.doesNotMatch(stored, /eyJ|refresh_token|access_token/);
  step('no token is left in storage');

  // Another device: same passkey (synced by Apple or Google), nothing else in common but the link.
  const link = await phone.js(`location.origin + '/#vault=' + btoa(localStorage.getItem('vault')).replace(/\\+/g,'-').replace(/\\//g,'_').replace(/=+$/,'')`);
  const { browserContextId } = await send('Target.createBrowserContext');
  const laptop = await openPage(browserContextId, link);
  const synced = await laptop.addPasskeys();
  await laptop.call('WebAuthn.addCredential', { authenticatorId: synced, credential: credentials[0] }).catch(() => {});
  assert.equal(await laptop.js('location.hash'), '');
  assert.match(await laptop.state('passkey'), /another device/);
  step('the link brings the locked vault to another device and disappears from the address');

  const stranger = await openPage((await send('Target.createBrowserContext')).browserContextId, PAGE);
  await stranger.addPasskeys(false);
  await stranger.click('create');
  await stranger.until(`document.querySelector('#passkey .state').classList.contains('bad')`, 'no prf');
  assert.match(await stranger.state('passkey'), /cannot lock things/);
  assert.equal(await stranger.js(`localStorage.getItem('vault')`), null);
  step('a device whose passkeys cannot lock says so and saves nothing');

  await phone.until(`navigator.serviceWorker.controller !== null`, 'worker');
  await phone.call('Browser.grantPermissions', { origin: PAGE.slice(0, -1), permissions: ['notifications'] }).catch(() => send('Browser.grantPermissions', { origin: PAGE.slice(0, -1), permissions: ['notifications'] }));
  const registration = events.findLast((e) => e.sessionId === phone.sessionId && e.method === 'ServiceWorker.workerRegistrationUpdated').params.registrations.at(-1);
  await phone.call('ServiceWorker.deliverPushMessage', { origin: PAGE.slice(0, -1), registrationId: registration.registrationId, data: '' });
  await phone.until(`document.querySelector('#summary').textContent.includes('"arrived": true')`, 'push');
  const shown = await phone.js(`navigator.serviceWorker.ready.then((r) => r.getNotifications()).then((n) => n.map((x) => x.title + '|' + x.body))`);
  assert.deepEqual(shown, ['RemiTalk|You have a new message']);
  step('an empty push shows the notice, with no name and no text');

  await phone.click('login');
  await phone.until(`!document.querySelector('[data-do="session"]').disabled`, 'second login');
  await phone.click('session');
  await phone.until(`document.querySelector('#session .state').textContent.includes('did log you out')`, 'session');
  assert.deepEqual((await phone.report()).session, { renews: true, renews_twice: true, proof_can_log_you_out: true });
  step('the session test notices when a proof can log someone out');

  const imitation = await openPage((await send('Target.createBrowserContext')).browserContextId, PAGE);
  assert.equal(await imitation.js(`document.querySelector('#pretending').hidden`), true);
  await imitation.call('Emulation.setUserAgentOverride', { userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.5 Mobile/15E148 Safari/604.1' });
  await imitation.reload();
  assert.equal(await imitation.js(`document.querySelector('#pretending').hidden`), false);
  assert.equal((await imitation.report()).device.really, 'a computer imitating a phone');
  await imitation.click('subscribe');
  await imitation.until(`document.querySelector('#notices .state').textContent.includes('Home Screen first')`, 'install first');
  step('a computer imitating an iPhone is found out, and an iPhone is told to install first');

  const returned = await openPage(undefined, `${PAGE}?code=x&state=not-mine`);
  assert.match(await returned.state('login'), /not where the login started/);
  step('a login that started elsewhere is refused');

  assert.doesNotMatch(JSON.stringify(await phone.report()), /fulano|eyJ/);
  step('the report has no names and no tokens');
  if (process.env.SHOT) {
    await phone.call('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
    const { data } = await phone.call('Page.captureScreenshot', { captureBeyondViewport: true });
    await writeFile(process.env.SHOT, Buffer.from(data, 'base64'));
  }
  const errors = events.filter((e) => e.method === 'Log.entryAdded' && e.params.entry.level === 'error').map((e) => e.params.entry.text);
  assert.deepEqual(errors.filter((t) => !/400/.test(t)), []);   // the 400 is the renewal refused after the logout
  step('no errors in the console');
} catch (error) {
  console.error('FAILED', error);
  process.exitCode = 1;
} finally {
  socket?.close();
  chrome.kill();
  server.kill();
  await new Promise((done) => { chrome.on('exit', done); setTimeout(done, 3000); });
  await rm(profile, { recursive: true, force: true, maxRetries: 5 }).catch(() => {});
}
