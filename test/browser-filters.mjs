// All, Unread and Groups, over the list of chats, in a separate Chrome.
// node test/browser-filters.mjs    (CHROME to use another browser, SHOTS=folder for pictures; PORT for other ports)
import assert from 'node:assert/strict';
import { noErrors, person, step, tell, wait } from './chrome.mjs';

await tell(async () => {
  const fulano = await person('fulano');
  await fulano.tap('Log in with RemiliaNET');
  await fulano.tap('Create passkey');
  await fulano.sees('No messages yet');
  const there = `!!document.querySelector('.sieve') && !document.querySelector('.sieve').hidden`;
  const names = () => fulano.js(`[...document.querySelectorAll('#chats .row .chip')].map((c) => c.textContent).sort()`);
  const pressed = () => fulano.js(`[...document.querySelectorAll('.sieve button')].filter((b) => b.ariaPressed === 'true').map((b) => b.textContent).join()`);
  const lists = (some, what) => fulano.until(`JSON.stringify([...document.querySelectorAll('#chats .row .chip')].map((c) => c.textContent).sort()) === ${JSON.stringify(JSON.stringify(some))}`, what);
  assert.ok(!(await fulano.js(there)), 'without chats there is nothing to choose from');
  await fulano.shot('s0-nothing');
  await fulano.js(`document.querySelector('.nothing button').click()`);
  await fulano.sees('No one here yet');
  await fulano.tap('Back');
  step('without chats there is one thing to do, and no filters');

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
  const others = [await comes('mengana'), await comes('zutano')];
  await fulano.tap('Back'); await fulano.tap('Back');
  const writes = async (p, words) => {
    if (!(await p.js(`!!document.querySelector('#talk')`))) { await p.js(`document.querySelector('.finder input').focus()`); await p.type('fula'); await p.tapRow('Fulano'); }
    await p.say(words);
  };
  for (const p of others) await writes(p, 'hola');
  await lists(['Mengana', 'Zutano'], 'the two who wrote');
  assert.ok(await fulano.js(there));
  assert.equal(await pressed(), 'All');
  await fulano.tap('Unread');
  assert.deepEqual([await pressed(), await names()], ['Unread', ['Mengana', 'Zutano']]);
  step('with chats there are filters, and it begins with all of them');

  await fulano.tap('Groups');
  await fulano.sees('No groups yet');
  await fulano.shot('s1-no-groups');
  const middle = await fulano.js(`(() => { const [all, a, b] = [document.querySelector('#chats'), document.querySelector('.nothing .face'), document.querySelector('.nothing .btn')].map((e) => e.getBoundingClientRect()); return { side: Math.round(b.x + b.width / 2 - all.x - all.width / 2), over: a.top - all.top, under: all.bottom - b.bottom, scrolls: document.querySelector('#chats').scrollHeight > document.querySelector('#chats').clientHeight }; })()`);
  assert.ok(middle.side === 0 && middle.over > 60 && middle.under > middle.over && !middle.scrolls, JSON.stringify(middle));
  await fulano.tap('New group');
  await fulano.until(`document.querySelectorAll('#who .row').length > 1`, 'people to pick');
  await fulano.tap('Back');
  await fulano.sees('No groups yet');
  assert.equal(await pressed(), 'Groups', 'whoever comes back finds it as it was');
  await fulano.tap('New group');
  await fulano.until(`document.querySelectorAll('#who .row').length > 1`, 'people to pick');
  await fulano.js(`[...document.querySelectorAll('#who .row')].find((r) => r.textContent.includes('~zutano')).click()`);
  await fulano.tap('Next');
  await fulano.until(`!!document.querySelector('.form .field')`, 'the name');
  await fulano.js(`(() => { const f = document.querySelector('.form .field'); f.value = 'thursday films'; f.dispatchEvent(new Event('input')); })()`);
  await fulano.tap('Create');
  await fulano.until(`!!document.querySelector('#talk')`, 'the group');
  await fulano.js('history.back()');      // the phone's own way back
  await lists(['thursday films'], 'only the group');
  await fulano.shot('s2-groups');
  const first = () => fulano.js(`(() => { const all = [...document.querySelectorAll('#chats .row')]; return [all.length, all[0].textContent, all[0].matches('.add')]; })()`);
  assert.deepEqual(await first(), [2, 'New group', true]);
  await fulano.js(`document.querySelector('#chats .row.add').click()`);
  await fulano.until(`document.querySelectorAll('#who .row').length > 1 && !document.querySelector('.chosen button')`, 'people to pick');
  await fulano.tap('Back');
  assert.equal(await pressed(), 'Groups');
  await fulano.js(`(() => { const f = document.querySelector('.finder input'); f.focus(); f.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' })); })()`);
  await fulano.until(`document.querySelector('.bar .who')?.textContent.includes('thursday films')`, 'Enter opens the first chat, and not a new group');
  await fulano.tap('Back');
  await fulano.tap('All');
  assert.ok(!(await fulano.js(`!!document.querySelector('#chats .row.add')`)), 'only in Groups');
  step('Groups has the groups, and when there are none, the way to make one');

  // The list and the chat side by side: what is being read stays.
  await fulano.size(1100, 780);
  await fulano.tap('Unread');
  await lists(['Mengana', 'Zutano'], 'the unread ones');
  await fulano.tapRow('Mengana');
  await fulano.until(`document.querySelectorAll('#chats .num').length === 1`, 'one of them is read');
  assert.deepEqual(await names(), ['Mengana', 'Zutano'], 'the one that is open stays');
  await fulano.shot('s3-wide');
  await fulano.tapRow('Zutano');
  await lists(['Zutano'], 'the one from before goes');
  await fulano.tap('Unread');
  await fulano.sees('No unread messages');
  assert.equal(await fulano.js(`document.querySelectorAll('.nothing button').length`), 0);
  await fulano.shot('s4-wide-no-unread');
  await fulano.tap('All');
  await lists(['Mengana', 'Zutano', 'thursday films'], 'everything');
  step('the chat that is open does not go from the list while it is read');

  // On a phone: what arrives comes in, and what was read is not there when one is back.
  await fulano.js(`window.before = document.querySelector('#chats')`);
  await fulano.size(390, 780);
  await fulano.until(`document.querySelector('#chats') !== window.before`, 'painted again for the new width');      // it comes a little later, and is not what is looked at here
  await fulano.tap('Back');
  await fulano.tap('Unread');
  await fulano.sees('No unread messages');
  await fulano.js(`window.same = document.querySelector('[data-show="all"]')`);
  await writes(others[0], 'otra cosa');
  await lists(['Mengana'], 'the new one');
  assert.ok(await fulano.js(`window.same === document.querySelector('[data-show="all"]')`), 'a finger on a filter does not lose it when something arrives');
  await fulano.tapRow('Mengana');
  await wait(400);
  await fulano.tap('Back');
  await fulano.sees('No unread messages');
  step('on a phone, what was read is gone from Unread');

  // Looking for something looks everywhere.
  await fulano.js(`document.querySelector('.finder input').focus()`);
  assert.ok(await fulano.js(there), 'nothing moves until something is written');
  await fulano.type('thur');
  await lists(['thursday films'], 'found');
  assert.ok(!(await fulano.js(there)));
  await fulano.tap('Clear');
  await fulano.sees('No unread messages');
  assert.equal(await pressed(), 'Unread');
  await fulano.call('Page.reload');
  await fulano.sees('thursday films');
  assert.equal(await pressed(), 'All');
  await fulano.shot('s5-all');
  step('Search looks in all of them, and the app always opens with all');
  noErrors();
});
