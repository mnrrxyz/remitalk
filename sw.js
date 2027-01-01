// Shows the notices. A push says which bell rang and how many times, locked for this device (server/push.js). Whose bell it is, only this
// device knows: the app leaves it written here (`callers`, in client.js). A push that says nothing, or a bell nobody knows, is shown
// without a name.
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (event) => event.waitUntil(Promise.all([self.clients.claim(), caches.delete('stage-0')])));

// The same place where store.js keeps things. What it reads and what it writes go together: two pushes may arrive at once.
function change(key, work) {
  return new Promise((ok, fail) => {
    const open = indexedDB.open('remitalk', 1);
    open.onupgradeneeded = () => open.result.createObjectStore('all');
    open.onerror = () => fail(open.error);
    open.onsuccess = () => {
      const tx = open.result.transaction('all', 'readwrite');
      const all = tx.objectStore('all');
      const had = all.get(key);
      let now;
      had.onsuccess = () => { now = work(had.result); if (now !== undefined && now !== had.result) all.put(now, key); };
      tx.oncomplete = () => { open.result.close(); ok(now); };
      tx.onerror = tx.onabort = () => fail(tx.error);
    };
  });
}
const noticesOf = async (sub, call = false) => (await self.registration.getNotifications()).filter((n) => n.data?.sub === sub && !!n.data.call === call);
const allOf = async (sub) => [...await noticesOf(sub), ...await noticesOf(sub, true)];
// Who in a group named this person: the one whose mark it is. The same sum as markOf in bells.js, which cannot be brought here.
async function namedBy({ calls, who }, by) {
  const salt = String(by).slice(0, 8);
  for (const [sub, handle] of who) {
    const sum = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`remitalk/v2/from|${calls}|${salt}|${sub}`)));
    if (salt + btoa(String.fromCharCode(...sum)).replace(/\+/g, '-').replace(/\//g, '_').slice(0, 12) === by) return handle;
  }
  return null;
}

async function show(said) {
  // For a person, and not from a bell. Whoever waited is in; and the owner hears that someone asks.
  if (said?.in) return ['You’re in', { body: 'Open RemiTalk to start', icon: '/icon-192.png', tag: 'in' }];
  if (typeof said?.asked === 'string') {
    await change('shown', (all) => new Map(all).set('requests', true));
    return [`~${said.asked}`, { body: 'Asked to join', icon: '/icon-192.png', tag: `asked:${said.asked}`, data: { sub: 'requests' } }];
  }
  const who = said && (await change('callers', (all) => all))?.get(said.bell);
  if (!who || !(said.n > 0)) return null;
  const { sub, handle, name, door, call } = who;      // `name`: of a group
  // They added this person to a group. Which one, only the app will know.
  if (door) {
    const added = `added:${sub}`;
    await change('shown', (all) => new Map(all).set(added, true));
    for (const old of await noticesOf(added).catch(() => [])) old.close();
    return [`~${handle}`, { body: 'Added you to a group', icon: '/icon-192.png', tag: added, renotify: true, data: { sub: added } }];
  }
  // How many are unread. The app writes it every time it is looked at.
  const n = (await change('rang', (all) => new Map(all).set(sub, (all?.get(sub) ?? 0) + said.n))).get(sub);
  await change('shown', (all) => new Map(all).set(sub, true));
  // Someone named them in a group. It stays there, whatever else is said after it.
  if (call) {
    const by = said.n === 1 && await namedBy(call, said.by);
    for (const old of await noticesOf(sub, true).catch(() => [])) old.close();
    return [name, { body: by ? `~${by} mentioned you` : said.n > 1 ? `You were mentioned ${said.n} times` : 'You were mentioned', icon: '/icon-192.png', tag: `call:${sub}`, renotify: true, data: { sub, call: true } }];
  }
  // `tag` makes the new one take the place of the old one, but not on iPhone (WebKit, bug 258922). There the old one has to be closed,
  // and it can only be closed 30 seconds after it was shown: the server lets a minute go by.
  for (const old of await noticesOf(sub).catch(() => [])) old.close();
  return [name ?? `~${handle}`, { body: name ? (n > 1 ? `${n} new group messages` : 'New group message') : n > 1 ? `${n} new messages` : 'New message', icon: '/icon-192.png', tag: sub, renotify: true, data: { sub } }];
}
self.addEventListener('push', (event) => {
  let said = null;
  try { said = event.data?.json(); } catch { /* shown without a name */ }
  // Whatever happens something is shown: iPhone stops the pushes of whoever does not. No app name here: it adds "from RemiTalk" by itself.
  event.waitUntil(show(said).catch(() => null).then((named) => self.registration.showNotification(...(named ?? ['You have a new message', { icon: '/icon-192.png', tag: 'message', renotify: true }]))));
});

// The app reads `tapped` when it opens or comes back, and goes to that chat. It does not go in the address: GitHub would see it.
self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const { sub } = event.notification.data ?? {};
  event.waitUntil((async () => {
    if (sub) await change('tapped', () => ({ sub, at: Date.now() })).catch(() => {});
    const [page] = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    if (!page) return self.clients.openWindow('/');
    page.postMessage('tapped');
    return page.focus();
  })());
});
// Swept away, and not tapped: see `tapped` in app.js.
self.addEventListener('notificationclose', (event) => {
  const { sub } = event.notification.data ?? {};
  if (sub) event.waitUntil((async () => { if (!(await allOf(sub)).length) await change('shown', (all) => { const left = new Map(all); left.delete(sub); return left; }); })().catch(() => {}));
});
