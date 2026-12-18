import { describe, expect, it } from "vitest";
import { parseOffline, findHours } from "@/lib/offline/rule-parse";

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
