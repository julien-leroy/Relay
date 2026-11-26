// Relay — service worker : coquille hors ligne, partage Android, notifications.
const VERSION = 'relay-v1';
const SHELL = ['/', '/index.html', '/app.css', '/app.js', '/manifest.webmanifest', '/img/symbole.webp', '/img/texte.webp', '/img/logo.webp', '/icons/icon-192.png'];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(VERSION).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== VERSION && k !== 'relay-share').map((k) => caches.delete(k))))
    .then(() => self.clients.claim()));
});

self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (url.origin !== location.origin) return;

  // Partage depuis Android : on garde le contenu de côté et on ouvre l'appli pour choisir le destinataire.
  if (url.pathname === '/share' && e.request.method === 'POST') {
    e.respondWith((async () => {
      const form = await e.request.formData();
      const cache = await caches.open('relay-share');
      for (const k of await cache.keys()) await cache.delete(k);
      const text = [form.get('title'), form.get('text'), form.get('url')].filter(Boolean).join('\n').trim();
      if (text) await cache.put('/shared/text', new Response(text));
      let i = 0;
      for (const f of form.getAll('files')) {
        if (!(f instanceof File) || !f.size) continue;
        await cache.put(`/shared/file-${i++}`, new Response(f, { headers: { 'Content-Type': f.type || 'application/octet-stream', 'x-name': encodeURIComponent(f.name) } }));
      }
      return Response.redirect('/?shared=1', 303);
    })());
    return;
  }

  if (e.request.method !== 'GET' || url.pathname.startsWith('/api/')) return;

  // Réseau d'abord (toujours à jour sur le réseau local), cache en secours.
  e.respondWith(
    fetch(e.request).then((res) => {
      if (res.ok && SHELL.includes(url.pathname)) { const copy = res.clone(); caches.open(VERSION).then((c) => c.put(e.request, copy)); }
      return res;
    }).catch(() => caches.match(e.request).then((r) => r || caches.match('/index.html')))
  );
});

self.addEventListener('push', (e) => {
  let data = {};
  try { data = e.data ? e.data.json() : {}; } catch { data = { title: 'Relay', body: e.data && e.data.text() }; }
  e.waitUntil(self.registration.showNotification(data.title || 'Relay', {
    body: data.body || 'Nouvel élément',
    tag: data.tag,
    icon: '/icons/icon-192.png',
    badge: '/icons/badge-96.png',
    data: { url: '/' }
  }));
});

self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  e.waitUntil((async () => {
    const wins = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    const win = wins.find((w) => new URL(w.url).origin === location.origin);
    if (win) return win.focus();
    return self.clients.openWindow('/');
  })());
});
