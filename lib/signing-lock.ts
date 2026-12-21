/**
 * Rules for a signed-in account that has a signing lock. Enforced on the server (proxy.ts),
 * so it holds for refresh, Back, new tabs and typed URLs. Only the locked invoice's signing
 * screen, the re-authentication route and a few non-private endpoints are reachable.
 */
export function lockAllows(method: string, pathname: string, lockedInvoiceId: string): boolean {
  const m = method.toUpperCase();
  if (pathname === "/signing-lock" && (m === "GET" || m === "HEAD")) return true;
  if (pathname === "/signing-lock/" && (m === "GET" || m === "HEAD")) return true;
  if (pathname === "/api/signing/unlock" && m === "POST") return true;
  if (pathname === "/api/offline-check" && m === "POST") return true;
  if (pathname === "/auth/signout" && m === "POST") return true;
  if (pathname === `/invoices/${lockedInvoiceId}/sign` && (m === "GET" || m === "HEAD")) return true;
  if (pathname === `/api/invoices/${lockedInvoiceId}/signatures` && m === "POST") return true;
  return false;
}

export const LOCK_API_STATUS = 423;
