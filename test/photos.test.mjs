// Photos: what is taken off them, how they are locked, and what someone who cheats can do.
// node --test test/photos.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { sha256, toB64, utf8 } from '../bytes.js';
import { filesOf, isWhole, nameOf, ONE, pack as lock, packWith, unpack } from '../files.js';
import { bare, sizeOf } from '../photos.js';
import { world } from './helpers.mjs';

const calm = (ms = 40) => new Promise((ok) => setTimeout(ok, ms));
const given = (name, run, more) => test(name, async () => { const w = await world({ watch: true }); Object.assign(w.hub.env, more); try { await run(w); assert.deepEqual(w.errors, []); } finally { w.end(); } });
async function two(w) { const a = await w.join('fulano'); const b = await w.join('mengana', a); await calm(80); return [a, b]; }

// Something made like a JPEG. Nobody could see it, but its pieces are where they go.
const piece = (kind, ...body) => { const b = body.flatMap((x) => (typeof x === 'string' ? [...utf8(x)] : x)); return [0xff, kind, (b.length + 2) >> 8, (b.length + 2) & 255, ...b]; };
const frame = (w, h) => piece(0xc0, [8, h >> 8, h & 255, w >> 8, w & 255, 1, 1, 0x11, 0]);
const picture = (much = 200) => [...piece(0xda, [1, 1, 0, 0, 63, 0]), ...Array.from({ length: much }, (_, i) => (i * 7) % 255), 0xff, 0x00, 0x12, 0xff, 0xd3, 0x34];
const jpeg = ({ w = 640, h = 480, much, extra = [], after = [] } = {}) => new Uint8Array([0xff, 0xd8, ...extra, ...piece(0xdb, Array(65).fill(3)), ...frame(w, h), ...piece(0xc4, [0, ...Array(16).fill(0)]), ...picture(much), 0xff, 0xd9, ...after]);
const pack = async (photo) => lock(photo, { type: 'photo', ...sizeOf(photo) });
const has = (bytes, words) => Buffer.from(bytes).includes(words);

test('nothing but the picture stays: no place, date, phone, comments, small copies nor anything stuck at the end', () => {
  const secrets = [piece(0xe0, 'JFIF\0'), piece(0xe1, 'Exif\0\0GPS -34.6037 -58.3816 iPhone'), piece(0xe1, 'http://ns.adobe.com/xap/1.0/ xmp by mnrr'), piece(0xe2, 'ICC_PROFILE'), piece(0xed, 'Photoshop 3.0 caption'), piece(0xfe, 'a comment'), piece(0xef, 'a small copy')];
  const clean = jpeg();
  const dirty = jpeg({ extra: secrets.flat(), after: [...utf8('MotionPhoto_Data and a video')] });
  assert.ok(has(dirty, 'GPS') && has(dirty, 'MotionPhoto'));
  assert.deepEqual(bare(dirty), clean);
  assert.deepEqual(bare(clean), clean);
  // A piece in the middle of a photo that comes in several goes is found too.
  const [a, b] = [picture(30), picture(50)];
  const several = new Uint8Array([0xff, 0xd8, ...frame(10, 10), ...a, ...piece(0xe1, 'Exif GPS'), ...b, 0xff, 0xd9]);
  assert.deepEqual(bare(several), new Uint8Array([0xff, 0xd8, ...frame(10, 10), ...a, ...b, 0xff, 0xd9]));
  // How the colours are written stays, and only if it is that.
  const adobe = piece(0xee, 'Adobe', [0, 100, 0, 0, 0, 0, 1]);
  assert.deepEqual(bare(jpeg({ extra: adobe })), jpeg({ extra: adobe }));
  assert.deepEqual(bare(jpeg({ extra: piece(0xee, 'Adobe and something else') })), clean);
  assert.deepEqual(sizeOf(clean), { w: 640, h: 480 });
});

test('what is not a photo, is cut, or says it is enormous, is not one', () => {
  for (const bad of [new Uint8Array(), utf8('<svg onload=alert(1)>'), utf8('GIF89a....'), jpeg().slice(0, 40), jpeg().slice(0, -2), new Uint8Array([0xff, 0xd8, 0xff, 0xe1, 0, 0]), new Uint8Array([0xff, 0xd8, 0xff, 0xd9]), jpeg({ w: 60_000 }), jpeg({ h: 0 })]) assert.throws(() => sizeOf(bad), /not a photo/);
});

test('it opens as it was, and all its parts weigh the same', async () => {
  for (const much of [10, 98_000, 200_000]) {
    const photo = jpeg({ much });
    const { said, locked } = await pack(photo);
    assert.equal(said.parts, Math.ceil((photo.length + 4) / 98_304));
    assert.equal(new Set(locked.map((p) => p.length)).size, 1);
    assert.deepEqual(await unpack(said, async (i) => locked[i]), photo);
    await assert.rejects(unpack({ ...said, key: toB64(new Uint8Array(32)) }, async (i) => locked[i]), /can’t be opened/);
    if (said.parts > 1) await assert.rejects(unpack(said, async (i) => locked[said.parts - 1 - i]), /can’t be opened/);
  }
  await assert.rejects(pack(jpeg({ much: 10 * 2 ** 20 })), /too large/);
});

given('a photo arrives, says what was written with it, and goes from the server when it is deleted', async (w) => {
  const [a, b] = await two(w);
  const photo = jpeg({ much: 150_000 });
  const hi = await a.send(b.me.sub, 'look');
  const sent = await a.sendFile(b.me.sub, await pack(photo), 'the green one', 'x', hi.id);
  await calm();
  const [, got] = (await b.history(a.me.sub)).messages;
  assert.deepEqual([got.content.type, got.content.text, got.content.to, got.content.w, got.content.h], ['photo', 'the green one', hi.id, 640, 480]);
  assert.deepEqual(await b.file(got.content), photo);
  assert.equal((await b.chats())[0].unread, 2);
  const kept = () => [w.hub.row('SELECT COUNT(*) AS n FROM files').n, w.hub.row(`SELECT value FROM state WHERE name = 'files'`).value];
  assert.deepEqual(kept(), [2, 2 * 98_332]);
  await a.erase(b.me.sub, sent.id);
  assert.deepEqual(kept(), [0, 0]);
  await assert.rejects(b.file(got.content), { code: 'gone' });
  assert.equal((await b.history(a.me.sub)).messages.at(-1).deleted, true);
});

given('a photo goes with a small one, which comes by itself, and both go from the server when it is deleted', async (w) => {
  const [a, b] = await two(w);
  const [photo, little] = [jpeg({ much: 250_000 }), jpeg({ w: 64, h: 48, much: 900 })];
  const packed = await packWith(photo, { type: 'photo', ...sizeOf(photo) }, little);
  assert.deepEqual([packed.said.parts, packed.said.poster.parts, Object.keys(packed.said.poster).sort()], [3, 1, ['file', 'key', 'parts', 'sum']]);
  assert.ok(packed.said.key !== packed.said.poster.key);
  assert.deepEqual(filesOf(packed.said), [packed.said.file, packed.said.poster.file]);
  const sent = await a.sendFile(b.me.sub, packed, 'two of them', 'x');
  await calm();
  const { content } = (await b.history(a.me.sub)).messages[0];
  const taken = () => w.lines.flatMap((l) => l.said).filter((s) => s.up).map((s) => JSON.parse(s.text)).filter((s) => s.ask === 'take').length;
  assert.deepEqual(await b.file({ type: 'photo', ...content.poster }), little);
  assert.equal(taken(), 1, 'the small one comes without the other');
  assert.deepEqual(await b.file(content), photo);
  const heard = w.log.join('\n');
  for (const secret of [content.poster.key, content.poster.sum, 'poster']) assert.ok(!heard.includes(secret), secret);
  assert.equal(w.hub.row('SELECT COUNT(*) AS n FROM files').n, 4);
  await a.erase(b.me.sub, sent.id);
  assert.deepEqual([w.hub.row('SELECT COUNT(*) AS n FROM files').n, w.hub.row(`SELECT value FROM state WHERE name = 'files'`).value], [0, 0]);
});

test('a photo without a small one is still one, and with nonsense for one it is not', async () => {
  const { said } = await packWith(jpeg({ much: 200_000 }), { type: 'photo', w: 640, h: 480 }, jpeg());
  const { poster, ...before } = said;
  assert.ok(isWhole(said) && isWhole(before));
  for (const bad of [null, 'x', {}, { ...poster, file: '../x' }, { ...poster, key: 7 }, { ...poster, parts: 3 }, { ...poster, parts: 0 }]) assert.ok(!isWhole({ ...said, poster: bad }), JSON.stringify(bad));
  for (const [much, parts] of [[ONE, 1], [ONE + 1, 2]]) assert.equal((await lock(new Uint8Array(much))).said.parts, parts);
});

given('if the line falls halfway it goes on from there, and it is not sent twice', async (w) => {
  const [a, b] = await two(w);
  const packed = await pack(jpeg({ much: 250_000 }));
  const { receive } = w.hub;
  let puts = 0;
  w.hub.receive = function (socket, text) { if (JSON.parse(text).ask === 'put' && ++puts === 2) return socket.close(); return receive.call(w.hub, socket, text); };
  await assert.rejects(a.sendFile(b.me.sub, packed, '', 'once'), /No connection/);
  assert.equal(packed.sent, 1);
  await new Promise((ok) => a.addEventListener('line', ({ detail }) => { if (detail.up) ok(); }));
  await a.sendFile(b.me.sub, packed, '', 'once');
  await a.sendFile(b.me.sub, packed, '', 'once');
  await calm();
  assert.equal(puts, 4);
  assert.deepEqual((await b.history(a.me.sub)).messages.map((m) => m.content.type), ['photo']);
});

given('nobody can change a photo that was sent, take it away, nor put something else in its place', async (w) => {
  const [a, b] = await two(w);
  const photo = jpeg({ much: 100 });
  const packed = await pack(photo);
  await a.sendFile(b.me.sub, packed, '', 'x');
  await calm();
  const { content } = (await b.history(a.me.sub)).messages[0];
  const eraser = await sha256(await b.own.eraser(`file|${content.file}`));
  await assert.rejects(b.quiet('put', { file: content.file, part: 1, data: 'AAAA', eraser }), /taken/);
  await b.quiet('discard', { file: content.file, code: await b.own.eraser(`file|${content.file}`) });
  assert.deepEqual(await b.file(content), photo);
  assert.deepEqual([w.hub.row('SELECT COUNT(*) AS n FROM files').n, w.hub.row(`SELECT value FROM state WHERE name = 'files'`).value], [1, 98_332]);
  // Not even whoever sent it, who has the key: what it was goes in the message.
  await a.quiet('discard', { file: content.file, code: await a.own.eraser(`file|${content.file}`) });
  const other = await pack(jpeg({ much: 101 }));
  const swap = await crypto.subtle.importKey('raw', Uint8Array.from(Buffer.from(content.key, 'base64url')), 'AES-GCM', false, ['encrypt']);
  const inside = new Uint8Array(98_304); const second = jpeg({ much: 101 }); new DataView(inside.buffer).setUint32(0, second.length); inside.set(second, 4);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const data = toB64(new Uint8Array([...iv, ...new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: utf8(`remitalk/v1/file|${content.file}|0|1`) }, swap, inside))]));
  await a.quiet('put', { file: content.file, part: 0, data, eraser: await sha256(await a.own.eraser(`file|${content.file}`)) });
  await assert.rejects(b.file(content), /can’t be opened/);
  assert.ok(other.said.sum !== content.sum);
});

given('a message that says nonsense about its photo is not one, and nothing is asked for it', async (w) => {
  const [a, b] = await two(w);
  const { said } = await pack(jpeg());
  for (const more of [{ file: '../x' }, { key: 7 }, { sum: '' }, { parts: 0 }, { parts: 1e9 }, { w: -1 }, { h: '100%' }, { w: 1e6 }, { text: { a: 1 } }]) await a.queue(b.me.sub, { type: 'photo', ...said, ...more, once: String(Math.random()) });
  await calm();
  assert.deepEqual([...new Set((await b.history(a.me.sub)).messages.map((m) => m.content.type))], ['nothing']);
});

given('there is a limit for all of them, and messages still go when it is reached', async (w) => {
  const [a, b] = await two(w);
  await a.sendFile(b.me.sub, await pack(jpeg()), '', '1');
  await a.sendFile(b.me.sub, await pack(jpeg()), '', '2');
  await assert.rejects(a.sendFile(b.me.sub, await pack(jpeg()), '', '3'), { code: 'room' });
  await a.send(b.me.sub, 'still here');
  await calm();
  assert.deepEqual((await b.history(a.me.sub)).messages.map((m) => m.content.type), ['photo', 'photo', 'text']);
}, { room: 200_000 });

given('the server gets nothing of a photo that it can open or read, and only parts of one size', async (w) => {
  const [a, b] = await two(w);
  await a.sendFile(b.me.sub, await pack(jpeg({ much: 1000 })), 'MARKED WORDS', 'x');
  await calm();
  const { content } = (await b.history(a.me.sub)).messages[0];
  const heard = w.log.join('\n');
  for (const secret of ['MARKED WORDS', content.key, content.sum, 'photo']) assert.ok(!heard.includes(secret), secret);
  assert.deepEqual(Object.keys(w.hub.row('SELECT * FROM files')), ['file', 'part', 'data', 'eraser']);
  await b.file(content);
  // All of it on lines that did not say whose they are.
  const asks = (line) => line.said.filter((s) => s.up).map((s) => JSON.parse(s.text).ask);
  const carried = w.lines.map(asks).filter((all) => all.some((ask) => ['put', 'take', 'discard'].includes(ask)));
  assert.equal(carried.length, 2);
  for (const all of carried) for (const ask of ['login', 'enter', 'people', 'vault']) assert.ok(!all.includes(ask), ask);
  for (const bad of [{ file: 'x' }, { part: 107 }, { part: -1 }, { part: 0.5 }, { data: '' }, { data: 'A'.repeat(140_000) }, { eraser: 'x' }]) await assert.rejects(a.quiet('put', { file: 'A'.repeat(22), part: 0, data: 'AAAA', eraser: 'A'.repeat(43), ...bad }), /does not fit/);
});
