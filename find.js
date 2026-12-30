// Looking for words in what was said. It all happens here: nobody else learns what someone looks for.
//
// Accents and capitals do not count, and a word is found from where it begins: "sol" is in "solo", and not in "consola". With several words, all of
// them have to be in the message, in any order. "ano" finds "año", which not every keyboard has; "año" does not find "ano", which is another word.

const LETTER = /[\p{L}\p{N}]/u;
const JOINED = /[\p{sc=Han}\p{sc=Hira}\p{sc=Kana}\p{sc=Thai}]/u;      // writing without spaces: a word may begin anywhere, and one sign may be one
const plain = (text) => text.normalize('NFD').replace(/(n)\u0303/gi, 'ñ').replace(/\p{M}/gu, '').toLowerCase();

// The same text, letter by letter, to look in it: `flat`, and in `at` where each one is in the text.
export function flatten(text) {
  let flat = '';
  const at = [];
  for (const { 0: letter, index } of text.matchAll(/\P{M}\p{M}*|\p{M}+/gu)) { const one = plain(letter); flat += one; for (let i = 0; i < one.length; i++) at.push(index); }
  at.push(text.length);
  return { text, flat, loose: flat.replaceAll('ñ', 'n'), at };
}
// What to look for: null if it is too short to say anything.
export function wordsOf(typed) {
  const words = [...new Set(plain(typed).split(/\s+/).filter(Boolean))].slice(0, 12);
  return words.join('').length > 1 || JOINED.test(words[0] ?? '') ? words : null;
}
const begins = (flat, i, word) => i === 0 || !LETTER.test(before(flat, i)) || !LETTER.test(String.fromCodePoint(word.codePointAt(0))) || JOINED.test(word) || JOINED.test(before(flat, i));
const before = (flat, i) => (/[\udc00-\udfff]/.test(flat[i - 1]) ? flat.slice(i - 2, i) : flat[i - 1]);
function next({ flat, loose }, word, from) {
  const where = word.includes('ñ') ? flat : loose;
  for (let i = where.indexOf(word, from); i >= 0; i = where.indexOf(word, i + 1)) if (begins(flat, i, word)) return i;
  return -1;
}
export const fits = (flattened, words) => words.every((word) => next(flattened, word, 0) >= 0);
// Where they are in the text, in order and without one on top of another: [[from, to], ...].
export function placesOf(flattened, words) {
  const found = [];
  for (const word of words) for (let i = next(flattened, word, 0); i >= 0; i = next(flattened, word, i + word.length)) found.push([flattened.at[i], flattened.at[i + word.length]]);
  found.sort((a, b) => a[0] - b[0] || b[1] - a[1]);
  const kept = [];
  for (const [from, to] of found) if (from < (kept.at(-1)?.[1] ?? 0)) kept.at(-1)[1] = Math.max(kept.at(-1)[1], to); else kept.push([from, to]);
  return kept;
}
// The part of a message where the first one is, for a list, in one line: [{ text, found }, ...]. What is cut before is cut by a whole word.
export function partOf(text, words) {
  const flattened = flatten(text.replace(/\s+/g, ' ').trim());
  const { text: line } = flattened;
  const places = placesOf(flattened, words);
  const first = places[0]?.[0] ?? 0;
  const space = first > 44 ? line.indexOf(' ', first - 32) + 1 : 0;
  const cut = space > 0 && space <= first ? space : 0;
  const [parts, long] = [[], line.slice(cut, cut + 200).length + cut];
  let last = cut;
  for (const [from, to] of places) { if (from >= long) break; if (from > last) parts.push({ text: line.slice(last, from) }); parts.push({ text: line.slice(from, to), found: true }); last = to; }
  if (last < long) parts.push({ text: line.slice(last, long) });
  if (cut) parts.unshift({ text: '…' });
  return parts;
}
