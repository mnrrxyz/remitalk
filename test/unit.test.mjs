// node --test test/unit.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { random, toB64, utf8 } from '../bytes.js';
import { checkProof, commitment, handleOf, makeKey, makeProof } from '../identity.js';
import { fingerprint, lock, unlock } from '../vault.js';
import { makeIssuer } from './fake-remilia.mjs';

const issuer = 'https://issuer.example';
const clientId = 'app';
const real = await makeIssuer(issuer);
const key = await makeKey();
const salt = 'salt';
const nonce = await commitment(key.publicKey, salt);
const options = { jwks: real.jwks, issuer, clientId };
const proofWith = async (claims, header, who = real) =>
  makeProof({ idToken: await who.sign({ aud: clientId, nonce, ...claims }, header), ...key, salt });
const rejects = async (proof, reason) => assert.rejects(checkProof(proof, options), reason);

test('a correct proof passes and names the account', async () => assert.equal((await checkProof(await proofWith(), options)).sub, 'made-up-account'));
test('rejects a key swapped by the server', async () => rejects({ ...(await proofWith()), publicKey: (await makeKey()).publicKey }, /another key/));
test('rejects a proof copied without the private key', async () => {
  const proof = await proofWith();
  const { signature } = await makeProof({ idToken: proof.idToken, privateKey: (await makeKey()).privateKey, publicKey: key.publicKey, salt });
  await rejects({ ...proof, signature }, /private key/);
});
test('rejects a changed salt', async () => rejects({ ...(await proofWith()), salt: 'x' }, /another key/));
test('rejects a token for another app', async () => rejects(await proofWith({ aud: 'other' }), /another app/));
test('rejects a shared token issued to another app', async () => rejects(await proofWith({ aud: [clientId, 'other'], azp: 'other' }), /another app/));
test('rejects another issuer', async () => rejects(await proofWith({ iss: 'https://other.example' }), /another server/));
test('rejects an expired token', async () => rejects(await proofWith({ exp: 1000 }), /expired/));
test('rejects a signature made by someone else', async () => rejects(await proofWith({}, undefined, await makeIssuer(issuer)), /signature is not valid/));
test('rejects algorithms outside the list', async () => {
  for (const alg of ['none', 'HS256', 'constructor']) await rejects(await proofWith({}, { alg, kid: 'test' }), /algorithm/);
});
test('rejects claims edited after signing', async () => {
  const [header, claims, signature] = (await proofWith()).idToken.split('.');
  const edited = toB64(utf8(JSON.stringify({ ...JSON.parse(Buffer.from(claims, 'base64url')), sub: 'someone-else' })));
  await rejects(await makeProof({ idToken: [header, edited, signature].join('.'), ...key, salt }), /signature is not valid/);
});
test('takes the handle from userHandle and never from displayName', () => {
  assert.equal(handleOf({ rich_data: JSON.stringify({ userHandle: 'fulano', displayName: 'mengana' }) }), 'fulano');
  assert.equal(handleOf({ rich_data: JSON.stringify({ displayName: 'mengana' }) }), null);
  assert.equal(handleOf({}), null);
});

test('a vault opens with the secret that locked it, and gives back the same thing', async () => {
  const secret = random();
  const content = random();
  const opened = await unlock(secret, await lock(secret, content));
  assert.deepEqual(opened, content);
  assert.equal(await fingerprint(opened), await fingerprint(content));
});
test('a vault does not open with another secret, or if it was touched', async () => {
  const secret = random();
  const vault = await lock(secret, random());
  await assert.rejects(unlock(random(), vault), /does not open/);
  for (const field of ['salt', 'iv', 'box']) {
    const bytes = Buffer.from(vault[field], 'base64url');
    bytes[0] ^= 1;
    await assert.rejects(unlock(secret, { ...vault, [field]: toB64(bytes) }), /does not open/, field);
  }
  await assert.rejects(unlock(secret, { ...vault, v: 1 }), /version/);
});
test('the same content never locks the same way twice', async () => {
  const [secret, content] = [random(), random()];
  assert.notEqual((await lock(secret, content)).box, (await lock(secret, content)).box);
});

test('the page only talks to remilia.net and loads nothing from others', async () => {
  const html = await readFile(new URL('../index.html', import.meta.url), 'utf8');
  assert.match(html, /default-src 'none'; script-src 'self';.*connect-src 'self' https:\/\/www\.remilia\.net;/);
  for (const [, url] of html.matchAll(/(?:src|href)="([^"]+)"/g)) assert.match(url, /^\/[\w.-]+$/);
});
