// Videos: what is read of them, what the message says, and what stays at the server.
// node --test test/video.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { brings, filesOf, isWhole, pack } from '../files.js';
import { planFor, readVideo, squeeze } from '../video.js';
import { world } from './helpers.mjs';

const calm = (ms = 40) => new Promise((ok) => setTimeout(ok, ms));
const clip = async (name) => new Blob([await readFile(new URL(name, import.meta.url))]);
const given = (name, run) => test(name, async () => { const w = await world({ watch: true }); try { await run(w); assert.deepEqual(w.errors, []); } finally { w.end(); } });

// A video as app.js sends it: the poster apart, and the message says where.
async function video(more = {}) {
  const poster = await pack(new Uint8Array([0xff, 0xd8, 0xff, 0xc0, 0, 11, 8, 0, 9, 0, 16, 1, 1, 0x11, 0, 0xff, 0xda, 0, 8, 1, 1, 0, 0, 63, 0, 1, 2, 3, 0xff, 0xd9]), { type: 'photo' });
  const { type, ...where } = poster.said;
  return { ...await pack(new Uint8Array(150_000).fill(7), { type: 'video', w: 720, h: 1280, seconds: 9.3, poster: where, ...more }), poster };
}

test('what a video is, is read from the file: its size, its length and its sound', async () => {
  const all = await readVideo(await clip('clip.mp4'));
  assert.deepEqual([all.video.w, all.video.h, all.video.turn, all.video.avc, all.seconds, !!all.sound, all.unheard], [1920, 1080, 0, true, 2, true, false]);
  const plan = planFor(all);
  assert.deepEqual([plan.w, plan.h, !!plan.asIs], [640, 360, false]);      // what had little to say does not need to be large
});

test('a video whose sound cannot be taken along is not made smaller: it goes as it is', async () => {
  const all = await readVideo(await clip('clip-pcm.mov'));
  assert.deepEqual([all.sound, all.unheard], [null, true]);
  await assert.rejects(squeeze(await clip('clip-pcm.mov')), /can’t be opened/);
});

test('what is not a video is not read', async () => {
  for (const bytes of [new Uint8Array(0), new Uint8Array(40), new TextEncoder().encode('hello there, not a video')]) await assert.rejects(readVideo(new Blob([bytes])), /can’t be opened/);
});

test('a video message says where its two files are, and nonsense is not one', async () => {
  const { said } = await video();
  assert.ok(brings(said) && isWhole(said));
  assert.deepEqual(filesOf(said), [said.file, said.poster.file]);
  for (const more of [{ w: 0 }, { w: 4000 }, { h: '100%' }, { seconds: -1 }, { seconds: 1e9 }, { seconds: '9' }, { poster: null }, { poster: 'x' }, { poster: { ...said.poster, file: '../x' } }, { poster: { ...said.poster, parts: 90 } }, { poster: { ...said.poster, key: 1 } }]) assert.ok(!isWhole({ ...said, ...more }), JSON.stringify(more));
});

given('a video arrives with its poster, the message stays small, and erasing it takes both from the server', async (w) => {
  const a = await w.join('fulano');
  const b = await w.join('mengana', a);
  await calm(80);
  const packed = await video();
  const shares = [];
  await a.sendFile(b.me.sub, packed, 'look', 'once-1', undefined, (share) => shares.push(share));
  await calm();
  const [{ id, content }] = (await b.history(a.me.sub)).messages;
  assert.deepEqual([content.type, content.w, content.h, content.seconds, content.text], ['video', 720, 1280, 9.3, 'look']);
  assert.equal((await b.file(content)).length, 150_000);
  assert.equal((await b.file({ type: 'photo', ...content.poster })).length, 30);
  assert.deepEqual([shares[0], shares.at(-1)], [0, 1]);
  const rows = () => w.hub.row('SELECT COUNT(DISTINCT file) AS n FROM files').n;
  assert.equal(rows(), 2);
  assert.ok(w.hub.row('SELECT length(data) AS n FROM boxes').n < 2100);      // no photo inside: its size says little
  await a.erase(b.me.sub, id);
  await calm();
  assert.equal(rows(), 0);
});

given('a message that says nonsense about its video is not one, and nothing is asked for it', async (w) => {
  const a = await w.join('fulano');
  const b = await w.join('mengana', a);
  await calm(80);
  const { said } = await video();
  for (const more of [{ poster: {} }, { w: 9999 }, { seconds: 0 }]) await a.queue(b.me.sub, { ...said, ...more, once: String(Math.random()) });
  await calm();
  assert.deepEqual([...new Set((await b.history(a.me.sub)).messages.map((m) => m.content.type))], ['nothing']);
});
