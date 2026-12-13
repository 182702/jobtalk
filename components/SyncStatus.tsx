"use client";

import { useCallback, useEffect, useState } from "react";
import { notifyOfflineChanged, offlineRepo } from "@/lib/offline/idb";
import { syncNow } from "@/lib/offline/run";
import { computeStatus } from "@/lib/offline/status";
import { translator, type UiLang } from "@/lib/ui";

type Loaded = { online: boolean; readyAt: string | null; pending: number; lastOutcome: string | null; otherAccount: number };

/** Visible connection, offline-readiness and upload indicators, with a manual "Sync now". */
export function SyncStatus({ lang, userId }: { lang: UiLang; userId?: string }) {
  const T = translator(lang);
  const [s, setS] = useState<Loaded | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    const repo = offlineRepo();
    const settings = await repo.getSettings();
    const owner = userId ?? settings?.userId;
    const ready = await repo.getStatus<{ at: string }>("offlineReady");
    const last = await repo.getStatus<{ outcome: string }>("lastSync");
    const total = await repo.pendingCount();
    const pending = owner ? await repo.pendingCount(owner) : 0;
    setS({ online: navigator.onLine, readyAt: ready?.at ?? null, pending, lastOutcome: last?.outcome ?? null, otherAccount: total - pending });
  }, [userId]);

  useEffect(() => {
    load();
    const refresh = () => load();
    window.addEventListener("online", refresh);
    window.addEventListener("offline", refresh);
    window.addEventListener("vbp:offline-changed", refresh);
    return () => {
      window.removeEventListener("online", refresh);
      window.removeEventListener("offline", refresh);
      window.removeEventListener("vbp:offline-changed", refresh);
    };
  }, [load]);

  if (!s) return null;
  const st = computeStatus({
    online: s.online,
    offlineReadyAt: s.readyAt,
    preparing: s.online && !s.readyAt,
    pending: s.pending,
    lastOutcome: (s.lastOutcome as never) ?? null,
  });
  const connLabel = st.connection === "online" ? T("Online") : T("Offline");
  const readyLabel = st.ready === "ready" ? T("Offline ready") : st.ready === "preparing" ? T("Preparing offline…") : T("Not ready for offline");
  const syncLabel = st.sync === "pending" ? T("Pending sync: {n}", { n: s.pending }) : st.sync === "failed" ? T("Sync failed") : st.sync === "synced" ? T("Synced") : null;

  async function sync() {
    setBusy(true);
    await syncNow();
    setBusy(false);
    notifyOfflineChanged();
  }

  return (
    <div className="syncStatus" aria-live="polite">
      <div className="syncPills">
        <span className={`syncPill ${st.connection === "online" ? "ok" : "off"}`}>{connLabel}</span>
        <span className={`syncPill ${st.ready === "ready" ? "ok" : "off"}`}>{readyLabel}</span>
        {syncLabel && <span className={`syncPill ${st.sync === "failed" ? "fail" : st.sync === "pending" ? "pending" : "ok"}`}>{syncLabel}</span>}
      </div>
      {st.sync === "failed" && (
        <p className="small" style={{ color: "var(--danger)", margin: "6px 0 0" }}>
          {T("Some invoices didn't upload. They are still on this phone. Tap Sync now to try again.")}
        </p>
      )}
      {s.pending > 0 && s.online && (
        <button type="button" className="btn alt small" onClick={sync} disabled={busy} style={{ marginTop: 6 }}>
          {T("Sync now")}
        </button>
      )}
      {s.otherAccount > 0 && (
        <p className="small" style={{ margin: "6px 0 0" }}>
          {T("{n} invoice(s) from another account stay on this phone and won't upload here.", { n: s.otherAccount })}
        </p>
      )}
    </div>
  );
}
