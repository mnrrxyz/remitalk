// What someone writes, in parts: **bold**, *italic*, _underline_, `code`, and the addresses that can be tapped. It only says what each part is.
// The screen makes it of elements, never as HTML, and what travels is what was typed.
//
// It would rather leave a sign as it is than take for one what is not: a_file_name, 2*3*4, a ~handle_, a face like *_*.

const LINK = /\b(?:https?:\/\/|www\.)[^\s<>"]+/gi;
const CODE = /(^|[^`])`([^`\n]+)`(?!`)/g;
const KINDS = [['**', 'b'], ['*', 'i'], ['_', 'u']];
const something = /[\p{L}\p{N}\p{Extended_Pictographic}]/u;
// What may be right before a sign that opens, and right after one that closes.
const opens = (before) => !before || !/[\p{L}\p{M}\p{N}_~@/\\]/u.test(before);
const closes = (after) => !after || !/[\p{L}\p{M}\p{N}_/\\]/u.test(after);

// The same text, with each of those covered by as many of `sign`.
function cover(text, found, sign) {
  let [covered, at] = ['', 0];
  for (const { from, to } of found) { covered += text.slice(at, from) + sign.repeat(to - from); at = to; }
  return covered + text.slice(at);
}
// Code goes first, and the addresses after: a sign inside of them is only a sign. { from, to, part }, in order.
function whole(text) {
  const found = [];
  for (const { 0: all, 1: before, 2: inside, index } of text.matchAll(CODE)) if (inside.trim()) found.push({ from: index + before.length, to: index + all.length, part: { as: 'code', sign: '`', of: [inside] } });
  const outside = cover(text, found, ' ');
  let [read, opened] = [0, false];      // up to where it was looked at, and whether a part underlined may have begun in this line
  for (const { 0: all, index } of outside.matchAll(LINK)) {
    const before = text.slice(Math.max(0, read - 1), index);
    const line = before.lastIndexOf('\n');
    opened = line < 0 && opened || /(?:^|[^\p{L}\p{N}_~@/\\])_(?=\S|$)/u.test(before.slice(line + 1));
    read = index;
    // What closes the sentence is not part of it: a full stop, a bracket that was opened before, or the sign that ends a part in bold.
    const extra = opened ? '.,;:!?\'’”)]}…*_' : '.,;:!?\'’”)]}…*';
    let [long, open] = [all.length, all.split('(').length - all.split(')').length];
    for (; extra.includes(all[long - 1]) && !(all[long - 1] === ')' && open >= 0); long--) if (all[long - 1] === ')') open++;
    const address = all.slice(0, long);
    try { found.push({ from: index, to: index + address.length, part: { as: 'a', to: new URL(/^www\./i.test(address) ? `https://${address}` : address).href, of: [address] } }); } catch { /* it leads nowhere */ }
  }
  return found.sort((a, b) => a.from - b.from);
}

// [text | { as: 'b' | 'i' | 'u' | 'code' | 'a', sign, to, of: [the same again] }, ...]. `sign`: what was typed at each side; an address has none.
export function partsOf(text) {
  const kept = whole(text);
  // The same text, with those as if they were letters.
  const flat = cover(text, kept, 'x');
  const at = new Map(kept.map((one) => [one.from, one]));
  // Between `from` and `to`, as if there were nothing else: where a row of the same sign ends, and what is around it.
  function read(from, to, inside) {
    const past = (i) => { let end = i; while (end < to && flat[end] === flat[i]) end++; return end; };
    // Where the sign that closes begins.
    function closing(sign, start, line) {
      let [words, looked] = [false, start];      // whether there is any so far: what was looked at once is not looked at again
      for (let i = flat.indexOf(sign[0], start); i >= 0 && i < line; i = flat.indexOf(sign[0], i)) {
        const after = past(i);
        const [long, last] = [after - i, after - sign.length];
        i = after;
        if (last > looked) { words ||= something.test(flat.slice(looked, last)); looked = last; }
        if (words && (long === sign.length || long === 3 && sign !== '_') && last > start && !/\s/.test(flat[last - 1]) && closes(after < to ? flat[after] : '')) return last;
      }
      return -1;
    }
    const parts = [];
    const none = new Map();      // sign -> the end of the line where it is known that nothing closes it
    let plain = from;
    for (let i = from; i < to;) {
      const one = at.get(i);
      if (one) { parts.push(text.slice(plain, i), one.part); plain = i = one.to; continue; }
      if (flat[i] !== '*' && flat[i] !== '_') { i++; continue; }
      const after = past(i);
      const long = after - i;
      const next = flat.indexOf('\n', i);
      const line = next < 0 || next > to ? to : next;
      let part = null;
      if (opens(i > from ? flat[i - 1] : '')) for (const [sign, as] of KINDS) {
        const start = i + sign.length;
        if (sign[0] !== flat[i] || inside.includes(as) || !(long === sign.length || long === 3 && sign !== '_') || start >= line || /\s/.test(flat[start]) || none.get(sign) === line) continue;
        const last = closing(sign, start, line);
        if (last < 0) { none.set(sign, line); continue; }
        part = { as, sign, start, last, end: last + sign.length };
        break;
      }
      if (!part) { i = after; continue; }
      parts.push(text.slice(plain, i), { as: part.as, sign: part.sign, of: read(part.start, part.last, [...inside, part.as]) });
      plain = i = part.end;
    }
    return [...parts, text.slice(plain, to)].filter(Boolean);
  }
  return read(0, text.length, []);
}
// The words alone, for the list of chats and the message that another one answers.
export const plainOf = (text) => { const words = (parts) => parts.map((one) => (typeof one === 'string' ? one : words(one.of))).join(''); return words(partsOf(text)); };
