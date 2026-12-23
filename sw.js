// Pintaru Inhil PWA — cache SHELL saja.
// Aplikasi (/exec Apps Script) dan semua data selalu dari jaringan, tidak pernah di-cache.
// v72: Web Push tanpa payload + badge ikon.
// Audit v72: cache v5, hapus hanya prefix sendiri, navigasi ikut
// di-cache, aset hanya allowlist shell, tanpa memaksa SW baru aktif,
// badge push menambah hitungan tersimpan, klik notifikasi
// menavigasi ke ?menu=notifikasi, subscription baru disimpan
// pending untuk disinkronkan shell/aplikasi.
const CACHE = 'pintaru-inhil-shell-v5';
const PREFIX = 'pintaru-inhil-shell-';
// Cache meta (hitungan badge + pending subscription) bukan aset
// shell; jangan ikut terhapus saat versi cache shell berganti.
const META = 'pintaru-inhil-shell-meta';
const BADGE_KEY = './__pintaru_badge_count__';
const PENDING_KEY = './__pintaru_push_pending__';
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
// Allowlist aset shell (pathname absolut terhadap scope): hanya
// berkas ini yang boleh dilayani/disimpan cache. GET same-origin
// lain (halaman/berkas lain di origin yang sama) lewat jaringan
// apa adanya, tidak di-cache.
const SHELL_PATHS = new Set(
  SHELL.map((p) => new URL(p, self.registration.scope).pathname)
);

self.addEventListener('install', (event) => {
  // Tanpa memaksa aktif: SW baru menunggu sampai jendela lama
  // ditutup, lalu aktif pada pembukaan berikutnya — konsisten
  // dengan kabar shell "pembaruan siap untuk pembukaan
  // berikutnya" dan tidak mengganti shell di tengah pekerjaan.
  event.waitUntil(
    caches.open(CACHE).then((cache) => cache.addAll(SHELL))
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(
        keys
          .filter((k) => k.startsWith(PREFIX) && k !== CACHE && k !== META)
          .map((k) => caches.delete(k))
      ))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const url = new URL(event.request.url);
  // Lintas origin (termasuk /exec Apps Script): selalu jaringan, jangan cache.
  if (url.origin !== self.location.origin) return;
  if (event.request.method !== 'GET') return;

  // Navigasi shell: jaringan dulu; respons segar disimpan ke
  // kunci kanonis index.html (query ?menu=... tidak membuat
  // entri baru) agar pembukaan offline berikutnya tetap dapat
  // shell. Offline: sajikan salinan cache itu.
  if (event.request.mode === 'navigate') {
    event.respondWith(
      fetch(event.request).then((res) => {
        if (res && res.ok) {
          const copy = res.clone();
          caches.open(CACHE)
            .then((cache) => cache.put('./index.html', copy))
            .catch(() => {});
        }
        return res;
      }).catch(() =>
        caches.match('./index.html', { ignoreSearch: true })
          .then((hit) => hit || caches.match('./', { ignoreSearch: true }))
      )
    );
    return;
  }

  // Di luar allowlist shell: jaringan apa adanya, tanpa cache.
  if (!SHELL_PATHS.has(url.pathname)) return;

  // Aset shell: cache dulu, lalu jaringan (dan segarkan cache).
  event.respondWith(
    caches.match(event.request, { ignoreSearch: true }).then((hit) => {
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

// --- Meta tersimpan: hitungan badge & pending subscription ---
function bacaMeta(key) {
  return caches.open(META)
    .then((cache) => cache.match(key))
    .then((res) => (res ? res.json() : null))
    .catch(() => null);
}
function simpanMeta(key, nilai) {
  return caches.open(META)
    .then((cache) => cache.put(key, new Response(JSON.stringify(nilai), {
      headers: { 'Content-Type': 'application/json' }
    })))
    .catch(() => {});
}
function hapusMeta(key) {
  return caches.open(META)
    .then((cache) => cache.delete(key))
    .catch(() => {});
}
function jepitBadge(n) {
  return Math.max(0, Math.min(999, parseInt(n, 10) || 0));
}

// Shell menyinkronkan jumlah badge sebenarnya dari aplikasi dan
// mengabarkan pending yang sudah tersimpan server.
self.addEventListener('message', (event) => {
  const d = event.data || {};
  if (d.type === 'pintaru-badge-sync') {
    event.waitUntil(simpanMeta(BADGE_KEY, { count: jepitBadge(d.count) }));
  } else if (d.type === 'pintaru-push-pending-clear') {
    event.waitUntil(hapusMeta(PENDING_KEY));
  }
});

// v72 Web Push: server mengirim ketukan TANPA payload (tanpa judul/isi/PII).
// Notifikasi selalu generik; detail hanya di dalam aplikasi sesudah login.
// Badge: tambahkan 1 ke hitungan terakhir yang disinkronkan
// aplikasi — jangan timpa jadi 1 bila masih ada yang belum dibaca.
self.addEventListener('push', (event) => {
  event.waitUntil(
    bacaMeta(BADGE_KEY).then((meta) => {
      const berikut = jepitBadge((meta && meta.count) || 0) + 1;
      const tugas = [
        self.registration.showNotification('Pintaru Inhil', {
          body: 'Ada notifikasi baru. Buka aplikasi untuk melihatnya.',
          icon: 'icons/icon-192.png',
          badge: 'icons/favicon-32.png',
          tag: 'pintaru-inhil-notif',
          renotify: true,
          data: { url: './?menu=notifikasi' }
        }),
        simpanMeta(BADGE_KEY, { count: jepitBadge(berikut) })
      ];
      if (self.navigator && self.navigator.setAppBadge) {
        tugas.push(
          self.navigator.setAppBadge(jepitBadge(berikut)).catch(() => {})
        );
      }
      return Promise.all(tugas);
    })
  );
});

// Klik notifikasi: navigasikan jendela shell yang sudah terbuka
// ke ?menu=notifikasi lalu fokuskan (atau buka jendela baru).
// Badge TIDAK dibersihkan membabi buta di sini — notifikasi lain
// bisa masih belum dibaca; aplikasi menyinkronkan jumlah
// sebenarnya sesudah terbuka di menu notifikasi.
self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const scope = self.registration.scope;
  let target = new URL('./?menu=notifikasi', scope).href;
  try {
    const dariData = new URL(
      (event.notification.data && event.notification.data.url) || '',
      scope
    );
    const menu = dariData.searchParams.get('menu');
    if (dariData.origin === self.location.origin &&
        dariData.href.startsWith(scope) &&
        ['dashboard', 'kkrtr', 'berkas', 'notifikasi'].includes(menu)) {
      target = dariData.href;
    }
  } catch (e) { /* pakai target bawaan */ }
  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true })
      .then((daftar) => {
        const klien = daftar.find((c) => c.url.startsWith(scope)) || daftar[0];
        if (klien) {
          const fokus = () => ('focus' in klien ? klien.focus() : undefined);
          if ('navigate' in klien && klien.url !== target) {
            return klien.navigate(target).then(fokus, fokus);
          }
          return fokus();
        }
        if (self.clients.openWindow) return self.clients.openWindow(target);
        return undefined;
      })
  );
});

// Subscription bisa diganti browser (pushsubscriptionchange):
// daftar ulang dengan kunci yang sama, lalu SIMPAN hasilnya
// sebagai pending di cache meta + kabarkan ke jendela shell yang
// terbuka. Shell meneruskannya ke aplikasi (saat ready /
// push-status) agar subscription baru tersimpan di server —
// tidak menunggu user membuka Pengaturan > Notifikasi.
self.addEventListener('pushsubscriptionchange', (event) => {
  event.waitUntil(
    (async () => {
      let sub = event.newSubscription || null;
      const kunci = event.oldSubscription &&
        event.oldSubscription.options &&
        event.oldSubscription.options.applicationServerKey;
      if (!sub && kunci) {
        try {
          sub = await self.registration.pushManager.subscribe({
            userVisibleOnly: true,
            applicationServerKey: kunci
          });
        } catch (e) { sub = null; }
      }
      const pending = {
        subscription: sub ? sub.toJSON() : null,
        oldEndpoint: (event.oldSubscription &&
          event.oldSubscription.endpoint) || '',
        perluDaftarUlang: !sub,
        waktu: Date.now()
      };
      await simpanMeta(PENDING_KEY, pending);
      const daftar = await self.clients.matchAll({
        type: 'window', includeUncontrolled: true
      });
      daftar.forEach((klien) => {
        try {
          klien.postMessage({ type: 'pintaru-push-pending', pending });
        } catch (e) {}
      });
    })()
  );
});
