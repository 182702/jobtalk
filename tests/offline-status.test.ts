import { describe, expect, it } from "vitest";
import { computeStatus } from "@/lib/offline/status";

const base = { online: true, offlineReadyAt: "2026-12-13T07:00:00Z", preparing: false, pending: 0, lastOutcome: null as null };

describe("sync status indicator", () => {
  it("shows Online and Offline ready when prepared", () => {
    expect(computeStatus(base)).toEqual({ connection: "online", ready: "ready", sync: "none" });
  });
  it("shows Offline without readiness when never prepared", () => {
    expect(computeStatus({ ...base, online: false, offlineReadyAt: null })).toEqual({ connection: "offline", ready: "not-ready", sync: "none" });
  });
  it("shows Preparing while the offline files are being stored", () => {
    expect(computeStatus({ ...base, offlineReadyAt: null, preparing: true }).ready).toBe("preparing");
  });
  it("shows Pending sync while drafts wait", () => {
    expect(computeStatus({ ...base, online: false, pending: 2, lastOutcome: "offline" }).sync).toBe("pending");
  });
  it("shows Synced after a clean upload with nothing waiting", () => {
    expect(computeStatus({ ...base, lastOutcome: "synced" }).sync).toBe("synced");
  });
  it("shows Sync failed when drafts still wait after a failed attempt", () => {
    expect(computeStatus({ ...base, pending: 1, lastOutcome: "failed" }).sync).toBe("failed");
  });
  it("shows Sync failed when the last attempt failed even with nothing left", () => {
    expect(computeStatus({ ...base, lastOutcome: "failed" }).sync).toBe("failed");
  });
});
