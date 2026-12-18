"use client";

import { useEffect } from "react";
import { notifyOfflineChanged, offlineRepo } from "@/lib/offline/idb";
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
export function OfflineSync({ userId, businessName, hourlyRateCents, taxRateBps }: { userId: string; businessName: string; hourlyRateCents: number; taxRateBps: number }) {
  useEffect(() => {
    let cancelled = false;
    const repo = offlineRepo();
    (async () => {
      try {
        await repo.saveSettings({ userId, businessName, hourlyRateCents, taxRateBps });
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
  }, [userId, businessName, hourlyRateCents, taxRateBps]);
  return null;
}
