import { describe, expect, it } from "vitest";
import { previewAllows, previewViolations, supabaseRef } from "@/lib/deploy-guard";
import { previewEmailsDisabled } from "@/lib/preview-flags";

const safePreview = {
  VERCEL_ENV: "preview",
  PREVIEW_SANDBOX: "1",
  NEXT_PUBLIC_SUPABASE_URL: "https://sandbox-abc.supabase.co",
  PREVIEW_APPROVED_SUPABASE_REFS: "sandbox-abc",
  STRIPE_SECRET_KEY: "sk_test_123",
};

describe("previewViolations (fail closed)", () => {
  it("refuses a preview that has not confirmed it is a sandbox", () => {
    const v = previewViolations({ ...safePreview, PREVIEW_SANDBOX: undefined });
    expect(v.some((m) => m.includes("PREVIEW_SANDBOX=1"))).toBe(true);
  });

  it("refuses a live Stripe key in preview", () => {
    expect(previewViolations({ ...safePreview, STRIPE_SECRET_KEY: "sk_live_abc" }).length).toBeGreaterThan(0);
    expect(previewViolations({ ...safePreview, STRIPE_SECRET_KEY: "rk_live_abc" }).length).toBeGreaterThan(0);
  });

  it("refuses a missing or non-URL Supabase address", () => {
    expect(previewViolations({ ...safePreview, NEXT_PUBLIC_SUPABASE_URL: undefined }).length).toBeGreaterThan(0);
    expect(previewViolations({ ...safePreview, NEXT_PUBLIC_SUPABASE_URL: "not a url" }).length).toBeGreaterThan(0);
  });

  it("refuses a Supabase project listed as production", () => {
    const v = previewViolations({ ...safePreview, PREVIEW_DENIED_SUPABASE_REFS: "prod-xyz, other" });
    expect(v.some((m) => m.includes("production Supabase project (sandbox-abc)"))).toBe(false);
    const denied = previewViolations({ ...safePreview, NEXT_PUBLIC_SUPABASE_URL: "https://prod-xyz.supabase.co", PREVIEW_DENIED_SUPABASE_REFS: "prod-xyz" });
    expect(denied.some((m) => m.includes("production Supabase project (prod-xyz)"))).toBe(true);
  });

  it("refuses the service role key in preview", () => {
    expect(previewViolations({ ...safePreview, SUPABASE_SERVICE_ROLE_KEY: "x" }).length).toBeGreaterThan(0);
  });

  it("refuses a production email or AI key unless the preview is explicitly allowed", () => {
    expect(previewViolations({ ...safePreview, RESEND_API_KEY: "re_x" }).length).toBeGreaterThan(0);
    expect(previewViolations({ ...safePreview, RESEND_API_KEY: "re_x", PREVIEW_ALLOW_EMAIL: "1" })).toEqual([]);
    expect(previewViolations({ ...safePreview, ANTHROPIC_API_KEY: "k" }).length).toBeGreaterThan(0);
    expect(previewViolations({ ...safePreview, ANTHROPIC_API_KEY: "k", PREVIEW_ALLOW_AI: "1" })).toEqual([]);
  });

  it("refuses a Supabase project that is not explicitly approved (allowlist, fail closed)", () => {
    expect(previewViolations({ ...safePreview, PREVIEW_APPROVED_SUPABASE_REFS: undefined }).some((m) => m.includes("PREVIEW_APPROVED_SUPABASE_REFS is not set"))).toBe(true);
    expect(previewViolations({ ...safePreview, PREVIEW_APPROVED_SUPABASE_REFS: "someone-else" }).some((m) => m.includes("not in PREVIEW_APPROVED_SUPABASE_REFS"))).toBe(true);
    expect(previewViolations({ ...safePreview, PREVIEW_APPROVED_SUPABASE_REFS: " , sandbox-abc , " })).toEqual([]);
  });

  it("an approved ref is still refused if it is also on the production denylist", () => {
    const v = previewViolations({ ...safePreview, PREVIEW_DENIED_SUPABASE_REFS: "sandbox-abc" });
    expect(v.some((m) => m.includes("production Supabase project (sandbox-abc)"))).toBe(true);
  });

  it("refuses the real production Supabase project even if someone lists it as approved", () => {
    const v = previewViolations({
      ...safePreview,
      NEXT_PUBLIC_SUPABASE_URL: "https://vkrnpqsritvagumzmjus.supabase.co",
      PREVIEW_APPROVED_SUPABASE_REFS: "vkrnpqsritvagumzmjus",
    });
    expect(v.length).toBeGreaterThan(0);
    expect(v.some((m) => m.includes("production"))).toBe(true);
  });

  it("refuses the Preview configuration found in Vercel (production URL, anon key and service-role key)", () => {
    const v = previewViolations({
      VERCEL_ENV: "preview",
      PREVIEW_SANDBOX: "1",
      NEXT_PUBLIC_SUPABASE_URL: "https://vkrnpqsritvagumzmjus.supabase.co",
      NEXT_PUBLIC_SUPABASE_ANON_KEY: "anon-test",
      SUPABASE_SERVICE_ROLE_KEY: "service-test",
      PREVIEW_APPROVED_SUPABASE_REFS: "vkrnpqsritvagumzmjus",
      STRIPE_SECRET_KEY: "sk_test_123",
    });
    expect(v.some((m) => m.includes("production"))).toBe(true);
    expect(v.some((m) => m.includes("SUPABASE_SERVICE_ROLE_KEY"))).toBe(true);
  });

  it("accepts a correctly configured sandbox preview", () => {
    expect(previewViolations(safePreview)).toEqual([]);
  });

  it("never restricts production or local development", () => {
    const prodLike = { VERCEL_ENV: "production", NEXT_PUBLIC_SUPABASE_URL: "https://prod.supabase.co", STRIPE_SECRET_KEY: "sk_live_x", SUPABASE_SERVICE_ROLE_KEY: "s" };
    expect(previewViolations(prodLike)).toEqual([]);
    expect(previewViolations({ NEXT_PUBLIC_SUPABASE_URL: "http://127.0.0.1:54321", STRIPE_SECRET_KEY: "sk_live_x" })).toEqual([]);
  });
});

describe("preview email and AI are off by default", () => {
  it("email is off in preview unless PREVIEW_ALLOW_EMAIL=1", () => {
    expect(previewEmailsDisabled({ VERCEL_ENV: "preview" })).toBe(true);
    expect(previewEmailsDisabled({ VERCEL_ENV: "preview", PREVIEW_ALLOW_EMAIL: "1" })).toBe(false);
  });

  it("production email is never silenced", () => {
    expect(previewEmailsDisabled({ VERCEL_ENV: "production", PREVIEW_DISABLE_EMAIL: "1" })).toBe(false);
  });

  it("local development keeps the PREVIEW_DISABLE_EMAIL switch", () => {
    expect(previewEmailsDisabled({ PREVIEW_DISABLE_EMAIL: "1" })).toBe(true);
    expect(previewEmailsDisabled({})).toBe(false);
  });

  it("AI is off in preview unless PREVIEW_ALLOW_AI=1", () => {
    expect(previewAllows({ VERCEL_ENV: "preview" }, "ai")).toBe(false);
    expect(previewAllows({ VERCEL_ENV: "preview", PREVIEW_ALLOW_AI: "1" }, "ai")).toBe(true);
    expect(previewAllows({ VERCEL_ENV: "production" }, "ai")).toBe(true);
  });
});

describe("supabaseRef", () => {
  it("returns the project ref from the URL", () => {
    expect(supabaseRef("https://abcd1234.supabase.co")).toBe("abcd1234");
    expect(supabaseRef(undefined)).toBeNull();
  });
});
