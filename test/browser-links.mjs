// A link to someone, remitalk.net/#~handle: whatever there is on the way, one ends in that chat. In a separate Chrome.
// node test/browser-links.mjs    (CHROME to use another browser; PORT for other ports; SHOTS=folder for pictures)
import assert from 'node:assert/strict';
import { noErrors, person, PORT, step, tell, wait } from './chrome.mjs';

const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/27.2 Mobile/15E148 Safari/604.1';

await tell(async () => {
  const [fulano, mengana, zutano] = await Promise.all(['fulano', 'mengana', 'zutano'].map((h) => person(h)));
  const arrive = async (who, handle, to) => { await who.call('Page.navigate', { url: 'about:blank' }); await who.call('Page.navigate', { url: `http://${handle}.localhost:${PORT}/#${to}` }); await who.until(`!!document.querySelector('.win')`, 'a screen'); };
  const inChatWith = async (who, handle) => { await who.until(`document.querySelector('.bar.chat .who')?.textContent.includes(${JSON.stringify(handle)})`, `the chat with ${handle}`); assert.equal(await who.js('location.hash'), ''); assert.equal(await who.js(`localStorage.getItem('wanted')`), null); };
  await fulano.tap('Log in with RemiliaNET');
  await fulano.tap('Create passkey');
  await fulano.sees('No messages yet');

  await arrive(mengana, 'mengana', '~fulano');
  await mengana.sees('MESSAGE ~FULANO');
  await mengana.shot('link-1-login');
  await mengana.tap('Log in with RemiliaNET');
  await mengana.sees('INVITE-ONLY FOR NOW');
  await mengana.tap('Request access');
  await mengana.sees('REQUEST SENT');
  await mengana.visit();      // another day, without the link
  await fulano.tap('Settings');
  await fulano.line('Requests', '1');
  await fulano.tap('Approve');
  await mengana.tap('Create passkey');
  await inChatWith(mengana, 'Fulano');
  await mengana.shot('link-2-chat');
  assert.deepEqual(await mengana.said(), []);
  step('after logging in, asking to be let in and making a passkey, one is in the chat, and nothing was sent');

  await mengana.say('hola');
  await mengana.tap('Back');
  await mengana.sees('hola');
  await arrive(mengana, 'mengana', '~FULANO');
  await inChatWith(mengana, 'Fulano');
  await mengana.sees('hola');
  await mengana.tap('Back');
  await mengana.js(`location.hash = '#~fulano'`);      // with the app already open
  await inChatWith(mengana, 'Fulano');
  await mengana.call('Page.reload');
  await mengana.sees('Fulano');
  await wait(500);
  assert.equal(await mengana.js('location.hash'), '');
  step('it opens the chat there is, also in an app that is already open');

  await mengana.visit();
  await mengana.tap('Settings');
  await mengana.tap('Log out');
  await mengana.until(`!!document.querySelector('dialog[open]')`, 'the question');
  await mengana.tap('Log out');
  await mengana.sees('Log in with RemiliaNET');
  await arrive(mengana, 'mengana', '~fulano');
  await mengana.tap('Log in with RemiliaNET');
  await mengana.tap('Unlock with passkey');
  await inChatWith(mengana, 'Fulano');
  step('whoever had an account and was logged out gets there too');

  await arrive(mengana, 'mengana', '~fishy');
  await mengana.sees('~fishy isn’t on RemiTalk yet');
  await mengana.shot('link-3-not-here');
  await mengana.js(`navigator.clipboard.writeText = async (text) => { window.copied = text; }`);
  await mengana.tap('Copy invite');
  await mengana.sees('Copied');
  assert.equal(await mengana.js('window.copied'), `http://mengana.localhost:${PORT}/#~mengana`);      // it leads to whoever invites
  await mengana.size(1100, 700);
  await mengana.shot('link-5-not-here-wide');
  await mengana.size(390, 780);
  await mengana.tap('Not now');
  await arrive(mengana, 'mengana', '~mengana');
  await mengana.sees('~fulano');
  await wait(500);
  assert.equal(await mengana.js(`!!document.querySelector('dialog, .bar.chat')`), false);
  await arrive(mengana, 'mengana', '~<img src=x>');
  await wait(300);
  assert.equal(await mengana.js(`!!document.querySelector('dialog, .bar.chat')`), false);
  step('someone who is not here, oneself, and what is not a name');

  await mengana.call('Network.enable');
  await mengana.call('Network.setBlockedURLs', { urls: ['*/api/v1/users/*'] });
  await arrive(mengana, 'mengana', '~fulano');
  await mengana.sees('RemiliaNET isn’t answering');
  await mengana.shot('link-4-no-answer');
  await mengana.call('Network.setBlockedURLs', { urls: [] });
  await mengana.tap('Try again');
  await inChatWith(mengana, 'Fulano');
  await mengana.until(`!document.querySelector('dialog')`, 'the question goes away');
  step('if RemiliaNET does not answer, one can try again');

  // Add to Home Screen takes the address. The icon brings the name every time, and it counts the first one only.
  await zutano.call('Emulation.setUserAgentOverride', { userAgent: IPHONE, platform: 'iPhone' });
  await arrive(zutano, 'zutano', '~fulano');
  await zutano.sees('INSTALL REMITALK');
  assert.equal(await zutano.js('location.hash'), '#~fulano');
  const perengano = await person('perengano');      // only now: Chrome gives no passkey to a page that was left behind for long
  await perengano.call('Emulation.setUserAgentOverride', { userAgent: IPHONE, platform: 'iPhone' });
  await perengano.call('Page.addScriptToEvaluateOnNewDocument', { source: `Object.defineProperty(navigator, 'standalone', { value: true })` });
  await arrive(perengano, 'perengano', '~fulano');
  await perengano.sees('MESSAGE ~FULANO');
  await perengano.tap('Log in with RemiliaNET');
  await perengano.tap('Request access');
  await fulano.sees('~perengano');
  await fulano.tap('Approve');
  await perengano.sees('PROTECT YOUR MESSAGES');
  await perengano.tap('Create passkey');
  await inChatWith(perengano, 'Fulano');
  await arrive(perengano, 'perengano', '~fulano');
  await perengano.sees('No messages yet');
  await wait(500);
  assert.equal(await perengano.js(`!!document.querySelector('.bar.chat')`), false);
  step('on iPhone the icon keeps it, and it counts once');
  noErrors();
});
