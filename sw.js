/* Dingrui Scholars notes: service worker. GENERATED into /sw.js by scripts/build_pwa.py from
   scripts/pwa/sw.template.js. Do not edit /sw.js by hand.

   Written to be safe before clever. A broken worker breaks the site for every returning visitor,
   so this one does little:
     - page loads go to the network first; a saved copy is used only when the network fails or,
       for a page of a saved course, has not answered in 4 seconds; offline.html only when the
       network fails and there is no saved copy;
     - same-origin static files (vendor/, figures, icons, the app script) are served from a cache
       whose name carries the build, and fetched once;
     - the shared header from the main site is kept if the browser lets it be kept, and a page
       without it falls back to its own controls;
     - anything else is not touched: other origins (analytics, the backend), /api/, non-GET.
   Kill switch: publish scripts/pwa/sw.killswitch.js as /sw.js (docs/OPERATIONS.md, "Web app"). */
'use strict';

const BUILD = "0186f15c85cf";
const SHELL = 'dr-shell-' + BUILD;      // offline.html and what it needs; filled at install
const STATIC = 'dr-static-' + BUILD;    // same-origin static files, filled as they are used
const HEADER = 'dr-header-v1';          // the shared notes header (cross-origin), refreshed on use
const COURSE_PREFIX = 'dr-course-v1-';  // one cache per saved course, written by /pwa/app.js; kept across builds
const SHELL_URLS = ["/offline.html", "/pwa/app.css", "/crest.png", "/vendor/fonts/dm-serif-display-400.woff2", "/vendor/fonts/source-sans-3-var.woff2"];
const OFFLINE_URL = '/offline.html';
const SLOW_MS = 4000;                      // then a page of a saved course comes from its saved copy
const META_URL = '/__dr/meta';             // the record of what a saved course holds
const HEADER_RE = /^https:\/\/www\.dingruischolars\.com\/notes-header\/notes-header\.(css|js)(\?|$)/;
const STATIC_RE = /^\/(vendor\/|out\/figures\/|pwa\/|favicon|apple-touch-icon|crest\.png|LOGO\.png)/;

self.addEventListener('install', event => {
  // cache: 'reload' goes past the browser's HTTP cache, so a file up to ten minutes old is not
  // stored under the new build's name.
  event.waitUntil(caches.open(SHELL).then(cache => cache.addAll(SHELL_URLS.map(url => new Request(url, { cache: 'reload' })))));
  // No skipWaiting here: a new version waits until the student presses "Update" (see message below),
  // so content never changes under someone in the middle of a quiz. A first install has no older
  // worker to wait for and activates at once.
});

self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    const names = await caches.keys();
    await Promise.all(names.map(name => {
      const mine = name.startsWith('dr-shell-') || name.startsWith('dr-static-');
      return mine && name !== SHELL && name !== STATIC ? caches.delete(name) : null;
    }));
    await self.clients.claim();
  })());
});

self.addEventListener('message', event => {
  const data = event.data || {};
  if (data.type === 'SKIP_WAITING') self.skipWaiting();
  if (data.type === 'GET_BUILD' && event.ports && event.ports[0]) event.ports[0].postMessage({ build: BUILD });
});

/* Only a navigation gets the saved-copy and offline-page fallbacks. A script that fetches a page
   (Save for offline does) must see a network failure as a failure, never a stand-in page. */
function isPage(request) {
  return request.mode === 'navigate' || request.destination === 'document';
}

/* A saved page, whatever its query string (?lang=zh, ?course=p1 are read by the page itself).
   Only a page named in the course's record counts: /pwa/app.js adds a unit to the record after
   every file of it is stored, so a save that stopped half way never serves half a unit. */
async function savedPage(request) {
  const path = new URL(request.url).pathname;
  const names = (await caches.keys()).filter(n => n.startsWith(COURSE_PREFIX));
  for (const name of names) {
    const cache = await caches.open(name);
    const record = await cache.match(META_URL);
    const meta = record ? await record.json().catch(() => null) : null;
    if (!meta || !Array.isArray(meta.pages) || !meta.pages.includes(path)) continue;
    const hit = await cache.match(request, { ignoreSearch: true });
    if (hit) return { hit, name };
  }
  return null;
}

async function pageResponse(request) {
  // Nothing is stored here. A saved course changes only through "Save for offline" and "Update
  // saved copy" in /pwa/app.js, a whole unit at a time, so practice and solutions never sit at
  // two versions and the access rule for saving lives in one place.
  const network = fetch(request);        // started first: nothing below delays it
  // A weak signal or a sign-in portal can leave a request open for minutes without failing it. The
  // record is read only then. A page in no record has no stand-in: this promise never settles and
  // the network is waited for. The request itself is left to finish.
  let timer;
  const slow = new Promise(resolve => {
    timer = setTimeout(() => {
      savedPage(request).then(saved => { if (saved) resolve(saved.hit); }, () => {});
    }, SLOW_MS);
  });
  try {
    return await Promise.race([network, slow]);
  } catch (err) {
    const saved = await savedPage(request);
    if (saved) return saved.hit;
    const offline = await caches.match(OFFLINE_URL, { cacheName: SHELL });
    return offline || Response.error();
  } finally {
    clearTimeout(timer);
  }
}

/* Cache-first within this build only. The copies kept with a saved course outlive a build, so
   they are used only when the network fails: a new build never runs an old script while online. */
async function staticResponse(request) {
  const cached = await caches.match(request, { cacheName: STATIC });
  if (cached) return cached;
  try {
    const fresh = await fetch(request);
    if (fresh && fresh.ok) (await caches.open(STATIC)).put(request, fresh.clone()).catch(() => {});
    return fresh;
  } catch (err) {
    const saved = await caches.match(request);
    if (saved) return saved;
    throw err;
  }
}

async function headerResponse(request) {
  const cache = await caches.open(HEADER);
  try {
    const fresh = await fetch(request);
    // A no-cors response is opaque: it can be stored and replayed, but not inspected.
    if (fresh && (fresh.ok || fresh.type === 'opaque')) cache.put(request, fresh.clone()).catch(() => {});
    return fresh;
  } catch (err) {
    const cached = await cache.match(request);
    if (cached) return cached;
    throw err;      // the page's own bridge shows its controls when the header does not arrive
  }
}

self.addEventListener('fetch', event => {
  const request = event.request;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) {
    if (HEADER_RE.test(request.url)) event.respondWith(headerResponse(request));
    return;                                             // analytics, backend, fonts: not ours
  }
  if (url.pathname.startsWith('/api/')) return;          // never cached, never intercepted
  if (url.pathname === '/sw.js') return;
  if (url.pathname.startsWith('/.well-known/')) return;  // Android app links: always the server's own answer
  // Save for offline downloads with cache: 'reload'. Those go straight to the network: no cached
  // copy and no fallback may stand in for a file that is about to be stored.
  if (request.cache === 'reload') return;
  if (isPage(request)) { event.respondWith(pageResponse(request)); return; }
  if (STATIC_RE.test(url.pathname)) { event.respondWith(staticResponse(request)); return; }
});
