// Job costs. Each invoice is treated as one job. Pure functions only, no I/O.
// Rules (from owner): profit = invoice subtotal before tax minus recorded expenses.
// Never guess a cost. Never use the customer billing rate as a labor cost.
// Estimates are never profit-tracked.

export const EXPENSE_KINDS = [
  "material",
  "labor",
  "subcontractor",
  "fuel",
  "equipment",
  "other",
] as const;
export type ExpenseKind = (typeof EXPENSE_KINDS)[number];

export type CostExpense = {
  kind: ExpenseKind;
  amount_cents: number;
  hours?: number | null;
  hourly_cost_cents?: number | null;
};

export type CostStatus =
  | "estimate" // not a job; no profit shown
  | "no_costs" // nothing recorded yet
  | "loss" // costs are higher than the invoice subtotal (red)
  | "incomplete" // some cost is missing and cannot be guessed (warning)
  | "ok";

export type ProfitSummary = {
  status: CostStatus;
  revenue_cents: number;
  cost_cents: number;
  profit_cents: number | null;
  margin_percent: number | null; // profit / revenue * 100, one decimal
  incomplete_reasons: ("labor_missing_cost" | "no_expenses")[];
  alerts: ("loss_before_send" | "loss_after_send")[];
};

export type ProfitInput = {
  docType: "invoice" | "estimate";
  subtotalCents: number;
  expenses: CostExpense[];
  sent: boolean;
};

/** Cost of one expense. Labor = recorded amount, or hours x private hourly cost if amount is 0. */
export function expenseCostCents(e: CostExpense): number | null {
  if (e.amount_cents > 0) return e.amount_cents;
  if (e.kind === "labor" && e.hours && e.hours > 0 && e.hourly_cost_cents && e.hourly_cost_cents > 0) {
    return Math.round(e.hours * e.hourly_cost_cents);
  }
  return e.amount_cents === 0 && e.kind !== "labor" ? 0 : null;
}

/** Labor is incomplete when hours are recorded but there is no amount and no private hourly cost. */
export function laborMissingCost(e: CostExpense): boolean {
  return e.kind === "labor" && e.amount_cents === 0 && !!e.hours && e.hours > 0 &&
    !(e.hourly_cost_cents && e.hourly_cost_cents > 0);
}

export function summarizeJob(input: ProfitInput): ProfitSummary {
  if (input.docType === "estimate") {
    return {
      status: "estimate",
      revenue_cents: 0,
      cost_cents: 0,
      profit_cents: null,
      margin_percent: null,
      incomplete_reasons: [],
      alerts: [],
    };
  }

  const revenue = Math.max(0, Math.round(input.subtotalCents));
  const reasons: ProfitSummary["incomplete_reasons"] = [];
  let cost = 0;
  for (const e of input.expenses) {
    const c = expenseCostCents(e);
    if (c === null) {
      // Only labor can have an unknown cost. Never treat it as zero: the job is incomplete.
      reasons.push("labor_missing_cost");
      continue;
    }
    cost += c;
  }
  if (input.expenses.length === 0) reasons.push("no_expenses");
  const uniqueReasons = [...new Set(reasons)];

  const profit = revenue - cost;
  const margin = revenue > 0 ? Math.round((profit / revenue) * 1000) / 10 : null;

  let status: CostStatus;
  if (input.expenses.length === 0) status = "no_costs";
  else if (profit < 0) status = "loss";
  else if (uniqueReasons.length > 0) status = "incomplete";
  else status = "ok";

  const alerts: ProfitSummary["alerts"] = [];
  if (profit < 0) alerts.push(input.sent ? "loss_after_send" : "loss_before_send");

  return {
    status,
    revenue_cents: revenue,
    cost_cents: cost,
    profit_cents: profit,
    margin_percent: margin,
    incomplete_reasons: uniqueReasons,
    alerts,
  };
}

/** Parses a typed money amount ("12.50") into cents. Returns null when invalid. */
export function parseDollarsToCents(text: string): number | null {
  const t = text.trim();
  if (!/^\d{1,9}(\.\d{1,2})?$/.test(t)) return null;
  return Math.round(Number(t) * 100);
}
