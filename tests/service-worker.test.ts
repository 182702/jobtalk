import { existsSync, readFileSync } from "node:fs";
import vm from "node:vm";
import { describe, expect, it } from "vitest";
import manifest from "@/app/manifest";

// Runs the real public/sw.js against a simulated worker scope and Cache API.

const ORIGIN = "https://www.voicebillpro.com";
const SW_SOURCE = readFileSync("public/sw.js", "utf8");

type FakeRequest = { method: string; url: string; mode: string; headers: Headers };
type Listener = (event: unknown) => void;

function reply(body: string, status = 200, type = "basic"): Response {
  const r = new Response(body, { status });
  Object.defineProperty(r, "type", { value: type });
  return r;
}

function req(path: string, init: { method?: string; mode?: string; range?: boolean; origin?: string } = {}): FakeRequest {
  const headers = new Headers();
  if (init.range) headers.set("range", "bytes=0-");
  return { method: init.method ?? "GET", url: new URL(path, init.origin ?? ORIGIN).href, mode: init.mode ?? "cors", headers };
}

function boot(network: (request: unknown) => Promise<Response>) {
  const listeners: Record<string, Listener[]> = {};
  const stores = new Map<string, Map<string, Response>>();
  const counts = { skipWaiting: 0, claim: 0 };
  const urlOf = (r: unknown) => (typeof r === "string" ? new URL(r, ORIGIN).href : (r as { url: string }).url);

  function cacheNamed(name: string) {
    if (!stores.has(name)) stores.set(name, new Map());
    const m = stores.get(name)!;
    return {
      match: async (r: unknown) => m.get(urlOf(r))?.clone(),
      put: async (r: unknown, response: Response) => {
        m.set(urlOf(r), response);
      },
      addAll: async (rs: unknown[]) => {
        for (const r of rs) {
          const response = await network(r);
          if (!response.ok) throw new Error("addAll failed");
          m.set(urlOf(r), response);
        }
      },
    };
  }

  const caches = {
    open: async (name: string) => cacheNamed(name),
    keys: async () => [...stores.keys()],
    delete: async (name: string) => stores.delete(name),
  };
  const self = {
    location: { origin: ORIGIN },
    addEventListener: (type: string, fn: Listener) => {
      (listeners[type] ??= []).push(fn);
    },
    skipWaiting: async () => {
      counts.skipWaiting++;
    },
    clients: {
      claim: async () => {
        counts.claim++;
      },
    },
  };
  class AbsoluteRequest extends Request {
    constructor(input: string, init?: RequestInit) {
      super(new URL(input, ORIGIN).href, init);
    }
  }
  const context = vm.createContext({
    self,
    caches,
    fetch: network,
    Request: AbsoluteRequest,
    Response,
    URL,
    Promise,
    setTimeout: (fn: () => void) => setTimeout(fn, 5), // the real wait is 10 s; shorten it for the test
    clearTimeout,
  });
  vm.runInContext(SW_SOURCE, context);

  async function lifecycle(type: "install" | "activate") {
    const waits: Promise<unknown>[] = [];
    for (const fn of listeners[type] ?? []) fn({ waitUntil: (p: Promise<unknown>) => waits.push(Promise.resolve(p)) });
    await Promise.all(waits);
  }

  function fetchEvent(request: FakeRequest) {
    const out: { response?: Promise<Response> } = {};
    const waits: Promise<unknown>[] = [];
    const event = {
      request,
      respondWith: (p: Response | Promise<Response>) => {
        out.response = Promise.resolve(p);
      },
      waitUntil: (p: Promise<unknown>) => waits.push(Promise.resolve(p)),
    };
    for (const fn of listeners.fetch ?? []) fn(event);
    return { handled: out.response !== undefined, response: out.response, settle: () => Promise.all(waits) };
  }

  return { lifecycle, fetchEvent, stores, counts, caches };
}

function app() {
  let hits: string[] = [];
  const pages: Record<string, Response> = {};
  const network = async (request: unknown) => {
    const url = typeof request === "string" ? request : (request as { url: string }).url;
    hits.push(new URL(url, ORIGIN).pathname);
    const path = new URL(url, ORIGIN).pathname;
    if (path === "/offline.html") return reply("OFFLINE PAGE");
    return pages[path]?.clone() ?? reply("ok:" + path);
  };
  return { sw: boot(network), hits: () => hits, reset: () => (hits = []), pages };
}

describe("service worker: install and update", () => {
  it("keeps only the offline page and icons when installing, then takes over", async () => {
    const { sw } = app();
    await sw.lifecycle("install");
    const cached = [...(sw.stores.get("vbp-shell-v1")?.keys() ?? [])].map((u) => new URL(u).pathname).sort();
    expect(cached).toEqual(["/brand/icon.png", "/icon.svg", "/offline.html"]);
    expect(sw.counts.skipWaiting).toBe(1);
  });

  it("removes its own old caches on activate, and no one else's", async () => {
    const { sw } = app();
    await sw.caches.open("vbp-shell-v0");
    await sw.caches.open("something-else");
    await sw.lifecycle("install");
    await sw.lifecycle("activate");
    expect((await sw.caches.keys()).sort()).toEqual(["something-else", "vbp-shell-v1"]);
    expect(sw.counts.claim).toBe(1);
  });
});

describe("service worker: requests it must leave alone", () => {
  const untouched: [string, FakeRequest][] = [
    ["saving (POST)", req("/api/invoices", { method: "POST" })],
    ["API reads", req("/api/invoices/export")],
    ["Stripe webhook", req("/api/stripe/webhook")],
    ["sign-in routes", req("/auth/callback", { mode: "navigate" })],
    ["public invoice links", req("/i/abc123", { mode: "navigate" })],
    ["public job request pages", req("/r/some-shop", { mode: "navigate" })],
    ["partial (Range) video requests", req("/brand/demo.mp4", { range: true })],
    ["other websites", req("/_next/static/x.js", { origin: "https://js.stripe.com" })],
    ["images and other files it does not list", req("/brand/flyer.png")],
  ];
  for (const [label, request] of untouched) {
    it(`ignores ${label}`, async () => {
      const { sw } = app();
      await sw.lifecycle("install");
      expect(sw.fetchEvent(request).handled).toBe(false);
    });
  }
});

describe("service worker: pages", () => {
  it("returns the live page and never stores it", async () => {
    const { sw, pages } = app();
    pages["/invoices"] = reply("PRIVATE INVOICE LIST");
    await sw.lifecycle("install");
    const out = sw.fetchEvent(req("/invoices", { mode: "navigate" }));
    expect(out.handled).toBe(true);
    expect(await (await out.response!).text()).toBe("PRIVATE INVOICE LIST");
    const cached = [...sw.stores.get("vbp-shell-v1")!.keys()].map((u) => new URL(u).pathname);
    expect(cached.includes("/invoices")).toBe(false);
  });

  it("passes redirects (like sign-in) straight through", async () => {
    const { sw, pages } = app();
    const redirect = new Response(null, { status: 307, headers: { location: "/login" } });
    pages["/new"] = redirect;
    await sw.lifecycle("install");
    const response = await (await sw.fetchEvent(req("/new", { mode: "navigate" })).response)!;
    expect(response.status).toBe(307);
    expect(response.headers.get("location")).toBe("/login");
  });

  // Installs while online (as a real phone would), then loses the connection.
  function bootThenLoseNetwork(after: "fail" | "hang") {
    let up = true;
    const sw = boot(async () => {
      if (up) return reply("OFFLINE PAGE");
      if (after === "fail") throw new TypeError("Failed to fetch");
      return new Promise<Response>(() => {});
    });
    return {
      sw,
      goOffline: () => {
        up = false;
      },
    };
  }

  it("shows the offline page when the network fails", async () => {
    const { sw, goOffline } = bootThenLoseNetwork("fail");
    await sw.lifecycle("install");
    goOffline();
    const response = await (await sw.fetchEvent(req("/new", { mode: "navigate" })).response)!;
    expect(await response.text()).toBe("OFFLINE PAGE");
  });

  it("shows the offline page when the network never answers", async () => {
    const { sw, goOffline } = bootThenLoseNetwork("hang");
    await sw.lifecycle("install");
    goOffline();
    const response = await (await sw.fetchEvent(req("/invoices", { mode: "navigate" })).response)!;
    expect(await response.text()).toBe("OFFLINE PAGE");
  });
});

describe("service worker: static files", () => {
  it("fetches a build file once, then serves it from the cache", async () => {
    const { sw, hits, reset } = app();
    await sw.lifecycle("install");
    reset();
    const first = sw.fetchEvent(req("/_next/static/chunks/app-123.js"));
    expect(await (await first.response)!.text()).toBe("ok:/_next/static/chunks/app-123.js");
    expect(hits()).toEqual(["/_next/static/chunks/app-123.js"]);
    const second = sw.fetchEvent(req("/_next/static/chunks/app-123.js"));
    expect(await (await second.response)!.text()).toBe("ok:/_next/static/chunks/app-123.js");
    expect(hits().length).toBe(1);
  });

  it("does not store failed or non-basic responses", async () => {
    const { sw, pages } = app();
    pages["/_next/static/missing.js"] = reply("nope", 404);
    pages["/_next/static/opaque.js"] = reply("x", 200, "opaque");
    await sw.lifecycle("install");
    await (await sw.fetchEvent(req("/_next/static/missing.js")).response)!.text();
    await (await sw.fetchEvent(req("/_next/static/opaque.js")).response)!.text();
    const cached = [...sw.stores.get("vbp-shell-v1")!.keys()].map((u) => new URL(u).pathname);
    expect(cached.some((p) => p.startsWith("/_next/"))).toBe(false);
  });

  it("serves icons from the cache while refreshing them", async () => {
    const { sw, hits, reset } = app();
    await sw.lifecycle("install");
    reset();
    const out = sw.fetchEvent(req("/icon.svg"));
    expect(await (await out.response)!.text()).toBe("ok:/icon.svg");
    await out.settle();
    expect(hits()).toEqual(["/icon.svg"]); // refreshed in the background
  });
});

describe("offline page", () => {
  const html = readFileSync("public/offline.html", "utf8");
  it("is self-contained and has both languages", () => {
    expect(html).toContain("You're offline");
    expect(html).toContain("Sin conexión");
    expect(html).toContain("vb_lang");
    expect(/https?:\/\//.test(html)).toBe(false);
  });
});

describe("web app manifest", () => {
  const m = manifest();
  it("keeps the existing start page and app identity", () => {
    expect(m.start_url).toBe("/new");
    expect(m.id).toBe("/new");
    expect(m.display).toBe("standalone");
  });
  it("lists installable icons that exist", () => {
    const sizes = (m.icons ?? []).map((i) => `${i.sizes}:${i.purpose}`);
    expect(sizes).toContain("192x192:any");
    expect(sizes).toContain("512x512:any");
    expect(sizes).toContain("512x512:maskable");
    for (const icon of m.icons ?? []) expect(existsSync("public" + icon.src)).toBe(true);
  });
});

describe("routing config", () => {
  it("lets the proxy skip the worker and offline page", () => {
    const proxy = readFileSync("proxy.ts", "utf8");
    expect(proxy).toContain("sw.js|offline.html");
  });
});
