// What someone writes, in parts, with the same signs as WhatsApp: *bold*, _italic_, ~struck~, `code`, ```code, of several lines too```, and lines that
// begin with "- " or "* " (a list), "1. " (a numbered one) or "> " (a quote). **Bold** too. And the addresses that can be tapped. It only says what
// each part is: the screen makes it of elements, never as HTML, and what travels is what was typed.
//
// It would rather leave a sign as it is than take for one what is not: a_file_name, 2*3*4, a face like *_*, and above all a ~handle, or two.

const LINK = /\b(?:https?:\/\/|www\.)[^\s<>"]+/gi;
const CODE = /```([^]+?)```|(^|[^`])`([^`\n]+)`(?!`)/g;
const KINDS = [['**', 'b'], ['*', 'b'], ['_', 'i'], ['~', 's']];
const SIGNS = '*_~';
const FIRST = /^(?:([-*])|(\d{1,3})\.|(>)) (?=\S)/;
const something = /[\p{L}\p{N}\p{Extended_Pictographic}]/u;
// What may be right before a sign that opens, and right after one that closes.
const opens = (before) => !before || !/[\p{L}\p{M}\p{N}_~@/\\]/u.test(before);
const closes = (after) => !after || !/[\p{L}\p{M}\p{N}_/\\]/u.test(after);
const begins = Object.fromEntries(['_', '~'].map((sign) => [sign, new RegExp(`(?:^|[^\\p{L}\\p{N}_~@/\\\\])${sign}(?=\\S|$)`, 'u')]));

// The same text, with each of those covered by as many of `sign`.
function cover(text, found, sign) {
  let [covered, at] = ['', 0];
  for (const { from, to } of found) { covered += text.slice(at, from) + sign.repeat(to - from); at = to; }
  return covered + text.slice(at);
}
// Code goes first, and the addresses after: a sign inside of them is only a sign. { from, to, part }, in order.
function whole(text) {
  const found = [];
  for (const { 0: all, 1: long, 2: before = '', 3: short, index } of text.matchAll(CODE)) {
    if ((long ?? short).trim()) found.push({ from: index + before.length, to: index + all.length, part: { as: 'code', sign: long === undefined ? '`' : '```', of: [long ?? short] } });
  }
  const outside = cover(text, found, ' ');
  let read = 0;      // up to where it was looked at
  const opened = { _: false, '~': false };      // whether one of those may have begun in this line
  for (const { 0: all, index } of outside.matchAll(LINK)) {
    const before = outside.slice(Math.max(0, read - 1), index);
    const line = before.lastIndexOf('\n');
    for (const sign of ['_', '~']) opened[sign] = line < 0 && opened[sign] || begins[sign].test(before.slice(line + 1));
    read = index;
    // What closes the sentence is not part of it: a full stop, a bracket that was opened before, or the sign that ends a part in bold.
    const extra = `.,;:!?'’”)]}…*${opened._ ? '_' : ''}${opened['~'] ? '~' : ''}`;
    let [long, open] = [all.length, all.split('(').length - all.split(')').length];
    for (; extra.includes(all[long - 1]) && !(all[long - 1] === ')' && open >= 0); long--) if (all[long - 1] === ')') open++;
    const address = all.slice(0, long);
    try { found.push({ from: index, to: index + address.length, part: { as: 'a', to: new URL(/^www\./i.test(address) ? `https://${address}` : address).href, of: [address] } }); } catch { /* it leads nowhere */ }
  }
  return found.sort((a, b) => a.from - b.from);
}

// The lines, in order: { first, kind, of }. `first`: the sign it begins with, if it is of a list or a quote (`kind`: 'ul', 'ol', 'blockquote'). `of`: [text |
// { as: 'b' | 'i' | 's' | 'code' | 'a', sign, to, of: [the same again] }, ...], where `sign` is what was typed at each side, and an address has none.
// Code of several lines is all in one of these.
export function linesOf(text) {
  const kept = whole(text);
  // The same text, with those as if they were letters.
  const flat = cover(text, kept, 'x');
  const at = new Map(kept.map((one) => [one.from, one]));
  // Between `from` and `to`, as if there were nothing else: where a row of the same sign ends, and what is around it.
  function read(from, to, inside) {
    const past = (i) => { let end = i; while (end < to && flat[end] === flat[i]) end++; return end; };
    // Where the sign that closes begins; -1 if nowhere, and null if another one opens before that: of ~one and ~another, neither closes the other.
    function closing(sign, start) {
      let [words, looked] = [false, start];      // whether there is any so far: what was looked at once is not looked at again
      for (let i = flat.indexOf(sign[0], start); i >= 0 && i < to; i = flat.indexOf(sign[0], i)) {
        const [last, after] = [i, past(i)];
        i = after;
        if (last > looked) { words ||= something.test(flat.slice(looked, last)); looked = last; }
        if (after - last !== sign.length || last === start) continue;
        if (words && !/\s/.test(flat[last - 1]) && closes(after < to ? flat[after] : '')) return last;
        if (sign === '~' && opens(flat[last - 1]) && after < to && !/\s/.test(flat[after])) return null;
      }
      return -1;
    }
    const parts = [];
    const none = new Set();      // signs that nothing closes from here on
    let plain = from;
    for (let i = from; i < to;) {
      const one = at.get(i);
      if (one) { parts.push(text.slice(plain, i), one.part); plain = i = one.to; continue; }
      if (!SIGNS.includes(flat[i])) { i++; continue; }
      const after = past(i);
      const [sign, as] = KINDS.find(([s]) => s === flat.slice(i, after)) ?? [];
      const may = sign && !inside.includes(as) && !none.has(sign) && opens(i > from ? flat[i - 1] : '') && after < to && !/\s/.test(flat[after]);
      const last = may ? closing(sign, after) : null;
      if (last === -1) none.add(sign);
      if (last === null || last < 0) { i = after; continue; }
      parts.push(text.slice(plain, i), { as, sign, of: read(after, last, [...inside, as]) });
      plain = i = last + sign.length;
    }
    return [...parts, text.slice(plain, to)].filter(Boolean);
  }
  const lines = [];
  for (let from = 0; from <= flat.length;) {
    const next = flat.indexOf('\n', from);
    const to = next < 0 ? flat.length : next;
    const [first = '', dot, number] = FIRST.exec(flat.slice(from, Math.min(to, from + 6))) ?? [];
    lines.push({ first, kind: !first ? null : dot ? 'ul' : number ? 'ol' : 'blockquote', of: read(from + first.length, to, []) });
    from = to + 1;
  }
  return lines;
}

// The ~handle that is being written right before the cursor: { from, text }, where `from` is the place of its sign. Null if there is none.
const NAME = '[\\p{L}\\p{N}_.-]';
const WRITING = new RegExp(`(?:^|[^\\p{L}\\p{N}_~@/\\\\])~(${NAME}*)$`, 'u');
export function nameBefore(text) {
  const [, name] = WRITING.exec(text) ?? [];
  return name === undefined ? null : { from: text.length - name.length - 1, text: name };
}
// A text in pieces, with the ~handles that are in it apart: [{ text, name }, ...]. `name`: only of those, without the sign. What ends a sentence is not part of one.
const NAMED = new RegExp(`(?<![\\p{L}\\p{N}_~@/\\\\])~(${NAME}*[\\p{L}\\p{N}_])(?![\\p{L}\\p{N}_]|[.-]*~)`, 'gu');
export function namesIn(text) {
  const pieces = [];
  let at = 0;
  for (const { 0: all, 1: name, index } of text.matchAll(NAMED)) { pieces.push({ text: text.slice(at, index) }, { text: all, name }); at = index + all.length; }
  return [...pieces, { text: text.slice(at) }].filter((one) => one.text);
}
// The handles it names, once each and in small letters. Not those in an address or in code.
export function namedIn(text) {
  const all = (parts) => parts.flatMap((one) => (typeof one === 'string' ? namesIn(one).flatMap((p) => p.name?.toLowerCase() ?? []) : ['a', 'code', 'pre'].includes(one.as) ? [] : all(one.of)));
  return [...new Set(all(partsOf(text)))];
}
// "/poke", which is never said: { name, more }. `name`: whom, if it says so. `more`: there is something else, and it is not clear what it asks for.
const POKE = new RegExp(`^/poke(?:\\s+~?(${NAME}*))?(\\s*\\S[^]*)?$`, 'iu');
export function pokeIn(text) {
  if (!/^\/poke(?!\S)/i.test(text)) return null;
  const [, name, more] = POKE.exec(text.trim());
  return { name: name || null, more: !!more };
}

const isBlock = (of) => of.length === 1 && of[0].sign === '```' && of[0].of[0].includes('\n');
// As it is read: [text | { as, to, value, of }, ...]. Besides those above, `as` may be 'ul' and 'ol', of 'li' (`value`: its number), 'blockquote', and 'pre'.
export function partsOf(text) {
  const [parts, run] = [[], []];
  // Whatever is in a line of its own already begins another one: only the empty lines around it are said.
  const flush = (more) => {
    if (!run.length) return;
    run.forEach((of, i) => parts.push(...(i ? ['\n'] : []), ...of));
    if (more && !run.at(-1).length) parts.push('\n');
    run.length = 0;
  };
  for (const { first, kind, of } of linesOf(text)) {
    if (!kind && !isBlock(of)) { run.push(of); continue; }
    flush(true);
    const before = parts.at(-1);
    if (!kind) parts.push({ as: 'pre', of: [of[0].of[0].replace(/^[^\S\n]*\n|\n[^\S\n]*$/g, '')] });
    else if (kind === 'blockquote') { if (before?.as === kind) before.of.push('\n', ...of); else parts.push({ as: kind, of: [...of] }); }
    else {
      const item = { as: 'li', ...(kind === 'ol' && { value: parseInt(first, 10) }), of };
      if (before?.as === kind) before.of.push(item); else parts.push({ as: kind, of: [item] });
    }
  }
  flush(false);
  // Next to each other, two texts are one.
  return parts.reduce((all, one) => { if (typeof one === 'string' && typeof all.at(-1) === 'string') all[all.length - 1] += one; else all.push(one); return all; }, []);
}
// As it was typed, to the last sign, for while it is being written: [text | { as: 'sign' | 'quote' | ..., of }, ...]. Null if there is nothing to show.
export function typedOf(text) {
  const lines = linesOf(text);
  if (!lines.some(({ first, of }) => first || of.some((one) => one.sign))) return null;
  const mark = (sign) => ({ as: 'sign', of: [sign] });
  const typed = (parts) => parts.flatMap((one) => (typeof one === 'string' ? [one] : !one.sign ? one.of : [mark(one.sign), { as: one.as, of: typed(one.of) }, mark(one.sign)]));
  return lines.flatMap(({ first, kind, of }, i) => [...(i ? ['\n'] : []), ...(first ? [mark(first)] : []), ...(kind === 'blockquote' ? [{ as: 'quote', of: typed(of) }] : typed(of))]);
}
// The words alone, for the list of chats and the message that another one answers.
export function plainOf(text) {
  const words = (parts) => parts.map((one) => (typeof one === 'string' ? one : words(one.of))).join('');
  return linesOf(text).map(({ first, kind, of }) => ({ ul: '• ', ol: first }[kind] ?? '') + words(of)).join('\n');
}
