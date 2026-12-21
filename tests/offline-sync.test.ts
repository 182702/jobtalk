import { describe, expect, it } from "vitest";
import { OfflineRepo, memoryBackend } from "@/lib/offline/repo";
import { runSync } from "@/lib/offline/sync";
import type { Draft } from "@/lib/types";

type Row = { userId: string; requestKey: string | null; customer_name: string; id: string };

/**
 * A stand-in for the server. It follows the same rule as create_invoice (migration 0015):
 * one invoice per account and request key. A repeated key returns the invoice already saved.
 */
function fakeServer() {
  const rows: Row[] = [];
  const posted: (string | null)[] = [];
  const state = { session: null as string | null, dropNextPostAfterSave: false, posts: 0, authDown: false };
  const fetchImpl = (async (url: string, init?: RequestInit) => {
    const body = init?.body ? JSON.parse(String(init.body)) : {};
    if (state.authDown && (url === "/api/offline-check" || url === "/api/invoices")) return new Response("{}", { status: 503 });
    if (url === "/api/offline-check") {
      if (!state.session) return new Response("{}", { status: 401 });
      return Response.json({ userId: state.session });
    }
    if (url === "/api/invoices") {
      state.posts++;
      if (!state.session) return new Response("{}", { status: 401 });
      const key: string | null = body.client_request_id ?? null;
      posted.push(key);
      let row = key ? rows.find((r) => r.userId === state.session && r.requestKey === key) : undefined;
      if (!row) {
        row = { userId: state.session, requestKey: key, customer_name: body.customer_name, id: `inv-${rows.length + 1}` };
        rows.push(row);
      }
      if (state.dropNextPostAfterSave) {
        state.dropNextPostAfterSave = false;
        throw new TypeError("connection lost after save");
      }
      return Response.json({ id: row.id }, { status: 200 });
    }
    return new Response("not found", { status: 404 });
  }) as unknown as typeof fetch;
  return { rows, posted, state, fetch: fetchImpl };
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

function deps(repo: ReturnType<typeof newRepo>, server: ReturnType<typeof fakeServer>, online = true) {
  let t = Date.now();
  return { repo, fetch: server.fetch, online: () => online, now: () => (t += 1000) };
}

function newRepo() {
  return new OfflineRepo(memoryBackend());
}

describe("account switching during upload", () => {
  it("never uploads another account's drafts", async () => {
    const repo = newRepo();
    const server = fakeServer();
    await repo.enqueue("acct-a", draft("Dana Smith"));
    server.state.session = "acct-b";
    const r = await runSync(deps(repo, server));
    expect(r.outcome).toBe("idle");
    expect(server.rows).toEqual([]);
    expect(await repo.pendingCount("acct-a")).toBe(1); // still waiting, untouched
  });

  it("uploads a draft once its own account is signed in", async () => {
    const repo = newRepo();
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

  it("stops and keeps every draft when nobody is signed in", async () => {
    const repo = newRepo();
    const server = fakeServer();
    await repo.enqueue("acct-a", draft("Dana Smith"));
    const r = await runSync(deps(repo, server));
    expect(r.outcome).toBe("signed-out");
    expect(server.state.posts).toBe(0);
    expect(await repo.pendingCount("acct-a")).toBe(1);
  });

  it("removes the old account's rates and customers when another account is signed in", async () => {
    const repo = newRepo();
    const server = fakeServer();
    await repo.saveSettings({ userId: "acct-a", hourlyRateCents: 8500, taxRateBps: 825, customers: [{ name: "Dana Smith", email: "" }] });
    await repo.enqueue("acct-a", draft("Dana Smith"));
    server.state.session = "acct-b";
    await runSync(deps(repo, server));
    expect(await repo.getSettings()).toBeNull();
    expect(await repo.pendingCount("acct-a")).toBe(1);
  });

  it("when signed out, clears rates and customers from the phone but keeps every waiting invoice", async () => {
    const repo = newRepo();
    const server = fakeServer();
    await repo.saveSettings({ userId: "acct-a", hourlyRateCents: 8500, taxRateBps: 825, customers: [{ name: "Dana Smith", email: "" }] });
    await repo.enqueue("acct-a", draft("Dana Smith"));
    await repo.enqueue("acct-a", draft("Joe Lee"));
    const r = await runSync(deps(repo, server)); // nobody signed in
    expect(r.outcome).toBe("signed-out");
    expect(await repo.getSettings()).toBeNull();
    expect(await repo.pendingCount("acct-a")).toBe(2);
  });

  it("keeps rates and customers when the same account is signed in", async () => {
    const repo = newRepo();
    const server = fakeServer();
    server.state.session = "acct-a";
    await repo.saveSettings({ userId: "acct-a", hourlyRateCents: 8500, taxRateBps: 825, customers: [{ name: "Dana Smith", email: "" }] });
    await runSync(deps(repo, server));
    expect((await repo.getSettings())?.customers).toEqual([{ name: "Dana Smith", email: "" }]);
  });
});

describe("duplicate protection", () => {
  it("does not create a second invoice when the response was lost after saving", async () => {
    const repo = newRepo();
    const server = fakeServer();
    server.state.session = "acct-a";
    await repo.enqueue("acct-a", draft("Dana Smith"));
    server.state.dropNextPostAfterSave = true;

    const first = await runSync(deps(repo, server));
    expect(first.outcome).toBe("offline"); // unknown outcome
    expect(server.rows.length).toBe(1); // saved on the server
    expect(await repo.pendingCount("acct-a")).toBe(1); // still on the phone

    const second = await runSync(deps(repo, server));
    expect(second.outcome).toBe("synced");
    expect(server.rows.length).toBe(1); // no duplicate
    expect(await repo.pendingCount("acct-a")).toBe(0);
  });

  it("sends the same request key on every attempt", async () => {
    const repo = newRepo();
    const server = fakeServer();
    server.state.session = "acct-a";
    await repo.enqueue("acct-a", draft("Dana Smith"));
    server.state.dropNextPostAfterSave = true;
    await runSync(deps(repo, server));
    await runSync(deps(repo, server));
    expect(server.posted.length).toBe(2);
    expect(server.posted[0]).toBeTruthy();
    expect(server.posted[1]).toBe(server.posted[0]);
  });

  it("does not match by name, date or note: two separate invoices with the same details are both saved", async () => {
    const repo = newRepo();
    const server = fakeServer();
    server.state.session = "acct-a";
    await repo.enqueue("acct-a", draft("Dana Smith"));
    await repo.enqueue("acct-a", draft("Dana Smith"));
    await runSync(deps(repo, server));
    expect(server.rows.length).toBe(2);
    expect(await repo.pendingCount("acct-a")).toBe(0);
  });

  it("does not upload twice on a normal retry", async () => {
    const repo = newRepo();
    const server = fakeServer();
    server.state.session = "acct-a";
    await repo.enqueue("acct-a", draft("Dana Smith"));
    await runSync(deps(repo, server));
    await runSync(deps(repo, server));
    expect(server.rows.length).toBe(1);
  });

  it("two runs at the same time upload a draft only once", async () => {
    const repo = newRepo();
    const server = fakeServer();
    server.state.session = "acct-a";
    await repo.enqueue("acct-a", draft("Dana Smith"));
    await Promise.all([runSync(deps(repo, server)), runSync(deps(repo, server))]);
    expect(server.rows.length).toBe(1);
  });

  it("keeps a draft the server refuses, marked as failed, without creating anything", async () => {
    const repo = newRepo();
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
    const repo = newRepo();
    const server = fakeServer();
    server.state.session = "acct-a";
    await repo.enqueue("acct-a", draft("Dana Smith"));
    const r = await runSync(deps(repo, server, false));
    expect(r.outcome).toBe("offline");
    expect(server.state.posts).toBe(0);
    expect(await repo.pendingCount("acct-a")).toBe(1);
  });
});

describe("authentication outage", () => {
  it("keeps the phone's rates, customers and waiting invoices, and uploads nothing", async () => {
    const repo = newRepo();
    const server = fakeServer();
    await repo.saveSettings({ userId: "acct-a", hourlyRateCents: 8500, taxRateBps: 825, customers: [{ name: "Dana Smith", email: "" }] });
    await repo.enqueue("acct-a", draft("Dana Smith"));
    server.state.session = "acct-a";
    server.state.authDown = true;
    const r = await runSync(deps(repo, server));
    expect(r.outcome).toBe("offline");
    expect(server.state.posts).toBe(0); // the outage is detected before any upload
    expect((await repo.getSettings())?.userId).toBe("acct-a");
    expect(await repo.pendingCount("acct-a")).toBe(1);
  });

  it("keeps a draft that failed with 503 and sends it exactly once after reconnecting", async () => {
    const repo = newRepo();
    const server = fakeServer();
    await repo.enqueue("acct-a", draft("Dana Smith"));
    server.state.session = "acct-a";
    const original = server.fetch;
    let posts = 0;
    const flaky = (async (url: string, init?: RequestInit) => {
      if (url === "/api/invoices" && posts++ === 0) return new Response("{}", { status: 503 });
      return original(url, init);
    }) as unknown as typeof fetch;
    const first = await runSync({ ...deps(repo, server), fetch: flaky });
    expect(first.outcome).toBe("offline");
    expect(await repo.pendingCount("acct-a")).toBe(1);
    expect(server.rows).toEqual([]); // nothing was saved
    const second = await runSync(deps(repo, server));
    expect(second.outcome).toBe("synced");
    expect(server.rows.length).toBe(1);
    expect(await repo.pendingCount()).toBe(0);
  });

  it("keeps a draft while signing mode is on (423), marks why it waits, and sends it once after the owner signs in again", async () => {
    const repo = newRepo();
    const server = fakeServer();
    await repo.enqueue("acct-a", draft("Dana Smith"));
    server.state.session = "acct-a";
    const original = server.fetch;
    let locked = true;
    const gated = (async (url: string, init?: RequestInit) => {
      // Signing mode: the server refuses private routes with 423 until the owner re-authenticates.
      if (url === "/api/invoices" && locked) return new Response("{}", { status: 423 });
      return original(url, init);
    }) as unknown as typeof fetch;
    const first = await runSync({ ...deps(repo, server), fetch: gated });
    expect(first.outcome).toBe("offline");
    const [waiting] = await repo.listQueue("acct-a");
    expect(waiting.status).toBe("pending"); // not failed, not invalid: the draft is kept
    expect(waiting.lastError).toBe("signing-locked");
    expect(await repo.pendingCount("acct-a")).toBe(1);
    expect(server.rows).toEqual([]); // nothing was saved while locked
    // Still locked: another sync attempt keeps the draft and saves nothing.
    await runSync({ ...deps(repo, server), fetch: gated });
    expect(server.rows).toEqual([]);
    expect(await repo.pendingCount("acct-a")).toBe(1);
    // The owner signs in again: the draft is sent exactly once.
    locked = false;
    const second = await runSync(deps(repo, server));
    expect(second.outcome).toBe("synced");
    expect(server.rows.length).toBe(1);
    expect(await repo.pendingCount()).toBe(0);
  });

  it("a 401 from an expired session still signs the phone out, but keeps the invoices", async () => {
    const repo = newRepo();
    const server = fakeServer();
    await repo.saveSettings({ userId: "acct-a", hourlyRateCents: 8500, taxRateBps: 825, customers: [] });
    await repo.enqueue("acct-a", draft("Dana Smith"));
    // no session: the server answers 401 (expired or signed out)
    const r = await runSync(deps(repo, server));
    expect(r.outcome).toBe("signed-out");
    expect(await repo.getSettings()).toBeNull();
    expect(await repo.pendingCount("acct-a")).toBe(1);
  });
});
