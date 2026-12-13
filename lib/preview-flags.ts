// Pure helpers for preview-only switches. No server imports, so they can be unit-tested.
import { previewAllows } from "@/lib/deploy-guard";

/**
 * True when email must not be sent.
 * - Production: never silenced by these switches.
 * - Preview: fail closed. Email is off unless PREVIEW_ALLOW_EMAIL=1 (sandbox key only).
 * - Anything else (local development): off only when PREVIEW_DISABLE_EMAIL=1.
 */
export function previewEmailsDisabled(env: Record<string, string | undefined>): boolean {
  if (env.VERCEL_ENV === "production") return false;
  if (env.VERCEL_ENV === "preview") return !previewAllows(env, "email");
  return env.PREVIEW_DISABLE_EMAIL === "1";
}
