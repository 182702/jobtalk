import { describe, expect, it } from "vitest";
import { parseOffline, findHours } from "@/lib/offline/rule-parse";
import { computeTotals } from "@/lib/money";

describe("offline parser", () => {
  it("reads the English example note", () => {
    const r = parseOffline("Replaced water heater for Dana Smith. 3 hours labor at $85, 40-gallon heater $450, $40 disposal fee.", "en", 8500);
    expect(r.customer_name).toBe("Dana Smith");
    expect(r.items).toEqual([
      { description: "Labor", quantity: 3, rate_cents: 8500 },
      { description: "40-gallon heater", quantity: 1, rate_cents: 45000 },
      { description: "Disposal fee", quantity: 1, rate_cents: 4000 },
    ]);
  });

  it("reads the Spanish example note", () => {
    const r = parseOffline("Cambié el calentador de agua para Dana Smith. 3 horas de trabajo a $85, calentador de 40 galones $450, $40 de desecho.", "es", 8500);
    expect(r.customer_name).toBe("Dana Smith");
    expect(r.items.map((i) => [i.description, i.quantity, i.rate_cents])).toEqual([
      ["Mano de obra", 3, 8500],
      ["Calentador de 40 galones", 1, 45000],
      ["Desecho", 1, 4000],
    ]);
  });

  it("uses the default hourly rate when the note gives none", () => {
    const r = parseOffline("2 hours for Joe Lee", "en", 7500);
    expect(r.items).toEqual([{ description: "Labor", quantity: 2, rate_cents: 7500 }]);
  });

  it("never invents a price: an item with no $ amount is kept at $0 for the contractor to fill in", () => {
    const r = parseOffline("Fixed the faucet for Ana Ruiz. Faucet cartridge.", "en", 8500);
    expect(r.customer_name).toBe("Ana Ruiz");
    expect(r.items).toEqual([{ description: "Faucet cartridge", quantity: 1, rate_cents: 0 }]);
  });

  it("the opening sentence that names the job and customer is not a line item", () => {
    const r = parseOffline("Replaced water heater for Dana Smith.", "en", 8500);
    expect(r.items).toEqual([]);
  });

  it("Spanish: an unpriced item stays as a $0 line", () => {
    const r = parseOffline("Cambié el calentador para Dana Smith. Válvula de presión.", "es", 8500);
    expect(r.items).toEqual([{ description: "Válvula de presión", quantity: 1, rate_cents: 0 }]);
  });

  it("handles halves and word numbers", () => {
    expect(findHours("two and a half hours")).toBe(2.5);
    expect(findHours("dos horas y media")).toBe(2.5);
    expect(findHours("three hours")).toBe(3);
    expect(findHours("no time here")).toBeNull();
  });

  it("reads an email and a dollars-word price", () => {
    const r = parseOffline("Filter for dana@example.com $30 dollars", "en", 8500);
    expect(r.customer_email).toBe("dana@example.com");
    expect(r.items).toEqual([{ description: "Filter", quantity: 1, rate_cents: 3000 }]);
  });

  it("an hourly rate written as $85/hr is a rate, not hours", () => {
    const r = parseOffline("Labor $85/hr for 2 hours", "en", 0);
    expect(r.items[0]).toEqual({ description: "Labor", quantity: 2, rate_cents: 8500 });
  });
});


describe("offline calculation regressions", () => {
  it.each([
    ["two and a half hours at $85", "en"],
    ["two and half hours at $85", "en"],
    ["2.5 hours at $85", "en"],
    ["dos horas y media a $85", "es"],
  ] as const)("keeps fractional hours intact: %s", (note, lang) => {
    const result = parseOffline(note, lang, 0);
    expect(result.items).toEqual([
      { description: lang === "es" ? "Mano de obra" : "Labor", quantity: 2.5, rate_cents: 8500 },
    ]);
    expect(computeTotals(result.items, 0).total_cents).toBe(21250);
  });

  it("keeps all charges in a water-heater transcript without punctuation", () => {
    const result = parseOffline("Replaced water heater for Dana Smith 3 hours labor at $85 40-gallon heater $450 $40 disposal fee", "en", 0);
    expect(result.customer_name).toBe("Dana Smith");
    expect(result.items).toEqual([
      { description: "Labor", quantity: 3, rate_cents: 8500 },
      { description: "40-gallon heater", quantity: 1, rate_cents: 45000 },
      { description: "Disposal fee", quantity: 1, rate_cents: 4000 },
    ]);
    expect(computeTotals(result.items, 0).total_cents).toBe(74500);
    expect(computeTotals(result.items, 825).total_cents).toBe(80646);
  });

  it("keeps multiple amounts stated in dollars without punctuation", () => {
    const result = parseOffline("3 hours at 85 dollars heater 450 dollars 40 dollars disposal fee", "en", 0);
    expect(result.items.map(i => i.rate_cents)).toEqual([8500, 45000, 4000]);
    expect(computeTotals(result.items, 0).total_cents).toBe(74500);
  });

  it("keeps Spanish labor and materials with no punctuation", () => {
    const result = parseOffline("dos horas y media a $85 calentador $450 $40 de desecho", "es", 0);
    expect(result.items.map(i => [i.quantity, i.rate_cents])).toEqual([[2.5, 8500], [1, 45000], [1, 4000]]);
    expect(computeTotals(result.items, 0).total_cents).toBe(70250);
  });

  it("keeps thousands separators and cents inside the price", () => {
    const result = parseOffline("3 hours at $85 per hour heater $1,450.50 $40 disposal fee", "en", 0);
    expect(result.items.map(i => i.rate_cents)).toEqual([8500, 145050, 4000]);
    expect(computeTotals(result.items, 0).total_cents).toBe(174550);
  });

  it("retains the duration when an explicit hourly rate precedes it", () => {
    const result = parseOffline("Labor $85/hr for 2 hours filter $30", "en", 0);
    expect(result.items).toEqual([
      { description: "Labor", quantity: 2, rate_cents: 8500 },
      { description: "Filter", quantity: 1, rate_cents: 3000 },
    ]);
    expect(computeTotals(result.items, 0).total_cents).toBe(20000);
  });

  it("handles price-first charges", () => {
    const result = parseOffline("$40 disposal fee $50 travel fee", "en", 0);
    expect(result.items).toEqual([
      { description: "Disposal fee", quantity: 1, rate_cents: 4000 },
      { description: "Travel fee", quantity: 1, rate_cents: 5000 },
    ]);
  });
  it("does not count an explicitly stated invoice total as another charge", () => {
    const result = parseOffline("3 hours at $85 heater $450 $40 disposal fee total $745", "en", 0);
    expect(result.items.map(i => i.rate_cents)).toEqual([8500, 45000, 4000]);
    expect(computeTotals(result.items, 0).total_cents).toBe(74500);
  });

  it("handles an hourly rate at the very start of a punctuation-free note", () => {
    const result = parseOffline("$85/hr for 2 hours filter $30", "en", 0);
    expect(result.items).toEqual([
      { description: "Labor", quantity: 2, rate_cents: 8500 },
      { description: "Filter", quantity: 1, rate_cents: 3000 },
    ]);
  });
});
