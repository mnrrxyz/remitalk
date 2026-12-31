// A passkey is lost: the backup key lets in, and a new passkey is offered. In a separate Chrome.
// node test/browser-passkey.mjs    (CHROME to use another browser; PORT for other ports; SHOTS=folder for pictures)
import assert from 'node:assert/strict';
import { noErrors, person, step, tell } from './chrome.mjs';

await tell(async () => {
  const fulano = await person('fulano');
  await fulano.visit();
  await fulano.tap('Log in with RemiliaNET');
  await fulano.tap('Use a backup key');
  const first = await fulano.until(`!!document.querySelector('.code.groups')`, 'the key').then(() => fulano.js(`[...document.querySelectorAll('.code.groups span')].map((s) => s.textContent).join('-')`));
  await fulano.tap('Done');
  await fulano.sees('No messages yet');
  const again = async () => {
    await fulano.tap('Settings');
    await fulano.line('Log out');
    await fulano.answer('Log out?', 'Log out');
    await fulano.tap('Log in with RemiliaNET');
    await fulano.sees('WELCOME BACK');
    await fulano.tap('Use backup key');
    await fulano.type(first);
    await fulano.tap('Unlock');
    await fulano.sees('CREATE A NEW PASSKEY?');
  };
  await again();
  await fulano.shot('passkey-1-offer');
  await fulano.tap('Not now');
  await fulano.sees('No messages yet');
  step('not now: in, without a passkey');

  await fulano.tap('Settings');
  await fulano.line('Add passkey');
  await fulano.type(first);
  await fulano.shot('passkey-3-settings');
  await fulano.tap('Add');
  await fulano.answer('Passkey added', 'OK', 'passkey-4-added');
  step('added from Settings');

  await fulano.forget();
  await fulano.tap('Back');
  await again();
  await fulano.tap('Create passkey');
  await fulano.sees('No messages yet');
  await fulano.tap('Settings');
  await fulano.line('Log out');
  await fulano.answer('Log out?', 'Log out');
  await fulano.tap('Log in with RemiliaNET');
  await fulano.sees('WELCOME BACK');
  await fulano.tap('Unlock with passkey');
  await fulano.sees('No messages yet');
  step('lost, let in by the backup key, a new one made, and it opens');

  await again();
  await fulano.tap('Create passkey');
  await fulano.sees('You already have a passkey here');
  await fulano.shot('passkey-2-already');
  await fulano.tap('Not now');
  await fulano.sees('No messages yet');
  step('one that is already here is not replaced');
  noErrors();
});
