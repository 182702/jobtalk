"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { InvoiceEditor } from "@/components/InvoiceEditor";
import { InvoiceView } from "@/components/InvoiceView";
import { LocalTime } from "@/components/LocalTime";
import { PaymentsCard } from "@/components/PaymentsCard";
import { CollapsibleCard } from "@/components/CollapsibleCard";
import { QrSheet } from "@/components/QrSheet";
import { invoiceLang } from "@/lib/i18n";
import { businessName, isEstimate, missingPriceCount } from "@/lib/invoice";
import { MAX_REMINDERS, nextReminderAt } from "@/lib/reminders";
import type { Draft, InvoiceWithItems, Profile, SignatureKind } from "@/lib/types";
import { translator, type UiLang } from "@/lib/ui";

export function InvoiceActions({
  invoice,
  profile,
  link,
  text,
  uiLang,
  canPay = false,
}: {
  invoice: InvoiceWithItems;
  profile: Profile;
  link: string;
  text: string;
  uiLang: UiLang;
  canPay?: boolean;
}) {
  const T = translator(uiLang);
  const router = useRouter();
  const [editing, setEditing] = useState(false);
  const [showQr, setShowQr] = useState(false);
  const signatures = invoice.signatures ?? [];
  const signed = (k: SignatureKind) => signatures.some((s) => s.kind === k);
  const [busy, setBusy] = useState("");
  const [msg, setMsg] = useState<{ ok?: string; err?: string }>({});
  const missing = missingPriceCount(invoice.line_items);
  const est = isEstimate(invoice);

  async function call(name: string, url: string, init: RequestInit) {
    setBusy(name);
    setMsg({});
    try {
      const res = await fetch(url, { headers: { "Content-Type": "application/json" }, ...init });
      const data = await res.json().catch(() => ({}));
      return { res, data };
    } finally {
      setBusy("");
    }
  }

  async function togglePaid() {
    const status = invoice.status === "paid" ? "unpaid" : "paid";
    const { res, data } = await call("paid", `/api/invoices/${invoice.id}`, { method: "PATCH", body: JSON.stringify({ status }) });
    if (!res.ok) return setMsg({ err: data.error || T("Something went wrong. Try again.") });
    router.refresh();
  }

  async function convertToInvoice() {
    if (!window.confirm(T("Turn this estimate into an invoice? It keeps the same number and lines, and is dated today."))) return;
    const d = new Date();
    const today = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
    const { res, data } = await call("convert", `/api/invoices/${invoice.id}`, { method: "PATCH", body: JSON.stringify({ convert: "invoice", issued_on: today }) });
    if (!res.ok) return setMsg({ err: data.error || T("Something went wrong. Try again.") });
    setMsg({ ok: T("It's an invoice now. Email it to your customer when the job is done.") });
    router.refresh();
  }

  async function toggleReminders() {
    const { res, data } = await call("remind", `/api/invoices/${invoice.id}`, { method: "PATCH", body: JSON.stringify({ reminders_off: !invoice.reminders_off }) });
    if (!res.ok) return setMsg({ err: data.error || T("Something went wrong. Try again.") });
    router.refresh();
  }

  async function send() {
    if (!invoice.customer_email) {
      startEdit();
      return setMsg({ err: T("Add the customer's email, save, then send.") });
    }
    let confirmMissingPrices = false;
    if (missing > 0) {
      confirmMissingPrices = window.confirm(
        missing === 1
          ? T("1 line has no price, so the total isn't final yet. Your customer will see $0.00 for it. Send anyway?")
          : T("{n} lines have no price, so the total isn't final yet. Your customer will see $0.00 for them. Send anyway?", { n: missing }),
      );
      if (!confirmMissingPrices) return;
    }
    const { res, data } = await call("send", `/api/invoices/${invoice.id}/send`, { method: "POST", body: JSON.stringify({ confirmMissingPrices }) });
    if (!res.ok) return setMsg({ err: data.error || T("Something went wrong. Try again.") });
    setMsg({ ok: data.simulated ? T("Email simulated (preview): nothing was sent.") : T("Sent to {email}.", { email: invoice.customer_email }) });
    router.refresh();
  }

  async function copy(value: string, done: string) {
    try {
      await navigator.clipboard.writeText(value);
      setMsg({ ok: done });
    } catch {
      setMsg({ err: T("Copy is blocked in this browser.") });
    }
  }

  async function remove() {
    if (!window.confirm(est ? T("Delete this estimate? This can't be undone.") : T("Delete this invoice? This can't be undone."))) return;
    const { res, data } = await call("delete", `/api/invoices/${invoice.id}`, { method: "DELETE" });
    if (!res.ok) return setMsg({ err: data.error || T("Something went wrong. Try again.") });
    router.push("/invoices");
    router.refresh();
  }

  function startEdit() {
    if (signatures.length && !window.confirm(T("Editing will remove your customer's signatures. They'll need to sign again. Continue?"))) return;
    setEditing(true);
  }

  async function startSigning(k: SignatureKind) {
    setMsg({});
    if (missing > 0) return setMsg({ err: T("Add all prices before your customer signs.") });
    // The server locks this account to the invoice's signing page before the customer sees it.
    const res = await fetch("/api/signing/start", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ invoiceId: invoice.id, kind: k }),
    });
    if (!res.ok) return setMsg({ err: T("Couldn't start signing. Try again.") });
    router.push(`/invoices/${invoice.id}/sign`);
  }

  async function removeSignature(k: SignatureKind) {
    if (!window.confirm(T("Remove this signature?"))) return;
    const { res, data } = await call("unsign", `/api/invoices/${invoice.id}/signatures?kind=${k}`, { method: "DELETE" });
    if (!res.ok) return setMsg({ err: data.error || T("Something went wrong. Try again.") });
    router.refresh();
  }

  async function save(d: Draft) {
    const res = await fetch(`/api/invoices/${invoice.id}`, { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(d) });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) return data.error || T("Couldn't save.");
    setEditing(false);
    setMsg({ ok: T("Saved.") });
    router.refresh();
  }

  if (showQr) {
    return (
      <QrSheet
        invoice={invoice}
        link={link}
        canPay={canPay}
        business={businessName(profile, "")}
        closeLabel={T("Close")}
        onClose={() => setShowQr(false)}
      />
    );
  }

  if (editing) {
    return (
      <>
        {msg.err && <div className="warn">{msg.err}</div>}
        <InvoiceEditor
          initial={{ ...invoice, language: invoiceLang(invoice.language), items: invoice.line_items }}
          saveLabel={T("Save changes")}
          uiLang={uiLang}
          onSave={save}
          onCancel={() => {
            setEditing(false);
            setMsg({});
          }}
        />
      </>
    );
  }

  return (
    <>
      {missing > 0 && (
        <div className="warn noprint">
          ⚠ {missing === 1 ? T("1 line has no price.") : T("{n} lines have no price.", { n: missing })}{" "}
          <a href="#" onClick={(e) => (e.preventDefault(), startEdit())}>
            {T("Fix it before sending.")}
          </a>
        </div>
      )}
      <div className="card noprint">
        <div className="btns" style={{ marginTop: 0 }}>
          <button type="button" onClick={send} disabled={!!busy}>
            {busy === "send" ? T("Sending…") : invoice.sent_at ? T("Send again") : est ? T("Email estimate") : T("Email to customer")}
          </button>
          {est ? (
            <button type="button" className="alt" onClick={convertToInvoice} disabled={!!busy}>
              {busy === "convert" ? T("One moment…") : T("Turn into invoice")}
            </button>
          ) : (
            <button type="button" className="alt" onClick={togglePaid} disabled={!!busy}>
              {invoice.status === "paid" ? T("Paid ✓ (undo)") : T("Mark paid")}
            </button>
          )}
        </div>
        <div className="btns">
          <button type="button" className="alt small" onClick={() => copy(text, est ? T("Estimate text copied.") : T("Invoice text copied."))}>{T("Copy text")}</button>
          <button type="button" className="alt small" onClick={() => copy(link, T("Link copied."))}>{T("Copy link")}</button>
          <button type="button" className="alt small" onClick={() => setShowQr(true)}>
            {canPay ? T("QR to pay") : T("QR code")}
          </button>
          <a className="btn alt small" href={`/api/invoices/${invoice.id}/pdf`} target="_blank" rel="noopener">PDF</a>
          <button type="button" className="alt small" onClick={startEdit}>{T("Edit")}</button>
        </div>
        {invoice.sent_at && <p className="muted small" style={{ marginBottom: 0 }}>{T("Last sent")} <LocalTime iso={invoice.sent_at} lang={uiLang} /></p>}
        {invoice.view_count !== undefined &&
          (invoice.last_viewed_at ? (
            <p className="small viewedLine" style={{ marginBottom: 0 }}>
              👀 {T("Customer opened it")} <LocalTime iso={invoice.last_viewed_at} lang={uiLang} />
              {(invoice.view_count ?? 0) > 1 && <span className="muted"> · {T("{n} times", { n: invoice.view_count ?? 0 })}</span>}
            </p>
          ) : (
            invoice.sent_at && <p className="muted small" style={{ marginBottom: 0 }}>{T("Not opened yet")}</p>
          ))}
        {invoice.sent_at && !est && invoice.status === "unpaid" && invoice.reminders_sent !== undefined && (
          <div className="remindLine">
            {!profile.reminders_enabled ? (
              <span className="muted">
                {T("Payment reminders are off.")} <a href="/settings">{T("Turn them on in Settings")}</a>
              </span>
            ) : invoice.reminders_off ? (
              <>
                <span className="muted">{T("Reminders stopped for this invoice.")}</span>
                <button type="button" className="alt small" onClick={toggleReminders} disabled={!!busy}>
                  {T("Restart reminders")}
                </button>
              </>
            ) : (
              <>
                <span className="muted">
                  {T("Reminders sent: {n} of {max}.", { n: invoice.reminders_sent ?? 0, max: MAX_REMINDERS })}{" "}
                  {missing > 0 ? (
                    T("Paused until every price is filled in.")
                  ) : nextReminderAt(invoice.sent_at, invoice.reminders_sent ?? 0) ? (
                    <>
                      {T("Next:")} <LocalTime iso={nextReminderAt(invoice.sent_at, invoice.reminders_sent ?? 0)!.toISOString()} dateOnly lang={uiLang} />
                    </>
                  ) : null}
                </span>
                {(invoice.reminders_sent ?? 0) < MAX_REMINDERS && (
                  <button type="button" className="alt small" onClick={toggleReminders} disabled={!!busy}>
                    {T("Stop reminders")}
                  </button>
                )}
              </>
            )}
          </div>
        )}
        {msg.err && <div className="err" role="alert">{msg.err}</div>}
        {msg.ok && <div className="okmsg">{msg.ok}</div>}
      </div>
      {invoice.payments !== undefined && !est && missing === 0 && <PaymentsCard invoice={invoice} uiLang={uiLang} />}
      <CollapsibleCard
        title={T("Customer signature")}
        chip={signed("approve") && signed("complete") ? T("Approved and complete") : signed("approve") ? T("Approved") : signed("complete") ? T("Work complete") : T("Not signed")}
        defaultOpen={false}
        className="noprint"
      >
        <p className="muted small" style={{ marginTop: 0 }}>
          {T("Hand your phone to the customer: before the job to approve the price, after the job to confirm the work is done.")}
        </p>
        <div className="sigActions">
          {(est ? (["approve"] as const) : (["approve", "complete"] as const)).map((k) =>
            signed(k) ? (
              <div key={k} className="sigDone">
                <span>{k === "approve" ? T("Approved ✓") : T("Work complete ✓")}</span>
                <button type="button" className="alt small" onClick={() => removeSignature(k)} disabled={!!busy}>
                  {T("Remove")}
                </button>
              </div>
            ) : (
              <button key={k} type="button" className="alt" onClick={() => startSigning(k)} disabled={!!busy}>
                {k === "approve" ? T("✍️ Approve (before the job)") : T("✍️ Work complete (after the job)")}
              </button>
            ),
          )}
        </div>
      </CollapsibleCard>
      <InvoiceView invoice={invoice} profile={profile} holdTotal uiLang={uiLang} />
      {invoice.original_note && (
        <details className="card noprint">
          <summary className="muted">{T("Original job note")}</summary>
          <p className="pre">{invoice.original_note}</p>
        </details>
      )}
      <button type="button" className="danger noprint" style={{ width: "100%" }} onClick={remove} disabled={!!busy}>
        {est ? T("Delete estimate") : T("Delete invoice")}
      </button>
    </>
  );
}
