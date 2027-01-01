// Two people use RemiTalk in a separate Chrome, each with their own storage and a virtual passkey.
// node test/browser.mjs    (CHROME to use another browser, SHOTS=folder for pictures; PORT for other ports)
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { events, noErrors, person, PORT, send, step, tell, wait } from './chrome.mjs';

await tell(async () => {
  const [fulano, mengana] = await Promise.all([person('fulano'), person('mengana')]);
  assert.deepEqual(await mengana.js(`(async () => { await document.fonts.load('15px Remilia-Mincho'); const b = document.querySelector('.remilia-login'); const m = b.querySelector('img'); await m.decode(); const s = getComputedStyle(b);
    return [b.textContent, m.naturalWidth > 0, m.offsetWidth >= 20, document.fonts.check('15px Remilia-Mincho'), s.fontFamily.includes('Remilia-Mincho'), b.offsetHeight, b.offsetWidth <= 320, s.borderRadius]; })()`),
  ['Log in with RemiliaNET', true, true, true, true, 40, true, '8px']);
  await mengana.shot('1-login');
  await Promise.all([fulano, mengana].map((p) => p.tap('Log in with RemiliaNET')));
  await fulano.sees('PROTECT YOUR MESSAGES');
  await fulano.shot('2-passkey');
  await fulano.tap('Create passkey');
  await fulano.sees('No messages yet');
  step('whoever lets people in logs in and makes a passkey');

  await mengana.sees('INVITE-ONLY');
  assert.ok(await mengana.js(`(() => { const r = document.querySelector('.alone .win').getBoundingClientRect(); return r.left >= 10 && r.top > 100 && r.bottom < 700; })()`), 'getting in stays in a window');
  await mengana.shot('3-invitation');
  await mengana.tap('Request access');
  await mengana.sees('REQUEST SENT');
  await fulano.tap('Settings');
  await fulano.line('Requests');
  await fulano.sees('~mengana');
  await fulano.shot('4-requests');
  await fulano.tap('Approve');
  await mengana.sees('PROTECT YOUR MESSAGES');
  await mengana.tap('Create passkey');
  await mengana.sees('No messages yet');
  step('someone else asks, is approved, and gets in without reloading');

  await mengana.type('~zutano');
  await mengana.sees('No results for “zutano”');
  await mengana.type('LAN');
  await mengana.sees('~fulano');
  await mengana.shot('5-find');
  await mengana.tapRow('Fulano');
  await mengana.until(`!!document.querySelector('.bar .who .chip')`, 'chat header');
  for (const words of ['did you see the new beetle', 'i have caught four already']) await mengana.say(words);
  await mengana.until(`document.querySelectorAll('#talk .bubble').length === 2 && !document.querySelector('#talk .wrong')`, 'two sent');
  step('finds a friend by handle and writes');

  await fulano.visit();
  await fulano.until(`document.querySelector('.num')?.textContent === '2'`, 'two unread');
  await fulano.sees('~mengana');
  // The handle is always there and, unless it is very long itself, whole. The name gives way.
  const shown = (name, handle) => fulano.js(`(() => { const row = document.querySelector('#chats .row'); const [n, u] = [row.querySelector('.chip'), row.querySelector('.handle')]; const before = [n.textContent, u.textContent];
    [n.textContent, u.textContent] = ${JSON.stringify([name, handle])}; const all = [n.offsetWidth, u.offsetWidth, u.scrollWidth <= u.clientWidth, u.getBoundingClientRect().right <= row.querySelector('time').getBoundingClientRect().left]; [n.textContent, u.textContent] = before; return all; })()`);
  for (const [name, handle, whole] of [['ok', '~ok', true], ['A name much longer than any row can hold', '~spottedbea2363', true], ['Mengana', '~a_handle_far_too_long_to_fit_in_a_row', false]]) {
    const [n, u, all, inside] = await shown(name, handle);
    assert.ok(n > 20 && u > 20 && all === whole && inside, `${name} ${handle}: ${[n, u, all, inside]}`);
  }
  await fulano.shot('6-list');
  const edges = () => fulano.js(`(() => { const w = document.querySelector('#app > .win:last-child').getBoundingClientRect(); const t = document.querySelector('#app > .win:last-child .bar').getBoundingClientRect(); const first = document.querySelector('#app > .win:last-child .bar :is(h1, button)').getBoundingClientRect(); return [w.left, w.top, w.right, w.bottom, t.top, first.top >= 59]; })()`);
  assert.deepEqual(await edges(), [0, 0, 390, 780, 0, true]);
  await fulano.tapRow('Mengana');
  await fulano.sees('i have caught four already');
  assert.deepEqual(await edges(), [0, 0, 390, 780, 0, true]);
  assert.ok(await fulano.js(`document.querySelector('.write .send').getBoundingClientRect().bottom <= 780 - 34`), 'Send is above the home bar');
  step('on a phone everything goes from edge to edge, clear of the clock and the home bar');
  await fulano.say('four??');
  await fulano.say('i have been hunting since this morning and i got one ladybug <b>not bold</b>');
  await mengana.sees('one ladybug <b>not bold</b>');
  await fulano.shot('7-chat');
  assert.deepEqual(await fulano.said(), ['< did you see the new beetle', '< i have caught four already', '> four??', '> i have been hunting since this morning and i got one ladybug <b>not bold</b>']);
  assert.equal(await fulano.js(`document.querySelectorAll('#talk time').length`) <= 4, true);
  step('answers arrive by themselves, as plain text, with one time per minute');

  const menu = (p) => p.js(`[...document.querySelectorAll('.menu button')].map((b) => b.textContent)`);
  let at = await mengana.where('i have caught four already');
  await mengana.mouse('mousePressed', at, 'left');
  await mengana.mouse('mouseReleased', at, 'left');
  assert.deepEqual(await menu(mengana), []);
  await mengana.mouse('mousePressed', at, 'right');
  await mengana.mouse('mouseReleased', at, 'right');
  assert.deepEqual(await menu(mengana), ['Reply', 'Copy', 'Delete']);
  await mengana.shot('7b-menu');
  await mengana.call('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape' });
  assert.deepEqual(await menu(mengana), []);
  at = await mengana.where('four??');
  await mengana.mouse('mousePressed', at, 'right');
  await mengana.mouse('mouseReleased', at, 'right');
  assert.deepEqual(await menu(mengana), ['Reply', 'Copy']);
  await mengana.mouse('mousePressed', { x: 5, y: 300 }, 'left');
  await mengana.mouse('mouseReleased', { x: 5, y: 300 }, 'left');
  assert.deepEqual(await menu(mengana), []);
  step('a right click opens the menu of a message; a plain click does not');

  await mengana.call('Page.bringToFront');      // Chrome slows down the clocks of pages behind
  await mengana.call('Emulation.setTouchEmulationEnabled', { enabled: true });
  at = await mengana.where('did you see the new beetle');
  await mengana.touch('touchStart', at);
  await wait(150);
  await mengana.touch('touchEnd');
  await wait(450);
  assert.deepEqual(await menu(mengana), []);
  await mengana.touch('touchStart', at);
  await mengana.touch('touchMove', { x: at.x, y: at.y - 30 });
  await wait(600);
  assert.deepEqual(await menu(mengana), []);
  await mengana.touch('touchEnd');
  at = await mengana.where('did you see the new beetle');
  await mengana.touch('touchStart', at);
  await wait(600);
  await mengana.touch('touchEnd');
  assert.deepEqual(await menu(mengana), ['Reply', 'Copy', 'Delete']);
  await mengana.tap('Delete');
  await mengana.answer('Delete this message?', 'Delete', '7c-delete');
  await fulano.sees('Message deleted');
  await mengana.call('Emulation.setTouchEmulationEnabled', { enabled: false });
  step('press and hold opens it on a phone, a short touch or a scroll does not; deleting works for both');

  await fulano.js(`document.querySelector('.bar .who').click()`);
  await fulano.sees('collects beetles');
  assert.deepEqual(await fulano.js(`(() => { const a = document.querySelector('.portrait a'); return [a.textContent, new URL(a.href).hash || new URL(a.href).pathname, a.target, a.offsetHeight >= 24]; })()`), ['~mengana', '#~mengana', '_blank', true]);
  await fulano.shot('8-profile');
  await fulano.line('Safety code');
  await fulano.sees('only the two of you can read this chat');
  await fulano.shot('8b-code');
  await mengana.js(`document.querySelector('.bar .who').click()`);
  await mengana.line('Safety code');
  await mengana.sees('only the two of you can read this chat');
  const code = (p) => p.js(`document.body.innerText.match(/(\\d{5}\\s){11}\\d{5}/)[0]`);
  assert.equal(await code(fulano), await code(mengana));
  await Promise.all([fulano, mengana].map((p) => p.answer('Safety code', 'OK')));
  step('both see the same safety code');

  await fulano.visit();
  await fulano.sees('Mengana');
  assert.doesNotMatch(await fulano.text(), /backup key/);
  await fulano.js(`localStorage.setItem('since', Date.now() - 86_400_000)`);
  await fulano.visit();
  await fulano.sees('Mengana');
  await fulano.js(`localStorage.setItem('no notices', 1)`);
  await fulano.visit();
  await fulano.tap('Save');
  await fulano.until(`document.querySelectorAll('.code span').length === 9`, 'the key');
  await fulano.shot('9-backup');
  const backup = await fulano.js(`document.querySelector('.code').textContent`);
  await fulano.tap('Done');
  await fulano.sees('Messages');
  const laptop = await person('fulano');
  await laptop.tap('Log in with RemiliaNET');
  await laptop.sees('WELCOME BACK');
  await laptop.shot('10-new-device');
  await laptop.tap('Unlock with passkey');      // there is none here
  await laptop.tap('Use backup key');
  await laptop.type(backup.toLowerCase());
  await laptop.shot('10b-by-hand');
  await laptop.tap('Unlock');
  await laptop.tap('Not now');      // a new passkey is offered
  await laptop.sees('one ladybug');
  await laptop.size(1000, 640);
  await laptop.tapRow('Mengana');
  await laptop.until(`document.querySelectorAll('#talk .bubble').length === 4`, 'the whole conversation');
  await laptop.shot('11-desktop');
  step('a new device opens the same messages with the backup key');

  await fulano.tap('Settings');
  await fulano.until(`[...document.querySelectorAll('.now')].filter((n) => n.textContent).length === 5`, 'how things are');      // nobody is asking to get in
  await fulano.shot('12-settings');
  await fulano.line('Devices', '2');
  await fulano.sees('Last active today');
  await fulano.sees('This device');
  await fulano.shot('12c-devices');
  await laptop.tap('Settings');
  await laptop.line('Devices', '2');
  await laptop.sees('Other devices');
  await laptop.shot('12d-devices-desktop');
  await fulano.js(`document.querySelectorAll('.opts')[1].querySelector('.opt').click()`);
  await fulano.answer('Log out Chrome on Mac?', 'Cancel', '12g-logout-one');
  await fulano.js(`document.querySelectorAll('.opts')[1].querySelector('.opt').click()`);
  await fulano.answer('Log out Chrome on Mac?', 'Log out');
  await laptop.sees('Log in with RemiliaNET');
  await fulano.until(`!document.body.innerText.includes('Other devices')`, 'no other devices');
  // Someone who logged in and did not open the messages has no name.
  await laptop.tap('Log in with RemiliaNET');
  await laptop.sees('WELCOME BACK');
  await fulano.tap('Back');
  await fulano.line('Devices', '2');
  await fulano.sees('Unknown device');
  await fulano.shot('12e-unknown');
  // All of them at once takes the passkey. If it is not given, nothing happens, and the question stays.
  await fulano.tap('Log out all other devices');
  // Chrome's virtual passkey stays locked once it refuses, so this is what a page gets when it is cancelled.
  await fulano.js(`navigator.credentials.get = async () => { window.cancelled = true; throw new DOMException('', 'NotAllowedError'); }`);
  await fulano.tap('Log out');
  await fulano.until(`window.cancelled && !document.querySelector('dialog .danger').disabled`, 'the passkey is asked for, and not given');
  assert.equal(await fulano.js(`document.querySelector('dialog .wrong').textContent`), '');
  assert.equal(await fulano.js(`document.querySelectorAll('.opts')[1].querySelectorAll('.opt').length`), 1);
  await laptop.sees('WELCOME BACK');
  await fulano.js(`delete navigator.credentials.get`);
  await fulano.answer('Log out all other devices?', 'Log out', '12h-logout-all');
  await laptop.sees('Log in with RemiliaNET');
  await fulano.until(`!document.body.innerText.includes('Other devices')`, 'no other devices');
  // Or the backup key.
  await laptop.tap('Log in with RemiliaNET');
  await laptop.sees('WELCOME BACK');
  await fulano.tap('Back');
  await fulano.line('Devices', '2');
  await fulano.tap('Log out all other devices');
  await fulano.tap('Use backup key');
  await fulano.type('REMITALK-0000');
  await fulano.tap('Log out');
  await fulano.until(`document.querySelector('dialog .wrong').textContent.startsWith('A backup key starts with')`, 'that is not a backup key');
  await fulano.shot('12i-logout-all-by-hand');
  await fulano.type(backup);
  await fulano.answer('Log out all other devices?', 'Log out');
  await laptop.sees('Log in with RemiliaNET');
  await fulano.until(`!document.body.innerText.includes('Other devices')`, 'no other devices');
  step('each device can be told apart, and removing one, or all the others with the passkey, throws them out');

  // The arrow, and the phone's own way back, lead to the same place and leave nothing behind.
  await fulano.tap('Back');
  const deep = await fulano.js('history.length');
  for (const [name, words] of [['Blocked', 'No one is blocked'], ['Devices', 'This device'], ['Requests', '~mengana']]) {
    for (const goBack of [() => fulano.tap('Back'), () => fulano.js('history.back()')]) {
      await fulano.line(name);
      await fulano.sees(words);
      if (process.env.SHOTS) await fulano.shot(`12f-${name.toLowerCase().replace(' ', '-')}`);
      assert.doesNotMatch(await fulano.text(), /\b(false|undefined|null|NaN)\b/);
      await goBack();
      await fulano.sees('Delete account');
    }
  }
  assert.ok(await fulano.js('history.length') <= deep + 1);
  // Notifications, with a stand-in for the phone: what it answers when asked, and what it holds.
  const phone = `(() => { const keep = (endpoint) => ({ endpoint, toJSON: () => ({ endpoint, keys: { p256dh: 'B'.repeat(87), auth: 'a'.repeat(22) } }) }); let held = sessionStorage.held ? keep(sessionStorage.held) : null; let asked = 0; const says = () => sessionStorage.permission ?? 'default';
    window.phone = { asked: () => asked, lose: () => { held = null; delete sessionStorage.held; }, says: (p) => { sessionStorage.permission = p; } };
    Object.defineProperty(Notification, 'permission', { get: says }); Notification.requestPermission = async () => { asked++; if (says() === 'default') sessionStorage.permission = sessionStorage.answer; return says(); };
    PushManager.prototype.getSubscription = async () => held && { ...held, unsubscribe: async () => window.phone.lose() };
    PushManager.prototype.subscribe = async () => { if (says() !== 'granted') throw new Error('no'); await window.phone.late; sessionStorage.held = 'https://web.push.apple.com/' + Math.random(); held = keep(sessionStorage.held); return held; }; })()`;
  await fulano.call('Page.addScriptToEvaluateOnNewDocument', { source: phone });
  const settings = async () => { await fulano.visit(); await fulano.tap('Settings'); await fulano.sees('Delete account'); };
  const is = (on) => fulano.until(`document.querySelector('[role=switch]')?.ariaChecked === '${on}'`, `notifications ${on ? 'on' : 'off'}`);
  const comeBack = () => fulano.js(`document.dispatchEvent(new Event('visibilitychange', { bubbles: true }))`);
  // The knob is as far from the edge on every side.
  const gaps = async () => { await wait(250); return fulano.js(`(() => { const [s, k] = ['.switch', '.switch i'].map((q) => document.querySelector(q).getBoundingClientRect()); return [k.left - s.left, k.top - s.top, s.bottom - k.bottom, s.right - k.right].map((n) => Math.round(n * 100) / 100); })()`); };
  await settings();
  await is(false);
  assert.deepEqual(await gaps(), [3, 3, 3, 21]);
  await fulano.js(`sessionStorage.answer = 'denied'`);
  await fulano.line('Notifications');
  await is(false);
  assert.equal(await fulano.js(`!!document.querySelector('dialog')`), false);      // they have just said no: nothing to add
  await fulano.line('Notifications');
  await fulano.answer('Notifications are blocked', 'OK', '12k-blocked');
  await is(false);
  await fulano.js(`phone.says('granted')`);      // in the phone's settings
  await comeBack();
  await is(true);
  assert.deepEqual(await gaps(), [21, 3, 3, 3]);
  await fulano.shot('12z-switch-on');
  const asked = await fulano.js('phone.asked()');
  for (const on of [false, true]) { await fulano.line('Notifications'); await is(on); }      // from here on, without asking anyone
  assert.equal(await fulano.js('phone.asked()'), asked + 1);
  await fulano.js('phone.lose()');      // iPhone loses it
  await settings();
  await is(true);
  await fulano.line('Notifications');
  await is(false);
  await settings();
  await is(false);      // it does not come back by itself
  await fulano.js(`phone.says('default')`);
  step('notifications turn on and off here, say where to allow them when they are blocked, and come back by themselves');
  // The question above the chats goes away once it is answered, however long the address takes. If it never comes, it is asked for again.
  const question = 'Get notified of new messages?';
  for (const comes of [true, false]) {
    await fulano.js(`phone.says('default'); phone.lose(); sessionStorage.answer = 'granted'; localStorage.removeItem('no notices'); localStorage.removeItem('notices')`);
    await fulano.visit();
    await fulano.sees(question);
    await fulano.js(`phone.late = new Promise((ok, fail) => { phone.end = (comes) => { phone.late = null; if (comes) ok(); else fail(new Error('no')); }; }); 0`);
    await fulano.tap('Turn on');
    await fulano.until(`!document.body.innerText.includes(${JSON.stringify(question)})`, 'the question goes away');
    await fulano.tap('Settings');
    await fulano.sees('Delete account');
    await is(false);
    await fulano.js(`phone.end(${comes})`);
    if (!comes) { await wait(100); await is(false); await comeBack(); }
    await is(true);
  }
  await fulano.line('Notifications');
  await is(false);
  await fulano.js(`phone.says('default'); localStorage.setItem('no notices', 1)`);
  step('the question about notifications goes away as soon as it is answered');

  // Everything that cannot be undone asks first, and leaving the screen takes the question away.
  for (const [name, question] of [['Backup key', 'Replace your backup key?'], ['Export chats', 'Export all your chats?'], ['Log out', 'Log out?'], ['Delete account', 'Delete your account?']]) {
    await fulano.line(name);
    await fulano.answer(question, 'Cancel', `12i-${name.toLowerCase().replace(' ', '-')}`);
  }
  await fulano.line('Blocked');
  await fulano.sees('No one is blocked');
  await fulano.tap('Back');
  await fulano.line('Delete account');
  await fulano.until(`!!document.querySelector('dialog[open]')`, 'a question');
  await fulano.js('history.back()');
  await fulano.sees('Mengana');
  await fulano.until(`!document.querySelector('dialog')`, 'no question left behind');
  await fulano.tap('Settings');
  await fulano.sees('Delete account');
  step('Settings is a menu, and going back works the same from the screen and from the phone');

  const lost = await person('mengana');
  await lost.tap('Log in with RemiliaNET');
  await lost.tap('Can’t unlock?');
  await lost.answer('Start over?', 'Start over', '13b-start-over');
  await lost.tap('Create passkey');
  await lost.sees('No messages yet');
  await mengana.sees('Log in with RemiliaNET');      // the device from before is out
  await fulano.visit();
  await fulano.tapRow('Mengana');
  await fulano.sees('Mengana’s safety code changed');
  await fulano.say('new phone?');
  await lost.tapRow('Fulano');
  await lost.sees('new phone?');
  assert.deepEqual(await lost.said(), ['< new phone?']);
  await fulano.shot('13-started-over');
  step('starting over: an empty list and the other devices out; the friend is told and keeps everything');

  // RemiliaNET stops showing the keys it signs with.
  await fulano.call('Network.enable');
  await fulano.call('Network.setBlockedURLs', { urls: ['*/openid-connect/certs*'] });
  await fulano.visit();
  await fulano.tapRow('Mengana');
  await fulano.sees('new phone?');
  await fulano.say('still here');
  await lost.sees('still here');
  const zutano = await person('zutano');
  await zutano.tap('Log in with RemiliaNET');
  await zutano.tap('Request access');
  await zutano.sees('REQUEST SENT');
  await fulano.tap('Back');
  await fulano.tap('Settings');
  await fulano.line('Requests');
  await fulano.tap('Approve');
  await zutano.tap('Create passkey');
  await zutano.type('fulano');
  await zutano.tapRow('Fulano');
  await zutano.say('hi, it is zutano');
  // RemiliaNET is asked for everyone's picture, not only for those zutano talks to.
  await zutano.until(`performance.getEntriesByType('resource').some((r) => r.name.endsWith('/pfp/mengana.svg'))`, 'a picture of someone else');
  await fulano.visit();
  await fulano.sees('Waiting for RemiliaNET');
  await fulano.shot('15-unchecked-list');
  assert.doesNotMatch(await fulano.text(), /Zutano/);
  await fulano.js(`history.pushState({ name: 'chat', with: '00000000-0000-4000-8000-000000000002' }, ''); dispatchEvent(new PopStateEvent('popstate', { state: history.state }))`);
  await fulano.sees('Waiting for RemiliaNET. Some messages may not show yet.');
  await fulano.say('hello?');
  await fulano.sees('RemiliaNET isn’t answering. Try again later.');
  assert.doesNotMatch(await fulano.text(), /safety code|missing/);
  await fulano.shot('16-unchecked');
  await fulano.call('Network.setBlockedURLs', { urls: [] });
  await fulano.tap('Not sent · Retry');
  await zutano.sees('hello?');
  await fulano.sees('hi, it is zutano');
  await fulano.visit();
  await fulano.tapRow('Mengana');
  await fulano.sees('new phone?');
  await fulano.sees('safety code changed');
  step('when RemiliaNET does not answer, checked keys keep working, and the rest says so and opens later');

  // Blocking, and a chat deleted only for one.
  await fulano.js(`document.querySelector('.bar .who').click()`);
  await fulano.line('Block');
  await fulano.answer('Block Mengana?', 'Block', '18b-block');
  await fulano.line('Unblock');      // and back again, which asks nothing
  await fulano.line('Block');
  await fulano.answer('Block Mengana?', 'Block');
  await fulano.sees('Unblock');
  await fulano.tap('Back');
  await fulano.sees('You blocked Mengana');
  // Where one cannot write there are no reactions, and what is held has its menu all the same, that goes away. It was left on top of everything.
  {
    const at = await fulano.js(`(() => { const r = [...document.querySelectorAll('#talk .bubble')].at(-1).getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`);
    const away = async (how) => { await fulano.until(`!!document.querySelector('.over-all .menu')`, `the menu, ${how}`); assert.equal(await fulano.js(`document.querySelectorAll('.over-all .strip').length`), 0); await fulano.mouse('mousePressed', { x: 200, y: 20 }, 'left'); await fulano.mouse('mouseReleased', { x: 200, y: 20 }, 'left'); await fulano.until(`!document.querySelector('.over-all, .held')`, `the menu gone, ${how}`); };
    await fulano.touch('touchStart', at);
    await fulano.until(`!!document.querySelector('.over-all')`, 'something');
    await fulano.touch('touchEnd');
    await away('with a finger');
    await fulano.mouse('mousePressed', at, 'right');
    await fulano.mouse('mouseReleased', at, 'right');
    await away('with a mouse');
    assert.equal(await fulano.js('history.state.name'), 'chat');
  }
  await fulano.shot('18-blocked');
  await lost.say('are you there?');
  await lost.sees('are you there?');
  await fulano.tap('Back');
  await fulano.tap('Settings');
  await fulano.line('Blocked', '1');
  await fulano.sees('~mengana');
  await fulano.shot('12b-settings-blocked');
  await fulano.js(`document.querySelector('#app > .win:last-child .row').click()`);
  await fulano.answer('Unblock Mengana?', 'Unblock');
  await fulano.sees('No one is blocked');
  await fulano.tap('Back');
  await fulano.sees('Delete account');
  await fulano.tap('Back');
  await fulano.tapRow('Mengana');
  await lost.say('now?');
  await fulano.sees('now?');
  assert.doesNotMatch(await fulano.text(), /are you there|missing/);
  await fulano.say('now');
  await lost.sees('now');
  await lost.js(`document.querySelector('.bar .who').click()`);
  await lost.line('Delete chat');
  await lost.answer('Delete this chat?', 'Delete', '19-delete-chat');
  await lost.sees('No messages yet');
  await fulano.say('and one more');
  await lost.sees('and one more');
  await lost.tapRow('Fulano');
  assert.deepEqual(await lost.said(), ['< and one more']);
  await lost.tap('Back');
  step('blocking stops what comes, and only that; a chat deleted for one starts again with the next message');

  // The handle changes on RemiliaNET while the app is open, with something half written.
  await fulano.type('half writ');
  await fulano.js(`(() => { const [now, ask] = [Date.now, window.fetch]; Date.now = () => now() + 11 * 60_000; window.fetch = (a, o) => (String(a).endsWith('/users/fulano') ? Promise.resolve(new Response('{}', { status: 404 })) : ask(a, o)); window.undo = () => { window.fetch = ask; }; document.dispatchEvent(new Event('visibilitychange', { bubbles: true })); })()`);
  await fulano.until(`document.body.textContent.includes('Your handle changed on RemiliaNET')`, 'told about the handle');
  assert.equal(await fulano.js(`document.querySelector('textarea.field').value`), 'half writ');
  await fulano.tap('Back');
  await fulano.sees('Your handle changed on RemiliaNET');
  await fulano.shot('17-renamed');
  await fulano.js(`(() => { undo(); document.dispatchEvent(new Event('visibilitychange', { bubbles: true })); })()`);
  await fulano.until(`!document.body.textContent.includes('Your handle changed on RemiliaNET')`, 'the handle came back');
  await fulano.tapRow('Mengana');
  await fulano.sees('new phone?');
  step('coming back to the app, it notices that the handle changed, and what was being written stays');

  for (const p of [fulano, lost, laptop, zutano]) {
    assert.doesNotMatch(await p.text(), /\b(false|undefined|null|NaN|\[object)\b| 0\n/);
    assert.deepEqual(await p.js(`[...document.querySelectorAll('.chip')].filter((c) => c.scrollWidth > c.clientWidth + 1).map((c) => c.textContent)`), []);
  }
  await fulano.tap('Back');
  await fulano.tap('Settings');
  await fulano.sees('Delete account');
  assert.doesNotMatch(await fulano.text(), /\b(false|undefined|null|NaN)\b/);
  await fulano.shot('14-settings');
  step('no stray words on the screens, and no name cut short');

  // Addresses can be tapped, and nothing else becomes one.
  await fulano.tap('Back');
  await fulano.tapRow('Mengana');
  await lost.tapRow('Fulano');
  await lost.say('look (https://remilia.net/a_(b)), www.miladymaker.net. not javascript:alert(1) nor remilia.net <a href="x">x</a>');
  await fulano.until(`document.querySelectorAll('.bubble a').length === 2`, 'two addresses');
  assert.deepEqual(await fulano.js(`[...document.querySelectorAll('.bubble a')].map((a) => [a.textContent, a.href, a.target, a.rel])`), [['https://remilia.net/a_(b)', 'https://remilia.net/a_(b)', '_blank', 'noopener noreferrer'], ['www.miladymaker.net', 'https://www.miladymaker.net/', '_blank', 'noopener noreferrer']]);
  assert.equal((await fulano.said()).at(-1), '< look (https://remilia.net/a_(b)), www.miladymaker.net. not javascript:alert(1) nor remilia.net <a href="x">x</a>');
  // While it is written it is seen already, with its signs, and letter under letter.
  const typed = (words) => lost.js(`(() => { const f = document.querySelector('.write textarea'); f.focus(); f.value = ${JSON.stringify(words)}; f.dispatchEvent(new Event('input')); })()`);
  const inkOf = () => lost.js(`(() => { const u = document.querySelector('.ghost'); const f = document.querySelector('.write textarea'); return [u.hidden, f.classList.contains('inked'), getComputedStyle(f).webkitTextFillColor === 'rgba(0, 0, 0, 0)', u.firstChild.textContent.replace('\u200b', '')]; })()`);
  await typed('nothing special, a_file_name');
  assert.deepEqual((await inkOf()).slice(0, 3), [true, false, false]);
  for (const words of ['*bold* _it_ ~un~ `co_de` x', '*one two three four five six seven eight nine ten* and _some more of it, on several lines_ `with code`', '*a*\n\n', '*_both_* ' + 'word '.repeat(80), '- one\n- *two* and enough words to need another line under it\n1. three\n> four _five_\n```\nsix\n  seven\n```\n~eight~']) {
    await typed(words);
    assert.deepEqual(await inkOf(), [false, true, true, words]);
    // Each letter is where it would be without any style, which is where the field has it.
    const [far, letters] = await lost.js(`(() => { const ink = document.querySelector('.ghost').firstChild; const places = () => { const all = []; const walk = document.createTreeWalker(ink, NodeFilter.SHOW_TEXT); for (let t; t = walk.nextNode();) for (let i = 0; i < t.length; i++) { const r = document.createRange(); r.setStart(t, i); r.setEnd(t, i + 1); const b = r.getBoundingClientRect(); all.push([b.x, b.y + b.height / 2]); } return all; };
      const styled = places(); const kept = ink.innerHTML; ink.textContent = ink.textContent; const bare = places(); ink.innerHTML = kept; return [Math.max(...styled.map(([x, y], i) => Math.max(Math.abs(x - bare[i][0]), Math.abs(y - bare[i][1])))), styled.length]; })()`);
    assert.ok(letters === words.length + 1 && far < 1, `${words}: ${far} px`);
    // And as many lines as the field itself.
    assert.ok(await lost.js(`(() => { const f = document.querySelector('.write textarea'); return Math.abs(document.querySelector('.ghost').firstChild.offsetHeight + 16 - f.scrollHeight) <= 1; })()`), `the same lines as the field: ${words}`);
  }
  await lost.call('Emulation.setFocusEmulationEnabled', { enabled: true });      // a window behind another does not say that something moved
  await lost.js(`document.querySelector('.write textarea').scrollTop = 1e6`);
  await lost.until(`(() => { const f = document.querySelector('.write textarea'); return f.scrollTop > 0 && document.querySelector('.ghost').firstChild.style.transform === 'translateY(' + -f.scrollTop + 'px)'; })()`, 'what is behind goes with the field');
  await lost.call('Emulation.setFocusEmulationEnabled', { enabled: false });
  await typed('*bold* _italic_ ~struck~ `npm_run`\n- one\n- two\n> a quote');
  await lost.shot('19-writing');
  // Left half way, the list says it without the signs.
  await wait(250);
  await lost.tap('Back');
  await lost.until(`document.querySelector('.row .last .usual')?.textContent.startsWith('Draft: bold italic struck npm_run')`, 'the draft');      // the other one may be writing
  await lost.shot('19-draft');
  await lost.tapRow('Fulano');
  await lost.until(`document.querySelector('.write textarea').value.startsWith('*bold* _italic_')`, 'the draft, as it was typed');
  await typed('');
  assert.equal((await inkOf())[0], true);
  // Bold and the others: made of elements, and without the signs in the list and in an answer.
  await lost.say('*bold* _italic_ ~struck~ `npm_run *x*` and a_file_name, ~fulano and ~mengana <b>no</b>');
  await fulano.until(`document.querySelectorAll('#talk .bubble code').length === 1`, 'the code');
  const last = `[...document.querySelectorAll('#talk .bubble')].at(-1)`;
  assert.deepEqual(await fulano.js(`[...${last}.children].map((e) => [e.localName, e.textContent])`), [['b', 'bold'], ['i', 'italic'], ['s', 'struck'], ['code', 'npm_run *x*'], ['span', '~fulano'], ['button', '~mengana']]);      // the last two are people: see browser-naming.mjs
  assert.equal((await fulano.said()).at(-1), '< bold italic struck npm_run *x* and a_file_name, ~fulano and ~mengana <b>no</b>');
  assert.deepEqual(await fulano.js(`(() => { const [b, i, s, c] = ['b', 'i', 's', 'code'].map((q) => getComputedStyle(${last}.querySelector(q))); return [+b.fontWeight >= 600, i.fontStyle, s.textDecorationLine, c.backgroundColor !== 'rgba(0, 0, 0, 0)']; })()`), [true, 'italic', 'line-through', true]);
  // Lists, quotes and code of several lines, with no empty lines around but those that were typed.
  await lost.say('bring:\n- popcorn, the big bag and not the small one like last time\n- *the projector*\n\n1. first\n2. then\n10. last\n> who has the keys?\n> not me\n```\nif (late) {\n  run()\n}\n```\nsee you');
  await fulano.until(`!!document.querySelector('#talk .bubble pre')`, 'the code');
  assert.deepEqual(await fulano.js(`[...${last}.children].map((e) => [e.localName, e.children.length, e.textContent])`), [['ul', 2, 'popcorn, the big bag and not the small one like last timethe projector'], ['ol', 3, 'firstthenlast'], ['blockquote', 0, 'who has the keys?\nnot me'], ['pre', 0, 'if (late) {\n  run()\n}']]);
  assert.deepEqual(await fulano.js(`[...${last}.querySelectorAll('ol li')].map((e) => e.value)`), [1, 2, 10]);
  assert.ok(await fulano.js(`(() => { const b = ${last}; const all = [...b.children].map((e) => e.getBoundingClientRect()); const inside = b.getBoundingClientRect(); const gaps = all.slice(1).map((r, i) => r.top - all[i].bottom); return gaps[0] >= 18 && gaps[0] <= 30 && gaps.slice(1).every((g) => g >= 0 && g < 9) && all.every((r) => r.left >= inside.left && r.right <= inside.right) && b.scrollWidth <= b.clientWidth; })()`), 'each thing under the other');
  await fulano.shot('19-words');
  await fulano.sees('Today');
  step('addresses in a message can be tapped, and nothing else');

  // Answering one, from the menu.
  const press = async (p, words) => { await p.js(`(() => { const b = [...document.querySelectorAll('.bubble')].find((one) => one.textContent === ${JSON.stringify(words)}); const r = b.getBoundingClientRect(); if (r.top < 120) b.scrollIntoView({ block: 'center' }); })()`); const spot = await p.where(words); await p.mouse('mousePressed', spot, 'right'); await p.mouse('mouseReleased', spot, 'right'); await p.until(`!!document.querySelector('.menu')`, 'the menu'); };
  await lost.say('which one?');
  await fulano.sees('which one?');
  await press(fulano, 'which one?');
  assert.deepEqual(await fulano.js(`[...document.querySelectorAll('.menu button')].map((b) => b.textContent)`), ['Reply', 'Copy']);
  await fulano.tap('Reply');
  await fulano.sees('Message');
  // Not even when the app is closed right after: without the wait that follows each key, leaving is what writes it down.
  await fulano.js(`(() => { const later = window.setTimeout; window.setTimeout = (f, ms, ...rest) => (ms === 200 ? 0 : later(f, ms, ...rest)); })()`);
  await wait(250);                                                  // the ones already running
  await fulano.type('this one');
  await fulano.shot('20-answering');
  // Leaving does not lose it, nor what it answers.
  await fulano.tap('Back');
  await fulano.sees('Draft: this one');
  await fulano.shot('21-draft');
  await fulano.until(`(async () => [...(await (await import('/store.js')).store.get('drafts')).values()].some((d) => d.text === 'this one'))()`, 'the draft on the disk');
  await fulano.visit();
  await fulano.sees('Draft: this one');
  await fulano.tapRow('Mengana');
  await fulano.until(`document.querySelector('textarea').value === 'this one' && document.querySelector('.answering .quote')?.textContent === 'Mengana: which one?'`, 'the draft, and what it answers');
  await fulano.tap('Send');
  await lost.until(`[...document.querySelectorAll('#talk .quote')].some((q) => q.textContent === 'You: which one?' && q.nextElementSibling.textContent === 'this one')`, 'an answer to one of theirs');
  assert.equal(await fulano.js(`document.querySelector('textarea').value + document.querySelector('.answering').hidden`), 'true');
  await lost.shot('22-answer');
  await lost.js(`[...document.querySelectorAll('#talk .quote')].at(-1).click()`);
  await lost.until(`document.querySelector('.said.shown')?.textContent === 'which one?'`, 'the one it answers, shown');
  // One that the other person deleted for themselves.
  await press(fulano, 'now?');
  await fulano.tap('Reply');
  await fulano.say('and that one');
  await lost.sees('Message not available');
  await fulano.tap('Back');
  await fulano.sees('You: and that one');
  assert.doesNotMatch(await fulano.text(), /Draft/);
  await fulano.tapRow('Mengana');
  step('a message can answer another, and what is half written stays');

  // Reading further up while more arrive.
  for (let i = 0; i < 14; i++) await lost.say(`one more ${i}`);
  await fulano.sees('one more 13');
  assert.equal(await fulano.js(`document.querySelector('.down').hidden`), true);
  await fulano.js(`document.querySelector('#talk').scrollTop = 0`);
  await fulano.until(`!document.querySelector('.down').hidden && document.querySelector('.down .num').hidden`, 'a way down');
  await lost.say('down here');
  await lost.say('and here');
  await fulano.until(`document.querySelector('.down .num').textContent === '2'`, 'two new ones');
  assert.ok(await fulano.js(`document.querySelector('#talk').scrollTop < 200`), 'it does not move by itself');
  await fulano.shot('23-down');
  await fulano.tap('Go to the last message');
  await fulano.until(`document.querySelector('.down').hidden && document.querySelector('#talk').scrollHeight - document.querySelector('#talk').scrollTop - document.querySelector('#talk').clientHeight < 40`, 'the end');
  step('while reading further up, new ones are counted and the end is one tap away');

  // A message on its way, one that could not go, and leaving meanwhile.
  assert.equal(await fulano.js(`document.querySelector('.send').disabled`), true);
  await fulano.js(`window.held = []; WebSocket.prototype.real = WebSocket.prototype.send; WebSocket.prototype.send = function (text) { if (/"ask":"(post|list)"/.test(text)) window.held.push([this, text]); else this.real(text); }`);
  await fulano.say('slow one');
  await fulano.until(`!!document.querySelector('.sending')`, 'on its way');
  await wait(700);
  assert.equal(await fulano.js(`getComputedStyle(document.querySelector('.sending')).opacity`), '1');
  await fulano.shot('24-sending');
  await fulano.tap('Back');
  await fulano.tapRow('Mengana');
  await fulano.sees('slow one');
  await fulano.js(`WebSocket.prototype.send = WebSocket.prototype.real; window.held.forEach(([s, t]) => s.real(t))`);
  await lost.sees('slow one');
  await fulano.until(`!document.querySelector('.sending') && [...document.querySelectorAll('.bubble')].filter((b) => b.textContent === 'slow one').length === 1`, 'sent, once');
  step('a message on its way says so, and is not lost by leaving');

  // The line falls: it is said in the bar, and nothing under it moves.
  await fulano.js(`(() => { window.lines = []; const send = WebSocket.prototype.send; WebSocket.prototype.send = function (text) { if (!lines.includes(this)) lines.push(this); send.call(this, text); }; })()`);
  await fulano.say('one before it falls');
  await lost.sees('one before it falls');
  const top = () => fulano.js(`document.querySelector('#talk').getBoundingClientRect().y`);
  const was = await top();
  await fulano.js(`lines.forEach((l) => { l.onclose(); l.close(); })`);      // a line that falls does not say goodbye
  await fulano.until(`!!document.querySelector('.bar .who .offline')?.offsetParent && !document.querySelector('.bar .who .online').offsetParent`, 'said in the bar');
  assert.equal(await top(), was);
  await fulano.until(`!document.querySelector('.bar .who .offline').offsetParent && !!document.querySelector('.bar .who .online').offsetParent`, 'the line again');
  step('without a line it says so in the bar, and nothing moves');

  {
  // Press and hold on a chat, or the other button of the mouse.
  await fulano.tap('Back');
  const spot = (name) => fulano.js(`(() => { const r = [...document.querySelectorAll('.row')].find((r) => r.textContent.includes('${name}')).getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2, height: r.height, top: r.y }; })()`);
  const menu = () => fulano.js(`[...document.querySelectorAll('.menu button')].map((b) => b.textContent)`);
  const quiet = await spot('Mengana');
  await fulano.call('Emulation.setFocusEmulationEnabled', { enabled: true });
  // The list is painted again with the finger on it, as when a message arrives: the menu is that of the row that is there now. It was left on
  // the screen, and nothing took it away.
  await fulano.js(`window.under = [...document.querySelectorAll('.row')].find((r) => r.textContent.includes('Mengana')); under.addEventListener('touchstart', () => document.querySelector('.finder input').dispatchEvent(new Event('focus')), { once: true })`);
  await fulano.touch('touchStart', { x: quiet.x, y: quiet.y });
  await fulano.until(`!!document.querySelector('.menu')`, 'the menu');
  assert.deepEqual(await fulano.js(`[under.isConnected, document.querySelectorAll('.row.held').length]`), [false, 1]);
  await fulano.touch('touchEnd');
  await wait(100);
  assert.deepEqual([await menu(), await fulano.js(`history.state.name`)], [['Mark as unread', 'Mute', 'Delete'], 'list']);      // and the chat does not open
  await fulano.shot('25-hold');
  // iPhone selects the text under a finger that stays, and by then that is the menu. Chrome does not: this only sees that it could not.
  await fulano.call('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 });
  const selectable = await fulano.js(`(() => { const all = [...document.querySelectorAll('body *')].filter((e) => e.offsetParent && [...e.childNodes].some((n) => n.nodeType === 3 && n.data.trim())); return [matchMedia('(pointer: coarse)').matches, all.filter((e) => getComputedStyle(e).webkitUserSelect !== 'none').map((e) => e.textContent), getComputedStyle(document.querySelector('.field')).webkitUserSelect, document.querySelector('.menu button').dispatchEvent(new Event('selectstart', { bubbles: true, cancelable: true }))]; })()`);
  await fulano.call('Emulation.setTouchEmulationEnabled', { enabled: false });
  assert.deepEqual(selectable, [true, [], 'text', false]);
  await fulano.tap('Mark as unread');
  await fulano.call('Emulation.setFocusEmulationEnabled', { enabled: false });
  await fulano.until(`document.querySelector('.row.unread .num')?.getAttribute('aria-label') === 'Unread'`, 'the mark');
  const right = async () => { await fulano.until(`!document.querySelector('.over-all')`, 'the one before to go'); const at = await spot('Mengana'); await fulano.mouse('mousePressed', at, 'right'); await fulano.mouse('mouseReleased', at, 'right'); await fulano.until(`!!document.querySelector('.menu')`, 'the menu'); };
  await right();
  assert.deepEqual(await menu(), ['Mark as read', 'Mute', 'Delete']);
  await fulano.tap('Mute');
  await fulano.until(`!!document.querySelector('.row.muted .hush')`, 'the crossed bell');
  assert.deepEqual(await fulano.js(`(({ width, height }) => [width, height])(document.querySelector('.row.muted .num').getBoundingClientRect())`), [18, 18]);
  assert.deepEqual(await spot('Mengana'), quiet);      // nothing grows
  await fulano.shot('26-muted');
  await fulano.tapRow('Mengana');
  await fulano.js(`document.querySelector('.bar .who').click()`);
  await fulano.until(`document.querySelector('[role=switch]')?.ariaChecked === 'true'`, 'muted in the profile too');
  await fulano.shot('27-mute-profile');
  await fulano.line('Mute');
  await fulano.until(`document.querySelector('[role=switch]').ariaChecked === 'false' && !document.querySelector('.row.muted')`, 'not any more');
  await fulano.tap('Back');
  await fulano.tap('Back');
  await fulano.until(`![...document.querySelectorAll('.row')].some((r) => r.textContent.includes('Mengana') && r.querySelector('.num'))`, 'read');
  await right();
  await fulano.tap('Delete');
  await fulano.answer('Delete this chat?', 'Cancel');
  step('a chat can be held: to come back to it, to silence it and to delete it');
  }

  // Reactions, in the way of RemiliaNET's global chat: on top of the menu, with a finger or with a mouse.
  {
    await fulano.call('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 5, y: 5 });      // a phone has no mouse resting on something
    await fulano.tapRow('Mengana');
    const last = () => fulano.js(`(() => { const all = [...document.querySelectorAll('.bubble')].filter((b) => b.textContent === 'one before it falls'); const r = all.at(-1).getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`);
    await fulano.sees('one before it falls');
    await wait(200);
    await fulano.touch('touchStart', await last());
    await fulano.until(`!!document.querySelector('.over-all .strip')`, 'the strip');
    await fulano.touch('touchEnd');
    await wait(150);
    assert.deepEqual(await fulano.js(`[...document.querySelectorAll('.over-all button')].map((b) => b.textContent)`), ['😹', '🤍', '👍', '😮', '🔥', '🪲', 'Reply', 'Copy', 'Delete']);
    await fulano.shot('28-react');
    // It comes away from the rest: the strip above and the menu below, as far from it to the eye, on its side, and all of it in sight.
    const parts = () => fulano.js(`(() => { const box = (s) => { const { left, right, top, bottom } = document.querySelector(s).getBoundingClientRect(); return { left, right, top, bottom }; }; const [strip, copy, menu] = [box('.lift .strip'), box('.lifted'), box('.lift .menu')]; return { above: copy.top - strip.bottom, below: menu.top - copy.bottom, right: [strip.right, copy.right, menu.right], top: strip.top, end: menu.bottom, at: copy.top, high: innerHeight, bar: document.querySelector('#talk').getBoundingClientRect().top, hidden: getComputedStyle(document.querySelector('.bubble.held')).visibility, still: getComputedStyle(document.querySelector('#talk')).overflowY }; })()`);
    await wait(300);
    const low = await parts();
    assert.deepEqual([Math.round(low.above), Math.round(low.below), low.hidden, low.still], [14, 12, 'hidden', 'hidden']);
    assert.ok(low.right.every((x) => Math.abs(x - low.right[0]) < 1) && low.top >= low.bar && low.end <= low.high - 14, JSON.stringify(low));
    await lost.say('while the menu is open');
    await fulano.sees('while the menu is open');
    assert.equal(await fulano.js(`document.querySelector('.bubble.held')?.textContent + !!document.querySelector('.strip')`), 'one before it fallstrue');      // it stays
    await fulano.tap('React with 🪲');
    await fulano.until(`!document.querySelector('.lift') && getComputedStyle(document.querySelector('#talk')).overflowY === 'auto' && !document.querySelector('.held')`, 'all back in its place');
    // One at the top moves down, only as much as the strip needs; and one in the middle stays where it is.
    const inSight = (words) => fulano.js(`(() => { const r = [...document.querySelectorAll('#talk .bubble')].find((b) => b.textContent === '${words}').getBoundingClientRect(); return { x: r.x + 20, y: r.y + r.height / 2, top: r.top, bottom: r.bottom }; })()`);
    const lifted = async (words) => { const at = await inSight(words); await fulano.touch('touchStart', { x: at.x, y: at.y }); await fulano.until(`!!document.querySelector('.lift')`, 'lifted'); await fulano.touch('touchEnd'); await wait(350); const now = await parts(); await fulano.js(`document.querySelector('.veil').dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, cancelable: true }))`); await fulano.until(`!document.querySelector('.over-all')`, 'closed'); return [at, now]; };
    await fulano.js(`(() => { const t = document.querySelector('#talk'); const b = [...t.querySelectorAll('.bubble')].find((b) => b.textContent === 'one more 2'); t.scrollTop += b.getBoundingClientRect().top - t.getBoundingClientRect().top - 4; })()`);
    await wait(150);
    const [up, down] = await lifted('one more 2');
    assert.ok(down.at > up.top && Math.abs(down.top - down.bar - 10) < 1 && Math.round(down.above) === 14, JSON.stringify([up, down]));
    const [mid, same] = await lifted('one more 8');
    assert.ok(Math.abs(mid.top - same.at) < 1, JSON.stringify([mid, same]));
    await fulano.js(`document.querySelector('#talk').scrollTop = 1e6`);
    const chips = (p) => p.js(`[...document.querySelectorAll('.chips')].map((c) => [...c.querySelectorAll('button')].map((b) => b.textContent + (b.ariaPressed === 'true' ? ' mine' : '')).join())`);
    await fulano.until(`!document.querySelector('.over-all') && !!document.querySelector('.chips')`, 'the reaction');
    await lost.until(`!!document.querySelector('.chips')`, 'the reaction, there');
    assert.deepEqual([await chips(fulano), await chips(lost)], [['🪲 mine'], ['🪲']]);
    await lost.js(`document.querySelector('.chips button').click()`);      // the same one
    await fulano.until(`document.querySelector('.chips button')?.textContent === '🪲2'`, 'both');
    await lost.tap('Back');
    await lost.sees('You reacted 🪲 to “one before it falls”');
    await lost.shot('29-reacted-list');
    await lost.tapRow('Fulano');
    await lost.sees('one before it falls');
    // With a mouse: nothing by itself, and a right click puts the strip above and the menu below. Nothing blurs, and a message that has room stays.
    await lost.size(1000, 640);
    // Its tab is behind another, and does not hear of a new size until it is drawn: then the menu would close, as it should.
    const drawn = () => lost.call('Page.captureScreenshot');
    await drawn();
    const box = (words) => lost.js(`(() => { const { left, right, top, bottom } = [...document.querySelectorAll('#talk .bubble')].filter((b) => b.textContent === '${words}').at(-1).getBoundingClientRect(); return { left, right, top, bottom, x: left + 20, y: (top + bottom) / 2 }; })()`);
    const still = async (words) => { let spot; for (let was = ''; was !== JSON.stringify(spot = await box(words)); await wait(250)) was = JSON.stringify(spot); return spot; };      // after changing size
    const right = async (words) => { const { x, y } = await box(words); await lost.mouse('mousePressed', { x, y }, 'right'); await lost.mouse('mouseReleased', { x, y }, 'right'); await lost.until(`!!document.querySelector('.lift .menu')`, 'the menu'); };
    const laid = async () => { await wait(350); return lost.js(`(() => { const box = (s) => { const { left, right, top, bottom } = document.querySelector(s).getBoundingClientRect(); return { left, right, top, bottom }; }; const [strip, copy, menu] = [box('.lift .strip'), box('.lifted'), box('.lift .menu')]; return { above: copy.top - strip.bottom, below: menu.top - copy.bottom, at: copy.top, left: [strip, copy, menu].map((b) => Math.round(b.left)), right: [strip, copy, menu].map((b) => Math.round(b.right)), top: strip.top, end: menu.bottom, high: innerHeight, strips: document.querySelectorAll('.strip').length, veil: !!document.querySelector('.veil') }; })()`); };
    const spot = await still('one before it falls');
    await lost.call('Input.dispatchMouseEvent', { type: 'mouseMoved', x: spot.x, y: spot.y });
    await wait(150);
    assert.equal(await lost.js(`document.querySelectorAll('.strip').length`), 0);
    await lost.js(`[...document.querySelectorAll('#talk .bubble')].find((b) => b.textContent === 'one more 8').scrollIntoView({ block: 'center' })`);
    const middle = await still('one more 8');
    await right('one more 8');
    const there = await laid();
    assert.deepEqual([Math.round(there.above), Math.round(there.below), there.strips, there.veil], [10, 8, 1, false], JSON.stringify(there));
    assert.ok(Math.abs(there.at - middle.top) < 1 && there.right.every((x) => Math.abs(x - there.right[0]) <= 1), JSON.stringify([middle, there]));
    await lost.shot('30-mouse');
    await lost.call('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape' });
    // A right click on another one closes this and opens that, and the last of all does not move either.
    await lost.js(`document.querySelector('#talk').scrollTop = 1e6`);
    await lost.say('the last of all');
    await lost.until(`!document.querySelector('.over-all')`, 'closed');
    const end = await still('the last of all');
    await right('one before it falls');
    const { left } = await laid();      // from the other person: on the other side
    assert.ok(left.every((x) => Math.abs(x - left[0]) <= 1), JSON.stringify(left));
    await lost.shot('30a-mouse-theirs');
    await right('the last of all');
    assert.equal(await lost.js(`document.querySelector('.lifted').textContent + document.querySelectorAll('.over-all').length + document.querySelectorAll('.held').length`), 'the last of all11');
    const low2 = await laid();
    assert.ok(low2.at === end.top && Math.round(low2.below) === 8 && low2.end <= low2.high - 8, JSON.stringify([end, low2]));
    await lost.shot('30b-mouse-last');
    await lost.call('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape' });
    await wait(250);
    assert.deepEqual([await box('the last of all'), await lost.js(`document.querySelectorAll('.over-all, .held').length`)], [end, 0]);
    // Nor in a narrow window, where the menu does not fit under it.
    await lost.call('Emulation.setDeviceMetricsOverride', { width: 480, height: 640, deviceScaleFactor: 2, mobile: false });
    await drawn();
    const slim = await still('the last of all');
    await right('the last of all');
    const above = await laid();
    assert.ok(above.at === slim.top && Math.round(above.above) === 10 && above.end < above.top && above.top < above.at, JSON.stringify([slim, above]));
    await lost.shot('30c-mouse-narrow');
    await lost.call('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape' });
    await lost.size(1000, 640);
    await drawn();
    await still('one before it falls');
    await right('one before it falls');
    await lost.tap('React with 🔥');
    await lost.until(`!document.querySelector('.over-all')`, 'closed');
    await fulano.until(`[...document.querySelectorAll('.chips button')].map((b) => b.textContent).join() === '🔥,🪲'`, 'one each');
    await fulano.shot('31-one-each');
    await fulano.js(`[...document.querySelectorAll('.chips button')].find((b) => b.ariaPressed === 'true').click()`);      // taken back
    await lost.until(`[...document.querySelectorAll('.chips button')].map((b) => b.textContent).join() === '🔥'`, 'one less');
    await lost.size(390, 780);
    await fulano.tap('Back');
    step('a few reactions, on top of the menu with a finger or a mouse, and one more tap takes them back');
  }

  // A photo, with the place where it was taken hidden in it, as phones do.
  {
    const make = (w, h, sky) => `(async () => { const c = Object.assign(document.createElement('canvas'), { width: ${w}, height: ${h} }); const p = c.getContext('2d'); const g = p.createLinearGradient(0, 0, 0, ${h}); g.addColorStop(0, '${sky}'); g.addColorStop(.6, '#ffe9c9'); g.addColorStop(.61, '#5d8a4c'); g.addColorStop(1, '#2f5230'); p.fillStyle = g; p.fillRect(0, 0, ${w}, ${h}); p.fillStyle = '#1c7a3c'; p.beginPath(); p.ellipse(${w} * .5, ${h} * .72, ${w} * .13, ${w} * .17, 0, 0, 7); p.fill(); p.fillStyle = '#0d3b1d'; p.fillRect(${w} * .497, ${h} * .72 - ${w} * .17, ${w} * .006, ${w} * .34); const b = new Uint8Array(await (await new Promise((ok) => c.toBlob(ok, 'image/jpeg', .95))).arrayBuffer()); const exif = new TextEncoder().encode('Exif\\0\\0GPS -34.6037 -58.3816'); return new File([b.slice(0, 2), new Uint8Array([255, 225, 0, exif.length + 2]), exif, b.slice(2), 'MotionPhoto_Data'], 'IMG_1234.jpg', { type: 'image/jpeg' }); })()`;
    const pick = (p, w, h, sky) => p.js(`(async () => { window.taken = await ${make(w, h, sky)}; const d = new DataTransfer(); d.items.add(taken); const f = document.querySelector('input[type=file]'); f.files = d.files; f.dispatchEvent(new Event('change')); })()`);
    for (const p of [fulano, lost]) await p.js(`(() => { window.blobs = []; const make = URL.createObjectURL; URL.createObjectURL = (b) => { blobs.push(b); return make(b); }; })()`);
    await fulano.tapRow('Mengana');
    await fulano.sees('one before it falls');
    assert.equal(await fulano.js(`document.querySelector('.send').disabled`), true);
    await pick(fulano, 4000, 3000, '#7fb2e8');
    await fulano.until(`!document.querySelector('.send').disabled && document.querySelector('.answering img')?.naturalWidth > 0`, 'ready to go');
    await fulano.shot('32-attached');
    await fulano.say('look at this one');
    await lost.until(`!!document.querySelector('.photo')`, 'its place');
    assert.equal(await lost.js(`!!document.querySelector('.photo img[src]')`), false);      // this window is behind, and nobody is looking: it is not brought until it is asked for
    await lost.js(`document.querySelector('.photo .shot').click()`);
    await lost.until(`document.querySelector('.photo .shot img')?.naturalWidth === 1600`, 'the photo, there');
    const seen = (p) => p.js(`(() => { const f = document.querySelector('.photo .shot'); const { width, height } = f.getBoundingClientRect(); const i = f.querySelector('img'); return [Math.round(width), Math.round(height), i.naturalWidth, i.naturalHeight, f.parentElement.textContent]; })()`);
    assert.deepEqual(await seen(lost), [250, 188, 1600, 1200, 'look at this one']);
    assert.deepEqual(await seen(fulano), [250, 188, 1600, 1200, 'look at this one']);
    // It is inside a bubble, like what is written.
    const boxed = (p) => p.js(`(() => { const b = getComputedStyle(document.querySelector('.bubble.photo')); return [b.borderTopStyle, b.borderTopLeftRadius, b.boxShadow !== 'none', b.backgroundColor !== 'rgba(0, 0, 0, 0)', b.paddingTop]; })()`);
    for (const p of [fulano, lost]) assert.deepEqual(await boxed(p), ['solid', '6px', true, true, '4px'], 'a photo has its bubble');
    // What arrived has nothing but the picture. What was chosen did.
    const inside = (p, which) => p.js(`(async () => { const t = new TextDecoder('latin1').decode(await (${which}).arrayBuffer()); return [/Exif/.test(t), /GPS/.test(t), /MotionPhoto/.test(t), t.slice(0, 3) === '\\u00ff\\u00d8\\u00ff']; })()`);
    assert.deepEqual([await inside(fulano, 'taken'), await inside(lost, 'blobs.at(-1)')], [[true, true, true, true], [false, false, false, true]]);
    assert.ok(await lost.js('blobs.at(-1).size') < await fulano.js('taken.size'));
    await fulano.until(`!document.querySelector('.sending') && document.querySelector('.answering:not([hidden])') === null`, 'sent');
    await fulano.shot('33-photo');
    // By itself, closer, and closed.
    await lost.js(`document.querySelector('.photo .shot').click()`);
    await lost.until(`document.querySelector('.viewer img')?.naturalWidth === 1600`, 'the photo by itself');
    await lost.shot('34-viewer');
    const close = await lost.js(`(() => { const v = document.querySelector('.viewer'); const i = v.querySelector('img'); const before = i.getBoundingClientRect().width; const go = (type, id, x, y) => i.dispatchEvent(new PointerEvent(type, { bubbles: true, pointerId: id, pointerType: 'touch', clientX: x, clientY: y })); go('pointerdown', 1, 150, 390); go('pointerdown', 2, 240, 390); go('pointermove', 1, 105, 390); go('pointermove', 2, 285, 390); const after = i.getBoundingClientRect().width; go('pointerup', 1, 105, 390); go('pointerup', 2, 285, 390); return after / before; })()`);
    assert.ok(Math.abs(close - 2) < .01, `twice as close: ${close}`);
    await lost.tap('Close');
    await lost.until(`!document.querySelector('.viewer')`, 'closed');
    // One that is upright, and the menu of a photo.
    await pick(lost, 900, 1600, '#e8a77f');
    await lost.until(`!document.querySelector('.send').disabled`, 'ready');
    await lost.tap('Send');
    await fulano.js(`document.querySelector('#talk').scrollTop = 1e6`);
    await fulano.until(`document.querySelectorAll('.photo .shot img[src]').length === 2`, 'both');
    await fulano.until(`document.querySelector('.said:not(.mine) .shot img').naturalHeight === 1600`, 'upright');
    assert.deepEqual(await fulano.js(`(() => { const f = document.querySelector('.said:not(.mine) .shot'); const [a, b] = [f, f.closest('.bubble')].map((e) => e.getBoundingClientRect()); return [a.width, a.height, a.left - b.left === b.right - a.right]; })()`), [250, 350, true], 'it is as wide as any other, with nothing left at a side');
    await wait(250);
    const at = await fulano.js(`(() => { const r = document.querySelector('.said:not(.mine) .shot').getBoundingClientRect(); return { x: r.x + 60, y: r.y + 60 }; })()`);
    await fulano.touch('touchStart', at);
    await fulano.until(`!!document.querySelector('.lift')`, 'lifted');
    await fulano.touch('touchEnd');
    await wait(350);
    assert.deepEqual(await fulano.js(`[[...document.querySelectorAll('.lift .menu button')].map((b) => b.textContent), !!document.querySelector('.viewer'), document.querySelector('.lifted img').naturalHeight]`), [['Reply', 'Save'], false, 1600]);
    await fulano.shot('35-photo-menu');
    await fulano.tap('Reply');
    await fulano.sees('Mengana: 📷 Photo');
    await fulano.tap('Cancel reply');
    await lost.tap('Back');
    await lost.sees('You: 📷 Photo');
    await lost.tapRow('Fulano');
    // What is not a photo does not go.
    await fulano.js(`(() => { const d = new DataTransfer(); d.items.add(new File(['<svg onload=alert(1)>'], 'x.jpg', { type: 'image/jpeg' })); const f = document.querySelector('input[type=file]'); f.files = d.files; f.dispatchEvent(new Event('change')); })()`);
    await fulano.sees('This photo can’t be opened.');
    await fulano.tap('OK');
    assert.equal(await fulano.js(`document.querySelector('.send').disabled && !document.querySelector('.answering:not([hidden])')`), true);
    // A file goes as it is, with its name, and is kept by whoever gets it.
    await fulano.js(`(() => { const d = new DataTransfer(); d.items.add(new File([new Uint8Array(150000).fill(9)], 'beetle\\u202emap.pdf', { type: 'application/pdf' })); const f = document.querySelector('input[type=file]'); f.files = d.files; f.dispatchEvent(new Event('change')); })()`);
    await fulano.until(`!document.querySelector('.send').disabled && document.querySelector('.answering .doc')?.textContent === 'pdfbeetlemap.pdf150 KB'`, 'the file, ready');
    await fulano.shot('36-file-attached');
    await fulano.tap('Send');
    await lost.until(`document.querySelector('.bubble.file .doc')?.textContent === 'pdfbeetlemap.pdf150 KB'`, 'the file, there');
    await lost.js(`(() => { window.kept = []; HTMLAnchorElement.prototype.click = function () { kept.push(this.download); }; document.querySelector('.bubble.file .doc').click(); })()`);
    await lost.until(`kept.join() === 'beetlemap.pdf' && blobs.at(-1).size === 150000`, 'kept');
    await fulano.js(`(() => { const d = new DataTransfer(); d.items.add(new File([new Uint8Array(10 * 2 ** 20 + 1)], 'a.zip')); const f = document.querySelector('input[type=file]'); f.files = d.files; f.dispatchEvent(new Event('change')); })()`);
    await fulano.sees('Files can be up to 10 MB.');
    await fulano.tap('OK');
    await fulano.until(`!document.querySelector('.sending')`, 'sent');
    // A photo that did not go says so on top of itself, and one touch sends it.
    await fulano.js(`(() => { window.wire = WebSocket; window.WebSocket = function () { const s = { readyState: 3, send() {}, close() {} }; setTimeout(() => s.onclose?.(), 10); return s; }; lines.forEach((l) => { l.onclose(); l.close(); }); })()`);
    await pick(fulano, 1200, 1600, '#b9a2e0');
    await fulano.until(`!document.querySelector('.send').disabled`, 'ready');
    await fulano.tap('Send');
    await fulano.until(`!!document.querySelector('.bubble.photo .again')`, 'said on the photo');
    assert.equal(await fulano.js(`document.body.innerText.includes('Not sent')`), false);
    await wait(300);
    await fulano.shot('36b-photo-not-sent');
    await fulano.js(`window.WebSocket = wire`);
    await fulano.js(`document.querySelector('.again').click()`);
    await fulano.until(`!document.querySelector('.again') && !document.querySelector('.sending')`, 'gone out');
    // One that weighs takes a small one with it, which fits in one part and has nothing but the picture either. What fits in one part goes alone.
    const packs = (w, h, busy) => fulano.js(`(async () => {
      const c = Object.assign(document.createElement('canvas'), { width: ${w}, height: ${h} }), p = c.getContext('2d'), all = p.createImageData(${w}, ${h});
      for (let i = 0, n = 7; i < all.data.length; i++) { n = n * 16807 % 2147483647; all.data[i] = i % 4 === 3 ? 255 : 90 + (${busy} ? n % 80 : 0); }
      p.putImageData(all, 0, 0);
      const { encrypt } = crypto.subtle, clear = [];
      crypto.subtle.encrypt = function (how, key, data) { if (data.byteLength === 98304) clear.push(new Uint8Array(data)); return encrypt.call(this, how, key, data); };
      const d = new DataTransfer();
      d.items.add(new File([await new Promise((ok) => c.toBlob(ok, 'image/jpeg', .9)), 'MotionPhoto_Data'], 'IMG.jpg', { type: 'image/jpeg' }));
      const f = document.querySelector('input[type=file]');
      f.files = d.files;
      f.dispatchEvent(new Event('change'));
      for (let i = 0; i < 200 && document.querySelector('.send').disabled; i++) await new Promise((ok) => setTimeout(ok, 25));
      crypto.subtle.encrypt = encrypt;
      const sizes = [];
      for (const part of clear) if (part[4] === 0xff && part[5] === 0xd8 && new DataView(part.buffer).getUint32(0) <= 98300) {
        const jpeg = part.slice(4, 4 + new DataView(part.buffer).getUint32(0)), image = await createImageBitmap(new Blob([jpeg], { type: 'image/jpeg' }));
        sizes.push([image.width, image.height, /Exif|Motion/.test(new TextDecoder('latin1').decode(jpeg))]);
      }
      return { parts: clear.length, alone: sizes };
    })()`);
    const heavy = await packs(1600, 1200, true);
    assert.deepEqual(heavy.alone, [[640, 480, false]]);
    assert.ok(heavy.parts > 2, `the photo is in ${heavy.parts - 1} parts`);
    await fulano.tap('Send');
    await fulano.until(`!document.querySelector('.sending') && !document.querySelector('.answering:not([hidden])')`, 'the one that weighs, gone out');
    assert.deepEqual(await packs(1600, 1200, false), { parts: 1, alone: [[1600, 1200, false]] });
    await fulano.tap('Remove');
    await fulano.tap('Back');
    step('a photo goes with nothing on it but the picture, opens by itself, and has its menu; a file goes as it is');

    // A video is made smaller before it goes, waits with a still photo, and plays on top of everything.
    const clip = (await readFile(new URL('clip.mp4', import.meta.url))).toString('base64');
    const film = (p, name, type) => p.js(`(async () => { const d = new DataTransfer(); d.items.add(new File([Uint8Array.from(atob('${clip}'), (c) => c.charCodeAt(0))], '${name}', { type: '${type}' })); const f = document.querySelector('input[type=file]'); f.files = d.files; f.dispatchEvent(new Event('change')); })()`);
    await fulano.tapRow('Mengana');
    await film(fulano, 'beetle.mp4', 'video/mp4');
    await fulano.until(`!document.querySelector('.send').disabled && document.querySelector('.clip-ready img')?.naturalWidth > 0`, 'the video, made smaller');
    assert.equal(await fulano.js(`document.querySelector('.clip-ready small').textContent`), '0:02');
    await fulano.shot('36c-video-attached');
    await fulano.tap('Send');
    await lost.until(`!!document.querySelector('.bubble.video')`, 'its place');
    assert.equal(await lost.js(`!!document.querySelector('.clip img[src]')`), false);      // nobody is looking: nothing is brought
    await lost.js(`document.querySelector('.clip').click()`);
    await lost.until(`document.querySelector('.clip img')?.naturalWidth === 640`, 'the still photo');
    assert.equal(await lost.js(`!!document.querySelector('.viewer')`), false);      // the video comes when it is tapped again
    await lost.shot('36d-video');
    await lost.call('Page.bringToFront');      // a window behind does not load videos
    await lost.call('Emulation.setFocusEmulationEnabled', { enabled: true });
    await lost.js(`document.querySelector('.clip').click()`);
    await lost.until(`document.querySelector('.viewer video')?.videoWidth === 640`, 'the video, playing');
    await lost.js(`document.querySelector('.viewer video').pause()`);
    await lost.shot('36e-video-viewer');
    assert.deepEqual(await lost.js(`(async () => { const t = new TextDecoder('latin1').decode(await blobs.filter((b) => b.type === 'video/mp4').at(-1).arrayBuffer()); return [/34\.6037/.test(t), t.slice(4, 8)]; })()`), [false, 'ftyp']);
    await lost.tap('Close');
    await lost.until(`!document.querySelector('.viewer')`, 'closed');
    await lost.call('Emulation.setFocusEmulationEnabled', { enabled: false });
    await fulano.call('Page.bringToFront');
    await fulano.until(`!document.querySelector('.sending')`, 'sent');
    await fulano.tap('Back');
    await fulano.sees('You: 🎥 Video');
    await fulano.tapRow('Mengana');
    // What cannot be read as a video goes as a file.
    await fulano.js(`(() => { const d = new DataTransfer(); d.items.add(new File(['not a video'], 'x.mp4', { type: 'video/mp4' })); const f = document.querySelector('input[type=file]'); f.files = d.files; f.dispatchEvent(new Event('change')); })()`);
    await fulano.until(`!document.querySelector('.send').disabled && document.querySelector('.answering .doc')?.textContent.includes('x.mp4')`, 'as a file');
    await fulano.tap('Remove');
    step('a video is made smaller before it goes, shows a still photo, and plays when tapped; what cannot be read goes as a file');
  }

  // The bar, and voices. This Chrome has a microphone that beeps.
  {
    await fulano.tapRow('Mengana');
    await fulano.call('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 });
    await fulano.until(`!!document.querySelector('.bubble')`, 'the conversation');
    const shown = () => fulano.js(`[...document.querySelectorAll('.write button')].filter((b) => b.offsetParent && !b.inert).map((b) => b.ariaLabel).join()`);
    const field = () => fulano.js(`document.querySelector('.write textarea').getBoundingClientRect().width`);
    assert.equal(await shown(), 'Add a photo or a file,Take a photo,Record a voice message');
    const narrow = await field();
    await fulano.shot('37-bar');
    // It widens little by little, and to the end: the place of one button less.
    const pace = await fulano.js(`(async () => { const f = document.querySelector('.write textarea'); f.value = 'one'; f.dispatchEvent(new Event('input')); const all = []; const from = performance.now(); while (performance.now() - from < 420) { all.push(Math.round(f.getBoundingClientRect().width)); await new Promise((ok) => setTimeout(ok, 16)); } return all; })()`);
    assert.equal(await shown(), 'Add a photo or a file,Send');
    assert.equal(Math.round(await field() - narrow), 48);
    assert.ok(new Set(pace).size > 6 && pace.every((w, i) => !i || w >= pace[i - 1]), `gently: ${pace}`);
    await fulano.shot('38-bar-writing');
    await fulano.type('');
    assert.equal(await shown(), 'Add a photo or a file,Take a photo,Record a voice message');
    await wait(450);
    assert.equal(Math.round(await field()), Math.round(narrow));
    const spot = () => fulano.js(`(() => { const r = document.querySelector('.mic').getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`);
    const seen = (p) => p.js(`document.querySelectorAll('.bubble.voice').length`);
    // A tap: it goes on by itself.
    const at = await spot();
    await fulano.touch('touchStart', at);
    await fulano.touch('touchEnd');
    await fulano.until(`!document.querySelector('.recording').inert && !document.querySelector('.send').disabled`, 'listening');
    assert.equal(await shown(), 'Discard,Send');
    await fulano.until(`document.querySelector('.recording b').textContent === '0:02'`, 'two seconds');
    assert.ok(await fulano.js(`(() => { const c = document.querySelector('.recording canvas'); return c.getContext('2d').getImageData(0, 0, c.width, c.height).data.some((x) => x); })()`), 'what is heard is drawn');
    await fulano.shot('39-recording');
    await fulano.tap('Send');
    await lost.until(`document.querySelectorAll('.bubble.voice').length === 1`, 'the voice, there');
    await fulano.until(`!document.querySelector('.sending') && document.querySelector('.recording').inert`, 'sent');
    assert.equal(await shown(), 'Add a photo or a file,Take a photo,Record a voice message');
    // It is heard, and says so.
    await fulano.js(`document.querySelector('.play').click()`);
    await fulano.until(`document.querySelector('.play').ariaLabel === 'Pause' && document.querySelectorAll('.wave .heard').length > 5`, 'it plays, and shows how far');
    await fulano.shot('39b-playing');
    await fulano.until(`document.querySelector('.play').ariaLabel === 'Play' && !document.querySelector('.wave .heard')`, 'to the end');
    // Thrown away, held and sent, and held and slid away.
    await wait(400);
    await fulano.touch('touchStart', at);
    await fulano.touch('touchEnd');
    await fulano.until(`!document.querySelector('.send').disabled`, 'listening');
    await fulano.tap('Discard');
    assert.equal(await shown(), 'Add a photo or a file,Take a photo,Record a voice message');
    await wait(400);
    await fulano.touch('touchStart', at);
    await wait(1300);
    assert.equal(await shown(), 'Record a voice message');
    await fulano.shot('40-holding');
    await fulano.touch('touchEnd');
    await lost.until(`document.querySelectorAll('.bubble.voice').length === 2`, 'the one that was held');
    await wait(400);
    await fulano.touch('touchStart', at);
    await wait(700);
    for (const x of [30, 70, 125]) await fulano.touch('touchMove', { x: at.x - x, y: at.y });
    await fulano.touch('touchEnd');
    await wait(400);
    assert.deepEqual([await shown(), await seen(fulano), await seen(lost)], ['Add a photo or a file,Take a photo,Record a voice message', 2, 2]);
    await fulano.shot('41-voices');
    // With the keyboard: Enter starts it, and leaving stops it.
    await fulano.js(`document.querySelector('.mic').click()`);
    await fulano.until(`!document.querySelector('.send').disabled`, 'listening');
    await fulano.call('Emulation.setTouchEmulationEnabled', { enabled: false });
    await fulano.tap('Back');
    await fulano.sees('You: 🎤 0:0');
    step('the bar gives way to the arrow, and a voice is recorded with a tap or held, seen as it goes, sent, thrown away and heard');
  }

  // Friends and pokes: the login is enough. If that session is over, through RemiliaNET and back.
  await fulano.js(`(async () => { const { store } = await import('/store.js'); await store.delete('remilia'); })()`);
  await fulano.visit();
  await fulano.tapRow('Zutano');
  await fulano.js(`document.querySelector('.bar .who').click()`);
  await fulano.tap('Add friend');
  await fulano.answer('Connect to RemiliaNET?', 'Cancel', '40-connect');
  await fulano.shot('41-profile');
  // Saying no there: back on the same profile, and nothing else.
  await fulano.js(`(async () => { const { store } = await import('/store.js'); await store.set('friends trip', { state: 'no', verifier: 'x', then: { what: 'add', sub: history.state.with } }); })()`);
  await fulano.call('Page.navigate', { url: `http://fulano.localhost:${PORT}/callback?error=access_denied&state=no` });
  await fulano.until(`location.pathname === '/' && history.state?.name === 'profile'`, 'the profile again');
  await fulano.sees('Add friend');
  await wait(200);
  assert.equal(await fulano.js(`!!document.querySelector('dialog')`), false);
  await fulano.tap('Add friend');
  await fulano.until(`!!document.querySelector('dialog')`, 'a question');
  await fulano.tap('Continue');
  await fulano.sees('Requested');      // back on the same profile, and done
  await fulano.shot('42-requested');
  await zutano.js(`(() => { const now = Date.now; Date.now = () => now() + 11_000; document.querySelector('.bar .who').click(); })()`);
  // Two places that stay where they are and as they are, whatever they say.
  const places = (p) => p.js(`JSON.stringify([...document.querySelectorAll('.friendship > *')].map((e) => { const { x, y, width, height } = e.getBoundingClientRect(); return [x, y, width, height]; }))`);
  const still = await places(zutano);
  await zutano.sees('Accept request');      // asked a moment ago
  assert.equal(await places(zutano), still);
  assert.deepEqual(await zutano.js(`[...document.querySelectorAll('.friendship .btn')].filter((b) => b.scrollWidth > b.clientWidth).length`), 0);
  await zutano.shot('43-asked');
  // An Android that writes down when it is asked to vibrate.
  const android = `(() => { window.felt = []; Object.defineProperty(navigator, 'vibrate', { configurable: true, value: (ms) => felt.push(ms) }); })()`;
  await zutano.js(android);
  await zutano.tap('Accept request');
  await zutano.sees('Friends');
  assert.equal(await places(zutano), still);
  // The one who is going to be poked has the chat open.
  await fulano.visit();
  await fulano.tapRow('Zutano');
  await fulano.sees('hello?');
  await zutano.tap('Poke');
  await zutano.sees('Poked');
  assert.deepEqual(await zutano.js('felt'), [12, 12]);
  assert.equal(await places(zutano), still);
  await zutano.shot('44-friends');
  // Half a minute later, it is there without doing anything.
  await fulano.js(`(() => { window.clockNow = Date.now; Date.now = () => clockNow() + 31_000; })()`);
  await fulano.sees('Zutano has poked you');
  await fulano.js(`(() => { Date.now = clockNow; })()`);
  await fulano.shot('44b-poked');
  await fulano.tap('Back');
  step('friends and pokes need nothing but the login, and if that is over one connects and comes back to where one was');

  // Messages only from friends.
  await zutano.tap('Back');
  await zutano.tap('Back');
  await zutano.tap('Settings');
  await zutano.line('Messages from', 'Everyone');
  await zutano.until(`document.querySelector('dialog h2')?.textContent === 'Messages from'`, 'the choice');
  await zutano.shot('45-choice');
  await zutano.tap('Friends');
  await zutano.until(`[...document.querySelectorAll('.now')].some((n) => n.textContent === 'Friends')`, 'chosen');
  await zutano.shot('46-settings');
  await zutano.tap('Back');
  await lost.visit();
  await lost.type('zutano');
  await lost.tapRow('Zutano');
  await lost.say('hi, you do not know me');
  await zutano.sees('Message requests');
  assert.doesNotMatch(await zutano.text(), /you do not know me/);
  await zutano.shot('47-list');
  await zutano.line('Message requests', '1');
  await zutano.sees('you do not know me');
  await zutano.tapRow('Mengana');
  await zutano.sees('Let Mengana message you?');
  assert.equal(await zutano.js(`document.querySelector('textarea').offsetParent`), null);
  await zutano.shot('48-request');
  await zutano.tap('Back');
  await zutano.sees('Message requests');
  await zutano.tapRow('Mengana');
  await zutano.tap('Accept');
  await zutano.until(`!!document.querySelector('textarea').offsetParent`, 'a way to answer');
  await zutano.say('now i do');
  await lost.sees('now i do');
  await zutano.tap('Back');
  await zutano.sees('No message requests');
  await zutano.tap('Back');
  await zutano.sees('You: now i do');
  assert.doesNotMatch(await zutano.text(), /Message requests/);
  step('messages from people who are not friends wait apart, and can be let in');

  {
    const at = (sel) => fulano.js(`(() => { const r = document.querySelector(${JSON.stringify(sel)}).getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`);
    const felt = () => fulano.js('felt.splice(0)');
    const hold = async () => { await fulano.until(`!document.querySelector('.over-all')`, 'the one before to go'); await fulano.touch('touchStart', await at('.row')); await fulano.until(`!!document.querySelector('.menu')`, 'the menu'); await fulano.touch('touchEnd'); };
    await fulano.js(android);
    await hold();
    assert.deepEqual(await felt(), [18]);
    await fulano.tap('Mark as unread');
    await fulano.until(`!!document.querySelector('.row .num')`, 'the mark');
    assert.deepEqual(await felt(), [12]);
    await fulano.tapRow('Mengana');
    await fulano.say('nothing to feel here');
    await fulano.js(`document.querySelector('.bar .who').click()`);
    await fulano.sees('Safety code');
    assert.deepEqual(await felt(), []);
    await fulano.line('Mute');
    await fulano.until(`!!document.querySelector('.row.muted') && !document.querySelector('[role=switch]').disabled`, 'muted');
    assert.deepEqual(await felt(), [12]);

    // iPhone: one of its own switches is on top, and the finger lands on it. Chrome has none, and only sees that all goes through once.
    const agent = await fulano.js('navigator.userAgent');
    const { identifier } = await fulano.call('Page.addScriptToEvaluateOnNewDocument', { source: `HTMLInputElement.prototype.switch = false` });
    await fulano.call('Emulation.setUserAgentOverride', { userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.5 Mobile/15E148 Safari/604.1' });
    await fulano.visit();
    const top = (sel) => fulano.js(`(() => { const r = document.querySelector(${JSON.stringify(sel)}).getBoundingClientRect(); const e = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2); return [e.className, e.switch, e.closest('button')?.textContent]; })()`);
    const tap = async (sel) => { const spot = await at(sel); await fulano.mouse('mousePressed', spot, 'left'); await fulano.mouse('mouseReleased', spot, 'left'); };
    await hold();
    assert.deepEqual(await fulano.js(`[...document.querySelectorAll('.menu button')].map((b) => [b.textContent, !!b.querySelector('.over')])`), [['Mark as unread', true], ['Unmute', true], ['Delete', true]]);
    assert.deepEqual(await top('.menu button:nth-child(2)'), ['over', true, 'Unmute']);
    await tap('.menu button:nth-child(2)');
    await fulano.until(`!document.querySelector('.row.muted') && !document.querySelector('.menu')`, 'not muted');
    await fulano.tapRow('Mengana');
    await fulano.js(`document.querySelector('.bar .who').click()`);
    await fulano.sees('Poke');
    await wait(300);
    assert.deepEqual(await fulano.js(`[...document.querySelectorAll('.friendship .btn')].map((b) => [b.textContent, !!b.querySelector('.over')])`), [['Add friend', false], ['Poke', true]]);
    assert.deepEqual(await top('.switch'), ['over', true, 'Mute']);
    await tap('.switch');
    await fulano.until(`document.querySelector('[role=switch]').ariaChecked === 'true' && !!document.querySelector('.row.muted')`, 'muted, once');
    // iPhone takes a finger that slid away for a tap.
    await fulano.js(`(() => { const over = document.querySelector('.friendship .over'); const touch = (type, x) => { const e = new Event(type, { bubbles: true }); e.touches = [{ clientX: x, clientY: 300 }]; over.dispatchEvent(e); }; touch('touchstart', 200); touch('touchmove', 240); over.click(); })()`);
    await wait(200);
    assert.deepEqual(await fulano.js(`document.querySelector('.friendship').textContent`), 'Add friendPoke');
    await tap('.friendship .felt');
    await fulano.sees('Poked');
    assert.equal(await fulano.js(`!!document.querySelector('.friendship .over')`), false);      // it was done: nothing to feel
    await fulano.shot('49-felt');
    await fulano.call('Page.removeScriptToEvaluateOnNewDocument', { identifier });
    await fulano.call('Emulation.setUserAgentOverride', { userAgent: agent });
    await fulano.visit();
    step('a choice in a menu, a switch, a poke and a new friend are felt, and a finger that slid away does nothing');
  }

  // One box finds one's chats and everyone else here, and keeps what is being typed while the list changes.
  await zutano.js(`document.querySelector('.finder input').focus()`);
  await zutano.type('an');
  await zutano.until(`[...document.querySelectorAll('#chats .heading')].map((h) => h.textContent).join() === 'Chats'`, 'chats');
  assert.deepEqual(await zutano.js(`[...document.querySelectorAll('#chats .row .chip')].map((c) => c.textContent).sort()`), ['Fulano', 'Mengana']);
  await zutano.shot('50-chats');
  await lost.say('are you looking for me?');
  await wait(300);
  assert.deepEqual(await zutano.js(`[document.querySelector('.finder input').value, document.activeElement === document.querySelector('.finder input'), document.querySelectorAll('#chats .row').length]`), ['an', true, 2]);
  await zutano.type('nobody at all');
  await zutano.sees('No results for “nobody at all”');
  // It says it was copied without changing size.
  const invite = () => zutano.js(`document.querySelector('.empty .btn').getBoundingClientRect().width`);
  const wide = await invite();
  await zutano.js(`navigator.clipboard.writeText = async () => {}`);
  await zutano.tap('Copy RemiTalk link');
  await zutano.sees('Copied');
  assert.equal(await invite(), wide);
  await zutano.tap('Clear');
  await zutano.until(`document.querySelector('.finder input').value === '' && !document.querySelector('.searching')`, 'the list again');
  await zutano.sees('are you looking for me?');
  await zutano.type('fula');
  await zutano.js(`document.querySelector('.finder input').dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }))`);
  await zutano.until(`!!document.querySelector('.bar .who .chip')`, 'the conversation');
  await zutano.tap('Back');
  assert.equal(await zutano.js(`document.querySelector('.finder input').value`), '');
  // Touching what was found takes the focus from the field, and still opens it at the first try.
  await fulano.js(`(() => { const f = document.querySelector('.finder input'); f.focus(); f.value = 'meng'; f.dispatchEvent(new Event('input')); })()`);
  await fulano.sees('Chats');
  await wait(300);
  const found = await fulano.js(`(() => { const r = document.querySelector('#chats .row').getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
  for (const type of ['mousePressed', 'mouseReleased']) { await fulano.call('Input.dispatchMouseEvent', { type, ...found, button: 'left', clickCount: 1 }); await wait(60); }
  await fulano.until(`!!document.querySelector('#talk')`, 'the chat, at the first touch');
  step('one box finds chats and people, and is left alone while the list changes');

  {
    // Tapping a notice leads to that chat. No real one is shown: `there` is what the phone still has, and what sw.js would write is written here.
    const agentBefore = await zutano.js('navigator.userAgent');
    await zutano.call('Page.addScriptToEvaluateOnNewDocument', { source: `Object.defineProperty(document, 'hidden', { get: () => window.behind ?? false }); Object.defineProperty(Notification, 'permission', { get: () => 'granted' }); PushManager.prototype.getSubscription = async () => null; window.there = [];
      ServiceWorkerRegistration.prototype.getNotifications = async () => window.there; window.notice = (sub) => ({ data: { sub }, close() { there = there.filter((n) => n !== this); } });
      window.kept = async (what, key, value) => (await import('/store.js')).store[what](key, value); window.subOf = async (handle) => [...(await kept('get', 'members')).all.values()].find((one) => one.person.handle === handle).person.sub;` });
    const back = () => zutano.js(`document.dispatchEvent(new Event('visibilitychange', { bubbles: true }))`);
    const at = (name) => zutano.until(`(document.querySelector('.bar .who .chip')?.textContent ?? 'list') === '${name}' && !!document.querySelector('.win')`, `to be in ${name}`);
    const stays = async (name, why) => { await wait(350); assert.equal(await zutano.js(`document.querySelector('.bar .who .chip')?.textContent ?? 'list'`), name, why); };
    await zutano.visit();
    await zutano.sees('are you looking for me?');
    const tapped = (handle, ago = 0) => zutano.js(`(async () => { await kept('set', 'tapped', { sub: await subOf('${handle}'), at: Date.now() - ${ago} }); })()`);
    await tapped('fulano');
    await back();
    await at('Fulano');
    assert.equal(await zutano.js(`kept('get', 'tapped')`), undefined);
    await tapped('mengana');      // from another chat, with the app in sight
    await zutano.js(`navigator.serviceWorker.dispatchEvent(new MessageEvent('message', { data: 'tapped' }))`);
    await at('Mengana');
    await tapped('fulano');       // with the app closed
    await zutano.visit();
    await at('Fulano');
    await zutano.tap('Back');
    await tapped('fulano', 60_000);
    await back();
    await stays('list', 'that was long ago');
    await zutano.tap('Settings');
    await zutano.line('Log out');
    await zutano.until(`!!document.querySelector('dialog[open]')`, 'the question');
    await tapped('fulano');
    await back();
    await stays('list', 'something was being asked');
    await zutano.answer('Log out?', 'Cancel');
    await zutano.tap('Back');
    // What was read has no notice, and the next one counts from there.
    await zutano.js(`(async () => { there = [notice(await subOf('fulano')), notice(await subOf('mengana'))]; await kept('set', 'rang', new Map([[await subOf('fulano'), 7]])); })()`);
    await zutano.tapRow('Fulano');
    await zutano.tap('Back');
    await zutano.tapRow('Mengana');
    await zutano.until(`there.length === 0`, 'no notices of what was read');
    await zutano.until(`kept('get', 'rang').then((all) => all.size === 0)`, 'nothing unread');
    await zutano.tap('Back');
    // An iPhone does not say which one was tapped if the app was only behind.
    const shown = (handles, left) => zutano.js(`(async () => { there = []; for (const h of ${JSON.stringify(left)}) there.push(notice(await subOf(h))); const all = new Map(); for (const h of ${JSON.stringify(handles)}) all.set(await subOf(h), true); await kept('set', 'shown', all); })()`);
    await shown(['fulano'], []);
    await back();
    await stays('list', 'only on an iPhone');
    await zutano.call('Emulation.setUserAgentOverride', { userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/27.0 Mobile/15E148 Safari/604.1' });
    await zutano.visit();
    await zutano.sees('are you looking for me?');
    await shown(['fulano', 'mengana'], ['fulano', 'mengana']);
    await back();
    await stays('list', 'opened from its icon');
    await shown(['fulano', 'mengana'], []);
    await back();
    await stays('list', 'it could be either');
    await shown(['fulano', 'mengana'], ['mengana']);
    await back();
    await at('Fulano');
    await zutano.tap('Back');
    await back();
    await stays('list', 'only once');
    await zutano.call('Emulation.setUserAgentOverride', { userAgent: agentBefore });
    step('tapping a notice leads to its chat, unless something is half done or it is not clear which one it was');
  }

  // iPhone's keyboard: the page stays as tall, and only this says how much of it can be seen.
  await fulano.call('Page.addScriptToEvaluateOnNewDocument', { source: `Object.defineProperty(window, 'visualViewport', { value: Object.assign(new EventTarget(), { height: 780, width: 390, offsetTop: 0, offsetLeft: 0, scale: 1 }) })` });
  await fulano.call('Emulation.setUserAgentOverride', { userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Mobile/15E148 Safari/604.1' });
  await fulano.visit();
  await fulano.tapRow('Mengana');
  await fulano.until(`document.querySelectorAll('#talk .bubble').length > 3`, 'the conversation');
  const layout = () => fulano.js(`(() => { const y = (q) => { const r = [...document.querySelectorAll(q)].at(-1).getBoundingClientRect(); return [Math.round(r.top), Math.round(r.bottom)]; }; return { bar: y('.bar.chat'), talk: y('#talk'), last: y('#talk .bubble'), write: y('.write') }; })()`);
  const before = await layout();
  // If iPhone pushed the page up all the same, for something else that is being written, the app goes where it can be seen.
  await fulano.js(`document.activeElement.blur(); Object.assign(visualViewport, { height: 420, offsetTop: 300 }); visualViewport.dispatchEvent(new Event('resize'))`);
  await wait(400);
  const typing = await layout();
  assert.ok(typing.bar[0] >= 300 && typing.write[1] <= 720, `inside what can be seen: ${JSON.stringify(typing)}`);
  assert.equal(typing.bar[1] - typing.bar[0], before.bar[1] - before.bar[0]);
  assert.ok(typing.last[1] <= typing.talk[1] && typing.last[0] >= typing.talk[0], 'the last message can be seen');
  await fulano.js(`Object.assign(visualViewport, { height: 780, offsetTop: 24 }); visualViewport.dispatchEvent(new Event('resize'))`);
  await wait(500);
  assert.deepEqual(await layout(), before);
  // Also in a long conversation, and if the keyboard comes up while it is still settling.
  const height = (h, first = '') => fulano.js(`(() => { const talk = document.querySelector('#talk'); ${first} Object.assign(visualViewport, { height: ${h}, offsetTop: 0 }); visualViewport.dispatchEvent(new Event('resize')); })()`);
  const below = `(() => { const t = document.querySelector('#talk'); return t.scrollHeight - t.scrollTop - t.clientHeight; })()`;
  for (let i = 0; i < 10; i++) await fulano.say(`line ${i}`);
  await fulano.until(`document.querySelector('#talk').scrollTop > 100 && ${below} < 2`, 'a long conversation, at its end');
  await wait(300);
  await height(420, 'talk.scrollTop -= 1;');
  await wait(300);
  assert.ok(await fulano.js(below) < 2, 'the last message is still in sight');
  // The keyboard comes and goes, at the end of the conversation and further up. The page is not pushed: the field asks for that when it gets the
  // focus. Who one talks to does not move at all; the field goes with the keyboard, and there is no gap anywhere on the way.
  const range = (all) => [Math.min(...all), Math.max(...all)];
  await height(780);
  await wait(500);
  assert.deepEqual(await fulano.js(`(() => { const f = document.querySelector('.write textarea'), focus = f.focus; f.blur(); let how; f.focus = function (o) { how = o; focus.call(this, o); }; const goes = f.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true })); delete f.focus; return [how?.preventScroll, goes, document.activeElement === f]; })()`), [true, false, true]);      // by itself it would be pushed all the same
  const film = (to) => fulano.js(`(async () => {
    const at = (q) => document.querySelector(q).getBoundingClientRect();
    const read = [...document.querySelectorAll('#talk .bubble')].find((b) => b.getBoundingClientRect().top > at('.bar.chat').bottom + 40);
    const frame = () => new Promise((ok) => requestAnimationFrame(ok));
    const from = await frame(), all = [];
    Object.assign(visualViewport, { height: ${to}, offsetTop: 0 }); visualViewport.dispatchEvent(new Event('resize'));
    for (let now = from; now - from < 520; now = await frame()) all.push([at('.bar.chat').top, at('#talk').top - at('.bar.chat').bottom, at('#talk').bottom - at('.foot').top, at('.foot').bottom, read.getBoundingClientRect().top].map(Math.round));
    return all;
  })()`);
  for (const further of [0, 250]) for (const to of [420, 780]) {
    if (to === 420) { await fulano.js(`document.querySelector('#talk').scrollTop = 1e6`); await wait(100); await fulano.js(`document.querySelector('#talk').scrollTop -= ${further}`); await wait(150); }
    const all = await film(to);
    const say = (k) => `${further} ${to}: ${all.map((one) => one[k])}`;
    assert.deepEqual(range(all.map(([bar]) => bar)), [0, 0], `who it is does not move, ${say(0)}`);
    assert.ok(all.every(([, over]) => over === 0), `no gap under the bar, ${say(1)}`);
    assert.ok(all.every(([,, under]) => Math.abs(under) <= 1), `no gap over the field, ${say(2)}`);
    const foot = all.map((one) => one[3]);
    assert.ok(new Set(foot).size > 8 && foot.at(-1) === to && foot.every((y, i) => !i || (to === 420 ? y <= foot[i - 1] : y >= foot[i - 1])), `the field goes little by little, ${say(3)}`);
    if (further) { const [a, z] = range(all.map((one) => one[4])); assert.ok(z - a < 2, `what is being read stays, ${say(4)}`); } else assert.ok(await fulano.js(below) < 2, 'the last message is still in sight');
  }
  await fulano.js(`document.querySelector('#talk').scrollTop = 1e6`);
  // It comes back before it is gone.
  await height(420); await wait(80); await height(780); await wait(80); await height(420);
  await wait(500);
  assert.deepEqual([(await layout()).write[1], await fulano.js(below) < 2], [420, true]);
  // iPhone takes the keyboard away when it opens its menu for choosing files. So the keyboard goes first, and the menu opens once the bar is
  // down. iPhone puts it next to the field for files, or where the finger was: a point of the page, that has to be where the clip ends up.
  await fulano.call('Page.setInterceptFileChooserDialog', { enabled: true });
  const menus = () => events.filter((e) => e.method === 'Page.fileChooserOpened').length;
  // Once the keyboard is quiet the page is moved by as much as it takes, and the app with it, so that the finger is where the clip ends up.
  const pressClip = () => fulano.js(`(async () => {
    const [clip, pick, field, app] = ['[aria-label="Add a photo or a file"]', '.unseen', '.write textarea', '#app'].map((q) => document.querySelector(q));
    const at = () => { const r = clip.getBoundingClientRect(); return r.top + r.height / 2; };
    const wait = (ms) => new Promise((ok) => setTimeout(ok, ms));
    const page = () => [scrollY, app.classList.contains('sunk'), app.style.getPropertyValue('--down'), Math.round(app.getBoundingClientRect().top)].join();
    const before = page(), finger = at() + scrollY;
    const open = pick.showPicker; let there;
    pick.showPicker = function () { there = { page: page(), took: performance.now() - from }; open.call(this); };
    field.addEventListener('blur', () => setTimeout(() => { Object.assign(visualViewport, { height: 780, offsetTop: 0 }); visualViewport.dispatchEvent(new Event('resize')); }, 40), { once: true });
    const from = performance.now();
    clip.click();
    while (!there && performance.now() - from < 600) await wait(10);
    await wait(500);
    pick.showPicker = open;
    return { ...there, before, finger, end: at(), after: page() };
  })()`);
  await fulano.js(`document.querySelector('.write textarea').focus({ preventScroll: true })`);
  await wait(250);
  const opened = await pressClip();
  assert.equal(menus(), 1);
  assert.deepEqual([opened.before, opened.page, opened.after], ['360,true,360px,0', '0,false,0px,0', '0,false,0px,0'], 'the page moves and comes back, and what is seen does not');
  assert.ok(Math.abs(opened.finger - opened.end) < 30, `the menu comes out at the clip: ${JSON.stringify(opened)}`);
  assert.ok(opened.took > 50 && opened.took < 220, `on the way, for the menu to be there when the bar gets down: ${opened.took}`);
  await height(780); await wait(500);
  // If the page had not moved yet, the menu would be left floating: then the bar stays under it until something is chosen, or not.
  await height(420);
  await wait(500);
  const up = await layout();
  const unseen = await fulano.js(`(() => { const [a, b] = ['.unseen', '.slot button'].map((q) => document.querySelector(q).getBoundingClientRect()); return [a.x - b.x, a.y - b.y, a.width - b.width].map(Math.round); })()`);
  assert.deepEqual(unseen, [0, 0, 0]);      // iPhone puts its menu where this is
  await fulano.js(`document.activeElement.blur()`);
  await height(780); await wait(500); await height(420); await wait(500);      // nobody is writing, and the page stays
  await fulano.tap('Add a photo or a file');
  assert.equal(menus(), 2);
  await height(780);
  await wait(150);
  assert.deepEqual((await layout()).write, up.write);
  const goes = await fulano.js(`(async () => { const w = document.querySelector('.write'); document.querySelector('.unseen').dispatchEvent(new Event('cancel')); const all = []; const from = performance.now(); while (performance.now() - from < 420) { all.push(Math.round(w.getBoundingClientRect().bottom)); await new Promise((ok) => setTimeout(ok, 16)); } return all; })()`);
  assert.ok(new Set(goes).size > 6 && goes.every((y, i) => !i || y >= goes[i - 1]) && goes.at(-1) === 780, `it goes down gently: ${goes}`);
  assert.equal(await fulano.js(`document.querySelector('#app').className`), 'two');
  assert.ok(await fulano.js(below) < 2, 'and the last message with it');
  step('with the keyboard up, who you talk to and the last message stay in sight, and the bar under the menu of the phone');

  // An app that was left open gets the new one when one comes back to it, in the same place. This page is told that the server has another.
  const away = (minutes) => fulano.js(`(() => { const now = Date.now; Date.now = () => now() + ${minutes} * 60_000; document.dispatchEvent(new Event('visibilitychange', { bubbles: true })); })()`);
  const publish = `window.old = true; window.real ??= window.fetch; window.fetch = async (path, how) => { const a = await window.real(path, how); return path !== '/line.js' || how?.cache !== 'no-cache' ? a : new Response(await a.text() + '// new'); };`;
  await fulano.visit();
  await fulano.tapRow('Mengana');
  await away(20);
  await wait(400);
  await fulano.js(`window.old = true`);
  await away(20);
  await wait(400);
  assert.equal(await fulano.js('window.old'), true);      // nothing new, nothing happens
  await fulano.js(publish);
  const half = {
    'a window': [`document.body.append(Object.assign(document.createElement('dialog'), { id: 'half' }))`, `document.querySelector('#half').remove()`],
    'the camera': [`document.querySelector('input[type=file]').dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }))`, `document.querySelector('input[type=file]').dispatchEvent(new Event('cancel'))`],
    'a search': [`document.querySelector('.finder input') ? document.querySelector('.finder input').value = 'men' : 0`, `document.querySelector('.finder input') ? document.querySelector('.finder input').value = '' : 0`],
  };
  for (const [what, [start, end]] of Object.entries(half)) {
    await fulano.js(start);
    await away(20);
    await wait(400);
    assert.equal(await fulano.js('window.old'), true, `it does not start again over ${what}`);
    await fulano.js(end);
  }
  await fulano.type('half a thought');
  await fulano.js(`document.querySelector('textarea').dispatchEvent(new Event('input', { bubbles: true }))`);
  await fulano.js(`document.dispatchEvent(new Event('visibilitychange', { bubbles: true }))`);
  await wait(400);
  assert.equal(await fulano.js('window.old'), true, 'not on someone who is writing');
  // The page that starts has the real clock, not the one moved by `away`: when it restarted has to be told in that one.
  await fulano.call('Page.addScriptToEvaluateOnNewDocument', { source: `{ const last = JSON.parse(sessionStorage.getItem('restarted')); if (last) sessionStorage.setItem('restarted', JSON.stringify({ ...last, at: Date.now() })); }` });
  await away(20);
  await fulano.until(`!window.old && document.querySelector('textarea')?.value === 'half a thought'`, 'the new one, where one was, with what was half written');
  await fulano.type('');
  await fulano.js(publish);
  await away(4);
  await wait(400);
  assert.equal(await fulano.js('window.old'), true, 'not again and again');
  await fulano.tap('Back');
  await fulano.sees('Messages');
  assert.equal(await fulano.js(`!!document.querySelector('#talk')`), false);
  step('an app left open starts again with the new version, in the same place, and never over something half done');

  noErrors();
  step('no errors in the console');
});
