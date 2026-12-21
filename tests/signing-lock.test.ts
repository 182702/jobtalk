import { describe, expect, it } from "vitest";
import { lockAllows } from "@/lib/signing-lock";

const INV = "0f4b9a2e-1111-4222-8333-444455556666";
const OTHER = "9e8d7c6b-1111-4222-8333-444455556666";

describe("signing lock: what stays reachable", () => {
  it("allows the locked invoice's signing page and its signature save only", () => {
    expect(lockAllows("GET", `/invoices/${INV}/sign`, INV)).toBe(true);
    expect(lockAllows("POST", `/api/invoices/${INV}/signatures`, INV)).toBe(true);
  });
  it("refuses the same invoice's private page, the list and other pages", () => {
    for (const path of [`/invoices/${INV}`, "/invoices", "/customers", "/settings", "/leads", "/billing", "/new", "/start"]) {
      expect(lockAllows("GET", path, INV)).toBe(false);
    }
  });
  it("refuses another invoice's signing page and signature save", () => {
    expect(lockAllows("GET", `/invoices/${OTHER}/sign`, INV)).toBe(false);
    expect(lockAllows("POST", `/api/invoices/${OTHER}/signatures`, INV)).toBe(false);
  });
  it("refuses private API routes, including creating invoices and starting another signing", () => {
    expect(lockAllows("POST", "/api/invoices", INV)).toBe(false);
    expect(lockAllows("POST", "/api/signing/start", INV)).toBe(false);
    expect(lockAllows("GET", `/api/invoices/${INV}`, INV)).toBe(false);
    expect(lockAllows("POST", "/api/feedback", INV)).toBe(false);
  });
  it("allows only the re-authentication route, the lock page, the sign-in check and sign-out", () => {
    expect(lockAllows("GET", "/signing-lock", INV)).toBe(true);
    expect(lockAllows("POST", "/api/signing/unlock", INV)).toBe(true);
    expect(lockAllows("POST", "/api/offline-check", INV)).toBe(true);
    expect(lockAllows("POST", "/auth/signout", INV)).toBe(true);
    expect(lockAllows("GET", "/api/signing/unlock", INV)).toBe(false);
  });
  it("does not allow a prefix or look-alike to pass", () => {
    expect(lockAllows("GET", `/invoices/${INV}/sign/extra`, INV)).toBe(false);
    expect(lockAllows("GET", `/invoices/${INV}/signx`, INV)).toBe(false);
    expect(lockAllows("POST", `/api/invoices/${INV}/signatures/../../../x`, INV)).toBe(false);
  });
});
