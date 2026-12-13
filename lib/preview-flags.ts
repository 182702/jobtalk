// Pure helpers for preview-only switches. No server imports, so they can be unit-tested.

/**
 * True only when PREVIEW_DISABLE_EMAIL=1 AND this is not the production deployment.
 * Production email can never be silenced by this switch, even if it is set by mistake.
 */
export function previewEmailsDisabled(env: Record<string, string | undefined>): boolean {
  if (env.VERCEL_ENV === "production") return false;
  return env.PREVIEW_DISABLE_EMAIL === "1";
}
