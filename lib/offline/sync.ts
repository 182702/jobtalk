"use client";

import { listQueue, removeQueued } from "@/lib/offline/store";

let running = false;

/**
 * Uploads queued drafts that belong to `userId`, oldest first, through the normal
 * invoice save route. A draft is removed only after the server saves it, so nothing
 * is lost if the connection drops midway. Drafts from another account are left alone.
 */
export async function syncQueue(userId: string): Promise<{ sent: number; left: number; failed: number }> {
  if (running || typeof navigator === "undefined" || !navigator.onLine) {
    const left = (await listQueue()).filter((q) => q.userId === userId).length;
    return { sent: 0, left, failed: 0 };
  }
  running = true;
  let sent = 0;
  let failed = 0;
  try {
    const mine = (await listQueue()).filter((q) => q.userId === userId);
    for (const item of mine) {
      try {
        const res = await fetch("/api/invoices", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(item.draft) });
        if (res.status === 401) break; // signed out: keep everything queued
        if (!res.ok) {
          failed++; // the server refused this draft; keep it so it can be fixed or retried
          continue;
        }
        await removeQueued(item.id);
        sent++;
      } catch {
        break; // connection dropped: stop and try again later
      }
    }
  } finally {
    running = false;
  }
  const left = (await listQueue()).filter((q) => q.userId === userId).length;
  return { sent, left, failed };
}
