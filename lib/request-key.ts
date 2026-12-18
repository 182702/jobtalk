/**
 * Request keys make an invoice save safe to retry. The same key always gives the same invoice
 * (see migration 0015). Keys are made on the phone and saved before the first request, so a
 * retry after a lost response, a network failure or an app restart sends the same key.
 */

export function newRequestKey(): string {
  return globalThis.crypto.randomUUID();
}

/** JSON with object keys sorted, so the same content always gives the same text. */
export function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) return "[" + value.map(canonicalJson).join(",") + "]";
  const obj = value as Record<string, unknown>;
  return "{" + Object.keys(obj).sort().map((k) => JSON.stringify(k) + ":" + canonicalJson(obj[k])).join(",") + "}";
}

/** SHA-256 (hex) of the canonical JSON. Used to tell whether a retry is the same invoice. */
export async function fingerprint(value: unknown): Promise<string> {
  const bytes = new TextEncoder().encode(canonicalJson(value));
  const digest = await globalThis.crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
}
