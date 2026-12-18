import { describe, expect, it } from "vitest";
import { OfflineRepo, memoryBackend } from "@/lib/offline/repo";
import { runSync } from "@/lib/offline/sync";
import { clearOnlineSave, keyForOnlineSave } from "@/lib/offline/save-attempt";
import { canonicalJson, fingerprint } from "@/lib/request-key";
import type { Draft } from "@/lib/types";

const draft = (name: string): Draft => ({
  customer_name: name,
  customer_email: "",
  issued_on: "2026-12-13",
  notes: "",
  original_note: `Job for ${name}`,
  tax_rate_bps: 0,
  language: "en",
  items: [{ description: "Labor", quantity: 1, rate_cents: 8500 }],
});

/** Server stand-in: `mode` decides what happens to each POST. */
function server(mode: { status: number } | "ok") {
  const posts: { key: string | null; name: string }[] = [];
  const fetchImpl = (async (url: string, init?: RequestInit) => {
    const body = init?.body ? JSON.parse(String(init.body)) : {};
    if (url === "/api/offline-check") return Response.json({ userId: "acct-A" });
    if (url === "/api/invoices") {
      posts.push({ key: body.client_request_id ?? null, name: body.customer_name });
      if (mode !== "ok") return new Response(JSON.stringify({ error: "bad" }), { status: mode.status });
      return Response.json({ id: `inv-${posts.length}` });
    }
    return new Response("nf", { status: 404 });
  }) as unknown as typeof fetch;
  return { posts, fetch: fetchImpl };
}

const deps = (repo: OfflineRepo, f: typeof fetch) => {
  let t = Date.now();
  return { repo, fetch: f, online: () => true, now: () => (t += 1000) };
};

describe("permanent validation errors", () => {
  it("marks a 400 draft invalid and does not retry it on later syncs", async () => {
    const repo = new OfflineRepo(memoryBackend());
    await repo.saveSettings({ userId: "acct-A" });
    await repo.enqueue("acct-A", draft("Bad"));
    const s = server({ status: 400 });

    const first = await runSync(deps(repo, s.fetch));
    expect(first.invalid).toBe(1);
    expect((await repo.listQueue("acct-A"))[0].status).toBe("invalid");

    const second = await runSync(deps(repo, s.fetch));
    const third = await runSync(deps(repo, s.fetch));
    expect(s.posts.length).toBe(1); // sent once, never retried
    expect(second.invalid).toBe(0);
    expect(third.invalid).toBe(0);
    expect(await repo.pendingCount("acct-A")).toBe(1); // still kept, nothing lost
  });

  it("keeps a 500 draft retrying automatically (temporary errors are not permanent)", async () => {
    const repo = new OfflineRepo(memoryBackend());
    await repo.saveSettings({ userId: "acct-A" });
    await repo.enqueue("acct-A", draft("Temp"));
    const s = server({ status: 500 });
    await runSync(deps(repo, s.fetch));
    await runSync(deps(repo, s.fetch));
    expect(s.posts.length).toBe(2);
    expect((await repo.listQueue("acct-A"))[0].status).toBe("failed");
  });

  it("fixing an invalid draft creates a new key, then removes the old item only after the new one is stored", async () => {
    const repo = new OfflineRepo(memoryBackend());
    await repo.saveSettings({ userId: "acct-A" });
    const rejected = await repo.enqueue("acct-A", draft("Typo Nmae"));
    await runSync(deps(repo, server({ status: 400 }).fetch));

    // What the fix page does: store the corrected draft first, then remove the rejected one.
    const corrected = await repo.enqueue("acct-A", draft("Corrected Name"));
    await repo.removeItem(rejected.id);

    expect(corrected.requestId).not.toBe(rejected.requestId);
    const ok = server("ok");
    const result = await runSync(deps(repo, ok.fetch));
    expect(result.synced).toBe(1);
    expect(ok.posts.map((p) => p.name)).toEqual(["Corrected Name"]);
    expect(ok.posts[0].key).toBe(corrected.requestId);
    expect(await repo.pendingCount("acct-A")).toBe(0);
  });

});

describe("online request keys", () => {
  it("reuses the same key for the same account and the same draft (retry after lost response)", async () => {
    const store = new OfflineRepo(memoryBackend());
    const k1 = await keyForOnlineSave(store, "acct-A", draft("Same"));
    const k2 = await keyForOnlineSave(store, "acct-A", draft("Same"));
    expect(k2).toBe(k1);
  });

  it("uses a new key when the draft content changes", async () => {
    const store = new OfflineRepo(memoryBackend());
    const k1 = await keyForOnlineSave(store, "acct-A", draft("Same"));
    const k2 = await keyForOnlineSave(store, "acct-A", draft("Changed"));
    expect(k2).not.toBe(k1);
  });

  it("uses a new key for another account with the same draft", async () => {
    const store = new OfflineRepo(memoryBackend());
    const k1 = await keyForOnlineSave(store, "acct-A", draft("Same"));
    const k2 = await keyForOnlineSave(store, "acct-B", draft("Same"));
    expect(k2).not.toBe(k1);
  });

  it("keeps the key across a new repository instance over the same storage (app restart)", async () => {
    const backend = memoryBackend();
    const k1 = await keyForOnlineSave(new OfflineRepo(backend), "acct-A", draft("Restart"));
    const k2 = await keyForOnlineSave(new OfflineRepo(backend), "acct-A", draft("Restart"));
    expect(k2).toBe(k1);
  });

  it("after a saved invoice clears the attempt, the next save gets a new key", async () => {
    const store = new OfflineRepo(memoryBackend());
    const k1 = await keyForOnlineSave(store, "acct-A", draft("Done"));
    await clearOnlineSave(store);
    const k2 = await keyForOnlineSave(store, "acct-A", draft("Done"));
    expect(k2).not.toBe(k1);
  });
});

describe("fingerprints", () => {
  it("does not depend on object key order", async () => {
    expect(canonicalJson({ b: 1, a: { d: 2, c: 3 } })).toBe(canonicalJson({ a: { c: 3, d: 2 }, b: 1 }));
    expect(await fingerprint({ b: 1, a: 2 })).toBe(await fingerprint({ a: 2, b: 1 }));
  });

  it("changes when content changes", async () => {
    expect(await fingerprint(draft("A"))).not.toBe(await fingerprint(draft("B")));
  });
});
