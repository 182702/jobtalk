import type { OfflineRepo, QueueItem } from "@/lib/offline/repo";

/**
 * Uploads queued drafts. Rules:
 * - Only drafts owned by the account that is signed in right now are uploaded.
 *   Drafts from other accounts stay on the phone untouched.
 * - Every upload carries the draft's request key. The server saves an invoice under that
 *   key at most once, so a retry after a lost response returns the same invoice and never
 *   creates a second one. Nothing is matched by name, date or note.
 * - A draft is removed only after the server confirms it.
 * - Rates and customers on the phone are kept only for the signed-in account.
 *   Waiting invoices are never removed.
 */

export type SyncDeps = {
  repo: OfflineRepo;
  fetch: typeof fetch;
  online: () => boolean;
  now: () => number;
};

export type SyncResult = {
  outcome: "signed-out" | "offline" | "idle" | "synced" | "failed";
  synced: number;
  failed: number;
  /** Drafts the server rejected as invalid. They wait for the user to fix them. */
  invalid: number;
  left: number;
};

/** Responses that mean the draft itself is wrong. Retrying the same draft can't succeed. */
export function isPermanentRejection(status: number): boolean {
  return status === 400 || status === 422;
}

/** The signed-in account, "unknown" when the phone can't reach the server, or null when no one is signed in. */
export type Account = { userId: string } | null | "unknown";

export async function signedInAccount(f: typeof fetch, online: () => boolean): Promise<Account> {
  if (!online()) return "unknown";
  try {
    const res = await f("/api/offline-check", { method: "POST" });
    if (res.status === 401) return null;
    if (!res.ok) return "unknown";
    const body = (await res.json()) as { userId?: unknown };
    return typeof body.userId === "string" ? { userId: body.userId } : "unknown";
  } catch {
    return "unknown";
  }
}

/** Keeps this phone's rates and customers only for `account`. Waiting invoices are untouched. */
/** Remembers when the server last confirmed this account. Offline trust is based on it. */
export async function recordConfirmation(repo: OfflineRepo, account: Account, now: number): Promise<void> {
  if (account && account !== "unknown") {
    await repo.setStatus("confirmed", { userId: account.userId, at: new Date(now).toISOString() });
  }
}

export async function keepOnlyAccount(repo: OfflineRepo, account: Account): Promise<void> {
  if (account === "unknown") return;
  await repo.keepSettingsFor(account ? account.userId : null);
}

// Runs never overlap inside one page, so one draft can't be sent twice at once.
let chain: Promise<unknown> = Promise.resolve();

export function runSync(deps: SyncDeps): Promise<SyncResult> {
  const next = chain.then(() => runSyncOnce(deps), () => runSyncOnce(deps));
  chain = next.catch(() => undefined);
  return next;
}

async function runSyncOnce(deps: SyncDeps): Promise<SyncResult> {
  const { repo, fetch: f, online, now } = deps;
  const offline = async (): Promise<SyncResult> => ({ outcome: "offline", synced: 0, failed: 0, invalid: 0, left: await repo.pendingCount() });

  if (!online()) return offline();
  const account = await signedInAccount(f, online);
  if (account === "unknown") return offline();
  await keepOnlyAccount(repo, account);
  if (!account) {
    return { outcome: "signed-out", synced: 0, failed: 0, invalid: 0, left: await repo.pendingCount() };
  }
  await recordConfirmation(repo, account, now());

  // Invalid drafts are never retried automatically. They wait for the user to fix them.
  const mine: QueueItem[] = (await repo.listQueue(account.userId)).filter((i) => i.status !== "invalid");
  let synced = 0;
  let failed = 0;
  let invalid = 0;
  let connectionLost = false;

  for (const item of mine) {
    const attemptAt = new Date(now()).toISOString();
    const firstAttemptAt = item.firstAttemptAt ?? attemptAt;
    const sending: QueueItem = { ...item, status: "sending", attempts: item.attempts + 1, firstAttemptAt, lastError: null };
    await repo.updateItem(sending);

    let res: Response;
    try {
      res = await f("/api/invoices", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...item.draft, client_request_id: item.requestId }),
      });
    } catch {
      // Outcome unknown. The next attempt uses the same key, so the server can't save a second copy.
      await repo.updateItem({ ...sending, status: "pending", lastError: "network" });
      connectionLost = true;
      break;
    }
    // 503: server unreachable. 423: signing mode is on (the draft waits until the owner signs in again).
    if (res.status === 503 || res.status === 423) {
      // Sign-in could not be checked (outage). Nothing was saved: keep the draft to send again later.
      await repo.updateItem({ ...sending, status: "pending", lastError: res.status === 423 ? "signing-locked" : "auth-unavailable" });
      connectionLost = true;
      break;
    }
    if (res.status === 401) {
      await repo.updateItem({ ...sending, status: "pending" });
      await keepOnlyAccount(repo, null);
      return { outcome: "signed-out", synced, failed, invalid, left: await repo.pendingCount() };
    }
    if (isPermanentRejection(res.status)) {
      // The server says this draft is wrong. Keep it and stop retrying it.
      invalid++;
      await repo.updateItem({ ...sending, status: "invalid", lastError: String(res.status) });
      continue;
    }
    if (!res.ok) {
      failed++;
      await repo.updateItem({ ...sending, status: "failed", lastError: String(res.status) });
      continue;
    }
    await repo.removeItem(item.id);
    synced++;
  }

  const left = await repo.pendingCount(account.userId);
  const outcome: SyncResult["outcome"] =
    connectionLost && synced === 0 && left > 0
      ? "offline"
      : failed > 0 || invalid > 0
        ? "failed"
        : synced > 0
          ? "synced"
          : "idle";
  await repo.setStatus("lastSync", { at: new Date(now()).toISOString(), outcome, synced, failed, invalid, left });
  return { outcome, synced, failed, invalid, left };
}
