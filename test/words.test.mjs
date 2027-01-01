// What someone writes: what is a sign, and what is not. node --test test/words.test.mjs
import assert from 'node:assert/strict';
import test from 'node:test';
import { partsOf, plainOf, typedOf } from '../words.js';

// Each part between angle brackets, to read it at a glance.
const seen = (parts) => parts.map((one) => (typeof one === 'string' ? one : `<${one.as}${one.value === undefined ? '' : ` ${one.value}`}>${seen(one.of)}</${one.as}>`)).join('');
const all = (cases) => { for (const [typed, shown] of cases) assert.equal(seen(partsOf(typed)), shown, typed); };
const letters = (parts) => parts.map((one) => (typeof one === 'string' ? one : letters(one.of))).join('');

test('bold, italic, struck and code, as in WhatsApp', () => all([
  ['*bold* _italic_ ~struck~ `code` ```mono```', '<b>bold</b> <i>italic</i> <s>struck</s> <code>code</code> <code>mono</code>'],
  ['¿*sí*? (_no_), “~tal vez~”.', '¿<b>sí</b>? (<i>no</i>), “<s>tal vez</s>”.'],
  ['*dos palabras* y _otras dos_', '<b>dos palabras</b> y <i>otras dos</i>'],
  ['*ñandú* _🔥_ `a b`', '<b>ñandú</b> <i>🔥</i> <code>a b</code>'],
  ['**also bold**', '<b>also bold</b>'],
]));
test('one inside another', () => all([
  ['*bold _and italic_*', '<b>bold <i>and italic</i></b>'],
  ['_italic *and bold*_', '<i>italic <b>and bold</b></i>'],
  ['*_~all~_*', '<b><i><s>all</s></i></b>'],
  ['~*x* y~', '<s><b>x</b> y</s>'],
  ['~_x_~', '<s><i>x</i></s>'],
  ['**_x_**', '<b><i>x</i></b>'],
  ['*run `npm *x*` now*', '<b>run <code>npm *x*</code> now</b>'],
  ['```*x* _y_ `z` ```', '<code>*x* _y_ `z` </code>'],
]));
test('handles begin with the sign that strikes, and are not struck', () => {
  for (const text of ['~fulano', '~fulano y ~mengana', '~fulano, ~mengana', '~fulano,~mengana y ~zutano.', '(~fulano/~mengana)', '~some_handle_', '~_foo_ and ~_bar_', '~fulano ~', '¿~fulano? ~mengana!', '~~fulano~~', '~fulano\n~mengana~x']) assert.equal(seen(partsOf(text)), text, text);
  all([['~fulano dijo ~que no~', '~fulano dijo <s>que no</s>'], ['~que no~ dijo ~fulano', '<s>que no</s> dijo ~fulano'], ['*~fulano* y _~mengana_', '<b>~fulano</b> y <i>~mengana</i>'], ['- ~fulano\n- ~mengana', '<ul><li>~fulano</li><li>~mengana</li></ul>']]);
});
test('lists, numbers and quotes', () => all([
  ['- uno\n- dos', '<ul><li>uno</li><li>dos</li></ul>'],
  ['* uno\n* *dos*', '<ul><li>uno</li><li><b>dos</b></li></ul>'],
  ['1. uno\n2. dos\n10. diez', '<ol><li 1>uno</li><li 2>dos</li><li 10>diez</li></ol>'],
  ['> una _cita_\n> de dos', '<blockquote>una <i>cita</i>\nde dos</blockquote>'],
  ['hay:\n- uno\n- dos\nlisto', 'hay:<ul><li>uno</li><li>dos</li></ul>listo'],
  ['hay:\n\n- uno\n\nlisto', 'hay:\n\n<ul><li>uno</li></ul>\nlisto'],
  ['- a\n1. b\n> c', '<ul><li>a</li></ul><ol><li 1>b</li></ol><blockquote>c</blockquote>'],
  ['- a\n\n- b', '<ul><li>a</li></ul>\n<ul><li>b</li></ul>'],
  ['mira\n```\nif (x) {\n  y\n}\n```\nves', 'mira<pre>if (x) {\n  y\n}</pre>ves'],
  ['- ver `- x`', '<ul><li>ver <code>- x</code></li></ul>'],
]));
test('what is not a sign stays as it was typed', () => {
  for (const text of ['a_file_name.txt', '__init__', '2*3*4', '5 * 3 * 2', '5*3 and 2*4', 'f***ing', '**** you ****', '*_*', '*-*', '>_< ^_^ T_T', '@_foo_', '/*comment*/', '*.js and *.ts',
    '** no **', '* no*'.slice(1), ' _ no _', '**', '****', '``', '```', '` `', '``````', '*half', 'half*', '*one\ntwo*', '`one\ntwo`', '<b>x</b>', '&lt;', '', ' ', '\\*x\\*', '_a_b', '~', '~~',
    '-uno', '-', '- ', '-5 grados', '1.5 kilos', '1.', '1) uno', '2024. un año', '>uno', '> ', '>', ' - no', 'a - b', 'a\n-b']) assert.equal(seen(partsOf(text)), text, text);
});
test('an address keeps its own signs, and can be inside', () => all([
  ['https://x.com/a_b_c and _this_', '<a>https://x.com/a_b_c</a> and <i>this</i>'],
  ['*https://x.com/a*', '<b><a>https://x.com/a</a></b>'],
  ['~https://x.com/~foo~', '<s><a>https://x.com/~foo</a></s>'],
  ['https://x.com/~foo', '<a>https://x.com/~foo</a>'],
  ['_see https://x.com/a_b_', '<i>see <a>https://x.com/a_b</a></i>'],
  ['https://x.com/a_', '<a>https://x.com/a_</a>'],
  ['*www.x.com*.', '<b><a>www.x.com</a></b>.'],
  ['- https://x.com', '<ul><li><a>https://x.com</a></li></ul>'],
  ['_x\nhttps://x.com/a_', '_x\n<a>https://x.com/a_</a>'],
  ['(https://x.com/a(b)))...', '(<a>https://x.com/a(b)</a>))...'],
  ['`https://x.com`', '<code>https://x.com</code>'],
  ['look (https://remilia.net/a_(b)), www.miladymaker.net. not javascript:alert(1)', 'look (<a>https://remilia.net/a_(b)</a>), <a>www.miladymaker.net</a>. not javascript:alert(1)'],
]));
test('an address only leads to the web', () => {
  for (const text of ['javascript:alert(1)', 'data:text/html,x', '*javascript:alert(1)*']) assert.ok(!seen(partsOf(text)).includes('<a>'));
  assert.equal(partsOf('www.x.com/a')[0].to, 'https://www.x.com/a');
});
test('while it is written every sign is there, and nothing typed is lost', () => {
  const bits = ['*', '**', '***', '_', '~', '`', '```', ' ', '\n', '\n- ', '\n1. ', '\n> ', '- ', '> ', 'a', 'ñ', '🔥', 'www.x.com', 'https://x.com/a_b', '(', ')', '.'];
  let seed = 7;
  const next = (n) => { seed = (seed * 1103515245 + 12345) % 2 ** 31; return seed % n; };
  const bare = (s) => s.replace(/[^\p{L}🔥]/gu, '');
  let some = 0;
  for (let i = 0; i < 30_000; i++) {
    const text = Array.from({ length: 1 + next(14) }, () => bits[next(bits.length)]).join('');
    const typed = typedOf(text);
    if (typed) { some++; assert.equal(letters(typed), text); }
    assert.equal(bare(plainOf(text)), bare(text), JSON.stringify(text));
    assert.equal(bare(letters(partsOf(text))), bare(text), JSON.stringify(text));
  }
  assert.ok(some > 5000);
  assert.equal(typedOf('nothing, ~fulano, https://x.com/a_b'), null);
});
test('the words alone', () => {
  assert.equal(plainOf('*hey* _you_, `x` ~y~ https://x.com/a_b'), 'hey you, x y https://x.com/a_b');
  assert.equal(plainOf('- uno\n* dos\n3. tres\n> cita'), '• uno\n• dos\n3. tres\ncita');
});
test('nobody hangs an app with a message full of signs', () => {
  for (const bit of ['*a ', '**a ', '_a ', '~a ', '~a~b', '*', '_', '~', '`', '`a', '```', '```a', '``` ', '*a _b ~c ', '***a ', 'www.', '*a* ', '_https://x.com/_ ', '*(', '**(', '_( ', '~(', '*( ~) _', '(* *', '*a (', '_a* ', '**a* ', '***', 'https://x.com/ ', '`a` ', 'a\n', '- a\n', '1. *a*\n', '> _\n', '\n', '- \n']) {
    // Far more than a message can hold: if it read the same thing again and again, it would take many seconds.
    for (const text of [bit.repeat(Math.ceil(200_000 / bit.length)), `https://x.com/${bit.trim().repeat(Math.ceil(200_000 / bit.length))}`, `https://x.com/${')'.repeat(100_000)}`]) for (const read of [partsOf, typedOf]) {
      const once = () => { const began = performance.now(); read(text); return performance.now() - began; };
      let took = once();
      if (took > 1000) took = Math.min(took, once());      // this computer may have been busy
      assert.ok(took < 2000, `${JSON.stringify(bit)}: ${Math.round(took)} ms`);
    }
  }
});
test('the people a text names, and not what only looks like it', async () => {
  const { namedIn, nameBefore, pokeIn } = await import('../words.js');
  for (const [text, names] of [['hey ~Ana, and ~b_c.', ['ana', 'b_c']], ['~ana ~ana', ['ana']], ['~struck~ and ~ana', ['ana']], ['*~ana* _~b_', ['ana', 'b']], ['`~ana` https://x.y/~ana a~ana ~~ana', []], ['~5 min', ['5']], ['~', []], ['~a.b-c!', ['a.b-c']]]) assert.deepEqual(namedIn(text), names, text);
  assert.deepEqual([nameBefore('hey ~an'), nameBefore('~'), nameBefore('a~an'), nameBefore('~an ')], [{ from: 4, text: 'an' }, { from: 0, text: '' }, null, null]);
  for (const [text, asked] of [['/poke', { name: null, more: false }], ['/Poke ~ana', { name: 'ana', more: false }], ['/poke ana', { name: 'ana', more: false }], ['/poke ~', { name: null, more: false }], ['/poke ~ana hola', { name: 'ana', more: true }], ['/poked', null], ['a /poke', null]]) assert.deepEqual(pokeIn(text), asked, text);
});
