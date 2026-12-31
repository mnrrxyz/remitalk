// What is seen while it opens, with and without a connection, in a separate Chrome.
// node test/browser-opening.mjs    (CHROME to use another browser, SHOTS=folder for pictures; PORT for other ports)
import assert from 'node:assert/strict';
import { noErrors, person, step, tell, wait } from './chrome.mjs';

await tell(async () => {
  const fulano = await person('fulano');
  // `cut`: nobody is there. `mute`: someone is, and does not answer. `slow`: each thing that is asked waits this long.
  await fulano.call('Page.addScriptToEvaluateOnNewDocument', { source: `{
    const Real = WebSocket;
    window.WebSocket = function (address) {
      if (!localStorage.cut && !localStorage.mute) { const it = new Real(address), { send } = it; it.send = (text) => setTimeout(() => it.readyState === 1 && send.call(it, text), Number(localStorage.slow ?? 0)); return it; }
      const none = { readyState: 0, send() {}, close() {} };
      if (localStorage.cut) setTimeout(() => none.onclose?.(), 10);
      return none;
    };
    window.seen = [];
    new MutationObserver(() => { const now = document.querySelector('#app')?.innerText.replace(/\\s+/g, ' ').trim(); if (now && now !== seen.at(-1)) seen.push(now); }).observe(document, { childList: true, subtree: true, characterData: true });
  }` });
  const look = () => fulano.js(`(() => { const [l, p] = ['.opening .logo', '.opening p'].map((q) => document.querySelector(q)); if (!l) return null; const r = l.getBoundingClientRect(); return { off: [Math.round(r.x + r.width / 2 - innerWidth / 2), Math.round(r.y + r.height / 2 - innerHeight / 2)], says: p.textContent, clear: Number(getComputedStyle(p).opacity), buttons: document.querySelectorAll('#app button').length }; })()`);

  // The page by itself, as it comes: the app is not there yet.
  await fulano.call('Network.enable');
  await fulano.call('Network.setBlockedURLs', { urls: ['*/app.js'] });
  await fulano.call('Page.reload');
  await fulano.until(`document.querySelector('.opening .logo')?.naturalWidth > 0`, 'the logo, without the app');
  assert.deepEqual(await look().then(({ off, says, buttons }) => [off, says, buttons]), [[0, 0], 'Loading…', 0]);
  await fulano.until(`getComputedStyle(document.querySelector('.opening p')).opacity === '1'`, 'after a while it says what it is doing');
  await fulano.shot('o1-opening');
  await fulano.call('Network.setBlockedURLs', { urls: [] });
  step('there is something to see before the app is there, in the very middle');

  // Someone gets in, and meanwhile there is nothing to touch.
  await fulano.call('Page.reload');
  await fulano.tap('Log in with RemiliaNET');
  await fulano.sees('Create passkey');
  await fulano.js(`localStorage.slow = 60`);
  await fulano.call('Page.reload');
  await fulano.sees('Create passkey');
  await fulano.tap('Create passkey');
  await fulano.until(`!!document.querySelector('.opening')`, 'the same screen, while the chats come');
  assert.equal((await look()).buttons, 0);
  await fulano.sees('No messages yet');
  await fulano.js(`delete localStorage.slow`);
  step('after the passkey it says that it is opening, and leaves nothing to touch twice');

  // Without a connection nothing says that they were logged out, and it goes on by itself.
  await fulano.js(`localStorage.cut = 1`);
  await fulano.call('Page.reload');
  await fulano.sees('No connection. Trying again…');
  assert.equal((await look()).clear, 1, 'at once');
  await fulano.shot('o2-offline');
  await wait(1500);
  assert.deepEqual(await fulano.js(`seen.filter((t) => !/^(Loading…|No connection. Trying again…)$/.test(t))`), []);
  await fulano.js(`delete localStorage.cut`);
  await fulano.sees('No messages yet');
  assert.ok(!(await fulano.js(`seen.join('|')`)).includes('Log in'), 'it never asked them to log in');
  await fulano.js(`localStorage.mute = 1`);
  await fulano.call('Page.reload');
  await fulano.sees('Loading…');
  await wait(1200);
  assert.deepEqual((await look()).says, 'Loading…');
  await fulano.js(`delete localStorage.mute`);
  await fulano.call('Page.reload');
  await fulano.sees('No messages yet');
  step('without a connection it waits there and gets in by itself, and nobody is asked to log in again');

  // The bar of a chat says who it is with from the first moment.
  const mengana = await person('mengana');
  await mengana.tap('Log in with RemiliaNET');
  await mengana.tap('Request access');
  await fulano.tap('Settings');
  await fulano.line('Requests');
  await fulano.sees('~mengana');
  await fulano.tap('Approve');
  await mengana.tap('Create passkey');
  await mengana.sees('No messages yet');
  await fulano.tap('Back'); await fulano.tap('Back');
  await fulano.type('meng');
  await fulano.tapRow('Mengana');
  await fulano.say('hello');
  await mengana.sees('hello');
  await mengana.visit();
  await mengana.sees('hello');
  assert.match(await mengana.js(`(() => { document.querySelector('#chats .row').click(); return document.querySelector('.bar .who').innerText.replace(/\\s+/g, ' '); })()`), /^Fulano ~fulano/);
  step('a chat opens with its name on it');

  // How to add it to the home screen, on an iPhone: by the bar of the browser it is opened in.
  const zutano = await person('zutano');
  await zutano.call('Emulation.setUserAgentOverride', { userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 27_2 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/27.2 Mobile/15E148 Safari/604.1' });
  const steps = () => zutano.js(`[...document.querySelectorAll('.words li')].map((li) => li.textContent.replace(/\\s+/g, ' '))`);
  await zutano.visit();
  await zutano.sees('Add to Home Screen');
  assert.deepEqual(await steps(), ['Tap then Share', 'Tap View More', 'Tap Add to Home Screen']);
  await zutano.shot('o3-install-safari');
  await zutano.call('Page.addScriptToEvaluateOnNewDocument', { source: 'window.onHeadAdded = () => {}' });      // as Arc does
  await zutano.visit();
  await zutano.sees('Add to Home Screen');
  assert.deepEqual(await steps(), ['Tap then Share', 'Tap Add to Home Screen']);
  await zutano.shot('o4-install-arc');
  step('in Arc the steps are those of its bar');
  noErrors();
});
