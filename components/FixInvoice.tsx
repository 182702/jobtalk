"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { InvoiceEditor } from "@/components/InvoiceEditor";
import { notifyOfflineChanged, offlineRepo } from "@/lib/offline/idb";
import type { QueueItem } from "@/lib/offline/repo";
import { syncNow } from "@/lib/offline/run";
import { signedInAccount } from "@/lib/offline/sync";
import type { Draft } from "@/lib/types";
import { translator, type UiLang } from "@/lib/ui";

type State =
  | { kind: "loading" }
  | { kind: "missing" }
  | { kind: "signin" }
  | { kind: "other-account" }
  | { kind: "ready"; item: QueueItem };

/**
 * Lets the user correct an invoice the server rejected as invalid, then resubmit it.
 * Only the account that wrote the draft can edit it, and only while signed in and online.
 * Saving creates a NEW queued draft with a NEW request key (the content changed), and the
 * rejected draft is removed only after the new one is stored on the phone.
 */
export function FixInvoice({ id, uiLang }: { id: string; uiLang: UiLang }) {
  const T = translator(uiLang);
  const router = useRouter();
  const [state, setState] = useState<State>({ kind: "loading" });

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const item = (await offlineRepo().listQueue()).find((i) => i.id === id);
      if (cancelled) return;
      if (!item || item.status !== "invalid") return setState({ kind: "missing" });
      const account = await signedInAccount(fetch, () => navigator.onLine);
      if (cancelled) return;
      if (account === null || account === "unknown") return setState({ kind: "signin" });
      if (account.userId !== item.owner) return setState({ kind: "other-account" });
      setState({ kind: "ready", item });
    })().catch(() => {
      if (!cancelled) setState({ kind: "missing" });
    });
    return () => {
      cancelled = true;
    };
  }, [id]);

  async function save(draft: Draft): Promise<string | void> {
    if (state.kind !== "ready") return;
    const { item } = state;
    const repo = offlineRepo();
    try {
      await repo.enqueue(item.owner, draft);
    } catch {
      return T("This phone can't store the invoice. Connect to the internet and try again.");
    }
    // Only after the corrected draft is stored: remove the rejected one. If this fails, both
    // remain and nothing is lost; the user can remove the rejected one.
    await repo.removeItem(item.id).catch(() => undefined);
    notifyOfflineChanged();
    if (typeof navigator !== "undefined" && navigator.onLine) await syncNow();
    router.push("/offline");
  }

  if (state.kind === "loading") return <p className="muted">{T("Loading…")}</p>;
  if (state.kind === "missing")
    return (
      <div className="card">
        <p>{T("This invoice is no longer waiting to be fixed.")}</p>
        <Link href="/offline" className="btn alt">{T("Back to offline invoices")}</Link>
      </div>
    );
  if (state.kind === "signin")
    return (
      <div className="card">
        <p>{T("Connect to the internet and sign in to the account that made this invoice, then fix it here.")}</p>
        <Link href="/offline" className="btn alt">{T("Back to offline invoices")}</Link>
      </div>
    );
  if (state.kind === "other-account")
    return (
      <div className="card">
        <p>{T("This invoice belongs to another account. Sign in to that account to fix it.")}</p>
        <Link href="/offline" className="btn alt">{T("Back to offline invoices")}</Link>
      </div>
    );

  return (
    <>
      <p className="small" role="status">
        {T("The server couldn't accept this invoice. Check each field, then save again. Your other invoices are not affected.")}
      </p>
      <InvoiceEditor
        initial={state.item.draft}
        saveLabel={T("Save and upload")}
        onSave={save}
        onCancel={() => router.push("/offline")}
        uiLang={uiLang}
      />
    </>
  );
}
