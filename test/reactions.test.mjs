// Reactions: what each side sees, what someone who cheats can do, and that for the server they are messages like any other.
// node --test test/reactions.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { gather } from '../order.js';
import { world } from './helpers.mjs';

const calm = (ms = 40) => new Promise((ok) => setTimeout(ok, ms));
const given = (name, run) => test(name, async () => { const w = await world({ watch: true }); try { await run(w); assert.deepEqual(w.errors, []); } finally { w.end(); } });
async function two(w) {
  const a = await w.join('fulano');
  const b = await w.join('mengana', a);
  await calm(80);
  return [a, b];
}
// What one sees: each message, and who reacted with what.
const seen = async (one, other) => { await calm(); return (await one.history(other.me.sub)).messages.map((m) => [m.deleted ? 'deleted' : m.content.text, ...(m.reactions ?? []).map((r) => `${r.from === one.me.sub ? 'me' : 'them'} ${r.emoji}`).sort()]); };
const raw = (one, other, more) => one.queue(other.me.sub, { type: 'react', once: String(Math.random()), ...more });

given('one can react, change it and take it back, and both see the same', async (w) => {
  const [a, b] = await two(w);
  const hi = await a.send(b.me.sub, 'hi');
  await calm();
  await b.react(a.me.sub, hi.id, '🔥');
  await a.react(b.me.sub, hi.id, '🪲');
  assert.deepEqual(await seen(a, b), [['hi', 'me 🪲', 'them 🔥']]);
  assert.deepEqual(await seen(b, a), [['hi', 'me 🔥', 'them 🪲']]);
  await b.react(a.me.sub, hi.id, '👍');
  assert.deepEqual(await seen(a, b), [['hi', 'me 🪲', 'them 👍']]);
  await b.react(a.me.sub, hi.id, null);
  assert.deepEqual(await seen(a, b), [['hi', 'me 🪲']]);
  assert.deepEqual(await seen(b, a), [['hi', 'them 🪲']]);
  await a.erase(b.me.sub, hi.id);
  assert.deepEqual(await seen(b, a), [['deleted']]);
});

given('a reaction is not one more unread message, rings nowhere, and the list says it until something else is said', async (w) => {
  const [a, b] = await two(w);
  let now = Date.now();
  w.hub.now = () => (now += 10_000);
  await a.notify('https://web.push.apple.com/fulano');
  const hi = await a.send(b.me.sub, 'hi');
  await calm();
  await a.watching(false);
  await b.react(a.me.sub, hi.id, '😹');
  await calm();
  assert.deepEqual(w.pushed, []);
  const row = async (one) => (await one.chats()).map((c) => [c.last.content?.text, c.unread, c.latest && `${c.latest.from === one.me.sub ? 'me' : 'them'} ${c.latest.emoji} ${c.latest.to.content.text}`]);
  assert.deepEqual(await row(a), [['hi', 0, 'them 😹 hi']]);
  assert.deepEqual(await row(b), [['hi', 1, 'me 😹 hi']]);
  await b.react(a.me.sub, hi.id, null);
  await calm();
  assert.deepEqual(await row(a), [['hi', 0, null]]);
  await b.react(a.me.sub, hi.id, '😹');
  await b.send(a.me.sub, 'more');
  await calm();
  assert.equal(w.pushed.length, 1);
  assert.deepEqual(await row(a), [['more', 1, null]]);
});

given('nobody can put other words there, nor react to what is not there', async (w) => {
  const [a, b] = await two(w);
  const hi = await a.send(b.me.sub, 'hi');
  await calm();
  for (const emoji of ['call 555', '🔥🔥', '', 7, { toString: 'x' }, ['🔥'], undefined, '<b>']) await raw(b, a, { to: hi.id, emoji });
  for (const to of [undefined, 'x', 7, 'A'.repeat(43), { id: hi.id }]) await raw(b, a, { to, emoji: '🔥' });
  assert.deepEqual(await seen(a, b), [['hi']]);
  assert.deepEqual((await a.chats()).map((c) => [c.last.content.text, c.latest, c.unread]), [['hi', null, 0]]);
  await b.react(a.me.sub, hi.id, '🔥');
  await raw(b, a, { to: hi.id, emoji: 'call 555' });      // the last one counts, and it is none
  assert.deepEqual(await seen(a, b), [['hi']]);
});

given('for the server a reaction is a message like any other, and says nothing', async (w) => {
  const [a, b] = await two(w);
  const hi = await a.send(b.me.sub, 'hi');
  await calm();
  const line = w.lines.findIndex((l) => l.said.some((s) => s.up && JSON.parse(s.text).ask === 'post'));
  await a.react(b.me.sub, hi.id, '🪲');
  await a.send(b.me.sub, 'ok');
  const posts = w.lines[line].said.filter((s) => s.up).map((s) => JSON.parse(s.text)).filter((m) => m.ask === 'post');
  assert.equal(posts.length, 3);
  const shape = (p) => JSON.stringify(p, (k, v) => (typeof v === 'string' ? v.length : typeof v === 'number' ? 0 : v));
  assert.deepEqual(new Set(posts.map(shape)).size, 1);      // the same parts, of the same size
  assert.notEqual(posts[1].bell, posts[0].bell);
  assert.equal(posts[2].bell, posts[0].bell);
  assert.doesNotMatch(w.log.join('\n'), /🪲|react/);
});

given('one that is far up is found when it is brought, and the reaction is there', async (w) => {
  const [a, b] = await two(w);
  const first = await a.send(b.me.sub, 'the first');
  for (let i = 0; i < 60; i++) await a.send(b.me.sub, `n${i}`);
  await b.react(a.me.sub, first.id, '🤍');
  await calm();
  const again = Object.assign(w.device(b.keys, b.store), { keys: b.keys });
  b.stop();
  await again.start();
  assert.equal((await again.chats())[0].last.content.text, 'n59');
  assert.deepEqual((await again.everything(a.me.sub))[0].reactions, [{ from: again.me.sub, emoji: '🤍' }]);
});

test('a message that is missing before a reaction is not hidden by it', () => {
  const text = (id, more) => ({ id, from: 'a', content: { type: 'text', text: id }, ...more });
  const react = (to, emoji, more) => ({ id: `r${to}${emoji}`, from: 'b', content: { type: 'react', to, emoji }, ...more });
  assert.deepEqual(gather([text('x'), react('x', '🔥', { missing: true }), text('y')]).all.map((m) => !!m.missing), [false, true]);
  const { all, lost, latest } = gather([text('x'), react('x', '🔥', { missing: true })]);
  assert.deepEqual([all.length, lost, latest.emoji], [1, true, '🔥']);
});
