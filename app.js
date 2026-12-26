import { BUILD, CLIENT_ID, ISSUER, PUSH_PUBLIC_KEY } from './config.js';
import { fromB64, random, sha256, toB64 } from './bytes.js';
import { checkProof, commitment, handleOf, makeKey, makeProof } from './identity.js';
import { createPasskey, fingerprint, lock, unlock, usePasskey } from './vault.js';

const OIDC = `${ISSUER}/protocol/openid-connect`;
const CALLBACK = `${location.origin}/callback`;
const installed = () => matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
const isApplePhone = /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);

// A desktop browser can wear a phone's name (Chrome's device mode does). What it measures is still the computer.
const pretending = /iPhone|iPad|iPod/.test(navigator.userAgent) && !navigator.vendor.startsWith('Apple');

const $ = (selector) => document.querySelector(selector);
const button = (name) => $(`[data-do="${name}"]`);
const saved = {
  get: (key) => JSON.parse(localStorage.getItem(key) ?? 'null'),
  set: (key, value) => { localStorage.setItem(key, JSON.stringify(value)); return value; },
};
function say(section, text, kind = '') {
  const p = $(`#${section} .state`);
  p.textContent = text;
  p.className = `state ${kind}`;
}

// --- report: yes, no and times only
const report = saved.get('report') ?? {};
function note(section, facts) {
  report[section] = { ...report[section], ...facts };
  saved.set('report', report);
  draw();
}
function draw() {
  $('#summary').textContent = JSON.stringify({ build: BUILD, device, ...report }, null, 2);
}
const browser = navigator.userAgent.match(/(?:iPhone OS|Android|Mac OS X|Windows NT) [\d_.]+|(?:Version|Chrome|Firefox|CriOS|FxiOS|EdgA?|SamsungBrowser)\/\d+(?:\.\d+)?/g) ?? [];
const device = { browser: browser.join(', '), ...(pretending && { really: 'a computer imitating a phone' }), installed: installed() };

// --- private key: lives in IndexedDB, survives the trip to remilia.net, cannot be exported
function keys(mode, work) {
  return new Promise((ok, fail) => {
    const open = indexedDB.open('remitalk-stage-0', 1);
    open.onupgradeneeded = () => open.result.createObjectStore('keys');
    open.onerror = () => fail(open.error);
    open.onsuccess = () => {
      const tx = open.result.transaction('keys', mode);
      const request = work(tx.objectStore('keys'));
      tx.oncomplete = () => { open.result.close(); ok(request.result); };
      tx.onerror = () => fail(tx.error);
    };
  });
}

// --- 1. login
let tokens = null;   // only in memory, gone on reload
const token = (fields) => fetch(`${OIDC}/token`, { method: 'POST', body: new URLSearchParams({ client_id: CLIENT_ID, ...fields }) });

async function login() {
  const key = await makeKey();
  await keys('readwrite', (store) => store.put(key, 'device'));
  const trip = { state: toB64(random()), verifier: toB64(random(48)), salt: toB64(random()), installed: installed(), at: Date.now() };
  saved.set('trip', trip);
  const url = new URL(`${OIDC}/auth`);
  url.search = new URLSearchParams({
    client_id: CLIENT_ID, response_type: 'code', redirect_uri: CALLBACK, scope: 'openid', state: trip.state,
    nonce: await commitment(key.publicKey, trip.salt),
    code_challenge: await sha256(trip.verifier), code_challenge_method: 'S256',
  });
  location.assign(url);
}

async function comeBack(params) {
  const trip = saved.get('trip');
  localStorage.removeItem('trip');            // good for one use
  history.replaceState(null, '', '/');        // the code does not stay in the address bar or the history
  const came = { left_from_installed_app: trip?.installed ?? 'unknown', came_back_to_installed_app: installed() };
  if (!trip || params.get('state') !== trip.state) {
    note('login', { ok: false, reason: 'came back somewhere else', ...came });
    throw new Error('This is not where the login started. Try again from here.');
  }
  if (params.get('error')) throw new Error(`${params.get('error')} ${params.get('error_description') ?? ''}`);
  const response = await token({ grant_type: 'authorization_code', code: params.get('code'), redirect_uri: CALLBACK, code_verifier: trip.verifier });
  const got = await response.json();
  if (!response.ok) throw new Error(`token: ${response.status} ${got.error ?? ''}`);

  const key = await keys('readonly', (store) => store.get('device'));
  const proof = await makeProof({ idToken: got.id_token, ...key, salt: trip.salt });
  const jwks = await (await fetch(`${OIDC}/certs`)).json();
  const claims = await checkProof(proof, { jwks, issuer: ISSUER, clientId: CLIENT_ID });
  const handle = handleOf(claims);
  if (!handle) throw new Error('RemiliaNET did not say which handle this is.');
  tokens = got;
  saved.set('who', { handle, userId: await sha256(`remitalk/v0/user|${claims.sub}`) });
  note('login', { ok: true, key_signed_by_remilia: true, seconds: Math.round((Date.now() - trip.at) / 1000), ...came });
}

// --- 2. passkey
async function create() {
  const who = saved.get('who') ?? { handle: 'test', userId: toB64(random()) };
  const { id, secret, confirmations } = await createPasskey({ handle: who.handle, userId: fromB64(who.userId) });
  const content = random();                   // the test value; in RemiTalk, the key to your messages
  saved.set('vault', { id, ...(await lock(secret, content)) });
  say('passkey', `Locked. Code ${await fingerprint(content)}. Close the page, come back and open it.`, 'good');
  note('passkey', { created: true, confirmations, opened: 0, opened_from_link: 0 });
}
async function open() {
  const vault = saved.get('vault');
  const content = await unlock(await usePasskey(vault.id), vault);
  say('passkey', `Opened. Code ${await fingerprint(content)}. It must be the same on every device.`, 'good');
  const from = vault.fromLink ? 'opened_from_link' : 'opened';
  note('passkey', { [from]: (report.passkey?.[from] ?? 0) + 1 });
}
// The link carries the locked vault after the #, which browsers never send to any server.
const link = () => copy('link', `${location.origin}/#vault=${toB64(new TextEncoder().encode(localStorage.getItem('vault')))}`);
function takeLink() {
  const found = location.hash.match(/^#vault=([\w-]+)$/);
  if (!found) return;
  history.replaceState(null, '', '/');
  const { id, v, salt, iv, box } = JSON.parse(new TextDecoder().decode(fromB64(found[1])));
  if (saved.get('vault')?.id !== id) saved.set('vault', { id, v, salt, iv, box, fromLink: true });
}

// --- 3. notifications
async function subscribe() {
  if (isApplePhone && !installed()) throw new Error('Add this page to your Home Screen first, then open it from there.');
  if (!('PushManager' in window && 'Notification' in window)) {
    note('notifications', { available: false });
    throw new Error('This browser has no notifications.');
  }
  const permission = await Notification.requestPermission();
  note('notifications', { available: true, permission });
  if (permission !== 'granted') throw new Error('Permission was not given.');
  const worker = await navigator.serviceWorker.ready;
  const subscription = await worker.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: fromB64(PUSH_PUBLIC_KEY) });
  note('notifications', { subscribed: true, service: new URL(subscription.endpoint).hostname });
}
async function showNotices() {
  const worker = await navigator.serviceWorker?.ready;
  const subscription = await worker?.pushManager?.getSubscription();
  button('address').hidden = !subscription;
  button('subscribe').hidden = !!subscription;
  const last = await (await (await caches.open('stage-0')).match('/last-push'))?.text();
  if (last) note('notifications', { arrived: true });
  if (subscription) say('notices', last ? `One arrived at ${new Date(Number(last)).toLocaleTimeString()}.` : 'On. Copy the address so a test notice can be sent.', 'good');
}
const address = async () => copy('address', JSON.stringify(await (await navigator.serviceWorker.ready).pushManager.getSubscription()));

// --- 4. session
async function session() {
  const renew = async () => {
    const response = await token({ grant_type: 'refresh_token', refresh_token: tokens.refresh_token });
    if (response.ok) tokens = { ...tokens, ...(await response.json()) };
    return response.ok;
  };
  const proof = tokens.id_token;
  // Twice: if the second one failed on its own, the last one would prove nothing.
  if (!(await renew() && await renew())) { note('session', { renews: false }); throw new Error('The login did not renew twice in a row, so this test says nothing.'); }
  // What a contact holding your proof could do: a request without your cookies, from anywhere.
  await fetch(`${OIDC}/logout`, { method: 'POST', mode: 'no-cors', credentials: 'omit', body: new URLSearchParams({ id_token_hint: proof }) });
  const alive = await renew();
  note('session', { renews: true, renews_twice: true, proof_can_log_you_out: !alive });
  say('session', alive ? 'The login renews, and the proof cannot log you out.' : 'The login renews, but someone holding your proof could log you out: it did log you out.', alive ? 'good' : 'bad');
}

// --- the rest
async function copy(name, value) {
  await navigator.clipboard.writeText(value);
  const b = button(name);
  const label = b.textContent;
  b.textContent = 'Copied';
  setTimeout(() => { b.textContent = label; }, 1500);
}
async function reset() {
  const worker = await navigator.serviceWorker?.getRegistration();
  await (await worker?.pushManager?.getSubscription())?.unsubscribe();
  await caches.delete('stage-0');
  await keys('readwrite', (store) => store.clear());
  localStorage.clear();
  location.replace('/');
}
function show() {
  const who = saved.get('who');
  const vault = saved.get('vault');
  if (who) say('login', tokens ? `You are ~${who.handle}. RemiliaNET signed this device's key.` : `You are ~${who.handle}. Log in again to run test 4.`, 'good');
  button('login').textContent = who ? 'Log in again' : 'Log in with RemiliaNET';
  button('session').disabled = !tokens?.refresh_token;
  button('create').hidden = !!vault;
  button('open').hidden = !vault;
  button('link').hidden = !vault;
  if (vault && !$('#passkey .state').classList.contains('good')) say('passkey', vault.fromLink ? 'This vault came from another device. Open it here.' : 'There is a locked vault here. Open it.');
}

const actions = {
  login: ['login', login], create: ['passkey', create], open: ['passkey', open], link: ['passkey', link],
  subscribe: ['notices', subscribe], address: ['notices', address], session: ['session', session],
  report: ['report', () => copy('report', $('#summary').textContent)], reset: ['report', reset],
};
for (const [name, [section, run]] of Object.entries(actions)) {
  button(name).addEventListener('click', async () => {
    button(name).disabled = true;
    try { await run(); } catch (error) {
      if (section !== 'report') { say(section, error.message, 'bad'); note(section === 'notices' ? 'notifications' : section, { last_error: `${error.name}: ${error.message}`.slice(0, 140) }); }
    }
    button(name).disabled = false;
    show();
    if (section === 'notices') showNotices().catch(() => {});
  });
}

$('#pretending').hidden = !pretending;
$('#install').hidden = !(isApplePhone && !installed());
takeLink();
draw();
show();
if ('serviceWorker' in navigator) {
  navigator.serviceWorker.addEventListener('message', () => showNotices().catch(() => {}));
  navigator.serviceWorker.register('/sw.js').then(showNotices).catch(() => {});
}
addEventListener('visibilitychange', () => { if (!document.hidden) showNotices().catch(() => {}); });
const params = new URLSearchParams(location.search);
if (params.has('state')) comeBack(params).then(show, (error) => { say('login', error.message, 'bad'); });
