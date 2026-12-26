# RemiTalk

Private messages between [RemiliaNET](https://www.remilia.net) accounts, encrypted in the browser. A static page and a
small server, in JavaScript, with no dependencies.

RemiTalk is an unofficial trial. It is not made, run or endorsed by Remilia Corporation.

## State

- **Stage 0, done on an iPhone.** Login, a passkey that locks and opens, and empty notifications work from a page added
  to the Home Screen. Android has not been tried.
- **Stage 1, done on one computer.** Two people write to each other against a stand-in for RemiliaNET's login. Text
  only. Invitations, the vault, several devices, starting over, blocking, deleting and exporting work.
- **Stage 2, this tree.** The server on Cloudflare, RemiliaNET's own login, and a notice when a message arrives. By
  invitation, for a handful of people.

## The rule

Whoever runs RemiTalk must not be able to read anyone's messages. The design is held to that before anything else.

- The server receives messages already locked, and never the keys. [test/rule.test.mjs](test/rule.test.mjs) has people
  write marked words, then searches for them, plain and encoded, in the database file, in every byte that crossed the
  network and in whatever was printed.
- The server cannot pass its own key for someone else's. Each browser checks people's keys against RemiliaNET's
  signature, with public keys asked from RemiliaNET itself ([proof.js](proof.js)). It remembers the keys it has checked,
  and does not go back to one that was replaced ([client.js](client.js)).
- Nor can it dress someone up as another. The `~handle` on the screen comes from the newest signature a browser has seen
  for that account, never from what the server says. Names and pictures are anyone's choice and prove nothing.
- There is no PIN and no password to guess. A vault opens with a passkey or with a backup key of 160 random bits
  ([vault.js](vault.js)).

**What the rule does not cover.** A web app downloads its code on every visit, so whoever publishes it could publish a
version that copies messages. Nothing in a browser prevents that today. This is why the page is served straight from
this repository: everyone gets the same files, and every change to them is public.

**What the server does see.** Who is here, with their public RemiliaNET profile, who talks to whom, when, and how much,
in steps of 256 bytes. It can also hold messages back, change their time or their order, or say that one was deleted, and
nobody would notice. Notices are empty, so Apple and Google learn only that something arrived.

**What is not claimed.** The cryptography has not been reviewed by anyone outside the project. Whoever gets a person's
account key can read all of that person's messages, old ones included.

## Architecture

- Each account has an ECDH P-256 key, the same on all of that person's devices. Two people's keys give both the same
  secret, which goes through HKDF-SHA-256 into an AES-256-GCM key for their conversation ([keys.js](keys.js)).
- Messages are not signed. The reader knows who wrote, and cannot prove it to anyone else, since the reader could have
  locked the same message.
- The account key travels between devices inside a vault that the server keeps and cannot open. The vault's key is kept
  in boxes, one for each way of opening ([vault.js](vault.js)).
- Each device enters the server with an ECDSA P-256 key of its own, so removing one works.
- A login binds both keys and a single-use ticket into the OpenID Connect `nonce`. The proof can be shown to contacts
  and is no good to enter with. The RemiliaNET session it came from is ended at once ([client.js](client.js)).
- [config.js](config.js) carries a copy of the public keys RemiliaNET signs with, for when it does not answer or retires
  one. Those it shows today are always tried first.
- An account is RemiliaNET's `sub`, which does not change. Conversations, keys and blocks hang from it. The handle is a
  label, and the server passes on the proof from each person's last login, which says today's.
- Handles change hands. The first time you write to someone, your browser asks RemiliaNET whose the handle is today, and
  compares it with the account the server gave ([client.js](client.js)).
- The server is one class over SQLite and WebSockets ([server/hub.js](server/hub.js)), in a Cloudflare Durable Object
  ([server/worker.js](server/worker.js)). It writes no logs, and Cloudflare's are turned off
  ([server/wrangler.toml](server/wrangler.toml)).

## Verifying

Node 22 and Chrome. There is nothing to install.

```sh
node --test test/unit.test.mjs test/server.test.mjs test/rule.test.mjs
node test/browser.mjs
```

The second walks two people through the app in a separate Chrome, with a temporary profile and virtual passkeys, and
ends with `no errors in the console`. Neither touches RemiliaNET. With `TALK=ws://localhost:8787` it uses the server that
`wrangler dev` runs there.

`node tools/serve.mjs` runs RemiTalk on this computer with made-up people. Open `http://fulano.localhost:3000`, who lets
people in, and `http://mengana.localhost:3000`.

## Layout

| Path | Contents |
| --- | --- |
| `index.html`, `app.js`, `style.css` | The screens |
| `client.js`, `store.js` | What the app does, and where a browser keeps its keys |
| `proof.js`, `keys.js`, `vault.js`, `bytes.js` | Whose key it is, messages, the vault |
| `callback.html`, `callback.js` | Where RemiliaNET sends people back |
| `brand/` | RemiliaNET's login button, from its [login kit](https://docs.remilia.net/brand/login-button), unchanged. The typeface is under the SIL Open Font License |
| `server/` | The server: `worker.js` on Cloudflare, `node.mjs` on a computer |
| `test/` | The checks, and the stand-in for RemiliaNET |
| `tools/` | Local server, icon drawing, sender of a test notice |
