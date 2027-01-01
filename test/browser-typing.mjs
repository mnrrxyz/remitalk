// Who is writing, on the screen: in a chat, in the list and in a group, in a separate Chrome.
// node test/browser-typing.mjs    (CHROME to use another browser, SHOTS=folder for pictures; PORT for other ports)
import assert from 'node:assert/strict';
import { noErrors, person, step, tell, wait } from './chrome.mjs';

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
  const [mengana, zutano] = [await comes('mengana'), await comes('zutano')];
  await fulano.tap('Back'); await fulano.tap('Back');
  const find = async (p, name) => { await p.js(`document.querySelector('.finder input').focus()`); await p.type(name.slice(0, 4).toLowerCase()); await p.tapRow(name); };
  // What can be seen of the line under the name, or of the last message of a chat.
  const IN = { bar: '.bar.chat .swap', list: '#chats .row .last .swap' };
  const reads = (where) => `(() => { const s = document.querySelector('${IN[where]}'); return [...s.children].find((c) => getComputedStyle(c).visibility === 'visible' && Number(getComputedStyle(c).opacity) > .9)?.textContent; })()`;
  const shows = (p, where, words) => p.until(`${reads(where)} === ${JSON.stringify(words)}`, `${where}: ${words}`);

  await find(mengana, 'Fulano');
  await mengana.say('hola');
  await shows(fulano, 'list', 'hola');
  const tall = (p, sel) => p.js(`(() => { const r = document.querySelector('${sel}').getBoundingClientRect(); return [r.width, r.height].join(); })()`);
  const row = await tall(fulano, '#chats .row');
  await mengana.type('como');
  await shows(fulano, 'list', 'typing...');
  assert.equal(await tall(fulano, '#chats .row'), row, 'the row stays as it was');
  await fulano.shot('t1-list');
  await mengana.tap('Send');
  await shows(fulano, 'list', 'como');
  step('the list says who is writing, and what they wrote when it comes');

  await fulano.tapRow('Mengana');
  await shows(fulano, 'bar', '~mengana');
  const bar = await tall(fulano, '.bar.chat');
  const inks = `(() => [...document.querySelector('.bar.chat .swap').children].map((c) => getComputedStyle(c).color).join('|'))()`;
  await mengana.type('a');
  await shows(fulano, 'bar', 'typing...');
  const [one, other] = (await fulano.js(inks)).split('|');
  assert.equal(one, other, 'of the same colour');
  assert.equal(await tall(fulano, '.bar.chat'), bar);
  await fulano.shot('t2-chat');
  const from = Date.now();
  await fulano.until(`${reads('bar')} === '~mengana'`).catch(() => fulano.until(`${reads('bar')} === '~mengana'`, 'it goes by itself'));
  assert.ok(Date.now() - from > 4500, 'not before');
  await fulano.until(`document.querySelector('.bar.chat .typed').textContent === ''`, 'nothing is left of it');
  step('in the chat it takes the place of the handle, and goes by itself if nothing comes');

  // Erasing it all is not writing.
  await wait(600);
  await mengana.type('');
  await wait(400);
  await shows(fulano, 'bar', '~mengana');

  await fulano.tap('Back');
  await fulano.tap('Settings');
  const is = (p, on) => p.until(`[...document.querySelectorAll('[role=switch]')].find((s) => s.textContent === 'Typing indicator')?.ariaChecked === '${on}'`, `the indicator is ${on}`);
  await is(fulano, true);
  await fulano.js(`[...document.querySelectorAll('[role=switch]')].find((s) => s.textContent === 'Typing indicator').scrollIntoView({ block: 'center' })`);
  await fulano.shot('t3-settings');
  await fulano.line('Typing indicator');
  await is(fulano, false);
  await fulano.tap('Back');
  await fulano.tapRow('Mengana');
  await fulano.type('no');
  await mengana.type('tampoco');
  await wait(700);
  await shows(fulano, 'bar', '~mengana');
  await shows(mengana, 'bar', '~fulano');
  await fulano.tap('Back');
  await fulano.tap('Settings');
  await is(fulano, false);      // it stays
  await fulano.line('Typing indicator');
  await is(fulano, true);
  await fulano.tap('Back');
  step('whoever turns it off neither says it nor sees it');

  await fulano.tap('Groups');
  await fulano.tap('New group');
  for (const name of ['mengana', 'zutano']) { const found = `[...document.querySelectorAll('#who .row')].find((r) => r.textContent.includes('~${name}'))`; await fulano.until(`!!${found}`, name); await fulano.js(`${found}.click()`); }
  await fulano.tap('Next');
  await fulano.sees('2 people');
  await fulano.js(`(() => { const f = [...document.querySelectorAll('.field')].find((f) => f.offsetParent); f.value = 'cine del jueves'; f.dispatchEvent(new Event('input')); })()`);
  await fulano.tap('Create');
  await fulano.until(`!!document.querySelector('.bar.chat .swap')`, 'the group');
  await mengana.tap('Back');
  for (const p of [mengana, zutano]) { await p.until(`/cine del jueves|Message requests/.test(document.body.innerText)`, 'the invitation'); if (!(await p.text()).includes('cine del jueves')) await p.js(`[...document.querySelectorAll('button')].find((b) => b.textContent.includes('Message requests')).click()`); const r = `[...document.querySelectorAll('.row')].find((r) => r.textContent.includes('cine del jueves'))`; await p.until(`!!${r}`); await p.js(`${r}.click()`); await p.tap('Join'); await p.until(`!!document.querySelector('.bar.chat .swap') && !document.querySelector('.foot').hidden`, 'inside'); }
  await fulano.sees('Zutano joined');
  await fulano.tap('Back');
  await fulano.tapRow('cine del jueves');
  await shows(fulano, 'bar', '3 members');
  await mengana.tap('Back');
  await mengana.tapRow('cine del jueves');
  await mengana.type('yo');
  await shows(fulano, 'bar', 'Mengana is typing...');
  await shows(zutano, 'bar', 'Mengana is typing...');
  await shows(mengana, 'bar', '3 members');
  await fulano.shot('t4-group');
  await zutano.type('y yo');
  await shows(fulano, 'bar', '2 people are typing...');
  await fulano.shot('t5-group-two');
  await mengana.tap('Send');
  await shows(fulano, 'bar', 'Zutano is typing...');
  step('in a group it says who, or how many');

  // On the narrowest phone, a long name is cut, and nothing goes over the button.
  await fulano.size(320, 568);
  await fulano.js(`(() => { const s = document.querySelector('.bar.chat .swap'); s.classList.add('on'); s.lastChild.firstChild.data = 'Someone With A Very Very Long Name is typing'; })()`);
  await wait(350);
  const [end, button] = await fulano.js(`[document.querySelector('.bar.chat .swap').getBoundingClientRect().right, document.querySelector('.bar.chat .end').getBoundingClientRect().left]`);
  assert.ok(end <= button, `${end} ${button}`);
  await fulano.shot('t6-narrow');
  step('a long name does not go over anything');
  noErrors();
});
