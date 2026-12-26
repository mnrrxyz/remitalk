// Shows the notice. The push arrives empty: Apple, Google and RemiTalk's server only learn that something arrived.
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (event) => event.waitUntil(self.clients.claim()));

self.addEventListener('push', (event) => event.waitUntil((async () => {
  const cache = await caches.open('stage-0');
  await cache.put('/last-push', new Response(String(Date.now())));   // the test page reports that it arrived
  // No app name here: iPhone adds "from RemiTalk" by itself.
  await self.registration.showNotification('You have a new message', { icon: '/icon-192.png', tag: 'message', renotify: true });
  for (const page of await self.clients.matchAll({ includeUncontrolled: true })) page.postMessage('push');
})()));

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  event.waitUntil((async () => {
    const [page] = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    return page ? page.focus() : self.clients.openWindow('/');
  })());
});
