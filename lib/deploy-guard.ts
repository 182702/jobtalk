// Fail-closed checks for Vercel Preview deployments. Pure functions (no server imports), so they can be
// unit-tested. A Preview must never use production Supabase, Stripe, Resend or AI credentials.
// Production (VERCEL_ENV=production) is never restricted by these rules.

export type Env = Record<string, string | undefined>;

/**
 * Supabase project refs (the part before .supabase.co) that Preview must never use.
 * Add the production ref here. It is not a secret: it appears in the public NEXT_PUBLIC_SUPABASE_URL.
 * Until it is added, the Preview boot check still refuses unsafe settings, but it cannot recognise the
 * production URL by name. PREVIEW_DENIED_SUPABASE_REFS (comma list) extends this list at runtime.
 */
export const PRODUCTION_SUPABASE_REFS: readonly string[] = ["vkrnpqsritvagumzmjus"];

export function isPreview(env: Env): boolean {
  return env.VERCEL_ENV === "preview";
}

export function supabaseRef(url: string | undefined): string | null {
  if (!url) return null;
  try {
    const host = new URL(url).hostname;
    return host.split(".")[0] || null;
  } catch {
    return null;
  }
}

/** Sandbox Supabase refs the owner has approved for Preview (comma list in PREVIEW_APPROVED_SUPABASE_REFS). */
export function approvedRefs(env: Env): string[] {
  return (env.PREVIEW_APPROVED_SUPABASE_REFS ?? "").split(",").map((s) => s.trim()).filter(Boolean);
}

function deniedRefs(env: Env): string[] {
  const extra = (env.PREVIEW_DENIED_SUPABASE_REFS ?? "").split(",").map((s) => s.trim()).filter(Boolean);
  return [...PRODUCTION_SUPABASE_REFS, ...extra];
}

/** Reasons a Preview deployment must not start. Empty when the Preview is safe to run. */
export function previewViolations(env: Env): string[] {
  if (!isPreview(env)) return [];
  const problems: string[] = [];

  if (env.PREVIEW_SANDBOX !== "1") {
    problems.push("PREVIEW_SANDBOX=1 is not set. Set it only after confirming every service in Preview scope is a sandbox.");
  }

  // Allowlist first (fail closed): Preview may only use a Supabase project the owner has approved by ref.
  const ref = supabaseRef(env.NEXT_PUBLIC_SUPABASE_URL);
  const approved = approvedRefs(env);
  if (!ref) {
    problems.push("NEXT_PUBLIC_SUPABASE_URL is missing or not a URL.");
  } else if (deniedRefs(env).includes(ref)) {
    problems.push(`NEXT_PUBLIC_SUPABASE_URL points at a production Supabase project (${ref}).`);
  } else if (approved.length === 0) {
    problems.push("PREVIEW_APPROVED_SUPABASE_REFS is not set. List the approved sandbox Supabase project ref(s) for Preview.");
  } else if (!approved.includes(ref)) {
    problems.push(`NEXT_PUBLIC_SUPABASE_URL uses project ${ref}, which is not in PREVIEW_APPROVED_SUPABASE_REFS.`);
  }

  if (env.SUPABASE_SERVICE_ROLE_KEY) {
    problems.push("SUPABASE_SERVICE_ROLE_KEY must not be set in Preview (it bypasses row security).");
  }

  const stripeKey = env.STRIPE_SECRET_KEY ?? "";
  if (stripeKey && !/^(sk|rk)_test_/.test(stripeKey)) {
    problems.push("STRIPE_SECRET_KEY in Preview must be a test key (sk_test_ or rk_test_).");
  }

  if (env.RESEND_API_KEY && env.PREVIEW_ALLOW_EMAIL !== "1") {
    problems.push("RESEND_API_KEY is set in Preview. Remove it, or set PREVIEW_ALLOW_EMAIL=1 with a sandbox key.");
  }
  if (env.ANTHROPIC_API_KEY && env.PREVIEW_ALLOW_AI !== "1") {
    problems.push("ANTHROPIC_API_KEY is set in Preview. Remove it, or set PREVIEW_ALLOW_AI=1 with a sandbox key.");
  }

  return problems;
}

/** Fail closed: in Preview, email and AI stay off unless the Preview is explicitly allowed to use them. */
export function previewAllows(env: Env, capability: "email" | "ai"): boolean {
  if (!isPreview(env)) return true;
  return capability === "email" ? env.PREVIEW_ALLOW_EMAIL === "1" : env.PREVIEW_ALLOW_AI === "1";
}
