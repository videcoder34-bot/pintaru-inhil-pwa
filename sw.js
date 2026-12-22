// Pintaru Inhil PWA — cache SHELL saja.
// Aplikasi (/exec Apps Script) dan semua data selalu dari jaringan, tidak pernah di-cache.
// v72: Web Push tanpa payload + badge ikon.
const CACHE = 'pintaru-inhil-shell-v4';
const SHELL = [
  './',
  './index.html',
  './manifest.webmanifest',
  './icons/icon-192.png',
  './icons/icon-512.png',
  './icons/icon-maskable-192.png',
  './icons/icon-maskable-512.png',
  './icons/apple-touch-icon.png',
  './icons/favicon-32.png'
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE).then((cache) => cache.addAll(SHELL)).then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const url = new URL(event.request.url);
  // Lintas origin (termasuk /exec Apps Script): selalu jaringan, jangan cache.
  if (url.origin !== self.location.origin) return;
  if (event.request.method !== 'GET') return;

  // Navigasi shell: jaringan dulu, fallback cache saat offline.
  if (event.request.mode === 'navigate') {
    event.respondWith(
      fetch(event.request).catch(() => caches.match('./index.html'))
    );
    return;
  }

  // Aset shell: cache dulu, lalu jaringan (dan segarkan cache).
  event.respondWith(
    caches.match(event.request).then((hit) => {
      const network = fetch(event.request).then((res) => {
        if (res && res.ok) {
          const copy = res.clone();
          caches.open(CACHE).then((cache) => cache.put(event.request, copy));
        }
        return res;
      }).catch(() => hit);
      return hit || network;
    })
  );
});

// v72 Web Push: server mengirim ketukan TANPA payload (tanpa judul/isi/PII).
// Notifikasi selalu generik; detail hanya di dalam aplikasi sesudah login.
self.addEventListener('push', (event) => {
  event.waitUntil(
    self.registration.showNotification('Pintaru Inhil', {
      body: 'Ada notifikasi baru. Buka aplikasi untuk melihatnya.',
      icon: 'icons/icon-192.png',
      badge: 'icons/favicon-32.png',
      tag: 'pintaru-inhil-notif',
      renotify: true,
      data: { url: './' }
    }).then(() => {
      if (self.navigator && self.navigator.setAppBadge) {
        return self.navigator.setAppBadge(1).catch(() => {});
      }
    })
  );
});

// Klik notifikasi: fokuskan jendela aplikasi yang sudah terbuka,
// atau buka shell. Badge dibersihkan; aplikasi akan menyinkronkan
// jumlah sebenarnya saat terbuka.
self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const target = (event.notification.data && event.notification.data.url) || './';
  event.waitUntil(
    Promise.resolve()
      .then(() => {
        if (self.navigator && self.navigator.clearAppBadge) {
          return self.navigator.clearAppBadge().catch(() => {});
        }
      })
      .then(() => self.clients.matchAll({ type: 'window', includeUncontrolled: true }))
      .then((daftar) => {
        for (const klien of daftar) {
          if ('focus' in klien) return klien.focus();
        }
        if (self.clients.openWindow) return self.clients.openWindow(target);
      })
  );
});

// Subscription bisa diganti browser (pushsubscriptionchange):
// daftar ulang dengan kunci yang sama; aplikasi menyimpan ulang
// subscription baru saat user membuka Pengaturan > Notifikasi.
self.addEventListener('pushsubscriptionchange', (event) => {
  const kunci = event.oldSubscription &&
    event.oldSubscription.options &&
    event.oldSubscription.options.applicationServerKey;
  if (!kunci) return;
  event.waitUntil(
    self.registration.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: kunci
    }).catch(() => {})
  );
});
