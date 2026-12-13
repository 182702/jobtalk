import type { Draft } from "@/lib/types";
import { fingerprint, newRequestKey } from "@/lib/request-key";

/** The minimal store the online save needs. OfflineRepo implements it. */
export type StatusStore = {
  getStatus<T>(name: string): Promise<T | null>;
  setStatus(name: string, value: unknown): Promise<void>;
};

type Attempt = { userId: string; fp: string; key: string };

/**
 * Returns the request key for saving this draft online.
 * The same account saving the same draft gets the same key again, even after a failed
 * attempt or an app restart. A changed draft or another account gets a new key.
 * The key is stored on this phone until the save succeeds or is rejected as invalid.
 */
export async function keyForOnlineSave(store: StatusStore, userId: string, draft: Draft): Promise<string> {
  const fp = await fingerprint(draft);
  const prev = await store.getStatus<Attempt>("saveAttempt");
  if (prev && prev.userId === userId && prev.fp === fp && typeof prev.key === "string") return prev.key;
  const key = newRequestKey();
  await store.setStatus("saveAttempt", { userId, fp, key } satisfies Attempt);
  return key;
}

/** Forget the key after the server confirmed the invoice, or rejected the draft as invalid. */
export async function clearOnlineSave(store: StatusStore): Promise<void> {
  await store.setStatus("saveAttempt", null);
}
