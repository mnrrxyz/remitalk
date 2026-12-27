// Voices and files: what is taken off a recording, how it is drawn, and names that are not what they look like.
// node --test test/voice.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { isWhole, LARGEST, nameOf, pack, unpack } from '../files.js';
import { isWebm, soundOnly, spoken, waveOf } from '../voice.js';
import { world } from './helpers.mjs';

const calm = (ms = 40) => new Promise((ok) => setTimeout(ok, ms));
const given = (name, run) => test(name, async () => { const w = await world({ watch: true }); try { await run(w); assert.deepEqual(w.errors, []); } finally { w.end(); } });
const text = (s) => [...Buffer.from(s, 'latin1')];
const box = (kind, ...body) => { const b = body.flat(); const n = b.length + 8; return [n >> 24 & 255, n >> 16 & 255, n >> 8 & 255, n & 255, ...text(kind), ...b]; };

test('a recording does not say when it was made nor with what', () => {
  const when = [0xe3, 0x9a, 0x11, 0x22];
  const file = (date, made) => new Uint8Array([
    ...box('ftyp', text('iso5')), ...box('moov', box('mvhd', [0, 0, 0, 0], date, date, [0, 0, 3, 232, 0, 0, 0, 9]), box('trak', box('tkhd', [0, 0, 0, 7], date, date, [0, 0, 0, 1]), box('mdia', box('mdhd', [1, 0, 0, 0], date, date, date, date, [0, 0, 172, 68]))), box('udta', made)),
    ...box('moof', box('traf', [1, 2, 3])), ...box('mdat', text('the sound, with udta in it')), ...box('uuid', made)]);
  const clean = soundOnly(file(when, text('Marked iPhone 17')));
  assert.equal(Buffer.from(clean).includes('Marked'), false);
  const same = Buffer.from(file([0, 0, 0, 0], Array(16).fill(0))).toString('latin1').replaceAll('udta\0', 'free\0').replaceAll('uuid\0', 'free\0');
  assert.equal(Buffer.from(clean).toString('latin1'), same);      // and nothing else changed
  const web = (a, b, date) => new Uint8Array([0x1a, 0x45, 0xdf, 0xa3, 0x80, 0x15, 0x49, 0xa9, 0x66, 0xa0, 0x4d, 0x80, 0x86, ...text(a), 0x57, 0x41, 0x86, ...text(b), 0x44, 0x61, 0x88, ...date, 0x1f, 0x43, 0xb6, 0x75, ...text('sound'), 0x4d, 0x80, 0x82, 7, 7]);
  assert.deepEqual(soundOnly(web('Chrome', 'Marked', [1, 2, 3, 4, 5, 6, 7, 8])), web('      ', '      ', Array(8).fill(0)));
  assert.equal(isWebm(web('Chrome', 'Marked', Array(8).fill(1))), true);
  for (const odd of [[], [0, 0, 0, 0, 1], text('nonsense that is not a file'), [0xff, 0xff, 0xff, 0xff, ...text('moov')]]) assert.equal(soundOnly(new Uint8Array(odd)).length, odd.length);
});

test('it is drawn in a few bars, whatever it lasts, and its time reads well', () => {
  for (const many of [0, 1, 7, 40, 5000]) { const wave = waveOf(Array.from({ length: many }, (_, i) => (i % 10) / 10)); assert.equal(wave.length, 40); assert.ok(wave.every((n) => Number.isInteger(n) && n >= 0 && n < 32), `${many}`); }
  assert.deepEqual(waveOf([0, 0.5, 1], 3), [0, 16, 31]);
  assert.ok(Math.max(...waveOf(Array(50).fill(0.001))) < 3);      // silence is not made loud
  assert.deepEqual([0.4, 7, 59.6, 61, 754].map(spoken), ['0:00', '0:07', '1:00', '1:01', '12:34']);
});

test('the name of a file is what it looks like', () => {
  for (const [name, seen] of [['report.pdf', 'report.pdf'], ['../../etc/passwd', 'passwd'], ['C:\\\\x\\\\a.doc', 'a.doc'], ['photo\u202egnp.exe', 'photognp.exe'], ['a\u0000b\n c.txt', 'ab c.txt'], ['  ', 'file'], ['...', 'file'], ['.hidden', 'hidden'], ['ñandú 你好.txt', 'ñandú 你好.txt']]) assert.equal(nameOf(name), seen);
  const long = nameOf(`${'🪲'.repeat(300)}.torrent`);
  assert.ok(long.endsWith('…🪲.torrent'.slice(1)) || long.endsWith('….torrent'), long);
  assert.equal(nameOf(long), long);
});

given('a voice and a file arrive as they were sent, and what they say of themselves has to make sense', async (w) => {
  const a = await w.join('fulano');
  const b = await w.join('mengana', a);
  await calm(80);
  const bytes = crypto.getRandomValues(new Uint8Array(60_000));
  const large = new Uint8Array(LARGEST).fill(7);
  const shares = [];
  await a.sendFile(b.me.sub, await pack(bytes, { type: 'voice', seconds: 7.2, wave: waveOf([0.1, 0.9]) }), '', 'v');
  await a.sendFile(b.me.sub, await pack(large, { type: 'file', name: 'large.bin', size: LARGEST }), 'here', 'f', undefined, (share) => shares.push(share));
  await calm();
  const [voice, file] = (await b.history(a.me.sub)).messages.map((m) => m.content);
  assert.deepEqual([voice.type, voice.seconds, voice.wave.length, file.type, file.name, file.size, file.text], ['voice', 7.2, 40, 'file', 'large.bin', LARGEST, 'here']);
  assert.deepEqual(await b.file(voice), bytes);
  const came = [];
  assert.deepEqual(await b.file(file, (share) => came.push(share)), large);
  for (const list of [shares, came]) assert.ok(list.length > 100 && list.every((x, i) => !i || x >= list[i - 1]) && list.at(-1) > 0.98);
  await assert.rejects(pack(new Uint8Array(LARGEST + 1), {}), /too large/);
  for (const bad of [{ ...file, name: '../a' }, { ...file, name: 'a\u202eb' }, { ...file, name: 7 }, { ...file, size: 0 }, { ...file, size: LARGEST + 1 }, { ...voice, seconds: 'x' }, { ...voice, seconds: Infinity }, { ...voice, wave: [] }, { ...voice, wave: [99] }, { ...voice, wave: 'abc' }, { ...voice, wave: Array(65).fill(1) }, { ...voice, parts: 108 }]) assert.equal(isWhole(bad), false, JSON.stringify(bad).slice(0, 80));
  await assert.rejects(unpack({ ...voice, sum: file.sum }, async (part) => (await b.quiet('take', { file: voice.file, part })).data), /can’t be opened/);
});
