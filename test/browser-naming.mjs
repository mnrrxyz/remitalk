// Naming someone with ~, and /poke, on the screen, in a separate Chrome.
// node test/browser-naming.mjs    (CHROME to use another browser, SHOTS=folder for pictures; PORT for other ports)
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
  const field = `document.querySelector('.foot textarea')`;
  const told = (p, words) => p.until(`[...document.querySelectorAll('#talk .told')].some((t) => t.textContent === ${JSON.stringify(words)})`, words);
  const write = async (p, words) => { await p.js(`(() => { const f = ${field}; f.focus(); f.value = ${JSON.stringify(words)}; f.setSelectionRange(f.value.length, f.value.length); f.dispatchEvent(new Event('input')); })()`); await wait(60); };
  const list = (p) => p.js(`document.querySelector('.naming').hidden ? [] : [...document.querySelectorAll('.naming .row .handle')].map((x) => x.textContent)`);
  const value = (p) => p.js(`${field}.value`);
  const key = async (p, k) => { await p.js(`${field}.dispatchEvent(new KeyboardEvent('keydown', { key: '${k}', bubbles: true, cancelable: true }))`); await wait(60); };

  await find(fulano, 'Mengana');
  await fulano.until(`!document.querySelector('.foot').hidden`);
  await write(fulano, '/poke');
  await fulano.tap('Send');
  await told(fulano, 'You poked ~mengana');
  assert.equal(await value(fulano), '');
  await fulano.say('/poke');
  await told(fulano, 'You can poke ~mengana again in 24 h');
  await fulano.say('/poke ~fulano');
  await told(fulano, 'You can’t poke yourself');
  await fulano.say('/poke ~nadie');
  await told(fulano, '~nadie isn’t on RemiTalk');
  await write(fulano, '');
  await fulano.shot('n1-poke');
  assert.deepEqual(await fulano.said(), [], 'nothing was sent');
  await fulano.say('hola');
  await mengana.sees('hola');
  await mengana.tapRow('Fulano');
  await told(mengana, 'Fulano has poked you');
  assert.ok(!(await mengana.text()).includes('/poke'));
  step('/poke pokes the other one, says when it is too soon, and is never sent');

  await write(fulano, 'mirá ~zu');
  assert.deepEqual(await list(fulano), ['~zutano']);
  await key(fulano, 'Escape');
  assert.deepEqual(await list(fulano), []);
  await write(fulano, '');
  await write(fulano, 'mirá ~zu');
  await key(fulano, 'Enter');
  assert.equal(await value(fulano), 'mirá ~zutano ');
  await fulano.tap('Send');
  await mengana.until(`document.querySelector('.bubble .mention')?.textContent === '~zutano'`, 'the name');
  await mengana.js(`document.querySelector('.bubble .mention').click()`);
  await mengana.sees('hunting since this morning');
  await mengana.tap('Back');
  step('someone who is not there can be named, and the name leads to them');

  await fulano.tap('Back');
  await fulano.tap('Groups');
  await fulano.tap('New group');
  for (const name of ['mengana', 'zutano']) { const found = `[...document.querySelectorAll('#who .row')].find((r) => r.textContent.includes('~${name}'))`; await fulano.until(`!!${found}`, name); await fulano.js(`${found}.click()`); }
  await fulano.tap('Next');
  await fulano.sees('2 people');
  await fulano.js(`(() => { const f = [...document.querySelectorAll('.field')].find((f) => f.offsetParent); f.value = 'cine del jueves'; f.dispatchEvent(new Event('input')); })()`);
  await fulano.tap('Create');
  for (const p of [mengana, zutano]) {
    if (p === mengana) await p.tap('Back');
    await p.until(`/cine del jueves|Message requests/.test(document.body.innerText)`, 'the invitation');
    if (!(await p.text()).includes('cine del jueves')) await p.js(`[...document.querySelectorAll('button')].find((b) => b.textContent.includes('Message requests')).click()`);
    const r = `[...document.querySelectorAll('.row')].find((r) => r.textContent.includes('cine del jueves'))`;
    await p.until(`!!${r}`); await p.js(`${r}.click()`); await p.tap('Join'); await p.until(`!document.querySelector('.foot').hidden`, 'inside');
  }
  await fulano.sees('Zutano joined');

  await write(fulano, '/poke');
  await fulano.tap('Send');
  await wait(80);
  assert.equal(await value(fulano), '/poke ~');
  assert.deepEqual(await list(fulano), ['~mengana', '~zutano']);
  await fulano.shot('n2-poke-who');
  const inside = await fulano.js(`(() => { const [l, t] = ['.naming', '.talk'].map((s) => document.querySelector(s).getBoundingClientRect()); return l.top >= t.top && l.left >= 0 && l.right <= innerWidth; })()`);
  assert.ok(inside);
  await fulano.js(`document.querySelectorAll('.naming .row')[1].click()`);
  assert.equal(await value(fulano), '/poke ~zutano ');
  await fulano.tap('Send');
  await told(fulano, 'You poked ~zutano');
  await write(fulano, '/poke zu');
  assert.deepEqual(await list(fulano), ['~zutano']);      // without the sign
  await write(fulano, '');
  await zutano.say('buenas');
  await fulano.sees('buenas');
  await fulano.js(`[...document.querySelectorAll('.bubble')].find((b) => b.textContent === 'buenas').dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, clientX: 90, clientY: 300 }))`);
  await fulano.tap('Reply');
  await write(fulano, '/poke');
  await fulano.tap('Send');
  await told(fulano, 'You can poke ~zutano again in 24 h');
  await fulano.until(`document.querySelector('.answering').hidden`, 'nothing is being answered any more');
  assert.ok(!(await zutano.text()).includes('poke') && !(await mengana.text()).includes('poke'), 'the others do not see it');
  step('in a group it asks whom, or pokes whoever is answered, and nobody else sees it');

  await write(fulano, '~');
  assert.deepEqual(await list(fulano), ['~mengana', '~zutano']);
  await key(fulano, 'ArrowDown');
  await key(fulano, 'Tab');
  assert.equal(await value(fulano), '~zutano ');
  await write(fulano, '~zutano traés algo? ~mengana ya dijo que no, ~tachado~');
  await fulano.tap('Send');
  await zutano.until(`document.querySelector('.mention.me')?.textContent === '~zutano'`, 'named');
  await mengana.until(`document.querySelector('.mention.me')?.textContent === '~mengana'`, 'named');
  assert.equal(await zutano.js(`document.querySelectorAll('.mention').length`), 2);
  assert.equal(await zutano.js(`document.querySelector('.bubble s').textContent`), 'tachado');
  await zutano.shot('n3-named');
  await fulano.shot('n4-mine');
  step('in a group its people come first, and whoever is named sees it');
  noErrors(/429/);      // too soon to poke
});
