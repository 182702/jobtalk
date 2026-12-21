import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { customerAccess, hasSessionCookie } from "@/lib/offline/access";
import { OfflineRepo, memoryBackend, type Backend } from "@/lib/offline/repo";
import type { Draft } from "@/lib/types";

const NOW = Date.parse("2026-12-21T12:00:00Z");
const HOUR = 60 * 60 * 1000;
const fresh = { userId: "acct-a", at: new Date(NOW - HOUR).toISOString() };

const draft = (name: string): Draft => ({
  customer_name: name,
  customer_email: "dana@example.com",
  issued_on: "2026-12-21",
  notes: "",
  original_note: `Fixed the tap for ${name}. 1 hour at $85.`,
  tax_rate_bps: 0,
  language: "en",
  items: [{ description: "Labor", quantity: 1, rate_cents: 8500 }],
});

describe("session cookie", () => {
  it("recognises the Supabase session cookie, plain or split", () => {
    expect(hasSessionCookie("sb-127-auth-token=abc")).toBe(true);
    expect(hasSessionCookie("theme=dark; sb-127-auth-token.0=abc; x=1")).toBe(true);
    expect(hasSessionCookie("sb-vkrnpqsritvagumzmjus-auth-token=abc")).toBe(true);
  });

  it("ignores login helper cookies and unrelated cookies", () => {
    expect(hasSessionCookie("sb-127-auth-token-code-verifier=x")).toBe(false);
    expect(hasSessionCookie("sb-127-auth-token-flow-934ba-code-verifier=x")).toBe(false);
    expect(hasSessionCookie("vb_lang=en; theme=dark")).toBe(false);
    expect(hasSessionCookie("")).toBe(false);
  });
});

describe("customer access on this phone", () => {
  it("trusted: a session is on the phone and the last sign-in check is recent", () => {
    const a = customerAccess({ confirmed: fresh, settingsUserId: "acct-a", hasSession: true, now: NOW });
    expect(a).toEqual({ canUseCustomers: true, draftOwner: "acct-a", reason: "trusted" });
  });

  it("no session: customers unusable and drafts refused, even inside the window (shared phone)", () => {
    const a = customerAccess({ confirmed: fresh, settingsUserId: "acct-a", hasSession: false, now: NOW });
    expect(a.canUseCustomers).toBe(false);
    expect(a.draftOwner).toBeNull();
    expect(a.reason).toBe("no-session");
  });

  it("expired: customers unusable, but a live session still owns its own drafts", () => {
    const old = { userId: "acct-a", at: new Date(NOW - 13 * HOUR).toISOString() };
    const a = customerAccess({ confirmed: old, settingsUserId: "acct-a", hasSession: true, now: NOW });
    expect(a).toEqual({ canUseCustomers: false, draftOwner: "acct-a", reason: "expired" });
  });

  it("a confirmation for another account never unlocks these settings", () => {
    const a = customerAccess({ confirmed: { userId: "acct-b", at: fresh.at }, settingsUserId: "acct-a", hasSession: true, now: NOW });
    expect(a.canUseCustomers).toBe(false);
    expect(a.draftOwner).toBe("acct-a");
  });

  it("no cached account: nothing usable and no draft owner", () => {
    const a = customerAccess({ confirmed: fresh, settingsUserId: null, hasSession: true, now: NOW });
    expect(a).toEqual({ canUseCustomers: false, draftOwner: null, reason: "no-account" });
  });

  it("a future confirmation (clock moved back) is not trusted", () => {
    const future = { userId: "acct-a", at: new Date(NOW + HOUR).toISOString() };
    expect(customerAccess({ confirmed: future, settingsUserId: "acct-a", hasSession: true, now: NOW }).canUseCustomers).toBe(false);
  });
});

describe("purging cached customers", () => {
  it("removes names and emails, keeps rates, and keeps waiting invoices", async () => {
    const backend: Backend = memoryBackend();
    const repo = new OfflineRepo(backend);
    await repo.saveSettings({
      userId: "acct-a",
      businessName: "Lanzo Plumbing",
      hourlyRateCents: 8500,
      taxRateBps: 825,
      customers: [{ name: "Dana Trust", email: "dana@example.com" }],
    });
    await repo.enqueue("acct-a", draft("Dana Trust"));

    await repo.purgeCustomers();

    const s = await repo.getSettings();
    expect(s?.customers).toEqual([]);
    expect(s?.hourlyRateCents).toBe(8500);
    expect(s?.taxRateBps).toBe(825);
    expect(await repo.pendingCount()).toBe(1);
  });

  it("does nothing when there is no cached customer list", async () => {
    const repo = new OfflineRepo(memoryBackend());
    await repo.purgeCustomers();
    expect(await repo.getSettings()).toBeNull();
  });

  it("the cached customer shape is name and email only (no phone or address)", () => {
    const source = readFileSync("lib/customers.ts", "utf8");
    const select = source.match(/\.select\("([^"]+)"\)/)?.[1] ?? "";
    expect(select.split(",").map((c) => c.trim()).sort()).toEqual(["customer_email", "customer_name"]);
    const type = source.match(/export type Customer = \{([^}]*)\}/)?.[1] ?? "";
    expect(type.split(";").map((f) => f.trim().split(":")[0]).filter(Boolean).sort()).toEqual(["email", "name"]);
  });
});
