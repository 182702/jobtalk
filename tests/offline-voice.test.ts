import { describe, expect, it } from "vitest";
import { detectVoiceMode } from "@/lib/offline/voice";

describe("speech support that is missing or broken", () => {
  it("uses the keyboard when the browser has no speech recognition", async () => {
    expect(await detectVoiceMode("en", null)).toBe("keyboard");
  });

  it("falls back to needs-internet when the browser has no availability check", async () => {
    expect(await detectVoiceMode("en", {})).toBe("needs-internet");
  });

  it("does not throw when the availability check fails", async () => {
    const SR = { available: () => Promise.reject(new Error("boom")) };
    expect(await detectVoiceMode("es", SR)).toBe("needs-internet");
  });

  it("does not get stuck when the availability check never answers", async () => {
    const SR = { available: () => new Promise<string>(() => {}) };
    const started = Date.now();
    const mode = await detectVoiceMode("en", SR);
    expect(mode).toBe("needs-internet");
    expect(Date.now() - started).toBeLessThan(6000);
  }, 10000);

  it("reports on-device voice only when the browser says it is installed", async () => {
    expect(await detectVoiceMode("en", { available: async () => "available" })).toBe("on-device-ready");
    expect(await detectVoiceMode("en", { available: async () => "downloadable" })).toBe("on-device-download");
    expect(await detectVoiceMode("en", { available: async () => "unavailable" })).toBe("on-device-unavailable");
  });
});
