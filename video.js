// Videos. They are made smaller before they go: a phone records some 15 MB for each 10 seconds. The picture is decoded, drawn smaller and
// encoded again; the sound goes as it was. One that is small already goes with the picture it had. Either way the file is written here, so it
// says nothing else: no place, no date, no phone.

import { must } from './bytes.js';

const LARGEST = 10 * 2 ** 20;
export const LONGEST = 180;      // seconds
const STILL = 10_000;
const no = () => { throw new Error('This video can’t be opened.'); };
const wait = (ms) => new Promise((ok) => setTimeout(ok, ms));
export const canSqueeze = () => ['VideoDecoder', 'VideoEncoder', 'VideoFrame', 'EncodedVideoChunk'].every((name) => name in globalThis);

// --- reading. An mp4, or a mov, is boxes inside boxes: size, name, and what they hold.
const nameAt = (bytes, at) => String.fromCharCode(bytes[at], bytes[at + 1], bytes[at + 2], bytes[at + 3]);
const see = (bytes) => new DataView(bytes.buffer, bytes.byteOffset, bytes.length);
function boxes(bytes, from = 0) {
  const [view, all] = [see(bytes), []];
  for (let at = from; at + 8 <= bytes.length;) {
    let [size, head] = [view.getUint32(at), 8];
    if (size === 1 && at + 16 <= bytes.length) { size = Number(view.getBigUint64(at + 8)); head = 16; } else if (size === 0) size = bytes.length - at;
    if (size < head || at + size > bytes.length) break;
    all.push({ kind: nameAt(bytes, at + 4), data: bytes.subarray(at + head, at + size) });
    at += size;
  }
  return all;
}
const find = (bytes, ...path) => path.reduce((inside, kind) => inside && boxes(inside).find((b) => b.kind === kind)?.data, bytes);
// The index of the file, which may be at the beginning or at the end. Only that is brought: a video can be larger than what a phone can hold.
async function indexOf(file) {
  for (let at = 0; at + 8 <= file.size;) {
    const head = new Uint8Array(await file.slice(at, at + 16).arrayBuffer());
    let size = see(head).getUint32(0);
    if (size === 1) size = Number(see(head).getBigUint64(8)); else if (size === 0) size = file.size - at;
    if (size < 8) no();
    if (nameAt(head, 4) === 'moov') { must(size < 64 * 2 ** 20, 'This video can’t be opened.'); return new Uint8Array(await file.slice(at + (see(head).getUint32(0) === 1 ? 16 : 8), at + size).arrayBuffer()); }
    at += size;
  }
  return no();
}
// Tables of numbers: after 4 bytes of version and 4 that say how many.
function table(data, each, from = 4) {
  if (!data) return [];
  const view = see(data);
  return Array.from({ length: Math.min(view.getUint32(from), Math.floor((data.length - from - 4) / (4 * each))) }, (_, i) => Array.from({ length: each }, (_, j) => view.getUint32(from + 4 + 4 * (i * each + j))));
}
function samplesOf(stbl) {
  const sizes = find(stbl, 'stsz');
  const same = see(sizes).getUint32(4);
  const count = see(sizes).getUint32(8);
  const [big, chunks] = [find(stbl, 'co64'), table(find(stbl, 'stco'), 1).map(([at]) => at)];
  if (big) for (const [high, low] of table(big, 2)) chunks.push(high * 2 ** 32 + low);
  const runs = table(find(stbl, 'stsc'), 3);
  const samples = [];
  let run = 0;
  for (let chunk = 0; chunk < chunks.length && samples.length < count; chunk++) {
    while (runs[run + 1] && runs[run + 1][0] <= chunk + 1) run++;
    for (let i = 0, at = chunks[chunk]; i < (runs[run]?.[1] ?? 0) && samples.length < count; i++) {
      const size = same || see(sizes).getUint32(12 + 4 * samples.length);
      samples.push({ at, size, key: true });
      at += size;
    }
  }
  let [i, time] = [0, 0];
  for (const [n, long] of table(find(stbl, 'stts'), 2)) for (let k = 0; k < n && i < samples.length; k++, i++) { Object.assign(samples[i], { dts: time, pts: time, long }); time += long; }
  i = 0;
  for (const [n, later] of table(find(stbl, 'ctts'), 2)) for (let k = 0; k < n && i < samples.length; k++, i++) samples[i].pts += later | 0;
  const keys = find(stbl, 'stss');
  if (keys) { for (const s of samples) s.key = false; for (const [n] of table(keys, 1)) if (samples[n - 1]) samples[n - 1].key = true; }
  return samples.filter((s) => s.dts !== undefined);
}
const hex = (n) => n.toString(16).padStart(2, '0');
function nameOfHevc(c) {
  const flips = [...Array(32)].reduce((sum, _, i) => sum + (see(c).getUint32(2) >>> i & 1) * 2 ** (31 - i), 0);
  let limits = [...c.subarray(6, 12)];
  while (limits.length && !limits.at(-1)) limits.pop();
  return ['hvc1', `${['', 'A', 'B', 'C'][c[1] >> 6]}${c[1] & 31}`, flips.toString(16).toUpperCase(), `${c[1] >> 5 & 1 ? 'H' : 'L'}${c[12]}`, ...limits.map((n) => n.toString(16).toUpperCase())].join('.');
}
// What decodes the sound is in a box that may be inside others: Apple puts it deeper.
function deep(data, kind) {
  for (let at = 4; at + 4 <= data.length; at++) if (nameAt(data, at) === kind) { const size = see(data).getUint32(at - 4); if (size >= 8 && at - 4 + size <= data.length) return data.subarray(at + 4, at - 4 + size); }
  return null;
}
export async function readVideo(file) {
  const moov = await indexOf(file).catch(no);
  const inAll = see(find(moov, 'mvhd') ?? no());
  const clock = inAll.getUint32(inAll.getUint8(0) === 1 ? 20 : 12);
  const tracks = [];
  let heard = false;      // whether there is something to hear, of any kind
  for (const { kind, data: trak } of boxes(moov)) {
    if (kind !== 'trak') continue;
    const [head, hdlr, mdhd, stbl] = [find(trak, 'tkhd'), find(trak, 'mdia', 'hdlr'), find(trak, 'mdia', 'mdhd'), find(trak, 'mdia', 'minf', 'stbl')];
    if (![head, hdlr, mdhd, stbl].every(Boolean)) continue;
    const entry = boxes(find(stbl, 'stsd') ?? no(), 8)[0];
    if (!entry) continue;
    heard ||= nameAt(hdlr, 8) === 'soun';
    const scale = see(mdhd).getUint32(mdhd[0] === 1 ? 20 : 12);
    const track = { is: nameAt(hdlr, 8), codec: entry.kind, scale, start: 0, delay: 0, end: Infinity, samples: samplesOf(stbl) };
    // Where it begins and ends: a video that was cut may keep what was cut, and only say so.
    const edits = find(trak, 'edts', 'elst');
    if (edits) {
      const [view, v1] = [see(edits), edits[0] === 1];
      const all = Array.from({ length: view.getUint32(4) }, (_, i) => (v1 ? [Number(view.getBigUint64(8 + i * 20)), Number(view.getBigInt64(16 + i * 20))] : [view.getUint32(8 + i * 12), view.getInt32(12 + i * 12)]));
      if (all[0]?.[1] === -1) track.delay = all.shift()[0] / clock;
      if (all[0]) { track.start = all[0][1] / scale; if (all[0][0]) track.end = all[0][0] / clock; }
    }
    if (track.is === 'vide' && !tracks.some((t) => t.is === 'vide')) {
      const inside = boxes(entry.data, 78);
      const [avc, hevc] = ['avcC', 'hvcC'].map((name) => inside.find((b) => b.kind === name)?.data);
      Object.assign(track, { avc: !!avc, looks: inside.filter((b) => ['colr', 'pasp'].includes(b.kind)), w: see(entry.data).getUint16(24), h: see(entry.data).getUint16(26), about: avc ?? hevc, name: avc ? `avc1.${hex(avc[1])}${hex(avc[2])}${hex(avc[3])}` : hevc && nameOfHevc(hevc) });
      const m = head.length - 44;      // the matrix: only quarter turns
      const [a, b] = [see(head).getInt32(m), see(head).getInt32(m + 4)];
      track.turn = b > 0 ? 90 : b < 0 ? 270 : a < 0 ? 180 : 0;
      tracks.push(track);
    } else if (track.is === 'soun' && entry.kind === 'mp4a' && !tracks.some((t) => t.is === 'soun')) {
      const esds = deep(entry.data, 'esds');
      if (esds) tracks.push(Object.assign(track, { esds, channels: Math.min(2, see(entry.data).getUint16(16)) || 2 }));
    }
  }
  const [video, sound] = ['vide', 'soun'].map((is) => tracks.find((t) => t.is === is));
  if (!video?.about || !video.samples.length || !video.w || !video.h) no();
  const last = video.samples.reduce((most, s) => Math.max(most, (s.pts + s.long) / video.scale), 0);
  return { video, unheard: !sound && heard, sound: sound?.samples.length ? sound : null, seconds: Math.min(video.end, last - video.start), size: file.size };
}
// The samples, read in large pieces.
function reader(file) {
  let [from, held] = [0, new Uint8Array(0)];
  return async ({ at, size }) => {
    if (at < from || at + size > from + held.length) { held = new Uint8Array(await file.slice(at, at + Math.max(size, 4 * 2 ** 20)).arrayBuffer()); from = at; }
    if (at - from + size > held.length) no();
    return held.slice(at - from, at - from + size);
  };
}

// --- writing
const cat = (parts) => { const all = new Uint8Array(parts.reduce((sum, p) => sum + p.length, 0)); parts.reduce((at, p) => { all.set(p, at); return at + p.length; }, 0); return all; };
const u = (bytes, ...numbers) => { const all = new Uint8Array(bytes * numbers.length); numbers.forEach((n, i) => { for (let k = 0; k < bytes; k++) all[i * bytes + k] = Math.floor(n / 2 ** (8 * (bytes - 1 - k))) & 255; }); return all; };
const letters = (s) => Uint8Array.from(s, (c) => c.charCodeAt(0));
const box = (kind, ...parts) => { const all = cat(parts); return cat([u(4, all.length + 8), letters(kind), all]); };
const full = (kind, flags, ...parts) => box(kind, u(4, flags), ...parts);
const runsOf = (list) => { const runs = []; for (const n of list) if (runs.at(-1)?.[1] === n) runs.at(-1)[0]++; else runs.push([1, n]); return runs; };
const PLAIN = [0x10000, 0, 0, 0, 0x10000, 0, 0, 0, 0x40000000];
const ONE = 0x10000, LESS = 0xffff0000;
const TURNED = { 0: () => PLAIN, 90: (w, h) => [0, ONE, 0, LESS, 0, 0, h * ONE, 0, 0x40000000], 180: (w, h) => [LESS, 0, 0, 0, LESS, 0, w * ONE, h * ONE, 0x40000000], 270: (w) => [0, LESS, 0, ONE, 0, 0, 0, w * ONE, 0x40000000] };
const CLOCK = 90_000;
// tracks: { scale, entry, head, w, h, samples: [{ data, long, later, key }], skip }. `skip`: how much of the beginning is not shown.
function write(tracks) {
  const long = (t) => t.samples.reduce((sum, s) => sum + s.long, 0);
  // Picture and sound take turns, half a second each, so that it can begin before all of it is there.
  const turns = [];
  for (const t of tracks) { let [now, chunk] = [0, null]; t.chunks = []; for (const s of t.samples) { const half = Math.floor(now / t.scale * 2); if (chunk?.half !== half) { chunk = { half, samples: [], order: half + (t.w ? 0 : .5) }; t.chunks.push(chunk); turns.push(chunk); } chunk.samples.push(s); now += s.long; } }
  turns.sort((a, b) => a.order - b.order);
  const all = turns.flatMap((c) => c.samples.map((s) => s.data));
  const index = (start) => {
    let at = start;
    for (const c of turns) { c.at = at; at += c.samples.reduce((sum, s) => sum + s.data.length, 0); }
    const total = Math.max(...tracks.map((t) => Math.round((long(t) - t.skip) / t.scale * CLOCK)));
    return box('moov', full('mvhd', 0, u(4, 0, 0, CLOCK, total, 0x10000), u(2, 0x100, 0), u(4, 0, 0, ...PLAIN, 0, 0, 0, 0, 0, 0, tracks.length + 1)), ...tracks.map((t, i) => {
      const shown = Math.round((long(t) - t.skip) / t.scale * CLOCK);
      const later = t.samples.some((s) => s.later);
      return box('trak', full('tkhd', 3, u(4, 0, 0, i + 1, 0, shown, 0, 0), u(2, 0, 0, t.w ? 0 : 0x100, 0), u(4, ...TURNED[t.turn ?? 0](t.w, t.h), (t.w ?? 0) * 65536, (t.h ?? 0) * 65536)),
        box('edts', full('elst', 0, u(4, 1, shown, t.skip, 0x10000))),
        box('mdia', full('mdhd', 0, u(4, 0, 0, t.scale, long(t)), u(2, 0x55c4, 0)), full('hdlr', 0, u(4, 0), letters(t.w ? 'vide' : 'soun'), u(4, 0, 0, 0), new Uint8Array(1)),
          box('minf', t.w ? full('vmhd', 1, u(2, 0, 0, 0, 0)) : full('smhd', 0, u(2, 0, 0)), box('dinf', full('dref', 0, u(4, 1), full('url ', 1))),
            box('stbl', full('stsd', 0, u(4, 1), t.entry), full('stts', 0, ...((r) => [u(4, r.length), u(4, ...r.flat())])(runsOf(t.samples.map((s) => s.long)))),
              ...(later ? [full('ctts', 0, ...((r) => [u(4, r.length), u(4, ...r.flat())])(runsOf(t.samples.map((s) => s.later))))] : []),
              ...(t.samples.every((s) => s.key) ? [] : [full('stss', 0, ...((k) => [u(4, k.length), u(4, ...k)])(t.samples.flatMap((s, i) => (s.key ? [i + 1] : []))))]),
              full('stsc', 0, u(4, t.chunks.length), u(4, ...t.chunks.flatMap((c, i) => [i + 1, c.samples.length, 1]))), full('stsz', 0, u(4, 0, t.samples.length), u(4, ...t.samples.map((s) => s.data.length))),
              full('stco', 0, u(4, t.chunks.length), u(4, ...t.chunks.map((c) => c.at)))))));
    }));
  };
  const type = box('ftyp', letters('isom'), u(4, 0x200), letters('isomiso2avc1mp41'));
  const start = type.length + index(0).length + 8;
  return cat([type, index(start), u(4, all.reduce((sum, d) => sum + d.length, 8)), letters('mdat'), ...all]);
}

// --- making it smaller. How large it can be follows from how long it is: what has to come out is what fits.
const SIZES = [[1_500_000, 1280], [800_000, 960], [0, 640]];
export function planFor({ video, sound, seconds }, room = LARGEST * .94) {
  must(seconds > 0 && seconds <= LONGEST, 'Videos can be up to 3 minutes.');
  const heard = sound ? sound.samples.reduce((sum, s) => sum + s.size, 0) * 8 / (sound.samples.reduce((sum, s) => sum + s.long, 0) / sound.scale) : 0;
  const had = video.samples.reduce((sum, s) => sum + s.size, 0) * 8 / (video.samples.reduce((sum, s) => sum + s.long, 0) / video.scale);
  const fits = Math.floor(room * 8 / seconds - heard);
  // Small already, and nothing was cut out of it: whatever was cut would still be there, for whoever looks.
  const whole = video.samples[0].key && video.samples.every((s) => s.pts / video.scale > video.start - .0005 && s.pts / video.scale < video.start + seconds);
  const [w, h] = video.turn % 180 ? [video.h, video.w] : [video.w, video.h];      // as it is seen
  if (video.avc && whole && had <= Math.min(fits, 3_000_000) && Math.max(w, h) <= 1280) return { rate: Math.round(had), w, h, asIs: true };
  const rate = Math.min(2_500_000, fits, Math.max(300_000, had));
  const side = SIZES.find(([least]) => rate >= least)[1];
  const scale = Math.min(1, side / Math.max(w, h));
  const even = (n) => Math.max(2, Math.round(n * scale / 2) * 2);
  return { rate, w: even(w), h: even(h) };
}
// What a browser says it can do is not always so: Safari on the iPhone simulator says yes to the first two, and then nothing ever comes out.
// With two equal pictures it does work. So each one is tried with some that change, and the first that works is kept.
const TRIED = 16;
let works = null;
const within = (ms, work) => { let timer; return Promise.race([work, new Promise((ok, fail) => { timer = setTimeout(() => fail(new Error('Nothing came out.')), ms); })]).finally(() => clearTimeout(timer)); };
async function encoderFor({ w, h, rate }) {
  // A slow phone may take long the first time: if none came out, once more with more patience.
  for (const patience of [2000, 8000]) for (const codec of works ? [works] : ['avc1.640028', 'avc1.4d0028', 'avc1.42e028', 'avc1.42e01f']) {
      const config = { codec, width: w, height: h, bitrate: rate, framerate: 30, latencyMode: 'quality', avc: { format: 'avc' } };
      if (!(await VideoEncoder.isConfigSupported(config).catch(() => null))?.supported) continue;
      if (works) return config;
      let out = 0;
      const encoder = new VideoEncoder({ output: () => { out++; }, error: () => {} });
      try {
        encoder.configure(config);
        const canvas = Object.assign(document.createElement('canvas'), { width: w, height: h });
        const pen = canvas.getContext('2d', { alpha: false });
        for (let i = 0; i < TRIED; i++) {
          for (let k = 0; k < 40; k++) { pen.fillStyle = `hsl(${(i * 23 + k * 47) % 360} 80% 50%)`; pen.fillRect((k * 97 + i * 31) % w, (k * 61 + i * 17) % h, w / 5, h / 5); }
          const frame = new VideoFrame(canvas, { timestamp: i * 33_333 });
          encoder.encode(frame, { keyFrame: !i });
          frame.close();
        }
        await within(patience, encoder.flush());
      } catch { out = 0; } finally { if (encoder.state !== 'closed') encoder.close(); }
      if (out === TRIED) { works = codec; return config; }
    }
  return no();
}
// `far(share)`: how much is done. Gives { bytes, w, h, seconds, poster }: the poster is a small photo of the beginning.
export async function squeeze(file, far = () => {}, { signal, seen = () => {} } = {}) {
  const all = await readVideo(file);
  seen(all);
  if (all.unheard) no();      // better as it is, than without its sound
  for (let plan = planFor(all); ; plan = { ...plan, rate: Math.floor(plan.rate * .8) }) {
    const made = await once(file, all, plan, far, signal);
    if (made.bytes.length <= LARGEST) return { ...made, plan, codec: plan.asIs ? all.video.name : works };
    must(!plan.asIs && plan.rate > 200_000, 'This video is too large.');
  }
}
async function once(file, { video, sound, seconds }, plan, far, signal) {
  const how = { codec: video.name, codedWidth: video.w, codedHeight: video.h, description: video.about };
  if (!(await VideoDecoder.isConfigSupported(how).catch(() => null))?.supported) no();
  const canvas = Object.assign(document.createElement('canvas'), { width: plan.w, height: plan.h });
  const pen = canvas.getContext('2d', { alpha: false });
  const [out, chosen] = [[], plan.asIs ? null : await encoderFor(plan)];
  let [wrong, said, poster, last, lastKey, shown, moved] = [null, null, null, -Infinity, -Infinity, 0, performance.now()];
  // If nothing moves for a while it is over: some phones stop without saying so.
  let ticked = moved;
  const watch = setInterval(() => {
    const now = performance.now();
    if (now - ticked > 2000 || globalThis.document?.hidden) moved = now;      // the app was put away, and nothing runs then
    ticked = now;
    if (now - moved > STILL) wrong ??= new Error('Nothing came out.');
  }, 500);
  const sofar = async (work) => { let over = false; work.then(() => { over = true; }, (e) => { wrong ??= e; }); while (!over && !wrong && !signal?.aborted) await wait(5); };
  const encoder = chosen && new VideoEncoder({ error: (e) => { wrong ??= e; }, output: (chunk, more) => {
    moved = performance.now();
    said ??= more?.decoderConfig;
    const data = new Uint8Array(chunk.byteLength);
    chunk.copyTo(data);
    out.push({ data, pts: chunk.timestamp, key: chunk.type === 'key' });
  } });
  encoder?.configure(chosen);
  const decoder = new VideoDecoder({ error: (e) => { wrong ??= e; }, output: (frame) => {
    moved = performance.now();
    try {
      const at = frame.timestamp / 1e6 - video.start;
      if (wrong || at < -.0005 || at >= seconds || at - last < 1 / 31) return;      // cut out, or more than 30 a second
      last = at;
      const [w, h] = video.turn % 180 ? [plan.h, plan.w] : [plan.w, plan.h];
      pen.setTransform(1, 0, 0, 1, plan.w / 2, plan.h / 2);
      pen.rotate(video.turn * Math.PI / 180);
      pen.drawImage(frame, -w / 2, -h / 2, w, h);
      poster ??= posterOf(canvas);
      if (!encoder) return;
      const next = new VideoFrame(canvas, { timestamp: Math.round((at + video.delay) * 1e6), duration: Math.round(1e6 / 30) });
      const keyFrame = at - lastKey >= 2;
      if (keyFrame) lastKey = at;
      encoder.encode(next, { keyFrame });
      next.close();
      shown++;
      far(Math.min(.99, at / seconds));
    } catch (e) { wrong ??= e; } finally { frame.close(); }
  } });
  try {
    decoder.configure(how);
    const read = reader(file);
    // From the last whole picture before the beginning.
    const first = video.samples.findLastIndex((s) => s.key && s.pts / video.scale <= video.start + .0005);
    for (const s of video.samples.slice(Math.max(0, first))) {
      if (s.dts / video.scale - video.start > seconds + 1 || !encoder && poster) break;      // as it is: only the first picture is looked at
      decoder.decode(new EncodedVideoChunk({ type: s.key ? 'key' : 'delta', timestamp: Math.round(s.pts / video.scale * 1e6), duration: Math.round(s.long / video.scale * 1e6), data: await read(s) }));
      // Not too many at a time, or a phone runs out of memory. But some want more before they let the first one go: if nothing moves, they get it.
      for (const from = performance.now(); !wrong && !signal?.aborted && (encoder?.encodeQueueSize > 6 || decoder.decodeQueueSize > 6 && performance.now() - Math.max(from, moved) < 60);) await wait(2);
      if (wrong || signal?.aborted) break;
    }
    signal?.throwIfAborted();
    if (!wrong) await sofar(decoder.flush());
    if (!wrong && encoder) await sofar(encoder.flush());
  } catch (e) { wrong ??= e; } finally { clearInterval(watch); for (const one of [decoder, encoder]) if (one && one.state !== 'closed') one.close(); }
  signal?.throwIfAborted();
  if (!encoder && !wrong) {
    const read = reader(file);
    for (const s of video.samples) out.push({ data: await read(s), pts: (s.pts / video.scale - video.start + video.delay) * 1e6, key: s.key });
    said = { description: video.about };
    shown = out.length;
  }
  if (wrong || !poster || !out.length || !said?.description) throw Object.assign(new Error('This video can’t be opened.'), { cause: wrong });

  // In the order they are decoded, and when each is seen.
  const times = out.map((s) => Math.round(s.pts * CLOCK / 1e6));
  const sorted = [...times].sort((a, b) => a - b);
  const skip = Math.max(0, ...times.map((t, i) => sorted[i] - t));
  const usual = Math.round((sorted.at(-1) - sorted[0]) / Math.max(1, sorted.length - 1)) || CLOCK / 30;
  const lead = sorted[0];      // something before the first one: it waits on it
  const about = new Uint8Array(said.description.buffer ?? said.description, said.description.byteOffset ?? 0, said.description.byteLength);
  const colour = said.colorSpace?.matrix && { bt709: 1, smpte170m: 6, bt470bg: 5 }[said.colorSpace.matrix];
  const { w, h, turn } = encoder ? { ...plan, turn: 0 } : video;
  const entry = box('avc1', new Uint8Array(6), u(2, 1), new Uint8Array(16), u(2, w, h), u(4, 0x480000, 0x480000, 0), u(2, 1), new Uint8Array(32), u(2, 24, 65535), box('avcC', about),
    ...(encoder ? [] : video.looks.map((b) => box(b.kind, b.data))), ...(colour ? [box('colr', letters('nclx'), u(2, 1, 13, colour), new Uint8Array([said.colorSpace.fullRange ? 128 : 0]))] : []));
  const tracks = [{ scale: CLOCK, entry, w, h, turn, skip, samples: out.map((s, i) => ({ data: s.data, key: s.key, long: (sorted[i + 1] ?? sorted[i] + usual) - (i ? sorted[i] : sorted[i] - lead), later: times[i] - sorted[i] + skip })) }];
  if (sound) tracks.push(await soundOf(file, sound, seconds));
  far(1);
  return { bytes: write(tracks), w: plan.w, h: plan.h, seconds: Math.round(seconds * 10) / 10, poster: await poster, frames: shown };
}
// As it was, only what is heard. The first bit of an AAC needs the one before it: that one goes too, and is skipped.
async function soundOf(file, { samples, scale, start, delay, end, esds, channels }, seconds) {
  const [from, to] = [start * scale, (start + Math.min(end, seconds)) * scale];
  const first = Math.max(0, samples.findIndex((s) => s.dts + s.long > from) - 1);
  const read = reader(file);
  const kept = [];
  for (const s of samples.slice(first)) { if (s.dts >= to) break; kept.push({ data: await read(s), long: s.long, later: 0, key: true }); }
  if (delay && kept.length) kept.at(0).long += Math.round(delay * scale);
  const skip = Math.max(0, Math.round(from - samples[first].dts));
  return { scale, skip, samples: kept, entry: box('mp4a', new Uint8Array(6), u(2, 1), new Uint8Array(8), u(2, channels, 16, 0, 0), u(4, scale < 65536 ? scale * 65536 : 0), box('esds', esds)) };
}
async function posterOf(canvas) {
  const scale = Math.min(1, 640 / Math.max(canvas.width, canvas.height));
  const small = Object.assign(document.createElement('canvas'), { width: Math.round(canvas.width * scale), height: Math.round(canvas.height * scale) });
  small.getContext('2d').drawImage(canvas, 0, 0, small.width, small.height);
  const blob = await new Promise((ok) => small.toBlob(ok, 'image/jpeg', .7));
  return new Uint8Array(await blob.arrayBuffer());
}
