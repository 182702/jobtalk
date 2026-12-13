/**
 * HTTP integration tests for persistent request keys on POST /api/invoices.
 *
 * Runs only when HTTP_TESTS=1. Refuses to run unless the Supabase URL and the app URL
 * are both on localhost, so it can never touch a hosted project.
 * Uses synthetic accounts (example.com addresses) created in the local sandbox only.
 * Secrets are read from .env.local inside this process and never printed or logged.
 *
 *   HTTP_TESTS=1 APP_URL=http://127.0.0.1:3123 npx vitest run tests/http
 */
import { randomUUID, randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { describe, expect, it, beforeAll } from "vitest";

const enabled = process.env.HTTP_TESTS === "1";
const APP = process.env.APP_URL ?? "http://127.0.0.1:3123";

function readEnvFile(): Record<string, string> {
  const out: Record<string, string> = {};
  for (const line of readFileSync(new URL("../../.env.local", import.meta.url), "utf8").split("\n")) {
    const m = line.match(/^([A-Z_]+)=(.*)$/);
    if (m) out[m[1]] = m[2].replace(/^"|"$/g, "");
  }
  return out;
}

const env = enabled ? readEnvFile() : ({} as Record<string, string>);
const SUPA = env.NEXT_PUBLIC_SUPABASE_URL ?? "";
const ANON = env.NEXT_PUBLIC_SUPABASE_ANON_KEY ?? "";
const SERVICE = env.SUPABASE_SERVICE_ROLE_KEY ?? "";

function assertLocal(url: string, label: string) {
  const host = new URL(url).hostname;
  if (host !== "127.0.0.1" && host !== "localhost") {
    throw new Error(`${label} must be localhost for these tests; refusing to run against ${host}`);
  }
}

type Acct = { id: string; email: string; token: string; cookie: string };

async function adminCreate(): Promise<{ id: string; email: string; password: string }> {
  const email = `http-test-${randomBytes(6).toString("hex")}@example.com`;
  const password = randomBytes(18).toString("hex");
  const res = await fetch(`${SUPA}/auth/v1/admin/users`, {
    method: "POST",
    headers: { apikey: SERVICE, Authorization: `Bearer ${SERVICE}`, "Content-Type": "application/json" },
    body: JSON.stringify({ email, password, email_confirm: true }),
  });
  if (!res.ok) throw new Error(`create synthetic user failed: ${res.status}`);
  const body = (await res.json()) as { id: string };
  return { id: body.id, email, password };
}

async function signIn(email: string, password: string): Promise<Acct> {
  const res = await fetch(`${SUPA}/auth/v1/token?grant_type=password`, {
    method: "POST",
    headers: { apikey: ANON, "Content-Type": "application/json" },
    body: JSON.stringify({ email, password }),
  });
  if (!res.ok) throw new Error(`sign-in failed: ${res.status}`);
  const session = (await res.json()) as { access_token: string; user: { id: string } };
  // @supabase/ssr stores the session in a cookie named after the project ref ("127" locally),
  // as "base64-" plus the base64url of the JSON session.
  const json = JSON.stringify(session);
  const value = "base64-" + Buffer.from(json, "utf8").toString("base64url");
  return { id: session.user.id, email, token: session.access_token, cookie: `sb-127-auth-token=${value}` };
}

async function makeAccount(): Promise<Acct> {
  const u = await adminCreate();
  return signIn(u.email, u.password);
}

function draft(overrides: Record<string, unknown> = {}, key?: string) {
  return {
    customer_name: "Synthetic Customer",
    customer_email: "",
    issued_on: "2026-01-15",
    notes: "",
    original_note: "",
    tax_rate_bps: 0,
    language: "en",
    items: [{ description: "Synthetic labor", quantity: 1, rate_cents: 10000 }],
    doc_type: "invoice",
    ...(key ? { client_request_id: key } : {}),
    ...overrides,
  };
}

async function post(acct: Acct | null, body: unknown) {
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  if (acct) headers.Cookie = acct.cookie;
  const res = await fetch(`${APP}/api/invoices`, { method: "POST", headers, body: JSON.stringify(body) });
  const json = (await res.json().catch(() => ({}))) as { id?: string; duplicate?: boolean; error?: string };
  return { status: res.status, json };
}

/** Rows visible to this account (RLS applies: the account's own rows only). */
async function rowsFor(acct: Acct, select: string, query = "") {
  const res = await fetch(`${SUPA}/rest/v1/invoices?select=${select}${query}`, {
    headers: { apikey: ANON, Authorization: `Bearer ${acct.token}` },
  });
  if (!res.ok) throw new Error(`rows query failed: ${res.status}`);
  return (await res.json()) as Record<string, unknown>[];
}

async function counterFor(acct: Acct): Promise<number> {
  const res = await fetch(`${SUPA}/rest/v1/profiles?select=next_invoice_number&id=eq.${acct.id}`, {
    headers: { apikey: ANON, Authorization: `Bearer ${acct.token}` },
  });
  const [row] = (await res.json()) as { next_invoice_number: number }[];
  return row.next_invoice_number;
}

describe.skipIf(!enabled)("POST /api/invoices request keys (HTTP, synthetic accounts)", () => {
  let A: Acct;
  let B: Acct;

  beforeAll(async () => {
    assertLocal(SUPA, "NEXT_PUBLIC_SUPABASE_URL");
    assertLocal(APP, "APP_URL");
    A = await makeAccount();
    B = await makeAccount();
  }, 60_000);

  it("H1: a keyed POST creates one invoice that stores the key", async () => {
    const key = randomUUID();
    const r = await post(A, draft({}, key));
    expect(r.status).toBe(200);
    expect(r.json.id).toBeTruthy();
    const rows = await rowsFor(A, "id,client_request_id", `&client_request_id=eq.${key}`);
    expect(rows).toHaveLength(1);
    expect(rows[0].id).toBe(r.json.id);
  });

  it("H2: the same keyed request sent 3 times returns one id and moves the counter once", async () => {
    const key = randomUUID();
    const before = await counterFor(A);
    const ids = [];
    for (let i = 0; i < 3; i++) ids.push((await post(A, draft({}, key))).json.id);
    expect(new Set(ids).size).toBe(1);
    expect(await counterFor(A)).toBe(before + 1);
    expect(await rowsFor(A, "id", `&client_request_id=eq.${key}`)).toHaveLength(1);
  });

  it("H3: eight parallel POSTs with the same key create exactly one invoice", async () => {
    const key = randomUUID();
    const before = await counterFor(A);
    const results = await Promise.all(Array.from({ length: 8 }, () => post(A, draft({}, key))));
    expect(results.every((r) => r.status === 200)).toBe(true);
    expect(new Set(results.map((r) => r.json.id)).size).toBe(1);
    expect(await rowsFor(A, "id", `&client_request_id=eq.${key}`)).toHaveLength(1);
    expect(await counterFor(A)).toBe(before + 1);
  });

  it("H4: eight parallel POSTs with eight keys create eight invoices with unique numbers", async () => {
    const before = await counterFor(A);
    const keys = Array.from({ length: 8 }, () => randomUUID());
    const results = await Promise.all(keys.map((k) => post(A, draft({ customer_name: `Parallel ${k}` }, k))));
    expect(results.every((r) => r.status === 200)).toBe(true);
    expect(new Set(results.map((r) => r.json.id)).size).toBe(8);
    expect(await counterFor(A)).toBe(before + 8);
  });

  it("H5: same key with a different payload returns the original and changes nothing", async () => {
    const key = randomUUID();
    const first = await post(A, draft({ customer_name: "Original Name", items: [{ description: "Original", quantity: 1, rate_cents: 5000 }] }, key));
    const before = await counterFor(A);
    const second = await post(A, draft({ customer_name: "Changed Name", items: [{ description: "Changed", quantity: 9, rate_cents: 99900 }] }, key));
    expect(second.json.id).toBe(first.json.id);
    expect(await counterFor(A)).toBe(before);
    const [row] = await rowsFor(A, "customer_name,total_cents", `&id=eq.${first.json.id}`);
    expect(row.customer_name).toBe("Original Name");
    expect(Number(row.total_cents)).toBe(5000);
  });

  it("H6: the same key used by account B creates B's own invoice and leaves A's unchanged", async () => {
    const key = randomUUID();
    const a = await post(A, draft({}, key));
    const b = await post(B, draft({}, key));
    expect(b.status).toBe(200);
    expect(b.json.id).not.toBe(a.json.id);
    expect(await rowsFor(A, "id", `&client_request_id=eq.${key}`)).toHaveLength(1);
    expect(await rowsFor(B, "id", `&client_request_id=eq.${key}`)).toHaveLength(1);
  });

  it("H7: a POST without a key (older client) still works and stores a null key", async () => {
    const before = await counterFor(A);
    const r = await post(A, draft());
    expect(r.status).toBe(200);
    const [row] = await rowsFor(A, "client_request_id", `&id=eq.${r.json.id}`);
    expect(row.client_request_id).toBeNull();
    expect(await counterFor(A)).toBe(before + 1);
  });

  it("H8: a malformed key is rejected with 400 and creates no row", async () => {
    const before = await counterFor(A);
    const r = await post(A, draft({ client_request_id: "not-a-uuid" }));
    expect(r.status).toBe(400);
    expect(await counterFor(A)).toBe(before);
  });

  it("H9: a POST with no session gets 401 and creates no row", async () => {
    const key = randomUUID();
    const r = await post(null, draft({}, key));
    expect(r.status).toBe(401);
    expect(await rowsFor(A, "id", `&client_request_id=eq.${key}`)).toHaveLength(0);
  });

  it("H10: lost reply, then resend the same key: one row in total", async () => {
    const key = randomUUID();
    // First send: the response is discarded, as if the network dropped it.
    await fetch(`${APP}/api/invoices`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: A.cookie },
      body: JSON.stringify(draft({}, key)),
    }).catch(() => undefined);
    const retry = await post(A, draft({}, key));
    expect(retry.status).toBe(200);
    expect(await rowsFor(A, "id", `&client_request_id=eq.${key}`)).toHaveLength(1);
  });

  it("H11: the invoice was saved but the reply was lost (created via RPC with the same key): retry returns the original", async () => {
    const key = randomUUID();
    // Simulates a server that saved the row and then failed before replying: write the row directly with the user's own token.
    const invoice = {
      customer_name: "Saved Before Crash",
      customer_email: "",
      issued_on: "2026-01-15",
      notes: "",
      original_note: "",
      tax_rate_bps: 0,
      language: "en",
      subtotal_cents: 4000,
      tax_cents: 0,
      total_cents: 4000,
      client_request_id: key,
    };
    const rpc = await fetch(`${SUPA}/rest/v1/rpc/create_invoice`, {
      method: "POST",
      headers: { apikey: ANON, Authorization: `Bearer ${A.token}`, "Content-Type": "application/json" },
      body: JSON.stringify({ p_invoice: invoice, p_items: [{ description: "Saved", quantity: 1, rate_cents: 4000 }] }),
    });
    expect(rpc.ok).toBe(true);
    const savedId = await rpc.json();
    const retry = await post(A, draft({ customer_name: "Retry Name" }, key));
    expect(retry.status).toBe(200);
    expect(retry.json.id).toBe(savedId);
    expect(await rowsFor(A, "id", `&client_request_id=eq.${key}`)).toHaveLength(1);
  });

  it("H12: offline-sync replay shape (same body and key sent again after a drop) makes one row", async () => {
    // Route-level check of the sync replay. Full browser sync is covered by the Playwright runs.
    const key = randomUUID();
    const body = draft({ customer_name: "Sync Replay" }, key);
    const first = await post(A, body);
    const replay = await post(A, body);
    expect(replay.json.id).toBe(first.json.id);
    expect(await rowsFor(A, "id", `&client_request_id=eq.${key}`)).toHaveLength(1);
  });
});
// H13 (rollback behaviour) is not in this file: it was run as a DB-level check on the rt_d
// rehearsal copy. Running it here would change the sandbox schema.

async function priceRows(acct: Acct) {
  const res = await fetch(`${SUPA}/rest/v1/price_list?select=name_key,rate_cents`, {
    headers: { apikey: ANON, Authorization: `Bearer ${acct.token}` },
  });
  return (await res.json()) as { name_key: string; rate_cents: number }[];
}

async function lineRates(acct: Acct, invoiceId: string) {
  const res = await fetch(`${SUPA}/rest/v1/line_items?select=description,rate_cents&invoice_id=eq.${invoiceId}`, {
    headers: { apikey: ANON, Authorization: `Bearer ${acct.token}` },
  });
  return (await res.json()) as { description: string; rate_cents: number }[];
}

describe.skipIf(!enabled)("price list under concurrent saves (HTTP, synthetic accounts)", () => {
  let C: Acct;
  beforeAll(async () => {
    C = await makeAccount();
  }, 60_000);

  it("R1: concurrent invoices sharing item names in different orders all save and remember every price", async () => {
    const names = ["Shutoff valve", "Wax ring", "Supply line", "Flange", "Angle stop"];
    for (let round = 0; round < 3; round++) {
      const batch = Array.from({ length: 8 }, (_, i) => {
        const order = [...names].sort(() => Math.random() - 0.5);
        const rate = 1000 + (round * 8 + i) * 100;
        return draft({ customer_name: `R1 ${round}-${i}`, items: order.map((d) => ({ description: d, quantity: 1, rate_cents: rate })) });
      });
      const results = await Promise.all(batch.map((b) => post(C, b)));
      expect(results.every((r) => r.status === 200)).toBe(true);
    }
    const rows = await priceRows(C);
    for (const n of names) expect(rows.some((r) => r.name_key === n.toLowerCase())).toBe(true);
  }, 60_000);

  it("R2: parallel same-key requests with different rates do not overwrite the remembered price", async () => {
    for (let round = 0; round < 3; round++) {
      const key = randomUUID();
      const item = `keyed item ${round}`;
      const results = await Promise.all(
        Array.from({ length: 8 }, (_, i) =>
          post(C, draft({ customer_name: `R2 ${round}`, items: [{ description: item, quantity: 1, rate_cents: 2000 + i * 500 }] }, key)),
        ),
      );
      const ids = new Set(results.map((r) => r.json.id));
      expect(ids.size).toBe(1);
      const [line] = await lineRates(C, [...ids][0]!);
      const remembered = (await priceRows(C)).find((r) => r.name_key === item);
      expect(remembered?.rate_cents).toBe(line.rate_cents);
    }
  }, 60_000);
});
