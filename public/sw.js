// Relay — service worker : coquille hors ligne, partage Android, notifications.
const VERSION = 'relay-v3';
const SHELL = ['/', '/index.html', '/app.css', '/app.js', '/vendor/fflate.js', '/manifest.webmanifest', '/img/symbole.webp', '/img/texte.webp', '/img/logo.webp', '/icons/icon-192.png'];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(VERSION).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== VERSION && k !== 'relay-share').map((k) => caches.delete(k))))
    .then(() => self.clients.claim()));
});

// Résultat du dernier partage, lu par la page (même si elle s'ouvre après la fin de l'envoi).
async function setShareStatus(status) {
  const cache = await caches.open('relay-share');
  await cache.put('/shared/status', new Response(JSON.stringify(status)));
  const bc = new BroadcastChannel('relay-share'); bc.postMessage(status); bc.close();
}

// Partage Android : envoi direct vers les machines cochées dans Relay (ou à tous).
async function sendShared(form) {
  const text = [form.get('title'), form.get('text'), form.get('url')].filter(Boolean).join('\n').trim();
  const files = form.getAll('files').filter((f) => f instanceof File && f.size);
  const out = new FormData();
  out.append('targets', 'default');
  if (text) out.append('text', text);
  files.forEach((f) => out.append('file', f, f.name));
  const n = files.length + (text ? 1 : 0);
  try {
    const res = await fetch('/api/items', { method: 'POST', body: out, credentials: 'same-origin' });
    if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || res.statusText);
    await setShareStatus({ state: 'sent', n });
  } catch (err) {
    // Échec : on garde le contenu de côté pour que l'appli propose de le renvoyer.
    const cache = await caches.open('relay-share');
    if (text) await cache.put('/shared/text', new Response(text));
    let i = 0;
    for (const f of files) {
      await cache.put(`/shared/file-${i++}`, new Response(f, { headers: { 'Content-Type': f.type || 'application/octet-stream', 'x-name': encodeURIComponent(f.name) } }));
    }
    await setShareStatus({ state: 'failed', n, error: err.message });
  }
}

self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (url.origin !== location.origin) return;

  if (url.pathname === '/share' && e.request.method === 'POST') {
    e.respondWith((async () => {
      const form = await e.request.formData();
      const n = form.getAll('files').filter((f) => f instanceof File && f.size).length + (['title', 'text', 'url'].some((k) => form.get(k)) ? 1 : 0);
      await setShareStatus({ state: 'sending', n });
      e.waitUntil(sendShared(form));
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
  const actions = [];
  if (data.type === 'text') actions.push({ action: 'copy', title: 'Copier' });
  if (data.type === 'link') actions.push({ action: 'open', title: 'Ouvrir' }, { action: 'copy', title: 'Copier' });
  if (data.type === 'file') actions.push({ action: 'download', title: data.folder ? 'Télécharger le dossier' : 'Télécharger' });
  e.waitUntil(self.registration.showNotification(data.title || 'Relay', {
    body: data.body || 'Nouvel élément',
    tag: data.tag,
    icon: '/icons/icon-192.png',
    badge: '/icons/badge-96.png',
    actions,
    data: { id: data.id, type: data.type, text: data.text }
  }));
});

self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  const d = e.notification.data || {};
  e.waitUntil((async () => {
    if (e.action === 'open' && d.text) {
      fetch(`/api/items/${d.id}/retrieve`, { method: 'POST', credentials: 'same-origin' }).catch(() => {});
      return self.clients.openWindow(d.text);
    }
    // Copier / télécharger : l'appli s'ouvre (ou revient au premier plan) et fait l'action.
    const params = new URLSearchParams({ from: 'notif' });
    if (d.id && (e.action === 'copy' || e.action === 'download')) params.set(e.action, d.id);
    else if (d.id) params.set('focus', d.id);
    const target = '/?' + params;
    const wins = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    const win = wins.find((w) => new URL(w.url).origin === location.origin);
    if (win) {
      await win.focus();
      win.postMessage({ relayAction: Object.fromEntries(params) });
      return;
    }
    return self.clients.openWindow(target);
  })());
});
