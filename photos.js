// Photos. They are made smaller, and everything that is not the picture is taken off them.

import { must } from './bytes.js';

const [SIDE, HEAVY] = [1600, 1_200_000];      // pixels, bytes

// --- what a JPEG is made of. Each piece says what it is: the picture itself, or things about it, like the place, the date, the phone or a
// smaller copy. `each(kind, from, to)`. Whatever comes after the end is not looked at.
function walk(jpeg, each) {
  must(jpeg[0] === 0xff && jpeg[1] === 0xd8, 'That is not a photo.');
  for (let at = 2; at < jpeg.length;) {
    must(jpeg[at] === 0xff, 'That is not a photo.');
    const kind = jpeg[at + 1];
    if (kind === 0xff) { at++; continue; }      // filling
    if (kind === 0xd9) return;
    let to = at + 2 + (jpeg[at + 2] << 8 | jpeg[at + 3]);
    // After this one comes the picture, up to the next mark that is not part of it.
    if (kind === 0xda) while (to < jpeg.length && !(jpeg[to] === 0xff && jpeg[to + 1] !== 0 && !(jpeg[to + 1] >= 0xd0 && jpeg[to + 1] <= 0xd7))) to++;
    must(to > at + 3 && to <= jpeg.length, 'That is not a photo.');
    each(kind, at, to);
    at = to;
  }
  throw new Error('That is not a photo.');      // it is cut
}
// Only the picture. Of what goes with it one thing stays, which says how the colours are written (Adobe's, always 14 long).
export function bare(jpeg) {
  const kept = [jpeg.subarray(0, 2)];
  walk(jpeg, (kind, from, to) => { if (!(kind >= 0xe0 && kind <= 0xef || kind === 0xfe) || (kind === 0xee && to - from === 16)) kept.push(jpeg.subarray(from, to)); });
  kept.push(new Uint8Array([0xff, 0xd9]));
  const whole = new Uint8Array(kept.reduce((sum, p) => sum + p.length, 0));
  kept.reduce((at, p) => { whole.set(p, at); return at + p.length; }, 0);
  return whole;
}
// How large it says it is. A very large one could hang a phone, however little it weighs.
export function sizeOf(jpeg) {
  let size = null;
  walk(jpeg, (kind, from) => { if (kind >= 0xc0 && kind <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(kind)) size ??= { h: jpeg[from + 5] << 8 | jpeg[from + 6], w: jpeg[from + 7] << 8 | jpeg[from + 8] }; });
  must(size && size.w > 0 && size.h > 0 && Math.max(size.w, size.h) <= 2 * SIDE, 'That is not a photo.');
  return size;
}
// Drawn again, smaller: only what is seen goes on.
export async function shrink(file) {
  const address = URL.createObjectURL(file);
  try {
    const image = new Image();
    image.src = address;
    await image.decode().catch(() => { throw new Error('This photo can’t be opened.'); });
    const scale = Math.min(1, SIDE / Math.max(image.naturalWidth, image.naturalHeight));
    const canvas = Object.assign(document.createElement('canvas'), { width: Math.max(1, Math.round(image.naturalWidth * scale)), height: Math.max(1, Math.round(image.naturalHeight * scale)) });
    const pen = canvas.getContext('2d');
    pen.fillStyle = '#fff';      // what is see-through would come out black
    pen.fillRect(0, 0, canvas.width, canvas.height);
    pen.imageSmoothingQuality = 'high';
    pen.drawImage(image, 0, 0, canvas.width, canvas.height);
    for (let quality = 0.82; ; quality -= 0.14) {
      const blob = await new Promise((ok) => canvas.toBlob(ok, 'image/jpeg', quality));
      if (blob && (blob.size <= HEAVY || quality < 0.4)) return bare(new Uint8Array(await blob.arrayBuffer()));
    }
  } finally { URL.revokeObjectURL(address); }
}
