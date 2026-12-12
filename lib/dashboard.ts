// Dashboard money figures, built only from the contractor's own invoices and payments.
import { customerKey } from "@/lib/customers";
import { balanceCents } from "@/lib/payments";

export type DashInvoice = {
  id: string;
  customer_name: string;
  customer_email?: string;
  issued_on: string; // YYYY-MM-DD
  status: "paid" | "unpaid";
  total_cents: number;
  paid_at?: string | null;
  doc_type?: "invoice" | "estimate";
  invoice_payments?: { amount_cents: number; paid_on?: string }[];
};

const isEstimate = (i: DashInvoice) => i.doc_type === "estimate";

/** "2026-12" for a date, in local server time. */
export function monthKey(d: Date = new Date()): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
}

/**
 * Money received in a month. Each recorded payment counts on the day it was paid. An invoice
 * marked paid also counts whatever part of its total wasn't recorded as a payment, on the day
 * it was marked paid, so the number matches what was really collected.
 */
export function collectedIn(invoices: DashInvoice[], month: string): number {
  let sum = 0;
  for (const i of invoices) {
    if (isEstimate(i)) continue;
    const pays = i.invoice_payments ?? [];
    for (const p of pays) if (p.paid_on?.startsWith(month)) sum += p.amount_cents;
    if (i.status === "paid" && i.paid_at && monthKey(new Date(i.paid_at)) === month) {
      const recorded = pays.reduce((s, p) => s + p.amount_cents, 0);
      sum += Math.max(0, i.total_cents - recorded);
    }
  }
  return sum;
}

/** Total of invoices dated in a month (what was billed, paid or not). */
export function invoicedIn(invoices: DashInvoice[], month: string): number {
  return invoices.filter((i) => !isEstimate(i) && i.issued_on.startsWith(month)).reduce((s, i) => s + i.total_cents, 0);
}

export function owedOn(i: DashInvoice): number {
  return isEstimate(i) ? 0 : balanceCents({ status: i.status, total_cents: i.total_cents, payments: i.invoice_payments });
}

export type CustomerSummary = {
  name: string;
  email: string;
  jobs: number;
  billedCents: number;
  owedCents: number;
  lastJob: string; // YYYY-MM-DD
  lastInvoiceId: string;
};

/** One row per customer (matched by name), busiest first by most recent job. */
export function summarizeCustomers(invoices: DashInvoice[]): CustomerSummary[] {
  const map = new Map<string, CustomerSummary>();
  for (const i of invoices) {
    const name = i.customer_name?.trim();
    if (!name) continue;
    const key = customerKey(name);
    let c = map.get(key);
    if (!c) {
      c = { name, email: "", jobs: 0, billedCents: 0, owedCents: 0, lastJob: i.issued_on, lastInvoiceId: i.id };
      map.set(key, c);
    }
    if (!isEstimate(i)) {
      c.jobs++;
      c.billedCents += i.total_cents;
      c.owedCents += owedOn(i);
    }
    if (i.issued_on >= c.lastJob) {
      c.lastJob = i.issued_on;
      c.lastInvoiceId = i.id;
      if (i.customer_email) c.email = i.customer_email;
    }
    if (!c.email && i.customer_email) c.email = i.customer_email;
  }
  return [...map.values()].sort((a, b) => b.lastJob.localeCompare(a.lastJob));
}
