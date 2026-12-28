// What the tests of groups share: groups.test.mjs and seats.test.mjs.
import test from 'node:test';
import assert from 'node:assert/strict';
import { random, sha256, toB64 } from '../bytes.js';
import { lockFor } from '../seats.js';
import { world } from './helpers.mjs';

export const calm = (ms = 30) => new Promise((ok) => setTimeout(ok, ms));
export const given = (name, run) => test(name, async () => { const w = await world(); try { await run(w); assert.deepEqual(w.errors, []); } finally { w.end(); } });
export const words = (list) => list.messages.map((m) => (m.deleted ? '(deleted)' : m.content.type === 'note' ? `[${m.content.what}]` : m.content.text ?? m.content.type));
export const said = async (one, id) => words(await one.history(id, Infinity)).filter((x) => !x.startsWith('['));
// Until everyone's app has done what it does by itself.
export async function quiet(...all) { for (let i = 0; i < 6; i++) { await calm(25); for (const one of all) await one.groups.idle(); } }
export async function elsewhere(w, one, handle) { const phone = w.device(one.keys); await phone.start(); await w.login(phone, handle); await phone.open(); await phone.chats(); return phone; }
export async function again(one) { one.stop(); await calm(); await one.start(); await one.chats(); await one.groups.idle(); assert.equal(one.groups.wrong, null); }
// Four people. `friends`: whether they are, on RemiliaNET.
export async function four(w, friends = true) {
  const a = await w.join('fulano');
  const all = [a];
  for (const handle of ['mengana', 'zutano', 'perengano']) all.push(await w.join(handle, a));
  for (const one of all) { await one.update(); one.isFriend = () => friends; }
  return all;
}
export async function group(w, people, name = 'thursday films') {
  const id = await people[0].makeGroup({ name, subs: people.slice(1).map((p) => p.me.sub) });
  await quiet(...people);
  return id;
}
export const members = async (one, id) => (await one.groupOf(id)).members.map((m) => m.sub).sort();
export const g = (one, id) => one.groups.all.get(id);


export const forge = async (one, id, content, more = {}) => {      // a row made by hand, with an app of one's own
  const { state } = g(one, id);
  const locked = await lockFor({ ...one.groups.ctx(), ...more.ctx }, { ...state, ...more.state }, { once: toB64(random(16)), at: Date.now(), n: state.n + 1, k: state.k + 1, ...content });
  await one.quiet('post', { box: state.room.box, message: { ...locked, kept: more.kept, eraser: await sha256(toB64(random())) }, turn: one.turn });
  await calm();
  return locked;
};
export const rowsOf = async (one, id) => (await one.quiet('read', { box: g(one, id).room.box, before: 1e9, limit: 100 })).messages;
export async function startOver(w, one, handle) { const fresh = w.device(one.keys); await fresh.start(); await w.login(fresh, handle); await fresh.startOver(); await fresh.lock('passkey'); await fresh.chats(); fresh.isFriend = () => true; await fresh.groups.idle(); return fresh; }
