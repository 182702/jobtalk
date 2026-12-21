import { describe, expect, it } from "vitest";
import { expenseCostCents, parseDollarsToCents, summarizeJob } from "@/lib/job-costs";

const base = { docType: "invoice" as const, subtotalCents: 100000, sent: false };

describe("summarizeJob", () => {
  it("estimates never show profit", () => {
    const s = summarizeJob({ ...base, docType: "estimate", expenses: [{ kind: "material", amount_cents: 999999 }] });
    expect(s.status).toBe("estimate");
    expect(s.profit_cents).toBeNull();
    expect(s.alerts).toEqual([]);
  });

  it("profit is subtotal before tax minus expenses", () => {
    const s = summarizeJob({ ...base, expenses: [{ kind: "material", amount_cents: 30000 }, { kind: "fuel", amount_cents: 2000 }] });
    expect(s.cost_cents).toBe(32000);
    expect(s.profit_cents).toBe(68000);
    expect(s.margin_percent).toBe(68);
    expect(s.status).toBe("ok");
  });

  it("no expenses means no costs recorded, not zero cost", () => {
    const s = summarizeJob({ ...base, expenses: [] });
    expect(s.status).toBe("no_costs");
    expect(s.incomplete_reasons).toEqual(["no_expenses"]);
  });

  it("red loss alert before send and after send", () => {
    const e = [{ kind: "subcontractor" as const, amount_cents: 120000 }];
    expect(summarizeJob({ ...base, expenses: e, sent: false }).alerts).toEqual(["loss_before_send"]);
    expect(summarizeJob({ ...base, expenses: e, sent: true }).alerts).toEqual(["loss_after_send"]);
    expect(summarizeJob({ ...base, expenses: e }).status).toBe("loss");
  });

  it("labor with hours but no cost is incomplete, never guessed from customer rate", () => {
    const s = summarizeJob({ ...base, expenses: [{ kind: "labor", amount_cents: 0, hours: 4 }] });
    expect(s.incomplete_reasons).toEqual(["labor_missing_cost"]);
    expect(s.status).toBe("incomplete");
    expect(s.cost_cents).toBe(0);
  });

  it("labor with no amount, no hours and no private rate is incomplete, not a clean profit", () => {
    const s = summarizeJob({ ...base, expenses: [{ kind: "labor", amount_cents: 0, hours: null, hourly_cost_cents: null }] });
    expect(s.status).toBe("incomplete");
    expect(s.incomplete_reasons).toEqual(["labor_missing_cost"]);
  });

  it("labor uses private hourly cost x hours when amount is 0", () => {
    const s = summarizeJob({ ...base, expenses: [{ kind: "labor", amount_cents: 0, hours: 4, hourly_cost_cents: 3000 }] });
    expect(s.cost_cents).toBe(12000);
    expect(s.status).toBe("ok");
  });

  it("loss with missing labor cost: alert shows, profit is not confirmed (status loss keeps reasons)", () => {
    const s = summarizeJob({ ...base, subtotalCents: 50000, expenses: [{ kind: "subcontractor", amount_cents: 60000 }, { kind: "labor", amount_cents: 0, hours: 2 }] });
    expect(s.status).toBe("loss");
    expect(s.alerts).toEqual(["loss_before_send"]);
    expect(s.incomplete_reasons).toEqual(["labor_missing_cost"]);
  });

  it("zero revenue gives no margin percent", () => {
    const s = summarizeJob({ ...base, subtotalCents: 0, expenses: [{ kind: "other", amount_cents: 500 }] });
    expect(s.margin_percent).toBeNull();
    expect(s.status).toBe("loss");
  });
});

describe("expenseCostCents", () => {
  it("non-labor with zero amount counts as 0", () => {
    expect(expenseCostCents({ kind: "fuel", amount_cents: 0 })).toBe(0);
  });
});

describe("parseDollarsToCents", () => {
  it("accepts whole and cent amounts", () => {
    expect(parseDollarsToCents("12.5")).toBe(1250);
    expect(parseDollarsToCents(" 40 ")).toBe(4000);
  });
  it("rejects bad input", () => {
    expect(parseDollarsToCents("abc")).toBeNull();
    expect(parseDollarsToCents("1.234")).toBeNull();
    expect(parseDollarsToCents("-5")).toBeNull();
  });
});
