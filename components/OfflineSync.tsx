"use client";

import { useEffect } from "react";
import { notifyOfflineChanged, offlineRepo } from "@/lib/offline/idb";
import { recordConfirmation } from "@/lib/offline/sync";
import { syncNow } from "@/lib/offline/run";

/** Waits for the service worker to store the offline page and its files. Returns true when stored. */
async function prepareOffline(): Promise<boolean> {
  if (!("serviceWorker" in navigator)) return false;
  try {
    const reg = await navigator.serviceWorker.register("/sw.js");
    const ready = await navigator.serviceWorker.ready;
    const active = reg.active ?? ready.active;
    if (!active) return false;
    const result = await new Promise<{ ok: boolean }>((resolve, reject) => {
      const channel = new MessageChannel();
      channel.port1.onmessage = (e) => resolve(e.data as { ok: boolean });
      active.postMessage({ type: "PRECACHE_OFFLINE" }, [channel.port2]);
      setTimeout(() => reject(new Error("timeout")), 60000);
    });
    return result.ok;
  } catch {
    return false;
  }
}

/**
 * Runs in the signed-in app. Saves this account's rates and tax on the phone, prepares the
 * offline page while online (shown as "Offline ready"), and uploads waiting invoices.
 * Renders nothing.
 */
export function OfflineSync({ userId, hourlyRateCents, taxRateBps }: { userId: string; hourlyRateCents: number; taxRateBps: number }) {
  useEffect(() => {
    let cancelled = false;
    const repo = offlineRepo();
    (async () => {
      // The server rendered this page for `userId` just now, so that sign-in is confirmed. Record it
      // here, not only in the background sync: if the phone loses signal before that sync runs, the
      // confirmation would be missing and the cached customers would be purged offline.
      try {
        await recordConfirmation(repo, { userId }, Date.now());
      } catch {}
      try {
        await repo.saveSettings({ userId, hourlyRateCents, taxRateBps });
      } catch {}
      notifyOfflineChanged();
      if (navigator.onLine) {
        const ok = await prepareOffline();
        if (!cancelled && ok) {
          await repo.setStatus("offlineReady", { at: new Date().toISOString() });
          notifyOfflineChanged();
        }
      }
      if (!cancelled) await syncNow();
    })();
    const onOnline = () => syncNow();
    window.addEventListener("online", onOnline);
    return () => {
      cancelled = true;
      window.removeEventListener("online", onOnline);
    };
  }, [userId, hourlyRateCents, taxRateBps]);
  return null;
}
