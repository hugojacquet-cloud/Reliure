const CACHE_NAME = 'reliure-shell-v75';
const COVER_CACHE = 'reliure-covers-v1';
const MAX_CACHED_COVERS = 300;
const APP_SHELL = ['./', './index.html', './isbn-sources.js?v=3', './manifest.webmanifest', './icon.svg', './icon-192.png', './icon-512.png'];

self.addEventListener('install', event => {
  event.waitUntil(
    caches.open(CACHE_NAME)
      .then(async cache => {
        await Promise.all(APP_SHELL.map(async path => {
          const response = await fetch(new Request(path, { cache: 'reload' }));
          if (!response.ok) throw new Error('Impossible de mettre à jour ' + path);
          await cache.put(path, response);
        }));
      })
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', event => {
  event.waitUntil(
    caches.keys()
      .then(keys => Promise.all(keys.filter(key => key !== CACHE_NAME && key !== COVER_CACHE).map(key => caches.delete(key))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', event => {
  const request = event.request;
  const url = new URL(request.url);
  if (request.method !== 'GET') return;

  // Cache persistante des couvertures externes : affichage immédiat lors des visites suivantes.
  if (url.origin !== self.location.origin) {
    if (request.destination !== 'image') return;
    event.respondWith((async () => {
      let cache = null;
      try {
        cache = await caches.open(COVER_CACHE);
        const cached = await cache.match(request);
        if (cached) return cached;
      } catch (_) {
        // Le cache reste facultatif : le chargement réseau doit continuer.
      }
      const response = await fetch(request);
      if (cache && (response.ok || response.type === 'opaque')) {
        try {
          await cache.put(request, response.clone());
          const keys = await cache.keys();
          if (keys.length > MAX_CACHED_COVERS) await cache.delete(keys[0]);
        } catch (_) {
          // Un quota de stockage atteint ne doit pas bloquer l'image.
        }
      }
      return response;
    })());
    return;
  }

  if (request.mode === 'navigate') {
    event.respondWith(
      fetch(request, { cache: 'no-store' }).then(response => {
        const copy = response.clone();
        caches.open(CACHE_NAME).then(cache => cache.put('./index.html', copy));
        return response;
      }).catch(() => caches.match('./index.html'))
    );
    return;
  }

  event.respondWith(
    caches.match(request).then(cached => cached || fetch(request).then(response => {
      if (response.ok) {
        const copy = response.clone();
        caches.open(CACHE_NAME).then(cache => cache.put(request, copy));
      }
      return response;
    }))
  );
});