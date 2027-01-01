// Invites: the owner makes a link, one person gets in with it, the next finds it full and asks. In a separate Chrome.
// node test/browser-invites.mjs    (CHROME to use another browser; PORT for other ports; SHOTS=folder for pictures)
import assert from 'node:assert/strict';
import { noErrors, person, PORT, step, tell, wait } from './chrome.mjs';

const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/27.2 Mobile/15E148 Safari/604.1';
const ANDROID = 'Mozilla/5.0 (Linux; Android 16; Pixel 9) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Mobile Safari/537.36';

await tell(async () => {
  const [fulano, mengana, zutano, perengano, sultana] = await Promise.all(['fulano', 'mengana', 'zutano', 'perengano', 'sultana'].map((h) => person(h)));
  const arrive = async (who, handle, code) => { await who.call('Page.navigate', { url: 'about:blank' }); await who.call('Page.navigate', { url: `http://${handle}.localhost:${PORT}/#${code}` }); await who.until(`!!document.querySelector('.win')`, 'a screen'); };
  await fulano.tap('Log in with RemiliaNET');
  await fulano.tap('Create passkey');
  await fulano.sees('No messages yet');
  await fulano.tap('Settings');
  await fulano.line('Invites', 'None');
  await fulano.tap('New invite');
  assert.equal(await fulano.js(`[...document.querySelectorAll('.bar button')].at(-1).disabled`), true);
  await fulano.js(`(() => { const f = document.querySelector('.portrait .field'); f.value = 'Film club'; f.dispatchEvent(new Event('input')); })()`);
  await fulano.line('Spots', '20');
  await fulano.tap('10');
  await fulano.shot('inv-1-new');
  await fulano.tap('Create');
  await fulano.sees('0 of 10 joined · 2 days left');
  await fulano.shot('inv-2-made');
  const code = (await fulano.text()).match(/#([0-9A-Z]{8})/)[1];
  step('the owner makes an invite');

  await arrive(mengana, 'mengana', code);
  await mengana.sees('YOU HAVE AN INVITE');
  assert.equal(await mengana.js('location.hash'), '');
  await mengana.shot('inv-3-login');
  await mengana.tap('Log in with RemiliaNET');
  await mengana.sees('PROTECT YOUR MESSAGES');
  await fulano.sees('1 of 10 joined');      // the owner sees it happen
  await fulano.sees('~mengana');
  await mengana.tap('Create passkey');
  await mengana.sees('No messages yet');
  assert.equal(await mengana.js(`localStorage.getItem('invite')`), null);
  await arrive(mengana, 'mengana', code);      // again, already in
  await mengana.sees('No messages yet');
  await fulano.tap('Back');
  await fulano.line('Film club', '1 of 10');
  await fulano.shot('inv-4-joined');
  step('the link lets in at once, and takes one spot');

  const rename = (to) => fulano.js(`(() => { const f = document.querySelector('.portrait .field'); f.value = ${JSON.stringify(to)}; f.dispatchEvent(new Event('input')); })()`);
  await fulano.tap('Edit');
  await fulano.sees('Edit invite');
  await fulano.until(`document.querySelector('.portrait .field')?.value === 'Film club'`, 'its name');
  await rename('');
  assert.equal(await fulano.js(`[...document.querySelectorAll('.bar button')].at(-1).disabled`), true);
  await rename('Book club');
  await fulano.line('Spots', '10');
  await fulano.shot('inv-12-spots');
  await fulano.tap('No limit');
  await fulano.line('Lasts', '2 days left');
  await fulano.shot('inv-13-lasts');
  await fulano.tap('Until I close it');
  await fulano.shot('inv-14-edit');
  await fulano.tap('Save');
  await fulano.sees('1 joined · Open');
  await fulano.sees('Book club');
  assert.ok((await fulano.text()).includes(`#${code}`), 'the same link');
  await fulano.shot('inv-15-no-limit');
  await fulano.tap('Back');
  await fulano.line('Book club', '1 joined');
  await fulano.tap('Edit');
  await fulano.line('Spots', 'No limit');
  await fulano.tap('10');
  await fulano.tap('Save');
  await fulano.sees('1 of 10 joined · Open');
  step('the owner takes the limits off one there is, and its link stays');

  // A full one can be closed too. It is full only in what this page reads: filling it takes ten people.
  await fulano.js(`(() => { const read = JSON.parse; JSON.parse = (...all) => read(all[0], (key, value) => (key === 'over' && value === null ? 'full' : value)); })()`);
  await fulano.tap('Back');
  await fulano.line('Book club', 'Full');
  await fulano.sees('1 of 10 joined · Full');
  await fulano.shot('inv-16-full');
  await fulano.tap('Close invite');
  await fulano.answer('Close this invite?', 'Close', 'inv-5-close');
  await fulano.sees('1 of 10 joined · Closed');
  assert.ok(!(await fulano.js(`document.querySelector('.bar').innerText`)).includes('Edit'));
  await arrive(zutano, 'zutano', code);
  await zutano.sees('Private messages on RemiliaNET.');
  assert.ok(!(await zutano.text()).includes('YOU HAVE AN INVITE'));
  await zutano.tap('Log in with RemiliaNET');
  await zutano.sees('THIS INVITE HAS ENDED');
  await zutano.shot('inv-6-ended');
  await zutano.tap('Request access');
  await zutano.sees('REQUEST SENT');
  await zutano.shot('inv-7-asked');
  await fulano.tap('Back');
  await fulano.tap('Back');
  await fulano.line('Requests', '1');
  await fulano.sees('Members, 2 of 150');
  await fulano.until(`[...document.querySelectorAll('.opt')].some((o) => o.textContent.includes('~zutano') && o.textContent.includes('Book club'))`, 'with which invite they came');
  await fulano.shot('inv-8-requests');
  await fulano.tap('Approve');
  await zutano.sees('PROTECT YOUR MESSAGES');
  step('a closed one says so, and one can ask; the owner sees with which invite');

  // An icon added from the page where someone had just logged in opens with what RemiliaNET sent that time. It is over, and nobody has to hear of it.
  const stale = async (who, handle) => { await who.call('Page.navigate', { url: 'about:blank' }); await who.call('Page.navigate', { url: `http://${handle}.localhost:${PORT}/?state=old&code=old` }); };
  await stale(mengana, 'mengana');
  await mengana.sees('No messages yet');
  await wait(500);
  assert.equal(await mengana.js(`document.querySelector('dialog')?.innerText ?? ''`), '');
  const { identifier } = await perengano.call('Page.addScriptToEvaluateOnNewDocument', { source: `Object.defineProperty(navigator, 'standalone', { value: true })` });      // and in an app where nobody is in yet
  await stale(perengano, 'perengano');
  await perengano.sees('Log in with RemiliaNET');
  assert.ok(!(await perengano.text()).includes('not where the login started'));
  await perengano.tap('Log in with RemiliaNET');      // and logging in still works
  await perengano.sees('INVITE-ONLY FOR NOW');
  await perengano.tap('Log out');
  await perengano.answer('Log out?', 'Log out');
  await perengano.call('Page.removeScriptToEvaluateOnNewDocument', { identifier });
  step('a login from before, left in the address of an icon, is ignored');

  // On iPhone the code stays in the address, for Add to Home Screen.
  await perengano.call('Emulation.setUserAgentOverride', { userAgent: IPHONE, platform: 'iPhone' });
  await arrive(perengano, 'perengano', code);
  await perengano.sees('INSTALL REMITALK');
  assert.equal(await perengano.js('location.hash'), `#${code}`);
  assert.equal(await perengano.js(`fetch(document.querySelector('link[rel="manifest"]').href).then((r) => r.json()).then((m) => 'start_url' in m)`), false);
  await perengano.shot('inv-9-iphone');
  step('on iPhone the address keeps the invite');

  // On Android the page installs. Chrome has to find nothing missing.
  await sultana.call('Emulation.setUserAgentOverride', { userAgent: ANDROID, platform: 'Android' });
  await sultana.call('Page.addScriptToEvaluateOnNewDocument', { source: `setTimeout(() => dispatchEvent(Object.assign(new Event('beforeinstallprompt', { cancelable: true }), { prompt: async () => ({ outcome: localStorage.answer }) })), 300)` });
  await sultana.js(`localStorage.answer = 'dismissed'`);
  await arrive(sultana, 'sultana', code);
  await sultana.sees('INSTALL REMITALK');
  await sultana.shot('inv-10-android');
  await sultana.tap('Install');
  await sultana.sees('Private messages on RemiliaNET.');
  await sultana.js(`localStorage.answer = 'accepted'`);
  await arrive(sultana, 'sultana', code);
  await sultana.tap('Install');
  await sultana.sees('Open RemiTalk from your home screen.');
  await sultana.shot('inv-11-installed');
  await wait(300);
  const { installabilityErrors } = await sultana.call('Page.getInstallabilityErrors');
  assert.deepEqual(installabilityErrors.filter((e) => e.errorId !== 'in-incognito'), []);
  step('on Android one touch installs');
  noErrors();
});
