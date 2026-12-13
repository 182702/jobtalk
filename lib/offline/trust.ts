/**
 * How long this phone trusts its last online sign-in check while offline.
 * After this, the offline screen hides customer names and the customer list until the phone
 * is online again. Invoices are never hidden or removed; they upload once the account is confirmed.
 */
export const OFFLINE_TRUST_MS = 12 * 60 * 60 * 1000;

export type Confirmation = { userId: string; at: string };

/** True if the phone's last online confirmation is for `userId` and is recent enough. */
export function isTrusted(confirmed: Confirmation | null, userId: string, now: number): boolean {
  if (!confirmed || confirmed.userId !== userId) return false;
  const at = Date.parse(confirmed.at);
  if (Number.isNaN(at)) return false;
  // A confirmation in the future (phone clock moved back) is not trusted.
  if (at > now) return false;
  return now - at <= OFFLINE_TRUST_MS;
}
