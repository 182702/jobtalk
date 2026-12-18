// VoiceBill Pro offline support.
// Caches the app's code files and the /offline page. It never caches customer
// pages, invoices or API responses, so private data is not stored on the phone.
const CACHE = "vbp-offline-v1";
const SHELL = ["/offline", "/brand/icon.png", "/icon.svg"];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches
      .open(CACHE)
      .then((c) => Promise.allSettled(SHELL.map((u) => c.add(u))))
      .then(() => self.skipWaiting()),
  );
});

// Stores the offline invoice page and every code file it needs, so it works with no signal.
// The page sends this when the phone is online (on each app load).
const STATIC_RE = /\/_next\/static\/[A-Za-z0-9_\-./%]+/g;

async function precacheOffline() {
  const c = await caches.open(CACHE);
  const res = await fetch("/offline", { cache: "no-store" });
  if (!res.ok) throw new Error("offline page " + res.status);
  const html = await res.text();
  await c.put("/offline", new Response(html, { headers: { "Content-Type": "text/html; charset=utf-8" } }));
  const seen = new Set(html.match(STATIC_RE) || []);
  const list = [...seen];
  for (let i = 0; i < list.length; i++) {
    const url = list[i];
    const hit = await c.match(url);
    if (!hit) {
      const r = await fetch(url, { cache: "no-store" });
      if (!r.ok) throw new Error("missing " + url);
      await c.put(url, r);
    }
    if (url.endsWith(".css")) {
      const css = await (await c.match(url)).text();
      for (const m of css.match(STATIC_RE) || []) {
        if (!seen.has(m)) {
          seen.add(m);
          list.push(m);
        }
      }
    }
  }
  return { ok: true, files: list.length + 1 };
}

self.addEventListener("message", (event) => {
  if (!event.data || event.data.type !== "PRECACHE_OFFLINE") return;
  const port = event.ports && event.ports[0];
  const job = precacheOffline().then(
    (r) => port && port.postMessage(r),
    (e) => port && port.postMessage({ ok: false, error: String(e) }),
  );
  event.waitUntil(job);
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;

  if (req.mode === "navigate") {
    event.respondWith(
      (async () => {
        try {
          const res = await fetch(req);
          if (url.pathname === "/offline" && res.ok) {
            const c = await caches.open(CACHE);
            c.put("/offline", res.clone());
          }
          return res;
        } catch {
          const c = await caches.open(CACHE);
          return (await c.match("/offline")) || new Response("VoiceBill Pro is offline.", { status: 503, headers: { "Content-Type": "text/plain" } });
        }
      })(),
    );
    return;
  }

  const isCode = url.pathname.startsWith("/_next/static/") || url.pathname.startsWith("/brand/") || url.pathname === "/icon.svg";
  if (isCode) {
    event.respondWith(
      caches.open(CACHE).then(async (c) => {
        const hit = await c.match(req);
        if (hit) return hit;
        const res = await fetch(req);
        if (res.ok) c.put(req, res.clone());
        return res;
      }),
    );
  }
});
