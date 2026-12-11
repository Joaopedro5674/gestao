// Service Worker v2.6 — Cache apenas de assets estáticos seguros (NUNCA cacheia JSON de API ou Supabase).
const STATIC_CACHE = 'gestao-static-v26';

self.addEventListener('install', () => {
    self.skipWaiting();
});

self.addEventListener('activate', (event) => {
    event.waitUntil(
        caches
            .keys()
            .then((keys) => Promise.all(keys.filter((k) => k !== STATIC_CACHE).map((k) => caches.delete(k))))
            .then(() => self.clients.claim())
    );
});

self.addEventListener('fetch', (event) => {
    const req = event.request;
    if (req.method !== 'GET') return;

    const url = new URL(req.url);
    if (url.origin !== self.location.origin) return;
    if (url.pathname.startsWith('/api/')) return;

    // Cache-first apenas para assets estáticos imutáveis (_next/static e /icons) com guarda offline
    if (url.pathname.startsWith('/_next/static/') || url.pathname.startsWith('/icons/')) {
        event.respondWith(
            caches.match(req).then((cached) => {
                if (cached) return cached;
                return fetch(req)
                    .then((res) => {
                        if (res && res.ok) {
                            const clone = res.clone();
                            caches.open(STATIC_CACHE).then((c) => c.put(req, clone)).catch(() => undefined);
                        }
                        return res;
                    })
                    .catch(() => cached || new Response('', { status: 503, statusText: 'Offline' }));
            })
        );
    }
});
