import "server-only";
import { z } from "zod";
import { EXPENSE_KINDS, summarizeJob, type CostExpense, type ProfitSummary } from "@/lib/job-costs";
import type { createClient } from "@/lib/supabase/server";

export const MAX_RECEIPT_BYTES = 2 * 1024 * 1024;
export const RECEIPT_MIME = ["image/jpeg", "image/png", "image/webp"] as const;

export const settingsBody = z.object({
  labor_hourly_cost_cents: z.number().int().min(0).max(100_000_000).nullable(),
});

export const expenseBody = z.object({
  kind: z.enum(EXPENSE_KINDS),
  description: z.string().trim().min(1).max(200),
  amount_cents: z.number().int().min(0).max(100_000_000),
  hours: z.number().positive().max(1000).nullable().optional(),
});

export type Supabase = Awaited<ReturnType<typeof createClient>>;

/** Loads everything the job-cost screens need, through the owner's session (RLS). */
export async function loadJobCosts(supabase: Supabase, invoiceId: string) {
  const [{ data: expenses }, { data: receipts }, { data: settings }] = await Promise.all([
    supabase.from("job_expenses").select("*").eq("invoice_id", invoiceId).order("created_at", { ascending: true }),
    supabase.from("job_receipts").select("id, expense_id, bytes, mime, created_at").eq("invoice_id", invoiceId).order("created_at", { ascending: true }),
    supabase.from("contractor_cost_settings").select("labor_hourly_cost_cents").maybeSingle(),
  ]);
  return {
    expenses: (expenses ?? []) as Row[],
    receipts: (receipts ?? []) as ReceiptRow[],
    laborHourlyCents: settings?.labor_hourly_cost_cents ?? null,
  };
}

export type Row = {
  id: string;
  kind: CostExpense["kind"];
  description: string;
  amount_cents: number;
  hours: number | null;
  hourly_cost_cents: number | null;
  created_at: string;
};
export type ReceiptRow = { id: string; expense_id: string | null; bytes: number; mime: string; created_at: string };

/**
 * Turns a submitted expense into stored values. Labor uses the contractor's private hourly cost
 * at the moment it is saved, and that rate is stored with the row so later rate changes never
 * alter it. Without a rate, labor stays at $0 with its hours, which the app shows as incomplete.
 * Customer billing rates are never used.
 */
export function resolveExpense(
  body: z.infer<typeof expenseBody>,
  laborRateCents: number | null,
  existing?: Row,
): { kind: CostExpense["kind"]; description: string; amount_cents: number; hours: number | null; hourly_cost_cents: number | null } {
  if (body.kind !== "labor") {
    return { kind: body.kind, description: body.description, amount_cents: body.amount_cents, hours: null, hourly_cost_cents: null };
  }
  const hours = body.hours ?? null;
  if (!hours) {
    return { kind: "labor", description: body.description, amount_cents: body.amount_cents, hours: null, hourly_cost_cents: null };
  }
  // Same hours as before: keep the stored rate and amount exactly as they were.
  if (existing && existing.kind === "labor" && existing.hours === hours && existing.hourly_cost_cents !== null) {
    return { kind: "labor", description: body.description, amount_cents: existing.amount_cents, hours, hourly_cost_cents: existing.hourly_cost_cents };
  }
  if (body.amount_cents > 0) {
    return { kind: "labor", description: body.description, amount_cents: body.amount_cents, hours, hourly_cost_cents: null };
  }
  if (laborRateCents && laborRateCents > 0) {
    return { kind: "labor", description: body.description, amount_cents: Math.round(hours * laborRateCents), hours, hourly_cost_cents: laborRateCents };
  }
  return { kind: "labor", description: body.description, amount_cents: 0, hours, hourly_cost_cents: null };
}

export function summaryFor(invoice: { doc_type?: string | null; subtotal_cents: number; sent_at: string | null }, expenses: Row[]): ProfitSummary {
  return summarizeJob({
    docType: invoice.doc_type === "estimate" ? "estimate" : "invoice",
    subtotalCents: invoice.subtotal_cents,
    expenses: expenses.map((e) => ({ kind: e.kind, amount_cents: e.amount_cents, hours: e.hours, hourly_cost_cents: e.hourly_cost_cents })),
    sent: !!invoice.sent_at,
  });
}
