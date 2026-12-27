// Voice messages: recording them, drawing how they sound, and taking off the file what is not sound.

const KINDS = ['audio/mp4;codecs=mp4a.40.2', 'audio/mp4', 'audio/webm;codecs=opus', 'audio/webm'];      // the first ones play everywhere
export const LONGEST = 15 * 60;      // seconds
const EVERY = 60;      // ms between one bar and the next
export const canRecord = () => !!navigator.mediaDevices?.getUserMedia && typeof MediaRecorder === 'function';

// Starts to listen. `heard(levels, seconds)`: how loud it was all along, from 0 to 1, for drawing it while it goes.
// Resolves once the microphone is on, with { stop, cancel }. `stop` gives { bytes, seconds, wave }.
export async function record(heard) {
  const stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } });
  const type = KINDS.find((kind) => MediaRecorder.isTypeSupported(kind));
  const recorder = new MediaRecorder(stream, { ...(type && { mimeType: type }), audioBitsPerSecond: 32_000 });
  const context = new (window.AudioContext ?? window.webkitAudioContext)();
  const ear = Object.assign(context.createAnalyser(), { fftSize: 1024 });
  context.createMediaStreamSource(stream).connect(ear);
  const wake = () => context.resume().catch(() => {});      // some phones only let it once the finger is lifted
  wake();
  addEventListener('pointerup', wake, { once: true });
  const [pieces, levels, sound] = [[], [], new Uint8Array(1024)];
  recorder.ondataavailable = ({ data }) => { if (data.size) pieces.push(data); };
  const over = new Promise((ok) => { recorder.onstop = ok; });
  recorder.start(1000);
  const from = performance.now();
  let seconds = 0;
  const clock = setInterval(() => {
    if (recorder.state !== 'recording') return;
    seconds = (performance.now() - from) / 1000;
    ear.getByteTimeDomainData(sound);
    levels.push(Math.min(1, Math.sqrt(sound.reduce((sum, x) => sum + ((x - 128) / 128) ** 2, 0) / sound.length) * 4));
    heard(levels, seconds);
    if (seconds >= LONGEST) recorder.pause();
  }, EVERY);
  const off = () => { clearInterval(clock); for (const track of stream.getTracks()) track.stop(); context.close().catch(() => {}); };
  return {
    cancel() { off(); if (recorder.state !== 'inactive') recorder.stop(); },
    async stop() {
      if (recorder.state !== 'inactive') recorder.stop();
      await over;
      off();
      const bytes = new Uint8Array(await new Blob(pieces).arrayBuffer());
      return { bytes: soundOnly(bytes), seconds: Math.max(0.1, Math.round(seconds * 10) / 10), wave: waveOf(levels) };
    },
  };
}
// How it sounds, in a few bars from 0 to 31, the loudest at the top.
export function waveOf(levels, bars = 40) {
  const top = Math.max(0.05, ...levels);
  return Array.from({ length: bars }, (_, i) => {
    const part = levels.slice(Math.floor(i * levels.length / bars), Math.max(Math.floor(i * levels.length / bars) + 1, Math.floor((i + 1) * levels.length / bars)));
    return Math.round(Math.max(0, ...part) / top * 31);
  });
}
export const isWebm = (bytes) => bytes[0] === 0x1a && bytes[1] === 0x45 && bytes[2] === 0xdf && bytes[3] === 0xa3;
export const spoken = (seconds) => `${Math.floor(Math.round(seconds) / 60)}:${String(Math.round(seconds) % 60).padStart(2, '0')}`;

// Besides the sound, the file says when it was made and with what. Both kinds of file are read, and that is blanked where it is, so that
// everything else stays in its place.
export function soundOnly(given) {
  const bytes = given.slice();
  if (isWebm(bytes)) webm(bytes); else mp4(bytes, 0, bytes.length);
  return bytes;
}
const INSIDE = ['moov', 'trak', 'mdia', 'minf', 'stbl', 'moof', 'traf', 'edts', 'mvex'];
function mp4(bytes, from, to) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.length);
  for (let at = from; at + 8 <= to;) {
    let [size, head] = [view.getUint32(at), 8];
    const kind = String.fromCharCode(...bytes.subarray(at + 4, at + 8));
    if (size === 1 && at + 16 <= to) { size = view.getUint32(at + 8) * 2 ** 32 + view.getUint32(at + 12); head = 16; } else if (size === 0) size = to - at;
    if (size < head || at + size > to) return;
    if (INSIDE.includes(kind)) mp4(bytes, at + head, at + size);
    if (['mvhd', 'tkhd', 'mdhd'].includes(kind)) bytes.fill(0, at + head + 4, Math.min(at + size, at + head + 4 + (bytes[at + head] === 1 ? 16 : 8)));      // made, and changed
    if (['udta', 'meta', 'uuid', 'free', 'skip'].includes(kind)) { bytes.set([0x66, 0x72, 0x65, 0x65], at + 4); bytes.fill(0, at + head, at + size); }      // 'free': nothing
    at += size;
  }
}
// The date and the two names of the program are at the beginning, before the sound.
function webm(bytes) {
  const end = Math.min(bytes.length, 4096);
  for (let at = 0; at + 3 < end; at++) {
    const id = bytes[at] << 8 | bytes[at + 1];
    if (id === 0x1f43 && bytes[at + 2] === 0xb6) return;      // here comes the sound
    const size = bytes[at + 2] & 0x7f;
    if (![0x4d80, 0x5741, 0x4461].includes(id) || !(bytes[at + 2] & 0x80) || at + 3 + size > end) continue;
    if (id === 0x4461 && size !== 8) continue;
    bytes.fill(id === 0x4461 ? 0 : 0x20, at + 3, at + 3 + size);
    at += 2 + size;
  }
}
