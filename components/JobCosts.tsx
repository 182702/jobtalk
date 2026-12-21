"use client";

import { Icon } from "@/components/Icon";
import { useRouter } from "next/navigation";
import { CollapsibleCard } from "@/components/CollapsibleCard";
import { useState } from "react";
import { compressReceipt } from "@/lib/compress-receipt";
import { EXPENSE_KINDS, expenseCostCents, laborMissingCost, parseDollarsToCents, type ExpenseKind, type ProfitSummary } from "@/lib/job-costs";
import { formatCents } from "@/lib/money";
import { translator, type UiLang } from "@/lib/ui";

export type JobExpense = { id: string; kind: ExpenseKind; description: string; amount_cents: number; hours: number | null; hourly_cost_cents: number | null };
export type JobReceipt = { id: string; expense_id: string | null; bytes: number; mime: string };

const KIND_EN: Record<ExpenseKind, string> = {
  material: "Materials",
  labor: "Labor",
  subcontractor: "Subcontractor",
  fuel: "Fuel",
  equipment: "Equipment",
  other: "Other",
};

/** Private job costs for one invoice. Only the owner sees this panel; customer pages never receive it. */
export function JobCosts({
  invoiceId,
  lang,
  sent,
  isEstimate,
  subtotalCents,
  summary,
  expenses,
  receipts,
  laborRateSet,
}: {
  invoiceId: string;
  lang: UiLang;
  sent: boolean;
  isEstimate: boolean;
  subtotalCents: number;
  summary: ProfitSummary;
  expenses: JobExpense[];
  receipts: JobReceipt[];
  laborRateSet: boolean;
}) {
  const T = translator(lang);
  const kindLabel = (k: ExpenseKind) => T(KIND_EN[k]);
  const router = useRouter();
  const [msg, setMsg] = useState<{ ok?: string; err?: string }>({});
  const [busy, setBusy] = useState(false);
  const [kind, setKind] = useState<ExpenseKind>("material");
  const [description, setDescription] = useState("");
  const [amount, setAmount] = useState("");
  const [hours, setHours] = useState("");
  const [editId, setEditId] = useState<string | null>(null);
  const [previewId, setPreviewId] = useState<string | null>(null);
  const [receiptFor, setReceiptFor] = useState<string>("");

  if (isEstimate) {
    return (
      <section className="card" aria-labelledby="job-costs-h">
        <h2 id="job-costs-h">{T("Job costs (private)")}</h2>
        <p className="muted small" style={{ margin: 0 }}>
          {T("Costs and profit are tracked for jobs. Turn this estimate into an invoice to track them.")}
        </p>
      </section>
    );
  }

  function resetForm() {
    setKind("material");
    setDescription("");
    setAmount("");
    setHours("");
    setEditId(null);
  }

  function startEdit(e: JobExpense) {
    setMsg({});
    setEditId(e.id);
    setKind(e.kind);
    setDescription(e.description);
    setAmount(e.amount_cents ? (e.amount_cents / 100).toFixed(2) : "");
    setHours(e.hours ? String(e.hours) : "");
  }

  async function saveExpense() {
    setMsg({});
    const desc = description.trim();
    if (!desc) return setMsg({ err: T("Add a short description.") });
    const cents = amount.trim() === "" ? 0 : parseDollarsToCents(amount);
    if (cents === null) return setMsg({ err: T("Enter an amount like 35 or 35.50.") });
    const h = kind === "labor" && hours.trim() !== "" ? Number(hours) : null;
    if (h !== null && (!Number.isFinite(h) || h <= 0 || h > 1000)) return setMsg({ err: T("Enter hours between 0 and 1000.") });
    if (kind === "labor" && h === null && cents === 0) return setMsg({ err: T("Enter the labor amount or the hours.") });
    setBusy(true);
    try {
      const url = editId ? `/api/invoices/${invoiceId}/expenses/${editId}` : `/api/invoices/${invoiceId}/expenses`;
      const res = await fetch(url, {
        method: editId ? "PUT" : "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ kind, description: desc, amount_cents: cents, hours: h }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) return setMsg({ err: data.error || T("Couldn't save. Try again.") });
      resetForm();
      setMsg({ ok: T("Saved.") });
      router.refresh();
    } finally {
      setBusy(false);
    }
  }

  async function deleteExpense(e: JobExpense) {
    if (!window.confirm(T("Delete this cost? Its receipts are kept."))) return;
    setBusy(true);
    try {
      const res = await fetch(`/api/invoices/${invoiceId}/expenses/${e.id}`, { method: "DELETE" });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) return setMsg({ err: data.error || T("Couldn't delete. Try again.") });
      setMsg({ ok: T("Deleted.") });
      router.refresh();
    } finally {
      setBusy(false);
    }
  }

  async function uploadReceipt(file: File | undefined) {
    setMsg({});
    if (!file) return;
    setBusy(true);
    try {
      const blob = await compressReceipt(file).catch((err: Error) => {
        if (err.message === "too-large") throw new Error(T("Photo is too large even after shrinking. Try a closer photo."));
        if (err.message === "not-image") throw new Error(T("Use a JPG, PNG or WebP photo."));
        throw new Error(T("Couldn't read this photo. Try a JPG or PNG."));
      });
      const form = new FormData();
      form.append("file", new File([blob], "receipt.jpg", { type: "image/jpeg" }));
      if (receiptFor) form.append("expense_id", receiptFor);
      const res = await fetch(`/api/invoices/${invoiceId}/receipts`, { method: "POST", body: form });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) return setMsg({ err: data.error || T("Couldn't upload the photo. Try again.") });
      setMsg({ ok: T("Receipt saved. Only you can see it.") });
      router.refresh();
    } catch (err) {
      setMsg({ err: err instanceof Error ? err.message : T("Couldn't upload the photo. Try again.") });
    } finally {
      setBusy(false);
    }
  }

  async function deleteReceipt(id: string) {
    if (!window.confirm(T("Delete this receipt photo for good? This can't be undone."))) return;
    setBusy(true);
    try {
      const res = await fetch(`/api/invoices/${invoiceId}/receipts/${id}`, { method: "DELETE" });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) return setMsg({ err: data.error || T("Couldn't delete. Try again.") });
      setPreviewId(null);
      setMsg({ ok: T("Receipt deleted.") });
      router.refresh();
    } finally {
      setBusy(false);
    }
  }

  const money = (c: number) => formatCents(c);
  const reasons = summary.incomplete_reasons;

  return (
    <section className="card" aria-labelledby="job-costs-h">
      <h2 id="job-costs-h">{T("Job costs (private)")}</h2>
      <p className="muted small" style={{ marginTop: 0 }}>{T("Only you see this. Customers never see costs or profit.")}</p>

      {summary.alerts.includes("loss_before_send") && (
        <div className="err" role="alert"><strong>{T("Red alert:")}</strong> {T("Recorded costs are higher than this invoice before tax. Review the price or costs before you send.")}</div>
      )}
      {summary.alerts.includes("loss_after_send") && (
        <div className="err" role="alert"><strong>{T("Red alert:")}</strong> {T("Recorded costs are higher than this invoice before tax. This invoice was already sent.")}</div>
      )}

      <div className="stats" style={{ marginTop: 8 }}>
        <div className="stat"><span className="muted small">{T("Invoice before tax")}</span><b>{money(subtotalCents)}</b></div>
        <div className="stat"><span className="muted small">{T("Recorded costs")}</span><b>{money(summary.cost_cents)}</b></div>
        {summary.status === "ok" || (summary.status === "loss" && summary.incomplete_reasons.length === 0) ? (
          <div className="stat" style={{ gridColumn: "1 / -1" }}>
            <span className="muted small">{T("Profit")}</span>
            <b style={{ fontSize: 30, color: (summary.profit_cents ?? 0) < 0 ? "var(--danger)" : undefined }}>{money(summary.profit_cents ?? 0)}</b>
            {summary.margin_percent !== null && (
              <span className="small" style={{ display: "block", marginTop: 4, fontWeight: 700, color: (summary.profit_cents ?? 0) < 0 ? "var(--danger)" : "var(--ok)" }}>
                {T("Margin")}: {summary.margin_percent}%
              </span>
            )}
          </div>
        ) : (
          <div className="stat" style={{ gridColumn: "1 / -1" }}>
            <span className="muted small">{T("Profit")}</span>
            <b style={{ fontSize: 20 }}>{summary.status === "no_costs" ? T("Add costs to see profit") : T("Unconfirmed")}</b>
          </div>
        )}
      </div>

      {summary.status === "incomplete" && (
        <div className="warn" role="status">
          <strong>{T("Some costs are missing, so profit is not confirmed.")}</strong>
          {reasons.includes("labor_missing_cost") && (
            <div>{laborRateSet
              ? T("A labor entry has hours but no cost. Edit it to use your current labor cost.")
              : T("A labor entry has hours but no cost. Set your labor cost in Settings, then edit the entry.")}</div>
          )}
        </div>
      )}
      {summary.status === "no_costs" && (
        <p className="muted small" style={{ marginTop: 0 }}>{T("No costs recorded yet.")}</p>
      )}

      <h3 style={{ margin: "14px 0 6px" }}>{T("Costs")}</h3>
      {expenses.length === 0 && <p className="muted small">{T("Nothing added yet.")}</p>}
      <ul className="list" style={{ listStyle: "none", padding: 0, margin: 0 }}>
        {expenses.map((e) => {
          // Same rule as the totals: hourly labor with a private rate is priced, not missing.
          const missing = laborMissingCost(e);
          const shownCents = expenseCostCents(e) ?? e.amount_cents;
          return (
            <li key={e.id} className="item costRow">
              <div className="costMain">
                <div>{e.description} <span className="pill">{kindLabel(e.kind)}</span></div>
                {e.hours ? <div className="muted small">{e.hours} {T("hours")}</div> : null}
              </div>
              <div className="costSide">
                {missing ? <div className="warn">{T("Missing cost")}</div> : <div className="jobAmt">{money(shownCents)}</div>}
                <div style={{ display: "flex", gap: 6, justifyContent: "flex-end", marginTop: 4 }}>
                  <button type="button" className="alt small" onClick={() => startEdit(e)} disabled={busy}>{T("Edit")}</button>
                  <button type="button" className="alt small" onClick={() => deleteExpense(e)} disabled={busy}>{T("Delete")}</button>
                </div>
              </div>
            </li>
          );
        })}
      </ul>

      <h3 style={{ margin: "14px 0 6px" }}>{editId ? T("Edit cost") : T("Add a cost")}</h3>
      <div className="field">
        <label htmlFor="cost-kind">{T("Type")}</label>
        <select id="cost-kind" value={kind} onChange={(e) => setKind(e.target.value as ExpenseKind)}>
          {EXPENSE_KINDS.map((k) => <option key={k} value={k}>{kindLabel(k)}</option>)}
        </select>
      </div>
      <div className="field">
        <label htmlFor="cost-desc">{T("Description")}</label>
        <input id="cost-desc" maxLength={200} value={description} onChange={(e) => setDescription(e.target.value)} />
      </div>
      <div className="field">
        <label htmlFor="cost-amount">{T("Amount")}</label>
        <input id="cost-amount" inputMode="decimal" placeholder="0.00" value={amount} onChange={(e) => setAmount(e.target.value)} />
      </div>
      {kind === "labor" && (
        <div className="field">
          <label htmlFor="cost-hours">{T("Hours (uses your private labor cost)")}</label>
          <input id="cost-hours" inputMode="decimal" placeholder="0" value={hours} onChange={(e) => setHours(e.target.value)} />
          {!laborRateSet && <p className="muted small">{T("Set your labor cost in Settings to cost hours automatically.")}</p>}
        </div>
      )}
      <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
        <button type="button" onClick={saveExpense} disabled={busy}>{editId ? T("Save changes") : T("Add cost")}</button>
        {editId && <button type="button" className="alt" onClick={resetForm} disabled={busy}>{T("Cancel")}</button>}
      </div>
      {msg.err && <div className="err">{msg.err}</div>}
      {msg.ok && <div className="okmsg">{msg.ok}</div>}

      <CollapsibleCard nested defaultOpen={false} title={T("Receipt photos")} chip={receipts.length ? String(receipts.length) : T("None yet")}>
      <p className="muted small" style={{ marginTop: 0 }}>{T("Private. Photos are shrunk to 2 MB or less. They stay until you delete them. Deleting an invoice is blocked while receipts exist.")}</p>
      <div className="field">
        <label htmlFor="receipt-for">{T("Attach to cost (optional)")}</label>
        <select id="receipt-for" value={receiptFor} onChange={(e) => setReceiptFor(e.target.value)}>
          <option value="">{T("No cost")}</option>
          {expenses.map((e) => <option key={e.id} value={e.id}>{e.description}</option>)}
        </select>
      </div>
      <div className="receiptActions">
        <label className="btn camBtn">
          <Icon name="camera" size={20} />
          {T("Take photo")}
          <input className="fileHidden" type="file" accept="image/*" capture="environment" disabled={busy} onChange={(e) => { uploadReceipt(e.target.files?.[0]); e.target.value = ""; }} />
        </label>
        <label className="btn alt camBtn">
          {T("Choose from photos")}
          <input className="fileHidden" type="file" accept="image/*" disabled={busy} onChange={(e) => { uploadReceipt(e.target.files?.[0]); e.target.value = ""; }} />
        </label>
      </div>
      {receipts.length === 0 && <p className="muted small">{T("No receipt photos yet.")}</p>}
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(120px, 1fr))", gap: 8, marginTop: 8 }}>
        {receipts.map((r) => (
          <div key={r.id}>
            <button type="button" onClick={() => setPreviewId(r.id)} aria-label={T("View receipt photo")} style={{ padding: 0, width: "100%", background: "none", border: 0 }}>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={`/api/invoices/${invoiceId}/receipts/${r.id}`} alt={T("Receipt photo")} loading="lazy" style={{ width: "100%", height: 110, objectFit: "cover", borderRadius: 8 }} />
            </button>
            <button type="button" className="alt small" style={{ width: "100%", marginTop: 4 }} onClick={() => deleteReceipt(r.id)} disabled={busy}>{T("Delete photo")}</button>
          </div>
        ))}
      </div>
      </CollapsibleCard>
      {previewId && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={T("Receipt photo")}
          onClick={() => setPreviewId(null)}
          style={{ position: "fixed", inset: 0, zIndex: 1000, background: "rgba(0,0,0,0.88)", display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", padding: 16 }}
        >
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={`/api/invoices/${invoiceId}/receipts/${previewId}`} alt={T("Receipt photo")} style={{ maxWidth: "100%", maxHeight: "80vh", borderRadius: 8, objectFit: "contain" }} onClick={(e) => e.stopPropagation()} />
          <button type="button" className="alt" onClick={() => setPreviewId(null)} style={{ marginTop: 14, minWidth: 140 }}>{T("Close")}</button>
        </div>
      )}
    </section>
  );
}
