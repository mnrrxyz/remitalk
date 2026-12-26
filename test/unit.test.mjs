// node --test test/unit.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { random, toB64, utf8 } from '../bytes.js';
import { checkProof, commitment, handleOf, keyId } from '../proof.js';
import { checkEntry, holdAccountKey, lockMessage, makeAccountKey, makeDeviceKey, openMessage, sharedKey, signEntry } from '../keys.js';
import { backupSecret, makeBackupKey, makeBox, makeVault, openBox, openVault } from '../vault.js';
import { makeIssuer } from './issuer.mjs';

const issuer = 'https://issuer.example';
const clientId = 'app';
const real = await makeIssuer(issuer);
const options = { jwks: real.jwks, issuer, clientId };
const [device, account] = [await makeDeviceKey(), await makeAccountKey()];
const keys = { ticket: 'ticket', salt: 'salt', deviceKey: device.publicKey, accountKey: account.publicKey };
const proofWith = async (claims, header, who = real) =>
  ({ ...keys, idToken: await who.sign({ aud: clientId, sub: 'someone', nonce: await commitment(keys), ...claims }, header) });
const rejects = async (proof, reason, more) => assert.rejects(checkProof(proof, { ...options, ...more }), reason);

// --- proof
test('a correct proof passes and names the account', async () => assert.equal((await checkProof(await proofWith(), options)).claims.sub, 'someone'));
test('rejects an account key swapped by the server', async () => rejects({ ...(await proofWith()), accountKey: (await makeAccountKey()).publicKey }, /other keys/));
test('rejects a swapped device key, salt or ticket', async () => {
  const proof = await proofWith();
  for (const change of [{ deviceKey: (await makeDeviceKey()).publicKey }, { salt: 'x' }, { ticket: 'x' }]) await rejects({ ...proof, ...change }, /other keys/);
});
test('rejects tokens for another app, or from another issuer', async () => {
  await rejects(await proofWith({ aud: 'other' }), /another app/);
  await rejects(await proofWith({ aud: [clientId, 'other'], azp: 'other' }), /another app/);
  await rejects(await proofWith({ iss: 'https://other.example' }), /another server/);
});
test('an old proof still tells contacts whose key it is, but is no good to log in', async () => {
  const old = await proofWith({ iat: 1000, exp: 1300 });
  await checkProof(old, options);
  await rejects(old, /expired/, { now: Date.now() / 1000 });
});
test('rejects dates in the future, foreign signatures and algorithms outside the list', async () => {
  await rejects(await proofWith({ iat: Date.now() / 1000 + 3600 }), /future/);
  await rejects(await proofWith({}, undefined, await makeIssuer(issuer)), /signature is not valid/);
  for (const alg of ['none', 'HS256', 'constructor']) await rejects(await proofWith({}, { alg, kid: 'test' }), /algorithm/);
});
test('rejects claims edited after signing', async () => {
  const proof = await proofWith();
  const [header, claims, signature] = proof.idToken.split('.');
  const edited = toB64(utf8(JSON.stringify({ ...JSON.parse(Buffer.from(claims, 'base64url')), sub: 'someone-else' })));
  await rejects({ ...proof, idToken: [header, edited, signature].join('.') }, /signature is not valid/);
});
test('takes the handle from userHandle and never from displayName', () => {
  assert.equal(handleOf({ rich_data: JSON.stringify({ userHandle: 'fulano', displayName: 'mengana' }) }), 'fulano');
  assert.equal(handleOf({ rich_data: JSON.stringify({ displayName: 'mengana' }) }), null);
  assert.equal(handleOf({}), null);
});

// --- entering
test('a device enters only with its own key and this challenge', async () => {
  const signature = await signEntry(device.privateKey, 'now');
  assert.equal(await checkEntry(device.publicKey, 'now', signature), true);
  assert.equal(await checkEntry(device.publicKey, 'later', signature), false);
  assert.equal(await checkEntry((await makeDeviceKey()).publicKey, 'now', signature), false);
});

// --- messages
async function pair() {
  const [a, b] = [await makeAccountKey(), await makeAccountKey()];
  const ids = [await keyId(a.publicKey), await keyId(b.publicKey)];
  return {
    ids, a, b,
    fromA: await sharedKey(await holdAccountKey(a.privateJwk), b.publicKey, ids),
    fromB: await sharedKey(await holdAccountKey(b.privateJwk), a.publicKey, [ids[1], ids[0]]),
    envelope: { id: 'm1', from: 'A', to: 'B', fromKey: ids[0], toKey: ids[1] },
  };
}
test('what one locks, the other opens', async () => {
  const { fromA, fromB, envelope } = await pair();
  assert.deepEqual(await openMessage(fromB, await lockMessage(fromA, envelope, { type: 'text', text: 'hola 私信' })), { type: 'text', text: 'hola 私信' });
});
test('nobody else opens it', async () => {
  const { fromA, envelope } = await pair();
  const other = await pair();
  await assert.rejects(openMessage(other.fromB, await lockMessage(fromA, envelope, { type: 'text', text: 'x' })), /does not open/);
});
test('the server cannot change who wrote, to whom, which message it is, or what it says', async () => {
  const { fromA, fromB, envelope } = await pair();
  const message = await lockMessage(fromA, envelope, { type: 'text', text: 'x' });
  for (const change of [{ from: 'B', to: 'A' }, { from: 'C' }, { id: 'm2' }, { fromKey: 'k' }, { toKey: 'k' }]) await assert.rejects(openMessage(fromB, { ...message, ...change }), /does not open/);
  const bytes = Buffer.from(message.box, 'base64url');
  bytes[3] ^= 1;
  await assert.rejects(openMessage(fromB, { ...message, box: toB64(bytes) }), /does not open/);
});
test('the box does not show the text, its type or its length', async () => {
  const { fromA, envelope } = await pair();
  const [short, long] = [await lockMessage(fromA, envelope, { type: 'text', text: 'ok' }), await lockMessage(fromA, envelope, { type: 'text', text: 'a much longer message '.repeat(8) })];
  assert.equal(short.box.length, long.box.length);
  assert.doesNotMatch(JSON.stringify(long), /text|longer/);
});
test('the same text never looks the same twice', async () => {
  const { fromA, envelope } = await pair();
  const content = { type: 'text', text: 'x' };
  assert.notEqual((await lockMessage(fromA, envelope, content)).box, (await lockMessage(fromA, envelope, content)).box);
});
test('once held, the account key cannot be read back', async () => {
  await assert.rejects(crypto.subtle.exportKey('jwk', await holdAccountKey(account.privateJwk)));
});

// --- vault
test('any box opens the vault, and gives back the account key', async () => {
  const [passkey, backup] = [random(), makeBackupKey()];
  const { vaultKey, sealed } = await makeVault(account.privateJwk);
  const boxes = [await makeBox('passkey', passkey, vaultKey, { id: 'p1' }), await makeBox('backup', backupSecret(backup), vaultKey)];
  for (const [box, secret] of [[boxes[0], passkey], [boxes[1], backupSecret(backup)]]) assert.deepEqual(await openVault(await openBox(box, secret), sealed), account.privateJwk);
});
test('nothing else opens it, and a box of one kind does not pass for another', async () => {
  const secret = random();
  const { vaultKey, sealed } = await makeVault(account.privateJwk);
  const box = await makeBox('passkey', secret, vaultKey);
  await assert.rejects(openBox(box, random()), /does not open/);
  await assert.rejects(openBox({ ...box, kind: 'backup' }, secret), /not the backup key/);
  await assert.rejects(openVault(random(), sealed), /does not open/);
  assert.doesNotMatch(JSON.stringify({ sealed, box }), new RegExp(account.privateJwk.d));
});
test('a backup key can be typed carelessly, and does not look like a seed phrase', () => {
  const key = makeBackupKey();
  assert.match(key, /^REMITALK(-[0-9A-Z]{4}){8}$/);
  assert.deepEqual(backupSecret(` ${key.toLowerCase().replaceAll('-', ' ')} `), backupSecret(key));
  assert.throws(() => backupSecret('twelve words that somebody keeps for a wallet and should never type here'), /starts with REMITALK/);
  assert.throws(() => backupSecret(key.slice(0, -1)), /eight groups/);
});
