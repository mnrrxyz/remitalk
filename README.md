# RemiTalk

Encrypted DMs and group chats for [RemiliaNET](https://www.remilia.net) accounts, locked in the browser. A static page and a
small server, in JavaScript, with no dependencies.

RemiTalk is unofficial, and in testing. It is not made, run or endorsed by Remilia Corporation.

It runs at [remitalk.net](https://remitalk.net), by invitation. It has chats of two and groups; text, photos, videos, voice notes and
files; replies, reactions and mentions; search within a chat; and friends and pokes from RemiliaNET. The title of the tab says
how many messages are unread, leaving out muted chats and requests.

## State

- **In testing.** It is in use, on iPhone and on computers, with RemiliaNET's own login and the server on Cloudflare. Android has
  not been tried on a real phone.
- **What it holds to.** The server does not keep who talks to whom, or when. A login shows that its keys are one's own, and a message
  cannot be rewritten or passed off as someone else's. Groups of up to 30 people, held to the same rule.
- **Getting in.** The owner makes links that let in a number of people for some time, or with no limit until they close
  them, up to 150 members in all. A link can change after it is made, and stays the same. The server keeps which link
  someone came with, and not who passed it on. For a push that says that one was let in it has to know whose address it is: it is erased
  as it is sent, and the app asks for another for the messages. The same goes, and stays, for the owner's, to say that someone asks.
- **A link to someone.** `remitalk.net/#~handle` opens the chat with them, also after logging in on the way. Nothing is sent. What goes
  after `#` stays in the browser: neither GitHub, which serves the page, nor the server gets it.

## The rule

Whoever runs RemiTalk must not be able to read anyone's messages, nor to look up who talks to whom, or when. The design is
held to that before anything else. [test/rule.test.mjs](test/rule.test.mjs) checks both, and
[test/attacks.test.mjs](test/attacks.test.mjs) has members and servers that do not play by the rules.

- The server receives messages already locked, and never the keys. The test has people write marked words, then searches
  for them, plain and encoded, in the database file, in every byte that crossed the network and in whatever was printed.
- The server is not told whose the messages are. It keeps them in boxes, at addresses only the people in each chat know, with
  no names and no times. The test hands an accuser the whole database and everything each line to the server carried, and has
  it try to say who talked to whom, and when. Eight more tests put a mistake back, and check that the accuser notices. It does the
  same with a group: who is in it, who made it, who came in or left, and when.
- The server cannot pass its own key for someone else's. Each browser checks people's keys against RemiliaNET's
  signature, with public keys asked from RemiliaNET itself ([proof.js](proof.js)). It remembers the keys it has checked,
  and does not go back to one that was replaced ([client.js](client.js)).
- Nobody can log in with a key that is not theirs. RemiliaNET's signature says which keys a person claims, and the browser then
  shows that it holds the private halves. A key that belongs to someone cannot be taken from them.
- Nor can the server dress someone up as another. The `~handle` on the screen comes from the newest signature a browser has seen
  for that account, never from what the server says. Names and pictures are anyone's choice and prove nothing.
- There is no PIN and no password to guess. A vault opens with a passkey or with a backup key of 160 random bits
  ([vault.js](vault.js)).

**What the server keeps.** Who is here, with their public RemiliaNET profile and their last login; how many devices each has; and boxes, by how
many messages each holds and their size in steps of 512 bytes. How many devices each bell rings, and not whose. Photos,
voices and files, in locked parts of 96 KB, with nothing that says who sent
them, when, or with which message they go. What a notice says is locked for the phone that gets it, and always of the same size, so Apple and
Google learn only that something arrived.

**What the rule does not cover.**

- A web app downloads its code on every visit, so whoever publishes it could publish a version that copies messages. Nothing
  in a browser prevents that today. This is why the page is served straight from this repository: everyone gets the same
  files, and every change to them is public. An app that was left open moves to a new version by itself when one comes back to it: what is
  fixed reaches everyone sooner, and so would a bad version.
- The server keeps nothing that ties a person to a box, but whoever runs it could change it to find out who talks to whom, and
  that would include earlier conversations. A person's two lines come from the same place at the same time. Someone who runs the
  server and is also a member knows the box they share with each person, can tell that person's line by it, and then the box that
  two lines have in common is the one those two share. The address of a notice says the same to them. Nobody outside can check
  which version the server is running. Reading would still not be possible.
- While a photo, a voice or a file goes or comes, the server can tell that it is not words, because of what it weighs, and on which of its
  nameless lines. A photo or a video goes as two things, one of them small, so it can also tell it from a voice or a file. With
  words it cannot tell a message from a reaction.
- While someone is writing, their app says so every four seconds at most, locked, on the line without a name. The server passes it on to whoever
  listens to that box, and keeps nothing. It cannot read who it is, but it can tell that it is not a message, and that in that box someone is
  writing, even if nothing is sent in the end. It can be turned off in Settings, and then one does not see others' either.
- A copy of the database shows which boxes are of groups, because their messages are larger, and which of those messages changed the
  group, because nobody can erase them. A group's bell leads to more devices, which gives an idea of how many people there are. It does
  not show whose groups they are, nor which bell goes with which box.
- If the server was changed to find out who talks to whom, groups give away a little more than chats of two: only the people in a
  group listen to its box, so it would show even while nobody writes.
- When someone is named in a group, the server can tell that a bell of one person rang, and which devices it leads to, but not whose it
  is, who named them or what was said.
- Whoever left a group, or was taken out, reads nothing that is written later. With an app that was changed they could still see that there is
  activity, who comes in and who leaves, and the group's name and photo. They could also leave rubbish there and make phones ring. A new
  group with everyone else puts an end to it.
- Anyone in a group, with an app that was changed, can fill it with rubbish or spoil its notices, and nobody can tell who it was. They cannot
  write as someone else, or change who is in it.
- A server that was changed could keep from someone that another person was taken out. What they wrote until they found out could be read by
  whoever left.
- "~x has poked you" in a chat comes from your notifications on RemiliaNET. The app asks for all of them, keeps only the pokes of
  people here, on the device, and tells RemiTalk's server nothing. While a chat is in sight it asks every half minute, the same
  whichever chat it is.
- Friends and pokes go straight from the browser to RemiliaNET, with the session from the login, which stays on the device until one
  logs out ([friends.js](friends.js)). RemiTalk's server has no part in that. Everyone here holds the proof that came with that login,
  and whoever knows how can end the session with it. They cannot use it, read anything or act as someone else: friends and pokes ask to
  connect again, and nobody else holds anything from the new session. The server does get a RemiliaNET token for a moment at each login,
  to read whose account it is, and does not keep it. That token could also read your notifications, poke and send friend requests,
  so a server that was changed could do that in someone's name for as long as the token lasts.
- RemiliaNET is asked about a handle the first time you write to its owner, so it can know who you looked up. The app asks for
  everyone's picture, so that pictures do not say who you talk to.
- Cloudflare lets the owner of the account take the database back to any moment of the last 30 days. Whatever is deleted takes
  that long to go. Comparing one moment with another would show when each box was used, though not, by itself, whose it is. When a
  group is made, the boxes its invitations go through grow at the same time.
- The server can hold messages back, damage them, or change the order in which one person's arrived. The next one then shows that
  one is missing. If it does it to the last ones, nobody can tell until another arrives.
- The person you talk to can say that they had not seen your last answers when they wrote. Their message then goes above those
  answers, but not above one of their own.

**What is not claimed.** The cryptography has not been reviewed by anyone outside the project. Whoever gets a person's
account key can read all of that person's messages, old ones included, and those of their groups since they came
in, if they also have a device let in or a copy of the
database. Until that person starts over, they could also pass for any of that person's contacts in front of them.

## Architecture

- Each account has an ECDH P-256 key, the same on all of that person's devices. Two people's keys give both the same
  secret. HKDF-SHA-256 takes three things out of it, with both accounts and both keys in the label: an AES-256-GCM key for their
  messages, the address of their box, and a code to ring each other's devices ([keys.js](keys.js)).
- Messages are not signed. The reader knows who wrote, and cannot prove it to anyone else, since the reader could have
  locked the same message. Inside each one goes a mark that only its writer can make and check, so nobody can leave a message
  in your name on your own devices.
- A group has no key of its own. Each message is locked with a key that is used once, and that key goes with it in up to 30 copies, one
  for each person, locked with the secret they already share with whoever wrote. To take someone out is to stop making their copy. The
  empty places are filled with noise, so the size does not say how many people there are ([seats.js](seats.js)).
- Each group has one admin, who brings people in and takes them out, and can give the place to someone else. The admin signs each change of the
  list of people, with a key made for that group. Everyone reads the same changes in the same order, and the server lets nobody erase them.
- An invitation goes as a hidden message in the chat of two. From a friend on RemiliaNET, one is in; from anyone else, one has to accept
  ([groups.js](groups.js)). It is their own app that brings them in, when it opens. Whoever comes in reads from there on, and not what was said
  before. The invitation rings on a bell of its own, so that the phone says that they were added to a group. For the server it is one more bell.
- In a group nobody sees what someone they blocked writes there, and the others do. It still rings: the server cannot tell whose it is. Everyone can delete only what they wrote.
- A group holds 30 people, and one can be in 40 groups. Chats of two go first: if there is no room to listen to everything, it is
  groups that wait.
- An answer carries the name of the message it answers, and not what that one said. Each app shows what it has, so nobody can be
  quoted saying something they did not say.
- The name of a message is a hash of what it says. Whatever its writer puts in its place later only deletes it.
- What is not valid is not shown: what does not open, what someone else wrote in your name, and what comes with a key after its
  owner replaced it and your app found out. In this last case, the conversation shows that a message is missing.
- Who wrote, when, and in what order goes inside the message ([order.js](order.js)). Order does not depend on clocks: each
  message says a number higher than all its writer had seen. A clock that is wrong never shows a time to come, or one earlier
  than the message above.
- There are two lines to the server. On one, a person says who they are, and gets the vault and the list of people. On the
  other, nobody says who they are, and there go the messages ([client.js](client.js)).
- To use the second line, a browser shows a permit that the server signed without seeing it: RSA blind signatures, RFC 9474
  ([permits.js](permits.js)). A permit is good for one connection. When a device or a person is taken off, every permit is
  void, and everyone else brings another without noticing.
- Everyone's app keeps the whole list of people, checks it, and listens to the box it has with each of them, used or not. The
  server is never asked about one person, and first messages need nothing special. On the line without a name the app asks which
  list everyone has, and stops if it is not the one it was given: a list made for one person would give away their line.
- Someone can choose to get messages only from their friends on RemiliaNET. The server does not know who writes to whom, so it is
  their own app that puts the others apart, without a notice and without telling whoever wrote. It asks RemiliaNET about everyone
  here, and not only about the people they talk to.
- Words are looked for in one chat at a time, and in one's own app ([find.js](find.js)): it brings the whole conversation, still locked,
  and looks in it there. The server sees that a box was read from its end to its beginning, as when it is exported, and not why.
- What was sent in a chat, photos, videos, files and links, is put together in one's own app, going over the whole conversation as when words are looked
  for. The small photos that are near what is seen are brought, and not the rest. The server sees that a box was read whole, and then that many old
  small things were taken on that same nameless line. An address is shown as it is: the app does not go to any site to say what is there.
- A reaction is a message that names another one, and it is seen on that one. Only a few emojis count, whatever the other side sends.
  It rings nowhere, and the server cannot tell it from any other message ([order.js](order.js)).
- A photo is drawn again before it goes, smaller, and then everything in the file that is not the picture is taken off: the place, the date,
  the phone, small copies, whatever is stuck at the end ([photos.js](photos.js)). A small one goes with it, apart and locked in the same way, so that where many are seen
  the whole of each does not have to come. A voice does not say when it was recorded nor with what,
  and a video does not say where it was taken ([voice.js](voice.js)). Any other file goes as it is, with whatever it says inside.
- A video is made smaller before it goes, on the phone, to fit in 10 MB: the picture is decoded and encoded again with what the browser
  has, the sound goes as it was, and the file is written anew, so it says nothing else ([video.js](video.js)). A still photo of its
  beginning goes apart, locked like a photo, so that the message is no larger than one with words. The video only comes when it is tapped.
- Each of them is locked with a key of its own, which goes inside the message with a hash of what it opens to, so not even whoever sent it
  can put something else in its place. Deleting the message deletes it from the server ([files.js](files.js)).
- Text has the same signs as WhatsApp: `*bold*`, `_italic_`, `~struck~`, `` `code` ``, code of several lines, lists and quotes. The addresses in it
  can be tapped ([words.js](words.js)). It is seen while it is written, with the signs in grey. What travels is what was typed, and each app
  makes elements of it, never HTML.
- A file is never opened in the app: it is only kept, under a name with nothing in it that cannot be seen or that turns the letters around.
- What a person blocked or muted, how far they read, what their devices are and the last day each was used goes in locked notes to their
  own devices. Two devices can write at once without losing anything. It is the day and not the hour, written once a day.
- A push address is kept locked, with a code that only the people in that chat have. Whoever writes sends the code along; the
  server opens the address, rings, and forgets it ([bells.js](bells.js)).
- Someone can be named with `~` in a message. In a group they hear of it on a bell of their own, also if the group is muted. That bell comes from a
  secret of the group that the server never gets: otherwise it could try everyone's and learn who is there. Who named them goes as a
  mark that only the group can read, never the same twice. Every message to a group carries five of these bells, and those not needed lead nowhere.
- `/poke` is never sent as a message: it asks RemiliaNET for the poke, and what comes of it is seen only by whoever wrote it.
- A notice says who wrote, or in which group, and how many messages are unread, or who added one to a group. The server only says which bell rang and how many times, locked for that phone
  (RFC 8291, [server/push.js](server/push.js)); whose bell it is, only the phone knows ([sw.js](sw.js)). The first message rings at once. If
  more come, it rings once a minute at most, and until then they are counted in the server's memory and nowhere else.
- The account key travels between devices inside a vault that the server keeps and cannot open. The vault's key is kept
  in boxes, one for each way of opening ([vault.js](vault.js)). Making a new backup key changes the vault's key
  too, so the old one no longer opens it. Whoever has the old one and an old copy of the database can still open that copy.
- Each device enters the server with an ECDSA P-256 key of its own, so removing one works.
- A login binds both keys and a single-use ticket into the OpenID Connect `nonce`. The proof can be shown to contacts
  and is no good to enter with.
- [config.js](config.js) carries a copy of the public keys RemiliaNET signs with, for when it does not answer or retires
  one. Those it shows today are always tried first.
- An account is RemiliaNET's `sub`, which does not change. Keys and blocks hang from it. The handle is a label, and the
  server passes on the proof from each person's last login, which says today's.
- Handles change hands. The first time you write to someone, your browser asks RemiliaNET whose the handle is today, and
  compares it with the account the server gave ([client.js](client.js)). Not when adding people to a group: to ask about each of them would
  tell RemiliaNET who is in it.
- Names are anyone's choice. One that looks like a handle, or in a group one that is also someone else's, is not shown: the handle is.
- The server is one class over SQLite and WebSockets ([server/hub.js](server/hub.js)), in a Cloudflare Durable Object
  ([server/worker.js](server/worker.js)). It writes no logs, and Cloudflare's are turned off
  ([server/wrangler.toml](server/wrangler.toml)).

## Verifying

Node 22 and Chrome. There is nothing to install.

```sh
node --test test/*.test.mjs
node test/browser.mjs
node test/browser-groups.mjs
node test/browser-find.mjs
node test/browser-media.mjs
node test/browser-opening.mjs
node test/browser-settings.mjs
node test/browser-filters.mjs
node test/browser-naming.mjs
node test/browser-typing.mjs
node test/browser-title.mjs
node test/browser-invites.mjs
node test/browser-links.mjs
node test/browser-passkey.mjs
```

The second walks people through the app in a separate Chrome, with a temporary profile and virtual passkeys, and
ends with `no errors in the console`. The third does the same with four people in a group. None of them touches RemiliaNET. With
`TALK=ws://localhost:8787` they use the server that `wrangler dev` runs there.

`node tools/serve.mjs` runs RemiTalk on this computer with made-up people. Open `http://fulano.localhost:3000`, who lets
people in, and `http://mengana.localhost:3000`.

## Layout

| Path | Contents |
| --- | --- |
| `index.html`, `app.js`, `style.css` | The screens |
| `client.js`, `store.js` | What the app does, and where a browser keeps its keys |
| `line.js`, `permits.js` | A connection to the server, and how to use one without a name |
| `proof.js`, `keys.js`, `vault.js`, `bytes.js` | Whose key it is, messages, the vault |
| `order.js`, `bells.js`, `sw.js` | The order and time of messages, notices, and how they are shown |
| `groups.js`, `seats.js` | Groups: which ones there are and who is in them, and how a message is locked for several people |
| `files.js` | How photos, voices and files are locked |
| `find.js` | Finding words in what was said in a chat |
| `video.js` | How a video is made smaller |
| `photos.js`, `voice.js` | What is taken off a photo or a recording, and how a voice is recorded |
| `words.js` | Bold, italic, lists and the others, and addresses, in what is written |
| `friends.js` | Friends and pokes on RemiliaNET |
| `config.js` | Where RemiliaNET and the server are, and their public keys |
| `card.png` | What a chat shows under a link to RemiTalk, drawn by `tools/opening.mjs` |
| `manifest.js`, `*.webmanifest` | What a phone or a computer needs to install it |
| `version.js` | Whether there is a newer app than the one that is open |
| `callback.html`, `callback.js` | Where RemiliaNET sends people back |
| `brand/` | RemiliaNET's login button, from its [login kit](https://docs.remilia.net/brand/login-button), unchanged. The typeface is under the SIL Open Font License |
| `server/` | The server: `worker.js` on Cloudflare, `node.mjs` on a computer |
| `test/` | The checks, and the stand-in for RemiliaNET |
| `tools/` | Local server, icon drawing, sender of a test notice |
