// Shows the notice. The push arrives empty: Apple, Google and RemiTalk's server only learn that something arrived.
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (event) => event.waitUntil(Promise.all([self.clients.claim(), caches.delete('stage-0')])));

self.addEventListener('push', (event) => {
  // No app name here: iPhone adds "from RemiTalk" by itself.
  event.waitUntil(self.registration.showNotification('You have a new message', { icon: '/icon-192.png', tag: 'message', renotify: true }));
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  event.waitUntil((async () => {
    const [page] = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    return page ? page.focus() : self.clients.openWindow('/');
  })());
});
