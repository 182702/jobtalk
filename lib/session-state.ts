// Pure session classification (no server imports), so it can be unit-tested.
export type SessionState = { status: "ok"; userId: string } | { status: "signed-out" } | { status: "unavailable" };

/**
 * Classifies the session for route handlers. Only a real "not signed in" answer is signed-out:
 * no session, or the auth server rejecting the session (4xx). A network or server failure is
 * unavailable, so the phone keeps its cached rates and waiting invoices and tries again later.
 */
export function classifySession(result: { user: { id: string } | null; error: { name?: string; status?: number } | null }): SessionState {
  if (result.user) return { status: "ok", userId: result.user.id };
  const error = result.error;
  if (!error || error.name === "AuthSessionMissingError") return { status: "signed-out" };
  if (typeof error.status === "number" && error.status >= 400 && error.status < 500) return { status: "signed-out" };
  return { status: "unavailable" };
}
