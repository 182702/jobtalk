"use client";

import { useEffect } from "react";
import { saveSnapshot } from "@/lib/offline/store";
import { syncQueue } from "@/lib/offline/sync";

/**
 * Runs in the signed-in app: registers the offline service worker, saves the
 * account's rate and tax settings on the phone, and uploads any queued drafts
 * when the phone is online. Renders nothing.
 */
export function OfflineSync({ userId, businessName, hourlyRateCents, taxRateBps }: { userId: string; businessName: string; hourlyRateCents: number; taxRateBps: number }) {
  useEffect(() => {
    if ("serviceWorker" in navigator) {
      navigator.serviceWorker.register("/sw.js").catch(() => {});
    }
    saveSnapshot({ userId, businessName, hourlyRateCents, taxRateBps });
    const run = () => syncQueue(userId).catch(() => {});
    run();
    window.addEventListener("online", run);
    return () => window.removeEventListener("online", run);
  }, [userId, businessName, hourlyRateCents, taxRateBps]);
  return null;
}
