// node --test test/unit.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';
import { fromB64, random, sha256, toB64, utf8 } from '../bytes.js';
import { bellOf, lockAddress, openAddress, slotOf } from '../bells.js';
import { arrange, next } from '../order.js';
import { checkPermit, cover, makeSeal, signCovered, uncover } from '../permits.js';
import { checkProof, commitment, handleOf, keyId } from '../proof.js';
import { checkEntry, holdAccountKey, lockMessage, lockSlip, makeAccountKey, makeDeviceKey, openMessage, openSlip, ownOf, pairOf, signEntry } from '../keys.js';
import { backupSecret, makeBackupKey, makeBox, makeVault, openBox, openVault } from '../vault.js';
import { versionOf } from '../version.js';
import { lockPush, push } from '../server/push.js';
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
  const [one, other] = [['sub a', ids[0]], ['sub b', ids[1]]];
  const [heldA, heldB] = [await holdAccountKey(a.privateJwk), await holdAccountKey(b.privateJwk)];
  const [ownA, ownB] = [await ownOf(heldA, a.publicKey), await ownOf(heldB, b.publicKey)];
  const [fromA, fromB] = [await pairOf(heldA, b.publicKey, [one, other]), await pairOf(heldB, a.publicKey, [other, one])];
  return {
    ids, a, b, ownA, ownB, fromA, fromB, heldA,
    said: (text, more) => ({ type: 'text', text, from: ids[0], at: Date.now(), n: 1, k: 1, once: toB64(random(16)), ...more }),
    lockA: (content, id) => lockMessage(fromA, ownA, content, id),
    openA: (message) => openMessage(fromA, ownA, ids[0], message),
    openB: (message, pair = fromB) => openMessage(pair, ownB, ids[1], message),
  };
}
test('what one locks, the other opens, and both find the same box', async () => {
  const { fromA, fromB, said, lockA, openA, openB } = await pair();
  assert.equal(fromA.box, fromB.box);
  const content = said('hola 私信', { at: 5 });
  const message = await lockA(content);
  for (const open of [openA, openB]) assert.deepEqual(await open(message), content);
});
test('nobody else opens it, or finds the box', async () => {
  const [{ fromA, said, lockA }, other] = [await pair(), await pair()];
  await assert.rejects(other.openB(await lockA(said('x'))), /does not open/);
  assert.notEqual(fromA.box, other.fromA.box);
});
test('the same key in another account leads to another box, and to another lock', async () => {
  const { heldA, b, ids, fromA, said, lockA, openB } = await pair();
  const copied = await pairOf(heldA, b.publicKey, [['sub a', ids[0]], ['sub c', ids[1]]]);
  assert.notEqual(copied.box, fromA.box);
  await assert.rejects(openB(await lockA(said('x')), { ...copied, box: fromA.box }), /does not open/);
});
test('the box, the lock and the bells of two people say nothing about each other or about their keys', async () => {
  const { fromA, fromB, ids } = await pair();
  const codes = [fromA.box, await fromA.bell(ids[0]), await fromA.bell(ids[1]), await fromA.door(ids[0]), await fromA.door(ids[1])];
  assert.equal(new Set(codes).size, 5);
  assert.deepEqual([await fromB.bell(ids[0]), await fromB.bell(ids[1]), await fromB.door(ids[0]), await fromB.door(ids[1])], codes.slice(1));
  for (const code of codes) assert.match(code, /^[\w-]{22}$/);
  for (const list of [ids, [...ids].reverse()]) for (const name of ['', 'box|', 'message|', 'remitalk/v2/box|', 'remitalk/v1/box|']) assert.ok(!codes.includes((await sha256(name + list.join('|'))).slice(0, 22)));
});
test('the server cannot move a message to another box, give it another name, or change what it says', async () => {
  const { fromB, said, lockA, openB } = await pair();
  const message = await lockA(said('x'));
  await assert.rejects(openB({ ...message, id: (await lockA(said('x'))).id }), /does not open/);
  await assert.rejects(openB(message, { ...fromB, box: 'other' }), /does not open/);
  for (const at of [3, 40]) {
    const bytes = Buffer.from(message.data, 'base64url');
    bytes[at] ^= 1;
    await assert.rejects(openB({ ...message, data: toB64(bytes) }), /does not open/);
  }
});
test('its writer cannot change it either: whatever they put in its place, it only counts as deleted', async () => {
  const { said, lockA, openA, openB, ids } = await pair();
  const content = said('see you on monday');
  const { id } = await lockA(content);
  for (const change of [{ text: 'I never said when' }, { at: 5 }, { n: 9 }, { type: 'other' }]) for (const open of [openA, openB]) {
    const { from, at, n, k } = { ...content, ...change };
    assert.deepEqual(await open(await lockA({ ...content, ...change }, id)), { type: 'deleted', from, at, n, k });
  }
  const deleted = { type: 'deleted', from: ids[0], at: 5, n: 1, k: 1 };
  for (const open of [openA, openB]) assert.deepEqual(await open(await lockA({ ...deleted, text: 'something else' }, id)), deleted);
});
test('nobody writes as someone else on that person’s own devices, nor deletes for them', async () => {
  const { fromB, ownB, said, lockA, openA, ids } = await pair();      // B locks, and says it was A
  const mine = await lockA(said('mine'));
  await assert.rejects(lockMessage(fromB, ownB, said('you can keep it')).then(openA), /someone else wrote this/);
  await assert.rejects(lockMessage(fromB, ownB, { type: 'deleted', from: ids[0], at: 5, n: 1, k: 1 }, mine.id).then(openA), /someone else wrote this/);
  assert.equal((await openA(await lockMessage(fromB, ownB, said('hi', { from: ids[1] })))).text, 'hi');      // saying it was B
});
test('a mark is good for one message only: seeing it does not let anyone use it again', async () => {
  const { fromA, fromB, ownA, said, openA } = await pair();
  let seen;
  const content = said('I lend it to you');
  const { id } = await lockMessage(fromA, { mark: async (...all) => (seen = await ownA.mark(...all)) }, content);
  const again = { mark: async () => seen };
  assert.equal((await openA(await lockMessage(fromB, again, content))).text, content.text);
  await assert.rejects(lockMessage(fromB, again, said('I give it to you')).then(openA), /someone else wrote this/);
  await assert.rejects(lockMessage(fromB, again, { type: 'deleted', from: content.from, at: 5, n: 1, k: 1 }, id).then(openA), /someone else wrote this/);
});
test('the name of a message does not say what is in it', async () => {
  const { said, lockA } = await pair();
  const content = said('yes');
  assert.notEqual((await lockA(content)).id, (await lockA({ ...content, once: toB64(random(16)) })).id);
});
test('a message without a writer, a time or a place is not a message', async () => {
  const { said, lockA, openB } = await pair();
  for (const wrong of [{ from: undefined }, { at: undefined }, { n: 0 }, { k: -1 }, { n: 1.5 }, { at: 'yesterday' }, { n: 1e300 }]) await assert.rejects(lockA(said('x', wrong)).then(openB), /unknown message/);
});
test('the box does not show the text, who wrote it, when, or its length', async () => {
  const { said, lockA } = await pair();
  const [short, long] = [await lockA(said('ok')), await lockA(said('a longer message '.repeat(12)))];
  assert.equal(short.data.length, long.data.length);
  assert.deepEqual(Object.keys(long), ['id', 'data']);
});
test('the same text never looks the same twice', async () => {
  const { said, lockA } = await pair();
  const content = said('x');
  assert.notEqual((await lockA(content)).data, (await lockA(content)).data);
});
test('a slip opens only with its own key, at its own address, as the version it is', async () => {
  const { a, b, fromA } = await pair();
  const [own, again, other] = [await ownOf(await holdAccountKey(a.privateJwk), a.publicKey), await ownOf(await holdAccountKey(a.privateJwk), a.publicKey), await ownOf(await holdAccountKey(b.privateJwk), b.publicKey)];
  const address = await own.address('book');
  assert.equal(address, await again.address('book'));
  assert.notEqual(address, await other.address('book'));
  const slip = { address, version: 4, data: await lockSlip(own.key, { address, version: 4 }, { hello: 1 }, 4096) };
  assert.deepEqual(await openSlip(again.key, slip), { hello: 1 });
  for (const change of [{ version: 5 }, { address: 'x' }]) await assert.rejects(openSlip(own.key, { ...slip, ...change }), /does not open/);
  for (const key of [other.key, fromA.key]) await assert.rejects(openSlip(key, slip), /does not open/);
});

// --- order and time
const said = (seq, from, n, k, at, more) => ({ seq, id: `m${seq}`, from, n, k, at, ...more });
const ids = (list) => list.map((m) => m.id).join(' ');
test('the order comes from the messages, whatever the server or a clock says', () => {
  const real = [said(1, 'a', 1, 1, 100), said(2, 'b', 2, 1, 200), said(3, 'a', 3, 2, 300)];
  const mixed = [{ ...real[1], seq: 1 }, { ...real[0], seq: 2 }, { ...real[2], seq: 3 }];
  for (const list of [real, mixed]) assert.equal(ids(arrange(list)), 'm1 m2 m3');
  // The order of one person's messages is the one they arrived in. If the server changes it, it shows.
  const swapped = arrange([{ ...real[2], seq: 1 }, { ...real[0], seq: 2 }, { ...real[1], seq: 3 }], { whole: true });
  assert.deepEqual(swapped.filter((m) => m.missing).map((m) => m.id), ['m3']);
  assert.equal(ids(arrange([said(1, 'a', 1, 1, 9000), said(2, 'b', 2, 1, 5)], { now: 10_000 })), 'm1 m2');
  const tie = [said(1, 'a', 1, 1, 100), said(2, 'b', 1, 1, 90)];
  assert.equal(ids(arrange(tie)), ids(arrange([...tie].reverse())));
});
test('a clock that is wrong never shows a time to come, or one earlier than the message above', () => {
  const now = 1_000_000;
  const at = (...times) => arrange(times.map((t, i) => said(i + 1, i % 2 ? 'b' : 'a', i + 1, Math.floor(i / 2) + 1, t)), { now }).map((m) => m.when);
  assert.deepEqual(at(500_000, 600_000), [500_000, 600_000]);
  assert.deepEqual(at(500_000, 9_000_000, 600_000), [500_000, 500_000, 600_000]);      // years ahead
  assert.deepEqual(at(500_000, 3, 600_000), [500_000, 500_000, 600_000]);              // years behind
  assert.deepEqual(at(9_000_000), [now]);
  assert.deepEqual(at(now + 30_000), [now + 30_000]);                                 // a few seconds are nothing
});
test('a message that did not come is noticed, and nothing is made up when it cannot be known', () => {
  const missing = (list, options) => arrange(list, options).filter((m) => m.missing).map((m) => m.id);
  const all = [said(1, 'a', 1, 1, 1), said(2, 'b', 2, 1, 2), said(3, 'a', 3, 2, 3), said(4, 'a', 4, 3, 4)];
  assert.deepEqual(missing(all, { whole: true }), []);
  assert.deepEqual(missing(all.toSpliced(2, 1), { whole: true }), ['m4']);
  assert.deepEqual(missing(all.slice(1), { whole: true }), ['m3']);
  assert.deepEqual(missing(all.slice(1)), []);                                        // there are older ones to bring
  assert.deepEqual(missing([all[0], said(2, 'a', 2, 2, 2), said(3, 'a', 2, 2, 2), said(4, 'a', 3, 3, 3)], { whole: true }), []);      // two devices at once
});
test('nobody slips a message in among their own old ones', () => {
  const all = [said(1, 'a', 1, 1, 100), said(2, 'b', 2, 1, 200), said(3, 'a', 3, 2, 300), said(4, 'b', 4, 2, 400)];
  const now = 1000;
  for (const more of [said(5, 'b', 1, 1, 5), said(5, 'b', 3, 1, 5), said(5, 'b', 1, 2, 5), said(5, 'b', 1, 3, 5)]) {      // with a place that was taken, or with the next one
    const shown = arrange([...all, more], { whole: true, now });
    assert.equal(ids(shown), 'm1 m2 m3 m4 m5');
    assert.equal(shown.at(-1).when, 400);
  }
  assert.equal(ids(arrange([...all, said(5, 'b', 1, 1, 5), said(6, 'b', 1, 1, 4), said(7, 'a', 5, 3, 500)], { whole: true, now })), 'm1 m2 m3 m4 m5 m6 m7');
});
test('leaving a place empty does not help to fill it in later: it goes last, and the place stays empty', () => {
  const shown = arrange([said(1, 'b', 2, 2, 200), said(2, 'a', 3, 1, 300), said(3, 'b', 1, 1, 100)], { whole: true });
  assert.equal(ids(shown), 'm1 m2 m3');
  assert.deepEqual(shown.map((m) => !!m.missing), [true, false, false]);
  assert.equal(shown[2].when, 300);
});
test('whoever writes goes after everything they saw', () => {
  assert.deepEqual(next([], 'a', 5), { at: 5, n: 1, k: 1 });
  assert.deepEqual(next([said(1, 'a', 1, 1, 1), said(2, 'b', 7, 3, 1)], 'a', 5), { at: 5, n: 8, k: 2 });
});

// --- permits
const seal = await makeSeal();
test('a permit signed without being seen is good, and only that one', async () => {
  const covered = await cover(seal.n);
  const permit = await uncover(seal.n, covered, signCovered(seal.jwk, covered.covered));
  assert.equal(await checkPermit(seal.n, permit), true);
  assert.equal(await checkPermit(seal.n, { ...permit, token: toB64(random()) }), false);
  assert.equal(await checkPermit((await makeSeal()).n, permit), false);
  await assert.rejects(uncover(seal.n, covered, covered.covered), /did not sign/);
});
test('what the server signed does not lead to the permit: any of the numbers it saw could be any permit', async () => {
  const [mine, other] = [await cover(seal.n), await cover(seal.n)];
  const permit = await uncover(seal.n, mine, signCovered(seal.jwk, mine.covered));
  for (const seen of [mine.covered, other.covered, signCovered(seal.jwk, mine.covered)]) assert.notEqual(seen, permit.signature);
  // With the right cover, someone else's number gives this same permit. So the number alone proves nothing.
  const N = BigInt(`0x${Buffer.from(seal.n, 'base64url').toString('hex')}`);
  const big = (b64) => BigInt(`0x${Buffer.from(b64, 'base64url').toString('hex')}`);
  const reach = (from, to) => { let [r, s, a, b] = [N, from % N, 0n, 1n]; while (s) { const q = r / s; [r, s, a, b] = [s, r - q * s, b, a - q * b]; } return ((to * a) % N + N) % N; };
  const signed = signCovered(seal.jwk, other.covered);
  const under = reach(big(signed), big(permit.signature));
  assert.deepEqual(await uncover(seal.n, { token: permit.token, under: Buffer.from(under.toString(16).padStart(512, '0'), 'hex').toString('base64url') }, signed), permit);
});
test('permits give the same numbers as the standard: RFC 9474, appendix A.3', async () => {
  const v = JSON.parse(await readFile(new URL('./rfc9474.json', import.meta.url), 'utf8'));
  const b64 = (hex) => Buffer.from(hex, 'hex').toString('base64url');
  const int = (hex) => BigInt(`0x${hex}`);
  const hex = (n) => n.toString(16).padStart(v.p.length, '0');
  const inverse = (a, n) => { let [r, s, x, y] = [n, a % n, 0n, 1n]; while (s) { const q = r / s; [r, s, x, y] = [s, r - q * s, y, x - q * y]; } return (x % n + n) % n; };
  const n = b64(v.n);
  const jwk = { n, d: b64(v.d), p: b64(v.p), q: b64(v.q), dp: b64(hex(int(v.d) % (int(v.p) - 1n))), dq: b64(hex(int(v.d) % (int(v.q) - 1n))), qi: b64(hex(inverse(int(v.q), int(v.p)))) };
  const made = await cover(n, Buffer.from(v.msg, 'hex'), { salt: Buffer.from(v.salt, 'hex'), r: inverse(int(v.inv), int(v.n)) });
  assert.equal(made.covered, b64(v.blinded_msg));
  assert.equal(signCovered(jwk, made.covered), b64(v.blind_sig));
  assert.equal((await uncover(n, made, b64(v.blind_sig))).signature, b64(v.sig));
});

// --- bells
test('a bell opens with its code, and does not show where it rings', async () => {
  const [code, address] = [toB64(random(16)), 'https://web.push.apple.com/QFoo'];
  const bell = await lockAddress(code, address);
  assert.equal(await openAddress(code, bell), address);
  await assert.rejects(openAddress(toB64(random(16)), bell));
  assert.equal(bell.length, (await lockAddress(code, `${address}${'x'.repeat(300)}`)).length);
  assert.notEqual(await bellOf(code), code);
  assert.notEqual(await slotOf('one', 'bell'), await slotOf('two', 'bell'));
});

// --- what a push says. The example of RFC 8291, section 5.
const phoneSender = fromB64('BP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A8');
const phoneKeys = { p256dh: 'BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4', auth: 'BTBZMqHH6r4Tts7J_aSIgg' };
test('a push is locked as the RFC says', async () => {
  const [x, y] = [phoneSender.slice(1, 33), phoneSender.slice(33)].map((b) => toB64(b));
  const jwk = { kty: 'EC', crv: 'P-256', x, y };
  const curve = { name: 'ECDH', namedCurve: 'P-256' };
  const pair = { publicKey: await crypto.subtle.importKey('jwk', jwk, curve, true, []), privateKey: await crypto.subtle.importKey('jwk', { ...jwk, d: 'yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw' }, curve, false, ['deriveBits']) };
  const text = 'When I grow up, I want to be a watermelon';
  assert.equal(toB64(await lockPush(phoneKeys, text, { salt: fromB64('DGv6ra1nlYgDCS1FRnbzlw'), pair, size: text.length + 1 })),
    'DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPTpK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN');
});
test('the push service sees no bell and no count, and always the same size', async () => {
  const { privateKey } = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign']);
  const key = await crypto.subtle.exportKey('jwk', privateKey);
  const sent = [];
  const fetch = async (address, { headers, body }) => { sent.push({ headers, body }); return { status: 201 }; };
  const bell = toB64(random(16));
  for (const n of [1, 24, 100_000]) assert.equal(await push('https://web.push.apple.com/x', { key, contact: 'https://x.test', more: { keys: phoneKeys, said: { bell, n } }, fetch }), 201);
  await push('https://web.push.apple.com/x', { key, contact: 'https://x.test', fetch });
  assert.deepEqual(sent.map((s) => [s.body?.length, s.headers['Content-Encoding']]), [[230, 'aes128gcm'], [230, 'aes128gcm'], [230, 'aes128gcm'], [undefined, undefined]]);
  for (const { headers, body } of sent) assert.ok(!(JSON.stringify(headers) + Buffer.from(body ?? []).toString('latin1')).includes(bell));
});
test('a push service that never answers does not make the others wait for ever', async () => {
  const { privateKey } = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign']);
  const key = await crypto.subtle.exportKey('jwk', privateKey);
  const fetch = (address, { signal }) => new Promise((_, fail) => { const line = setTimeout(() => {}, 5000); signal.addEventListener('abort', () => { clearTimeout(line); fail(signal.reason); }); });
  await assert.rejects(push('https://web.push.apple.com/x', { key, contact: 'https://x.test', fetch, patience: 30 }), { name: 'TimeoutError' });
});

// --- the account key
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

// --- version
const site = (change = {}, when = () => 'Sun, 27 Dec 2026 15:36:16 GMT') => {
  const read = [];
  const get = async (path) => {
    read.push(path);
    const text = change[path] ?? await readFile(new URL(`..${path === '/' ? '/index.html' : path}`, import.meta.url), 'utf8');
    return { ok: text !== 404, headers: new Headers({ 'Last-Modified': when(path) }), text: async () => text };
  };
  return { read, get };
};
test('the version of the app is of all the code it runs, and changes with any of it', async () => {
  const { read, get } = site();
  const { version, whole } = await versionOf('no-cache', get);
  assert.ok(whole);
  const code = (await readdir(new URL('..', import.meta.url))).filter((f) => /\.(js|css)$/.test(f) && !['callback.js', 'sw.js'].includes(f));
  assert.deepEqual(read.sort(), ['/', '/brand/remilianet-login.css', ...code.map((f) => `/${f}`)].sort());      // each one, once
  assert.equal((await versionOf('no-cache', site().get)).version, version);
  for (const path of ['/', '/style.css', '/line.js', '/version.js']) assert.notEqual((await versionOf('no-cache', site({ [path]: 'something else' }).get)).version, version, path);
});
test('half published, or if anything does not come, there is no new version', async () => {
  assert.equal((await versionOf('no-cache', site({}, (path) => (path === '/keys.js' ? 'Sun, 27 Dec 2026 15:20:00 GMT' : 'Sun, 27 Dec 2026 15:36:16 GMT')).get)).whole, false);
  assert.equal((await versionOf('no-cache', site({}, () => '').get)).whole, true);      // a server that does not say when
  await assert.rejects(versionOf('no-cache', site({ '/keys.js': 404 }).get), /did not come/);
});

test('there is a picture for iPhone to show while it opens, as large as each screen it says', async () => {
  const page = await readFile(new URL('../index.html', import.meta.url), 'utf8');
  const all = [...page.matchAll(/<link rel="apple-touch-startup-image" href="\/(brand\/opening\/(\d+)x(\d+)@(\d)\.png)" media="\(device-width: (\d+)px\) and \(device-height: (\d+)px\) and \(-webkit-device-pixel-ratio: (\d)\)">/g)];
  assert.ok(all.length >= 12);
  assert.equal(all.length, page.match(/apple-touch-startup-image/g).length);
  for (const [, name, w, h, d, ...said] of all) {
    const file = await readFile(new URL(`../${name}`, import.meta.url));
    assert.deepEqual([file.readUInt32BE(16), file.readUInt32BE(20), said], [w * d, h * d, [w, h, d]], name);
  }
  assert.match(page, /<meta name="apple-mobile-web-app-capable" content="yes">/);      // without it iPhone does not keep them
});

test('a link to here comes with a card: its picture is there, at the size it says, and nothing in it is of one invite', async () => {
  const page = await readFile(new URL('../index.html', import.meta.url), 'utf8');
  const says = (name) => page.match(new RegExp(`<meta property="og:${name}" content="([^"]+)">`))?.[1];
  const home = `https://${(await readFile(new URL('../CNAME', import.meta.url), 'utf8')).trim()}/`;
  assert.equal(says('url'), home);
  assert.ok(says('image').startsWith(home));      // whole: a chat does not complete it
  const file = await readFile(new URL(`../${says('image').slice(home.length)}`, import.meta.url));
  assert.deepEqual([file.readUInt32BE(16), file.readUInt32BE(20)], [Number(says('image:width')), Number(says('image:height'))]);
  assert.ok(file.length < 300_000);      // WhatsApp leaves out a heavy one
  assert.match(says('image:alt'), /Unofficial/);      // the picture says it, and not the words under it
});
