// Pintaru Inhil PWA — cache SHELL saja.
// Aplikasi (/exec Apps Script) dan semua data selalu dari jaringan, tidak pernah di-cache.
// v72 Web Push; v179 payload terenkripsi + badge siluet.
// Audit v72: cache v5, hapus hanya prefix sendiri, navigasi ikut
// di-cache, aset hanya allowlist shell, tanpa memaksa SW baru aktif,
// badge push menambah hitungan tersimpan, klik notifikasi
// menavigasi ke ?menu=notifikasi, subscription baru disimpan
// pending untuk disinkronkan shell/aplikasi.
// Audit v74: cache navigasi hanya pathname shell (./ dan
// ./index.html); SW baru tidak menunggu tanpa batas (skipWaiting
// terkendali dari shell + langsung aktif bila tidak ada jendela);
// klik notifikasi mem-postMessage klien shell terbuka (guard form
// kotor di aplikasi); pending pushsubscriptionchange
// ter-minimisasi + fingerprint kunci.
// Audit v75: cache shell-v7; handler pesan memeriksa pengirim
// (hanya jendela shell dalam scope); badge increment
// terserialisasi + seq/waktu anti sinkron basi menimpa increment;
// klik notifikasi memilih klien shell yang benar (pathname shell,
// fokus/terlihat dulu); aset/navigasi hanya cache sendiri tanpa
// ignoreSearch lintas cache origin; pending meta kedaluwarsa
// 7 hari + tolak waktu masa depan; sidik kunci = SHA-256 hex
// penuh raw applicationServerKey (definisi shell, server
// menyamakan).
const CACHE = 'pintaru-inhil-shell-v216'; /* v284 */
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
  './icons/favicon-32.png',
  './icons/badge-96.png',
  './icons/icon-notif-256.png',
  './login-poster.jpg',
  './ptr-hand.png'
];
// Allowlist aset shell (pathname absolut terhadap scope): hanya
// berkas ini yang boleh dilayani/disimpan cache. GET same-origin
// lain (halaman/berkas lain di origin yang sama) lewat jaringan
// apa adanya, tidak di-cache.
const SHELL_PATHS = new Set(
  SHELL.map((p) => new URL(p, self.registration.scope).pathname)
);
// v154 video login: allowlist cache-first sesudah unduh
// pertama, tidak ikut precache install (770 KB).
SHELL_PATHS.add(
  new URL('./login-video.mp4', self.registration.scope).pathname);
// Navigasi yang boleh di-cache hanya shell itu sendiri; navigasi
// same-origin lain tidak disimpan dan tidak dilayani dari cache.
const NAV_PATHS = new Set([
  new URL('./', self.registration.scope).pathname,
  new URL('./index.html', self.registration.scope).pathname
]);

// Klien shell yang sah: jendela same-origin dalam scope yang
// pathname-nya persis shell (./ atau ./index.html, query ?menu=
// boleh). Halaman lain di origin/scope yang sama bukan shell.
function urlShellSah(nilai) {
  try {
    const u = new URL(nilai);
    return u.origin === self.location.origin &&
      u.href.startsWith(self.registration.scope) &&
      NAV_PATHS.has(u.pathname);
  } catch (e) { return false; }
}
function klienShellSah(klien) {
  return !!(klien && typeof klien.url === 'string' &&
    urlShellSah(klien.url));
}
// Urutan pilihan klien: yang sedang fokus, lalu yang terlihat,
// lalu sisanya — klik notifikasi/pesan tidak mendarat di jendela
// shell latar yang salah.
function urutKlienShell(daftar) {
  return daftar.filter(klienShellSah).sort((a, b) => {
    const skor = (k) => (k.focused ? 2 : 0) +
      (k.visibilityState === 'visible' ? 1 : 0);
    return skor(b) - skor(a);
  });
}

self.addEventListener('install', (event) => {
  // Tidak memaksa aktif di tengah pekerjaan user: shell yang
  // memutuskan skipWaiting terkendali (saat splash / atas
  // persetujuan aplikasi) dan mengabarkan pembaruan ke aplikasi.
  // Bila tidak ada jendela sama sekali, tidak ada yang diganggu —
  // langsung aktif agar SW baru tidak menunggu tanpa batas.
  event.waitUntil(
    caches.open(CACHE)
      // v103 precache reload: aset shell + manifest tidak
      // boleh diambil dari HTTP cache lama (warna manifest
      // lama menahan strip sistem bawah tetap teal).
      .then((cache) => cache.addAll(
        SHELL.map((p) => new Request(p, { cache: 'reload' }))))
      .then(() => self.clients.matchAll({
        type: 'window', includeUncontrolled: true
      }))
      .then((daftar) => {
        if (!daftar.length) return self.skipWaiting();
        return undefined;
      })
  );
});

const PENDING_UMUR_MS = 7 * 24 * 60 * 60 * 1000;
function pendingKedaluwarsa(p) {
  const waktu = Number(p && p.waktu) || 0;
  // Kedaluwarsa 7 hari sama seperti localStorage shell; waktu
  // masa depan ditolak (tidak pernah kedaluwarsa menurut umur).
  return !waktu || waktu > Date.now() ||
    Date.now() - waktu > PENDING_UMUR_MS;
}

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(
        keys
          .filter((k) => k.startsWith(PREFIX) && k !== CACHE && k !== META)
          .map((k) => caches.delete(k))
      ))
      // Auth pending di cache meta tidak disimpan melewati
      // kedaluwarsa 7 hari, walau shell tidak pernah dibuka lagi.
      .then(() => bacaMeta(PENDING_KEY))
      .then((pending) => (pending && pendingKedaluwarsa(pending)
        ? hapusMeta(PENDING_KEY) : undefined))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const url = new URL(event.request.url);
  // Lintas origin (termasuk /exec Apps Script): selalu jaringan, jangan cache.
  if (url.origin !== self.location.origin) return;
  if (event.request.method !== 'GET') return;

  // Navigasi shell (hanya ./ dan ./index.html): jaringan dulu;
  // respons segar disimpan ke kunci kanonis index.html (query
  // ?menu=... tidak membuat entri baru) agar pembukaan offline
  // berikutnya tetap dapat shell. Offline: sajikan salinan itu.
  // Navigasi same-origin lain: jaringan apa adanya, tanpa cache.
  if (event.request.mode === 'navigate') {
    if (!NAV_PATHS.has(url.pathname)) return;
    event.respondWith(
      fetch(event.request).then((res) => {
        const tipe = res && res.headers &&
          (res.headers.get('content-type') || '');
        if (res && res.ok && tipe.indexOf('text/html') !== -1) {
          const copy = res.clone();
          caches.open(CACHE)
            .then((cache) => cache.put('./index.html', copy))
            .catch(() => {});
        }
        return res;
      }).catch(() =>
        // Hanya cache shell sendiri, kunci persis tanpa
        // ignoreSearch: caches.match global bisa menyajikan
        // entri aplikasi lain di origin yang sama.
        caches.open(CACHE).then((cache) =>
          cache.match('./index.html')
            .then((hit) => hit || cache.match('./')))
      )
    );
    return;
  }

  // Di luar allowlist shell: jaringan apa adanya, tanpa cache.
  if (!SHELL_PATHS.has(url.pathname)) return;

  // v103 manifest network-first: theme/background manifest
  // menentukan warna strip sistem PWA terpasang; manifest
  // cache-first bisa menyajikan warna lama. Jaringan dulu,
  // segarkan cache, fallback cache hanya saat offline.
  if (url.pathname.endsWith('/manifest.webmanifest')) {
    const kunciMan = url.origin + url.pathname;
    event.respondWith(
      fetch(event.request, { cache: 'no-cache' }).then((res) => {
        if (res && res.ok) {
          const copy = res.clone();
          caches.open(CACHE)
            .then((cache) => cache.put(new Request(kunciMan), copy))
            .catch(() => {});
        }
        return res;
      }).catch(() => caches.open(CACHE)
        .then((cache) => cache.match(kunciMan)))
    );
    return;
  }

  // Aset shell: cache dulu, lalu jaringan (dan segarkan cache
  // pada kunci kanonis tanpa query). Pencarian HANYA di cache
  // shell sendiri dengan kunci kanonis persis — tanpa
  // ignoreSearch lintas cache origin, yang bisa mengambil aset
  // aplikasi lain / varian query lain di origin yang sama.
  const kunciKanonis = url.origin + url.pathname;
  event.respondWith(
    caches.open(CACHE).then((cache) =>
      cache.match(kunciKanonis).then((hit) => {
        const network = fetch(event.request).then((res) => {
          if (res && res.ok) {
            const copy = res.clone();
            cache.put(new Request(kunciKanonis), copy).catch(() => {});
          }
          return res;
        }).catch(() => hit);
        if (hit) event.waitUntil(network.catch(() => {}));
        return hit || network;
      }))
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

// Semua operasi badge (increment push, sinkron dari aplikasi,
// permintaan hitungan) terserialisasi lewat satu rantai promise
// agar read-modify-write tidak saling menimpa / dobel saat push
// datang beruntun. Meta badge membawa seq (naik tiap perubahan
// di SW) + waktu: sinkron basi dari shell (dibuat sebelum
// increment push, tiba sesudahnya) tidak menimpa increment —
// serialisasi saja tidak cukup untuk itu.
let antrianBadge = Promise.resolve();
function antreBadge(kerja) {
  antrianBadge = antrianBadge.then(kerja, kerja);
  return antrianBadge;
}
function metaBadge(meta) {
  return {
    count: jepitBadge(meta && meta.count),
    seq: (meta && typeof meta.seq === 'number') ? meta.seq : 0,
    waktu: (meta && typeof meta.waktu === 'number') ? meta.waktu : 0
  };
}

// Shell menyinkronkan jumlah badge sebenarnya dari aplikasi,
// meminta hitungan tersimpan saat boot, mengabarkan pending yang
// sudah tersimpan server, dan menerapkan pembaruan terkendali.
self.addEventListener('message', (event) => {
  // Periksa pengirim: hanya jendela shell sah dalam scope yang
  // boleh memerintah SW (skipWaiting, badge, hapus pending).
  // Halaman same-origin lain / di luar scope / tanpa sumber
  // diabaikan seluruhnya.
  if (!klienShellSah(event.source)) return;
  const d = event.data || {};
  if (d.type === 'pintaru-skip-waiting') {
    event.waitUntil(self.skipWaiting());
  } else if (d.type === 'pintaru-badge-sync') {
    const count = jepitBadge(d.count);
    const waktu = (typeof d.waktu === 'number') ? d.waktu : Date.now();
    const basisSeq = (typeof d.basisSeq === 'number') ? d.basisSeq : null;
    event.waitUntil(antreBadge(() => bacaMeta(BADGE_KEY).then((meta) => {
      const kini = metaBadge(meta);
      // Anti dobel/timpa: sinkron yang dibuat sebelum perubahan
      // terakhir di SW (waktu lebih lama), atau sinkron awal
      // yang basis seq-nya sudah dilewati increment, tidak boleh
      // menurunkan hitungan yang lebih baru.
      if (waktu < kini.waktu) return undefined;
      if (basisSeq !== null && basisSeq !== kini.seq &&
          count < kini.count) return undefined;
      return simpanMeta(BADGE_KEY, {
        count, seq: kini.seq + 1, waktu
      });
    })));
  } else if (d.type === 'pintaru-badge-minta') {
    const port = event.ports && event.ports[0];
    event.waitUntil(antreBadge(() => bacaMeta(BADGE_KEY).then((meta) => {
      if (port) {
        const kini = metaBadge(meta);
        try { port.postMessage({ count: kini.count, seq: kini.seq }); }
        catch (e) { /* port tertutup */ }
      }
    })));
  } else if (d.type === 'pintaru-push-pending-clear') {
    event.waitUntil(hapusMeta(PENDING_KEY));
  }
});

// v179 Web Push berpayload terenkripsi aes128gcm: judul + isi
// nyata dari payload; ketukan tanpa payload (baris lama) dan
// payload rusak tetap fallback generik. Badge siluet transparan
// (alpha saja dibaca Android) + ikon warna latar transparan.
// Badge: tambahkan 1 ke hitungan tersimpan terakhir (disinkronkan
// aplikasi / increment push sebelumnya) — jangan timpa jadi 1
// bila masih ada yang belum dibaca.
self.addEventListener('push', (event) => {
  // Increment di dalam antrean serial yang sama dengan sinkron:
  // push beruntun masing-masing menambah tepat satu.
  event.waitUntil(antreBadge(() => bacaMeta(BADGE_KEY).then((meta) => {
    const kini = metaBadge(meta);
    const berikut = jepitBadge(kini.count + 1);
    // v179 isi nyata dari payload terenkripsi (sudah didekripsi
    // browser); validasi ketat, fallback generik bila kosong.
    let muatan79 = null;
    try {
      muatan79 = event.data ? event.data.json() : null;
    } catch (e) { muatan79 = null; }
    const bersih79 = (v, maks) => String(v || '')
      .replace(/\s+/g, ' ').trim().slice(0, maks);
    /* v279 isi lebih panjang (900) + baris baru dipertahankan
       agar tampilan diperluas Android terbaca utuh */
    const bersihIsi279 = (v) => String(v || '')
      .replace(/\r\n?/g, '\n')
      .replace(/[^\S\n]+/g, ' ')
      .replace(/ *\n */g, '\n')
      .replace(/\n{3,}/g, '\n\n').trim().slice(0, 900);
    const judul79 = bersih79(muatan79 && muatan79.judul, 90) ||
      'Pintaru Inhil';
    const isi79 = bersihIsi279(muatan79 && muatan79.isi) ||
      'Ada notifikasi baru. Buka aplikasi untuk melihatnya.';
    const menu79 = ['dashboard', 'kkrtr', 'kkpr', 'penilaian',
        'pmp', 'dokumen', 'berkas', 'notifikasi',
        'livechat'] /* v250 + v279 menu data */
      .includes(muatan79 && muatan79.menu)
      ? muatan79.menu : 'notifikasi';
    const tag79 = /^pintaru-inhil-[a-z0-9-]{1,40}$/
      .test(String((muatan79 && muatan79.tag) || ''))
      ? muatan79.tag : 'pintaru-inhil-notif';
    const tugas = [
      self.registration.showNotification(judul79, {
        body: isi79,
        /* v283 tanpa ikon besar: logo kanan dihapus,
           tersisa logo aplikasi PWA di kiri saja.
           Badge siluet kecil di kepala tetap. */
        badge: 'icons/badge-96.png',
        tag: tag79,
        renotify: true,
        vibrate: [200, 100, 200], /* v199 */
        timestamp: Date.now(),
        data: { url: './?menu=' + menu79 }
      }),
      simpanMeta(BADGE_KEY, {
        count: berikut, seq: kini.seq + 1, waktu: Date.now()
      })
    ];
    if (self.navigator && self.navigator.setAppBadge) {
      tugas.push(
        self.navigator.setAppBadge(berikut).catch(() => {})
      );
    }
    return Promise.all(tugas);
  })));
});

// Klik notifikasi: bila jendela shell sudah terbuka, fokuskan dan
// postMessage 'pintaru-buka-menu' — shell meneruskannya ke
// aplikasi sebagai 'pintaru-menu' agar navigasi melewati guard
// form kotor, tanpa reload/navigasi shell. Ini juga bekerja
// pada klik berikutnya saat URL shell sudah ?menu=notifikasi.
// Navigasi ?menu=... hanya fallback bila tidak ada klien shell.
// Badge TIDAK dibersihkan membabi buta di sini — notifikasi lain
// bisa masih belum dibaca; aplikasi menyinkronkan jumlah
// sebenarnya sesudah terbuka di menu notifikasi.
self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const scope = self.registration.scope;
  let menu = 'notifikasi';
  let target = new URL('./?menu=notifikasi', scope).href;
  try {
    const dariData = new URL(
      (event.notification.data && event.notification.data.url) || '',
      scope
    );
    const menuData = dariData.searchParams.get('menu');
    if (dariData.origin === self.location.origin &&
        dariData.href.startsWith(scope) &&
        ['dashboard', 'kkrtr', 'kkpr', 'penilaian', 'pmp',
         'dokumen', 'berkas', 'notifikasi',
         'livechat'].includes(menuData)) { /* v250+v279 */
      menu = menuData;
      target = dariData.href;
    }
  } catch (e) { /* pakai target bawaan */ }
  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true })
      .then(async (daftar) => {
        // Pilih klien shell yang benar: pathname persis shell
        // dalam scope (bukan sekadar awalan scope), fokus/
        // terlihat dulu. Coba berurutan; menu hanya dikirim ke
        // klien yang berhasil difokuskan, agar tidak dobel ke
        // jendela latar lain.
        const calon = urutKlienShell(daftar);
        for (const klien of calon) {
          try {
            const hasil = ('focus' in klien)
              ? await klien.focus() : klien;
            if (hasil) {
              klien.postMessage({ type: 'pintaru-buka-menu', menu });
              return undefined;
            }
          } catch (e) { /* coba klien berikutnya */ }
        }
        if (self.clients.openWindow) return self.clients.openWindow(target);
        return undefined;
      })
  );
});

// Sidik jari kunci VAPID — DEFINISI TETAP v75 sama dengan shell:
// SHA-256 hex PENUH (64 karakter) dari raw applicationServerKey.
function sidikKunci(bytes) {
  if (!bytes || !bytes.length || !self.crypto || !crypto.subtle) {
    return Promise.resolve('');
  }
  return crypto.subtle.digest('SHA-256', bytes).then((buf) => {
    const b = new Uint8Array(buf);
    let hex = '';
    for (let i = 0; i < b.length; i++) {
      hex += ('0' + b[i].toString(16)).slice(-2);
    }
    return hex;
  }).catch(() => '');
}
// Subscription pending hanya endpoint + keys.
function minimisasiSubscription(json) {
  if (!json || typeof json.endpoint !== 'string' || !json.endpoint) {
    return null;
  }
  const keys = json.keys || {};
  if (typeof keys.p256dh !== 'string' || typeof keys.auth !== 'string') {
    return null;
  }
  const hasil = {
    endpoint: json.endpoint,
    keys: { p256dh: keys.p256dh, auth: keys.auth }
  };
  if (json.expirationTime) hasil.expirationTime = json.expirationTime;
  return hasil;
}

// Subscription bisa diganti browser (pushsubscriptionchange):
// daftar ulang dengan kunci yang sama, lalu SIMPAN hasilnya
// sebagai pending ter-minimisasi + fingerprint kunci di cache
// meta dan kabarkan ke jendela shell yang terbuka. Shell
// meneruskannya ke aplikasi (boot-sync / push-status) agar
// subscription baru tersimpan di server dan aplikasi bisa
// mendeteksi kunci lama — tidak menunggu user membuka
// Pengaturan > Notifikasi. Pending kedaluwarsa 7 hari di shell.
self.addEventListener('pushsubscriptionchange', (event) => {
  event.waitUntil(
    (async () => {
      let sub = event.newSubscription || null;
      const kunci = (sub && sub.options &&
          sub.options.applicationServerKey) ||
        (event.oldSubscription && event.oldSubscription.options &&
          event.oldSubscription.options.applicationServerKey);
      if (!sub && kunci) {
        try {
          sub = await self.registration.pushManager.subscribe({
            userVisibleOnly: true,
            applicationServerKey: kunci
          });
        } catch (e) { sub = null; }
      }
      const kunciAktual = (sub && sub.options &&
          sub.options.applicationServerKey) || kunci;
      const pending = {
        subscription: sub ? minimisasiSubscription(sub.toJSON()) : null,
        oldEndpoint: (event.oldSubscription &&
          event.oldSubscription.endpoint) || '',
        perluDaftarUlang: !sub,
        waktu: Date.now(),
        sidikKunciAktual: kunciAktual
          ? await sidikKunci(new Uint8Array(kunciAktual)) : ''
      };
      await simpanMeta(PENDING_KEY, pending);
      const daftar = await self.clients.matchAll({
        type: 'window', includeUncontrolled: true
      });
      // Pending berisi auth: kabarkan hanya ke klien shell sah.
      urutKlienShell(daftar).forEach((klien) => {
        try {
          klien.postMessage({ type: 'pintaru-push-pending', pending });
        } catch (e) {}
      });
    })()
  );
});
