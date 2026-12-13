"use client";

import { offlineRepo, notifyOfflineChanged } from "@/lib/offline/idb";
import { runSync, type SyncResult } from "@/lib/offline/sync";

/** Runs one upload pass. Locked across tabs so two tabs never upload the same draft. */
export async function syncNow(): Promise<SyncResult | null> {
  const repo = offlineRepo();
  const locks = (navigator as Navigator & { locks?: LockManager }).locks;
  const work = () =>
    runSync({
      repo,
      fetch: (input, init) => fetch(input, init),
      online: () => navigator.onLine,
      now: () => Date.now(),
    });
  try {
    const result = locks ? await locks.request("vbp-sync", work) : await work();
    notifyOfflineChanged();
    return result ?? null;
  } catch {
    notifyOfflineChanged();
    return null;
  }
}
