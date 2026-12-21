import { isTrusted, type Confirmation } from "@/lib/offline/trust";

/**
 * Who may use the customer data on this phone, and who an offline draft belongs to.
 *
 * Offline, the phone cannot ask the server who is signed in. It relies on two local facts:
 *  - the Supabase session cookie is present (someone is signed in on this phone), and
 *  - the last online sign-in check for the cached account is inside the trust window.
 * Without both, customer names, emails and the customer list are not used, and no new draft is
 * assigned to the account. Waiting drafts are never removed by this module.
 */

/** Supabase stores the session in a cookie named sb-<project>-auth-token (optionally split as .0, .1, ...). */
const SESSION_COOKIE = /^sb-[^=]*-auth-token(\.\d+)?$/;

/** True if the cookie header text contains a Supabase session cookie. Code-verifier cookies do not count. */
export function hasSessionCookie(cookieText: string): boolean {
  return cookieText
    .split(";")
    .map((part) => part.trim().split("=")[0] ?? "")
    .some((name) => SESSION_COOKIE.test(name));
}

export type CustomerAccess = {
  /** True when cached customer names and emails may be shown and auto-filled. */
  canUseCustomers: boolean;
  /** The account a new offline draft belongs to, or null when drafts must be refused. */
  draftOwner: string | null;
  reason: "trusted" | "expired" | "no-session" | "no-account";
};

export function customerAccess(input: {
  confirmed: Confirmation | null;
  /** The account the cached settings belong to (null when nothing is cached). */
  settingsUserId: string | null;
  hasSession: boolean;
  now: number;
}): CustomerAccess {
  if (!input.settingsUserId) return { canUseCustomers: false, draftOwner: null, reason: "no-account" };
  if (!input.hasSession) return { canUseCustomers: false, draftOwner: null, reason: "no-session" };
  if (!isTrusted(input.confirmed, input.settingsUserId, input.now)) {
    // Drafts still belong to the signed-in account; customer details are not used.
    return { canUseCustomers: false, draftOwner: input.settingsUserId, reason: "expired" };
  }
  return { canUseCustomers: true, draftOwner: input.settingsUserId, reason: "trusted" };
}
