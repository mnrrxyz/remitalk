# RemiTalk

Private messages between [RemiliaNET](https://www.remilia.net) accounts, encrypted in the browser. A static page and a
small server, in JavaScript, with no dependencies.

RemiTalk is an unofficial trial. It is not made, run or endorsed by Remilia Corporation.

## State

- **Stage 0, done on an iPhone.** Login, a passkey that locks and opens, and empty notifications work from a page added
  to the Home Screen. Android has not been tried.
- **Stage 1, done on one computer.** Two people write to each other against a stand-in for RemiliaNET's login. Text
  only. Invitations, the vault, several devices, starting over, blocking, deleting and exporting work.
- **Stage 2, done.** The server on Cloudflare, RemiliaNET's own login, and a notice when a message arrives. By
  invitation, for a handful of people.
- **This tree.** The server no longer keeps who talks to whom, or when. Time and order travel inside the messages.

## The rule

Whoever runs RemiTalk must not be able to read anyone's messages, nor to look up who talks to whom, or when. The design is
held to that before anything else. [test/rule.test.mjs](test/rule.test.mjs) checks both.

- The server receives messages already locked, and never the keys. The test has people write marked words, then searches
  for them, plain and encoded, in the database file, in every byte that crossed the network and in whatever was printed.
- The server is not told whose the messages are. It keeps them in boxes, at addresses only the two people can work out, with
  no names and no times. The test hands an accuser the whole database and everything each line to the server carried, and has
  it try to say who talked to whom, and when. Eight more tests put a mistake back, and check that the accuser notices.
- The server cannot pass its own key for someone else's. Each browser checks people's keys against RemiliaNET's
  signature, with public keys asked from RemiliaNET itself ([proof.js](proof.js)). It remembers the keys it has checked,
  and does not go back to one that was replaced ([client.js](client.js)).
- Nor can it dress someone up as another. The `~handle` on the screen comes from the newest signature a browser has seen
  for that account, never from what the server says. Names and pictures are anyone's choice and prove nothing.
- There is no PIN and no password to guess. A vault opens with a passkey or with a backup key of 160 random bits
  ([vault.js](vault.js)).

**What the server keeps.** Who is here, with their public RemiliaNET profile and their last login; how many devices each has; and boxes, by how
many messages each holds and their size in steps of 256 bytes. Notices are empty, so Apple and Google learn only that
something arrived.

**What the rule does not cover.**

- A web app downloads its code on every visit, so whoever publishes it could publish a version that copies messages. Nothing
  in a browser prevents that today. This is why the page is served straight from this repository: everyone gets the same
  files, and every change to them is public.
- The server keeps nothing that ties a person to a box, but it could be changed to watch. A person's two lines come from the
  same place at the same time, and a notice needs its address for a moment. Someone who runs the server and is also a member
  knows the box they share with each person, and could tell that person's line by it.
- Cloudflare lets the owner of the account take the database back to any moment of the last 30 days. Whatever is deleted takes
  that long to go. Comparing one moment with another would show when each box was used, though not whose it is.
- The server can hold messages back. If it skips one, the next one shows that it is missing. If it keeps back the last ones,
  nobody can tell until another arrives.

**What is not claimed.** The cryptography has not been reviewed by anyone outside the project. Whoever gets a person's
account key can read all of that person's messages, old ones included, for as long as they also have a device let in.

## Architecture

- Each account has an ECDH P-256 key, the same on all of that person's devices. Two people's keys give both the same
  secret. HKDF-SHA-256 takes three things out of it: an AES-256-GCM key for their messages, the address of their box, and a
  code to ring each other's devices ([keys.js](keys.js)).
- Messages are not signed. The reader knows who wrote, and cannot prove it to anyone else, since the reader could have
  locked the same message.
- Who wrote, when, and in what order goes inside the message ([order.js](order.js)). Order does not depend on clocks: each
  message says a number higher than all its writer had seen. A clock that is wrong never shows a time to come, or one earlier
  than the message above.
- There are two lines to the server. On one, a person says who they are, and gets the vault and the list of people. On the
  other, nobody says who they are, and there go the messages ([client.js](client.js)).
- To use the second line, a browser shows a permit that the server signed without seeing it: RSA blind signatures, RFC 9474
  ([permits.js](permits.js)). A permit is good for one connection. When a device or a person is taken off, every permit is
  void, and everyone else brings another without noticing.
- Everyone's app keeps the whole list of people, checks it, and listens to the box it has with each of them, used or not. The
  server is never asked about one person, and first messages need nothing special.
- What a person blocked, how far they read and what their devices are called goes in locked notes to their own devices. Two
  devices can write at once without losing anything.
- A push address is kept locked, with a code that only the two people can work out. Whoever writes sends the code along; the
  server opens the address, rings, and forgets it ([bells.js](bells.js)).
- The account key travels between devices inside a vault that the server keeps and cannot open. The vault's key is kept
  in boxes, one for each way of opening ([vault.js](vault.js)).
- Each device enters the server with an ECDSA P-256 key of its own, so removing one works.
- A login binds both keys and a single-use ticket into the OpenID Connect `nonce`. The proof can be shown to contacts
  and is no good to enter with. The RemiliaNET session it came from is ended at once ([client.js](client.js)).
- [config.js](config.js) carries a copy of the public keys RemiliaNET signs with, for when it does not answer or retires
  one. Those it shows today are always tried first.
- An account is RemiliaNET's `sub`, which does not change. Keys and blocks hang from it. The handle is a label, and the
  server passes on the proof from each person's last login, which says today's.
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
| `line.js`, `permits.js` | A connection to the server, and how to use one without a name |
| `proof.js`, `keys.js`, `vault.js`, `bytes.js` | Whose key it is, messages, the vault |
| `order.js`, `bells.js` | The order and time of messages, notices |
| `callback.html`, `callback.js` | Where RemiliaNET sends people back |
| `brand/` | RemiliaNET's login button, from its [login kit](https://docs.remilia.net/brand/login-button), unchanged. The typeface is under the SIL Open Font License |
| `server/` | The server: `worker.js` on Cloudflare, `node.mjs` on a computer |
| `test/` | The checks, and the stand-in for RemiliaNET |
| `tools/` | Local server, icon drawing, sender of a test notice |
