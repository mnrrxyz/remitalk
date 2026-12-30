// What was sent in a chat, seen together: photos and videos, files and links, in a separate Chrome.
// node test/browser-media.mjs    (CHROME to use another browser, SHOTS=folder for pictures; PORT for other ports)
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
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

  const profile = async (p) => { await p.js(`document.querySelector('.bar .who').click()`); await p.until(`!!document.querySelector('.portrait')`, 'the profile'); };
  const has = (p) => p.js(`[...document.querySelectorAll('.opt')].some((o) => o.textContent === 'Media and files')`);
  await profile(fulano);
  await fulano.sees('Safety code');
  assert.equal(await has(fulano), false, 'there is nothing to see of someone one never wrote to');
  await fulano.tap('Back');

  // `busy`: it weighs, and so it goes with a small one.
  const send = (p, files) => p.js(`(async () => {
    const pause = (ms) => new Promise((ok) => setTimeout(ok, ms)), until = async (yes) => { for (let i = 0; i < 400 && !yes(); i++) await pause(15); if (!yes()) throw new Error('it did not go'); };
    for (const [i, { text, busy, name, bytes }] of ${JSON.stringify(files)}.entries()) {
      if (busy !== undefined || bytes) {
        let file;
        if (bytes) file = new File([Uint8Array.from(atob(bytes), (c) => c.charCodeAt(0))], name, { type: name.endsWith('mp4') ? 'video/mp4' : 'application/pdf' });
        else {
          const c = Object.assign(document.createElement('canvas'), { width: 1200, height: 900 }), g = c.getContext('2d'), all = g.createImageData(1200, 900);
          for (let k = 0, n = i + 7; k < all.data.length; k++) { n = n * 16807 % 2147483647; all.data[k] = k % 4 === 3 ? 255 : 60 + i * 37 % 120 + (busy ? n % 70 : 0); }
          g.putImageData(all, 0, 0);
          file = new File([await new Promise((ok) => c.toBlob(ok, 'image/jpeg', .9))], 'a.jpg', { type: 'image/jpeg' });
        }
        const d = new DataTransfer(); d.items.add(file);
        const f = document.querySelector('input[type=file]'); f.files = d.files; f.dispatchEvent(new Event('change'));
        await until(() => document.querySelector('.answering:not([hidden])') && !document.querySelector('.send').disabled);
      }
      const box = document.querySelector('textarea.field'); box.value = text ?? ''; box.dispatchEvent(new Event('input'));
      document.querySelector('.send').click();
      await pause(30);
      await until(() => !document.querySelector('.sending'));
    }
  })()`);
  const clip = (await readFile(new URL('clip.mp4', import.meta.url))).toString('base64');
  await send(fulano, [{ text: 'before all of them' }, { busy: true, text: 'the first' }, { busy: false }, { text: 'see https://example.org/a/b?c=d and https://remilia.net/' }, { name: 'plan.pdf', bytes: btoa('x'.repeat(3000)) }, ...Array.from({ length: 30 }, (_, i) => ({ busy: i % 10 === 0 })), { name: 'clip.mp4', bytes: clip }, { busy: true, text: 'one with www.example.com in it' }]);
  await mengana.sees('Fulano');

  // From here on, everything Mengana's app asks for.
  await mengana.visit();
  await mengana.js(`(() => { window.out = []; const send = WebSocket.prototype.send; WebSocket.prototype.send = function (text) { out.push(JSON.parse(text)); return send.call(this, text); }; })()`);
  await mengana.tapRow('Fulano');
  const taken = () => mengana.js(`new Set(out.filter((o) => o.ask === 'take').map((o) => o.file)).size`);
  if (await mengana.js(`!!document.querySelector('.shut:not([hidden]) .btn.danger')`)) {
    await profile(mengana);
    await mengana.sees('Safety code');
    assert.equal(await has(mengana), false, 'nor of someone who was not let in');
    await mengana.tap('Back');
    await mengana.tap('Accept');
    await mengana.until(`!document.querySelector('.foot').hidden`, 'let in');
  }
  await wait(300);
  const before = await taken();
  await profile(mengana);
  await mengana.line('Media and files');
  const tiles = (p) => p.js(`document.querySelectorAll('.tile').length`);
  const ready = (p) => p.until(`(() => { const b = document.querySelector('.shelf'), r = b.getBoundingClientRect(); return b.querySelector('[role=status]').hidden && [...b.querySelectorAll('.tile')].filter((t) => { const q = t.getBoundingClientRect(); return q.bottom > r.top && q.top < r.bottom; }).every((t) => t.querySelector('img').naturalWidth); })()`, 'the photos in sight');
  await ready(mengana);
  assert.equal(await tiles(mengana), 34);
  assert.deepEqual(await mengana.js(`[...document.querySelectorAll('.tile')].slice(0, 2).map((t) => [t.ariaLabel, t.querySelector('img').naturalWidth])`), [['Open photo', 640], ['Open video', 640]], 'the small ones, the newest first');
  await wait(400);
  assert.ok(await taken() - before < 34, 'only those that are near were asked for');
  await mengana.shot('m1-media');
  // What is far away is let go.
  await mengana.js(`document.querySelector('.shelf').scrollTop = 1e6`);
  await ready(mengana);
  await wait(200);
  const far = await mengana.js(`[...document.querySelectorAll('.tile')].map((t) => !!t.querySelector('img').getAttribute('src'))`);
  assert.deepEqual([far.at(-1), far.length], [true, 34]);
  step('what was sent is seen together, small, and only what is near is brought');

  // One of them, the ones beside it, the chat and back.
  const now = (p) => p.js(`({ id: history.state.photo, about: document.querySelector('.about')?.textContent, wide: document.querySelectorAll('.slide')[1]?.querySelector('img')?.naturalWidth, scroll: document.querySelector('.shelf')?.scrollTop })`);
  await mengana.js(`[...document.querySelectorAll('.tile')].at(-1).click()`);
  await mengana.until(`document.querySelectorAll('.slide')[1]?.querySelector('img')?.naturalWidth === 1200`, 'the whole of it');
  const first = await now(mengana);
  assert.match(first.about, /the first$/);
  await mengana.shot('m2-photo');
  const swipe = async (p, from, to, y = [250, 250]) => { await p.touch('touchStart', { x: from, y: y[0] }); for (let i = 1; i <= 8; i++) { await p.touch('touchMove', { x: from + (to - from) * i / 8, y: y[0] + (y[1] - y[0]) * i / 8 }); await wait(16); } await p.touch('touchEnd'); await wait(320); };
  await swipe(mengana, 330, 60);
  assert.equal((await now(mengana)).id, first.id, 'there is nothing older');
  await swipe(mengana, 60, 330);
  await mengana.until(`history.state.photo !== ${JSON.stringify(first.id)}`, 'the next one');
  const second = await now(mengana);
  // Two in a row, without waiting for the first to get there.
  await mengana.js(`(() => { const go = (key) => document.querySelector('.among').dispatchEvent(new KeyboardEvent('keydown', { key })); go('ArrowLeft'); go('ArrowLeft'); go('ArrowRight'); go('ArrowRight'); })()`);
  assert.equal((await now(mengana)).id, second.id);
  await mengana.tap('Show in chat');
  await mengana.until(`document.querySelector('.said.shown')?.dataset.id === ${JSON.stringify(second.id)}`, 'its message');
  assert.equal(await mengana.js(`(() => { const r = document.querySelector('.said.shown').getBoundingClientRect(), t = document.querySelector('#talk').getBoundingClientRect(); return r.bottom > t.top && r.top < t.bottom; })()`), true);
  await mengana.tap('Back');
  await mengana.until(`!!document.querySelector('.among') && history.state.photo === ${JSON.stringify(second.id)}`, 'the same photo');
  await wait(200);
  await mengana.js(`history.back()`);
  await mengana.until(`!document.querySelector('.among') && !!document.querySelector('.shelf')`, 'the way back of the phone closes it, and nothing else');
  assert.ok(Math.abs((await now(mengana)).scroll - second.scroll) < 2, 'where it was');
  step('from a photo to the ones beside it, to its message, and back to the same place');

  // Closer with two fingers, where one finger moves it and does not go to the next. And down, it closes.
  await mengana.js(`[...document.querySelectorAll('.tile')].at(-3).click()`);
  await mengana.until(`!!document.querySelectorAll('.slide')[1]?.querySelector('img')?.naturalWidth`, 'open');
  const third = await now(mengana);
  await mengana.js(`(() => { const s = document.querySelector('.among'); const go = (type, id, x, y) => s.dispatchEvent(new PointerEvent(type, { bubbles: true, pointerId: id, pointerType: 'touch', clientX: x, clientY: y })); go('pointerdown', 1, 150, 400); go('pointerdown', 2, 250, 400); go('pointermove', 1, 100, 400); go('pointermove', 2, 300, 400); go('pointerup', 1, 100, 400); go('pointerup', 2, 300, 400); })()`);
  assert.match(await mengana.js(`document.querySelectorAll('.slide')[1].querySelector('img').style.transform`), /scale\(2\)/);
  await swipe(mengana, 300, 100);
  assert.equal((await now(mengana)).id, third.id, 'close to it, one finger moves it');
  await mengana.tap('Close');
  await mengana.until(`!document.querySelector('.among') && !history.state.step`, 'closed');
  await mengana.js(`[...document.querySelectorAll('.tile')].at(-3).click()`);
  await mengana.until(`!!document.querySelectorAll('.slide')[1]?.querySelector('img')?.naturalWidth`, 'open again');
  await swipe(mengana, 200, 205, [300, 520]);
  await mengana.until(`!document.querySelector('.among') && !history.state.step`, 'down, it closes');
  assert.equal(await mengana.js(`!!document.querySelector('.shelf')`), true);
  step('it comes closer with two fingers, and goes away by dragging it down');

  // Something comes while one is further down: what is seen does not move.
  await mengana.js(`document.querySelector('.shelf').scrollTop = 500`);
  await wait(150);
  const mark = () => mengana.js(`(() => { const b = document.querySelector('.shelf'), t = [...b.querySelectorAll('.tile')].find((x) => x.getBoundingClientRect().top > b.getBoundingClientRect().top + 60); window.kept ??= t; return Math.round(kept.getBoundingClientRect().top); })()`);
  const at = await mark();
  await send(fulano, [{ busy: false }, { busy: false }, { busy: false }]);
  await mengana.until(`document.querySelectorAll('.tile').length === 37`, 'the new ones');
  assert.ok(Math.abs(await mark() - at) <= 1, 'it stays where it is');
  // The one that is open is deleted: what was next to it takes its place.
  await mengana.js(`document.querySelector('.shelf').scrollTop = 0`);
  await wait(200);
  await mengana.js(`document.querySelector('.tile').click()`);
  await mengana.until(`!!document.querySelector('.among')`, 'the newest');
  const newest = await now(mengana);
  const next = await mengana.js(`document.querySelectorAll('.tile')[1].dataset.of`);
  await fulano.js(`(() => { const b = [...document.querySelectorAll('.said.mine .bubble')].at(-1); b.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 200, clientY: 300 })); })()`);
  await fulano.tap('Delete');
  await fulano.answer('Delete this message?', 'Delete');
  await mengana.until(`history.state.photo === ${JSON.stringify(next)}`, 'the next one');
  assert.notEqual(newest.id, next);
  assert.equal(await tiles(mengana), 36);
  await mengana.tap('Close');
  await mengana.until(`!document.querySelector('.among')`, 'closed');
  step('what comes does not move what is seen, and what is deleted goes, also while it is open');

  // A video plays where it is, and is kept.
  await mengana.js(`document.querySelector('.tile.clip').click()`);
  await mengana.until(`!!document.querySelector('.slide .roll')`, 'the video');
  await mengana.tap('Play');
  await mengana.until(`document.querySelector('.slide video')?.currentTime > 0`, 'it plays');
  await mengana.js(`(() => { window.names = []; HTMLAnchorElement.prototype.click = function () { names.push(this.download); }; })()`);
  await mengana.tap('Save');
  await mengana.until(`/^remitalk-\\d+\\.mp4$/.test(names[0])`, 'kept');
  await mengana.tap('Close');
  await mengana.until(`!document.querySelector('.among')`, 'closed');
  // Files and links.
  await mengana.tap('Files');
  assert.deepEqual(await mengana.js(`[...document.querySelectorAll('.kept')].map((r) => r.innerText.replace(/\\s+/g, ' '))`).then((all) => all.map((t) => /^pdf plan\.pdf 3 KB · Fulano \d\d:\d\d$/.test(t))), [true]);
  await mengana.tap('Save plan.pdf');
  await mengana.until(`names.at(-1) === 'plan.pdf'`, 'the file, kept');
  await mengana.shot('m3-files');
  await mengana.tap('Links');
  assert.deepEqual(await mengana.js(`[...document.querySelectorAll('.kept a')].map((a) => [a.href, a.rel])`), [['https://www.example.com/', 'noopener noreferrer'], ['https://example.org/a/b?c=d', 'noopener noreferrer'], ['https://remilia.net/', 'noopener noreferrer']]);
  await mengana.shot('m4-links');
  await mengana.js(`document.querySelectorAll('.there')[1].click()`);
  await mengana.until(`document.querySelector('.said.shown')?.textContent.startsWith('see https')`, 'the message with the link');
  await mengana.tap('Back');
  await mengana.until(`document.querySelector('[data-tab=links]')?.ariaSelected === 'true' && document.querySelectorAll('.kept').length === 3`, 'back in the same tab');
  step('videos play and are kept; files and links are in their tabs, and lead to their messages');

  // Without a line there is what there was, and it goes on when it is back.
  await mengana.visit();
  await mengana.tapRow('Fulano');
  await mengana.until(`document.querySelectorAll('#talk .said').length > 0`, 'the chat');
  await profile(mengana);
  await mengana.js(`(() => { window.wire = WebSocket; const { send } = WebSocket.prototype; WebSocket.prototype.send = function (text) { if (window.cut && JSON.parse(text).ask === 'take') return this.close(); return send.call(this, text); }; window.cut = true; })()`);
  await mengana.line('Media and files');
  await mengana.until(`document.querySelectorAll('.tile').length === 36`, 'all of them, in their places');
  await wait(500);
  await mengana.js(`window.cut = false`);
  await ready(mengana);
  assert.equal(await mengana.js(`document.querySelectorAll('.tile.none').length`), 0, 'none is said to be gone');
  // With a mouse and a large window.
  await mengana.size(1180, 760);
  await wait(300);
  await ready(mengana);
  await mengana.shot('m5-wide');
  step('without a connection it waits, and goes on by itself');
  noErrors();
});
