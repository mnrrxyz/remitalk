// A backup key is never replaced without asking, also when the app does not know yet whether there is one. In a separate Chrome.
// node test/browser-settings.mjs    (CHROME to use another browser; PORT for other ports)
import assert from 'node:assert/strict';
import { noErrors, person, step, tell, wait } from './chrome.mjs';

await tell(async () => {
  const [fulano, mengana] = await Promise.all([person('fulano'), person('mengana')]);
  // What the server is asked about the keys can be held back (`hold`, until `go`), lost (`fail`), or answered as it was before there
  // was a backup key (`before`; in localStorage.keys, from the start). `made`: how many times a new one was left there. `used`: how many times the passkey was asked for.
  await fulano.call('Page.addScriptToEvaluateOnNewDocument', { source: `{
    const Real = WebSocket;
    const net = window.net = { keys: localStorage.keys ?? null, held: [], asked: 0, made: 0, used: 0, go() { this.keys = null; this.held.splice(0).forEach((send) => send()); } };
    window.WebSocket = function (address) {
      const it = new Real(address), { send } = it;
      it.send = (text) => {
        const { n, ask } = JSON.parse(text);
        const say = (answer) => setTimeout(() => it.onmessage({ data: JSON.stringify({ n, ...answer }) }));
        if (ask === 'relock') net.made++;
        if (ask !== 'vault') return send.call(it, text);
        net.asked++;
        if (net.keys === 'hold') return net.held.push(() => send.call(it, text));
        if (net.keys === 'fail') return say({ error: 'No connection.' });
        if (net.keys === 'before') return say({ ok: { boxes: [{ kind: 'passkey' }] } });
        send.call(it, text);
      };
      return it;
    };
    const get = navigator.credentials.get.bind(navigator.credentials);
    navigator.credentials.get = (options) => { net.used++; return get(options); };
  }` });
  await fulano.visit();
  await Promise.all([fulano, mengana].map((p) => p.tap('Log in with RemiliaNET')));
  await fulano.tap('Create passkey');
  await fulano.sees('No messages yet');
  await mengana.tap('Request access');
  await mengana.sees('REQUEST SENT');
  await fulano.tap('Settings');
  await fulano.line('Requests');
  await fulano.tap('Approve');
  await mengana.tap('Create passkey');
  await mengana.type('fulano');
  await mengana.tapRow('Fulano');
  await mengana.say('hi');
  // The reminder above the chats comes once there is a chat, and after a few messages.
  const due = `Object.assign(localStorage, { sent: 8, 'no notices': 1 })`;
  const reminder = 'Save a backup key so you never lose your messages.';

  // Settings, while what is asked about the keys goes as `keys` says.
  const settings = async (keys = null) => {
    await fulano.visit();
    await fulano.sees('~mengana');
    await fulano.js(`net.keys = ${JSON.stringify(keys)}`);
    await fulano.tap('Settings');
    await fulano.until(`net.asked > 0 && document.body.innerText.includes('Delete account')`, 'Settings, and its question about the keys');
  };
  const nothingMade = async () => assert.deepEqual(await fulano.js(`[net.used, net.made]`), [0, 0], 'the passkey was asked for, or a key was made');
  const asks = () => fulano.answer('Replace your backup key?', 'Cancel', 'backup-ask');
  // Each one by itself, so that one that fails does not hide the others.
  const holds = async (what, story) => {
    try { await story(); step(what); } catch (error) { console.log(`FAILED ${what}\n  ${error.message.split('\n').slice(0, 2).join(' ')}`); process.exitCode = 1; }
  };

  await holds('from the reminder too, with no backup key it is made without asking', async () => {
    await mengana.js(due);
    await mengana.visit();
    await mengana.sees(reminder);
    await mengana.call('Page.bringToFront');
    await mengana.tap('Save');
    await mengana.sees('SAVE YOUR BACKUP KEY');
    assert.equal(await mengana.js(`!!document.querySelector('dialog')`), false);
  });
  await holds('with no backup key it is made without asking', async () => {
    await fulano.call('Page.bringToFront');
    await settings();
    await fulano.line('Backup key', 'None');
    await fulano.sees('SAVE YOUR BACKUP KEY');
    assert.deepEqual(await fulano.js(`[net.made, !!document.querySelector('dialog')]`), [1, false]);
  });
  await holds('touched before it is known whether there is one, it waits, and asks', async () => {
    await settings('hold');
    await fulano.line('Backup key');
    await fulano.until(`net.held.length === 2`, 'it asks again');
    await nothingMade();
    await fulano.js(`net.go()`);
    await asks();
    await nothingMade();
  });
  await holds('if that could not be found out when Settings opened, it is found out on touching, and asks', async () => {
    await settings('fail');
    await fulano.js(`net.keys = null`);
    await fulano.line('Backup key');
    await asks();
    await nothingMade();
  });
  await holds('if it cannot be found out, nothing is made, and it says so', async () => {
    await settings('fail');
    await fulano.line('Backup key');
    await fulano.until(`document.querySelector('dialog[open] h2')?.textContent === 'That didn’t work'`, 'it says that it did not work');
    assert.equal(await fulano.js(`document.querySelector('dialog p').textContent`), 'No connection.');
    await nothingMade();
  });
  await holds('one made since Settings opened is not replaced without asking', async () => {
    await settings('before');
    await fulano.js(`net.keys = null`);
    await fulano.line('Backup key', 'None');
    await asks();
    await nothingMade();
  });
  await holds('leaving Settings before the answer comes brings no question to another screen', async () => {
    await settings('hold');
    await fulano.line('Backup key');
    await fulano.until(`net.held.length === 2`, 'it asks again');
    await fulano.tap('Back');
    await fulano.sees('~mengana');
    await fulano.js(`net.go()`);
    await wait(500);
    assert.equal(await fulano.js(`!!document.querySelector('dialog')`), false);
    await fulano.sees('~mengana');
    await nothingMade();
  });
  await holds('Replace still makes a new one', async () => {
    await settings();
    await fulano.line('Backup key', 'Saved');
    await fulano.answer('Replace your backup key?', 'Replace');
    await fulano.sees('SAVE YOUR BACKUP KEY');
    assert.deepEqual(await fulano.js(`[net.used, net.made]`), [1, 1]);
  });
  await holds('a reminder left from before there was one asks, and goes away', async () => {
    await fulano.js(`${due}; localStorage.keys = 'before'`);
    await fulano.visit();
    await fulano.sees(reminder);
    await fulano.js(`delete localStorage.keys; net.keys = null`);
    await fulano.tap('Save');
    await fulano.answer('Replace your backup key?', 'Cancel', 'reminder-ask');
    await nothingMade();
    assert.ok(!(await fulano.text()).includes(reminder), 'the reminder is still there');
  });
  noErrors();
});
