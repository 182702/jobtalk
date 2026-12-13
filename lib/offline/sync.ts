import type { OfflineRepo, QueueItem } from "@/lib/offline/repo";

/**
 * Uploads queued drafts. Rules:
 * - Only drafts owned by the account that is signed in right now are uploaded.
 *   Drafts from other accounts stay on the phone untouched.
 * - Each draft is marked "sending" and its attempt is recorded before the request,
 *   so a lost response is never silently retried as a fresh invoice. On the next
 *   attempt the server is asked whether the invoice already exists; if it does,
 *   the draft is removed without creating a second one.
 * - A draft is removed only after the server confirms it.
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
  alreadySaved: number;
  failed: number;
  left: number;
  signedInUserId: string | null;
};


async function whoIsSignedIn(f: typeof fetch, body?: unknown): Promise<{ userId: string; exists?: boolean } | null> {
  const res = await f("/api/offline-check", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body ?? {}),
  });
  if (res.status === 401) return null;
  if (!res.ok) throw new Error("check failed");
  return res.json();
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
  const empty = { synced: 0, alreadySaved: 0, failed: 0 };
  if (!online()) {
    return { outcome: "offline", ...empty, left: await repo.pendingCount(), signedInUserId: null };
  }

  let me: { userId: string } | null;
  try {
    me = await whoIsSignedIn(f);
  } catch {
    return { outcome: "offline", ...empty, left: await repo.pendingCount(), signedInUserId: null };
  }
  if (!me) {
    return { outcome: "signed-out", ...empty, left: await repo.pendingCount(), signedInUserId: null };
  }

  const mine: QueueItem[] = await repo.listQueue(me.userId);
  let synced = 0;
  let alreadySaved = 0;
  let failed = 0;
  let connectionLost = false;

  for (const item of mine) {
    // A previous attempt with an unknown result: check before sending again.
    if (item.attempts > 0 && item.firstAttemptAt) {
      try {
        const check = await whoIsSignedIn(f, {
          note: item.draft.original_note,
          issued_on: item.draft.issued_on,
          customer_name: item.draft.customer_name,
          elapsed_ms: Math.max(0, now() - Date.parse(item.firstAttemptAt)),
        });
        if (check?.exists) {
          await repo.removeItem(item.id);
          alreadySaved++;
          continue;
        }
      } catch {
        connectionLost = true;
        break;
      }
    }

    const attemptAt = new Date(now()).toISOString();
    await repo.updateItem({ ...item, status: "sending", attempts: item.attempts + 1, firstAttemptAt: item.firstAttemptAt ?? attemptAt, lastError: null });

    let res: Response;
    try {
      res = await f("/api/invoices", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(item.draft) });
    } catch {
      // Outcome unknown: the server may or may not have saved it. Next attempt checks first.
      await repo.updateItem({ ...item, status: "pending", attempts: item.attempts + 1, firstAttemptAt: item.firstAttemptAt ?? attemptAt, lastError: "network" });
      connectionLost = true;
      break;
    }
    if (res.status === 401) {
      await repo.updateItem({ ...item, status: "pending", attempts: item.attempts + 1, firstAttemptAt: item.firstAttemptAt ?? attemptAt, lastError: null });
      return { outcome: "signed-out", synced, alreadySaved, failed, left: await repo.pendingCount(), signedInUserId: null };
    }
    if (!res.ok) {
      failed++;
      await repo.updateItem({ ...item, status: "failed", attempts: item.attempts + 1, firstAttemptAt: item.firstAttemptAt ?? attemptAt, lastError: String(res.status) });
      continue;
    }
    await repo.removeItem(item.id);
    synced++;
  }

  const left = await repo.pendingCount(me.userId);
  const outcome: SyncResult["outcome"] = connectionLost && synced + alreadySaved === 0 && left > 0 ? "offline" : failed > 0 ? "failed" : synced + alreadySaved > 0 ? "synced" : "idle";
  await repo.setStatus("lastSync", { at: new Date(now()).toISOString(), outcome, synced: synced + alreadySaved, failed, left });
  return { outcome, synced, alreadySaved, failed, left, signedInUserId: me.userId };
}
