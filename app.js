// The screens. What people write is only ever set as text, never as HTML.
import * as config from './config.js';
import { fromB64, random, toB64 } from './bytes.js';
import { Client } from './client.js';
import { store } from './store.js';

const agent = navigator.userAgent;
const isApplePhone = /iPhone|iPad|iPod/.test(agent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const installed = matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
const wide = matchMedia('(min-width: 760px)');
const system = /iPhone|iPod/.test(agent) ? 'iPhone' : isApplePhone ? 'iPad' : /Android/.test(agent) ? 'Android' : /Mac/.test(agent) ? 'Mac' : /Windows/.test(agent) ? 'Windows' : /Linux/.test(agent) ? 'Linux' : 'a computer';
const browser = [['Edg', 'Edge'], ['Firefox', 'Firefox'], ['FxiOS', 'Firefox'], ['Chrome', 'Chrome'], ['CriOS', 'Chrome'], ['Safari', 'Safari']].find(([mark]) => agent.includes(mark))?.[1] ?? 'Browser';

const client = new Client({ config, store, origin: location.origin, deviceName: installed ? `${system}, RemiTalk app` : `${browser} on ${system}` });
const root = document.querySelector('#app');
const state = { view: { name: 'list' }, chats: [], up: true, ways: ['passkey', 'backup'] };

// The part of the page that can be seen. With the keyboard up, iPhone keeps the page as tall as before and pushes it out of
// sight; so the app is made as tall as what is left, and put where it can be seen.
function fitScreen() {
  const { height, offsetTop } = visualViewport;
  const typing = document.documentElement.clientHeight - height > 120;
  root.style.setProperty('--tall', `${height}px`);
  root.style.setProperty('--down', `${typing ? offsetTop : 0}px`);      // some iPhones forget to put it back to 0
  root.classList.toggle('typing', typing);
}
for (const type of ['resize', 'scroll']) visualViewport.addEventListener(type, fitScreen);
const screenIs = (kind) => { root.className = kind; fitScreen(); };

// --- building blocks
function h(tag, props = {}, ...children) {
  const element = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (value === undefined || value === null || value === false) continue;
    if (key === 'hue') element.style.setProperty('--h', value);
    else if (key.startsWith('on')) element.addEventListener(key.slice(2), value);
    else if (key in element && key !== 'list') element[key] = value;
    else element.setAttribute(key, value);
  }
  element.append(...real(children));
  return element;
}
function real(children) { return children.flat(Infinity).filter((c) => c !== null && c !== undefined && c !== false); }
const fill = (element, ...children) => element.replaceChildren(...real(children));
const button = (text, onclick, more = {}) => h('button', { type: 'button', className: 'btn', onclick, ...more }, text);
// RemiliaNET's own button, as its guide asks: docs.remilia.net/brand/login-button. The label and the mark stay as shipped.
const loginButton = (onclick, size = 'remilia-login--block remilia-login--logo-center') => h('button', { type: 'button', className: `remilia-login remilia-login--spin ${size}`, onclick },
  h('img', { className: 'remilia-login__mark', src: '/brand/mark/remilianet-mark.svg', alt: '' }), h('span', { className: 'remilia-login__label' }, 'Log in with RemiliaNET'));
const title = (chinese, english) => h('h1', {}, h('i', { lang: 'zh' }, chinese), ` ${english}`);
const back = (to) => button('‹', (event) => { event.currentTarget.disabled = true; up(to ?? { name: 'list' }); }, { className: 'btn icon', 'aria-label': 'Back' });
const top = (chinese, english, ...end) => h('header', { className: 'bar' }, title(chinese, english), end.length > 0 && h('span', { className: 'end' }, end));
const topBack = (chinese, english, to) => h('header', { className: 'bar back' }, back(to), title(chinese, english));
const win = (...children) => h('section', { className: 'win' }, ...children);
const nameOf = ({ profile, person }) => profile?.name ?? `~${person?.handle ?? '…'}`;
function face({ profile, person }, size = '') {
  const hue = profile?.hue ?? 0;
  if (!profile?.picture) return h('span', { className: `face ${size}`, hue, 'aria-hidden': 'true' }, (person?.handle ?? '?')[0].toUpperCase());
  return h('img', { className: `face ${size}`, hue, src: profile.picture, alt: '', referrerPolicy: 'no-referrer', onerror: (e) => e.target.replaceWith(face({ person: person ?? profile }, size)) });
}
// Pictures come from RemiliaNET. If the app only asked for those of the people in the list of chats, RemiliaNET would learn who
// they are. So it asks for everyone's at once, and keeps them.
const pictures = new Map();
function bringPictures() {
  for (const address of client.pictures()) if (!pictures.has(address)) pictures.set(address, Object.assign(new Image(), { referrerPolicy: 'no-referrer', src: address }));
}
const chip = (who) => (who.profile ? h('span', { className: 'chip', hue: who.profile.hue }, who.profile.name) : h('span', { className: 'handle' }, `~${who.person?.handle ?? '…'}`));
const card = (who) => h('div', { className: 'card' }, face(who), h('span', {}, chip(who), who.profile && h('span', { className: 'handle' }, `~${who.profile.handle}`)));

// What went wrong, for whoever is reading. What the app checks about the server is not something they can do anything about.
const plain = ({ name, message }) => (name === 'NotAllowedError' ? '' : /^The (server|list of people)/.test(message) ? 'Something is wrong with RemiTalk’s server. Try again later.'
  : /^Could not check|did not answer/.test(message) ? 'RemiliaNET isn’t answering. Try again later.' : message);
// Runs something slow from a button: holds it, and says below what went wrong.
function act(run, where) {
  return async (event) => {
    const pressed = event.currentTarget;
    pressed.disabled = true;
    where?.replaceChildren();
    try { await run(); } catch (error) { if (where) where.replaceChildren(plain(error)); else if (plain(error)) tell('That didn’t work', plain(error)); } finally { pressed.disabled = false; }
  };
}
const problem = () => h('p', { className: 'small wrong', role: 'alert' });
// A window on top of everything. Lines say what they do and nothing else: what it means is said here, when it is about to be done.
function open(...children) {
  const shown = h('dialog', { className: 'ask', onclose: () => shown.remove(), onclick: (event) => { if (event.target === shown) shown.remove(); } }, h('div', {}, children));
  document.body.append(shown);
  shown.showModal();
  return () => shown.remove();
}
const shutAll = () => document.querySelectorAll('dialog').forEach((d) => d.remove());
function ask(title, text, action, run, more = 'danger') {
  const wrong = problem();
  const close = open(h('h2', {}, title), text && h('p', {}, text), wrong, h('div', { className: 'two-buttons' }, button('Cancel', () => close()),
    button(action, act(async () => { await run(); close(); }, wrong), { className: `btn ${more}` })));
}
function tell(title, ...text) { const close = open(h('h2', {}, title), text.map((t) => (typeof t === 'string' ? h('p', {}, t) : t)), h('div', { className: 'two-buttons' }, button('OK', () => close()))); }
async function copy(text, b) { await navigator.clipboard.writeText(text); const was = b.textContent; b.textContent = 'Copied'; setTimeout(() => { b.textContent = was; }, 1500); }
function save(name, text) {
  const link = h('a', { href: URL.createObjectURL(new Blob([text], { type: 'text/plain' })), download: name });
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 10_000);
}

const clock = (at) => new Date(at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: false });
const day = (at) => new Date(at).toLocaleDateString('en', { weekday: 'long', month: 'long', day: 'numeric' });
function when(at) {
  const days = Math.round((new Date().setHours(0, 0, 0, 0) - new Date(at).setHours(0, 0, 0, 0)) / 86_400_000);
  return days === 0 ? clock(at) : days < 7 ? new Date(at).toLocaleDateString('en', { weekday: 'short' }) : new Date(at).toLocaleDateString('en', { month: 'numeric', day: 'numeric' });
}
const gist = (m) => (m.deleted ? 'Message deleted' : m.content.type === 'text' ? m.content.text : 'Update RemiTalk to see this message');

// --- getting in
function alone(...children) { screenIs('alone'); root.replaceChildren(win(...children)); }
const words = (...children) => h('div', { className: 'words' }, ...children);
const me = () => card({ person: client.me, profile: client.me.profile });

const doors = {
  install() {
    alone(top('安装', 'Install'), words(
      h('p', {}, 'Add RemiTalk to your Home Screen to get notifications.'),
      h('ol', {}, h('li', {}, 'Tap Share'), h('li', {}, 'Tap Add to Home Screen'), h('li', {}, 'Open RemiTalk from there')),
      h('button', { type: 'button', className: 'link', onclick: () => { state.inBrowser = true; show(); } }, 'Not now')));
  },
  login() {
    const wrong = problem();
    if (state.wrong) wrong.append(state.wrong);
    state.wrong = null;
    alone(top('私信', 'RemiTalk'), words(
      h('p', {}, 'Private messages for friends on RemiliaNET.'),
      loginButton(act(async () => location.assign(await client.loginAddress()), wrong)), wrong,
      h('p', { className: 'small' }, 'Unofficial app')));
  },
  invite() {
    const wrong = problem();
    alone(top('邀请', 'Invitation'), words(me(), h('p', {}, 'RemiTalk is invite-only for now.'),
      button('Request access', act(async () => { await client.request(); show(); }, wrong), { className: 'btn big' }), wrong, leaveLink()));
  },
  asked() { alone(top('邀请', 'Invitation'), words(me(), h('p', {}, 'Request sent. You’ll get in once it’s approved.'), leaveLink())); },
  lock() {
    const wrong = problem();
    alone(top('密钥', 'Passkey'), words(me(), h('p', {}, 'Create a passkey to protect your messages.'),
      button('Create passkey', act(async () => { await client.lock('passkey'); show(); }, wrong), { className: 'btn big' }), wrong,
      h('button', { type: 'button', className: 'link', onclick: act(async () => { showBackup(await client.lock('backup')); }, wrong) }, 'Use a backup key instead')));
  },
  async open() {
    const wrong = problem();
    const typed = h('input', { className: 'field', placeholder: 'REMITALK-…', autocomplete: 'off', autocapitalize: 'characters', spellcheck: false, 'aria-label': 'Backup key' });
    const byHand = h('div', { className: 'by-hand', hidden: true }, typed, button('Unlock', act(async () => { await client.open(typed.value); show(); }, wrong), { className: 'btn big' }));
    const link = (text, onclick) => h('button', { type: 'button', className: 'link', onclick }, text);
    alone(top('密钥', 'Welcome back'), words(me(),
      button('Unlock with passkey', act(async () => { await client.open(); show(); }, wrong), { className: 'btn big' }), wrong,
      link('Use backup key', (e) => { byHand.hidden = false; e.target.hidden = true; typed.focus(); }), byHand,
      link('Can’t unlock?', () => ask('Start over?', 'You’ll lose your old messages. This can’t be undone.', 'Start over', async () => { await client.startOver(); show(); }))));
  },
};
const leaveLink = () => h('button', { type: 'button', className: 'link', onclick: async () => { await client.logOut(); show(); } }, 'Log out');
function showBackup(key) {
  const copyIt = button('Copy', () => copy(key, copyIt), { className: 'btn big' });
  alone(top('密钥', 'Backup key'), words(
    h('p', {}, 'If you lose your passkey, this key is the only way back to your messages. Save it now: you won’t see it again.'),
    h('p', { className: 'code' }, key), copyIt, button('Done', () => { state.ways = [...new Set([...state.ways, 'backup'])]; show(); }, { className: 'btn big' })));
}

// --- the app
// Each screen remembers which one it was opened from.
const place = ({ name, with: sub = '' }) => `${name} ${sub}`;
function go(view, replace) {
  const under = replace ? history.state?.under : place(state.view);
  state.view = view;
  history[replace ? 'replaceState' : 'pushState']({ ...view, under }, '');
  draw();
}
// The arrow on the screen does the same as the phone's own way back. If one got here some other way, it goes there all the same.
const up = (to) => (history.state?.under === place(to) ? history.back() : go(to, true));
addEventListener('popstate', (event) => { shutAll(); state.view = event.state ?? { name: 'list' }; draw(); });
wide.addEventListener('change', () => { if (root.classList.contains('two')) draw(); });

async function show() {
  let where;
  try { where = await client.where(); } catch { where = 'login'; }
  if (where === 'login' && isApplePhone && !installed && !state.inBrowser) return doors.install();
  if (where !== 'ready') return doors[where]();
  [state.chats, state.ways] = await Promise.all([client.chats(), client.ways()]);
  bringPictures();
  notices.refresh().catch(() => {});
  checkName();
  looking();
  draw();
}
// Whether this person still has the handle they logged in with. Only the list is drawn again: they may be writing.
const checkName = () => client.refreshLooks().then((mine) => {
  if (mine === null || mine === !state.renamed) return;
  state.renamed = !mine;
  return refreshList();
}).catch(() => {});
function draw() {
  screenIs('two');
  const { name } = state.view;
  const main = name === 'list' ? (wide.matches ? win(h('div', { className: 'scroll dots' })) : null) : views[name](state.view);
  root.replaceChildren(...[list(), main].filter(Boolean));
  main?.dispatchEvent(new Event('shown'));
}
const offline = () => h('p', { className: 'offline', hidden: state.up, role: 'status' }, 'Connecting…');

function list() {
  const { chats, view } = state;
  const remind = chats.length > 0 && !state.ways.includes('backup') && timeToRemind();
  const wrong = problem();
  const late = Math.abs(client.clock ?? 0) > 5 * 60_000;
  const offer = chats.length > 0 && notices.possible && Notification.permission === 'default' && !localStorage.getItem('no notices');
  return win(
    top('私信', 'Messages', client.me.status === 'in' && button('+', () => go({ name: 'find' }), { className: 'btn icon', 'aria-label': 'New message' }), button('⚙︎', () => go({ name: 'settings' }), { className: 'btn icon', 'aria-label': 'Settings' })),
    offline(),
    state.renamed && h('div', { className: 'notice' }, 'Your handle changed on RemiliaNET. Log in again to update it.',
      h('div', {}, loginButton(act(async () => location.assign(await client.loginAddress()), wrong), 'remilia-login--sm')), wrong),
    client.unsettled().length > 0 && h('div', { className: 'notice' }, 'Waiting for RemiliaNET. Some messages may not show yet.'),
    late && h('div', { className: 'notice' }, 'Check the date and time on this device.'),
    offer && h('div', { className: 'notice' }, 'Get notified of new messages?',
      h('div', {}, button('Turn on', act(async () => { await notices.start(); draw(); }, wrong)), button('Not now', () => { localStorage.setItem('no notices', 1); draw(); })), wrong),
    !offer && remind && h('div', { className: 'notice' }, 'Save a backup key so you never lose your messages.',
      h('div', {}, button('Save', act(async () => showBackup(await client.addBackupKey()), wrong)), button('Not now', () => { localStorage.setItem('later', Date.now() + 3 * 86_400_000); draw(); })), wrong),
    h('div', { className: 'scroll dots', id: 'chats' }, chats.length ? chats.map((c) => h('button', {
      type: 'button', className: `row ${c.unread ? 'unread' : ''} ${view.with === c.with ? 'open' : ''}`, onclick: () => go({ name: 'chat', with: c.with }),
    }, face(c), h('span', {}, chip(c), c.profile && h('span', { className: 'handle' }, `~${c.person.handle}`)), h('time', {}, c.last.when ? when(c.last.when) : ''),
    h('span', { className: 'last' }, h('span', {}, `${c.last.from === client.me.sub ? 'You: ' : ''}${gist(c.last)}`), c.unread > 0 && h('i', { className: 'num' }, String(c.unread)))))
      : h('div', { className: 'empty' }, 'No messages yet', button('New message', () => go({ name: 'find' })))));
}
// --- notifications. The push arrives empty, so Apple and Google learn only that something arrived.
// Three things can happen. Never asked: the phone asks. Allowed: it is turned on and off here, and the phone does not ask again.
// Refused, or turned off in the phone's settings: no page can ask again, and it is only allowed there.
const notices = {
  possible: 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window,
  async held() { return (await navigator.serviceWorker.ready).pushManager.getSubscription(); },
  async on() { return this.possible && Notification.permission === 'granted' && !!(await this.held()); },
  // Whether this person wants them here, which is not the same as whether they work.
  get wanted() { return !!localStorage.getItem('notices'); },
  async start() {
    const blocked = Notification.permission === 'denied';
    localStorage.setItem('notices', 'on');
    const answer = await Notification.requestPermission();
    if (blocked && answer === 'denied') return tell('Notifications are blocked', whereToAllow);
    if (answer !== 'granted') return localStorage.removeItem('notices');      // they have just said no
    await this.subscribe();
  },
  async subscribe() {
    const worker = await navigator.serviceWorker.ready;
    const { endpoint } = await worker.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: fromB64(config.PUSH_PUBLIC_KEY) });
    await client.notify(endpoint);
  },
  async stop() { localStorage.removeItem('notices'); await (await this.held())?.unsubscribe(); await client.notify(null); },
  // The address can change by itself, iPhone sometimes loses it, and it may have just been allowed in the phone's settings. So
  // every time one comes to the app, today's is left where it goes.
  async refresh() {
    if (!this.possible || Notification.permission !== 'granted') return;
    const held = await this.held();
    if (held) localStorage.setItem('notices', 'on');
    if (held) await client.notify(held.endpoint); else if (this.wanted) await this.subscribe();
  },
};
const whereToAllow = isApplePhone ? 'Open Settings, then Notifications, then RemiTalk, and allow them.' : installed ? 'Allow them for RemiTalk in this device’s settings.' : 'Allow them for this site in your browser’s settings.';

// Not with the first message: after a few of them, or the next day.
function timeToRemind() {
  if (!localStorage.getItem('since')) localStorage.setItem('since', Date.now());
  const settled = Number(localStorage.getItem('sent') ?? 0) >= 8 || Date.now() - Number(localStorage.getItem('since')) > 20 * 3_600_000;
  return settled && Date.now() > Number(localStorage.getItem('later') ?? 0);
}
async function refreshList() {
  state.chats = await client.chats();
  bringPictures();
  if (root.classList.contains('two')) root.firstChild.replaceWith(list());
}

// A line that leads somewhere (`to`) or does something. At the end, how things are; under it, never an explanation.
const line = (text, { to, run, end, under, look = '' }) => h('button', { type: 'button', className: `opt ${to ? 'goes' : ''} ${look}`, onclick: to ? () => go(to) : run }, h('span', {}, text, under && h('small', {}, under)), end);
const lines = (...all) => h('div', { className: 'opts' }, all);
const heading = (text) => h('h2', { className: 'heading' }, text);
// Someone in a list, to do something with.
const someone = (who, onclick) => h('button', { type: 'button', className: 'row', onclick }, face(who), h('span', {}, chip(who)), h('span'), h('span', { className: 'last' }, h('span', {}, `~${who.person.handle}`)));
function inner(chinese, english, content) {
  const body = h('div', { className: 'scroll dots' });
  content().then((parts) => fill(body, parts), (error) => body.replaceChildren(h('p', { className: 'empty wrong' }, plain(error))));
  return win(topBack(chinese, english, { name: 'settings' }), body);
}
function lastUsed(date) {
  if (!date) return '';
  const at = new Date(`${date}T12:00`);
  const days = Math.round((new Date().setHours(12, 0, 0, 0) - at) / 86_400_000);
  if (days < 2) return `Last active ${days < 1 ? 'today' : 'yesterday'}`;
  return `Last active on ${at.toLocaleDateString('en', days < 7 ? { weekday: 'long' } : { month: 'long', day: 'numeric', ...(at.getFullYear() !== new Date().getFullYear() && { year: 'numeric' }) })}`;
}

const views = {
  find() {
    const [results, wrong] = [h('div', { className: 'scroll dots' }), problem()];
    const typed = h('input', { className: 'field', placeholder: 'Search', autocomplete: 'off', autocapitalize: 'none', spellcheck: false, enterKeyHint: 'search', 'aria-label': 'Search' });
    const line = (who) => someone(who, act(async () => go({ name: 'chat', with: (await client.find(who.person.handle)).person.sub }), wrong));
    const note = (...words) => h('div', { className: 'empty' }, ...words);
    let turn = 0;
    async function look() {
      const mine = ++turn;
      const text = typed.value.trim().replace(/^~/, '').toLowerCase();
      wrong.replaceChildren();
      if (text.length < 2) return results.replaceChildren();
      const found = await client.search(text).catch((error) => { wrong.replaceChildren(plain(error)); });
      if (mine !== turn || !found) return;
      const invite = button('Copy invite link', () => copy(location.origin, invite), { className: 'btn big' });
      fill(results, found.length ? found.map(line) : note(h('span', {}, `No results for “${text}”`), invite));
    }
    let pause;
    typed.addEventListener('input', () => { clearTimeout(pause); pause = setTimeout(look, 150); });
    typed.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.isComposing) { const rows = results.querySelectorAll('.row'); if (rows.length === 1) rows[0].click(); } });
    const view = win(topBack('搜索', 'New message'), h('div', { className: 'write' }, typed), wrong, results);
    view.addEventListener('shown', () => typed.focus());
    return view;
  },

  chat({ with: sub }) { return chatView(sub); },

  profile({ with: sub }) {
    const body = h('div', { className: 'scroll dots' });
    Promise.all([client.person(sub), client.blocked()]).then(([who, all]) => {
      const [name, blocked] = [nameOf(who), all.some((b) => b.sub === sub)];
      const block = async () => { await client.block(sub, !blocked); await refreshList(); draw(); };
      fill(body,
        h('div', { className: 'portrait' }, face(who, 'large'), chip(who), h('span', { className: 'handle' }, `~${who.person.handle}`), who.profile?.bio && h('p', {}, who.profile.bio),
          !who.person.gone && h('a', { className: 'link', href: `https://www.remilia.net/~${encodeURIComponent(who.person.handle)}`, target: '_blank', rel: 'noopener noreferrer' }, 'View on RemiliaNET')),
        lines(
          line('Safety code', { run: act(async () => tell('Safety code', h('p', { className: 'code' }, (await client.safetyCode(sub)).replace(/((?:\d+ ){3}\d+) /g, '$1\n')), `If ${name} sees the same code, only the two of you can read this chat.`)) }),
          line('Export chat', { run: () => ask('Export this chat?', 'Anyone who has the file can read it.', 'Export', () => exportChats([sub]), '') })),
        lines(
          blocked ? line('Unblock', { run: act(block) }) : line('Block', { look: 'danger', run: () => ask(`Block ${name}?`, 'You won’t get their messages, and they won’t know.', 'Block', block) }),
          line('Delete chat', { look: 'danger', run: () => ask('Delete this chat?', `${name} will still have it.`, 'Delete', async () => { await client.hide(sub); await refreshList(); go({ name: 'list' }); }) })));
    }, (error) => body.replaceChildren(h('p', { className: 'empty wrong' }, plain(error))));
    return win(topBack('资料', 'Profile', { name: 'chat', with: sub }), body);
  },

  settings() {
    const end = Object.fromEntries(['requests', 'devices', 'backup', 'blocked'].map((name) => [name, h('span', { className: 'now' })]));
    // It moves at once, and goes back if it could not be done.
    const flip = async () => { const on = bell.ariaChecked !== 'true'; bell.ariaChecked = String(on); try { await (on ? notices.start() : notices.stop()); } finally { await state.ring(); } };
    const bell = line('Notifications', { end: h('i', { className: 'switch' }, h('i')), run: act(flip) });
    state.ring = async () => { bell.ariaChecked = String(await notices.on()); };
    bell.role = 'switch';
    bell.ariaChecked = 'false';
    let saved;
    const newKey = async () => showBackup(await client.addBackupKey());
    const body = h('div', { className: 'scroll dots' },
      h('div', { className: 'group' }, me()),
      client.me.owner && lines(line('Requests', { to: { name: 'requests' }, end: end.requests })),
      lines(notices.possible && bell, line('Devices', { to: { name: 'devices' }, end: end.devices }),
        line('Backup key', { end: end.backup, run: (event) => (saved ? ask('Replace your backup key?', 'The old one will stop working.', 'Replace', newKey, '') : act(newKey)(event)) }),
        line('Blocked', { to: { name: 'blocked' }, end: end.blocked })),
      lines(line('Export chats', { run: () => ask('Export all your chats?', 'Anyone who has the file can read them.', 'Export', () => exportChats(state.chats.map((c) => c.with)), '') }),
        h('a', { className: 'opt goes', href: 'https://github.com/mnrrxyz/remitalk#readme', target: '_blank', rel: 'noopener noreferrer' }, h('span', {}, 'About RemiTalk'))),
      lines(
        line('Log out', { run: () => ask('Log out?', 'You’ll need your passkey or your backup key to read your messages here again.', 'Log out', async () => { await client.logOut(); state.view = { name: 'list' }; show(); }) }),
        line('Delete account', { look: 'danger', run: () => ask('Delete your account?', 'This can’t be undone. The people you wrote to will still have those chats.', 'Delete', async () => { await client.leave(); state.view = { name: 'list' }; show(); }) })));
    const say = (where, what) => what().then((text) => where.replaceChildren(text), () => {});
    if (client.me.owner) say(end.requests, async () => String((await client.ask('requests')).filter((r) => r.status === 'asked').length || ''));
    if (notices.possible) state.ring().catch(() => {});
    say(end.devices, async () => String((await client.devices()).length));
    say(end.backup, async () => ((saved = (await client.ways()).includes('backup')) ? 'Saved' : 'None'));
    say(end.blocked, async () => String((await client.blocked()).length || 'None'));
    return win(topBack('设置', 'Settings'), body);
  },

  devices() {
    return inner('设备', 'Devices', async () => {
      const [mine, ...others] = await client.devices();
      return [
        heading('This device'),
        lines(h('div', { className: 'opt' }, h('span', {}, mine.name)),
          others.length > 0 && line('Log out all other devices', { look: 'danger', run: () => ask('Log out all other devices?', '', 'Log out', async () => { await client.forgetOthers(); draw(); }) })),
        others.length > 0 && [heading('Other devices'), lines(others.map((d) => line(d.name || 'Unknown device', { look: 'goes', under: d.name && lastUsed(d.day),
          run: () => ask(d.name ? `Log out ${d.name}?` : 'Log out this device?', d.name ? '' : 'If you don’t recognize it, someone else may be in your account.', 'Log out', async () => { await client.forget(d.id); draw(); }) })))],
      ];
    });
  },

  blocked() {
    return inner('黑名单', 'Blocked', async () => {
      const all = await client.blocked();
      if (!all.length) return h('div', { className: 'empty' }, 'No one is blocked');
      return all.map(({ sub }) => client.people.get(sub)).map((who) => someone(who, () => ask(`Unblock ${nameOf(who)}?`, '', 'Unblock', async () => { await client.block(who.person.sub, false); await refreshList(); draw(); }, '')));
    });
  },

  requests() {
    return inner('请求', 'Requests', async () => {
      const all = await client.ask('requests');
      const those = (status) => all.filter((r) => r.status === status);
      const letIn = (r) => async () => { await client.ask('approve', { sub: r.sub }); draw(); };
      const part = (title, list, make) => list.length > 0 && [heading(title), lines(list.map(make))];
      if (!all.length) return h('div', { className: 'empty' }, 'No requests');
      return [
        part('Waiting', those('asked'), (r) => h('div', { className: 'opt' }, h('span', {}, `~${r.handle}`, h('small', {}, when(r.at))), button('Approve', act(letIn(r))))),
        part('Members', those('in'), (r) => line(`~${r.handle}`, { look: 'goes', run: () => ask(`Remove ~${r.handle}?`, 'They’ll keep their chats, but won’t be able to write.', 'Remove', async () => { await client.ask('remove', { sub: r.sub }); draw(); }) })),
        part('Removed', those('removed'), (r) => line(`~${r.handle}`, { look: 'goes', run: () => ask(`Let ~${r.handle} back in?`, '', 'Let in', letIn(r), '') })),
      ];
    });
  },
};

async function exportChats(subs) {
  const parts = [];
  for (const sub of subs) {
    const [who, all] = [await client.person(sub), await client.everything(sub)];
    parts.push(`~${who.person.handle}\n${all.map((m) => `${m.when ? new Date(m.when).toISOString() : 'no time'}  ${m.from === client.me.sub ? 'you' : `~${who.person.handle}`}: ${gist(m)}`).join('\n')}`);
  }
  save(`remitalk-${new Date().toISOString().slice(0, 10)}.txt`, parts.join('\n\n'));
}

// --- the menu of a message: right click, or press and hold
let closeMenu = () => {};
function openMenu(bubble, at, items, byTouch) {
  closeMenu();
  const menu = h('div', { className: 'menu', role: 'menu', onmousedown: (e) => e.preventDefault() }, items);
  bubble.classList.add('held');
  document.body.append(menu);
  const [w, height, edge] = [menu.offsetWidth, menu.offsetHeight, 8];
  menu.style.left = `${Math.max(edge, Math.min(at.x, innerWidth - w - edge))}px`;
  menu.style.top = `${at.y + height + edge > innerHeight ? Math.max(edge, at.y - height) : at.y}px`;
  const away = (e) => { if (!menu.contains(e.target)) { e.preventDefault(); e.stopPropagation(); closeMenu(); } };
  const keys = (e) => {
    const all = [...menu.children];
    const step = { ArrowDown: 1, ArrowUp: -1 }[e.key];
    if (e.key === 'Escape' || e.key === 'Tab') { e.preventDefault(); closeMenu(); } else if (step) { e.preventDefault(); all.at((all.indexOf(document.activeElement) + step) % all.length).focus(); }
  };
  const before = document.activeElement;
  const gone = new AbortController();
  closeMenu = () => { gone.abort(); menu.remove(); bubble.classList.remove('held'); closeMenu = () => {}; before?.focus?.({ preventScroll: true }); };
  addEventListener('pointerdown', away, { capture: true, signal: gone.signal });
  addEventListener('keydown', keys, { capture: true, signal: gone.signal });
  for (const type of ['resize', 'blur', 'popstate', 'wheel']) addEventListener(type, () => closeMenu(), { signal: gone.signal });
  if (!byTouch) menu.firstChild.focus({ preventScroll: true });      // with a finger, moving the focus would close the keyboard
}
const HOLD = 420;
function holdable(bubble, items) {
  let timer;
  let from;
  const stop = () => clearTimeout(timer);
  bubble.addEventListener('contextmenu', (e) => {
    if (getSelection().toString() && e.pointerType === 'mouse') return;      // with text selected, the browser's own menu
    e.preventDefault();
    stop();
    if (!bubble.classList.contains('held')) openMenu(bubble, e.clientX || e.clientY ? { x: e.clientX, y: e.clientY } : bubble.getBoundingClientRect(), items(), e.pointerType === 'touch');
  });
  // iPhone does not turn a long press into a right click.
  bubble.addEventListener('touchstart', (e) => {
    if (e.touches.length > 1) return stop();
    from = { x: e.touches[0].clientX, y: e.touches[0].clientY };
    timer = setTimeout(() => { navigator.vibrate?.(8); openMenu(bubble, from, items(), true); }, HOLD);
  }, { passive: true });
  bubble.addEventListener('touchmove', (e) => { if (Math.hypot(e.touches[0].clientX - from.x, e.touches[0].clientY - from.y) > 9) stop(); }, { passive: true });
  bubble.addEventListener('touchend', (e) => { stop(); if (bubble.classList.contains('held')) e.preventDefault(); });
  bubble.addEventListener('touchcancel', stop);
  return bubble;
}

// --- a conversation
function chatView(sub) {
  const talk = h('div', { className: 'scroll dots talk', id: 'talk' });
  const head = h('button', { type: 'button', className: 'who', onclick: () => go({ name: 'profile', with: sub }) });
  const input = h('textarea', { className: 'field', rows: 1, placeholder: 'Message', maxLength: 4000, 'aria-label': 'Message' });
  const sendIt = button('Send', () => write());
  const foot = h('div', { className: 'write' }, input, sendIt);
  const shut = h('p', { className: 'shut', hidden: true });
  const here = { sub, who: null, messages: [], waiting: [], more: false, newFrom: null };
  state.chat = here;

  function paint(stay) {
    closeMenu();
    const [height, at] = [talk.scrollHeight, talk.scrollTop];
    const [parts, mine] = [[], client.me.sub];
    const all = [...here.messages, ...here.waiting];
    let previous;
    all.forEach((m, i) => {
      if (m.when && (!previous?.when || day(previous.when) !== day(m.when))) parts.push(h('div', { className: 'cut' }, day(m.when)));
      if (previous?.theirKey && m.theirKey && previous.theirKey !== m.theirKey) parts.push(h('div', { className: 'told' }, `${nameOf(here.who)}’s safety code changed`));
      if (m.id === here.newFrom) parts.push(h('div', { className: 'cut new' }, 'New'));
      if (m.missing) parts.push(h('div', { className: 'told' }, 'A message is missing'));
      const [own, next] = [m.from === mine, all[i + 1]];
      parts.push(h('div', { className: `said ${own ? 'mine' : ''} ${previous?.from !== m.from ? 'first' : ''}`, hue: own ? here.hue : undefined },
        m.deleted ? h('div', { className: 'bubble gone' }, gist(m))
          : holdable(h('div', { className: 'bubble', tabIndex: 0 }, gist(m)), () => real([
            h('button', { type: 'button', role: 'menuitem', onclick: () => { navigator.clipboard.writeText(m.content.text); closeMenu(); } }, 'Copy'),
            own && m.seq && h('button', { type: 'button', role: 'menuitem', className: 'danger', onclick: () => { closeMenu(); ask('Delete this message?', `It will be deleted for you and ${nameOf(here.who)}.`, 'Delete', async () => { await client.erase(sub, m.id); await update(true); refreshList(); }); } }, 'Delete'),
          ]))));
      if (m.failed) {
        parts.push(h('div', { className: 'under mine' }, h('button', { type: 'button', className: 'wrong', onclick: () => deliver(m) }, 'Not sent · Retry')));
        if (m.reason) parts.push(h('div', { className: 'told wrong' }, m.reason));
      } else if (m.when && (!next || next.from !== m.from || clock(next.when) !== clock(m.when))) parts.push(h('div', { className: `under ${own ? 'mine' : ''}` }, h('time', {}, clock(m.when))));
      previous = m;
    });
    const last = previous?.theirKey;
    if (last && here.who?.person.keys.has(here.who.person.keyId) && last !== here.who.person.keyId && !here.who.person.gone) parts.push(h('div', { className: 'told' }, `${nameOf(here.who)}’s safety code changed`));
    if (here.who && !here.who.person.settled && !here.waiting.some((m) => m.failed) && !here.who.person.keys.has(here.who.person.keyId)) parts.push(h('div', { className: 'told' }, 'Waiting for RemiliaNET. Some messages may not show yet.'));
    talk.replaceChildren(...parts);
    if (stay === 'top') talk.scrollTop = at + talk.scrollHeight - height;
    else if (stay && height - at - talk.clientHeight > 80) talk.scrollTop = at;
    else talk.scrollTop = talk.scrollHeight;
  }
  // What the app has of this conversation now, in order. Whatever was waiting and arrived stops waiting.
  async function update(stay, past) {
    const { messages, more } = past ?? await client.history(sub);
    Object.assign(here, { messages, more, waiting: here.waiting.filter((w) => !messages.some((m) => m.once === w.id)) });
    paint(stay);
  }
  async function deliver(m) {
    m.failed = false;
    paint();
    try { await client.send(sub, m.content.text, m.id); localStorage.setItem('sent', Number(localStorage.getItem('sent') ?? 0) + 1); } catch (error) { m.failed = true; m.reason = /connection/i.test(error.message) ? null : plain(error); }
    await update().catch(() => paint());
    refreshList();
  }
  function write() {
    const text = input.value.trim();
    if (!text) return;
    input.value = '';
    grow();
    input.focus();
    here.newFrom = null;
    const m = { id: toB64(random(16)), from: client.me.sub, when: Date.now(), content: { type: 'text', text } };
    here.waiting.push(m);
    deliver(m);
  }
  const grow = () => { input.style.height = 'auto'; input.style.height = `${input.scrollHeight + 3}px`; };
  input.addEventListener('input', grow);
  input.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing && matchMedia('(pointer: fine)').matches) { e.preventDefault(); write(); } });

  // When the keyboard comes and goes, whoever was reading the end keeps reading the end.
  let atEnd = true;
  let tall;
  // If the keyboard has just taken its part, this is not someone scrolling: what is below handles it.
  talk.addEventListener('scroll', () => { if (talk.clientHeight === tall) atEnd = talk.scrollHeight - talk.scrollTop - tall < 40; }, { passive: true });
  new ResizeObserver(() => { tall = talk.clientHeight; if (atEnd) talk.scrollTop = talk.scrollHeight; }).observe(talk);

  const seen = () => { if (here.messages.length && !document.hidden) client.seen(sub).then(refreshList, () => {}); };
  async function load() {
    try {
      const [who, past] = [await client.person(sub), await client.history(sub)];
      here.who = who;
      here.hue ??= client.me.profile?.hue ?? 230;
      here.newFrom ??= past.newFrom;
      head.replaceChildren(face(who, 'small'), h('span', {}, chip(who), h('span', { className: 'handle' }, `~${who.person.handle}`)));
      const why = client.me.status !== 'in' ? 'You can’t send messages any more' : past.blocked ? `You blocked ${nameOf(who)}` : who.person.gone ? `${nameOf(who)} left RemiTalk` : null;
      fill(shut, why, past.blocked && client.me.status === 'in' && button('Unblock', act(async () => { await client.block(sub, false); await load(); refreshList(); })));
      [foot.hidden, shut.hidden] = [!!why, !why];
      await update(false, past);
      seen();
    } catch (error) { talk.replaceChildren(h('p', { className: 'empty wrong' }, plain(error))); }
  }
  talk.addEventListener('scroll', async () => {
    if (talk.scrollTop > 60 || !here.more) return;
    here.more = false;
    await update('top', await client.older(sub));
  });
  Object.assign(here, { paint, update, load, seen });
  const view = win(h('header', { className: 'bar back chat' }, back(), head), offline(), talk, foot, shut);
  view.addEventListener('shown', () => { load(); if (matchMedia('(pointer: fine)').matches) input.focus(); });
  return view;
}

// --- what happens by itself
const inChat = (sub) => (state.view.name === 'chat' && state.chat?.sub === sub ? state.chat : null);
client.addEventListener('message', async ({ detail }) => {
  const chat = inChat(detail.with);
  if (!chat) return refreshList();
  await chat.update(detail.message.deleted || detail.message.from !== client.me.sub);
  chat.seen();
});
client.addEventListener('seen', refreshList);
client.addEventListener('key', ({ detail }) => { inChat(detail.with)?.load(); refreshList(); });
client.addEventListener('request', () => { if (state.view.name === 'requests') draw(); });
client.addEventListener('status', () => show());
client.addEventListener('line', async ({ detail }) => {
  const returned = detail.up && !state.up;
  state.up = detail.up;
  document.querySelectorAll('.offline').forEach((o) => { o.hidden = state.up; });
  if (!returned) return;
  if (await client.where() !== 'ready') return show();
  looking();
  await refreshList();
  const chat = state.view.name === 'chat' && state.chat;
  if (chat) { await chat.load(); chat.waiting.filter((m) => m.failed).forEach((m) => client.send(chat.sub, m.content.text, m.id).then(() => chat.update(), () => {})); }
});
// The server sends pushes only to devices that are not being looked at.
const looking = () => client.watching(!document.hidden).catch(() => {});
addEventListener('visibilitychange', () => {
  looking();
  if (document.hidden) return;
  inChat(state.view.with)?.seen();
  if (!client.account) return;
  checkName();
  notices.refresh().catch(() => {}).then(() => state.ring?.()).catch(() => {});
});

if ('serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js').catch(() => {});
const params = new URLSearchParams(location.search);
history.replaceState({ name: 'list' }, '', '/');        // the login code does not stay in the address or the history
try {
  await client.start();
  if (params.has('state')) await client.finishLogin(params);
} catch (error) { state.wrong = plain(error); }
await show().catch((error) => { state.wrong = plain(error); doors.login(); });
