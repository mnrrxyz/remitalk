// Looking for words in a conversation. node --test test/find.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { fits, flatten, partOf, placesOf, wordsOf } from '../find.js';

const marked = (text, typed) => { const [f, words] = [flatten(text), wordsOf(typed)]; return words && fits(f, words) ? placesOf(f, words).map(([a, b]) => f.text.slice(a, b)) : null; };

test('accents and capitals do not count, and what is marked is what was written', () => {
  assert.deepEqual(marked('Se entra por el CAFÉ', 'cafe'), ['CAFÉ']);
  assert.deepEqual(marked('dos cafes', 'café'), ['cafe']);
  assert.deepEqual(marked('cafe\u0301 y cafe\u0301', 'cafe'), ['cafe\u0301', 'cafe\u0301']);      // written with the accent apart, and so it stays
  assert.deepEqual(marked('STRASSE o straße', 'strasse'), ['STRASSE']);
  assert.deepEqual(marked('İstanbul, ﬁn', 'istanbul'), ['İstanbul']);
});
test('a word is found from where it begins', () => {
  assert.deepEqual(marked('solo sol, la consola y Sol', 'sol'), ['sol', 'sol', 'Sol']);
  assert.equal(marked('la consola', 'sol'), null);
  assert.deepEqual(marked('mirá https://www.remilia.net/beetle', 'remilia.net'), ['remilia.net']);
  assert.deepEqual(marked('hola ~mabel y mabel', '~mabel'), ['~mabel']);
  assert.deepEqual(marked('hola ~mabel', 'mabel'), ['mabel']);
  assert.deepEqual(marked('x2x 22', '2'.repeat(2)), ['22']);
});
test('several words, in any order, and all of them', () => {
  assert.deepEqual(marked('el cable largo es para el proyector', 'proyector cable'), ['cable', 'proyector']);
  assert.equal(marked('el cable largo', 'proyector cable'), null);
  assert.deepEqual(marked('proyecto proyector', 'proy proyector'), ['proy', 'proyector']);      // one inside of another is marked once
});
test('ñ: without it it is found, and with it it is another letter', () => {
  assert.deepEqual(marked('feliz año nuevo', 'ano'), ['año']);
  assert.deepEqual(marked('feliz año nuevo', 'AÑO'), ['año']);
  assert.equal(marked('el ano', 'año'), null);
});
test('writing without spaces: one sign is enough, and it may be anywhere', () => {
  assert.deepEqual(marked('这是信任', '信'), ['信']);
  assert.deepEqual(marked('RemiTalk信', '信'), ['信']);
  assert.deepEqual(marked('私信 Messages', 'messages'), ['Messages']);
  assert.deepEqual(marked('信mail', 'mail'), ['mail']);
});
test('what is too short says nothing; faces and signs can be looked for', () => {
  for (const typed of ['', ' ', 'a', ' b ']) assert.equal(wordsOf(typed), null);
  assert.deepEqual(marked('dale 🔥🔥', '🔥'), ['🔥', '🔥']);
  assert.deepEqual(marked('a (b) [c] .* \\', '.*'), ['.*']);      // it is not a pattern
});
test('the part of a message for the list', () => {
  const said = (text, typed) => partOf(text, wordsOf(typed)).map((p) => (p.found ? `[${p.text}]` : p.text)).join('');
  assert.equal(said('llevo el proyector', 'proyector'), 'llevo el [proyector]');
  assert.equal(said('una línea\n\ny  otra con el proyector', 'proyector'), 'una línea y otra con el [proyector]');
  const long = said(`${'bla '.repeat(60)}el proyector ${'bla '.repeat(90)}`, 'proyector');
  assert.match(long, /^…(bla )+el \[proyector\] bla/);
  assert.ok(long.length < 240);
  assert.equal(said('x'.repeat(100) + ' sol', 'sol'), `…[sol]`);
});
test('nothing that someone writes makes it take long', () => {
  const before = performance.now();
  for (const text of ['a'.repeat(4000), 'ab '.repeat(1300), '\u0301'.repeat(4000), '🔥'.repeat(2000), 'ñ'.repeat(4000)]) for (const typed of ['aa', 'ab', 'a'.repeat(2000), '🔥🔥', 'ññ']) marked(text, typed);
  assert.ok(performance.now() - before < 1500);
});
