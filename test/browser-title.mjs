// How many are unread, before the name of the tab: also of a chat left open behind another tab. In a separate Chrome.
// node test/browser-title.mjs    (CHROME to use another browser; PORT for other ports)
import { noErrors, person, step, tell } from './chrome.mjs';

await tell(async () => {
  const fulano = await person('fulano');
  await fulano.tap('Log in with RemiliaNET');
  await fulano.tap('Create passkey');
  await fulano.sees('No messages yet');
  await fulano.tap('Settings');
  await fulano.line('Requests');
  const comes = async (name) => {
    let p = await person(name);
    await p.tap('Log in with RemiliaNET');
    await p.tap('Request access');
    await fulano.sees(`~${name}`);
    await fulano.tap('Approve');
    for (let i = 0; ; i++) {
      await p.call('Page.bringToFront');
      await p.tap('Create passkey');
      try { await p.sees('No messages yet'); return p; } catch (error) { if (i === 4 || !(await p.text()).includes('Create passkey')) throw error; }
      await p.call('Page.close');
      p = await person(name, p);
    }
  };
  const mengana = await comes('mengana');
  await fulano.tap('Back'); await fulano.tap('Back');
  const find = async (p, name) => { await p.js(`document.querySelector('.finder input').focus()`); await p.type(name.slice(0, 4).toLowerCase()); await p.tapRow(name); };
  const titled = (words) => fulano.until(`document.title === ${JSON.stringify(words)}`, `the title is ${words}`);
  const hidden = (yes) => fulano.js(`Object.defineProperty(document, 'hidden', { configurable: true, get: () => ${yes} }); document.dispatchEvent(new Event('visibilitychange', { bubbles: true }))`);

  await titled('RemiTalk');
  await find(mengana, 'Fulano');
  await hidden(true);
  await mengana.say('hola');
  await titled('(1) RemiTalk');
  await mengana.say('como va');
  await titled('(2) RemiTalk');
  step('the title counts what has not been read');

  await hidden(false);
  await fulano.tapRow('Mengana');
  await titled('RemiTalk');
  await hidden(true);
  await mengana.say('seguis ahi');
  await titled('(1) RemiTalk');
  await hidden(false);
  await titled('RemiTalk');
  step('also in the chat that was left open, until it is looked at again');
  noErrors();
});
