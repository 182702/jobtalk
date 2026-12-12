/* VoiceBill Pro service worker: app shell only.
 *
 * What it does:
 *  - Keeps public, non-personal static files (build assets, icons, offline page) so the app
 *    can start without a connection.
 *  - When a page can't be reached, shows /offline.html instead of the browser's error page.
 *
 * What it deliberately does NOT do:
 *  - It never stores HTML pages, API responses, auth routes, invoices, customer data or
 *    anything else personal. Personal data lives only in the signed-in user's own local
 *    database (IndexedDB), never in this cache.
 *  - It never touches non-GET requests (saving, payments, uploads) or other websites (Stripe).
 *
 * Bump VERSION to force old caches to be replaced.
 */
const VERSION = "v1";
const CACHE_PREFIX = "vbp-shell-";
const CACHE = CACHE_PREFIX + VERSION;
const OFFLINE_URL = "/offline.html";
// Small public files fetched when the worker installs.
const PRECACHE = [OFFLINE_URL, "/icon.svg", "/brand/icon.png"];
// How long to wait for a page before assuming there's no usable connection.
const NAVIGATION_TIMEOUT_MS = 10000;
// Paths the worker never intercepts: they always go straight to the network.
const NETWORK_ONLY = [/^\/api\//, /^\/auth\//, /^\/i\//, /^\/r\//];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches
      .open(CACHE)
      .then((cache) => cache.addAll(PRECACHE.map((u) => new Request(u, { cache: "reload" }))))
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k.startsWith(CACHE_PREFIX) && k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener("fetch", (event) => {
  const request = event.request;
  if (request.method !== "GET") return;
  if (request.headers.has("range")) return; // video and other partial requests
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  if (NETWORK_ONLY.some((re) => re.test(url.pathname))) return;

  if (request.mode === "navigate") {
    event.respondWith(navigate(request));
    return;
  }
  if (url.pathname.startsWith("/_next/static/")) {
    // File names contain a content hash, so a cached copy never goes stale.
    event.respondWith(cacheFirst(request));
    return;
  }
  if (PRECACHE.includes(url.pathname)) {
    event.respondWith(staleWhileRevalidate(event));
  }
});

// Pages always come from the network. If it fails or is too slow, show the offline page.
async function navigate(request) {
  let timer;
  const timeout = new Promise((resolve) => {
    timer = setTimeout(() => resolve(null), NAVIGATION_TIMEOUT_MS);
  });
  try {
    const response = await Promise.race([fetch(request), timeout]);
    if (response) return response;
  } catch (e) {
    // fall through to the offline page
  } finally {
    clearTimeout(timer);
  }
  const cache = await caches.open(CACHE);
  return (await cache.match(OFFLINE_URL)) || Response.error();
}

async function cacheFirst(request) {
  const cache = await caches.open(CACHE);
  const hit = await cache.match(request);
  if (hit) return hit;
  const response = await fetch(request);
  if (isCacheable(response)) await cache.put(request, response.clone());
  return response;
}

async function staleWhileRevalidate(event) {
  const request = event.request;
  const cache = await caches.open(CACHE);
  const hit = await cache.match(request);
  const refresh = fetch(request)
    .then(async (response) => {
      if (isCacheable(response)) await cache.put(request, response.clone());
      return response;
    })
    .catch(() => null);
  if (hit) {
    event.waitUntil(refresh); // let the refresh finish even after we've answered
    return hit;
  }
  return (await refresh) || Response.error();
}

function isCacheable(response) {
  return !!response && response.status === 200 && response.type === "basic";
}
