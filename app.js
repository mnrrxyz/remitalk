// The screens. What people write is only ever set as text, never as HTML.
import * as config from './config.js';
import { fromB64, random, toB64 } from './bytes.js';
import { Client } from './client.js';
import { REACTIONS } from './order.js';
import { brings, LARGEST, nameOf as fileName, ONE, pack, packWith } from './files.js';
import { littleOf, shrink, sizeOf } from './photos.js';
import { store } from './store.js';
import { versionOf } from './version.js';
import { isName, looksSigned, SEATS } from './seats.js';
import { canSqueeze, squeeze } from './video.js';
import { canRecord, isWebm, record, soundOnly, spoken } from './voice.js';
import { fits, flatten, partOf, placesOf, wordsOf } from './find.js';
import { nameBefore, namesIn, partsOf, plainOf, pokeIn, typedOf } from './words.js';

const agent = navigator.userAgent;
const isApplePhone = /iPhone|iPad|iPod/.test(agent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const installed = matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
const wide = matchMedia('(min-width: 760px) and (min-device-width: 500px)');      // a phone on its side is still a phone. An iPhone cannot be asked not to turn
const system = /iPhone|iPod/.test(agent) ? 'iPhone' : isApplePhone ? 'iPad' : /Android/.test(agent) ? 'Android' : /Mac/.test(agent) ? 'Mac' : /Windows/.test(agent) ? 'Windows' : /Linux/.test(agent) ? 'Linux' : 'a computer';
const browser = [['Edg', 'Edge'], ['Firefox', 'Firefox'], ['FxiOS', 'Firefox'], ['Chrome', 'Chrome'], ['CriOS', 'Chrome'], ['Safari', 'Safari']].find(([mark]) => agent.includes(mark))?.[1] ?? 'Browser';

const client = new Client({ config, store, origin: location.origin, deviceName: installed ? `${system}, RemiTalk app` : `${browser} on ${system}` });
const root = document.querySelector('#app');
const state = { view: { name: 'list' }, chats: [], up: true, ways: ['passkey', 'backup'], waiting: new Map(), show: 'all', stays: null, typing: new Map(), asides: new Map() };

// The part of the page that can be seen. With the keyboard up, iPhone keeps the page as tall as before; so the app is made as tall as what
// is left. If the page was pushed up to show the field, it is also put where it can be seen.
let still = false;
let whole = { width: 0, height: 0 };      // without a keyboard. Some iPhones make the page shorter with it, and some do not
function fitScreen() {
  const { height, offsetTop } = visualViewport;
  const { clientWidth, clientHeight } = document.documentElement;
  whole = { width: clientWidth, height: Math.max(clientHeight, whole.width === clientWidth ? whole.height : 0) };
  const typing = whole.height - height > 120;
  const down = sunk ? scrollY : typing ? offsetTop : 0;
  if (still) return root.style.setProperty('--down', `${down}px`);      // still to the eye: the page itself may move
  const turned = typing !== root.classList.contains('typing');
  root.style.setProperty('--down', `${down}px`);      // some iPhones forget to put it back to 0
  root.classList.toggle('typing', typing);
  if (turned && (sunk || offsetTop < 60) && isApplePhone && !wide.matches && root.classList.contains('two')) followKeyboard(height);
  else if (following) following.to = height;
  else root.style.setProperty('--tall', `${height}px`);
  settle();
}
for (const type of ['resize', 'scroll']) visualViewport.addEventListener(type, fitScreen);
// While there is a keyboard, and once all is quiet, the page is further down by as much as the keyboard takes, and the app with it, in the same
// frame: that is not seen. It is for openMenuOf. The app is tied to the page and not to the screen, because iPhone moves what is tied to the
// screen when the keyboard goes. If iPhone moves the page by itself, as it does when the emojis make the keyboard taller, the app goes along.
let sunk = 0;
let quiet;
function sinkPage(by) {
  if (sunk === by && scrollY === by) return;      // turning an iPhone leaves the page out of place, and then touches land somewhere else
  sunk = by;
  document.body.style.height = by ? `${whole.height + by}px` : '';
  root.classList.toggle('sunk', by > 0);
  scrollTo(0, by);
  root.style.setProperty('--down', `${by}px`);
}
function settle() {
  clearTimeout(quiet);
  if (!isApplePhone || following || still || opening) return;
  if (!root.classList.contains('typing')) return sinkPage(0);
  if (document.activeElement?.closest('.write')) quiet = setTimeout(() => sinkPage(Math.round(whole.height - visualViewport.height)), 120);
}
// iPhone moves the keyboard little by little, but says at once how much is left. So the app gets there little by little too: who one talks to
// stays where it is, and what is below goes with the keyboard. It is the height that changes, every frame, and not
// each part by itself: iPhone does not begin to move all of them in the same frame. The curve is that of the keyboard, a spring that does not
// bounce, taken from a video; when the page gets to know, it has been going for some 30 ms.
let following = null;
function followKeyboard(to) {
  const mine = following = { to, from: root.getBoundingClientRect().height };
  const step = (now) => {
    if (following !== mine) return;
    mine.at ??= now;
    const x = 23.5 * (now - mine.at + 30) / 1000;
    const left = (1 + x) * Math.exp(-x);
    if (left < .003) following = null;
    root.style.setProperty('--tall', `${mine.to + (following ? left * (mine.from - mine.to) : 0)}px`);
    if (following) requestAnimationFrame(step); else settle();
  };
  requestAnimationFrame(step);
}
// To show the field, iPhone would push the whole page up, and who one talks to with it. It does not if it is asked not to when the field gets
// the focus; so it gets it from here, and not by itself. Measured on iOS 27.2: without `preventDefault` it pushes it all the same.
function focusStill(field) {
  field.addEventListener('mousedown', (event) => {
    if (!isApplePhone || document.activeElement === field) return;
    event.preventDefault();
    field.focus({ preventScroll: true });
  });
  return field;
}
const screenIs = (kind) => { sinkPage(0); root.className = kind; still = false; following = null; fitScreen(); };
// iPhone puts its menu for choosing files where the finger was, or next to `picker`, and takes the keyboard away as soon as the menu is there:
// it would be left floating, or over an empty space. So the keyboard goes first, and the bar with it. The menu takes iPhone some
// 100 ms to begin to show, and it goes by where things are going to be: it is asked for on the way, to be there when the bar gets down.
// Where the finger was is for iPhone a point of the page, and not of the screen, and it has to be where the clip ends up: see sinkPage. When the
// page goes back to its place, that point is as much lower as the bar.
let opening = false;
async function openMenuOf(picker) {
  if (opening) return;
  if (!root.classList.contains('typing')) return picker.click();
  // If the page is not there yet, the menu would be left floating: better not to move.
  if (!sunk || Math.abs(whole.height - visualViewport.height - scrollY) > 2) { stayFor(picker); return picker.click(); }
  opening = true;
  document.activeElement?.blur();
  const from = performance.now();
  do await new Promise((ok) => setTimeout(ok, 16)); while (root.classList.contains('typing') && performance.now() - from < 1200);
  sinkPage(0);
  await new Promise((ok) => setTimeout(ok, 50));
  opening = false;
  // Safari takes a late `click()` for one that nobody asked for; `showPicker()` is good for some seconds after the finger.
  try { if (picker.isConnected) { picker.showPicker(); choosing = true; } } catch { }
}
// The other way: all stays where it is until something is chosen, or nothing is, and then it goes down gently.
function stayFor(picker) {
  still = true;
  const over = new AbortController();
  const end = () => {
    over.abort();
    if (!still) return;
    still = false;
    if (!isApplePhone) root.classList.add('easing');
    fitScreen();
    setTimeout(() => root.classList.remove('easing'), 320);
  };
  for (const type of ['change', 'cancel']) picker.addEventListener(type, end, { signal: over.signal });
  for (const type of ['pointerdown', 'focusin']) document.addEventListener(type, end, { capture: true, signal: over.signal });      // whoever is touching the page has no menu on top
}

// --- building blocks
function h(tag, props = {}, ...children) {
  const element = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (value === undefined || value === null || value === false && key !== 'spellcheck') continue;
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
// What is worth feeling under the finger: a choice in a menu, a switch, a poke, a new friend. Not what is done all the time.
// Android vibrates whenever it is asked. iPhone only when a finger is lifted off one of its own switches, so there is one on top, that
// nobody sees. It takes a finger that slid away for a tap: that one does not go through. If one day it does not vibrate, the rest works.
const buzz = (ms) => navigator.vibrate?.(ms);
const hasSwitch = isApplePhone && 'switch' in HTMLInputElement.prototype;
function felt(control) {
  control.addEventListener('click', () => buzz(12));
  if (!hasSwitch) return control;
  let from;
  let slid = false;
  const at = (e) => ({ x: e.touches[0].clientX, y: e.touches[0].clientY });
  const over = h('input', { type: 'checkbox', className: 'over', tabIndex: -1, 'aria-hidden': 'true' });
  over.switch = true;
  over.addEventListener('touchstart', (e) => { from = at(e); slid = false; }, { passive: true });
  over.addEventListener('touchmove', (e) => { const now = at(e); slid ||= Math.hypot(now.x - from.x, now.y - from.y) > 9; }, { passive: true });
  over.addEventListener('click', (e) => { if (slid) e.stopPropagation(); slid = false; });
  control.classList.add('felt');
  control.append(over);
  return control;
}
// RemiliaNET's own button, as its guide asks: docs.remilia.net/brand/login-button. The label and the mark stay as shipped.
const loginButton = (onclick, size = 'remilia-login--block remilia-login--logo-center') => h('button', { type: 'button', className: `remilia-login remilia-login--spin ${size}`, onclick },
  h('img', { className: 'remilia-login__mark', src: '/brand/mark/remilianet-mark.svg', alt: '' }), h('span', { className: 'remilia-login__label' }, 'Log in with RemiliaNET'));
function icon(...paths) {
  const [svg, ...lines] = ['svg', ...paths].map((d, i) => { const e = document.createElementNS('http://www.w3.org/2000/svg', i ? 'path' : 'svg'); e.setAttribute(i ? 'd' : 'viewBox', i ? d : '0 0 24 24'); return e; });
  svg.append(...lines);
  svg.setAttribute('aria-hidden', 'true');
  return svg;
}
const title = (chinese, english) => h('h1', {}, h('i', { lang: 'zh' }, chinese), ' ', english);
// While there is no line to the server this takes the place of something in the bar, so that nothing under it moves.
const orConnecting = (usual) => [h('span', { className: 'online', hidden: !state.up }, usual), h('span', { className: 'offline', hidden: state.up, role: 'status' }, 'Connecting…')];
const back = (to) => button(icon('M15.25 5.5 8.75 12l6.5 6.5'), (event) => { event.currentTarget.disabled = true; up(to ?? { name: 'list' }); }, { className: 'btn icon', 'aria-label': 'Back' });
const top = (chinese, english, ...end) => h('header', { className: 'bar' }, title(chinese, english), end.length > 0 && h('span', { className: 'end' }, end));
const topBack = (chinese, english, to) => h('header', { className: 'bar back' }, back(to), title(chinese, english));
// A field as tall as what is written in it.
const fit = (field) => { field.style.height = 'auto'; field.style.height = `${field.scrollHeight + field.offsetHeight - field.clientHeight}px`; };
const win = (...children) => h('section', { className: 'win' }, ...children);
// Anyone can call themselves anything. A name that looks like a handle would pass for someone else's: whoever has one is called by their own.
const nameOf = ({ profile, person }) => (profile?.name && !looksSigned(profile.name) ? profile.name : `~${person?.handle ?? '…'}`);
function face({ profile, person }, size = '') {
  const hue = profile?.hue ?? 0;
  if (!profile?.picture) return h('span', { className: `face ${size}`, hue, 'aria-hidden': 'true' }, (person?.handle ?? '?')[0].toUpperCase());
  return h('img', { className: `face ${size}`, hue, src: profile.picture, alt: '', referrerPolicy: 'no-referrer', onerror: (e) => e.target.replaceWith(face({ person: person ?? profile }, size)) });
}
// --- groups. `with` of a group is its own id, and never someone's. What a chat has in the place of the handle tells one from the other: a
// person's begins with ~ and RemiliaNET signs it, and the name of a group cannot begin like that.
const isGroup = (id) => String(id ?? '').startsWith('g:');
const isNote = (m) => m?.content?.type === 'note';
const isMe = (sub) => sub === client.me.sub;
const someoneCalled = (sub) => client.people.get(sub) ?? { person: { handle: sub } };
// In a group, where names go without the handle, neither does a name that is also someone else's say who it is.
const plainly = (name) => name.normalize('NFKC').replace(/[\s\p{DI}]/gu, '').toLowerCase();
function called(sub, first) {
  if (isMe(sub)) return first ? 'You' : 'you';
  const [who, name] = [someoneCalled(sub), plainly(nameOf(someoneCalled(sub)))];
  const others = [...client.people.values()].filter(({ person }) => person.sub !== sub && !person.gone);
  return !name || [{ person: client.me, profile: client.me.profile }, ...others].some((one) => [nameOf(one), one.person.handle ?? ''].some((s) => plainly(s) === name)) ? handleOf(sub) : nameOf(who);
}
const handleOf = (sub) => `~${someoneCalled(sub).person.handle}`;
const listed = (names) => (names.length < 2 ? names.join('') : `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`);
const calledAll = (subs, more = 0, name = called) => listed(more ? [...subs.slice(0, 2).map((s) => name(s)), `${subs.length - 2 + more} others`] : subs.map((s) => name(s)));
// Whoever was added and has not come in yet does not count.
const inside = (group) => group.members.filter((m) => !m.invited).length;
const howMany = (group) => `${inside(group)} member${inside(group) === 1 ? '' : 's'}`;
// Without a photo, those of up to four of its people, without one's own.
function groupFace({ photo, members }, size = '') {
  if (photo) return h('img', { className: `face ${size}`, src: photo, alt: '' });
  const some = members.filter((m) => !isMe(m.sub)).slice(0, 4).map((m) => someoneCalled(m.sub));
  if (!some.length) return h('span', { className: `face ${size}`, 'aria-hidden': 'true' }, icon(...GROUP));
  return h('span', { className: `face mosaic of${some.length} ${size}`, 'aria-hidden': 'true' }, some.map((who) => face(who)));
}
const PLUS = ['M12 5v14', 'M5 12h14'];
const GROUP = ['M9 11.5a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7', 'M2.5 19.5c0-3.6 2.8-5.5 6.5-5.5s6.5 1.9 6.5 5.5', 'M16 4.9a3.5 3.5 0 0 1 0 6.2', 'M18 14.4c2.2.7 3.5 2.4 3.5 5.1'];
const looks = (c, size) => (c.group ? groupFace(c.group, size) : face(c, size));
const chatName = (c) => (c.group ? c.group.name : nameOf(c));
const groupChip = (group) => h('span', { className: 'chip plain' }, group.name);
// Who a chat is with, or which group it is, for its bar. `barOf`: what is known already, so that it is there from the beginning.
const headOf = ({ group, ...who }) => (group ? [groupFace(group, 'small'), h('span', {}, groupChip(group), h('span', { className: 'handle' }, orConnecting(orTyping(group.id, howMany(group)))))]
  : [face(who, 'small'), h('span', {}, chip(who), h('span', { className: 'handle' }, orConnecting(orTyping(who.person.sub, `~${who.person.handle}`))))]);
function barOf(sub) {
  const known = state.chats.find((c) => c.with === sub) ?? client.people.get(sub);
  return !known ? [] : known.group?.status === 'invited' ? title('邀请', 'Invitation') : headOf(known);
}
// Who is writing, in the place of something else: the handle, how many there are, or the last message. `state.typing`: each chat, and in it each
// person, with the clock that takes them out if nothing more is heard.
function typingIn(id) {
  const who = [...state.typing.get(id)?.keys() ?? []];
  return !who.length ? null : !isGroup(id) ? 'typing' : who.length > 1 ? `${who.length} people are typing` : `${called(who[0], true)} is typing`;
}
const typingNow = (words) => (words ? [words, h('span', { className: 'going' }, h('i', {}, '.'), h('i', {}, '.'), h('i', {}, '.'))] : []);
const orTyping = (id, usual) => { const words = typingIn(id); return h('span', { className: `swap ${words ? 'on' : ''}`, 'data-typing': id }, h('span', { className: 'usual' }, usual), h('span', { className: 'typed' }, typingNow(words))); };
function showTyping(id) {
  const words = typingIn(id);
  for (const one of document.querySelectorAll('.swap')) {
    if (one.dataset.typing !== id) continue;
    one.classList.toggle('on', !!words);
    const typed = one.lastChild;
    if (words) { if (typed.firstChild?.data !== words) fill(typed, typingNow(words)); } else setTimeout(() => { if (!one.classList.contains('on')) fill(typed); }, 300);      // it goes away with its words
  }
}
function beginTyping(id, from) {
  const all = state.typing.get(id) ?? new Map();
  state.typing.set(id, all);
  clearTimeout(all.get(from));
  all.set(from, setTimeout(() => endTyping(id, from), 6000));
  showTyping(id);
}
function endTyping(id, from) {
  const all = state.typing.get(id);
  if (!all?.has(from)) return;
  clearTimeout(all.get(from));
  all.delete(from);
  showTyping(id);
}
const endAllTyping = () => { for (const [id, all] of state.typing) for (const from of [...all.keys()]) endTyping(id, from); };

// What happened in a group, as a line among the messages.
function told({ content: { what, by, whom: subs = [], more = 0, name } }, as = called) {
  const [who, whom] = [as(by, true), calledAll(subs, more, as)];
  return { created: `${who} created the group`, added: `${who} added ${whom}`, removed: `${who} removed ${whom}`, left: `${who} left`, anew: `${who} started over`, joined: `${who} joined`,
    named: `${who} named the group “${name}”`, photo: `${who} changed the photo`, admin: `${who} made ${whom} the admin` }[what] ?? '';
}

// Pictures come from RemiliaNET. If the app only asked for those of the people in the list of chats, RemiliaNET would learn who
// they are. So it asks for everyone's at once, and keeps them.
const pictures = new Map();
function bringPictures() {
  for (const address of client.pictures()) if (!pictures.has(address)) pictures.set(address, Object.assign(new Image(), { referrerPolicy: 'no-referrer', src: address }));
}
const chip = (who) => (who.profile ? h('span', { className: 'chip', hue: who.profile.hue }, nameOf(who)) : h('span', { className: 'handle' }, `~${who.person?.handle ?? '…'}`));
// How someone is: blocked, invited, admin.
const badge = (word, more = '') => h('span', { className: `state ${more}` }, word);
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
const keyField = (more) => h('input', { className: 'field', placeholder: 'REMITALK-…', autocomplete: 'off', autocapitalize: 'characters', spellcheck: false, 'aria-label': 'Backup key', ...more });
const problem = () => h('p', { className: 'small wrong', role: 'alert' });
// A window on top of everything. Lines say what they do and nothing else: what it means is said here, when it is about to be done.
function open(...children) {
  const shown = h('dialog', { className: 'ask', onclose: () => shown.remove(), onclick: (event) => { if (event.target === shown) shown.remove(); } }, h('div', {}, children));
  document.body.append(shown);
  shown.showModal();
  return () => shown.remove();
}
const shutAll = () => document.querySelectorAll('dialog').forEach((d) => d.remove());
function ask(title, text, action, run, more = 'danger', field, link) {
  const wrong = problem();
  const close = open(h('h2', {}, title), text && h('p', {}, text), field, wrong, h('div', { className: 'two-buttons' }, button('Cancel', () => close()),
    button(action, act(async () => { await run(); close(); }, wrong), { className: `btn ${more}` })), link);
}
// The same, for what takes the passkey. `run` gets what was typed, if it was the backup key.
function askWithKey(title, action, run, text = '') {
  const [passkey, backup] = ['passkey', 'backup'].map((way) => state.ways.includes(way));
  const typed = keyField({ placeholder: 'Backup key', hidden: passkey });
  const instead = passkey && backup && h('button', { type: 'button', className: 'link', onclick: () => { typed.hidden = false; instead.remove(); typed.focus(); } }, 'Use backup key');
  ask(title, text, action, () => run(typed.hidden ? undefined : typed.value), 'danger', typed, instead);
}
function tell(title, ...text) { const close = open(h('h2', {}, title), text.map((t) => (typeof t === 'string' ? h('p', {}, t) : t)), h('div', { className: 'two-buttons' }, button('OK', () => close()))); }
// One of a few. The one in use has a mark.
function choose(title, options, now, pick) {
  const close = open(h('h2', {}, title), h('div', { className: 'choices' }, options.map((o) => h('button', { type: 'button', className: 'opt', role: 'radio', 'aria-checked': String(o === now), onclick: act(async () => { close(); if (o !== now) await pick(o); }) }, h('span', {}, o)))));
}
async function copy(text, b) { await navigator.clipboard.writeText(text); const was = b.textContent; b.style.minWidth = `${b.getBoundingClientRect().width}px`; b.textContent = 'Copied'; setTimeout(() => { b.textContent = was; b.style.minWidth = ''; }, 1500); }
function save(name, what) {
  const link = h('a', { href: URL.createObjectURL(what instanceof Blob ? what : new Blob([what], { type: 'text/plain' })), download: name });
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 10_000);
}

const clock = (at) => new Date(at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: false });
const daysAgo = (at) => Math.round((new Date().setHours(0, 0, 0, 0) - new Date(at).setHours(0, 0, 0, 0)) / 86_400_000);
const written = (at, how) => new Date(at).toLocaleDateString('en', how);
function day(at) {
  const days = daysAgo(at);
  if (days < 7) return days < 1 ? 'Today' : days === 1 ? 'Yesterday' : written(at, { weekday: 'long' });
  return written(at, { month: 'long', day: 'numeric', ...(new Date(at).getFullYear() !== new Date().getFullYear() && { year: 'numeric' }) });
}
function when(at) {
  const days = daysAgo(at);
  return days < 1 ? clock(at) : days === 1 ? 'Yesterday' : days < 7 ? written(at, { weekday: 'short' }) : written(at, { month: 'numeric', day: 'numeric' });
}
const gist = (m, words = plainOf) => (m.deleted ? 'Message deleted' : m.content.type === 'text' ? words(m.content.text) : m.content.type === 'photo' ? `📷 ${words(m.content.text ?? '') || 'Photo'}` : m.content.type === 'video' ? `🎥 ${words(m.content.text ?? '') || 'Video'}` : m.content.type === 'voice' ? `🎤 ${spoken(m.content.seconds)}` : m.content.type === 'file' ? `📎 ${m.content.name}` : 'Update RemiTalk to see this message');

// A text as it is read: see words.js. Always as elements, never as HTML.
// `calls`: whom it names, as whoever wrote it knew them: a ~handle can be someone else's later. Anyone else's is only text.
const worded = (text, calls) => {
  const whose = new Map(calls);
  const named = (words) => namesIn(words).map((one) => {
    const sub = one.name && whose.get(one.name.toLowerCase());
    if (!sub || !isMe(sub) && !client.people.has(sub)) return one.text;
    return isMe(sub) ? h('span', { className: 'mention me' }, one.text) : h('button', { type: 'button', className: 'mention', onclick: () => go({ name: 'profile', with: sub }) }, one.text);
  });
  const made = (parts, code) => parts.map((one) => {
    if (typeof one === 'string') return calls && !code ? named(one) : one;
    const element = h(one.as, one.as === 'a' ? { href: one.to, target: '_blank', rel: 'noopener noreferrer' } : { value: one.value }, made(one.of, code || ['a', 'code', 'pre'].includes(one.as)));
    if (one.as === 'ol') element.style.setProperty('--digits', Math.max(...one.of.map(({ value }) => String(value).length)));      // room for the longest number
    return element;
  });
  return made(partsOf(text));
};

// --- while it opens. The page comes with this already, so that it is seen before the app is here (index.html), and iPhone shows the same picture before
// there is a page. It stays until there is something to see: also without a connection, when nothing says that anyone was logged out.
const isOpening = () => root.matches('.opening');
const isOffline = (error) => /^No connection/.test(error?.message);
const logo = () => h('img', { className: 'logo', src: '/logo.svg', width: 260, height: 146, alt: 'RemiTalk' });
function comingUp(offline) {
  if (!isOpening()) { screenIs(root.matches('.two, .from-two') ? 'alone opening from-two' : 'alone opening'); root.replaceChildren(logo(), h('p', { role: 'status' })); }
  const said = root.querySelector('p');
  said.classList.toggle('now', !!offline);
  said.textContent = offline ? 'No connection. Trying again…' : 'Loading…';
}

// --- getting in. One window, after the one RemiliaNET logs people in with: the bar says where one is, the title what it is about. One blue button on
// each screen, for what there is to do; a silver one for the other way; and small, whatever leads out.
function alone(head, content, withLogo) {
  // Once iPhone has painted what is behind the clock like the bar of the list, it stays so until the page is loaded again. So the background begins there.
  const inside = root.matches('.two, .from-two');
  screenIs(inside ? 'alone from-two' : 'alone');
  root.replaceChildren(...real([withLogo && logo(), win(head, content, h('footer', {}, 'RemiTalk, unofficial app'))]));
}
const words = (...children) => h('div', { className: 'words' }, ...children);
const says = (text) => h('h2', {}, text);
const blue = (text, onclick) => button(text, onclick, { className: 'btn big blue' });
const silver = (text, onclick) => button(text, onclick, { className: 'btn big' });
const small = (text, onclick) => h('button', { type: 'button', className: 'quiet', onclick }, text);
const or = () => h('div', { className: 'or' }, 'or');
const me = () => card({ person: client.me, profile: client.me.profile });
const pass = () => { const mine = me(); mine.classList.add('pass'); mine.style.setProperty('--h', client.me.profile?.hue ?? 0); return mine; };
// On iPhones with iOS 27, Share is inside the menu of the page, and Add to Home Screen further down in what it opens. Before, and on iPad, it is in sight.
const shareIsHidden = system === 'iPhone' && Number(agent.match(/Version\/(\d+)/)?.[1]) >= 27;
// Arc says that it is Safari, and its bar is another: it is told apart by something it puts in every page. Not written down anywhere: if it goes, Arc gets the
// steps of Safari.
const isArc = () => system === 'iPhone' && 'onHeadAdded' in window;
const [pageMenu, share, more, plus, arcMenu] = [['M4 7h16', 'M4 12h16', 'M4 17h11'], ['M12 14V3', 'M8.5 6.5 12 3l3.5 3.5', 'M8 10H6v11h12V10h-2'], ['M5 9l7 7 7-7'], ['M5 4h14a1 1 0 0 1 1 1v14a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1z', 'M12 8.5v7', 'M8.5 12h7'], ['M5 15l7-7 7 7']];

// Chrome on Android, and those like it, let the page put a button that installs. They say when they are ready, which is a moment after it opens.
let installer = null;
const canInstall = system === 'Android' && !installed && new Promise((ok) => {
  addEventListener('beforeinstallprompt', (event) => { event.preventDefault(); installer = event; ok(true); });
  setTimeout(() => ok(false), 1500);
});
async function install() {
  const { outcome } = await installer.prompt().then((said) => said ?? installer.userChoice);
  installer = null;      // it is good for once
  if (outcome === 'accepted') return doors.installed();
  state.inBrowser = true;
  await show();
}

// The invite someone came with: what goes after # in the address, which GitHub does not see. It is kept until it is used, because logging in
// goes through another page. On iPhone it also stays in the address: Add to Home Screen takes it from there, and the app opens with it.
const codeIn = (hash) => hash.match(/^#([0-9A-Z]{8})$/i)?.[1].toUpperCase();
const invited = {
  get code() { return localStorage.getItem('invite'); },
  keep(code) { if (code) localStorage.setItem('invite', code); return code; },
  drop() { localStorage.removeItem('invite'); },
};
const inviteAtStart = invited.keep(codeIn(location.hash));
// Whom someone came to write to: remitalk.net/#~handle. Kept like an invite, until that chat opens: on the way there may be a login, a passkey to
// make, or days until one is let in. An icon on iPhone brings it in its address every time it opens, and there it counts only once.
const nameIn = (hash) => { try { return decodeURIComponent(hash).match(/^#~([\p{L}\p{N}_.-]{1,64})$/u)?.[1]; } catch { return null; } };
const wanted = {
  get handle() { return localStorage.getItem('wanted'); },
  keep(handle) {
    if (!handle || (installed && isApplePhone && localStorage.getItem('broughtBy') === handle)) return null;
    if (installed && isApplePhone) localStorage.setItem('broughtBy', handle);
    localStorage.setItem('wanted', handle);
    return handle;
  },
  drop() { localStorage.removeItem('wanted'); },
};
const wantedAtStart = wanted.keep(nameIn(location.hash));
addEventListener('hashchange', () => {
  if (wanted.keep(nameIn(location.hash))) {
    history.replaceState({ ...state.view }, '', isApplePhone && !installed && !root.matches('.two') ? location.hash : '/');
    return root.matches('.two') ? toWanted() : show();
  }
  if (!invited.keep(codeIn(location.hash))) return;
  history.replaceState(history.state, '', isApplePhone && !installed ? location.hash : '/');
  if (!root.matches('.two')) show();
});

const doors = {
  install() {
    if (installer) return alone(top('安装', 'Install'), words(says('Install RemiTalk'), blue('Install', act(install)), small('Not now', () => { state.inBrowser = true; show(); })), true);
    const add = h('li', {}, 'Tap ', icon(...plus), ' Add to Home Screen');
    const through = (menu) => h('li', {}, 'Tap ', icon(...menu), ' then ', icon(...share), ' Share');
    const before = isArc() ? through(arcMenu) : shareIsHidden ? [through(pageMenu), h('li', {}, 'Tap ', icon(...more), ' View More')] : h('li', {}, 'Tap ', icon(...share), ' Share');
    alone(top('安装', 'Install'), words(says('Install RemiTalk'),
      h('ol', {}, before, add),
      small('Not now', () => { state.inBrowser = true; show(); })), true);
  },
  installed() { alone(top('安装', 'Install'), words(says('Installed'), h('p', {}, 'Open RemiTalk from your home screen.'), small('Stay here', () => { state.inBrowser = true; show(); })), true); },
  login() {
    const wrong = problem();
    if (state.wrong) wrong.append(state.wrong);
    state.wrong = null;
    alone(top('登录', 'Log in'), words(state.open ? says('You have an invite') : wanted.handle && says(['Message ', h('span', { className: 'tilde' }, '~'), wanted.handle]), h('p', {}, 'Private messages on RemiliaNET.'),
      loginButton(act(async () => location.assign(await client.loginAddress()), wrong), 'remilia-login--classic-navy remilia-login--block remilia-login--logo-center'), wrong), true);
  },
  invite() {
    const wrong = problem();
    alone(top('邀请', 'Invitation'), words(says(state.over === 'full' ? 'This invite is full' : state.over ? 'This invite has ended' : 'Invite-only for now'), passOut('You can log in again with RemiliaNET.'), blue('Request access', act(async () => { await client.request(); show(); }, wrong)), wrong));
  },
  asked() {
    const wrong = problem();
    const told = notices.waits;
    alone(top('邀请', 'Invitation'), words(says('Request sent'), passOut('You can log in again with RemiliaNET.'), h('p', {}, told ? 'You’ll get a notification once it’s approved.' : 'You’ll get in once it’s approved.'),
      !told && notices.possible && Notification.permission !== 'denied' && blue('Notify me', act(async () => { await notices.wait(); show(); }, wrong)), wrong));
  },
  lock() {
    const wrong = problem();
    alone(top('密钥', 'Passkey'), words(says('Protect your messages'), passOut('You can log in again with RemiliaNET.'), blue('Create passkey', act(async () => { await client.lock('passkey'); show(); }, wrong)), wrong,
      or(), silver('Use a backup key', act(async () => { showBackup(await client.lock('backup')); }, wrong))));
  },
  open() {
    const wrong = problem();
    alone(top('密钥', 'Passkey'), words(says('Welcome back'), passOut(), blue('Unlock with passkey', act(async () => { await client.open(); show(); }, wrong)), wrong,
      or(), silver('Use backup key', () => doors.openByHand()),
      small('Can’t unlock?', () => ask('Start over?', 'You’ll lose your old messages. This can’t be undone.', 'Start over', async () => { await client.startOver(); show(); }))));
  },
  openByHand() {
    const wrong = problem();
    const typed = keyField();
    alone(top('密钥', 'Backup key'), words(says('Welcome back'), passOut(), h('label', {}, 'Backup key', typed), wrong,
      blue('Unlock', act(async () => { await client.open(typed.value); offerPasskey(typed.value); }, wrong)), small('Use passkey', () => doors.open())));
    typed.focus();
  },
};
// One's card, with the way out on it: whoever is here as someone else has to be able to leave from any of these screens.
function passOut(then = 'You’ll need your passkey or your backup key to read your messages here again.') {
  const mine = pass();
  mine.append(h('button', { type: 'button', className: 'out', 'aria-label': 'Log out', onclick: () => ask('Log out?', then, 'Log out', async () => { await client.logOut(); show(); }) }, icon('M10 4H5v16h5', 'M15 8l4 4-4 4', 'M19 12H9')));
  return mine;
}
// Whoever had to type the backup key is offered a passkey, so as not to have to type it again.
function offerPasskey(typed) {
  const wrong = problem();
  alone(top('密钥', 'Passkey'), words(says('Create a new passkey?'), h('p', {}, 'Next time you won’t need your backup key.'),
    blue('Create passkey', act(async () => { await addPasskey(typed); show(); }, wrong)), wrong, or(), silver('Not now', () => show())));
}
async function addPasskey(typed) {
  try { await client.addPasskey(typed); } catch (error) {
    // the keychain already has one of this account's passkeys for this address
    if (error.name === 'InvalidStateError') throw new Error('You already have a passkey here. Use it next time.');
    throw error;
  }
  state.ways = [...new Set([...state.ways, 'passkey'])];
}
// The same from Settings, for whoever said «Not now».
function askForPasskey() {
  const typed = keyField({ placeholder: 'Backup key' });
  ask('Add a passkey?', 'Type your backup key.', 'Add', async () => { await addPasskey(typed.value); tell('Passkey added', 'You can unlock with it from now on.'); }, 'blue', typed);
}

// Until the key is copied, that is what there is to do. It can also be written down.
function showBackup(key) {
  const copyIt = blue('Copy', async () => { await copy(key, copyIt); copyIt.classList.remove('blue'); done.classList.add('blue'); });
  const done = silver('Done', () => { state.ways = [...new Set([...state.ways, 'backup'])]; show(); });
  alone(top('密钥', 'Backup key'), words(says('Save your backup key'), h('p', {}, 'If you lose your passkey, this is the only way back to your messages. You won’t see it again.'),
    h('div', { className: 'code groups' }, key.split('-').map((group) => h('span', {}, group))), copyIt, done));
}
// Where there is no backup key one is made, and where there is one it is replaced only after asking. Which of the two is found out when
// it is touched: what is on the screen may not be here yet, or be old by now.
async function newBackupKey() {
  const here = state.view;
  const key = await client.addBackupKey({ keep: true });
  if (key) return showBackup(key);
  state.ways = [...new Set([...state.ways, 'backup'])];
  fillList();      // the reminder to save one goes away
  if (state.view === here) ask('Replace your backup key?', 'The old one will stop working.', 'Replace', async () => showBackup(await client.addBackupKey()));
}

// --- the app
// Each screen remembers which one it was opened from (`under`), and how many there are before it (`depth`).
const place = ({ name, with: sub = '' }) => `${name} ${sub}`;
// Looking for something in a chat is a step further, and the list of what was found is another: the phone's own way back leaves them one at a
// time, and whatever goes somewhere else leaves them first. `then`: what to do once they were left. So is a photo opened among others.
const STEPS = { find: 1, all: 2, photo: 1 };
const deep = () => STEPS[history.state?.step] ?? 0;
let afterwards = null;
function stepOut(then = null, all = true) { afterwards = then; history.go(all ? -deep() : -1); }
// `over`: to come back to that step, and not to what is under it.
function go(view, replace, over) {
  if (deep() && !over) return stepOut(() => go(view, replace));
  const under = replace ? history.state?.under : place(state.view);
  const depth = (history.state?.depth ?? 0) + (replace ? 0 : deep() + 1);
  state.view = view;
  history[replace ? 'replaceState' : 'pushState']({ ...view, under, depth }, '');
  draw();
}
// To a chat that took several screens to make: it takes the place of the first of them, right over where one began. iPhone keeps a picture of each
// screen as one leaves it, and shows it while a finger goes back: to go through the list and leave it at once would keep there a picture of what
// was still on the glass.
function goInstead(view) {
  const far = (history.state?.depth ?? 0) + deep() - 1;
  const then = () => go(view, true);
  if (far < 1) return then();
  afterwards = then;
  history.go(-far);
}
// The arrow on the screen does the same as the phone's own way back. If one got here some other way, it goes there all the same.
const up = (to) => (history.state?.under === place(to) ? history.go(-1 - deep()) : go(to, true));
addEventListener('popstate', ({ state: now }) => {
  if (!afterwards && ['pick', 'newgroup'].includes(now?.name) && !state.making) return history.back();      // further on is what was left behind on making a group
  const then = afterwards;
  afterwards = null;
  shutAll();
  const here = ['chat', 'media'].includes(now?.name) && now.name === state.view.name && state.chat?.sub === now.with && state.chat;
  state.view = now ?? { name: 'list' };
  if (here) here.step(STEPS[now.step] ?? 0); else draw();
  then?.();
});
wide.addEventListener('change', () => { if (root.classList.contains('two')) draw(); });

async function show() {
  try { await whereOneIs(); } catch (error) {
    if (root.matches('.two')) return;      // what there is stays, and goes on when the line is back
    if (isOffline(error)) return comingUp(true);
    state.wrong = plain(error);
    doors.login();
  }
}
async function whereOneIs() {
  let where;
  try { where = await client.where(); } catch { where = 'login'; }
  if (where === 'login' && !state.inBrowser && ((isApplePhone && !installed) || (canInstall && await canInstall && installer))) return doors.install();
  state.open = state.over = null;
  if (invited.code) {
    if (where === 'login') state.open = await client.peek(invited.code).catch(() => false);
    else if (['invite', 'asked'].includes(where)) { state.over = await client.join(invited.code); where = await client.where(); }
    if (!['login', 'invite', 'asked'].includes(where)) invited.drop();      // they are in
  }
  if (where === 'asked') notices.waitOn().catch(() => {});
  if (where !== 'ready') { state.waiting.clear(); things.clear(); littles.clear(); state.chats = []; state.show = 'all'; titled(); return doors[where](); }
  // Whoever has just come in sees that something is going on, and has nothing to touch twice.
  if (!root.matches('.two') && !state.chats.length) comingUp();
  [state.chats, state.ways] = await Promise.all([client.chats(), client.ways()]);
  titled();
  bringPictures();
  notices.refresh().catch(() => {});
  refreshFriends();
  checkName();
  looking();
  draw();
  await toWanted();
}
// To the chat with whoever the link said. Nothing is sent: it opens as if they had been looked for by hand. If RemiliaNET does not answer, one can try
// again, and the same link is good for later.
async function toWanted() {
  const { handle } = wanted;
  if (!handle || await client.where().catch(() => '') !== 'ready') return;
  wanted.drop();
  if (location.hash) history.replaceState(history.state, '', '/');
  if (handle.toLowerCase() === client.me.handle.toLowerCase()) return;
  const look = async () => {
    const who = await client.find(handle);
    if (who) go({ name: 'chat', with: who.person.sub }); else notHere(handle);
  };
  try { await look(); } catch (error) { ask('That didn’t work', plain(error), 'Try again', look, 'blue'); }
}
// What is copied is one's own link: whoever gets it ends in the chat with whoever sent it.
function notHere(handle) {
  const invite = button('Copy invite', () => copy(`${location.origin}/#~${client.me.handle}`, invite), { className: 'btn main', autofocus: true });
  const close = open(h('h2', {}, `~${handle} isn’t on RemiTalk yet`), h('p', {}, 'But you can invite them! Your link opens a chat with you.'), h('div', { className: 'two-buttons' }, button('Not now', () => close()), invite));
}
// Whether this person still has the handle they logged in with. Only the list is drawn again: they may be writing.
const checkName = () => client.refreshLooks().then((mine) => {
  if (mine === null || mine === !state.renamed) return;
  state.renamed = !mine;
  return refreshList();
}).catch(() => {});
function draw() {
  speaking?.pause();
  state.chat?.quit();
  client.saveDrafts().catch(() => {});                              // whoever leaves a chat may close the app right after
  const first = isOpening();
  screenIs('two');
  const { name } = state.view;
  const main = name === 'list' ? (wide.matches ? win(h('div', { className: 'scroll dots' })) : null) : views[name](state.view);
  root.replaceChildren(...[list(), main].filter(Boolean));
  if (first) root.animate({ opacity: [0, 1] }, 180 * swift);
  main?.dispatchEvent(new Event('shown'));
}

// What is left half written comes first, unless it is on the screen.
function preview(c) {
  if (c.group?.status === 'invited') return `~${someoneCalled(c.group.by).person.handle} added you`;
  const draft = state.view.with !== c.with && client.drafts?.get(c.with);
  if (!draft && c.latest) return `${c.latest.from === client.me.sub ? 'You reacted' : c.group ? `${called(c.latest.from)} reacted` : 'Reacted'} ${c.latest.emoji} to “${gist(c.latest.to)}”`;
  if (!draft && isNote(c.last)) return told(c.last);
  if (!draft && c.group && !isMe(c.last.from)) return [h('b', {}, `${called(c.last.from)}: `), gist(c.last)];
  return draft ? [h('b', {}, 'Draft: '), plainOf(draft.text)] : `${c.last.from === client.me.sub ? 'You: ' : ''}${gist(c.last)}`;
}
// One box for everything: to write to someone new is to look for them. It is always the same one, so that nobody loses what they were
// typing when the list under it changes.
const finder = { people: [], blocked: new Set(), asked: '', wrong: h('p', { className: 'small wrong', role: 'alert' }) };
finder.typed = h('input', { className: 'field', placeholder: 'Search', autocomplete: 'off', autocapitalize: 'none', spellcheck: false, enterKeyHint: 'search', 'aria-label': 'Search' });
finder.clear = h('button', { type: 'button', className: 'close', hidden: true, 'aria-label': 'Clear', onclick: () => leaveSearch() }, icon('M6 6l12 12', 'M18 6 6 18'));
finder.bar = h('div', { className: 'finder' }, icon('M10.5 4a6.5 6.5 0 1 0 0 13 6.5 6.5 0 0 0 0-13', 'M15.5 15.5 20 20'), finder.typed, finder.clear);
const looked = () => finder.typed.value.trim().replace(/^~/, '').toLowerCase();
async function lookFor() {
  const text = looked();
  finder.wrong.replaceChildren();
  fillList();
  if (text.length < 2 || client.me.status !== 'in') return;
  const [people, blocked] = await Promise.all([client.search(text), client.blocked()]).catch((error) => { finder.wrong.replaceChildren(plain(error)); return [[], []]; });
  if (text !== looked()) return;
  Object.assign(finder, { people, blocked: new Set(blocked.map((b) => b.sub)), asked: text });
  fillList();
}
function leaveSearch() {
  finder.typed.value = '';
  finder.people = [];
  finder.typed.blur();
  fillList();
}
finder.typed.addEventListener('input', lookFor);
finder.typed.addEventListener('focus', () => fillList());
// What is touched takes the focus away before it gets the click. If the list were painted again right then, there would be nobody to get it.
let pressing = false;
for (const type of ['pointerdown', 'pointerup', 'pointercancel']) addEventListener(type, () => { pressing = type === 'pointerdown'; }, true);
finder.typed.addEventListener('blur', () => { if (pressing) addEventListener('pointerup', () => setTimeout(fillList), { once: true }); else setTimeout(fillList); });
finder.typed.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') leaveSearch();
  if (e.key === 'Enter' && !e.isComposing) root.querySelector('#chats .row:not(.add)')?.click();
});

// `found`: among what was looked for, where it matters more whether someone is blocked than when they last wrote.
const row = (c, found) => holdable(c.with, h('button', { type: 'button', className: `row ${c.unread || c.marked ? 'unread' : ''} ${c.muted ? 'muted' : ''} ${state.view.with === c.with ? 'open' : ''}`, onclick: () => { leaveSearch(); state.stays = !found && state.show === 'unread' ? c.with : null; go({ name: 'chat', with: c.with }); } },
  looks(c), h('span', {}, c.group ? [groupChip(c.group), h('span', { className: 'handle crowd', role: 'img', 'aria-label': howMany(c.group) }, icon(...GROUP), String(inside(c.group)))] : [chip(c), c.profile && h('span', { className: 'handle' }, `~${c.person.handle}`)]), found && c.blocked ? badge('Blocked', 'bad') : h('time', {}, c.last.when ? when(c.latest?.when ?? c.last.when) : ''),
  h('span', { className: 'last' }, h('span', {}, orTyping(c.with, preview(c))), c.muted && h('span', { className: 'hush', role: 'img', 'aria-label': 'Muted' }, icon('M6 17v-6a6 6 0 0 1 12 0v6', 'M4 17h16', 'M10.5 21h3', 'M3.5 3.5l17 17')),
    (c.unread > 0 || c.marked) && h('i', { className: 'num', 'aria-label': c.unread ? undefined : 'Unread' }, c.unread ? String(c.unread) : ''))), () => real([
  !c.stranger && (c.unread || c.marked ? item('Mark as read', act(async () => { await client.seen(c.with); await refreshList(); })) : item('Mark as unread', act(async () => { await client.markUnread(c.with); await refreshList(); }))),
  !c.stranger && (c.group ? c.group.status === 'in' : !c.person.gone) && item(c.muted ? 'Unmute' : 'Mute', act(async () => { await client.mute(c.with, !c.muted); await refreshList(); if (['profile', 'group'].includes(state.view.name)) draw(); })),
  c.group && !c.stranger && ['in', 'stale'].includes(c.group.status) ? item('Leave group', () => askLeave(c.group), { className: 'danger' }) : c.group?.status === 'invited' ? item('Decline', () => askDecline(c.group), { className: 'danger' })
    : item('Delete', () => askDelete(c.with, chatName(c)), { className: 'danger' })]));
const askDelete = (sub, name) => ask('Delete this chat?', isGroup(sub) ? '' : `${name} will still have it.`, 'Delete', async () => { await client.hide(sub); await refreshList(); if (state.view.with === sub) go({ name: 'list' }); else if (state.view.name === 'strangers') draw(); });

function list() {
  // One's own picture leads to one's settings, which begin with it.
  const mine = h('button', { type: 'button', className: 'btn icon self', 'aria-label': 'Settings', onclick: () => go({ name: 'settings' }) });
  const begin = button(icon(...PLUS), () => { leaveSearch(); go({ name: 'newchat' }); }, { className: 'btn icon', 'aria-label': 'New chat', hidden: client.me.status !== 'in' });
  const head = top('私信', orConnecting('Messages'), begin, mine);
  head.classList.add('joined');
  const pick = (name) => { state.show = name; state.stays = null; fillList(); shown.querySelector('#chats').scrollTop = 0; };
  const sieve = h('div', { className: 'sieve', role: 'group', 'aria-label': 'Filter chats' }, Object.entries(SIEVE).map(([name, { label }]) => h('button', { type: 'button', 'data-show': name, onclick: () => pick(name) }, label)));
  const shown = win(head, finder.bar, sieve, h('div', { id: 'around' }), h('div', { className: 'scroll dots', id: 'chats' }));
  fillList(shown);
  return shown;
}
// Only what is under the box, and in place: whoever was further down stays there.
function fillList(shown = root.querySelector('#chats')?.closest('.win')) {
  if (!shown) return;
  const text = looked();
  const searching = !!text || document.activeElement === finder.typed;
  shown.classList.toggle('searching', searching);
  finder.clear.hidden = !searching;
  const self = shown.querySelector('.self');
  const looks = JSON.stringify([client.me.profile?.picture, client.me.profile?.hue]);
  if (self.dataset.looks !== looks) { self.dataset.looks = looks; fill(self, face({ person: client.me, profile: client.me.profile })); }
  const sieve = shown.querySelector('.sieve');
  sieve.hidden = !!text || !hasChats();
  for (const one of sieve.children) one.ariaPressed = String(one.dataset.show === state.show);
  fill(shown.querySelector('#around'), searching ? null : around());
  fill(shown.querySelector('#chats'), text ? found(text) : chatList());
}
// Everyone there is to choose from, those who are friends first.
function everybody(all, text, one) {
  const those = all.filter(({ person, profile }) => [person.handle, profile.name].some((s) => s.toLowerCase().includes(text)));
  const part = (title, some) => some.length > 0 && [heading(title), some.map(one)];
  return those.length > 0 && [part('Friends', those.filter((w) => client.isFriend(w.person.sub))), part('People', those.filter((w) => !client.isFriend(w.person.sub)))];
}
const byName = (people) => people.sort((a, b) => nameOf(a).localeCompare(nameOf(b)));
function found(text) {
  const mine = state.chats.filter(({ person, profile, group }) => (group ? [group.name] : [person.handle, profile?.name ?? '']).some((s) => s.toLowerCase().includes(text)));
  const others = finder.asked === text ? finder.people.filter(({ person }) => !state.chats.some((c) => c.with === person.sub)) : [];
  const start = (who) => someone(who, act(async () => { const { person } = await client.find(who.person.handle); leaveSearch(); go({ name: 'chat', with: person.sub }); }, finder.wrong), finder.blocked.has(who.person.sub) && badge('Blocked', 'bad'));
  const invite = button('Copy RemiTalk link', () => copy(location.origin, invite), { className: 'btn' });
  const nobody = !mine.length && !others.length && (text.length < 2 || finder.asked === text || client.me.status !== 'in');
  return [finder.wrong, mine.length > 0 && [heading('Chats'), mine.map((c) => row(c, true))], others.length > 0 && [heading('People'), others.map(start)], nobody && h('div', { className: 'empty' }, h('span', {}, `No results for “${text}”`), invite)];
}
// Who is waiting to be let in: see chats in client.js.
const asking = () => state.chats.filter((c) => c.asks);
const beginGroup = () => { state.making = null; go({ name: 'pick' }); };
const newGroup = () => h('button', { type: 'button', className: 'row add', onclick: beginGroup }, h('span', { className: 'face' }, icon(...GROUP)), h('span', {}, 'New group'));
// Which chats are seen. One that was opened from among the unread is read at once, and stays there while it is open (`state.stays`):
// with the list and the chat side by side, it would go from under the finger.
const SIEVE = {
  all: { label: 'All' },
  unread: { label: 'Unread', keeps: (c) => c.unread > 0 || c.marked || (c.with === state.stays && c.with === state.view.with), none: () => nothing(BUBBLE.slice(0, 1), 'No unread messages') },
  groups: { label: 'Groups', keeps: (c) => !!c.group, none: () => nothing(GROUP, 'No groups yet', 'New group', beginGroup), first: () => client.me.status === 'in' && newGroup() },
};
// Without chats there is nothing to choose from.
const hasChats = () => state.chats.some((c) => !c.stranger);
const nothing = (picture, text, label, run) => h('div', { className: 'nothing' }, h('span', { className: 'face' }, icon(...picture)), h('p', {}, text), label && client.me.status === 'in' && button(label, run, { className: 'btn main' }));
function chatList() {
  const [chats, strangers] = [state.chats.filter((c) => !c.stranger), asking()];
  const { keeps, none, first } = SIEVE[state.show];
  if (keeps && hasChats()) { const some = chats.filter(keeps); return some.length ? [first?.(), some.map((c) => row(c))] : [none()]; }
  return [strangers.length > 0 && h('button', { type: 'button', className: `opt goes ${state.view.name === 'strangers' ? 'open' : ''}`, onclick: () => go({ name: 'strangers' }) }, h('span', {}, 'Message requests'), h('span', { className: 'now' }, String(strangers.length))),
    chats.length ? chats.map((c) => row(c)) : nothing(BUBBLE.slice(0, 1), 'No messages yet', 'New chat', () => go({ name: 'newchat' }))];
}
// The question goes away as soon as it is answered. The address may take long to come: if it does not, `refresh` asks for it again.
async function turnOn() {
  const may = await notices.allow();
  fillList();
  if (may) notices.subscribe().then(() => state.ring?.()).catch(() => {});
}
// What there is to know, above the chats.
function around() {
  const some = state.chats.some((c) => !c.stranger);
  const remind = some && !state.ways.includes('backup') && timeToRemind();
  const wrong = problem();
  const late = Math.abs(client.clock ?? 0) > 5 * 60_000;
  const offer = some && notices.possible && Notification.permission === 'default' && !localStorage.getItem('no notices');
  return [
    state.renamed && h('div', { className: 'notice' }, 'Your handle changed on RemiliaNET. Log in again to update it.',
      h('div', {}, loginButton(act(async () => location.assign(await client.loginAddress()), wrong), 'remilia-login--sm')), wrong),
    client.unsettled().length > 0 && h('div', { className: 'notice' }, 'Waiting for RemiliaNET. Some messages may not show yet.'),
    late && h('div', { className: 'notice' }, 'Check the date and time on this device.'),
    offer && h('div', { className: 'notice' }, 'Get notified of new messages?',
      h('div', {}, button('Turn on', act(turnOn, wrong)), button('Not now', () => { localStorage.setItem('no notices', 1); draw(); })), wrong),
    !offer && remind && h('div', { className: 'notice' }, 'Save a backup key so you never lose your messages.',
      h('div', {}, button('Save', act(newBackupKey, wrong)), button('Not now', () => { localStorage.setItem('later', Date.now() + 3 * 86_400_000); draw(); })), wrong)];
}
// --- notifications. What a push says is locked, so Apple and Google learn only that something arrived. sw.js shows it.
// Three things can happen. Never asked: the phone asks. Allowed: it is turned on and off here, and the phone does not ask again.
// Refused, or turned off in the phone's settings: no page can ask again, and it is only allowed there.
const notices = {
  possible: 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window,
  async held() { return (await navigator.serviceWorker.ready).pushManager.getSubscription(); },
  async on() { return this.possible && Notification.permission === 'granted' && !!(await this.held()); },
  // Whether this person wants them here, which is not the same as whether they work.
  get wanted() { return !!localStorage.getItem('notices'); },
  async start() { if (await this.allow()) await this.subscribe(); },
  // Asks the phone, and says whether it may.
  async allow() {
    const blocked = Notification.permission === 'denied';
    localStorage.setItem('notices', 'on');
    const answer = await Notification.requestPermission();
    if (blocked && answer === 'denied') tell('Notifications are blocked', whereToAllow);
    else if (answer !== 'granted') localStorage.removeItem('notices');      // they have just said no
    return answer === 'granted';
  },
  async subscribe() {
    const worker = await navigator.serviceWorker.ready;
    await this.leave(await worker.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: fromB64(config.PUSH_PUBLIC_KEY) }));
  },
  // The address, and the keys to lock what goes to it.
  async leave(held) {
    if (client.me.owner) client.ask('alert', { address: this.addressOf(held) }).catch(() => {});      // for when someone asks to be let in
    return client.notify(this.addressOf(held));
  },
  addressOf(held) { const { endpoint, keys: { p256dh, auth } } = held.toJSON(); return JSON.stringify({ endpoint, p256dh, auth }); },
  async stop() { localStorage.removeItem('notices'); await (await this.held())?.unsubscribe(); if (client.me.owner) client.ask('alert', { address: null }).catch(() => {}); await client.notify(null); },
  // For whoever waits to be let in. That address says who they are, so once in they get another one: see `refresh`.
  get waits() { return !!localStorage.getItem('waits') && this.possible && Notification.permission === 'granted'; },
  async wait() { if (await this.allow()) { localStorage.setItem('waits', 'on'); await this.waitOn(); } },
  async waitOn() {
    if (!this.waits) return;
    const worker = await navigator.serviceWorker.ready;
    const held = await worker.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: fromB64(config.PUSH_PUBLIC_KEY) });
    await client.ask('alert', { address: this.addressOf(held) });
  },
  // The address can change by itself, iPhone sometimes loses it, and it may have just been allowed in the phone's settings. So
  // every time one comes to the app, today's is left where it goes.
  async refresh() {
    if (!this.possible || Notification.permission !== 'granted') return;
    if (localStorage.getItem('waits')) { await (await this.held())?.unsubscribe(); localStorage.removeItem('waits'); }
    const held = await this.held();
    if (held) localStorage.setItem('notices', 'on');
    if (held) await this.leave(held); else if (this.wanted) await this.subscribe();
  },
  async all() { return this.possible && Notification.permission === 'granted' ? (await navigator.serviceWorker.ready).getNotifications() : []; },
  // For the next notice to say how many are unread; and what was read here has no notice any more.
  async count() {
    if (!this.possible || Notification.permission !== 'granted' || document.hidden || !state.up) return;      // without a line, what is new is not known yet
    const unread = new Map(state.chats.filter((c) => c.unread).map((c) => [c.with, c.unread]));
    await store.set('rang', unread);
    const read = (await this.all()).filter((n) => n.data?.sub && !unread.has(n.data.sub));
    if (!read.length) return;
    const shown = new Map(await store.get('shown'));
    for (const n of read) { shown.delete(n.data.sub); n.close(); }
    await store.set('shown', shown);
  },
  // Whose notice was tapped to get here, if that is known. sw.js says it, but an iPhone does not tell it when the app was only behind (WebKit,
  // bug 282935). There, if of all that were shown there is one that is not there any more, and it was not swept away, it is that one.
  async tapped() {
    const [tapped, shown, there] = [await store.get('tapped'), await store.get('shown'), new Set((await this.all()).map((n) => n.data?.sub))];
    const gone = [...shown?.keys() ?? []].filter((sub) => !there.has(sub));
    if (gone.length) await store.set('shown', new Map([...shown].filter(([sub]) => there.has(sub))));
    if (tapped) await store.delete('tapped');
    if (tapped && Date.now() - tapped.at < 30_000) return tapped.sub;
    return isApplePhone && gone.length === 1 ? gone[0] : null;
  },
  // Goes to that chat, unless there is something half done.
  async follow() {
    if (!this.possible || document.hidden || !root.classList.contains('two')) return;
    const sub = await this.tapped();
    if (sub === 'requests') { if (client.me.owner && !document.querySelector('dialog') && !choosing && !state.chat?.voice) go({ name: 'requests' }); return; }
    if (sub?.startsWith('added:')) { this.added = { by: sub.slice(6), at: Date.now() }; return this.toAdded(); }
    if (!sub || inChat(sub) || !(isGroup(sub) ? state.chats.some((c) => c.with === sub) : client.people.has(sub)) || state.chat?.voice || choosing || document.querySelector('dialog')) return;
    go({ name: 'chat', with: sub });
  },
  // The group someone added this person to, or the invitation. It may take a little to come: unless they do something else meanwhile, it opens when it does.
  toAdded() {
    if (!this.added) return;
    const { by, at } = this.added;
    if (Date.now() - at > 20_000 || touched > at) { this.added = null; return; }
    const [group] = state.chats.filter((c) => c.group && by === (c.asks ? c.group.by : c.fresh)).sort((a, b) => b.last.when - a.last.when);
    if (!group || document.querySelector('dialog')) return;
    this.added = null;
    if (!inChat(group.with)) go({ name: 'chat', with: group.with });
  },
};
const whereToAllow = isApplePhone ? 'Open Settings, then Notifications, then RemiTalk, and allow them.' : installed ? 'Allow them for RemiTalk in this device’s settings.' : 'Allow them for this site in your browser’s settings.';

// Not with the first message: after a few of them, or the next day.
function timeToRemind() {
  if (!localStorage.getItem('since')) localStorage.setItem('since', Date.now());
  const settled = Number(localStorage.getItem('sent') ?? 0) >= 8 || Date.now() - Number(localStorage.getItem('since')) > 20 * 3_600_000;
  return settled && Date.now() > Number(localStorage.getItem('later') ?? 0);
}
// For a tab that is not being looked at: how many are unread, before the name. A muted chat does not call, nor does who was not let in.
const titled = () => {
  const n = state.chats.reduce((sum, c) => sum + (c.muted || c.stranger || c.blocked ? 0 : c.unread), 0);
  document.title = n ? `(${n}) RemiTalk` : 'RemiTalk';
};
async function refreshList() {
  state.chats = await client.chats();
  titled();
  bringPictures();
  if (root.classList.contains('two')) { fillList(); notices.toAdded(); }
  notices.count().catch(() => {});
}

// --- RemiliaNET's friends and pokes. See friends.js. The first time, one has to go through RemiliaNET, and comes back to where one
// was with what one was doing done.
async function withFriends(then) {
  if (client.friends.connected) {
    try { return await perform(then); } catch (error) { if (error.code !== 'connect') throw error; }
  }
  ask('Connect to RemiliaNET?', 'RemiTalk will be able to see your friends and notifications, send requests and poke for you.', 'Continue', async () => location.assign(await client.friends.address(then)), '');
}
// `chat`: where it was written, if it was with /poke. What came of it is said there, and only to whoever did it.
async function perform({ what, sub, chat }) {
  const { friends } = client;
  if (what === 'only') { if (!friends.kept.at) await client.refreshFriends(true); await client.setOnly(true); return refreshList(); }
  const { person } = await client.person(sub);
  const did = await friends[what](person);
  document.querySelector(`dialog .friendship[data-sub="${sub}"]`)?.replaceWith(friendship(sub));
  if (chat) return aside(chat, did.poked ? `You poked ~${person.handle}` : did.until > Date.now() ? `You can poke ~${person.handle} again in ${lasting(did.until - Date.now())}` : `You can’t poke ~${person.handle} yet`);
  if (state.view.name === 'profile' && state.view.with === sub) draw();
}
const lasting = (ms) => { const minutes = Math.ceil(ms / 60_000); return minutes < 60 ? `${minutes} min` : `${Math.ceil(minutes / 60)} h`; };
// A line in a chat that only this person sees, and only until the app is closed.
function aside(sub, text) {
  state.asides.set(sub, [...state.asides.get(sub) ?? [], { at: Date.now(), text }].slice(-20));
  inChat(sub)?.paint();
}
const refreshFriends = (now) => client.refreshFriends(now).then((did) => did && refreshList(), () => {});

// A line that leads somewhere (`to`) or does something. At the end, how things are; under it, never an explanation.
const line = (text, { to, run, end, under, look = '' }) => h('button', { type: 'button', className: `opt ${to ? 'goes' : ''} ${look}`, onclick: to ? () => go(to) : run }, h('span', {}, text, under && h('small', {}, under)), end);
// It moves at once, and goes back if it could not be done.
function toggle(text, now, run) {
  const flip = async () => { const on = it.ariaChecked !== 'true'; it.ariaChecked = String(on); try { await run(on); } catch (error) { it.ariaChecked = String(!on); throw error; } };
  const it = line(text, { end: h('i', { className: 'switch' }, h('i')), run: act(flip) });
  return felt(Object.assign(it, { role: 'switch', ariaChecked: String(now) }));
}
const lines = (...all) => h('div', { className: 'opts' }, all);
const heading = (text) => h('h2', { className: 'heading' }, text);
// Someone in a list, to do something with.
const someone = (who, onclick, end) => h('button', { type: 'button', className: 'row', onclick }, face(who), h('span', {}, chip(who)), h('span', {}, end), h('span', { className: 'last' }, h('span', { className: 'handle' }, `~${who.person.handle}`)));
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

// Under someone's name: whether they are a friend, and what one can do about it.
function friendship(sub) {
  const f = client.friends.of(sub) ?? { friend: client.isFriend(sub) };
  const does = (text, what, off) => { const b = button(text, act(() => withFriends({ what, sub })), { disabled: !!off }); return !off && ['poke', 'accept'].includes(what) ? felt(b) : b; };
  // Always two places of the same size, whatever they say.
  return h('div', { className: 'friendship', 'data-sub': sub }, !f.friend && f.from ? [does('Accept request', 'accept'), does('Decline', 'decline')]
    : [f.friend ? h('span', { className: 'tag' }, 'Friends') : does(f.to ? 'Requested' : 'Add friend', 'add', f.to), f.poke > Date.now() ? does('Poked', 'poke', true) : does('Poke', 'poke')]);
}

const views = {
  // Whatever is new begins in the same place, with a person or with several. One touch on a person is enough.
  newchat() {
    const [body, wrong] = [h('div', { className: 'scroll dots', id: 'who' }), h('p', { className: 'small wrong', role: 'alert' })];
    const typed = h('input', { className: 'field', placeholder: 'Search', autocomplete: 'off', autocapitalize: 'none', spellcheck: false, enterKeyHint: 'search', 'aria-label': 'Search' });
    const group = newGroup();
    const start = (who) => someone(who, act(async () => { const { person } = await client.find(who.person.handle); go({ name: 'chat', with: person.sub }, true); }, wrong));
    const invite = button('Copy RemiTalk link', () => copy(location.origin, invite), { className: 'btn' });
    let all = null;
    function paint() {
      const text = typed.value.trim().replace(/^~/, '').toLowerCase();
      fill(body, wrong, !text && group, all && (everybody(all, text, start) || h('div', { className: 'empty' }, h('span', {}, text ? `No results for “${typed.value.trim()}”` : 'No one here yet'), invite)));
    }
    typed.addEventListener('input', paint);
    typed.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.isComposing && typed.value.trim()) body.querySelector('.row')?.click(); });
    client.everyone().then((people) => { all = byName(people); paint(); });
    paint();
    const bar = topBack('新聊天', 'New chat', { name: 'list' });
    bar.classList.add('joined');
    return win(bar, h('div', { className: 'finder' }, icon('M10.5 4a6.5 6.5 0 1 0 0 13 6.5 6.5 0 0 0 0-13', 'M15.5 15.5 20 20'), typed), body);
  },

  // Who goes in: for a new group, or (`with`) for one that is there.
  pick({ with: id }) {
    const now = state.making ??= { subs: [], name: '', photo: null };
    if (id && now.for !== id) Object.assign(now, { for: id, subs: [] });
    const [body, chosen, typed] = [h('div', { className: 'scroll dots', id: 'who' }), h('div', { className: 'chosen' }), h('input', { className: 'field', placeholder: 'Search', autocomplete: 'off', autocapitalize: 'none', spellcheck: false, 'aria-label': 'Search' })];
    const count = h('span', { className: 'now' });
    const next = button(id ? 'Add' : 'Next', id ? act(async () => { await client.addToGroup(id, now.subs); state.making = null; await refreshList(); up({ name: 'group', with: id }); }) : () => go({ name: 'newgroup' }), { className: 'btn main' });
    let [all, there] = [[], []];
    const room = () => SEATS - (id ? there.length : 1);
    const pick = (sub) => {
      if (!now.subs.includes(sub) && now.subs.length >= room()) return tell('This group is full', `Up to ${SEATS} people.`);
      now.subs = now.subs.includes(sub) ? now.subs.filter((s) => s !== sub) : [...now.subs, sub];
      paint();
    };
    function paint() {
      const text = typed.value.trim().replace(/^~/, '').toLowerCase();
      const one = (who) => Object.assign(someone(who, () => pick(who.person.sub)), { role: 'checkbox', ariaChecked: String(now.subs.includes(who.person.sub)) });
      fill(chosen, now.subs.map((sub) => h('button', { type: 'button', 'aria-label': `Take out ${called(sub)}`, onclick: () => pick(sub) }, face(someoneCalled(sub)), h('i', {}, icon('M6 6l12 12', 'M18 6 6 18')), h('small', {}, called(sub)))));
      chosen.classList.toggle('none', !now.subs.length);
      fill(body, everybody(all.filter((w) => !there.includes(w.person.sub)), text, one) || h('div', { className: 'empty' }, text ? `No results for “${typed.value.trim()}”` : 'Everyone is already here'));
      count.textContent = now.subs.length ? `${now.subs.length}/${room()}` : '';
      next.disabled = !now.subs.length;
    }
    typed.addEventListener('input', paint);
    Promise.all([client.everyone(), id ? client.groupOf(id) : null]).then(([people, group]) => { all = byName(people); there = group?.members.map((m) => m.sub) ?? []; paint(); });
    const bar = barEnd(topBack(id ? '添加' : '新群', id ? 'Add people' : 'New group', id ? { name: 'group', with: id } : { name: history.state?.under === place({ name: 'list' }) ? 'list' : 'newchat' }), count, next);      // from Groups, when there are none, one comes straight here
    bar.classList.add('joined');
    // Those chosen go at the bottom: over the list, the first one would move everybody else under the finger.
    return win(bar, h('div', { className: 'finder' }, icon('M10.5 4a6.5 6.5 0 1 0 0 13 6.5 6.5 0 0 0 0-13', 'M15.5 15.5 20 20'), typed), body, chosen);
  },

  newgroup() {
    const now = state.making;
    if (!now?.subs.length) { setTimeout(() => go({ name: 'pick' }, true)); return win(topBack('新群', 'New group')); }
    const members = [{ sub: client.me.sub }, ...now.subs.map((sub) => ({ sub }))];
    const form = groupForm(now, members);
    const make = button('Create', act(async () => { const id = await client.makeGroup({ name: form.name(), photo: now.photo, subs: now.subs }); state.making = null; await refreshList(); goInstead({ name: 'chat', with: id }); }), { className: 'btn main' });
    form.ready = (ok) => { make.disabled = !ok; };
    const body = h('div', { className: 'scroll dots' }, form.element, heading(`${now.subs.length} ${now.subs.length === 1 ? 'person' : 'people'}`), h('div', { className: 'faces' }, now.subs.map((sub) => h('span', {}, face(someoneCalled(sub)), h('small', {}, called(sub))))));
    const view = win(barEnd(topBack('新群', 'New group', { name: 'pick' }), make), body);
    view.addEventListener('shown', () => form.start());
    return view;
  },

  editgroup({ with: id }) {
    const body = h('div', { className: 'scroll dots' });
    const saveIt = button('Save', null, { className: 'btn main', disabled: true });
    client.groupOf(id).then((group) => {
      const now = { ...group };
      const form = groupForm(now, group.members, true);
      form.ready = (ok) => { saveIt.disabled = !ok; };
      saveIt.addEventListener('click', act(async () => { await client.editGroup(id, { name: form.name(), bio: form.bio(), ...(now.photo !== group.photo && { photo: now.photo }) }); await refreshList(); up({ name: 'group', with: id }); }));
      fill(body, form.element);
      form.start(false);
    });
    return win(barEnd(topBack('编辑', 'Edit group', { name: 'group', with: id }), saveIt), body);
  },

  group({ with: id }) {
    const body = h('div', { className: 'scroll dots' });
    const head = topBack('群组', 'Group', { name: 'chat', with: id });
    Promise.all([client.groupOf(id), client.isMuted(id)]).then(([group, muted]) => {
      // `stale`: one cannot write there, but is still in it, and can leave.
      const [able, there, mine] = [group.status === 'in', ['in', 'stale'].includes(group.status), isMe(group.admin)];
      if (able && mine) barEnd(head, button('Edit', () => go({ name: 'editgroup', with: id })));
      const order = (m) => (isMe(m.sub) ? 0 : m.sub === group.admin ? 1 : 2);
      const people = [...group.members].sort((a, b) => order(a) - order(b) || called(a.sub).localeCompare(called(b.sub)));
      const one = (m) => {
        const who = isMe(m.sub) ? { person: client.me, profile: client.me.profile } : someoneCalled(m.sub);
        const row = h(isMe(m.sub) ? 'div' : 'button', { ...(!isMe(m.sub) && { type: 'button', onclick: () => aboutMember(group, m) }), className: 'row' }, face(who), h('span', {}, chip(who)), h('span', {}, m.sub === group.admin && badge('Admin')), h('span', { className: 'last' }, h('span', { className: 'handle' }, `~${who.person.handle}`)));
        return row;
      };
      const add = () => (group.members.length >= SEATS ? tell('This group is full', `Up to ${SEATS} people.`) : (state.making = null, go({ name: 'pick', with: id })));
      fill(body,
        h('div', { className: 'portrait' }, groupFace(group, 'large'), groupChip(group), h('span', { className: 'handle' }, howMany(group)), group.bio && h('p', {}, group.bio)),
        lines(shelfLine(id), able && toggle('Mute', muted, async (on) => { await client.mute(id, on); await refreshList(); }),
          line('Export chat', { run: () => ask('Export this chat?', 'Anyone who has the file can read it.', 'Export', () => exportChats([id]), '') })),
        heading('Members'),
        h('div', { className: 'people' }, able && mine && h('button', { type: 'button', className: 'row add', onclick: add }, h('span', { className: 'face' }, icon(...PLUS)), h('span', {}, 'Add people')), people.filter((m) => !m.invited).map(one)),
        people.some((m) => m.invited) && [heading('Invited'), h('div', { className: 'people' }, people.filter((m) => m.invited).map(one))],
        lines(!group.admin && there && line('New group with everyone', { run: () => ask('Make a new group?', 'With the same people, and you as the admin. This one stays as it is.', 'Next', async () => { const here = new Set((await client.everyone()).map((w) => w.person.sub)); state.making = { subs: group.members.filter((m) => !isMe(m.sub) && here.has(m.sub)).map((m) => m.sub), name: group.name, photo: group.photo }; go({ name: 'newgroup' }); }, '') }),
          there ? line('Leave group', { look: 'danger', run: () => askLeave(group) }) : line('Delete chat', { look: 'danger', run: () => askDelete(id, group.name) })));
    }, (error) => body.replaceChildren(h('p', { className: 'empty wrong' }, plain(error))));
    return win(head, body);
  },

  chat({ with: sub }) { return chatView(sub); },
  media({ with: sub }) { return shelfView(sub); },

  strangers() {
    const all = asking();
    return win(topBack('请求', 'Message requests'), h('div', { className: 'scroll dots' }, all.length ? all.map((c) => row(c)) : h('div', { className: 'empty' }, 'No message requests')));
  },

  profile({ with: sub }) {
    const body = h('div', { className: 'scroll dots' });
    Promise.all([client.person(sub), client.blocked(), client.isMuted(sub)]).then(([who, all, muted]) => {
      const [name, blocked] = [nameOf(who), all.some((b) => b.sub === sub)];
      const block = async () => { await client.block(sub, !blocked); await refreshList(); draw(); };
      const hush = toggle('Mute', muted, async (on) => { await client.mute(sub, on); await refreshList(); });
      fill(body,
        h('div', { className: 'portrait' }, face(who, 'large'), chip(who),
          who.person.gone ? h('span', { className: 'handle' }, `~${who.person.handle}`)
            : h('a', { className: 'handle out', href: `https://www.remilia.net/~${encodeURIComponent(who.person.handle)}`, target: '_blank', rel: 'noopener noreferrer', 'aria-label': `~${who.person.handle} on RemiliaNET` }, `~${who.person.handle}`, icon('M9 6h9v9', 'M18 6 6 18')),
          who.profile?.bio && h('p', {}, who.profile.bio), !who.person.gone && friendship(sub)),
        lines(
          state.chats.some((c) => c.with === sub && !c.stranger) && shelfLine(sub),
          !who.person.gone && hush,
          line('Safety code', { run: act(async () => tell('Safety code', h('p', { className: 'code' }, (await client.safetyCode(sub)).replace(/((?:\d+ ){3}\d+) /g, '$1\n')), `If ${name} sees the same code, only the two of you can read this chat.`)) }),
          line('Export chat', { run: () => ask('Export this chat?', 'Anyone who has the file can read it.', 'Export', () => exportChats([sub]), '') })),
        lines(
          blocked ? line('Unblock', { run: act(block) }) : line('Block', { look: 'danger', run: () => ask(`Block ${name}?`, 'You won’t get their messages, and they won’t know.', 'Block', block) }),
          line('Delete chat', { look: 'danger', run: () => askDelete(sub, name) })));
      if (!who.person.gone) client.refreshFriends('soon').then((did) => did && body.querySelector('.friendship')?.replaceWith(friendship(sub)), () => {});
    }, (error) => body.replaceChildren(h('p', { className: 'empty wrong' }, plain(error))));
    // A profile is reached from more than its chat: the arrow goes back to wherever that was.
    const [from, of] = (history.state?.under ?? place({ name: 'chat', with: sub })).split(' ');
    return win(topBack('资料', 'Profile', { name: from, with: of }), body);
  },

  settings() {
    const end = Object.fromEntries(['requests', 'invites', 'devices', 'backup', 'blocked', 'from'].map((name) => [name, h('span', { className: 'now' })]));
    const bell = toggle('Notifications', false, async (on) => { try { await (on ? notices.start() : notices.stop()); } finally { await state.ring(); } });
    state.ring = async () => { bell.ariaChecked = String(await notices.on()); };
    const body = h('div', { className: 'scroll dots' },
      h('div', { className: 'group' }, me()),
      client.me.owner && lines(line('Requests', { to: { name: 'requests' }, end: end.requests }), line('Invites', { to: { name: 'invites' }, end: end.invites })),
      lines(line('Messages from', { end: end.from, run: () => choose('Messages from', ['Everyone', 'Friends'], client.only ? 'Friends' : 'Everyone', async (o) => {
        if (o === 'Friends') await withFriends({ what: 'only' }); else { await client.setOnly(false); await refreshList(); }
        from();
      }) }), notices.possible && bell, toggle('Typing indicator', client.types, async (on) => { await client.setTypes(on); if (!on) endAllTyping(); }), line('Devices', { to: { name: 'devices' }, end: end.devices }),
        line('Backup key', { end: end.backup, run: act(newBackupKey) }),
        state.ways.includes('backup') && line('Add passkey', { run: askForPasskey }),
        line('Blocked', { to: { name: 'blocked' }, end: end.blocked })),
      lines(line('Export chats', { run: () => ask('Export all your chats?', 'Anyone who has the file can read them.', 'Export', () => exportChats(state.chats.map((c) => c.with)), '') }),
        h('a', { className: 'opt goes', href: 'https://github.com/mnrrxyz/remitalk#readme', target: '_blank', rel: 'noopener noreferrer' }, h('span', {}, 'About RemiTalk'))),
      lines(
        line('Log out', { run: () => ask('Log out?', 'You’ll need your passkey or your backup key to read your messages here again.', 'Log out', async () => { await client.logOut(); state.view = { name: 'list' }; show(); }) }),
        line('Delete account', { look: 'danger', run: () => askWithKey('Delete your account?', 'Delete', async (typed) => { await client.leave(typed); state.view = { name: 'list' }; show(); }, 'This can’t be undone. The people you wrote to will still have those chats.') })));
    const from = () => end.from.replaceChildren(client.only ? 'Friends' : 'Everyone');
    from();
    const say = (where, what) => what().then((text) => where.replaceChildren(text), () => {});
    if (client.me.owner) say(end.requests, async () => String((await client.ask('requests')).filter((r) => r.status === 'asked').length || ''));
    if (client.me.owner) say(end.invites, async () => String((await client.ask('invites')).all.filter((i) => !i.over).length || 'None'));
    if (notices.possible) state.ring().catch(() => {});
    say(end.devices, async () => String((await client.devices()).length));
    say(end.backup, async () => ((await client.ways()).includes('backup') ? 'Saved' : 'None'));
    say(end.blocked, async () => String((await client.blocked()).length || 'None'));
    return win(topBack('设置', 'Settings'), body);
  },

  devices() {
    return inner('设备', 'Devices', async () => {
      const [mine, ...others] = await client.devices();
      return [
        heading('This device'),
        lines(h('div', { className: 'opt' }, h('span', {}, mine.name))),
        others.length > 0 && [heading('Other devices'), lines(others.map((d) => line(d.name || 'Unknown device', { look: 'goes', under: d.name && lastUsed(d.day),
          run: () => askWithKey(d.name ? `Log out ${d.name}?` : 'Log out this device?', 'Log out', async (typed) => { await client.forget(d.id, typed); draw(); }, d.name ? '' : 'If you don’t recognize it, someone else may be in your account.') }))),
          h('button', { type: 'button', className: 'apart danger', onclick: () => askWithKey('Log out all other devices?', 'Log out', async (typed) => { await client.forgetOthers(typed); draw(); }) }, 'Log out all other devices')],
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
      const [all, { members, cap }] = await Promise.all([client.ask('requests'), client.ask('invites')]);
      const about = (r) => [r.at && when(r.at), r.came].filter(Boolean).join(' · ');
      const those = (status) => all.filter((r) => r.status === status);
      const letIn = (r) => async () => { await client.ask('approve', { sub: r.sub }); draw(); };
      const part = (title, list, make) => list.length > 0 && [heading(title), lines(list.map(make))];
      if (!all.length) return h('div', { className: 'empty' }, 'No requests');
      return [
        part('Waiting', those('asked'), (r) => h('div', { className: 'opt' }, h('span', {}, `~${r.handle}`, h('small', {}, about(r))), button('Approve', act(letIn(r))))),
        part(`Members, ${members} of ${cap}`, those('in'), (r) => line(`~${r.handle}`, { look: 'goes', under: about(r), run: () => ask(`Remove ~${r.handle}?`, 'They’ll keep their chats, but won’t be able to write.', 'Remove', async () => { await client.ask('remove', { sub: r.sub }); draw(); }) })),
        part('Removed', those('removed'), (r) => line(`~${r.handle}`, { look: 'goes', run: () => ask(`Let ~${r.handle} back in?`, '', 'Let in', letIn(r), '') })),
      ];
    });
  },

  // Links that let in a number of people, for some time. Only the owner has them.
  invites() {
    return inner('邀请', 'Invites', async () => {
      const { all } = await client.ask('invites');
      const part = (title, those) => those.length > 0 && [heading(title), lines(those.map((i) => line(i.name, { to: { name: 'invite', with: i.id }, under: howIsIt(i) })))];
      return [h('button', { type: 'button', className: 'row add', onclick: () => go({ name: 'newinvite' }) }, h('span', { className: 'face' }, icon(...LINK)), h('span', {}, 'New invite')),
        part('Open', all.filter((i) => !i.over)), part('Past', all.filter((i) => i.over))];
    });
  },
  newinvite() {
    const form = inviteForm({ name: '', spots: 20, lasts: '2 days' });
    const make = button('Create', act(async () => { const { id } = await client.ask('invite', { name: form.name(), spots: form.now.spots, hours: LASTS[form.now.lasts] }); goInstead({ name: 'invite', with: id }); }, form.wrong), { className: 'btn main', disabled: true });
    form.ready = (ok) => { make.disabled = !ok; };
    const view = win(barEnd(topBack('邀请', 'New invite', { name: 'invites' }), make), h('div', { className: 'scroll dots' }, form.parts));
    view.addEventListener('shown', () => { if (matchMedia('(pointer: fine)').matches) form.focus(); });
    return view;
  },
  editinvite({ with: id }) {
    const body = h('div', { className: 'scroll dots' });
    const saveIt = button('Save', null, { className: 'btn main', disabled: true });
    client.ask('invites').then(({ all }) => {
      const i = all.find((one) => one.id === id);
      if (!i || i.over === 'closed') return up({ name: 'invites' });
      const lasts = timeOf(i);
      const form = inviteForm({ name: i.name, spots: i.spots, lasts, taken: i.taken });
      form.ready = (ok) => { saveIt.disabled = !ok; };
      // How long it lasts goes only if it was chosen here, and counts from now.
      saveIt.addEventListener('click', act(async () => { await client.ask('editInvite', { id, name: form.name(), spots: form.now.spots, ...(form.now.lasts !== lasts && { hours: LASTS[form.now.lasts] }) }); up({ name: 'invite', with: id }); }, form.wrong));
      fill(body, form.parts);
      saveIt.disabled = false;
    }).catch((error) => body.replaceChildren(h('p', { className: 'empty wrong' }, plain(error))));
    return win(barEnd(topBack('编辑', 'Edit invite', { name: 'invite', with: id }), saveIt), body);
  },
  invite({ with: id }) {
    const body = h('div', { className: 'scroll dots' });
    const head = topBack('邀请', 'Invite', { name: 'invites' });
    client.ask('invites').then(({ all }) => {
      const i = all.find((one) => one.id === id);
      if (!i) return up({ name: 'invites' });
      if (i.over !== 'closed') barEnd(head, button('Edit', () => go({ name: 'editinvite', with: id })));      // a full one, or one that ended, can be opened again
      const url = `${location.origin}/#${i.code}`;
      const copyIt = button('Copy link', () => copy(url, copyIt));
      fill(body, h('div', { className: 'portrait invite' }, h('strong', {}, i.name),
        i.spots !== null && h('div', { className: 'spots', 'aria-hidden': 'true' }, Array.from({ length: i.spots }, (_, n) => h('i', { className: n < i.taken ? 'taken' : '' }))),
        h('p', {}, howIsIt(i)),
        !i.over && h('div', { className: 'code' }, url.replace('https://', '')),
        !i.over && h('div', { className: 'two-buttons' }, copyIt, navigator.share && button('Share', () => navigator.share({ url }).catch(() => {}), { className: 'btn main' }))),
      (!i.over || i.over === 'full') && h('button', { type: 'button', className: 'apart danger', onclick: () => ask('Close this invite?', 'The link will stop working.', 'Close', async () => { await client.ask('closeInvite', { id }); draw(); }) }, 'Close invite'),      // also a full one: it lets in again as soon as there is a spot
      i.joined.length > 0 && [heading('Joined'), i.joined.map(({ sub, handle }) => (client.people.has(sub) ? someone(client.people.get(sub), () => go({ name: 'profile', with: sub })) : lines(h('div', { className: 'opt' }, h('span', {}, `~${handle}`)))))]);      // without a passkey yet, there is no profile
    }).catch((error) => body.replaceChildren(h('p', { className: 'empty wrong' }, plain(error))));
    return win(head, body);
  },
};
const LINK = ['M10 14a4 4 0 0 0 5.7 0l3-3A4 4 0 0 0 13 5.3l-1.2 1.2', 'M14 10a4 4 0 0 0-5.7 0l-3 3A4 4 0 0 0 11 18.7l1.2-1.2'];
const LASTS = { '1 day': 24, '2 days': 48, '1 week': 168, 'Until I close it': null };
const SPOTS = [10, 20, 30, 50, null];      // null: no limit
const spotsOf = (n) => (n === null ? 'No limit' : String(n));
const timeOf = ({ left }) => {
  const hours = Math.ceil(left / 3_600_000);
  return left === null ? 'Until I close it' : left <= 0 ? 'Ended' : hours > 24 ? `${Math.ceil(hours / 24)} days left` : `${hours} ${hours === 1 ? 'hour' : 'hours'} left`;
};
const howIsIt = (i) => `${i.spots === null ? i.taken : `${i.taken} of ${i.spots}`} joined · ${i.over ? { full: 'Full', ended: 'Ended', closed: 'Closed' }[i.over] : i.left === null ? 'Open' : timeOf(i)}`;
// The name, the spots and how long it lasts, for a new invite or for one there is. There cannot be fewer spots than were taken.
function inviteForm({ name: called, taken = 0, ...now }) {
  const name = h('input', { className: 'field', value: called, placeholder: 'Name', maxLength: 40, autocomplete: 'off', enterKeyHint: 'done', 'aria-label': 'Name' });
  const wrong = problem();
  const pick = (label, shown, options, chosen) => { const end = h('span', { className: 'now' }, shown()); return line(label, { end, run: () => choose(label, options, shown(), (o) => { chosen(o); end.textContent = shown(); }) }); };
  const spots = SPOTS.filter((n) => n === null || n > taken);
  const form = { now, wrong, name: () => name.value.trim(), focus: () => name.focus(), ready: null, parts: [h('div', { className: 'portrait form' }, name, wrong),
    lines(pick('Spots', () => spotsOf(now.spots), spots.map(spotsOf), (o) => { now.spots = spots.find((n) => spotsOf(n) === o); }), pick('Lasts', () => now.lasts, Object.keys(LASTS), (o) => { now.lasts = o; }))] };
  name.addEventListener('input', () => form.ready(!!name.value.trim()));
  return form;
}

// --- what there is to do with a group and its people
const barEnd = (bar, ...end) => { bar.append(h('span', { className: 'end' }, end)); return bar; };
// Its photo, its name and, once it is there, what it is about.
function groupForm(now, members, withBio) {
  const chosen = h('input', { type: 'file', accept: 'image/*', hidden: true, onchange: async () => {
    const [file] = chosen.files;
    chosen.value = '';
    if (!file) return;
    try { now.photo = await square(file); shown(); check(); } catch (error) { tell('That didn’t work', plain(error)); }
  } });
  const photo = h('button', { type: 'button', className: 'group-photo', onclick: () => { if (!now.photo) return chosen.click(); choose('Photo', ['Choose another', 'Remove'], null, (o) => { if (o === 'Remove') { now.photo = null; shown(); check(); } else chosen.click(); }); } });
  const shown = () => { photo.ariaLabel = now.photo ? 'Change photo' : 'Add a photo'; fill(photo, groupFace({ photo: now.photo, members }, 'large'), h('i', {}, icon('M4 7.5h3.6L9.2 5h5.6l1.6 2.5H20A1.5 1.5 0 0 1 21.5 9v9a1.5 1.5 0 0 1-1.5 1.5H4A1.5 1.5 0 0 1 2.5 18V9A1.5 1.5 0 0 1 4 7.5z', 'M12 9.8a3.5 3.5 0 1 0 0 7 3.5 3.5 0 0 0 0-7'))); };
  const name = h('input', { className: 'field', placeholder: 'Group name', value: now.name ?? '', maxLength: 50, autocomplete: 'off', enterKeyHint: 'done' });
  const bio = h('textarea', { className: 'field', placeholder: 'About', rows: 3, maxLength: 200, value: now.bio ?? '' });
  const wrong = problem();
  const form = { element: h('div', { className: 'portrait form' }, photo, chosen, name, wrong, withBio && bio), name: () => name.value.trim(), bio: () => bio.value.trim(), ready() {}, start(focus = true) { check(); if (withBio) fit(bio); if (focus && matchMedia('(pointer: fine)').matches) name.focus(); } };
  // A name that begins with a sign could pass for a person's handle.
  const check = () => {
    const text = form.name();
    const fine = !text || isName(text);
    fill(wrong, fine ? null : 'Start the name with a letter, a number or an emoji.');
    now.name = name.value;
    form.ready(!!text && fine);
  };
  for (const field of [name, bio]) field.addEventListener('input', check);
  bio.addEventListener('input', () => fit(bio));
  shown();
  return form;
}
// The middle of a photo, small.
async function square(file) {
  const image = await createImageBitmap(new Blob([(await shrink(file)).bytes], { type: 'image/jpeg' }));
  const [side, size] = [Math.min(image.width, image.height), 320];
  const canvas = Object.assign(document.createElement('canvas'), { width: size, height: size });
  canvas.getContext('2d').drawImage(image, (image.width - side) / 2, (image.height - side) / 2, side, side, 0, 0, size, size);
  return canvas.toDataURL('image/jpeg', .85);
}
// Someone in a group: who they are, which leads to their profile, and what one is to them, as it was last known. To ask RemiliaNET again is to
// ask about everyone here, and the profile does. The admin has two more things to do with them.
function aboutMember(group, { sub, invited }) {
  const who = someoneCalled(sub);
  const then = (what) => async () => { await what(); await refreshList(); if (state.view.name === 'group') draw(); else inChat(group.id)?.load(); };
  const does = (text, run, look = '') => h('button', { type: 'button', className: `opt ${look}`, autofocus: text === 'Message', onclick: (event) => { close(); run(event); } }, h('span', {}, text));
  const mine = isMe(group.admin) && group.status === 'in' && group.members.some((m) => m.sub === sub);
  const whom = h('button', { type: 'button', className: 'whom', onclick: () => { close(); go({ name: 'profile', with: sub }); } }, face(who, 'large'), chip(who), who.profile && h('span', { className: 'handle' }, `~${who.profile.handle}`));
  const close = open(whom, client.people.has(sub) && !who.person.gone && friendship(sub), h('div', { className: 'choices' }, does('Message', act(async () => { if (!state.chats.some((c) => c.with === sub)) await client.find(who.person.handle); go({ name: 'chat', with: sub }); })),
    mine && !invited && does('Make admin', () => ask(`Make ${nameOf(who)} the admin?`, 'You won’t be the admin any more.', 'Make admin', then(() => client.handOver(group.id, sub)), '')),
    mine && does(invited ? 'Cancel invitation' : 'Remove from group', () => ask(invited ? `Cancel ${nameOf(who)}’s invitation?` : `Remove ${nameOf(who)}?`, invited ? '' : 'They’ll keep the messages they already have.', invited ? 'Cancel invitation' : 'Remove', then(() => client.takeOut(group.id, sub))), 'danger')));
}
// Whoever is the admin leaves the place to someone first.
function askLeave(group) {
  const leave = async () => { await client.leaveGroup(group.id); await refreshList(); if (state.view.with === group.id) draw(); };
  const others = group.members.filter((m) => !isMe(m.sub) && !m.invited);
  if (!isMe(group.admin) || !others.length) return ask('Leave this group?', 'You won’t get new messages from it.', 'Leave', leave);
  const close = open(h('h2', {}, 'Who will be the admin?'), h('div', { className: 'choices tall' }, others.map(({ sub }) => h('button', { type: 'button', className: 'opt', onclick: () => {
    close();
    ask(`Leave ${called(sub)} as the admin?`, 'You won’t get new messages from this group.', 'Leave', async () => { await client.handOver(group.id, sub); await leave(); });
  } }, face(someoneCalled(sub), 'small'), h('span', {}, called(sub))))));
}
const askDecline = (group) => ask('Decline this invitation?', `~${someoneCalled(group.by).person.handle} won’t be told.`, 'Decline', async () => { await client.declineGroup(group.id); await refreshList(); if (state.view.with === group.id) go({ name: 'list' }); else if (state.view.name === 'strangers') draw(); });

async function exportChats(subs) {
  const parts = [];
  for (const sub of subs) {
    if (isGroup(sub)) {
      const [group, exact] = [await client.groupOf(sub), (one) => (isMe(one) ? 'you' : handleOf(one))];
      parts.push(`${group.name}\n${(await client.everything(sub)).map((m) => `${new Date(m.when).toISOString()}  ${isNote(m) ? told(m, exact) : `${exact(m.from)}: ${gist(m, String)}`}`).join('\n')}`);
      continue;
    }
    const [who, all] = [await client.person(sub), await client.everything(sub)];
    parts.push(`~${who.person.handle}\n${all.map((m) => `${m.when ? new Date(m.when).toISOString() : 'no time'}  ${m.from === client.me.sub ? 'you' : `~${who.person.handle}`}: ${gist(m, String)}${(m.reactions ?? []).map((r) => `  [${r.emoji} ${r.from === client.me.sub ? 'you' : `~${who.person.handle}`}]`).join('')}`).join('\n')}`);
  }
  save(`remitalk-${new Date().toISOString().slice(0, 10)}.txt`, parts.join('\n\n'));
}

// --- the menu of a message or of a chat: right click, or press and hold
const item = (text, onclick, more) => felt(h('button', { type: 'button', role: 'menuitem', onclick: (event) => { closeMenu(); onclick(event); }, ...more }, text));
let closeMenu = () => {};
let held = null;      // what the menu that is open is about
function openMenu(bubble, at, items, byTouch, strip) {
  closeMenu();
  strip ||= null;      // none, where one cannot react
  if (!items.length && !strip) return;      // a voice, where one cannot write either: there is nothing to do with it
  const menu = h('div', { className: 'menu', role: 'menu' }, items);
  const lifts = byTouch || bubble.matches('.bubble');      // with a mouse, the menu of a chat is next to it
  const layer = h('div', { className: `over-all ${lifts ? 'lift' : ''}`, onmousedown: (e) => e.preventDefault() }, strip, menu);
  document.body.append(layer);
  const putBack = lifts ? lift(layer, bubble, strip, menu, byTouch) : beside(layer, at);
  held = bubble;
  held.classList.add('held');
  const away = (e) => { if (![strip, menu].some((part) => part?.contains(e.target))) { e.preventDefault(); e.stopPropagation(); closeMenu(); } };
  const keys = (e) => {
    const all = [...layer.querySelectorAll(':is(.strip, .menu) button')];
    const step = { ArrowDown: 1, ArrowUp: -1, ArrowRight: 1, ArrowLeft: -1 }[e.key];
    if (e.key === 'Escape' || e.key === 'Tab') { e.preventDefault(); closeMenu(); } else if (step) { e.preventDefault(); all.at((all.indexOf(document.activeElement) + step) % all.length).focus(); }
  };
  const before = document.activeElement;
  const gone = new AbortController();
  closeMenu = () => { gone.abort(); putBack(held); held = null; closeMenu = () => {}; before?.focus?.({ preventScroll: true }); };
  addEventListener('pointerdown', away, { capture: true, signal: gone.signal });
  addEventListener('keydown', keys, { capture: true, signal: gone.signal });
  document.addEventListener('selectstart', (e) => e.preventDefault(), { capture: true, signal: gone.signal });      // the finger is still there
  for (const type of ['resize', 'blur', 'popstate', 'wheel']) addEventListener(type, () => closeMenu(), { signal: gone.signal });
  if (!byTouch) layer.querySelector('button').focus({ preventScroll: true });      // with a finger, moving the focus would close the keyboard
}
const within = (x, low, high) => Math.max(low, Math.min(x, high));
// With a mouse, next to it.
function beside(layer, at) {
  const [w, height, edge] = [layer.offsetWidth, layer.offsetHeight, 8];
  layer.style.left = `${within(at.x, edge, innerWidth - w - edge)}px`;
  layer.style.top = `${at.y + height + edge > innerHeight ? Math.max(edge, at.y - height) : at.y}px`;
  return (was) => { layer.remove(); was.classList.remove('held'); };
}
// What was held comes away from the rest, with the strip above and the menu below, both as far from it. It stays where it was if there
// is room for them, and if there is not, it moves as little as it can. One that is too long is cut.
// With a finger, the rest blurs. With a mouse it does not, so one that moved would cover others: the whole window is room, and a menu
// that does not fit below goes above the strip.
// What moves is a copy: the real one is hidden, in its place, for when the copy goes back.
// The strip casts a shadow of 4 under it, and a message one of 2: what is seen between them is the same above and below.
const swift = matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : 1;
function lift(layer, what, strip, menu, byTouch) {
  // With a keyboard, what iPhone calls the top of the screen may be out of sight, over it.
  const { top: off } = layer.getBoundingClientRect();
  if (off) Object.assign(layer.style, { top: `${-off}px`, bottom: `${off}px` });
  const [was, screen, around, mine] = [what.getBoundingClientRect(), root.getBoundingClientRect(), what.closest('.scroll'), !!what.closest('.mine')];
  const copy = what.cloneNode(true);
  copy.inert = true;
  copy.classList.add('lifted');
  layer.classList.toggle('mine', mine);
  layer.style.setProperty('--h', getComputedStyle(what).getPropertyValue('--h'));
  const veil = byTouch ? h('div', { className: 'veil' }) : null;
  layer.prepend(...real([veil, copy]));

  const row = what.matches('.row');
  const [left, width] = row ? [8, screen.width - 16] : [was.left, was.width];
  copy.style.left = `${left}px`;
  copy.style.width = `${width}px`;
  const tall = Math.max(was.height, copy.offsetHeight);
  const { paddingTop, paddingBottom } = getComputedStyle(layer);      // the clock and the home bar
  const [OVER, UNDER] = byTouch ? [14, 12] : [10, 8];
  const over = strip ? strip.offsetHeight + OVER : 0;
  let [above, below] = [over, menu.offsetHeight + UNDER];
  const bottom = screen.bottom - (!byTouch ? 8 : root.classList.contains('typing') ? 14 : parseFloat(paddingBottom));
  let top = around.getBoundingClientRect().top + 10;
  if (!byTouch || bottom - top - above - below < Math.min(tall, 60)) top = screen.top + parseFloat(paddingTop);      // over the bar too, with a mouse or if it is that tight
  const up = !byTouch && was.bottom + below > bottom && was.top - above - below >= top;
  if (up) [above, below] = [above + below, 0];
  const height = Math.min(tall, Math.max(40, bottom - top - above - below));
  const y = within(was.top, top + above, Math.max(top + above, bottom - below - height));
  copy.style.top = `${y}px`;
  copy.style.height = `${height}px`;
  copy.classList.toggle('cut-off', height < tall);
  for (const [part, at, from] of [[strip, y - over, 'bottom'], up ? [menu, y - above, 'bottom'] : [menu, y + height + UNDER, 'top']]) if (part) {
    part.style.left = `${within(mine ? was.right - part.offsetWidth : left, 8, innerWidth - part.offsetWidth - 8)}px`;
    part.style.top = `${at}px`;
    part.style.transformOrigin = `${mine ? 'right' : 'left'} ${from}`;
  }

  if (byTouch) around.classList.add('still');      // the wheel of a mouse closes the menu
  const place = (box) => `translate(${box.left - left}px, ${box.top - y}px) scaleX(${box.width / width})`;
  const go = (part, frames, ms) => part?.animate(frames, { duration: ms * swift, easing: 'cubic-bezier(.2, .9, .25, 1)', fill: 'both' });
  go(veil, { opacity: [0, 1] }, 200);
  go(copy, { transform: [place(was), 'none'] }, 260);
  for (const part of [strip, menu]) go(part, { opacity: [0, 1], transform: ['scale(.8)', 'none'] }, 220);
  return (now) => {
    const back = 150;
    if (!byTouch) {      // at once: this may be the right click that opens the next one
      layer.remove();
      now.classList.remove('held');
      const from = y - now.getBoundingClientRect().top;
      if (now.isConnected && Math.abs(from) > 1) go(now, { transform: [`translateY(${from}px)`, 'none'] }, back);
      return;
    }
    go(veil, { opacity: [1, 0] }, back);
    if (now.isConnected) go(copy, { transform: ['none', place(now.getBoundingClientRect())] }, back); else go(copy, { opacity: [1, 0] }, back);
    for (const part of [strip, menu]) go(part, { opacity: [1, 0] }, back * .7);
    around.classList.remove('still');
    setTimeout(() => { layer.remove(); now.classList.remove('held'); }, back * swift);
  };
}
const HOLD = 420;
// `name`: whose or what it is. A list is painted again when anything arrives, also while a finger is on it: then the menu is that of the one that took its
// place, if there is one. `instead`: what to do, if it is not to open a menu. That one is also tapped, and a tap would be lost in the same way.
function holdable(name, bubble, items, strip = () => null, instead) {
  let [timer, from, opened] = [];
  bubble.dataset.holds = name;
  bubble.hold = (at) => (instead ? instead() : openMenu(bubble, at, items(), true, strip()));
  const stop = () => clearTimeout(timer);
  const live = () => (bubble.isConnected ? bubble : [...root.querySelectorAll('[data-holds]')].find((b) => b.dataset.holds === name));
  bubble.addEventListener('contextmenu', (e) => {
    const text = getSelection();
    if (e.pointerType === 'mouse' && (text.toString() && text.containsNode(e.target, true) || e.target.closest('a'))) return;      // on a text that is selected, or an address, the browser's own menu
    e.preventDefault();
    stop();
    if (instead) { if (e.pointerType !== 'touch' || !opened) { opened = true; instead(); } return; }
    if (!bubble.classList.contains('held')) openMenu(bubble, e.clientX || e.clientY ? { x: e.clientX, y: e.clientY } : bubble.getBoundingClientRect(), items(), e.pointerType === 'touch', strip());
  });
  // iPhone does not turn a long press into a right click.
  bubble.addEventListener('touchstart', (e) => {
    if (e.touches.length > 1) return stop();
    opened = false;
    from = { x: e.touches[0].clientX, y: e.touches[0].clientY };
    timer = setTimeout(() => {
      const now = live();
      if (!now) return;
      opened = true;
      buzz(18);
      now.hold(from);
    }, HOLD);
  }, { passive: true });
  bubble.addEventListener('touchmove', (e) => { if (from && Math.hypot(e.touches[0].clientX - from.x, e.touches[0].clientY - from.y) > 9) { stop(); from = null; } }, { passive: true });
  bubble.addEventListener('touchend', (e) => {
    stop();
    if (opened || bubble.classList.contains('held')) e.preventDefault();
    else if (instead && from && !bubble.isConnected) { e.preventDefault(); live()?.click(); }
  });
  bubble.addEventListener('touchcancel', stop);
  return bubble;
}

// --- what comes with a message: a photo, a voice or a file. Each one is brought once, and is always the same element: a conversation is
// painted again and again. Before it comes its place is already there, of its size, so that nothing moves. Photos and voices are brought
// when they are about to be seen; files, and anything from someone who was not let in yet, only if they are asked for.
const things = new Map();
const nearby = new IntersectionObserver((all) => { for (const { isIntersecting, target } of all) if (isIntersecting) { nearby.unobserve(target); target.bring(); } });
const kinds = { photo: ['image/jpeg', photoOf], video: ['video/mp4', videoOf], voice: ['audio/mp4', voiceOf], file: ['application/octet-stream', fileOf] };
function thingOf(m) {
  const name = `${m.from}|${m.once ?? m.id}`;      // the same while it is on its way and afterwards
  if (things.has(name)) return things.get(name);
  const [type, make] = kinds[m.content.type];
  const one = { m, bytes: null, url: null, say() {}, far() {}, ready() {}, heed() {} };
  one.frame = make(one, m);
  one.have = (bytes) => { one.bytes = bytes; one.url = URL.createObjectURL(new Blob([bytes], { type: type === 'audio/mp4' && isWebm(bytes) ? 'audio/webm' : type })); one.say(''); one.ready(); };
  let coming;
  one.frame.bring = () => (one.url ? null : coming ??= (one.say(''), client.file(m.content, (share) => { one.far(share); one.heed(share); })).then(one.have, ({ code, message }) => {
    one.gone = code === 'gone';
    one.shut = /can’t be opened|not a photo/.test(message);
    one.say(one.gone ? 'Not available any more' : one.shut ? 'This can’t be opened' : 'Tap to try again');
  }).finally(() => { coming = null; }));
  // Of a video only its still photo comes by itself. The video, when it is tapped.
  if (m.content.type === 'video') {
    one.whole = one.frame.bring;
    let asked;
    one.frame.bring = () => (one.stilled ? null : asked ??= client.file({ type: 'photo', ...m.content.poster }).then(one.still, ({ code }) => one.say(code === 'gone' ? 'Not available any more' : 'Tap to try again')).finally(() => { asked = null; }));
  }
  one.show = (ask) => { if (!(m.content.type === 'video' ? one.stilled : one.url) && m.content.type !== 'file') { if (ask) one.say('Tap to see it', true); else nearby.observe(one.frame); } return one.frame; };
  things.set(name, one);
  return one;
}
// All of them are as wide as the words under them. One that is very tall shows its middle there, and the whole of it when it is opened.
const sized = (frame, w, high) => Object.assign(frame.style, { width: '250px', height: `${within(high * 250 / w, 90, 350)}px` });
function photoOf(one, { content: { w, h: high } }) {
  const [image, note] = [h('img', { alt: '', draggable: false }), h('span')];
  const frame = h('button', { type: 'button', className: 'shot', 'aria-label': 'Open photo', onclick: () => (one.url ? openPhoto(one, one.m) : frame.bring()) }, image, note);
  sized(frame, w, high);
  one.say = (words) => note.replaceChildren(words);
  one.ready = () => { image.src = one.url; };
  return frame;
}
function videoOf(one, { content: { w, h: high, seconds } }) {
  const [image, note, play] = [h('img', { alt: '', draggable: false }), h('span'), h('b', { className: 'roll' }, triangle())];
  const frame = h('button', { type: 'button', className: 'shot clip', 'aria-label': 'Play video', onclick: async () => {
    if (!one.stilled) return frame.bring();
    if (!one.url) await one.whole();
    if (one.url && frame.isConnected) openVideo(one, one.m);
  } }, image, play, note, h('small', {}, spoken(seconds)));
  sized(frame, w, high);
  one.say = (words) => { note.replaceChildren(words); play.hidden = !!words; };
  one.far = (share) => one.say(share < 1 ? `${Math.round(share * 100)}%` : '');
  one.still = (bytes) => { one.stilled = true; image.src = URL.createObjectURL(new Blob([bytes], { type: 'image/jpeg' })); one.say(''); };
  return frame;
}
function openVideo(one, m) {
  speaking?.pause();
  const video = h('video', { src: one.url, controls: true, autoplay: true, playsInline: true, 'aria-label': plainOf(m.content.text ?? '') || 'Video' });
  const shown = h('dialog', { className: 'viewer', onclose: () => shown.remove() }, video, h('div', { className: 'over-photo' },
    h('button', { type: 'button', 'aria-label': 'Close', onclick: () => shown.remove() }, icon('M6 6l12 12', 'M18 6 6 18')),
    h('button', { type: 'button', 'aria-label': 'Save', onclick: () => keep(one) }, icon('M12 4v11', 'M7 10.5l5 5 5-5', 'M5 20h14'))));
  document.body.append(shown);
  shown.tabIndex = -1;
  shown.showModal();
  shown.focus();
  video.play().catch(() => {});      // if it was long in coming, the phone waits for a tap
}
// One voice at a time.
let speaking = null;
const triangle = () => { const i = icon('M8 5.2v13.6L19 12z'); i.classList.add('full'); return i; };
function voiceOf(one, { content: { seconds, wave } }) {
  const audio = new Audio();
  const bars = wave.map((n) => { const bar = h('i'); bar.style.height = `${3 + n / 31 * 21}px`; return bar; });
  const [time, play] = [h('small', {}, spoken(seconds)), h('button', { type: 'button', className: 'play', 'aria-label': 'Play', onclick: () => (audio.paused ? start() : audio.pause()) }, triangle())];
  const line = h('button', { type: 'button', className: 'wave', 'aria-label': 'Go to another moment', onclick: (e) => { const r = line.getBoundingClientRect(); const at = e.detail ? within((e.clientX - r.left) / r.width, 0, .99) : 0; if (one.url) audio.currentTime = at * whole(); if (audio.paused) start(); else paintIt(); } }, bars);
  const whole = () => (Number.isFinite(audio.duration) && audio.duration > 0 ? audio.duration : seconds);
  const paintIt = () => {
    const at = audio.currentTime / whole();
    bars.forEach((bar, i) => bar.classList.toggle('heard', at > 0 && i / bars.length <= at));
    time.replaceChildren(spoken(audio.paused && !audio.currentTime ? seconds : Math.min(audio.currentTime, seconds)));
    if (!audio.paused) requestAnimationFrame(paintIt);
  };
  async function start() {
    if (!one.url) await frame.bring();
    if (!one.url) return;
    if (speaking !== audio) speaking?.pause();
    speaking = audio;
    await audio.play().catch(() => {});
  }
  const mark = (on) => { play.replaceChildren(on ? icon('M8.5 5.5v13', 'M15.5 5.5v13') : triangle()); play.ariaLabel = on ? 'Pause' : 'Play'; paintIt(); };
  audio.addEventListener('play', () => mark(true));
  audio.addEventListener('pause', () => mark(false));
  audio.addEventListener('ended', () => { audio.currentTime = 0; mark(false); });
  one.say = (words, ask) => time.replaceChildren(words && !ask ? words : spoken(seconds));
  one.ready = () => { audio.src = one.url; };
  const frame = h('div', { className: 'spoken' }, play, h('div', {}, line, time));
  return frame;
}
const weigh = (n) => (n < 1000 ? `${n} B` : n < 1_000_000 ? `${Math.round(n / 1000)} KB` : `${(n / 1_000_000).toFixed(1)} MB`);
const ending = (name) => name.match(/\.([\p{L}\p{N}]{1,5})$/u)?.[1].toLowerCase() ?? 'file';
const paper = (name) => h('b', { className: 'paper' }, ending(name));
// A file is never opened here: it is kept, and whoever gets it does what they want with it.
function fileOf(one, { content: { name, size } }) {
  const note = h('small', {}, weigh(size));
  const frame = h('button', { type: 'button', className: 'doc', 'aria-label': `Save ${name}`, onclick: () => takeOut(one) }, paper(name), h('span', {}, name, note));
  one.say = (words) => note.replaceChildren(words || weigh(size));
  one.far = (share) => note.replaceChildren(share < 1 ? `${Math.round(share * 100)}%` : weigh(size));
  return frame;
}
const TYPES = { pdf: 'application/pdf', txt: 'text/plain', zip: 'application/zip', mp4: 'video/mp4', mov: 'video/quicktime', mp3: 'audio/mpeg', csv: 'text/csv', png: 'image/png' };
// On a phone, what the phone does with a file: keep it, or send it elsewhere.
async function keep({ m, bytes }) {
  const stamp = () => `remitalk-${new Date(m.when).toISOString().slice(0, 19).replace(/\D/g, '')}`;
  const [name, type] = m.content.type === 'photo' ? [`${stamp()}.jpg`, 'image/jpeg'] : m.content.type === 'video' ? [`${stamp()}.mp4`, 'video/mp4'] : [m.content.name, TYPES[ending(m.content.name)] ?? 'application/octet-stream'];
  const file = new File([bytes], name, { type });
  if (matchMedia('(pointer: coarse)').matches && navigator.canShare?.({ files: [file] })) return navigator.share({ files: [file] }).catch(() => {});
  save(name, file);
}
function openPhoto(one, m) {
  const image = h('img', { src: one.url, alt: plainOf(m.content.text ?? '') || 'Photo', draggable: false });
  const shown = h('dialog', { className: 'viewer', onclose: () => shown.remove() }, image, h('div', { className: 'over-photo' },
    h('button', { type: 'button', 'aria-label': 'Close', onclick: () => shown.remove() }, icon('M6 6l12 12', 'M18 6 6 18')),
    h('button', { type: 'button', 'aria-label': 'Save', onclick: () => keep(one) }, icon('M12 4v11', 'M7 10.5l5 5 5-5', 'M5 20h14'))));
  document.body.append(shown);
  shown.tabIndex = -1;
  shown.showModal();
  shown.focus();      // and not the first of its buttons
  zoomable(shown, image);
}
// Two fingers, two taps or the wheel bring it closer; one finger moves it, or drags it down to close it. `aside`: what to do when one finger goes to
// a side, if there is something there: { move(x), end(x, speed) }. Gives what changes the picture for another.
function zoomable(stage, image, { shut = () => stage.remove(), aside } = {}) {
  const fingers = new Map();
  let [near, x, y, last, tap, way] = [1, 0, 0, null, 0, null];
  const put = (soft) => {
    image.style.transition = soft ? 'transform .2s' : 'none';
    image.style.transform = `translate(${x}px, ${y}px) scale(${near})`;
    stage.style.setProperty('--dark', near > 1 ? 1 : Math.max(.3, 1 - Math.abs(y) / 500));
  };
  const hold = () => { const room = (size, whole) => Math.max(0, (size * near - whole) / 2); const [a, b] = [room(image.offsetWidth, stage.clientWidth), room(image.offsetHeight, stage.clientHeight)]; [x, y] = [within(x, -a, a), within(y, -b, b)]; };
  const zoom = (by, at) => { const next = within(near * by, 1, 5); const [cx, cy] = [at.x - stage.clientWidth / 2, at.y - stage.clientHeight / 2]; x = cx - (cx - x) * next / near; y = cy - (cy - y) * next / near; near = next; };
  const middle = () => { const all = [...fingers.values()]; return { n: all.length, x: all.reduce((s, f) => s + f.x, 0) / all.length, y: all.reduce((s, f) => s + f.y, 0) / all.length, far: all.length > 1 ? Math.hypot(all[0].x - all[1].x, all[0].y - all[1].y) : 0 }; };
  stage.addEventListener('pointerdown', (e) => {
    if (e.target.closest('button, a, video')) return;
    if (way === 'x') aside.end(0, 0);
    way = null;
    fingers.set(e.pointerId, { x: e.clientX, y: e.clientY, from: e.clientY, left: e.clientX, at: e.timeStamp });
    last = middle();
  });
  stage.addEventListener('pointermove', (e) => {
    const finger = fingers.get(e.pointerId);
    if (!finger) return;
    Object.assign(finger, { x: e.clientX, y: e.clientY, moved: finger.moved || Math.hypot(e.clientX - finger.left, e.clientY - finger.from) > 6 });
    const now = middle();
    const [dx, dy] = [finger.x - finger.left, finger.y - finger.from];
    if (aside && near === 1 && fingers.size === 1 && !way && finger.moved) way = Math.abs(dx) > Math.abs(dy) ? 'x' : 'y';
    if (way === 'x') { last = now; return aside.move(dx); }
    if (now.far && last.far) zoom(now.far / last.far, now);
    if (near > 1) x += now.x - last.x;
    y += now.y - last.y;
    if (near > 1) hold();
    last = now;
    put();
  });
  for (const type of ['pointerup', 'pointercancel']) stage.addEventListener(type, (e) => {
    const finger = fingers.get(e.pointerId);
    if (!fingers.delete(e.pointerId)) return;
    if (fingers.size) { last = middle(); return; }
    const went = way;
    way = null;
    if (went === 'x') { const dx = finger.x - finger.left; return type === 'pointerup' ? aside.end(dx, dx / Math.max(1, e.timeStamp - finger.at)) : aside.end(0, 0); }
    if (near === 1 && Math.abs(y) > 110) return shut();
    if (type === 'pointerup' && !finger.moved) {
      if (e.pointerType === 'mouse' && e.target !== image && !e.target.closest('.about')) return shut();
      if (Date.now() - tap < 300) { zoom(near > 1 ? 1 / near : 2.5, finger); tap = 0; } else tap = Date.now();
    }
    if (near === 1) [x, y] = [0, 0]; else hold();
    put(true);
  });
  stage.addEventListener('wheel', (e) => { e.preventDefault(); zoom(Math.exp(-e.deltaY / 300), { x: e.clientX, y: e.clientY }); if (near === 1) [x, y] = [0, 0]; else hold(); put(); }, { passive: false });
  return (next) => { image = next; [near, x, y, tap, way] = [1, 0, 0, 0, null]; stage.style.removeProperty('--dark'); };
}
// --- what was sent in a chat: photos and videos, files, and links. It is put together here, going over the whole conversation, the newest first.
// Small photos, for where there are many. The one that came with it, or else the whole of it made small here: of those only the small one is kept,
// because hundreds as large as they come are more than a phone can hold. By where they are: { url, gone, shut }.
const littles = new Map();
function littleFor({ from, once, id, content }) {
  const where = content.poster ?? content;
  const one = littles.get(where.file) ?? {};
  littles.set(where.file, one);
  one.bring = () => (one.url || one.gone || one.shut ? one : one.coming ??= (async () => {
    try {
      let bytes = !content.poster && things.get(`${from}|${once ?? id}`)?.bytes || await client.file({ ...where, type: 'photo' });
      if (!content.poster) { const image = await createImageBitmap(new Blob([bytes], { type: 'image/jpeg' })); bytes = await littleOf(image, image.width, image.height); image.close(); }
      one.url = URL.createObjectURL(new Blob([bytes], { type: 'image/jpeg' }));
    } catch ({ code, message, name }) { one.gone = code === 'gone'; one.shut = /can’t be opened|not a photo/.test(message) || name === 'InvalidStateError'; }
    one.coming = null;
    return one;
  })());
  return one;
}
const wrongWith = (one) => (one.gone ? 'Not available any more' : one.shut ? 'This can’t be opened' : '');

// `shelf`: where one was, to be back there after going to the chat.
let shelf = null;
const shelfLine = (sub) => line('Media and files', { look: 'goes', run: () => { shelf = null; go({ name: 'media', with: sub }); } });
const BUBBLE = ['M4 5h16v11h-9l-4.5 4v-4H4z', 'M8 10.5h7', 'M12.4 7.9l2.6 2.6-2.6 2.6'];
const monthOf = (m) => written(m.when, { month: 'long', year: 'numeric' });
const isAPicture = (m) => ['photo', 'video'].includes(m.content.type);
// Where each one leads, and how it was written.
function linksIn(m) {
  const found = new Map();
  const look = (parts) => parts.forEach((one) => { if (one.as === 'a') found.set(one.to, String(one.of[0])); else if (one.of) look(one.of); });
  if (typeof m.content.text === 'string' && m.content.text.includes('.')) look(partsOf(m.content.text));
  return [...found];
}
const SHELVES = {
  media: { label: 'Media', none: 'No photos or videos' },
  files: { label: 'Files', none: 'No files' },
  links: { label: 'Links', none: 'No links' },
};
// Puts them in, in order, touching only what changed.
function inOrder(box, all) {
  let same = 0;
  while (same < all.length && box.childNodes[same] === all[same]) same++;
  if (same === all.length && same === box.childNodes.length) return;
  while (box.childNodes.length > same) box.lastChild.remove();
  box.append(...all.slice(same));
}
function shelfView(sub) {
  const many = isGroup(sub);
  const place = shelf ??= { tab: 'media', at: {} };
  const over = new AbortController();
  const [rows, months, links] = [new Map(), new Map(), new Map()];
  let [all, more, who, back_, opened, bringing, held, heldAt] = [[], true, null, place.at[place.tab] ?? 0, null, null, null, 0];
  const head = h('div', { className: 'who' }, barOf(sub));
  const body = h('div', { className: 'scroll dots shelf' });
  const foot = h('p', { role: 'status' });
  const tabs = h('div', { className: 'tabs', role: 'tablist' }, Object.entries(SHELVES).map(([name, { label }]) => h('button', { type: 'button', role: 'tab', 'data-tab': name, onclick: () => turn(name) }, label)));
  const whose = (m) => (isMe(m.from) ? 'You' : many ? called(m.from) : nameOf(who));
  const leave = () => { place.at[place.tab] = body.scrollTop; };
  const toChat = (m) => { leave(); go({ name: 'chat', with: sub, at: m.id }, false, true); };
  const goThere = (m) => h('button', { type: 'button', className: 'there', 'aria-label': 'Show in chat', onclick: () => toChat(m) }, icon(...BUBBLE));

  // What there is of each kind, the newest first: [{ m, to }, ...].
  const those = (tab) => all.toReversed().flatMap((m) => {
    if (m.deleted || !m.content || isNote(m)) return [];
    if (tab === 'media') return isAPicture(m) ? [{ m }] : [];
    if (tab === 'files') return m.content.type === 'file' ? [{ m }] : [];
    if (!links.has(m.id)) links.set(m.id, linksIn(m));
    return links.get(m.id).map(([to]) => ({ m, to }));
  });

  // Only the photos that are near what is seen are brought, some at a time, and the rest are let go: what goes by quickly is not asked for.
  const near = new Set();
  let asking = 0;
  function bring() {
    for (const tile of near) {
      if (asking >= 6) return;
      if (tile.asked || !tile.near) continue;
      tile.asked = true;
      asking++;
      Promise.resolve(tile.little.bring()).finally(() => { asking--; tile.asked = false; tile.put(); if (!over.signal.aborted && (tile.little.url || wrongWith(tile.little))) bring(); });
    }
  }
  const watch = new IntersectionObserver((seen) => {
    for (const { isIntersecting, target } of seen) { target.near = isIntersecting; if (isIntersecting && !wrongWith(target.little)) near.add(target); else near.delete(target); target.put(); }
    clearTimeout(bringing);
    bringing = setTimeout(bring, 90);
  }, { root: body, rootMargin: '400px 0px' });
  const make = {
    media({ m }) {
      const [image, note, clip] = [h('img', { alt: '', draggable: false }), h('span'), m.content.type === 'video'];
      const tile = h('button', { type: 'button', className: `tile ${clip ? 'clip' : ''}`, 'aria-label': clip ? 'Open video' : 'Open photo', onclick: () => deeper(m) }, image, note, clip && h('small', {}, triangle(), spoken(m.content.seconds)));
      tile.little = littleFor(m);
      tile.put = () => {
        const { url } = tile.little;
        if (tile.near && url) { if (image.src !== url) image.src = url; } else image.removeAttribute('src');
        if (url || wrongWith(tile.little)) near.delete(tile);
        tile.classList.toggle('none', !!wrongWith(tile.little));
        note.replaceChildren(wrongWith(tile.little));
      };
      watch.observe(tile);
      return tile;
    },
    files({ m }) {
      const one = thingOf(m);
      const note = h('span');
      const say = (share) => { note.replaceChildren(share < 1 ? `${Math.round(share * 100)}%` : wrongWith(one) || `${weigh(m.content.size)} · ${whose(m)}`); row.classList.toggle('none', !!wrongWith(one)); };
      const row = h('div', { className: 'row kept' }, h('button', { type: 'button', className: 'does', 'aria-label': `Save ${m.content.name}`, onclick: async () => { one.heed = say; await takeOut(one); say(); } },
        paper(m.content.name), h('b', {}, m.content.name), note, h('time', {}, when(m.when))), goThere(m));
      say();
      return row;
    },
    links({ m, to }) {
      const { host, pathname, search } = new URL(to);
      const said = links.get(m.id).reduce((text, [, address]) => text.replace(address, ''), plainOf(m.content.text)).replace(/\s+/g, ' ').trim();
      let path = pathname + search;
      try { path = decodeURIComponent(path); } catch { /* as it is */ }
      return h('div', { className: 'row kept' }, h('a', { className: 'does', href: to, target: '_blank', rel: 'noopener noreferrer' }, h('i', { className: 'paper chain' }, icon('M10 14a4.2 4.2 0 0 0 6 0l3-3a4.2 4.2 0 0 0-6-6l-1.2 1.2', 'M14 10a4.2 4.2 0 0 0-6 0l-3 3a4.2 4.2 0 0 0 6 6l1.2-1.2')),
        h('b', {}, host.replace(/^www\./, ''), h('u', {}, path === '/' ? '' : path)), h('span', {}, `${whose(m)}${said ? `: ${said}` : ''}`), h('time', {}, when(m.when))), goThere(m));
    },
  };
  // Each month with what is in it: so the bar of the next one pushes this one out, instead of covering it.
  function paint() {
    const { tab } = place;
    for (const one of tabs.children) one.ariaSelected = String(one.dataset.tab === tab);
    const [list, sorted] = [those(tab), new Map()];
    for (const one of list) {
      const [month, name] = [monthOf(one.m), `${tab} ${one.m.id} ${one.to ?? ''}`];
      if (!rows.has(name)) { rows.set(name, make[tab](one)); rows.get(name).dataset.of = one.m.id; }
      if (!sorted.has(month)) sorted.set(month, []);
      sorted.get(month).push(rows.get(name));
    }
    // What is seen stays where it is, whatever comes above it or goes. It is always the same one until someone moves the list: each photo that comes
    // sends the last of every line to the next.
    const top = body.getBoundingClientRect().top;
    if (!held?.isConnected || Math.abs(body.scrollTop - heldAt) >= 1) held = body.scrollTop > 0 && [...body.querySelectorAll('[data-of]')].find((row) => row.getBoundingClientRect().bottom > top + 40);
    const was = held && held.getBoundingClientRect().top;
    for (const [month, its] of sorted) {
      const name = `${tab} ${month}`;
      if (!months.has(name)) months.set(name, h('section', {}, h('h2', { className: 'month' }, month), h('div', { className: tab === 'media' ? 'tiles' : 'people' })));
      inOrder(months.get(name).lastChild, its);
    }
    foot.className = list.length ? 'coming' : 'empty';
    foot.replaceChildren(more ? 'Loading…' : list.length ? '' : SHELVES[tab].none);
    foot.hidden = !more && list.length > 0;
    inOrder(body, [...[...sorted.keys()].map((month) => months.get(`${tab} ${month}`)), foot]);
    const moved = held?.isConnected ? held.getBoundingClientRect().top - was : 0;
    if (Math.abs(moved) >= 1) body.scrollTop += moved;
    heldAt = body.scrollTop;
  }
  function turn(tab) {
    leave();
    [place.tab, back_] = [tab, 0];
    paint();
    body.scrollTop = place.at[tab] ?? 0;
  }
  // Back from the chat: to where one was, as soon as there is that much, unless one goes somewhere else meanwhile.
  function comeBack() {
    if (!back_) return;
    body.scrollTop = back_;
    if (Math.abs(body.scrollTop - back_) < 2 || !more) back_ = 0;
  }
  for (const type of ['touchmove', 'wheel']) body.addEventListener(type, () => { back_ = 0; }, { passive: true });

  // One of them, with the others at its sides: a step further, as looking for words in a chat.
  function deeper(m) { history.pushState({ ...history.state, step: 'photo', photo: m.id }, ''); open_(); }
  function open_() {
    const m = !opened && all.find((x) => x.id === history.state?.photo);
    if (!m || m.deleted) return;
    opened = openAmong(m, () => those('media').map((x) => x.m), {
      whose, toChat,
      seen: (id) => { if (history.state.photo !== id) history.replaceState({ ...history.state, photo: id }, ''); rows.get(`media ${id} `)?.scrollIntoView({ block: 'nearest' }); },
      shut: () => { opened = null; if (deep()) history.go(-1); },
    });
  }
  function step(n) { opened = null; if (n) open_(); }      // what was open is not there any more: see popstate
  async function load() {
    try {
      if (!many) who = await client.person(sub);
      fill(head, headOf(many ? { group: await client.groupOf(sub) } : who));
      await client.whole(sub, (now, rest) => {
        if (over.signal.aborted) return;
        [all, more] = [now, rest];
        paint();
        comeBack();
        if (opened) opened.again(); else if (deep()) open_();
      }, over.signal);
      if (deep() && !opened && !over.signal.aborted) history.go(-1);      // it is not there any more
      bring();
    } catch (error) { if (!over.signal.aborted && !/connection/i.test(error.message)) body.replaceChildren(h('p', { className: 'empty wrong' }, plain(error))); }      // without a line it goes on when it is back
  }
  paint();
  state.chat = { sub, load, step, quit: () => { over.abort(); watch.disconnect(); clearTimeout(bringing); document.querySelector('.among')?.remove(); } };
  const view = win(h('header', { className: 'bar back chat shelved' }, back({ name: many ? 'group' : 'profile', with: sub }), head), tabs, body);
  view.addEventListener('shown', load);
  return view;
}
// Brings the whole of something, if it is not here yet, and keeps it. If it was long in coming, the phone wants another tap.
async function takeOut(one) {
  if (!one.url) await (one.whole ?? one.frame.bring)();
  if (one.url && (navigator.userActivation?.isActive ?? true)) await keep(one);
}
// A photo or a video with the ones before and after. To a side it goes to the next, and down it closes.
function openAmong(first, list, { whose, seen, toChat, shut }) {
  let [now, at, playing] = [first, 0, null];
  const [track, about] = [h('div', { className: 'track' }), h('div', { className: 'about' })];
  const over = (label, onclick, ...paths) => h('button', { type: 'button', 'aria-label': label, onclick }, icon(...paths));
  const close = () => { if (!shown.isConnected) return; shown.remove(); shut(); };
  const save = over('Save', async () => { const one = thingOf(now); const m = now; one.heed = (share) => { if (m === now) percent(share); }; await takeOut(one); if (m === now) percent(1); }, 'M12 4v11', 'M7 10.5l5 5 5-5', 'M5 20h14');
  const [newer, older] = [over('Newer', () => step(-1), 'M15.25 5.5 8.75 12l6.5 6.5'), over('Older', () => step(1), 'M8.75 5.5l6.5 6.5-6.5 6.5')];
  const shown = h('dialog', { className: 'viewer among', oncancel: (e) => { e.preventDefault(); close(); } }, track, about, h('div', { className: 'sides' }, newer, older),
    h('div', { className: 'over-photo' }, over('Close', close, 'M6 6l12 12', 'M18 6 6 18'), h('span', {}, over('Show in chat', () => { shown.remove(); toChat(now); }, ...BUBBLE), save)));
  const percent = (share) => { const note = track.children[1]?.querySelector('.roll, .far'); if (note) { if (share < 1) note.replaceChildren(`${Math.round(share * 100)}%`); else if (note.matches('.roll')) note.replaceChildren(triangle()); } };
  // The small one first, as large as the other will be, and then the other in its place. Those at the sides wait for their turn.
  function slide(m, whole) {
    const box = h('div', { className: 'slide' });
    if (!m) return box;
    const [little, one, clip, { w, h: high }] = [littleFor(m), thingOf(m), m.content.type === 'video', m.content];
    const image = h('img', { alt: plainOf(m.content.text ?? '') || (clip ? 'Video' : 'Photo'), draggable: false });
    image.style.setProperty('--ratio', w / high);
    image.style.setProperty('--wide', `${w}px`);
    box.image = image;
    const roll = clip && h('button', { type: 'button', className: 'roll', 'aria-label': 'Play', onclick: () => play(m, box) }, triangle());
    const put = () => {
      const wrong = wrongWith(clip ? little : one) || !one.url && wrongWith(little);
      if (m === now) save.hidden = !!wrong;
      if (wrong) return fill(box, h('p', {}, wrong));
      if (one.url && !clip) image.src = one.url; else if (little.url) image.src = little.url;
      fill(box, image.getAttribute('src') ? image : h('p', { className: 'far' }, 'Loading…'), image.getAttribute('src') && roll);
    };
    put();
    if (!little.url && !(one.url && !clip)) Promise.resolve(little.bring()).then(put);
    if (whole && !clip && !one.url) one.frame.bring().then(put);
    return box;
  }
  async function play(m, box) {
    const one = thingOf(m);
    one.heed = (share) => { if (m === now) percent(share); };
    if (!one.url) await one.whole();
    if (m !== now || !shown.isConnected) return;
    if (!one.url) { percent(1); if (wrongWith(one)) { fill(box, h('p', {}, wrongWith(one))); save.hidden = true; } return; }
    speaking?.pause();
    playing = h('video', { src: one.url, controls: true, autoplay: true, playsInline: true, 'aria-label': 'Video' });
    fill(box, playing);
    shown.classList.add('playing');
    playing.play().catch(() => {});      // if it was long in coming, the phone waits for a tap
  }
  const turnTo = zoomable(shown, track, { shut: close, aside: { move: (x) => { arrive(); track.style.transition = 'none'; track.style.translate = `${x}px 0`; }, end: (x, speed) => step(Math.abs(x) > 70 || Math.abs(speed) > .4 && Math.abs(x) > 20 ? (x < 0 ? 1 : -1) : 0, true) } });
  function paint() {
    const all = list();
    at = all.findIndex((m) => m.id === now.id);
    playing?.pause();
    playing = null;
    track.style.transition = 'none';
    track.style.translate = '';
    fill(track, slide(all[at - 1]), slide(now, true), slide(all[at + 1]));
    shown.classList.remove('playing');
    turnTo(track.children[1].image);
    [newer.disabled, older.disabled] = [at < 1, at >= all.length - 1];
    fill(about, h('b', {}, whose(now)), h('time', {}, `${day(now.when)}, ${clock(now.when)}`), now.content.text && h('p', {}, worded(now.content.text)));
    seen(now.id);
  }
  let going = 0;
  function arrive() { if (!going) return; clearTimeout(going); going = 0; paint(); }      // whoever goes on before it gets there does not wait
  function step(by, gently) {
    arrive();
    const next = by && list()[at + by];
    if (!gently || !swift) { if (next) { now = next; paint(); } else track.style.translate = ''; return; }
    track.style.transition = 'translate .2s cubic-bezier(.3, 0, .2, 1)';
    track.style.translate = next ? `${-by * 100}vw 0` : '0px 0';
    if (next) { now = next; going = setTimeout(arrive, 200); }
  }
  // Something came, or was deleted, while it was open. What was next takes the place of what is not there any more.
  function again() {
    const all = list();
    const place = all.findIndex((m) => m.id === now.id);
    if (place >= 0) { at = place; [newer.disabled, older.disabled] = [at < 1, at >= all.length - 1]; if (!playing && (!track.children[0].firstChild && at > 0 || !track.children[2].firstChild && at < all.length - 1)) { const [a, , c] = track.children; if (!a.firstChild) a.replaceWith(slide(all[at - 1])); if (!c.firstChild) c.replaceWith(slide(all[at + 1])); } return; }
    if (!all.length) return close();
    now = all[Math.min(at, all.length - 1)];
    paint();
  }
  shown.addEventListener('keydown', (e) => { if (e.key === 'ArrowLeft') step(-1); if (e.key === 'ArrowRight') step(1); });
  document.body.append(shown);
  shown.tabIndex = -1;
  shown.showModal();
  shown.focus();
  paint();
  return { again };
}
const dispatch = (sub, m) => (m.packed ? client.sendFile(sub, m.packed, m.content.text, m.id, m.content.to, thingOf(m).far) : client.send(sub, m.content.text, m.id, m.content.to));

// --- a conversation. `DRAWN`: how many messages when it is opened. `MORE`: how many each time one goes further.
const [DRAWN, MORE] = [100, 60];
function chatView(sub) {
  const many = isGroup(sub);
  const { at } = state.view;      // one message to go to, and back from it to where it was seen
  const cameFrom = !!at && history.state?.under?.startsWith('media');
  const talk = h('div', { className: `scroll dots talk ${many ? 'many' : ''}`, id: 'talk' });
  const head = h('button', { type: 'button', className: 'who', onclick: () => { if (here.group?.status !== 'invited') go({ name: many ? 'group' : 'profile', with: sub }); } }, barOf(sub));
  const input = focusStill(h('textarea', { className: 'field', rows: 1, placeholder: 'Message', maxLength: 4000, 'aria-label': 'Message' }));
  const sendIt = h('button', { type: 'button', className: 'send', disabled: true, 'aria-label': 'Send', onclick: () => (here.voice ? say() : write()) }, icon('M12 19V5', 'M5.5 11.5 12 5l6.5 6.5'));
  const answering = h('div', { className: 'answering dots', hidden: true });      // a tab on top of the field, as in the global chat
  const attached = h('div', { className: 'answering dots', hidden: true });      // the photo or the file that is about to go
  // On a phone each of these opens what the phone has for it: its menu, with photos, camera and files, or the camera at once.
  // The first is on top of the clip, though it is not seen, because that is where iPhone puts its menu.
  const picker = (more) => { const pick = h('input', { type: 'file', tabIndex: -1, 'aria-hidden': 'true', onchange: () => { attach(pick.files[0]); pick.value = ''; }, ...more }); return pick; };
  const [chosen, taken] = [picker({ className: 'unseen' }), picker({ accept: 'image/*', capture: 'environment', hidden: true })];
  const tool = (label, look, onclick, ...paths) => h('button', { type: 'button', className: `btn icon tool ${look}`, 'aria-label': label, onclick }, icon(...paths));
  const clip = tool('Add a photo or a file', '', () => openMenuOf(chosen), 'M20 11.5l-8.2 8.2a5 5 0 0 1-7.1-7.1l8.5-8.5a3.3 3.3 0 0 1 4.7 4.7l-8.4 8.4a1.7 1.7 0 0 1-2.4-2.4l7.6-7.6');
  const camera = tool('Take a photo', 'camera', () => taken.click(), 'M4 7.5h3.6L9.2 5h5.6l1.6 2.5H20A1.5 1.5 0 0 1 21.5 9v9a1.5 1.5 0 0 1-1.5 1.5H4A1.5 1.5 0 0 1 2.5 18V9A1.5 1.5 0 0 1 4 7.5z', 'M12 9.8a3.5 3.5 0 1 0 0 7 3.5 3.5 0 0 0 0-7');
  const mic = tool('Record a voice message', 'mic', (e) => { if (e.detail) return; listen(); if (here.voice) here.voice.held = false; }, 'M12 3.5a2.8 2.8 0 0 0-2.8 2.8v5.4a2.8 2.8 0 0 0 5.6 0V6.3A2.8 2.8 0 0 0 12 3.5', 'M5.8 11.5a6.2 6.2 0 0 0 12.4 0', 'M12 17.7v3');
  const bin = tool('Discard', 'danger', () => hush(), 'M4.5 7h15', 'M9 7V4.5h6V7', 'M6.5 7l.9 12.5h9.2L17.5 7');
  const [lasts, waves] = [h('b', {}, '0:00'), h('canvas')];
  // How it will look, while it is written. A field only has one kind of letter, so what is seen is behind it, letter under letter, with the signs in
  // grey, and the field keeps the cursor. Only if there is something to show: otherwise the field is just a field.
  const [ink, ghost] = [h('div'), h('div', { className: 'field ghost', 'aria-hidden': 'true', hidden: true })];
  ghost.append(ink);
  const inked = (parts) => parts.map((one) => (typeof one === 'string' ? one : ['sign', 'quote'].includes(one.as) ? h('span', { className: `typed-${one.as}` }, inked(one.of)) : h(one.as, {}, inked(one.of))));
  function showInk() {
    const parts = typedOf(input.value);
    const some = !!parts;
    ghost.hidden = !some;
    input.classList.toggle('inked', some);
    if (!some) return;
    // In some types bold is wider, and then what comes after would not be where the cursor is.
    if (!ghost.style.getPropertyValue('--b')) for (const as of ['b', 'i']) {
      const [one, other] = [h('span', {}, 'n'.repeat(20)), h('span', {}, h(as, {}, 'n'.repeat(20)))];
      fill(ink, h('div', {}, one), h('div', {}, other));
      ghost.style.setProperty(`--${as}`, `${(one.getBoundingClientRect().width - other.getBoundingClientRect().width) / 20}px`);
    }
    fill(ink, inked(parts), '\u200b');      // so that an empty last line is there too
    ghost.style.paddingRight = `${10 + Math.max(0, input.offsetWidth - input.clientWidth - 3)}px`;      // what a scroll bar takes
    follow();
  }
  const follow = () => { ink.style.transform = `translateY(${-input.scrollTop}px)`; };
  input.addEventListener('scroll', follow, { passive: true });
  const heardNow = h('div', { className: 'recording away', role: 'status' }, h('i'), lasts, waves, h('span', {}, '‹ Slide to cancel'));
  const foot = h('div', { className: 'foot' }, answering, attached, h('div', { className: 'write' }, h('div', { className: 'slot' }, clip, bin, chosen), h('div', { className: 'paper-line' }, ghost, input, heardNow), h('div', { className: 'slot fold' }, camera, taken), h('div', { className: 'slot' }, mic, sendIt)));
  foot.addEventListener('transitionend', (e) => { if (e.propertyName === 'width') grow(); });      // the words may fit in fewer lines now
  const shut = h('p', { className: 'shut', hidden: true });
  const below = h('i', { className: 'num', hidden: true });
  const down = h('button', { type: 'button', className: 'down', hidden: true, 'aria-label': 'Go to the last message', onclick: () => { if (far()) paint(); else talk.scrollTo({ top: talk.scrollHeight, behavior: 'smooth' }); } }, icon('M12 5v14', 'M5.5 12.5 12 19l6.5-6.5'), below);
  // `quotes`: messages that others answer and are further back than what was brought. `fresh`: how many came while looking up.
  const here = { sub, who: null, messages: [], more: false, top: null, end: null, going: null, can: false, newFrom: null, to: null, quotes: new Map(), fresh: 0, picked: new Map(), thing: null, voice: null, shy: false };
  state.chat = here;
  // What was not sent yet outlives this screen.
  const waiting = () => state.waiting.get(sub) ?? [];
  const whose = (m) => (m.from === client.me.sub ? 'You' : many ? called(m.from) : nameOf(here.who));

  // Only a stretch of the conversation is on the screen: with thousands of messages, each one that came would hold the app for seconds. `top` and `end`: the
  // first and the last that are drawn, by their names; without an end, it goes on to the last one there is, and grows with what comes.
  const placeOf = (id) => here.messages.findIndex((m) => m.id === id);
  const far = () => !!here.end;      // whether the end is not on the screen
  function stretch() {
    const last = here.messages.length - 1;
    let end = here.end ? placeOf(here.end) : last;
    if (end < 0) [end, here.end] = [last, null];
    let top = here.top ? placeOf(here.top) : -1;
    if (top < 0 || top > end) top = Math.max(0, end - DRAWN + 1);
    here.top = here.messages[top]?.id ?? null;
    return [top, end];
  }
  // Puts on the screen what is around that one, if it is not.
  async function near(id) {
    if (placeOf(id) < 0) take(await client.history(sub));      // it was brought for something else
    const [at, [top, end]] = [placeOf(id), stretch()];
    if (at < 0 || at >= top && at <= end && end - top < 3 * DRAWN) return;      // someone going one by one makes it longer and longer
    here.top = here.messages[Math.max(0, at - MORE)].id;
    here.end = at + MORE >= here.messages.length - 1 ? null : here.messages[at + MORE].id;
    paint('keep');
  }
  // On iPhone, a list that is still going after the finger left goes on to where it was going, whatever it is told. Held for a moment, it stops.
  function putAt(y) {
    if (isApplePhone) { talk.style.overflowY = 'hidden'; talk.scrollTop = y; void talk.offsetHeight; talk.style.overflowY = ''; }
    talk.scrollTop = y;
  }
  // The stretch grows before one gets to where it ends, and while nothing moves: if it is all still going, it waits, unless that is as far as it goes.
  let [growing, finger, moved] = [false, false, 0];
  for (const type of ['touchstart', 'touchend', 'touchcancel']) talk.addEventListener(type, (e) => { finger = type === 'touchstart' || e.touches.length > 0; }, { passive: true });
  const rest = async (up) => { while (state.chat === here && (finger || performance.now() - moved < 120) && (up ? talk.scrollTop : talk.scrollHeight - talk.scrollTop - talk.clientHeight) > 60) await new Promise((ok) => setTimeout(ok, 40)); };
  async function further(up) {
    if (growing || !here.messages.length) return;
    growing = true;
    try {
      if (up && !placeOf(here.top) && here.more) { here.more = false; take(await client.older(sub).catch((error) => { here.more = true; throw error; })); }
      if (up ? !stretch()[0] : !far()) return;
      await rest(up);
      if (state.chat !== here) return;
      const [top, end] = stretch();
      if (up) here.top = here.messages[Math.max(0, top - MORE)].id;
      else here.end = end + MORE >= here.messages.length - 1 ? null : here.messages[end + MORE].id;
      paint(up ? 'top' : 'keep');
      if (here.going) centre(true);      // on its way to a message, and there is more above it now
    } finally { growing = false; }
  }
  // Leaves it in the middle. From far away it does not fly over all there is in between: it comes from near.
  function centre(now) {
    const one = here.going && talk.querySelector(`[data-id="${here.going}"]`);
    if (!one) return;
    const [r, t] = [one.getBoundingClientRect(), talk.getBoundingClientRect()];
    const to = Math.max(0, Math.min(talk.scrollHeight - talk.clientHeight, talk.scrollTop + r.top + r.height / 2 - t.top - t.height / 2));
    const left = to - talk.scrollTop;
    if (now) return putAt(to);
    if (Math.abs(left) > t.height * 1.2) talk.scrollTop = to - Math.sign(left) * t.height * .5;
    talk.scrollTo({ top: to, behavior: swift ? 'smooth' : 'instant' });
  }
  let arriving;
  async function goTo(id, now) {
    here.going = id;
    clearTimeout(arriving);
    arriving = setTimeout(() => { here.going = null; }, 900);
    atEnd = false;
    await near(id);
    if (here.going === id) centre(now);
  }

  // The message another one answers. It always says what that message says, and not what whoever answers says it said.
  function quoted(id) {
    let m = here.messages.find((x) => x.id === id) ?? here.quotes.get(id);
    if (m === undefined) {
      here.quotes.set(id, m = null);
      client.message(sub, id).then((found) => { here.quotes.set(id, found ?? false); paint(true); }).catch(() => here.quotes.delete(id));
    }
    return m;
  }
  // As in RemiliaNET's global chat: an arrow goes up from the answer to a smaller line, with who said it and what.
  const quote = (m, onclick, look = '') => h('button', { type: 'button', className: `quote ${look}`, onclick }, icon('M4 21V8h13', 'M16 4.5 21 8l-5 3.5z'), h('span', {}, m && h('b', {}, `${whose(m)}: `), h('i', {}, m ? gist(m) : m === false ? 'Message not available' : '…')));
  async function show(id, now) {
    await goTo(id, now);
    const found = talk.querySelector(`[data-id="${id}"]`);
    if (!found) return;
    found.classList.remove('shown');
    void found.offsetWidth;      // so that it starts again if it was already lit
    found.classList.add('shown');
  }
  function answer(m) {
    here.to = m;
    answering.hidden = !m;
    fill(answering, m && h('div', {}, quote(m, () => show(m.id)), h('button', { type: 'button', className: 'close', 'aria-label': 'Cancel reply', onclick: () => { answer(null); input.focus({ preventScroll: true }); } }, icon('M6 6l12 12', 'M18 6 6 18'))));
    keep();
    if (m) input.focus({ preventScroll: true });
  }

  // --- reactions: a few, as in RemiliaNET's global chat, on top of the menu of a message. `picked`: what was just chosen and is on its way.
  function reactions(m) {
    const theirs = (m.reactions ?? []).find((r) => r.from !== client.me.sub)?.emoji ?? null;
    const mine = here.picked.has(m.id) ? here.picked.get(m.id).emoji : (m.reactions ?? []).find((r) => r.from === client.me.sub)?.emoji ?? null;
    return { mine, theirs };
  }
  async function react(m, emoji) {
    const pick = { emoji: reactions(m).mine === emoji ? null : emoji };      // the same one again takes it back
    here.picked.set(m.id, pick);
    paint(true);
    let wrong;
    try { await client.react(sub, m.id, pick.emoji); } catch (error) { wrong = error; }
    if (here.picked.get(m.id) === pick) here.picked.delete(m.id);
    await (inChat(sub) ?? here).update(true).catch(() => {});
    refreshList();
    if (wrong) tell('That didn’t work', plain(wrong));
  }
  const strip = (m) => h('div', { className: 'strip', role: 'group', 'aria-label': 'React' }, REACTIONS.map((emoji) => felt(h('button', { type: 'button', 'aria-label': `React with ${emoji}`, 'aria-pressed': String(reactions(m).mine === emoji), onclick: () => { closeMenu(); react(m, emoji); } }, h('span', {}, emoji)))));
  const canReact = (m) => m.seq && !m.deleted && here.can;
  // In a group, whose they are now, with what was just chosen. One's own is the last one, and the emojis go as in the strip: a chip that is tapped
  // stays under the finger.
  function reacted(m) {
    const { mine } = reactions(m);
    return [...(m.reactions ?? []).filter((r) => !isMe(r.from)), ...(mine ? [{ from: client.me.sub, emoji: mine }] : [])].sort((a, b) => REACTIONS.indexOf(a.emoji) - REACTIONS.indexOf(b.emoji));
  }
  // Only to see them, those of `emoji` first. Reacting is a tap on a chip, as with one person, and this is not in its way: it opens when a chip is
  // held, with a right click, or from the menu of the message.
  function whoReacted(m, emoji) {
    const all = reacted(m);
    if (all.length) open(h('h2', {}, 'Reactions'), h('div', { className: 'choices tall' }, all.sort((a, b) => (b.emoji === emoji) - (a.emoji === emoji)).map((r) => h('div', { className: 'opt' },
      face(isMe(r.from) ? { person: client.me, profile: client.me.profile } : someoneCalled(r.from), 'small'), h('span', {}, called(r.from, true)), h('b', { className: 'emoji' }, r.emoji)))));
  }
  function chips(m, own) {
    if (many) {
      const all = reacted(m);
      return all.length > 0 && h('div', { className: `chips ${own ? 'mine' : ''}` }, [...new Set(all.map((r) => r.emoji))].map((e) => {
        const by = all.filter((r) => r.emoji === e).map((r) => r.from);
        const see = () => whoReacted(m, e);
        return holdable(`${m.id}|${e}`, h('button', { type: 'button', 'aria-label': `${listed(by.map((one) => called(one, true)))} reacted with ${e}`, 'aria-pressed': String(by.some(isMe)), onclick: () => (canReact(m) ? react(m, e) : see()) },
          h('span', {}, e), by.length > 1 && String(by.length)), null, null, see);
      }));
    }
    const { mine, theirs } = reactions(m);
    const all = [...new Set([theirs, mine])].filter(Boolean);
    const who = (e) => [mine === e && 'You', theirs === e && nameOf(here.who)].filter(Boolean).join(' and ');
    return all.length > 0 && h('div', { className: `chips ${own ? 'mine' : ''}` }, all.map((e) => h('button', { type: 'button', 'aria-label': `${who(e)} reacted with ${e}`, 'aria-pressed': String(mine === e), disabled: !canReact(m), onclick: () => react(m, e) }, h('span', {}, e), mine === theirs && '2')));
  }

  // Before going in: what it is, who is there and who it comes from.
  function invitation({ by, members, bio, name, photo }) {
    const others = members.filter((m) => !isMe(m.sub));
    return h('div', { className: 'invitation' }, groupFace({ photo, members }, 'large'), h('b', {}, name), h('span', { className: 'handle' }, howMany({ members })), bio && h('p', {}, bio),
      h('div', { className: 'faces' }, others.slice(0, 8).map(({ sub }) => h('button', { type: 'button', onclick: () => go({ name: 'profile', with: sub }) }, face(someoneCalled(sub)), h('small', {}, called(sub))))), h('p', { className: 'small' }, `~${someoneCalled(by).person.handle} added you`));
  }
  function paint(stay) {
    if (here.group?.status === 'invited') return talk.replaceChildren(invitation(here.group));
    const about = held?.closest('[data-id]')?.dataset.id;
    const [height, at] = [talk.scrollHeight, talk.scrollTop];
    const [parts, mine] = [[], client.me.sub];
    if (!stay) here.top = here.end = null;      // to the end
    const [top, end] = stretch();
    const all = [...here.messages.slice(top, end + 1), ...(far() ? [] : waiting())];
    const after = far() ? here.messages[end + 1] : null;
    // Their pokes go among the messages, each at its time. Those from before the oldest one brought wait for it.
    // So does what only this person is told.
    const asides = [...(here.who ? client.friends.pokesFrom(sub).map((at) => ({ at, text: `${nameOf(here.who)} has poked you` })) : []), ...state.asides.get(sub) ?? []]
      .filter(({ at }) => (!top && !here.more || at > all[0]?.when) && (!after || at < after.when)).sort((a, b) => a.at - b.at);
    let previous, dated;
    const date = (at) => { if (at && dated !== day(at)) parts.push(h('div', { className: 'cut' }, dated = day(at))); };
    const poked = (until) => { while (asides[0]?.at < until) { const { at, text } = asides.shift(); date(at); parts.push(h('div', { className: 'told' }, text)); } };
    all.forEach((m, i) => {
      poked(m.when);
      date(m.when);
      if (isNote(m)) { parts.push(h('div', { className: 'told' }, told(m))); previous = null; return; }
      if (previous?.theirKey && m.theirKey && previous.theirKey !== m.theirKey) parts.push(h('div', { className: 'told' }, `${nameOf(here.who)}’s safety code changed`));
      if (m.id === here.newFrom) parts.push(h('div', { className: 'cut new' }, 'New'));
      if (m.missing) parts.push(h('div', { className: 'told' }, 'A message is missing'));
      const [own, next] = [m.from === mine, isNote(all[i + 1] ?? after) ? null : all[i + 1] ?? after];
      const thing = brings(m.content) && thingOf(m);
      // What did not go says so under it; a photo, on top of itself.
      const again = m.failed && ['photo', 'video'].includes(m.content.type) && h('button', { type: 'button', className: 'btn again', onclick: () => deliver(m) }, icon('M19 12a7 7 0 1 1-2.1-5', 'M17.5 3.5v4h-4'), 'Retry');
      const bubble = () => (thing ? h('div', { className: `bubble ${m.content.type}`, tabIndex: 0 }, again ? h('div', { className: 'unsent' }, thing.show(false), again) : thing.show(here.shy && !own), m.content.text && h('div', { className: 'words-of' }, worded(m.content.text, m.content.calls)))
        : h('div', { className: 'bubble', tabIndex: 0 }, m.content.type === 'text' ? worded(m.content.text, m.content.calls) : gist(m)));
      const { to } = m.content ?? {};
      if (many && !own && previous?.from !== m.from) parts.push(h('button', { type: 'button', className: 'author', onclick: () => aboutMember(here.group, here.group.members.find((x) => x.sub === m.from) ?? { sub: m.from }) }, face(someoneCalled(m.from)), h('b', { hue: someoneCalled(m.from).profile?.hue ?? 0 }, called(m.from)), called(m.from) !== handleOf(m.from) && h('span', { className: 'handle' }, handleOf(m.from))));
      if (to) parts.push(quote(quoted(to), () => show(to), own ? 'mine' : ''));
      parts.push(h('div', { className: `said ${own ? 'mine' : ''} ${previous?.from !== m.from ? 'first' : ''}`, 'data-id': m.id, hue: own ? here.hue : undefined },
        m.deleted ? h('div', { className: 'bubble gone' }, gist(m))
          : holdable(`${m.from}|${m.once ?? m.id}`, bubble(), () => real([
            m.seq && here.can && item('Reply', () => (find.on ? stepOut(() => answer(m)) : answer(m))),
            thing && thing.bytes && m.content.type !== 'voice' && item('Save', () => keep(thing)),
            m.content.text && item('Copy', () => navigator.clipboard.writeText(m.content.text)),
            many && !m.deleted && reacted(m).length > 0 && item(['Reactions', h('span', { className: 'now' }, String(reacted(m).length))], () => whoReacted(m)),
            own && m.seq && item('Delete', () => ask('Delete this message?', many ? 'It will be deleted for everyone.' : `It will be deleted for you and ${nameOf(here.who)}.`, 'Delete', async () => { await client.erase(sub, m.id); await update(true); refreshList(); }), { className: 'danger' }),
          ]), () => canReact(m) && strip(m))), !m.deleted && chips(m, own));
      if (m.failed) {
        if (!again) parts.push(h('div', { className: 'under mine' }, h('button', { type: 'button', className: 'wrong', onclick: () => deliver(m) }, 'Not sent · Retry')));
        if (m.reason) parts.push(h('div', { className: 'told wrong' }, m.reason));
      } else if (m.when && (!next || next.from !== m.from || !next.seq !== !m.seq || clock(next.when) !== clock(m.when))) {
        // A little clock until it is sent, and then the time. If it is quick, as it almost always is, the clock is never seen.
        parts.push(h('div', { className: `under ${own ? 'mine' : ''}` }, m.seq ? h('time', {}, clock(m.when)) : h('span', { className: 'sending', role: 'img', 'aria-label': 'Sending' }, icon('M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18', 'M12 7v5l3 2'))));
      }
      previous = m;
    });
    poked(Infinity);
    if (!far()) {
      const last = previous?.theirKey;
      if (last && here.who?.person.keys.has(here.who.person.keyId) && last !== here.who.person.keyId && !here.who.person.gone) parts.push(h('div', { className: 'told' }, `${nameOf(here.who)}’s safety code changed`));
      if (here.who && !here.who.person.settled && !waiting().some((m) => m.failed) && !here.who.person.keys.has(here.who.person.keyId)) parts.push(h('div', { className: 'told' }, 'Waiting for RemiliaNET. Some messages may not show yet.'));
      if (here.lost) parts.push(h('div', { className: 'told' }, 'A message is missing'));
      if (here.group?.apart) parts.push(h('div', { className: 'told' }, 'Someone may be missing from this group. You can make a new one with everyone.'));
    }
    talk.replaceChildren(...real(parts));
    light();
    // The menu stays open while more arrives, unless what it is about was deleted.
    if (about) { const again = talk.querySelector(`[data-id="${about}"] .bubble:not(.gone)`); if (again) (held = again).classList.add('held'); else closeMenu(); }
    if (stay === 'top') putAt(at + talk.scrollHeight - height);
    else if (stay === 'keep' || stay && (far() || height - at - talk.clientHeight > 80)) talk.scrollTop = at;
    else talk.scrollTop = talk.scrollHeight;
    measure();
  }
  // What does not scroll by itself would move the page under the keyboard: see style.css.
  function measure() { talk.classList.toggle('short', talk.scrollHeight <= talk.clientHeight); }
  // What the app has of this conversation now, in order. Whatever was waiting and arrived stops waiting.
  function take({ messages, more, lost }) {
    Object.assign(here, { messages, more, lost });
    state.waiting.set(sub, waiting().filter((w) => !messages.some((m) => m.once === w.id)));
  }
  async function update(stay, past) { take(past ?? await client.history(sub)); paint(stay); bars(); if (find.on && find.words) count(here.messages, find.more || here.more); }
  // They may have left meanwhile and come back, and then this conversation is on another screen like this one.
  async function deliver(m, stay) {
    const now = () => inChat(sub) ?? here;
    m.failed = false;
    now().paint(stay);
    try { await dispatch(sub, m); localStorage.setItem('sent', Number(localStorage.getItem('sent') ?? 0) + 1); } catch (error) { m.failed = true; m.reason = /connection/i.test(error.message) ? null : plain(error); }
    await now().update(stay || now() !== here).catch(() => now().paint(stay));
    refreshList().catch(() => {});      // without a line, it is done when it is back
  }
  function write() {
    const text = input.value.trim();
    const { thing } = here;
    if (thing ? !thing.packed : !text) return;      // what goes with it may still be getting ready
    const asked = !thing && pokeIn(text);
    if (asked) input.focus({ preventScroll: true });      // now, while it is still their touch: later iPhone does not bring the keyboard
    if (asked) return poke(asked).catch((error) => tell('That didn’t work', plain(error)));
    const m = post({ ...(thing ? thing.packed.said : { type: 'text' }), text, ...(here.to && { to: here.to.id }) }, thing);
    if (thing) attach(null);
    input.value = '';
    grow();
    answer(null);
    input.focus({ preventScroll: true });
    here.newFrom = null;
    deliver(m);
  }
  // Whoever it names; otherwise whoever wrote what is being answered, or the other one of the two. In a group somebody has to be chosen.
  async function poke({ name, more }) {
    const [typed, lower] = [input.value, name?.toLowerCase()];
    const all = [...client.people.values()].filter(({ person }) => !person.gone);
    const whom = more ? null : name ? (lower === client.me.handle?.toLowerCase() ? client.me.sub : all.find(({ person }) => person.handle.toLowerCase() === lower)?.person.sub) : here.to?.from ?? (many ? null : sub);
    if (more) return aside(sub, 'Write only /poke and a ~name');
    if (!whom && name) return aside(sub, `~${name} isn’t on RemiTalk`);
    if (!whom) { input.value = '/poke ~'; input.dispatchEvent(new Event('input')); return input.focus({ preventScroll: true }); }
    if (isMe(whom)) return aside(sub, 'You can’t poke yourself');
    if (here.poking) return;
    here.poking = true;
    try { await withFriends({ what: 'poke', sub: whom, chat: sub }); } finally { here.poking = false; }
    if (input.value !== typed) return;      // they went on writing
    input.value = '';
    grow();
    answer(null);
  }
  // --- who can be named, on top of the field, while a ~ is being written. In a group, its people first; anyone else, once there is a letter.
  const naming = { at: 0, found: [], from: 0, shut: null, list: h('div', { className: 'naming', role: 'listbox', 'aria-label': 'People', hidden: true }) };
  naming.list.addEventListener('mousedown', (e) => e.preventDefault());      // the keyboard stays
  function name() {
    const before = input.value.slice(0, input.selectionStart);
    const [, bare] = many && /^(\/poke\s+)[\p{L}\p{N}_.-]*$/iu.exec(before) || [];      // there the sign is not needed
    const now = bare ? { from: bare.length, text: before.slice(bare.length) } : nameBefore(before);
    if (!now || now.from !== naming.shut) naming.shut = null;
    if (!now || naming.shut !== null || document.activeElement !== input || !here.can) naming.found = [];
    else {
      const text = now.text.toLowerCase();
      const near = new Set(many ? (here.group?.members ?? []).filter((m) => !m.invited).map((m) => m.sub) : [sub]);
      const starts = ({ person, profile }) => [person.handle, ...(profile?.name ?? '').split(/\s+/)].some((s) => s.toLowerCase().startsWith(text));
      const fits = [...client.people.values()].filter((who) => !who.person.gone && !isMe(who.person.sub) && starts(who));
      const inOrder = (all) => all.sort((a, b) => (a.person.handle < b.person.handle ? -1 : 1));
      naming.found = [...inOrder(fits.filter((w) => near.has(w.person.sub))), ...(text ? inOrder(fits.filter((w) => !near.has(w.person.sub))).slice(0, 8) : [])];
      if (naming.found.some((w) => w.person.handle.toLowerCase() === text)) naming.found = [];      // it is whole
      naming.from = now.from;
    }
    naming.at = 0;
    showNames();
  }
  function showNames() {
    naming.list.hidden = !naming.found.length;
    fill(naming.list, naming.found.map((who, i) => h('button', { type: 'button', role: 'option', tabIndex: -1, className: 'row', 'aria-selected': String(i === naming.at), onclick: () => choose(who) }, face(who, 'small'), h('span', {}, chip(who), who.profile && h('span', { className: 'handle' }, `~${who.person.handle}`)))));
    naming.list.children[naming.at]?.scrollIntoView({ block: 'nearest' });
  }
  function choose({ person }) {
    input.setRangeText(`~${person.handle} `, naming.from, input.selectionStart, 'end');
    input.focus({ preventScroll: true });
    input.dispatchEvent(new Event('input'));
  }
  // Says whether the key was for the list.
  function keyForNames(key) {
    const { length } = naming.found;
    if (!length || !['ArrowDown', 'ArrowUp', 'Enter', 'Tab', 'Escape'].includes(key)) return false;
    if (key === 'Escape') { naming.shut = naming.from; naming.found = []; } else if (key.startsWith('Arrow')) naming.at = (naming.at + (key === 'ArrowDown' ? 1 : length - 1)) % length;
    else { choose(naming.found[naming.at]); return true; }
    showNames();
    return true;
  }
  input.addEventListener('blur', () => { naming.found = []; showNames(); });
  for (const type of ['focus', 'click']) input.addEventListener(type, () => name());
  foot.prepend(naming.list);
  // It is seen at once, and stops waiting when it arrives. `thing`: { packed, bytes }, if something goes with it.
  function post(content, thing) {
    const m = { id: toB64(random(16)), from: client.me.sub, when: Date.now(), content: client.naming(content), packed: thing?.packed };
    if (thing) thingOf(m).have(thing.bytes);
    if (thing?.poster) thingOf(m).still(thing.poster);
    state.waiting.set(sub, [...waiting(), m]);
    return m;
  }
  // A video, made smaller, waits there too. Says false if this phone could not do it, and it is small enough to go as a file.
  async function attachVideo(thing, file) {
    const [share, image] = [h('small', {}, '0%'), h('img', { alt: '' })];
    const still = h('span', { className: 'clip-ready' }, image, share);
    attached.firstChild.prepend(still);
    const over = new AbortController();
    thing.stop = () => over.abort();
    try {
      const made = await squeeze(file, (done) => share.replaceChildren(`${Math.round(done * 100)}%`), { signal: over.signal });
      [thing.bytes, thing.poster] = [made.bytes, made.poster];
      thing.packed = await packWith(made.bytes, { type: 'video', w: made.w, h: made.h, seconds: made.seconds }, made.poster);
      image.src = URL.createObjectURL(new Blob([thing.poster], { type: 'image/jpeg' }));
      share.replaceChildren(spoken(made.seconds));
    } catch (error) {
      if (over.signal.aborted) return true;
      if (file.size > LARGEST) throw error;
      still.remove();
      return false;
    }
    return true;
  }
  // A photo, made smaller and with nothing on it but the picture, or a file as it is, waits on top of the field for its words, or to be
  // taken back. A picture always goes as a photo: as a file, it would go with the place where it was taken.
  async function attach(file) {
    here.thing?.stop?.();
    const thing = here.thing = file ? {} : null;
    attached.hidden = !thing;
    const picture = file?.type.startsWith('image/');
    const moving = file?.type.startsWith('video/') && canSqueeze();
    const paperOf = () => h('span', { className: 'doc' }, paper(fileName(file.name)), h('span', {}, fileName(file.name), h('small', {}, weigh(file.size))));
    const thumb = picture ? h('img', { alt: '' }) : file && !moving && paperOf();
    fill(attached, thing && h('div', {}, thumb, h('button', { type: 'button', className: 'close', 'aria-label': 'Remove', onclick: () => attach(null) }, icon('M6 6l12 12', 'M18 6 6 18'))));
    bar();
    if (!thing) return;
    try {
      const shrunk = moving && await attachVideo(thing, file);
      if (moving && !shrunk && here.thing === thing) attached.firstChild.prepend(paperOf());
      if (shrunk) {
        // done
      } else if (picture) {
        const { bytes, little } = await shrink(file);
        thing.bytes = bytes;
        thumb.src = URL.createObjectURL(new Blob([thing.bytes], { type: 'image/jpeg' }));
        const said = { type: 'photo', ...sizeOf(bytes) };
        thing.packed = await (bytes.length > ONE ? packWith(bytes, said, little) : pack(bytes, said));      // in one part, a small one would save nothing
      } else {
        if (file.size > LARGEST) throw new Error('Files can be up to 10 MB.');
        if (!file.size) throw new Error('This file is empty.');
        const bytes = new Uint8Array(await file.arrayBuffer());
        thing.bytes = /^(video|audio)\/(mp4|quicktime|x-m4a|x-m4v)$/.test(file.type) ? soundOnly(bytes) : bytes;      // a video says where it was taken too
        thing.packed = await pack(thing.bytes, { type: 'file', name: fileName(file.name), size: thing.bytes.length });
      }
    } catch (error) { if (here.thing === thing) { attach(null); tell('That didn’t work', /can’t be opened|too large|up to (10|3)|is empty/.test(error.message) ? error.message : 'This can’t be opened.'); } return; }
    if (here.thing !== thing) return;
    bar();
    if (matchMedia('(pointer: fine)').matches) input.focus();
  }
  // What there is around the field: the camera and the microphone, or the arrow once there is something to send. While recording, what is
  // heard takes the place of the field, and the bin that of the clip.
  let changed = 0;
  function bar() {
    bars();
    const [{ voice, thing }, full] = [here, !!input.value.trim() || !!here.thing];
    const free = voice && !voice.held;
    const was = mic.inert;
    // What is not needed gives its place up little by little: see .slot in style.css.
    const away = (part, gone) => { part.classList.toggle('away', gone); part.inert = gone; };
    away(clip, !!voice);
    away(bin, !free);
    away(heardNow, !voice);
    away(camera, !!voice || full);
    away(mic, !canRecord() || !!free || full && !voice);
    away(sendIt, !(free || full) && canRecord());
    sendIt.disabled = free ? !voice.on : thing ? !thing.packed : !full;
    foot.classList.toggle('talking', !!voice);
    mic.classList.toggle('hot', !!voice?.held);
    if (was !== mic.inert) changed = Date.now();
  }

  // --- recording. A tap starts it, and it goes on by itself until it is sent or thrown away. Held, it goes when the finger is lifted, and
  // sliding away throws it away.
  async function listen(e) {
    if (here.voice || Date.now() - changed < 350) return;      // the finger that has just sent something is still there
    const voice = here.voice = { held: true, since: performance.now(), from: e?.clientX ?? 0, on: null };
    lasts.replaceChildren('0:00');
    drawWave([]);
    bar();
    try { voice.on = await record((levels, seconds) => { lasts.replaceChildren(spoken(seconds)); drawWave(levels); }); } catch (error) {
      if (here.voice === voice) { here.voice = null; bar(); }
      return tell(error.name === 'NotAllowedError' ? 'Microphone is blocked' : 'That didn’t work', error.name === 'NotAllowedError' ? (isApplePhone ? 'Close RemiTalk and open it again to be asked.' : 'Allow it for this site in your browser’s settings.') : 'There is no microphone to record with.');
    }
    if (here.voice !== voice) return voice.on.cancel();
    bar();
  }
  function hush() { here.voice?.on?.cancel(); here.voice = null; heardNow.style.removeProperty('--slid'); bar(); }
  async function say() {
    const { voice } = here;
    if (!voice?.on || voice.over) return;
    voice.over = true;
    const { bytes, seconds, wave } = await voice.on.stop();
    here.voice = null;
    heardNow.style.removeProperty('--slid');
    bar();
    if (seconds < .5 || !bytes.length) return;
    const to = here.to?.id;
    answer(null);
    here.newFrom = null;
    const packed = await pack(bytes, { type: 'voice', seconds, wave });
    deliver(post({ ...packed.said, ...(to && { to }) }, { packed, bytes }));
  }
  mic.addEventListener('pointerdown', (e) => { if (e.button) return; e.preventDefault(); mic.setPointerCapture?.(e.pointerId); listen(e); });
  mic.addEventListener('pointermove', (e) => {
    if (!here.voice?.held) return;
    const slid = Math.max(0, here.voice.from - e.clientX);
    heardNow.style.setProperty('--slid', `${Math.min(slid, 110)}px`);
    if (slid > 110) { buzz(12); hush(); }
  });
  for (const type of ['pointerup', 'pointercancel']) mic.addEventListener(type, () => {
    const { voice } = here;
    if (!voice?.held) return;
    if (type === 'pointerup' && voice.on && performance.now() - voice.since > 450) return say();
    voice.held = false;
    heardNow.style.removeProperty('--slid');
    bar();
  });
  // The last of what was heard, up to the right edge.
  function drawWave(levels) {
    const [w, high, sharp] = [waves.clientWidth, waves.clientHeight, devicePixelRatio || 1];
    if (waves.width !== Math.round(w * sharp)) Object.assign(waves, { width: Math.round(w * sharp), height: Math.round(high * sharp) });
    const pen = waves.getContext('2d');
    pen.clearRect(0, 0, waves.width, waves.height);
    pen.fillStyle = getComputedStyle(waves).color;
    const many = Math.floor(w / 5);
    levels.slice(-many).forEach((level, i, all) => { const tall = Math.max(3, level * (high - 4)); pen.fillRect((w - (all.length - i) * 5) * sharp, (high - tall) / 2 * sharp, 3 * sharp, tall * sharp); });
  }
  const thingIn = (data) => data?.files?.[0];
  input.addEventListener('paste', (e) => { const file = thingIn(e.clipboardData); if (file) { e.preventDefault(); attach(file); } });
  let keeping;
  const keep = () => { client.keepDraft(sub, { text: input.value.trim() && input.value, to: here.to?.id }); clearTimeout(keeping); keeping = setTimeout(() => client.saveDrafts().catch(() => {}), 200); };
  const grow = () => { fit(input); showInk(); bar(); };
  input.addEventListener('input', () => { grow(); keep(); name(); if (here.can && input.value.trim() && !pokeIn(input.value.trim())) client.typing(sub).catch(() => {}); });
  input.addEventListener('keydown', (e) => {
    if (!e.shiftKey && !e.isComposing && keyForNames(e.key)) return e.preventDefault();
    if (e.key === 'Escape' && here.to) { e.preventDefault(); answer(null); }
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing && matchMedia('(pointer: fine)').matches) { e.preventDefault(); write(); }
  });

  // When the keyboard comes and goes, whoever was reading the end keeps reading the end.
  let atEnd = true;
  let tall;
  function look() {
    // If the keyboard has just taken its part, this is not someone scrolling: what is below handles it.
    if (talk.clientHeight !== tall) return;
    const left = talk.scrollHeight - talk.scrollTop - tall;
    const now = !far() && left < 40;
    const arrived = !atEnd && now;
    atEnd = now;
    if (atEnd) here.fresh = 0;
    if (arrived) seen();
    down.hidden = !far() && left < 240 && !here.fresh;
    below.hidden = !here.fresh;
    below.textContent = here.fresh;
  }
  talk.addEventListener('scroll', look, { passive: true });
  new ResizeObserver(() => { tall = talk.clientHeight; if (find.on && find.now && !find.moved) goTo(find.now, true); else if (atEnd) talk.scrollTop = talk.scrollHeight; measure(); }).observe(talk);

  const seen = () => { if (here.messages.length && !document.hidden && atEnd) client.seen(sub).then(refreshList, () => {}); };
  async function load() {
    try {
      if (many) return await loadGroup();
      const [who, past] = [await client.person(sub), await client.history(sub)];
      here.who = who;
      here.hue ??= client.me.profile?.hue ?? 230;
      here.newFrom ??= past.newFrom;
      fill(head, headOf(who));
      const stranger = past.stranger && !past.blocked && client.me.status === 'in' && !who.person.gone;
      const why = stranger ? `Let ${nameOf(who)} message you?` : client.me.status !== 'in' ? 'You can’t send messages any more' : past.blocked ? `You blocked ${nameOf(who)}` : who.person.gone ? `${nameOf(who)} left RemiTalk` : null;
      fill(shut, why, stranger && h('span', { className: 'two-buttons' }, button('Block', () => ask(`Block ${nameOf(who)}?`, 'You won’t get their messages, and they won’t know.', 'Block', async () => { await client.block(sub, true); await refreshList(); go({ name: 'list' }); }), { className: 'btn danger' }),
        button('Accept', act(async () => { await client.letIn(sub); await load(); refreshList(); }))), past.blocked && client.me.status === 'in' && button('Unblock', act(async () => { await client.block(sub, false); await load(); refreshList(); })));
      Object.assign(here, { can: !why, shy: !!stranger });
      bars();
      await update(here.loaded, past);      // whoever is reading further up stays there
      if (here.loaded || !at) seen();      // whoever comes to see an old one has not read the last
      here.loaded = true;
      pokes();
      if (find.on && find.more) seek();      // it was cut half way
    } catch (error) { talk.replaceChildren(h('p', { className: 'empty wrong' }, plain(error))); }
  }
  async function loadGroup() {
    const [group, past] = [await client.groupOf(sub), await client.history(sub)];
    here.group = group;
    here.hue ??= client.me.profile?.hue ?? 230;
    here.newFrom ??= past.newFrom;
    const [invited, can] = [group.status === 'invited', group.status === 'in' && client.me.status === 'in'];
    if (invited) head.replaceChildren(title('邀请', 'Invitation')); else fill(head, headOf({ group }));
    fill(shut, invited ? h('span', { className: 'two-buttons' }, button('Decline', () => askDecline(group), { className: 'btn danger' }), button('Join', act(async () => { await client.joinGroup(sub); await load(); refreshList(); })))
      : group.status === 'left' ? 'You left this group' : group.status === 'removed' ? 'You’re not in this group any more' : group.status === 'stale' ? 'This group changed while you were away. Ask to be invited again.' : client.me.status !== 'in' ? 'You can’t send messages any more' : null);
    Object.assign(here, { can, asked: invited });
    bars();
    await update(here.loaded, past);
    if (!invited && (here.loaded || !at)) seen();
    here.loaded = true;
    if (find.on && find.more) seek();
  }
  // Whether they poked me. It is not waited for: the line shows up when RemiliaNET answers.
  const pokes = () => !many && client.refreshPokes().then((more) => more && inChat(sub)?.paint(true), () => {});
  // What was left half written the last time.
  async function resume() {
    const draft = client.drafts?.get(sub);
    if (!draft || input.value) return;
    input.value = draft.text;
    grow();
    const to = draft.to && await client.message(sub, draft.to).catch(() => null);
    if (to && !to.deleted && !here.to) answer(to);
  }
  talk.addEventListener('scroll', () => {
    moved = performance.now();
    if (talk.scrollTop < 800) further(true).catch(() => {});
    else if (far() && talk.scrollHeight - talk.scrollTop - talk.clientHeight < 800) further(false).catch(() => {});
  }, { passive: true });
  // Something came by itself.
  async function heard(message) {
    const [own, up, quiet] = [message.from === client.me.sub, !atEnd, message.deleted || message.content.type === 'react'];
    await update(quiet || !own || far() || find.on);
    if (up && !own && !quiet) here.fresh++;
    look();
    seen();
  }
  // --- looking for words in this chat. The field comes out from under the name, and the arrows take the place of what is written. See find.js.
  // `hits`: the messages that have them, the newest first. `now`: which one is being looked at, by its name: its place changes when more arrive. `more`:
  // there may be more further back. `known`: what each message says, ready to be looked in.
  const find = { on: false, words: null, hits: [], now: null, more: false, known: new Map(), stop: null, moved: false, rows: 0 };
  const glass = ['M10.5 4a6.5 6.5 0 1 0 0 13 6.5 6.5 0 0 0 0-13', 'M15.5 15.5 20 20'];
  find.open = h('button', { type: 'button', className: 'btn icon', hidden: true, 'aria-label': 'Search in this chat', onclick: () => deeper('find', 1) }, icon(...glass));
  find.typed = focusStill(h('input', { className: 'field', placeholder: 'Search', autocomplete: 'off', autocapitalize: 'none', autocorrect: 'off', spellcheck: false, enterKeyHint: 'search', maxLength: 100, 'aria-label': 'Search in this chat' }));
  find.bar = h('div', { className: 'finder within', hidden: true }, icon(...glass), find.typed, h('button', { type: 'button', className: 'close', 'aria-label': 'Close search', onclick: () => stepOut() }, icon('M6 6l12 12', 'M18 6 6 18')));
  const [tally, dated] = [h('span', { role: 'status' }), h('small')];
  // With a finger, the keyboard goes: what was found needs the room.
  const quietly = () => { if (matchMedia('(pointer: coarse)').matches) find.typed.blur(); };
  const arrow = (label, by, path) => h('button', { type: 'button', className: 'btn icon tool', 'aria-label': label, onclick: () => { quietly(); reach(whereNow() + by); } }, icon(path));
  const [older, later] = [arrow('Older', 1, 'M6 15l6-6 6 6'), arrow('Newer', -1, 'M6 9l6 6 6-6')];
  const listIt = h('button', { type: 'button', className: 'btn icon tool', 'aria-label': 'Show all', 'aria-pressed': 'false', onclick: () => { quietly(); if (find.list.hidden) deeper('all', 2); else stepOut(null, false); } }, icon('M9 6h11', 'M9 12h11', 'M9 18h11', 'M4.5 6h.01', 'M4.5 12h.01', 'M4.5 18h.01'));
  find.list = h('div', { className: 'scroll dots found', hidden: true });
  find.foot = h('div', { className: 'steps', hidden: true }, listIt, h('span', { className: 'count' }, tally, dated), older, later);
  const whereNow = () => find.hits.findIndex((m) => m.id === find.now);
  // What can be found of a message: what it says, what goes with a photo, or the name of a file.
  const saidIn = (m) => (m.deleted || isNote(m) ? '' : m.content.type === 'file' ? String(m.content.name) : typeof m.content.text === 'string' ? plainOf(m.content.text) : '');
  const has = (m) => {
    if (m.deleted) return false;
    if (!find.known.has(m.id)) find.known.set(m.id, flatten(saidIn(m)));
    return fits(find.known.get(m.id), find.words);
  };
  // Marks them in what is on the screen. A word may be in parts, half of it in bold.
  function light() {
    talk.querySelectorAll('mark').forEach((m) => { const p = m.parentNode; m.replaceWith(...m.childNodes); p.normalize(); });
    talk.querySelector('.said.at')?.classList.remove('at');
    if (!find.on || !find.words) return;
    const those = new Set(find.hits.map((m) => m.id));
    for (const said of talk.querySelectorAll('.said')) if (those.has(said.dataset.id)) {
      said.classList.toggle('at', said.dataset.id === find.now);
      const [walk, texts] = [document.createTreeWalker(said.querySelector('.words-of') ?? said.querySelector('.bubble'), NodeFilter.SHOW_TEXT), []];
      let [text, block] = ['', null];
      while (walk.nextNode()) {
        const [node, its] = [walk.currentNode, walk.currentNode.parentElement.closest('li, blockquote, pre, div')];
        if (block && its !== block) text += '\n';
        block = its;
        texts.push({ node, from: text.length });
        text += node.data;
      }
      const places = placesOf(flatten(text), find.words);
      for (const { node, from } of texts.reverse()) for (const [a, b] of places.toReversed()) {
        const [start, end] = [Math.max(0, a - from), Math.min(node.length, b - from)];
        if (start >= end) continue;
        node.splitText(end);
        const part = node.splitText(start);
        const mark = h('mark');
        part.replaceWith(mark);
        mark.append(part);
      }
    }
  }
  function tellWhere() {
    const [at, all, listed] = [whereNow(), find.hits.length, !find.list.hidden];
    const plus = find.more ? '+' : '';
    tally.textContent = !find.words ? '' : !all ? (find.more ? 'Searching…' : 'No results') : listed ? `${all}${plus} ${all === 1 && !plus ? 'message' : 'messages'}` : `${at + 1} of ${all}${plus}`;
    dated.textContent = !listed && at >= 0 ? day(find.hits[at].when) : '';
    [older.disabled, later.disabled, listIt.disabled] = [at < 0 || at >= all - 1, at < 1, !all];
    older.hidden = later.hidden = listed;
    if (listed) fillFound();
  }
  // All of them together, by month, to go straight to one. As many rows as were asked for by going down.
  function fillFound() {
    let month;
    fill(find.list, find.hits.slice(0, find.rows).map((m, i) => {
      const its = written(m.when, { month: 'long', year: 'numeric' });
      const [who, sign] = [isMe(m.from) ? { person: client.me, profile: client.me.profile } : many ? someoneCalled(m.from) : here.who, { photo: '📷 ', video: '🎥 ', file: '📎 ' }[m.content.type]];
      return [its !== month && heading(month = its), h('button', { type: 'button', className: `row hit ${m.id === find.now ? 'open' : ''}`, onclick: () => stepOut(() => reach(i, true), false) },
        face(who), h('span', {}, h('b', {}, whose(m))), h('time', {}, when(m.when)), h('span', { className: 'last' }, h('span', {}, sign, partOf(saidIn(m), find.words).map((p) => (p.found ? h('mark', {}, p.text) : p.text)))))];
    }));
  }
  find.list.addEventListener('scroll', () => { if (find.rows < find.hits.length && find.list.scrollHeight - find.list.scrollTop - find.list.clientHeight < 400) { find.rows += 100; fillFound(); } }, { passive: true });
  // `all`: what there is of the conversation until now. Whoever is on a message that still has the words stays on it; if it was deleted, the one next to it.
  function count(all, more, again) {
    const before = whereNow();
    Object.assign(find, { hits: all.filter(has).reverse(), more });
    if (whereNow() >= 0) { light(); return tellWhere(); }
    find.now = null;
    if (find.hits.length) return reach(again || before < 0 ? 0 : Math.min(before, find.hits.length - 1));
    light();
    tellWhere();
  }
  // What is here at once, and what is further back as it comes.
  async function seek() {
    find.stop?.abort();
    const { signal } = find.stop = new AbortController();
    const words = wordsOf(find.typed.value);
    state.sought = { sub, typed: find.typed.value };
    const again = String(words) !== String(find.words);
    find.words = words;
    find.rows = 100;
    if (!words) { Object.assign(find, { hits: [], now: null, more: false }); light(); return tellWhere(); }
    count(here.messages, here.more, again);
    if (here.more) await client.whole(sub, (all, more) => { if (!signal.aborted) count(all, more); }, signal).catch(() => {});      // without a line it goes on when it is back: see load
  }
  async function reach(i, now) {
    const m = find.hits[i];
    if (!m) return;
    Object.assign(find, { now: m.id, moved: false });
    tellWhere();
    light();
    await goTo(m.id, now);
  }
  for (const type of ['touchmove', 'wheel']) talk.addEventListener(type, () => { find.moved = true; }, { passive: true });
  find.typed.addEventListener('input', seek);
  find.typed.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') { e.preventDefault(); stepOut(); }
    if (e.key !== 'Enter' || e.isComposing) return;
    e.preventDefault();
    if (matchMedia('(pointer: fine)').matches) reach(whereNow() + (e.shiftKey ? -1 : 1)); else find.typed.blur();
  });
  // Which bar goes at the bottom, and whether there is anything to look in.
  function bars() {
    [foot.hidden, shut.hidden, find.foot.hidden] = [find.on || !here.can, find.on || here.can || !shut.hasChildNodes(), !find.on];
    find.open.hidden = !here.messages.length || !!here.asked || here.shy || !!here.voice;
  }
  function deeper(step, n) { history.pushState({ ...history.state, step }, ''); stepTo(n); }
  // 0: just the chat. 1: looking for something. 2: the list of what was found.
  function stepTo(n) {
    if (n > 0 !== find.on) {
      find.on = n > 0;
      find.open.classList.toggle('taken', find.on);      // the field has its own way out
      find.bar.hidden = false;
      const tucked = { marginTop: `${-find.bar.offsetHeight}px` };
      const moved = find.bar.animate(find.on ? [tucked, { marginTop: 0 }] : [{ marginTop: 0 }, tucked], { duration: 220 * swift, easing: 'cubic-bezier(.45, 0, .2, 1)' });
      if (!find.on) {
        find.stop?.abort();
        find.typed.value = '';
        Object.assign(find, { words: null, hits: [], now: null, more: false });
        find.known.clear();
        find.typed.blur();
        light();
        moved.finished.then(() => { find.bar.hidden = !find.on; look(); }, () => {});
      }
      bars();
      if (find.on) find.typed.focus({ preventScroll: true }); else if (matchMedia('(pointer: fine)').matches && here.can) input.focus({ preventScroll: true });
    }
    find.list.hidden = n < 2;
    talk.classList.toggle('still', n === 2);      // what is behind the list does not move
    listIt.ariaPressed = String(n === 2);
    if (n === 2) find.rows = Math.max(100, whereNow() + 50); else find.list.replaceChildren();
    tellWhere();
    if (n === 2) find.list.querySelector('.open')?.scrollIntoView({ block: 'center' });
  }

  const retry = () => waiting().filter((m) => m.failed).forEach((m) => deliver(m, true));
  Object.assign(here, { paint, update, load, seen, heard, pokes, retry, step: stepTo, busy: () => far() || find.on, quit: () => { find.stop?.abort(); hush(); here.thing?.stop?.(); } });
  bar();
  const view = win(h('header', { className: `bar back chat ${cameFrom ? 'came' : ''}` }, back(history.state?.under?.startsWith('strangers') ? { name: 'strangers' } : cameFrom ? { name: 'media', with: sub } : undefined), head, h('span', { className: 'end' }, find.open)), find.bar, h('div', { className: 'pile' }, talk, find.list), h('div', { className: 'float' }, down), foot, find.foot, shut);
  for (const type of ['dragover', 'drop']) view.addEventListener(type, (e) => { e.preventDefault(); if (type === 'drop' && here.can && !find.on && thingIn(e.dataTransfer)) attach(thingIn(e.dataTransfer)); });
  view.addEventListener('shown', () => {
    // The screen may be made again with someone looking for something: a window that gets wide, for one.
    const sought = deep() && state.sought?.sub === sub ? state.sought.typed : null;
    if (deep()) history.replaceState({ ...history.state, step: sought === null ? undefined : 'find' }, '');
    load().then(resume).then(() => at && show(at, true));
    if (sought !== null) { find.typed.value = sought; stepTo(1); seek(); } else if (matchMedia('(pointer: fine)').matches && !at) input.focus();
  });
  return view;
}

// --- what happens by itself
const inChat = (sub) => (state.view.name === 'chat' && state.chat?.sub === sub ? state.chat : null);
client.addEventListener('typing', ({ detail }) => beginTyping(detail.with, detail.from));
client.addEventListener('message', async ({ detail }) => {
  if (detail.message.content?.type !== 'react') endTyping(detail.with, detail.message.from);      // it was this
  const chat = inChat(detail.with);
  if (state.view.name === 'media' && state.view.with === detail.with) state.chat.load();
  if (!chat) return refreshList();
  await chat.heard(detail.message);
  if (document.hidden) refreshList();      // it is not read until it is looked at, and the title says so
});
client.addEventListener('seen', refreshList);
client.addEventListener('key', ({ detail }) => { inChat(detail.with)?.load(); if (state.view.name === 'group' && state.view.with === detail.with) draw(); refreshList(); });
client.addEventListener('request', () => { if (['requests', 'invites', 'invite'].includes(state.view.name) && !document.querySelector('dialog')) draw(); });
client.addEventListener('status', () => show());
client.addEventListener('line', async ({ detail }) => {
  const returned = detail.up && !state.up;
  state.up = detail.up;
  if (!state.up) endAllTyping();
  document.querySelectorAll('.offline').forEach((o) => { o.hidden = state.up; });
  document.querySelectorAll('.online').forEach((o) => { o.hidden = !state.up; });
  if (!returned || state.starting) return;
  if (isOpening() || await client.where() !== 'ready') return show();
  looking();
  await refreshList();
  const chat = state.view.name === 'chat' && state.chat;
  if (state.view.name === 'media') state.chat.load();
  if (chat) { await chat.load(); chat.retry(); }
  // And what was left waiting in other conversations.
  for (const [sub, all] of state.waiting) if (sub !== chat?.sub) for (const m of all) if (m.failed) dispatch(sub, m).then(() => { state.waiting.set(sub, state.waiting.get(sub).filter((x) => x !== m)); refreshList(); }, () => {});
});
// RemiliaNET does not say when someone pokes: with a chat in sight, it is asked. friends.js keeps it to once in half a minute.
setInterval(() => { if (!document.hidden) inChat(state.view.with)?.pokes(); }, 3000);
// The server sends pushes only to devices that are not being looked at.
const looking = () => client.watching(!document.hidden).catch(() => {});
addEventListener('visibilitychange', () => {
  looking();
  if (document.hidden) return client.saveDrafts().catch(() => {});
  came = Date.now();
  keepUp(60_000);
  inChat(state.view.with)?.seen();
  inChat(state.view.with)?.pokes();
  if (!client.account) return;
  notices.follow().catch(() => {});
  checkName();
  notices.refresh().catch(() => {}).then(() => state.ring?.()).catch(() => {});
});

// --- keeping up. An app that is left open goes on as it was when it was opened, for days, without what was fixed since. So on coming back
// to it, and every so often, it looks for a new one, and starts again in the same place. Never with something half done, nor while
// someone is using it.
const running = versionOf('force-cache').catch(() => null);
let [newer, lookedAt, touched, came, choosing] = [false, 0, 0, Date.now(), false];
for (const type of ['pointerdown', 'keydown', 'input', 'wheel']) addEventListener(type, () => { touched = Date.now(); }, { capture: true, passive: true });
// Choosing a file, or taking a photo, may leave the app and come back to it.
for (const type of ['click', 'change', 'cancel', 'pointerdown']) addEventListener(type, ({ target }) => { if (type === 'pointerdown' || target.type === 'file') choosing = type === 'click'; }, true);
const isCalm = () => {
  const [chat, talk] = [inChat(state.view.with), root.querySelector('#talk')];
  if (talk && talk.scrollHeight - talk.scrollTop - talk.clientHeight > 240) return false;      // reading further up: that place would be lost
  if (root.querySelector('.shelf')?.scrollTop > 240) return false;
  if (['newchat', 'pick', 'newgroup', 'editgroup', 'newinvite', 'editinvite'].includes(state.view.name)) return false;
  return root.classList.contains('two') && !document.querySelector('dialog, .menu') && !choosing && !chat?.busy() && !chat?.voice && !chat?.thing && !finder.typed.value && (speaking?.paused ?? true)
    && ![...state.waiting.values()].some((all) => all.length) && Date.now() - touched > (document.hidden || touched < came ? 1 : 5) * 60_000;
};
async function keepUp(every = 10 * 60_000) {
  const before = JSON.parse(sessionStorage.getItem('restarted'));
  if (Math.abs(Date.now() - (before?.at ?? 0)) < 5 * 60_000) return;      // whatever happens, not again and again
  if (!newer && Date.now() - lookedAt > every) {
    lookedAt = Date.now();
    const [mine, theirs] = await Promise.all([running, versionOf('no-cache').catch(() => null)]);
    newer = !!mine && !!theirs?.whole && theirs.version !== mine.version;
  }
  if (!newer || !isCalm()) return;
  await client.saveDrafts().catch(() => {});
  sessionStorage.setItem('restarted', JSON.stringify({ at: Date.now(), view: history.state }));
  location.reload();
}
setInterval(keepUp, 60_000);

if ('serviceWorker' in navigator) {
  navigator.serviceWorker.register('/sw.js').catch(() => {});
  navigator.serviceWorker.addEventListener('message', ({ data }) => { if (data === 'tapped') notices.follow().catch(() => {}); });
}
const params = new URLSearchParams(location.search);
const restarted = JSON.parse(sessionStorage.getItem('restarted'));
if (restarted?.view) { state.view = restarted.view; sessionStorage.setItem('restarted', JSON.stringify({ at: restarted.at })); }
history.replaceState(state.view, '', (inviteAtStart || wantedAtStart) && isApplePhone && !installed ? location.hash : '/');        // the login code does not stay in the address or the history
state.starting = true;
try {
  await client.start().catch((error) => {
    if (!isOffline(error)) throw error;
    comingUp(true);      // the client goes on trying by itself
    return new Promise((ok) => client.addEventListener('line', function back({ detail }) { if (detail.up) { client.removeEventListener('line', back); ok(); } }));
  });
  if (await client.friends.isMine(params)) state.then = await client.friends.finish(params, client.me?.sub);
  // An icon keeps the address the page had when it was added. If that was right after logging in, it brings the same login each time it opens, and
  // that one is over. Otherwise, in a browser, it is worth saying that it started somewhere else.
  else if (params.has('state') && (await client.isMine(params) || !(client.me || installed))) await client.finishLogin(params);
} catch (error) { state.wrong = plain(error); }
state.starting = false;
await show();
// Back from RemiliaNET, to where one was, to do what one was about to do.
if (!isOpening() && state.view.name === 'list' && await client.where().catch(() => '') === 'ready') {
  if (state.wrong) { tell('That didn’t work', state.wrong); state.wrong = null; }
  if (state.then) {
    if (state.then.chat) go({ name: 'chat', with: state.then.chat }); else if (state.then.sub) go({ name: 'profile', with: state.then.sub }); else go({ name: 'settings' });
    if (state.then.what) {
      await client.refreshFriends(true).catch(() => {});
      await withFriends(state.then).catch((error) => tell('That didn’t work', plain(error)));
      draw();
    }
  }
}
await notices.follow().catch(() => {});
keepUp(0);      // it may have started with what the browser had kept
