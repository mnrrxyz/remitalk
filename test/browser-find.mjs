// A long conversation, and looking for words in it, in a separate Chrome.
// node test/browser-find.mjs    (CHROME to use another browser, SHOTS=folder for pictures; PORT for other ports)
import assert from 'node:assert/strict';
import { noErrors, person, step, tell, wait } from './chrome.mjs';

await tell(async () => {
  const fulano = await person('fulano');
  await fulano.tap('Log in with RemiliaNET');
  await fulano.tap('Create passkey');
  await fulano.sees('No messages yet');
  await fulano.tap('Settings');
  await fulano.line('Requests');
  const mengana = await person('mengana');
  await mengana.tap('Log in with RemiliaNET');
  await mengana.tap('Request access');
  await mengana.sees('REQUEST SENT');
  await fulano.sees('~mengana');
  await fulano.tap('Approve');
  await mengana.tap('Create passkey');
  await mengana.sees('No messages yet');
  await fulano.tap('Back'); await fulano.tap('Back');
  await fulano.type('meng');
  await fulano.tapRow('Mengana');

  // 330 messages: one in eleven has the word, and another one is there only once.
  const line = (i) => (i === 20 ? 'someone has an *umbrella*? 20' : i % 11 ? `message ${i}` : i === 220 ? 'the long cable is for the `proj`ector 220' : `the projector ${i}`);
  const flood = (p, from, to) => p.js(`(() => { const box = document.querySelector('textarea.field'), send = document.querySelector('.send'); for (const text of ${JSON.stringify(Array.from({ length: to - from + 1 }, (_, i) => line(from + i)))}) { box.value = text; box.dispatchEvent(new Event('input')); send.click(); } })()`);
  await flood(fulano, 1, 330);
  for (let i = 0; i < 300 && !(await mengana.text()).includes('message 329'); i++) await wait(100);
  await mengana.sees('the projector 330');

  const drawn = (p) => p.js(`document.querySelectorAll('#talk .said').length`);
  const ends = (p) => p.js(`(() => { const t = document.querySelector('#talk'); return Math.round(t.scrollHeight - t.scrollTop - t.clientHeight); })()`);
  // The message that is being looked at, where it is, and what the bar says.
  const now = (p) => p.js(`(() => { const one = document.querySelector('.said.at'), t = document.querySelector('#talk').getBoundingClientRect(), r = one?.getBoundingClientRect(); return { says: document.querySelector('.count span').textContent, text: one?.querySelector('.bubble').textContent, off: r && Math.abs(Math.round(r.top + r.height / 2 - t.top - t.height / 2)), seen: !!r && r.top >= t.top - 1 && r.bottom <= t.bottom + 1, marks: one ? [...one.querySelectorAll('mark')].map((m) => m.textContent) : [] }; })()`);
  const says = (p, what) => p.until(`document.querySelector('.count span')?.textContent === ${JSON.stringify(what)}`, what);
  const look = async (p, words) => { await p.js(`(() => { const box = document.querySelector('.within .field'); box.value = ${JSON.stringify(words)}; box.dispatchEvent(new Event('input')); })()`); };
  const still = async (p) => { for (let was; ;) { const at = await p.js(`document.querySelector('#talk').scrollTop`); if (at === was) return; was = at; await wait(120); } };

  await mengana.visit();
  await mengana.tapRow('Fulano');
  await mengana.until(`document.querySelectorAll('#talk .said').length > 0`, 'the chat');
  await wait(300);
  assert.ok(await drawn(mengana) <= 100);
  assert.equal(await ends(mengana), 0);
  for (let i = 0; i < 4; i++) {
    const before = await drawn(mengana);
    // What was at the top stays where it was, and there is more above it.
    const kept = await mengana.js(`(async () => { const t = document.querySelector('#talk'); t.scrollTop = 30; const one = t.querySelector('.said'), id = one.dataset.id, y = one.getBoundingClientRect().top; for (let i = 0; i < 60 && t.querySelectorAll('.said').length === ${before}; i++) await new Promise((ok) => setTimeout(ok, 50)); return Math.abs(t.querySelector('[data-id="' + id + '"]').getBoundingClientRect().top - y); })()`);
    assert.ok(await drawn(mengana) > before && await drawn(mengana) <= before + 60);
    assert.ok(kept <= 2, `it moved ${kept}`);
  }
  assert.equal(await mengana.js(`document.querySelector('.down').hidden`), false);
  step('a long conversation begins by its end, and brings more as one goes up, without moving');

  // Everything that goes out while looking.
  await mengana.visit();
  await mengana.tapRow('Fulano');
  await mengana.js(`(() => { window.out = []; const send = WebSocket.prototype.send; WebSocket.prototype.send = function (text) { out.push(String(text)); return send.call(this, text); }; })()`);
  await mengana.tap('Search in this chat');
  assert.equal(await mengana.js(`document.activeElement.ariaLabel`), 'Search in this chat');
  await look(mengana, 'p'); await says(mengana, '');
  await look(mengana, 'projector');
  await says(mengana, '1 of 30');
  await still(mengana);
  let at = await now(mengana);
  assert.deepEqual([at.text, at.seen, at.marks], ['the projector 330', true, ['projector']]);
  assert.ok(await drawn(mengana) <= 100, 'looking does not draw what it brings');
  const out = await mengana.js('out');
  assert.ok(out.length > 0 && !out.some((text) => /projector/i.test(text)), 'nobody is told what one looks for');
  await mengana.shot('50-find');
  step('a word is found in all of the conversation, which does not say what it was');

  for (let i = 0; i < 10; i++) await mengana.tap('Older');
  await says(mengana, '11 of 30');
  await still(mengana);
  at = await now(mengana);
  assert.deepEqual([at.text, at.marks], ['the long cable is for the projector 220', ['proj', 'ector']]);
  assert.ok(at.off <= 2, `${at.off} from the middle`);
  assert.ok(await drawn(mengana) <= 181);
  await mengana.tap('Newer');
  await still(mengana);
  assert.equal((await now(mengana)).text, 'the projector 231');
  await look(mengana, 'projector CABLE');
  await says(mengana, '1 of 1');
  await still(mengana);
  assert.equal((await now(mengana)).text, 'the long cable is for the projector 220');
  await look(mengana, 'umbrella');
  await says(mengana, '1 of 1');
  await still(mengana);
  at = await now(mengana);
  assert.deepEqual([at.text, at.seen], ['someone has an umbrella? 20', true]);
  await look(mengana, 'elephant');
  await says(mengana, 'No results');
  assert.deepEqual(await mengana.js(`[document.querySelectorAll('#talk mark, .said.at').length, document.querySelector('[aria-label="Show all"]').disabled]`), [0, true]);
  await mengana.shot('51-find-nothing');
  step('the arrows go one by one, from far away too, and with several words all of them have to be there');

  await look(mengana, 'projector');
  await says(mengana, '1 of 30');
  await mengana.tap('Show all');
  await says(mengana, '30 messages');
  assert.deepEqual(await mengana.js(`[document.querySelectorAll('.found .row').length, document.querySelectorAll('.found .row.open').length, [...document.querySelectorAll('.found .row')].at(-1).querySelector('.last').textContent]`), [30, 1, 'the projector 11']);
  await mengana.shot('52-find-all');
  await mengana.js(`[...document.querySelectorAll('.found .row')].at(-1).click()`);
  await says(mengana, '30 of 30');
  await still(mengana);
  at = await now(mengana);
  assert.deepEqual([at.text, at.seen], ['the projector 11', true]);
  // Going one by one through all of them does not end up drawing everything.
  let most = 0;
  for (let i = 0; i < 29; i++) { await mengana.tap('Newer'); if (i % 4 === 0) { await wait(260); most = Math.max(most, await drawn(mengana)); } }
  await says(mengana, '1 of 30');
  assert.ok(most < 330, `${most} drawn`);
  await mengana.tap('Show all');
  await mengana.js(`[...document.querySelectorAll('.found .row')].at(-1).click()`);
  await says(mengana, '30 of 30');
  await still(mengana);
  step('all of them are in a list, and touching one goes there');

  // One more comes: one stays on the same message, and it is not read yet.
  const top = await mengana.js(`document.querySelector('.said.at').getBoundingClientRect().top`);
  await fulano.say('and another projector');
  await says(mengana, '31 of 31');
  assert.ok(Math.abs(await mengana.js(`document.querySelector('.said.at').getBoundingClientRect().top`) - top) <= 2);
  // The phone's way back: the list, the search, and the chat. And the arrow of the bar goes out at once.
  await mengana.tap('Show all');
  await mengana.js('history.back()');
  await mengana.until(`document.querySelector('.found').hidden && !document.querySelector('.within').hidden`, 'the search without its list');
  await mengana.js('history.back()');
  await mengana.until(`document.querySelector('.within').hidden && !!document.querySelector('textarea.field').offsetParent`, 'the chat');
  assert.deepEqual(await mengana.js(`[document.querySelectorAll('#talk mark, .said.at').length, document.querySelector('.down').hidden, document.querySelector('.down .num').textContent]`), [0, false, '1']);
  assert.ok(Math.abs(await mengana.js(`[...document.querySelectorAll('.said')].find((s) => s.textContent === 'the projector 11').getBoundingClientRect().top`) - top) <= 60, 'one stays where one was');
  await mengana.js(`document.querySelector('.down').click()`);
  await mengana.sees('and another projector');
  assert.equal(await ends(mengana), 0);
  await mengana.tap('Search in this chat');
  await look(mengana, 'umbrella');
  await says(mengana, '1 of 1');
  await mengana.tap('Show all');
  await mengana.tap('Back');
  await mengana.until(`!document.querySelector('#talk') && !!document.querySelector('#chats .row')`, 'the list of chats');
  await mengana.tapRow('Fulano');
  await mengana.until(`!!document.querySelector('#talk .said')`, 'the chat again');
  await mengana.js('history.back()');
  await mengana.until(`!document.querySelector('#talk')`, 'the list, with one step');
  step('what comes meanwhile moves nothing, and the way back closes one thing at a time');

  // Whoever answers what was found goes back to writing; and what one sends from far away is seen.
  await fulano.tap('Search in this chat');
  await look(fulano, 'projector');
  await says(fulano, '1 of 31');
  for (let i = 0; i < 20; i++) await fulano.tap('Older');
  await says(fulano, '21 of 31');
  await still(fulano);
  const [here, next] = [(await now(fulano)).text, 'the projector 110'];
  assert.equal(here, 'the projector 121');
  const hold = () => fulano.js(`(() => { const b = document.querySelector('.said.at .bubble'), r = b.getBoundingClientRect(); b.hold({ x: r.x, y: r.y }); })()`);
  await hold();
  assert.ok((await fulano.js(`document.querySelectorAll('.over-all .strip button').length`)) > 0, 'one can react');
  await fulano.tap('Delete');
  await fulano.answer('Delete this message?', 'Delete');
  await says(fulano, '21 of 30');
  await still(fulano);
  assert.equal((await now(fulano)).text, next);
  await hold();
  await fulano.tap('Reply');
  await fulano.until(`document.querySelector('.within').hidden && !!document.querySelector('.answering:not([hidden])')?.offsetParent`, 'writing the answer');
  assert.ok(await fulano.js(`[...document.querySelectorAll('.said')].some((s) => s.textContent === '${next}')`));
  await fulano.say('an answer from far');
  await fulano.until(`[...document.querySelectorAll('.said')].at(-1).textContent === 'an answer from far'`, 'what was sent');
  assert.equal(await ends(fulano), 0);
  await fulano.until(`!document.querySelector('.sending')`, 'sent');
  await fulano.js(`[...document.querySelectorAll('.quote')].at(-1).click()`);
  await fulano.until(`document.querySelector('.said.shown')?.textContent === '${next}'`, 'what it answers');
  await still(fulano);
  assert.ok(await drawn(fulano) <= 300);
  await fulano.js(`document.querySelector('.down').click()`);
  await fulano.until(`[...document.querySelectorAll('.said')].at(-1).textContent === 'an answer from far'`, 'the end again');
  step('one can delete, react to and answer what was found');

  // The line falls half way: what there is can be used, and the rest comes when it is back.
  await mengana.visit();
  await mengana.tapRow('Fulano');
  await mengana.until(`!!document.querySelector('#talk .said')`, 'the chat');
  await mengana.js(`(() => { window.lines = new Set(); const send = WebSocket.prototype.send; WebSocket.prototype.send = function (text) { if (JSON.parse(text).limit === 100 || /"limit":100/.test(text)) { this.onclose?.(); this.close(); WebSocket.prototype.send = send; return; } return send.call(this, text); }; })()`);
  await mengana.tap('Search in this chat');
  await look(mengana, 'projector');
  await mengana.until(`/^1 of \\d+\\+$/.test(document.querySelector('.count span').textContent)`, 'some of them');
  await says(mengana, '1 of 30');
  await mengana.tap('Close search');
  step('without a line there is what there was, and it goes on by itself');

  // Where one cannot write, one can look.
  await mengana.js(`document.querySelector('.bar .who').click()`);
  await mengana.line('Block');
  await mengana.answer('Block Fulano?', 'Block');
  await mengana.sees('Unblock');
  await mengana.tap('Back');
  await mengana.sees('You blocked Fulano');
  await mengana.tap('Search in this chat');
  await look(mengana, 'umbrella');
  await says(mengana, '1 of 1');
  assert.equal(await mengana.js(`!!document.querySelector('.shut').offsetParent`), false);
  await mengana.tap('Close search');
  await mengana.sees('You blocked Fulano');
  assert.equal(await mengana.js(`!!document.querySelector('textarea.field').offsetParent`), false);
  // The window gets wide, and the screen is made again: it goes on with what one was looking for.
  await mengana.tap('Search in this chat');
  await look(mengana, 'projector');
  await says(mengana, '1 of 30');
  await mengana.size(1100, 720);
  await mengana.until(`!!document.querySelector('#chats .row') && !!document.querySelector('#talk .said.at')`, 'the list and the chat');
  await says(mengana, '1 of 30');
  await mengana.shot('53-find-wide');
  await mengana.tap('Close search');
  await mengana.until(`document.querySelector('.within').hidden`, 'the chat by itself');
  assert.equal(await mengana.js('history.state.step'), undefined);
  step('it works where one cannot write');

  noErrors(/No connection/);      // the one that was cut on purpose
  step('no errors in the console');
});
