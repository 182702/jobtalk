import { describe, expect, it } from "vitest";
import { collectedIn, invoicedIn, summarizeCustomers, type DashInvoice } from "@/lib/dashboard";

const inv = (o: Partial<DashInvoice>): DashInvoice => ({ id: "x", customer_name: "A", issued_on: "2026-12-05", status: "unpaid", total_cents: 10000, ...o });

describe("dashboard money", () => {
  it("counts payments on the day they were paid, and marked-paid invoices on the day marked", () => {
    const list = [
      inv({ id: "1", status: "paid", paid_at: "2026-12-03T15:00:00", total_cents: 20000 }), // marked paid this month
      inv({ id: "2", invoice_payments: [{ amount_cents: 3000, paid_on: "2026-12-01" }, { amount_cents: 1000, paid_on: "2026-11-28" }] }),
      inv({ id: "3", status: "paid", paid_at: "2026-11-30T15:00:00" }), // last month
      inv({ id: "4", doc_type: "estimate", status: "paid", paid_at: "2026-12-02T10:00:00" }), // estimates never count
    ];
    expect(collectedIn(list, "2026-12")).toBe(23000);
    expect(collectedIn(list, "2026-11")).toBe(11000);
  });
  it("counts the unrecorded rest when an invoice with a deposit is marked paid", () => {
    const list = [inv({ id: "d", status: "paid", paid_at: "2026-12-08T12:00:00", total_cents: 80000, invoice_payments: [{ amount_cents: 30000, paid_on: "2026-12-01" }] })];
    expect(collectedIn(list, "2026-12")).toBe(80000);
    expect(collectedIn(list, "2026-11")).toBe(0);
  });
  it("sums what was invoiced in the month, without estimates", () => {
    expect(invoicedIn([inv({ total_cents: 500 }), inv({ total_cents: 700, issued_on: "2026-11-30" }), inv({ total_cents: 900, doc_type: "estimate" })], "2026-12")).toBe(500);
  });
  it("groups customers by name and adds up billed and owed", () => {
    const rows = summarizeCustomers([
      inv({ id: "a", customer_name: "Maria Lopez", issued_on: "2026-11-01", status: "paid", total_cents: 5000 }),
      inv({ id: "b", customer_name: "maria  lopez", customer_email: "m@x.com", issued_on: "2026-12-01", total_cents: 8000, invoice_payments: [{ amount_cents: 3000 }] }),
      inv({ id: "c", customer_name: "Tom", issued_on: "2026-10-01", doc_type: "estimate", total_cents: 99999 }),
      inv({ id: "d", customer_name: "  ", total_cents: 1 }),
    ]);
    expect(rows.map((r) => r.name)).toEqual(["Maria Lopez", "Tom"]);
    expect(rows[0]).toMatchObject({ jobs: 2, billedCents: 13000, owedCents: 5000, email: "m@x.com", lastInvoiceId: "b" });
    expect(rows[1]).toMatchObject({ jobs: 0, billedCents: 0, owedCents: 0 });
  });
});
