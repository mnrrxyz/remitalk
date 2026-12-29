// What someone writes: what is a sign, and what is not. node --test test/words.test.mjs
import assert from 'node:assert/strict';
import test from 'node:test';
import { partsOf, plainOf } from '../words.js';

// Each part between angle brackets, to read it at a glance.
const seen = (parts) => parts.map((one) => (typeof one === 'string' ? one : `<${one.as}>${seen(one.of)}</${one.as}>`)).join('');
const all = (cases) => { for (const [typed, shown] of cases) assert.equal(seen(partsOf(typed)), shown, typed); };

test('bold, italic, underline and code', () => all([
  ['**bold** *italic* _under_ `code`', '<b>bold</b> <i>italic</i> <u>under</u> <code>code</code>'],
  ['¿**sí**? (*no*), “_tal vez_”.', '¿<b>sí</b>? (<i>no</i>), “<u>tal vez</u>”.'],
  ['**dos palabras** y *otras dos*', '<b>dos palabras</b> y <i>otras dos</i>'],
  ['**ñandú** *🔥* `a b`', '<b>ñandú</b> <i>🔥</i> <code>a b</code>'],
]));
test('one inside another', () => all([
  ['**bold *and italic***', '<b>bold <i>and italic</i></b>'],
  ['*italic **and bold***', '<i>italic <b>and bold</b></i>'],
  ['***both***', '<b><i>both</i></b>'],
  ['**a *b* c** d', '<b>a <i>b</i> c</b> d'],
  ['*a **b** c*', '<i>a <b>b</b> c</i>'],
  ['_**x** y_', '<u><b>x</b> y</u>'],
  ['**_x_**', '<b><u>x</u></b>'],
  ['_*x*_', '<u><i>x</i></u>'],
  ['**run `npm **x**` now**', '<b>run <code>npm **x**</code> now</b>'],
]));
test('what is not a sign stays as it was typed', () => {
  for (const text of ['a_file_name.txt', '__init__', '2*3*4', '5 * 3 * 2', '5*3 and 2*4', 'f***ing', '**** you ****', '*_*', '*-*', '>_< ^_^ T_T', '~some_handle_', '~_foo_ and ~_bar_', '@_foo_', '/*comment*/', '*.js and *.ts', '* one\n* two',
    '** no **', '* no *', '_ no _', '**', '****', '``', '```', '` `', '**half', 'half**', '*one\ntwo*', '**one\ntwo**', '`one\ntwo`', '<b>x</b>', '&lt;', '', ' ', '\\*x\\*', '```x```', '_a_b']) assert.equal(seen(partsOf(text)), text, text);
});
test('an address keeps its own signs, and can be inside', () => all([
  ['https://x.com/a_b_c and _this_', '<a>https://x.com/a_b_c</a> and <u>this</u>'],
  ['**https://x.com/a**', '<b><a>https://x.com/a</a></b>'],
  ['_see https://x.com/a_b_', '<u>see <a>https://x.com/a_b</a></u>'],
  ['https://x.com/a_', '<a>https://x.com/a_</a>'],
  ['*www.x.com*.', '<i><a>www.x.com</a></i>.'],
  ['_x_ https://x.com/a_', '<u>x</u> <a>https://x.com/a</a>_'],
  ['_x\nhttps://x.com/a_', '_x\n<a>https://x.com/a_</a>'],
  ['(https://x.com/a(b)))...', '(<a>https://x.com/a(b)</a>))...'],
  ['`https://x.com`', '<code>https://x.com</code>'],
  ['look (https://remilia.net/a_(b)), www.miladymaker.net. not javascript:alert(1)', 'look (<a>https://remilia.net/a_(b)</a>), <a>www.miladymaker.net</a>. not javascript:alert(1)'],
]));
test('an address only leads to the web', () => {
  for (const text of ['javascript:alert(1)', 'data:text/html,x', '**javascript:alert(1)**']) assert.ok(!seen(partsOf(text)).includes('<a>'));
  assert.equal(partsOf('www.x.com/a')[0].to, 'https://www.x.com/a');
});
test('nothing typed is lost: only the signs are', () => {
  const bits = ['*', '**', '***', '_', '`', ' ', '\n', 'a', 'ñ', '🔥', '~', 'www.x.com', 'https://x.com/a_b', '(', ')', '.'];
  let seed = 7;
  const next = (n) => { seed = (seed * 1103515245 + 12345) % 2 ** 31; return seed % n; };
  const letters = (s) => s.replace(/[*_`]/g, '');
  for (let i = 0; i < 20_000; i++) {
    const text = Array.from({ length: 1 + next(14) }, () => bits[next(bits.length)]).join('');
    assert.equal(letters(plainOf(text)), letters(text), JSON.stringify(text));
  }
});
test('the words alone', () => {
  assert.equal(plainOf('**hey** *you*, `x` _y_ https://x.com/a_b'), 'hey you, x y https://x.com/a_b');
});
test('nobody hangs an app with a message full of signs', () => {
  for (const bit of ['*a ', '**a ', '_a ', '*', '_', '`', '`a', '*a _b **c ', '***a ', 'www.', '*a* ', '_https://x.com/_ ', '*(', '**(', '_( ', '*( **) _', '(* *', '*a (', '_a* ', '**a* ', '***', 'https://x.com/ ', '`a` ', 'a\n']) {
    // Far more than a message can hold: if it read the same thing again and again, it would take many seconds.
    for (const text of [bit.repeat(Math.ceil(200_000 / bit.length)), `https://x.com/${bit.trim().repeat(Math.ceil(200_000 / bit.length))}`, `https://x.com/${')'.repeat(100_000)}`]) {
      const took = Math.min(...[1, 2].map(() => { const began = performance.now(); partsOf(text); return performance.now() - began; }));
      assert.ok(took < 2000, `${bit}: ${Math.round(took)} ms`);
    }
  }
});
