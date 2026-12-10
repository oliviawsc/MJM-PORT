// Bump CACHE name whenever a deploy needs to clear all cached assets.
// The activate handler deletes every older-named cache so stale files
// are never served after an update.
const CACHE = 'opp-v4';

self.addEventListener('install', () => self.skipWaiting());

self.addEventListener('activate', e => {
    e.waitUntil(
        caches.keys()
            .then(keys => Promise.all(
                keys.filter(k => k !== CACHE).map(k => caches.delete(k))
            ))
            .then(() => self.clients.claim())
    );
});

self.addEventListener('fetch', e => {
    const { request } = e;
    const url = new URL(request.url);

    // Pass Supabase API calls straight through — never cache live data requests.
    if (url.hostname.endsWith('supabase.co')) return;

    // Only intercept GET requests.
    if (request.method !== 'GET') return;

    // HTML page navigations: always revalidated with the server (cache: 'no-cache'),
    // so the latest HTML is used; an unchanged page answers 304 and is not downloaded again.  The app is a large
    // single-file page that changes with every deploy; serving a stale cached
    // version causes blank-page bugs because old JavaScript runs against new
    // session data.  Fall back to the cache only when the network is unavailable.
    if (request.mode === 'navigate') {
        e.respondWith(
            fetch(new Request(request, { cache: 'no-cache' }))
                .then(res => {
                    if (res && res.ok) {
                        caches.open(CACHE).then(c => c.put(request, res.clone()));
                    }
                    return res;
                })
                .catch(() =>
                    caches.match(request).then(hit =>
                        hit ||
                        caches.match(new URL('./index.html', self.location.href)) ||
                        caches.match(new URL('./', self.location.href))
                    )
                )
        );
        return;
    }

    // All other GET requests (assets, API calls to non-Supabase hosts, etc.):
    // network-first with cache fallback for offline resilience.
    e.respondWith(
        fetch(request)
            .then(res => {
                if (res && res.ok) {
                    caches.open(CACHE).then(c => c.put(request, res.clone()));
                }
                return res;
            })
            .catch(() =>
                caches.match(request).then(hit => hit || undefined)
            )
    );
});
