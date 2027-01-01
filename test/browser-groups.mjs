// Groups on the screen: four people, one of them a friend, in a separate Chrome.
// node test/browser-groups.mjs    (CHROME to use another browser, SHOTS=folder for pictures; PORT for other ports)
import assert from 'node:assert/strict';
import { noErrors, person, step, tell, wait } from './chrome.mjs';

await tell(async () => {
  const fulano = await person('fulano');
  await fulano.tap('Log in with RemiliaNET');
  await fulano.tap('Create passkey');
  await fulano.sees('No messages yet');
  await fulano.tap('Settings');
  await fulano.line('Requests');
  // One after the other: Chrome only makes a passkey in the window that is in front.
  const comes = async (name) => {
    let p = await person(name);
    await p.tap('Log in with RemiliaNET');
    await p.tap('Request access');
    await p.sees('REQUEST SENT');
    await fulano.sees(`~${name}`);
    await fulano.tap('Approve');
    // With other Chromes around, a window sometimes never gets to the front, and Chrome does not say so. Then, another one for the same person.
    for (let i = 0; ; i++) {
      await p.call('Page.bringToFront');
      await p.tap('Create passkey');
      try { await p.sees('No messages yet'); return p; } catch (error) { if (i === 4 || !(await p.text()).includes('Create passkey')) throw error; }
      await p.call('Page.close');
      p = await person(name, p);
    }
  };
  const [mengana, zutano, perengano] = [await comes('mengana'), await comes('zutano'), await comes('perengano')];
  await fulano.tap('Back'); await fulano.tap('Back');
  // What is on the screen: notes between brackets, and who said each thing.
  const chat = (p) => p.js(`[...document.querySelectorAll('#talk > :is(.told, .author, .said)')].map((e) => (e.matches('.told') ? '[' + e.textContent + ']' : e.matches('.author') ? e.textContent + ':' : (e.matches('.mine') ? '> ' : '< ') + e.textContent))`);
  const shows = (p, line) => p.until(`[...document.querySelectorAll('#talk > *')].some((e) => e.textContent === ${JSON.stringify(line)})`, line);
  const pick = (p, name) => p.until(`[...document.querySelectorAll('#who .row')].some((r) => r.textContent.includes('~${name}'))`, name).then(() => p.js(`[...document.querySelectorAll('#who .row')].find((r) => r.textContent.includes('~${name}')).click()`));
  const row = async (p, name) => { const found = `[...document.querySelectorAll('.scroll:not([hidden]) .row')].filter((r) => r.offsetParent).find((r) => r.textContent.includes(${JSON.stringify(name)}))`; await p.until(`!!${found}`, `row ${name}`); await p.js(`${found}.click()`); };
  const search = (p) => p.js(`document.querySelector('.finder input').focus()`);
  // Each with the title it is under, if it is not the first.
  const members = (p) => p.js(`[...document.querySelectorAll('.people')].flatMap((all) => [...(all.previousElementSibling.textContent === 'Members' ? [] : [all.previousElementSibling.textContent + ':']), ...[...all.querySelectorAll('.row:not(.add)')].map((r) => r.querySelector('.last').textContent + (r.querySelector('.state') ? ' ' + r.querySelector('.state').textContent : ''))])`);
  // As if they had tapped the notice of who added them. The app waits until it is looked at, and Chrome takes a window behind the others for hidden.
  const tapped = (p) => p.call('Emulation.setFocusEmulationEnabled', { enabled: true }).then(() => p.js(`(async () => { const { store } = await import('/store.js'); await store.set('tapped', { sub: 'added:00000000-0000-4000-8000-000000000000', at: Date.now() }); })()`));
  const counts = (p, many) => p.until(`document.querySelector('.bar .who .usual')?.textContent === '${many}'`, `${many}, in the bar`);
  const open = async (p) => { await p.js(`document.querySelector('.bar .who').click()`); await p.until(`!!document.querySelector('.people .row')`, 'the group'); };

  // Fulano and Mengana are friends.
  await search(fulano); await fulano.type('meng'); await row(fulano, 'Mengana');
  await fulano.until(`!!document.querySelector('.bar .who .chip')`); await fulano.js(`document.querySelector('.bar .who').click()`);
  await fulano.tap('Add friend');
  await fulano.sees('Requested');
  await search(mengana); await mengana.type('fula'); await row(mengana, 'Fulano');
  await mengana.until(`!!document.querySelector('.bar .who .chip')`);
  await mengana.js(`(() => { const now = Date.now; Date.now = () => now() + 11_000; document.querySelector('.bar .who').click(); })()`);      // it is not asked again before
  await mengana.tap('Accept request');
  await mengana.sees('Friends');
  await mengana.tap('Back'); await mengana.tap('Back'); await fulano.tap('Back'); await fulano.tap('Back');

  await fulano.tap('New chat');
  await fulano.tap('New group');
  await fulano.until(`document.querySelectorAll('#who .row').length > 1`, 'people to pick');
  const second = () => fulano.js(`Math.round([...document.querySelectorAll('#who .row')][1].getBoundingClientRect().top)`);
  const before = await second();
  await pick(fulano, 'mengana');
  await fulano.until(`!!document.querySelector('.chosen button')`, 'the one chosen');
  assert.equal(await second(), before, 'choosing someone does not move the others');
  await pick(fulano, 'zutano');
  await fulano.shot('70-pick');
  await fulano.tap('Next');
  const name = (p, words) => p.until(`!!document.querySelector('.form .field')`, 'the name').then(() => p.js(`(() => { const f = document.querySelector('.form .field'); f.value = ${JSON.stringify(words)}; f.dispatchEvent(new Event('input')); })()`));
  await name(fulano, '~films');
  await fulano.sees('Start the name with');
  assert.ok(await fulano.js(`[...document.querySelectorAll('button')].find((b) => b.textContent === 'Create').disabled`));
  await name(fulano, 'thursday films');
  // With a photo. It is really drawn: the page only lets in what its policy says.
  const drawn = (p, where) => p.until(`document.querySelector('${where}')?.naturalWidth === 320`, `the photo in ${where}`);
  await fulano.js(`(async () => { const c = Object.assign(document.createElement('canvas'), { width: 64, height: 64 }); const pen = c.getContext('2d'); pen.fillStyle = '#285aff'; pen.fillRect(0, 0, 64, 64); const files = new DataTransfer(); files.items.add(new File([await new Promise((ok) => c.toBlob(ok, 'image/jpeg'))], 'a.jpg', { type: 'image/jpeg' })); const i = document.querySelector('.form input[type=file]'); i.files = files.files; i.dispatchEvent(new Event('change')); })()`);
  await drawn(fulano, '.form .group-photo img');
  assert.ok(await fulano.js(`(() => { const [f, b] = ['.form .field', '.form .group-photo'].map((q) => document.querySelector(q).getBoundingClientRect()); const top = document.querySelector('.bar').getBoundingClientRect().bottom; return f.left >= 10 && innerWidth - f.right >= 10 && b.top - top >= 10; })()`), 'the form does not touch the edges');
  await fulano.shot('71-name');
  await fulano.js(`window.went = []; addEventListener('popstate', ({ state }) => window.went.push(state.name))`);
  await fulano.tap('Create');
  await tapped(mengana); await mengana.visit();      // the group opens by itself, as soon as it is there
  await drawn(fulano, '.bar .who img.face');
  await shows(fulano, 'You created the group');
  await shows(fulano, 'You added Mengana and Zutano');
  assert.ok(await fulano.js(`(() => { const n = document.querySelector('.bar .who .chip'); return n.scrollHeight <= n.clientHeight && n.clientHeight >= 20; })()`), 'the letters that go down are not cut in the bar');
  step('a group is made from New chat, with people and a name that cannot look like a handle');

  // From the group one goes back to the list, and not to the screens it was made in: with the arrow, and with the phone's own way back.
  // The list is not gone through on the way to the group: iPhone would keep a picture of the wrong screen for it, and show it while the finger goes back.
  assert.deepEqual(await fulano.js('window.went'), ['newchat']);
  // And further on there is nothing to go to.
  await fulano.js('history.forward()');
  await wait(300);
  assert.deepEqual(await fulano.js(`[history.state.name, !!document.querySelector('#talk'), !!document.querySelector('#who')]`), ['chat', true, false]);
  const listAgain = (p) => p.until(`history.state.name === 'list' && !document.querySelector('#who, #talk')`, 'the list');
  for (const goBack of [() => fulano.js('history.back()'), () => fulano.tap('Back')]) {
    await goBack();
    await listAgain(fulano);
    await row(fulano, 'thursday films');
    await shows(fulano, 'You created the group');
  }
  step('from a group that was just made, back is the list');

  await shows(mengana, 'Fulano added you and Zutano');
  await drawn(mengana, '.bar .who img.face');      // without going out and in again
  await zutano.line('Message requests', '1');
  await zutano.sees('~fulano added you');
  await row(zutano, 'thursday films');
  await zutano.sees('Join');
  await zutano.shot('72-invitation');
  await zutano.tap('Join');
  await shows(fulano, 'Zutano joined');
  await counts(fulano, '3 members');      // without going out and in again
  step('a friend is in at once, and someone else is asked');

  await fulano.say('who brings the projector?');
  await mengana.say('i do');
  await zutano.say('i bring popcorn');
  await shows(fulano, 'i bring popcorn');
  await wait(200);
  assert.deepEqual(await chat(fulano), ['[You created the group]', '[You added Mengana and Zutano]', '[Zutano joined]', '> who brings the projector?', 'Mengana~mengana:', '< i do', 'Zutano~zutano:', '< i bring popcorn']);
  await fulano.shot('73-chat');
  // A reaction of each, and whose they are.
  const react = (p, words, emoji) => p.js(`(async () => { const b = [...document.querySelectorAll('.bubble')].find((x) => x.textContent === ${JSON.stringify(words)}); b.dispatchEvent(new PointerEvent('contextmenu', { bubbles: true, cancelable: true, pointerType: 'mouse', clientX: 50, clientY: 300 })); await new Promise((r) => setTimeout(r, 80)); [...document.querySelectorAll('.strip button')].find((x) => x.textContent === ${JSON.stringify(emoji)}).click(); })()`);
  for (const p of [fulano, mengana]) await react(p, 'i bring popcorn', '🔥');
  // A chip says how many. A tap puts one's own and takes it back, and never opens anything.
  const chips = (p, is) => p.until(`[...document.querySelectorAll('.chips button')].map((b) => b.textContent + (b.ariaPressed === 'true' ? ' mine' : '')).join() === '${is}'`, is);
  await chips(zutano, '🔥2');
  const chip = async (p) => { await p.call('Page.bringToFront'); await p.js(`document.querySelector('.chips button').scrollIntoView({ block: 'center' })`); await wait(100); return p.js(`(() => { const r = document.querySelector('.chips button').getBoundingClientRect(); return { x: r.x + 12, y: r.y + r.height / 2 }; })()`); };
  const touched = async (p, ms = 40) => { const at = await chip(p); await p.touch('touchStart', at); await wait(ms); await p.touch('touchEnd'); };
  for (const what of ['Focus', 'Touch']) await zutano.call(`Emulation.set${what}EmulationEnabled`, { enabled: true });      // Chrome gives no fingers to a window behind the others
  await touched(zutano);
  await chips(fulano, '🔥3 mine'); await chips(zutano, '🔥3 mine');
  assert.equal(await zutano.js(`!!document.querySelector('dialog')`), false);
  await fulano.shot('73-reactions');
  await touched(zutano);
  await chips(fulano, '🔥2 mine'); await chips(zutano, '🔥2');
  // One that is painted again while the finger is on it is tapped all the same, and once. Chrome finds the new one by itself and iPhone does not:
  // that it is not lost there was seen in the simulator, and what this looks after is that it does not count twice.
  const spot = await chip(zutano);
  await zutano.js(`document.querySelector('.chips button').was = true`);
  await zutano.touch('touchStart', spot);
  await react(mengana, 'i do', '👍');
  await zutano.until(`!!document.querySelector('.chips button') && !document.querySelector('.chips button').was`, 'painted again');
  await zutano.touch('touchEnd');
  await chips(zutano, '👍,🔥3 mine');
  await react(mengana, 'i do', '👍');
  await chips(zutano, '🔥3 mine');
  await touched(zutano);
  await chips(fulano, '🔥2 mine'); await chips(zutano, '🔥2');
  // Whose they are: held, with a right click or from the menu. It changes nothing.
  const listed = async (p, how, who) => {
    await p.until(`document.querySelector('dialog h2')?.textContent === 'Reactions'`, how);
    await wait(150);
    assert.deepEqual(await p.js(`[...document.querySelectorAll('dialog .opt')].map((o) => o.tagName + o.textContent).sort()`), who.map((w) => `DIV${w}🔥`).sort(), how);
    await p.shot(`73-list-${how}`);
    await p.js(`document.querySelector('dialog').remove()`);
  };
  await touched(zutano, 600);
  await listed(zutano, 'held', ['Fulano', 'Mengana']);
  const at = await chip(fulano);
  for (const type of ['mousePressed', 'mouseReleased']) await fulano.mouse(type, at, 'right');
  await listed(fulano, 'right', ['You', 'Mengana']);
  await fulano.js(`[...document.querySelectorAll('.bubble')].find((x) => x.textContent === 'i bring popcorn').dispatchEvent(new PointerEvent('contextmenu', { bubbles: true, cancelable: true, pointerType: 'mouse', clientX: 50, clientY: 300 }))`);
  await fulano.until(`[...document.querySelectorAll('.menu button')].some((b) => b.textContent === 'Reactions2')`, 'Reactions, in the menu');
  await fulano.shot('73-menu');
  await fulano.js(`[...document.querySelectorAll('.menu button')].find((b) => b.textContent === 'Reactions2').click()`);
  await listed(fulano, 'menu', ['You', 'Mengana']);
  await chips(fulano, '🔥2 mine'); await chips(zutano, '🔥2');
  step('everyone sees who said what, and whose each reaction is; a tap reacts, and holding shows who');

  await open(fulano);
  assert.deepEqual(await members(fulano), ['~fulano Admin', '~mengana', '~zutano']);
  await fulano.shot('74-group');
  await fulano.tap('Add people');
  await pick(fulano, 'perengano');
  await fulano.tap('Add');
  await fulano.until(`document.querySelectorAll('.people .row:not(.add)').length === 4`, 'four people');
  assert.deepEqual(await members(fulano), ['~fulano Admin', '~mengana', '~zutano', 'Invited:', '~perengano']);
  assert.equal(await fulano.js(`document.querySelector('.portrait .handle').textContent`), '3 members');
  await fulano.shot('74-invited');
  await fulano.tap('Edit');
  await fulano.until(`!!document.querySelector('.form textarea')`, 'what it is about');
  assert.ok(await fulano.js(`(() => { const f = document.querySelector('.form textarea'); const had = [f.value, f.offsetHeight]; f.value = 'one line\\n'.repeat(7); f.dispatchEvent(new Event('input')); const fits = f.offsetHeight > had[1] && f.scrollHeight <= f.clientHeight; f.value = had[0]; f.dispatchEvent(new Event('input')); return fits && f.offsetHeight === had[1]; })()`), 'the field grows with what is written');
  await fulano.until(`document.querySelector('.form textarea')`, 'the form');
  await fulano.js(`(() => { const [n, b] = document.querySelectorAll('.form .field'); n.value = 'friday films'; b.value = 'One each week.'; for (const f of [n, b]) f.dispatchEvent(new Event('input')); })()`);
  await fulano.tap('Save');
  await fulano.sees('One each week.');
  await shows(mengana, 'Fulano named the group “friday films”');
  await mengana.until(`document.querySelector('.bar .who .chip').textContent === 'friday films'`, 'the new name on top');
  await tapped(perengano); await perengano.visit();      // the invitation opens by itself
  await perengano.sees('One each week.').catch(() => {});      // the invitation is to how it was then
  await perengano.tap('Join');
  await perengano.until(`document.querySelector('.bar .who .chip')?.textContent === 'friday films'`, 'in, with how it is now');
  await fulano.until(`document.querySelector('.portrait .handle').textContent === '4 members'`, 'four members, in the group that was open');
  assert.deepEqual(await members(fulano), ['~fulano Admin', '~mengana', '~perengano', '~zutano']);
  await counts(mengana, '4 members');
  step('the admin adds someone, and changes the name and what it is about');

  const friendship = (p, words) => p.until(`document.querySelector('dialog .friendship')?.textContent === '${words}'`, words);
  await open(mengana);
  await row(mengana, '~fulano');
  await friendship(mengana, 'FriendsPoke');
  await mengana.js(`document.querySelector('dialog').remove()`);
  await mengana.tap('Back');
  await row(fulano, '~zutano');
  await friendship(fulano, 'Add friendPoke');
  await fulano.tap('Poke');
  await friendship(fulano, 'Add friendPoked');
  await fulano.tap('Add friend');
  await friendship(fulano, 'RequestedPoked');
  await fulano.shot('74-someone');
  await fulano.js(`document.querySelector('dialog .whom').click()`);
  await fulano.sees('Safety code');
  assert.equal(await fulano.js(`document.querySelector('.friendship').textContent`), 'RequestedPoked');
  await fulano.tap('Back');
  await fulano.sees('Members');
  step('someone in the group is added and poked from there, and the arrow of their profile goes back to the group');

  await row(fulano, '~zutano');
  await fulano.tap('Remove from group');
  await fulano.answer('Remove Zutano?', 'Remove', '75-remove');
  await fulano.until(`document.querySelectorAll('.people .row:not(.add)').length === 3`, 'three people');
  await zutano.sees('You’re not in this group any more');
  await fulano.tap('Back');
  await fulano.say('without zutano');
  await shows(mengana, 'without zutano');
  assert.ok(!(await zutano.text()).includes('without zutano'));
  assert.equal(await zutano.js(`document.querySelector('.foot').hidden`), true);
  await zutano.shot('76-out');
  await open(zutano);
  await zutano.line('Delete chat');
  await zutano.answer('Delete this chat?', 'Delete');
  await zutano.sees('No messages yet');
  step('whoever is taken out sees it, reads nothing else, and can delete it');

  await open(fulano);
  await fulano.line('Leave group');
  await fulano.until(`document.querySelector('dialog h2')?.textContent === 'Who will be the admin?'`);
  await fulano.js(`[...document.querySelectorAll('dialog .opt')].find((o) => o.textContent === 'Mengana').click()`);
  await fulano.answer('Leave Mengana as the admin?', 'Leave', '77-leave');
  await shows(mengana, 'Fulano made you the admin');
  await shows(mengana, 'Fulano left');
  await open(mengana);
  assert.deepEqual(await members(mengana), ['~mengana Admin', '~perengano']);
  await mengana.tap('Back');
  await mengana.say('it is ours now');
  await shows(perengano, 'it is ours now');
  await fulano.tap('Back');
  await fulano.sees('You left this group');
  step('the admin leaves the place to someone, and the group goes on');

  // All of it after opening the app again, and on a wide window.
  for (const p of [mengana, perengano]) { await p.visit(); await row(p, 'friday films'); await shows(p, 'it is ours now'); }
  assert.deepEqual((await chat(mengana)).slice(-3), ['[Fulano made you the admin]', '[Fulano left]', '> it is ours now']);
  await mengana.size(1100, 760);
  await wait(200);
  await mengana.shot('78-wide');
  // The same from further in: with a chat open next to the list.
  await mengana.tap('New chat');
  await mengana.tap('New group');
  await pick(mengana, 'perengano');
  await mengana.tap('Next');
  await name(mengana, 'sunday films');
  await mengana.tap('Create');
  await shows(mengana, 'You created the group');
  await mengana.js('history.back()');
  await listAgain(mengana);
  await mengana.size(390, 780);
  assert.equal(await mengana.js(`document.documentElement.scrollWidth <= innerWidth`), true);
  step('it is all there after opening the app again');

  noErrors();
  step('no errors in the console');
});
