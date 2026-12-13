import { describe, expect, it } from "vitest";
import { OFFLINE_TRUST_MS, isTrusted } from "@/lib/offline/trust";
import { OfflineRepo, memoryBackend } from "@/lib/offline/repo";
import { recordConfirmation, keepOnlyAccount } from "@/lib/offline/sync";

const now = Date.parse("2026-12-13T12:00:00Z");
const at = (msAgo: number) => new Date(now - msAgo).toISOString();

describe("offline trust window", () => {
  it("trusts a confirmation from the same account within the window", () => {
    expect(isTrusted({ userId: "a", at: at(1000) }, "a", now)).toBe(true);
    expect(isTrusted({ userId: "a", at: at(OFFLINE_TRUST_MS) }, "a", now)).toBe(true);
  });

  it("stops trusting after the window", () => {
    expect(isTrusted({ userId: "a", at: at(OFFLINE_TRUST_MS + 1) }, "a", now)).toBe(false);
  });

  it("does not trust another account's confirmation", () => {
    expect(isTrusted({ userId: "a", at: at(1000) }, "b", now)).toBe(false);
  });

  it("does not trust without any confirmation, or a confirmation from the future", () => {
    expect(isTrusted(null, "a", now)).toBe(false);
    expect(isTrusted({ userId: "a", at: at(-3600_000) }, "a", now)).toBe(false);
    expect(isTrusted({ userId: "a", at: "not a date" }, "a", now)).toBe(false);
  });
});

describe("recording the confirmation", () => {
  it("records the account confirmed by the server, and clears it on sign-out", async () => {
    const repo = new OfflineRepo(memoryBackend());
    await repo.saveSettings({ userId: "a", businessName: "A", hourlyRateCents: 8500, taxRateBps: 0, customers: [] });
    await recordConfirmation(repo, { userId: "a" }, now);
    expect((await repo.getStatus<{ userId: string }>("confirmed"))?.userId).toBe("a");
    await recordConfirmation(repo, null, now + 1000); // signed out: no new confirmation
    await keepOnlyAccount(repo, null);
    expect(await repo.getSettings()).toBeNull();
  });

  it("does not record a confirmation when the phone is offline", async () => {
    const repo = new OfflineRepo(memoryBackend());
    await recordConfirmation(repo, "unknown", now);
    expect(await repo.getStatus("confirmed")).toBeNull();
  });
});
