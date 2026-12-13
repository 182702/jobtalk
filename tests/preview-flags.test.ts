import { describe, expect, it } from "vitest";
import { previewEmailsDisabled } from "@/lib/preview-flags";

describe("preview email switch", () => {
  it("blocks email only when switched on outside production", () => {
    expect(previewEmailsDisabled({ PREVIEW_DISABLE_EMAIL: "1" })).toBe(true);
    expect(previewEmailsDisabled({ PREVIEW_DISABLE_EMAIL: "1", VERCEL_ENV: "preview" })).toBe(true);
    expect(previewEmailsDisabled({})).toBe(false);
    expect(previewEmailsDisabled({ PREVIEW_DISABLE_EMAIL: "0" })).toBe(false);
  });
  it("can never silence production email, even if set by mistake", () => {
    expect(previewEmailsDisabled({ PREVIEW_DISABLE_EMAIL: "1", VERCEL_ENV: "production" })).toBe(false);
  });
});
