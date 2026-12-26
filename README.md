# RemiTalk

Private messages between [RemiliaNET](https://www.remilia.net) accounts, encrypted in the browser. This repository
holds stage 0: one static page, at [remitalk.mnrr.xyz](https://remitalk.mnrr.xyz), that checks on real phones the
three things the rest depends on. There are no messages yet, and no server.

RemiTalk is an unofficial trial. It is not made, run or endorsed by Remilia Corporation.

## State

- **Login.** The page logs in with RemiliaNET through OpenID Connect with PKCE, as a public client without a secret.
  A hash of a key made in the browser travels in the `nonce`, so the signed `id_token` states that the key belongs to
  the account ([identity.js](identity.js)). It has worked with RemiliaNET's own login from a desktop browser. Coming
  back to a page installed on a phone is what this stage has to find out.
- **Passkey.** A passkey locks a random test value and opens it again, through the WebAuthn PRF extension
  ([vault.js](vault.js)). It works in Chrome with a virtual passkey. No phone has been tried yet.
- **Notifications.** Pushes are sent empty, so the push services learn only that something arrived
  ([sw.js](sw.js)). No phone has been tried yet.

## The rule

Whoever runs RemiTalk must not be able to read anyone's messages. The design is held to that before anything else:
keys are made and kept in the browser, what would reach a server is already locked, and each browser checks other
people's keys against RemiliaNET's signature by itself.

**What the rule does not cover.** A web app downloads its code on every visit, so whoever publishes it could publish a
version that copies messages. Nothing in a browser prevents that today. This is why the page is served straight from
this repository: everyone gets the same files, and every change to them is public.

**What is not claimed.** The cryptography has not been reviewed by anyone outside the project.

## Architecture

- The signing key is ECDSA P-256, generated as non-exportable and kept in IndexedDB. The proof that ties it to an
  account is checked against a closed list of algorithms, the issuer, the audience, the dates and the `nonce`
  (`checkProof` in [identity.js](identity.js)).
- The handle comes from `rich_data.userHandle`, never from the display name, which anyone can set to someone else's
  handle (`handleOf` in [identity.js](identity.js)).
- The passkey's PRF output goes through HKDF-SHA-256 into an AES-256-GCM key that locks the vault. The passkey is tied
  to the exact host name, so no other page of the same domain can ask for it ([vault.js](vault.js)).
- A vault moves to another device in the fragment of a link, the part after `#`, which browsers do not send to
  servers. It is locked all the way.
- Access and refresh tokens stay in memory and are gone on reload. The page connects only to its own host and to
  `www.remilia.net`, and loads nothing from anyone else (the policy in [index.html](index.html)).

## Verifying

Node 22 and Chrome. There are no dependencies to install.

```sh
node --test test/unit.test.mjs
node test/browser.mjs
```

The first runs 16 checks on the proof, the vault and the page's policy. The second walks through the page in a separate
Chrome with a temporary profile, a virtual passkey and a stand-in for RemiliaNET's login, and ends with
`no errors in the console`. Neither touches RemiliaNET.

`node tools/serve.mjs` serves the page at `http://localhost:3000`. With `--fake` it uses the stand-in login.

## Layout

| Path | Contents |
| --- | --- |
| `index.html`, `app.js`, `style.css` | The page |
| `callback.html`, `callback.js` | Where RemiliaNET sends people back |
| `identity.js` | Ties a key to an account, and checks it |
| `vault.js` | Locks and opens with a passkey |
| `bytes.js`, `config.js` | Encoding helpers; public identifiers |
| `sw.js` | Shows the notice |
| `test/` | The checks, and the stand-in for RemiliaNET's login |
| `tools/` | Local server, icon drawing, sender of the test notice |
