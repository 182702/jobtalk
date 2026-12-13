import { describe, expect, it } from "vitest";
import { OfflineRepo, memoryBackend } from "@/lib/offline/repo";
import { runSync } from "@/lib/offline/sync";
import type { Draft } from "@/lib/types";

type Row = { userId: string; original_note: string; issued_on: string; customer_name: string; created_at: number };

/** A stand-in for the server: saves invoices for the signed-in account, and can drop a response after saving. */
function fakeServer() {
  const rows: Row[] = [];
  const state = { session: null as string | null, dropNextPostAfterSave: false, posts: 0 };
  const fetchImpl = (async (url: string, init?: RequestInit) => {
    const body = init?.body ? JSON.parse(String(init.body)) : {};
    if (url === "/api/offline-check") {
      if (!state.session) return new Response("{}", { status: 401 });
      if (!body.note) return Response.json({ userId: state.session });
      // Server-side window: the phone reports only how long ago its first attempt was.
      const sinceOk = (r: Row) => body.elapsed_ms === undefined || r.created_at >= Date.now() - body.elapsed_ms - 2 * 60 * 1000;
      const hit = rows.find((r) => r.userId === state.session && r.original_note === body.note && r.issued_on === body.issued_on && r.customer_name === body.customer_name && sinceOk(r));
      return Response.json({ userId: state.session, exists: !!hit });
    }
    if (url === "/api/invoices") {
      state.posts++;
      if (!state.session) return new Response("{}", { status: 401 });
      rows.push({ userId: state.session, original_note: body.original_note, issued_on: body.issued_on, customer_name: body.customer_name, created_at: Date.now() });
      if (state.dropNextPostAfterSave) {
        state.dropNextPostAfterSave = false;
        throw new TypeError("connection lost after save");
      }
      return Response.json({ id: "x" }, { status: 200 });
    }
    return new Response("not found", { status: 404 });
  }) as unknown as typeof fetch;
  return { rows, state, fetch: fetchImpl };
}

const draft = (name: string, note = `Fixed the sink for ${name}. 1 hour at $85.`): Draft => ({
  customer_name: name,
  customer_email: "",
  issued_on: "2026-12-13",
  notes: "",
  original_note: note,
  tax_rate_bps: 825,
  language: "en",
  items: [{ description: "Labor", quantity: 1, rate_cents: 8500 }],
});

function deps(repo: OfflineRepo, server: ReturnType<typeof fakeServer>, online = true, phoneClockOffsetMs = 0) {
  let t = Date.now() + phoneClockOffsetMs;
  return { repo, fetch: server.fetch, online: () => online, now: () => (t += 1000) };
}

describe("account switching during upload", () => {
  it("never uploads another account's drafts", async () => {
    const repo = new OfflineRepo(memoryBackend());
    const server = fakeServer();
    await repo.enqueue("acct-a", draft("Dana Smith"));
    server.state.session = "acct-b";
    const r = await runSync(deps(repo, server));
    expect(r.outcome).toBe("idle");
    expect(server.rows).toEqual([]);
    expect(await repo.pendingCount("acct-a")).toBe(1); // still waiting, untouched
  });

  it("uploads a draft once its own account is signed in", async () => {
    const repo = new OfflineRepo(memoryBackend());
    const server = fakeServer();
    await repo.enqueue("acct-a", draft("Dana Smith"));
    server.state.session = "acct-b";
    await runSync(deps(repo, server));
    server.state.session = "acct-a";
    const r = await runSync(deps(repo, server));
    expect(r.outcome).toBe("synced");
    expect(server.rows.map((x) => x.userId)).toEqual(["acct-a"]);
    expect(await repo.pendingCount()).toBe(0);
  });

  it("stops and keeps everything when nobody is signed in", async () => {
    const repo = new OfflineRepo(memoryBackend());
    const server = fakeServer();
    await repo.enqueue("acct-a", draft("Dana Smith"));
    const r = await runSync(deps(repo, server));
    expect(r.outcome).toBe("signed-out");
    expect(server.state.posts).toBe(0);
    expect(await repo.pendingCount("acct-a")).toBe(1);
  });
});

describe("duplicate protection", () => {
  it("does not create a second invoice when the response was lost after saving", async () => {
    const repo = new OfflineRepo(memoryBackend());
    const server = fakeServer();
    server.state.session = "acct-a";
    await repo.enqueue("acct-a", draft("Dana Smith"));
    server.state.dropNextPostAfterSave = true;

    const first = await runSync(deps(repo, server));
    expect(first.outcome).toBe("offline"); // unknown outcome
    expect(server.rows.length).toBe(1); // saved on the server
    expect(await repo.pendingCount("acct-a")).toBe(1); // still on the phone, marked as attempted

    const second = await runSync(deps(repo, server));
    expect(second.alreadySaved).toBe(1);
    expect(server.rows.length).toBe(1); // no duplicate
    expect(await repo.pendingCount("acct-a")).toBe(0);
  });

  it("does not upload twice on a normal retry", async () => {
    const repo = new OfflineRepo(memoryBackend());
    const server = fakeServer();
    server.state.session = "acct-a";
    await repo.enqueue("acct-a", draft("Dana Smith"));
    await runSync(deps(repo, server));
    await runSync(deps(repo, server));
    expect(server.rows.length).toBe(1);
  });

  it("still finds the saved invoice when the phone's clock is hours wrong", async () => {
    const repo = new OfflineRepo(memoryBackend());
    const server = fakeServer();
    server.state.session = "acct-a";
    await repo.enqueue("acct-a", draft("Dana Smith"));
    server.state.dropNextPostAfterSave = true;
    await runSync(deps(repo, server, true, 5 * 3600 * 1000)); // phone five hours ahead
    const second = await runSync(deps(repo, server, true, 5 * 3600 * 1000));
    expect(second.alreadySaved).toBe(1);
    expect(server.rows.length).toBe(1);
  });

  it("does not treat an older identical invoice as the same draft", async () => {
    const repo = new OfflineRepo(memoryBackend());
    const server = fakeServer();
    server.state.session = "acct-a";
    // An invoice with the same note was saved long ago, before this draft was attempted.
    server.rows.push({ userId: "acct-a", original_note: "Fixed the sink for Dana Smith. 1 hour at $85.", issued_on: "2026-12-13", customer_name: "Dana Smith", created_at: Date.now() - 3 * 24 * 3600 * 1000 });
    const item = await repo.enqueue("acct-a", draft("Dana Smith"));
    await repo.updateItem({ ...item, attempts: 1, firstAttemptAt: new Date(Date.now() - 60_000).toISOString() });
    const r = await runSync(deps(repo, server));
    expect(r.alreadySaved).toBe(0);
    expect(r.synced).toBe(1);
    expect(server.rows.length).toBe(2);
  });

  it("two runs at the same time upload a draft only once", async () => {
    const repo = new OfflineRepo(memoryBackend());
    const server = fakeServer();
    server.state.session = "acct-a";
    await repo.enqueue("acct-a", draft("Dana Smith"));
    await Promise.all([runSync(deps(repo, server)), runSync(deps(repo, server))]);
    expect(server.rows.length).toBe(1);
  });

  it("keeps a draft the server refuses, marked as failed, without creating anything", async () => {
    const repo = new OfflineRepo(memoryBackend());
    const failing = (async (url: string) => {
      if (url === "/api/offline-check") return Response.json({ userId: "acct-a" });
      return new Response("{}", { status: 500 });
    }) as unknown as typeof fetch;
    await repo.enqueue("acct-a", draft("Dana Smith"));
    const r = await runSync({ repo, fetch: failing, online: () => true, now: () => Date.now() });
    expect(r.outcome).toBe("failed");
    const [item] = await repo.listQueue("acct-a");
    expect(item.status).toBe("failed");
    expect(item.lastError).toBe("500");
  });
});

describe("offline", () => {
  it("does nothing while offline and keeps every draft", async () => {
    const repo = new OfflineRepo(memoryBackend());
    const server = fakeServer();
    server.state.session = "acct-a";
    await repo.enqueue("acct-a", draft("Dana Smith"));
    const r = await runSync(deps(repo, server, false));
    expect(r.outcome).toBe("offline");
    expect(server.state.posts).toBe(0);
    expect(await repo.pendingCount("acct-a")).toBe(1);
  });
});
