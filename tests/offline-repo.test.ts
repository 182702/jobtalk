import { describe, expect, it } from "vitest";
import { OfflineRepo, memoryBackend, type Backend } from "@/lib/offline/repo";
import type { Draft } from "@/lib/types";

const draft = (name: string): Draft => ({
  customer_name: name,
  customer_email: `${name.split(" ")[0].toLowerCase()}@example.com`,
  issued_on: "2026-12-13",
  notes: "",
  original_note: `Fixed the sink for ${name}. 1 hour at $85.`,
  tax_rate_bps: 825,
  language: "en",
  items: [{ description: "Labor", quantity: 1, rate_cents: 8500 }],
});

function setup() {
  const backend: Backend = memoryBackend();
  return { backend, repo: new OfflineRepo(backend) };
}

describe("local data protection", () => {
  it("stores customer names and drafts as encrypted bytes, not readable text", async () => {
    const { backend, repo } = setup();
    await repo.saveSettings({ userId: "acct-a", hourlyRateCents: 8500, taxRateBps: 825, customers: [{ name: "Dana Smith", email: "dana@example.com" }] });
    await repo.enqueue("acct-a", draft("Dana Smith"));
    const raw = [...(await backend.all("kv")), ...(await backend.all("queue"))];
    const bytes = raw.map((v) => {
      const r = v as { ct?: ArrayBuffer };
      return r.ct ? Buffer.from(new Uint8Array(r.ct)).toString("latin1") : "";
    });
    const blob = bytes.join("\n");
    expect(blob).not.toContain("Dana");
    expect(blob).not.toContain("dana@example.com");
    expect(blob).not.toContain("Labor");
  });

  it("keeps the encryption key non-extractable", async () => {
    const { backend, repo } = setup();
    await repo.enqueue("acct-a", draft("Dana Smith"));
    const key = (await backend.get("kv", "key")) as CryptoKey;
    expect(key.extractable).toBe(false);
    await expect(globalThis.crypto.subtle.exportKey("raw", key)).rejects.toBeTruthy();
  });

  it("does not return data sealed with a different key", async () => {
    const backend = memoryBackend();
    const a = new OfflineRepo(backend);
    await a.enqueue("acct-a", draft("Dana Smith"));
    await backend.del("kv", "key"); // key lost or replaced
    const b = new OfflineRepo(backend);
    expect(await b.listQueue()).toEqual([]);
  });
});

describe("account switching", () => {
  it("replaces the old account's customers when a different account saves settings", async () => {
    const { repo } = setup();
    await repo.saveSettings({ userId: "acct-a", hourlyRateCents: 8500, taxRateBps: 825, customers: [{ name: "Dana Smith", email: "dana@example.com" }] });
    await repo.saveSettings({ userId: "acct-b", hourlyRateCents: 6000, taxRateBps: 0 });
    const s = await repo.getSettings();
    expect(s?.userId).toBe("acct-b");
    expect(s?.customers).toEqual([]);
    expect(s).not.toHaveProperty("businessName");
  });

  it("keeps the customer list when the same account saves again", async () => {
    const { repo } = setup();
    await repo.saveSettings({ userId: "acct-a", hourlyRateCents: 8500, taxRateBps: 825, customers: [{ name: "Dana Smith", email: "" }] });
    await repo.saveSettings({ userId: "acct-a", hourlyRateCents: 9000 });
    const s = await repo.getSettings();
    expect(s?.customers).toEqual([{ name: "Dana Smith", email: "" }]);
    expect(s?.hourlyRateCents).toBe(9000);
  });

  it("lists only the drafts of the account asked for", async () => {
    const { repo } = setup();
    await repo.enqueue("acct-a", draft("Dana Smith"));
    await repo.enqueue("acct-b", draft("Joe Lee"));
    expect((await repo.listQueue("acct-a")).map((i) => i.draft.customer_name)).toEqual(["Dana Smith"]);
    expect((await repo.listQueue("acct-b")).map((i) => i.draft.customer_name)).toEqual(["Joe Lee"]);
    expect(await repo.pendingCount()).toBe(2);
  });
});

describe("sign-out privacy", () => {
  it("removes rates and customers from the phone but keeps waiting invoices", async () => {
    const { repo } = setup();
    await repo.saveSettings({ userId: "acct-a", hourlyRateCents: 8500, taxRateBps: 825, customers: [{ name: "Dana Smith", email: "dana@example.com" }] });
    await repo.enqueue("acct-a", draft("Dana Smith"));
    await repo.clearSettings();
    expect(await repo.getSettings()).toBeNull();
    expect(await repo.pendingCount("acct-a")).toBe(1);
  });

  it("does not keep the customer list after sign-out, even when invoices are waiting", async () => {
    const { backend, repo } = setup();
    await repo.saveSettings({ userId: "acct-a", hourlyRateCents: 8500, taxRateBps: 825, customers: [{ name: "Zed Quinn", email: "" }] });
    await repo.enqueue("acct-a", draft("Dana Smith"));
    await repo.clearSettings();
    expect(await backend.get("kv", "settings")).toBeUndefined();
  });
});

describe("clearing rates and customers", () => {
  it("keeps settings for the account that is signed in", async () => {
    const { repo } = setup();
    await repo.saveSettings({ userId: "acct-a", hourlyRateCents: 8500, taxRateBps: 825, customers: [{ name: "Dana Smith", email: "" }] });
    await repo.keepSettingsFor("acct-a");
    expect((await repo.getSettings())?.customers).toEqual([{ name: "Dana Smith", email: "" }]);
  });

  it("removes settings for another account, and for no account, but never waiting invoices", async () => {
    const { repo } = setup();
    await repo.saveSettings({ userId: "acct-a", hourlyRateCents: 8500, taxRateBps: 825, customers: [] });
    await repo.enqueue("acct-a", draft("Dana Smith"));
    await repo.keepSettingsFor("acct-b");
    expect(await repo.getSettings()).toBeNull();
    await repo.saveSettings({ userId: "acct-a", hourlyRateCents: 8500, taxRateBps: 825, customers: [] });
    await repo.keepSettingsFor(null);
    expect(await repo.getSettings()).toBeNull();
    expect(await repo.pendingCount("acct-a")).toBe(1);
  });

  it("gives every new draft its own request key", async () => {
    const { repo } = setup();
    const one = await repo.enqueue("acct-a", draft("Dana Smith"));
    const two = await repo.enqueue("acct-a", draft("Dana Smith"));
    expect(one.requestId).toBeTruthy();
    expect(one.requestId).not.toBe(two.requestId);
    expect(one.requestId).toBe(one.id);
  });
});


describe("business name is not cached", () => {
  it("a business name stored by an earlier version is removed on the next save", async () => {
    const backend: Backend = memoryBackend();
    const repo = new OfflineRepo(backend);
    // Simulate a phone that stored settings before the business name was removed from the cache.
    const sealer = repo as unknown as { seal(value: unknown): Promise<unknown> };
    await backend.put("kv", "settings", await sealer.seal({ userId: "acct-a", businessName: "Lanzo Plumbing", hourlyRateCents: 8500, taxRateBps: 825, customers: [], savedAt: "2026-12-01T00:00:00Z" }));
    await repo.saveSettings({ userId: "acct-a", hourlyRateCents: 8500, taxRateBps: 825 });
    const s = await repo.getSettings();
    expect(s).not.toHaveProperty("businessName");
    expect(s?.hourlyRateCents).toBe(8500);
  });

  it("a new account never receives another account's business name", async () => {
    const repo = new OfflineRepo(memoryBackend());
    await repo.saveSettings({ userId: "acct-b", hourlyRateCents: 6000, taxRateBps: 0 });
    expect(await repo.getSettings()).not.toHaveProperty("businessName");
  });
});
