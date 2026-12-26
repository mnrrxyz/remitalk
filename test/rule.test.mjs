// The rule: whoever runs RemiTalk must not be able to read anyone's messages.
// People write marked words. Then everything the server ever had is searched for them: the database file, every byte that
// crossed the network in both directions, and whatever was printed.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { world } from './helpers.mjs';

const MARKS = ['zanahoria-violeta', 'MURCIELAGO 77', '私信秘密'];
// How a word could be hiding: as it is, or in the usual encodings, at any alignment.
function disguises(word) {
  const bytes = Buffer.from(word);
  const found = [word, JSON.stringify(word).slice(1, -1), encodeURIComponent(word), bytes.toString('hex'), Buffer.from(word, 'utf16le').toString('latin1')];
  for (let shift = 0; shift < 3; shift++) {
    const b64 = Buffer.concat([Buffer.alloc(shift), bytes]).toString('base64').slice(shift ? shift + 1 : 0).replace(/=+$/, '').slice(0, -1);
    found.push(b64, b64.replace(/\+/g, '-').replace(/\//g, '_'));
  }
  return found;
}
const search = (places, words) => Object.entries(places).flatMap(([place, content]) => words.flatMap((word) => disguises(word).filter((d) => content.includes(d)).map((d) => `${word} in ${place} as ${d}`)));

test('nothing the server had contains a message or a key', async () => {
  const folder = await mkdtemp(join(tmpdir(), 'remitalk-rule-'));
  const printed = [];
  const print = {};
  for (const name of ['log', 'info', 'warn', 'error', 'debug']) { print[name] = console[name]; console[name] = (...a) => printed.push(a.join(' ')); }
  const w = await world({ file: join(folder, 'db'), watch: true });
  let secrets;
  try {
    const a = await w.join('fulano');
    const fresh = [];
    const b = await w.join('mengana', a);
    const backup = await a.addBackupKey();
    const { sub } = (await a.find('mengana')).person;
    for (const word of MARKS) { await a.send(sub, `hey ${word}`); await b.send(a.me.sub, `${word}, really?`); }
    const { id } = await a.send(sub, `${MARKS[0]} deleted`);
    await a.ask('erase', { with: sub, id });
    const phone = w.device(a.keys);
    await phone.start();
    await w.login(phone, 'fulano');
    await phone.open();
    assert.equal((await phone.everything(sub)).filter((m) => m.content).length, 6);   // they were really written, and really read
    const vault = await a.ask('vault');
    const vaultKey = await a.vaultKey(vault);
    const { openVault } = await import('../vault.js');
    secrets = [backup, backup.replace('REMITALK-', '').replaceAll('-', ''), (await openVault(vaultKey, vault.sealed)).d, Buffer.from(vaultKey).toString('base64url'), ...[...a.keys.secrets.values(), ...b.keys.secrets.values()].map((s) => Buffer.from(s).toString('base64url')), ...fresh];
    assert.deepEqual(w.errors, []);
  } finally {
    w.end();
    w.sql.db.close();
    Object.assign(console, print);
  }
  const places = { 'what was printed': printed.join('\n'), 'the network': w.log.join('\n') };
  for (const file of await readdir(folder)) places[`the file ${file}`] = (await readFile(join(folder, file))).toString('latin1') + (await readFile(join(folder, file))).toString('utf8');
  await rm(folder, { recursive: true });
  assert.ok(places['the network'].length > 10_000 && places['the file db'].length > 10_000, 'the search looked at something');
  assert.deepEqual(search(places, MARKS), []);
  assert.deepEqual(secrets.filter((s) => Object.values(places).some((p) => p.includes(s))), []);
});

test('the search does find words when they are there', () => {
  for (const word of MARKS) {
    for (const hidden of [`x ${word} y`, Buffer.from(`ab${word}cd`).toString('base64'), Buffer.from(`a${word}`).toString('base64url'), Buffer.from(word).toString('hex')]) assert.notDeepEqual(search({ here: hidden }, [word]), [], hidden);
  }
});

test('the server’s code does not even load what opens messages or vaults', async () => {
  const code = await readFile(new URL('../server/hub.js', import.meta.url), 'utf8');
  assert.doesNotMatch(code, /openMessage|lockMessage|sharedKey|openVault|openBox|vault\.js|console\./);
});
