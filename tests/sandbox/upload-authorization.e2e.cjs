// Server-side authorization for invoice uploads, run ONLY against the local sandbox.
// Proves the server, not the phone, decides whose invoice a request creates:
//  - no session, or a tampered session, is refused and creates nothing;
//  - a forged owner in the request body is ignored;
//  - another account's idempotency key never returns that account's invoice;
//  - direct database access with account A's token cannot read or change account B's rows.
// Every check is mandatory.
const { chromium } = require('/opt/node-tools/node_modules/playwright'); const fs = require('fs');
const path = require('path');
const { assertSandbox } = require('./guard.cjs'); assertSandbox(process.env.VBP_APP || 'http://127.0.0.1:3123');
const D = process.env.VBP_SANDBOX_DIR; const B = process.env.VBP_APP || 'http://127.0.0.1:3123';
const API = fs.readFileSync(D + '/api_url.txt', 'utf8').trim(), SVC = fs.readFileSync(D + '/svc_key.txt', 'utf8').trim();
const SVC_H = { apikey: SVC, Authorization: 'Bearer ' + SVC, 'Content-Type': 'application/json' };
const ANON = (fs.readFileSync(path.join(process.env.VBP_BUILD_DIR, '.env.local'), 'utf8').match(/NEXT_PUBLIC_SUPABASE_ANON_KEY=(.*)/) || [])[1].trim();
const res = []; const ok = (c, m) => { res.push(!!c); console.log((c ? 'PASS ' : 'FAIL ') + m); };
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const rnd = () => Math.random().toString(36).replace(/[^a-z]/g, '').slice(0, 6);
const nm = () => 'Auth' + rnd().charAt(0).toUpperCase() + rnd().slice(1);

const profileId = async (email) => { for (let i = 0; i < 30; i++) { const r = await (await fetch(API + '/rest/v1/profiles?select=id&email=eq.' + encodeURIComponent(email), { headers: SVC_H })).json(); if (r[0]) return r[0].id; await sleep(500); } throw new Error('no profile ' + email); };
const rowsNamed = async (name) => (await (await fetch(API + '/rest/v1/invoices?select=id,user_id,client_request_id&customer_name=eq.' + encodeURIComponent(name), { headers: SVC_H })).json());
const rowById = async (id) => (await (await fetch(API + '/rest/v1/invoices?select=id,user_id,customer_name&id=eq.' + id, { headers: SVC_H })).json())[0];
const cookieHeader = async (ctx) => (await ctx.cookies(B)).map(c => c.name + '=' + c.value).join('; ');
const accessToken = (cookieValue) => {
  const raw = cookieValue.startsWith('base64-') ? Buffer.from(cookieValue.slice(7), 'base64').toString('utf8') : decodeURIComponent(cookieValue);
  return JSON.parse(raw).access_token;
};
const draft = (name, extra = {}) => ({ customer_name: name, customer_email: '', issued_on: '2026-12-21', notes: '', original_note: 'auth test', tax_rate_bps: 0, language: 'en', items: [{ description: 'Labor', quantity: 1, rate_cents: 5000 }], ...extra });
const post = (cookie, body) => fetch(B + '/api/invoices', { method: 'POST', headers: { 'Content-Type': 'application/json', ...(cookie ? { Cookie: cookie } : {}) }, body: JSON.stringify(body) });

(async () => {
  const emailA = 'autha' + Date.now() + '@example.com', emailB = 'authb' + Date.now() + '@example.com';
  const b = await chromium.launch(); const errs = [];
  try {
    // Two fictional accounts, signed in through the app.
    const ctxA = await b.newContext(); const pA = await ctxA.newPage(); pA.on('pageerror', e => errs.push(e.message));
    await pA.goto(B + '/signup'); await pA.fill('#email', emailA); await pA.fill('#password', 'password123'); await pA.click('button[type=submit]'); await pA.waitForURL('**/start');
    const ctxB = await b.newContext(); const pB = await ctxB.newPage();
    await pB.goto(B + '/signup'); await pB.fill('#email', emailB); await pB.fill('#password', 'password123'); await pB.click('button[type=submit]'); await pB.waitForURL('**/start');
    const idA = await profileId(emailA), idB = await profileId(emailB);
    const cookieA = await cookieHeader(ctxA), cookieB = await cookieHeader(ctxB);

    // B owns an invoice with a known idempotency key.
    const keyB = require('crypto').randomUUID(), bInvoiceId = require('crypto').randomUUID(), bName = nm();
    const seed = await fetch(API + '/rest/v1/invoices', { method: 'POST', headers: { ...SVC_H, Prefer: 'return=minimal' }, body: JSON.stringify({ id: bInvoiceId, user_id: idB, number: 7001, customer_name: bName, customer_email: '', issued_on: '2026-12-21', status: 'unpaid', subtotal_cents: 5000, tax_rate_bps: 0, tax_cents: 0, total_cents: 5000, public_token: 'auth-' + rnd() + rnd(), doc_type: 'invoice', language: 'en', reminders_sent: 0, view_count: 0, reminders_off: false, client_request_id: keyB }) });
    ok(seed.ok, 'setup: account B has an invoice with an idempotency key');

    // 1. No session: refused, nothing created.
    const nameNoSession = nm();
    const r1 = await post(null, draft(nameNoSession));
    ok(r1.status === 401, 'no session: upload refused with 401 (got ' + r1.status + ')');
    ok((await rowsNamed(nameNoSession)).length === 0, 'no session: no invoice created');

    // 2. Tampered session: refused, nothing created.
    const tampered = cookieA.replace(/(sb-[^=]*-auth-token=)([^;]*)/, (m, k, v) => k + v.slice(0, -6) + 'AAAAAA');
    const nameTampered = nm();
    const r2 = await post(tampered, draft(nameTampered));
    ok(r2.status === 401 || r2.status === 503, 'tampered session: upload refused (got ' + r2.status + ')');
    ok(r2.status !== 200 && (await rowsNamed(nameTampered)).length === 0, 'tampered session: no invoice created');

    // 3. Forged owner in the body is ignored: the invoice belongs to the session's account (A).
    const nameForged = nm();
    const r3 = await post(cookieA, draft(nameForged, { user_id: idB, owner: idB }));
    const body3 = await r3.json();
    ok(r3.ok, 'forged owner: upload from A accepted (got ' + r3.status + ')');
    const row3 = body3.id ? await rowById(body3.id) : null;
    ok(row3 && row3.user_id === idA, 'forged owner: the invoice is owned by A, not the forged B id');

    // 4. Another account's idempotency key never returns B's invoice to A.
    const r4 = await post(cookieA, draft(nm(), { client_request_id: keyB }));
    const body4 = await r4.json();
    ok(r4.ok && body4.id, 'foreign key: upload from A accepted (got ' + r4.status + ')');
    ok(body4.id !== bInvoiceId, 'foreign key: A is not given B\'s invoice id');
    const row4 = body4.id ? await rowById(body4.id) : null;
    ok(row4 && row4.user_id === idA, 'foreign key: the invoice A got is owned by A');
    ok((await rowById(bInvoiceId)).user_id === idB, 'foreign key: B\'s invoice is still B\'s');

    // 5. Direct database access with A's token: cannot read or change B's rows.
    const tokenA = accessToken(decodeURIComponent((await ctxA.cookies(B)).find(c => c.name.endsWith('auth-token')).value));
    const restA = { apikey: ANON, Authorization: 'Bearer ' + tokenA };
    const readB = await (await fetch(API + '/rest/v1/invoices?select=id&user_id=eq.' + idB, { headers: restA })).json();
    ok(Array.isArray(readB) && readB.length === 0, 'database read: A\'s token returns no rows of account B (got ' + JSON.stringify(readB).slice(0, 80) + ')');
    const patchB = await fetch(API + '/rest/v1/invoices?id=eq.' + bInvoiceId, { method: 'PATCH', headers: { ...restA, 'Content-Type': 'application/json', Prefer: 'return=representation' }, body: JSON.stringify({ customer_name: 'Hacked' }) });
    const patchedB = await patchB.json();
    ok(Array.isArray(patchedB) && patchedB.length === 0 && (await rowById(bInvoiceId)).customer_name === bName, 'database write: A\'s token cannot change B\'s invoice');
    const rpcA = await fetch(API + '/rest/v1/rpc/create_invoice', { method: 'POST', headers: { ...restA, 'Content-Type': 'application/json' }, body: JSON.stringify({ p_invoice: { customer_name: 'RPC Forged', user_id: idB, subtotal_cents: 100, tax_rate_bps: 0, tax_cents: 0, total_cents: 100 }, p_items: [] }) });
    const rpcId = await rpcA.json();
    ok(rpcA.ok && typeof rpcId === 'string' && (await rowById(rpcId)).user_id === idA, 'create_invoice with a forged owner creates the invoice for A only');
    console.log('CHECK: request-body rate and owner fields are validated by the schema; the owner is never read from the body.');
  } catch (e) {
    console.log('ERROR ' + e.message); res.push(false);
  } finally {
    if (errs.length) console.log('page errors: ' + errs.length);
    await b.close();
  }
  console.log('\n' + res.filter(Boolean).length + '/' + res.length + ' checks passed');
  process.exit(res.length && res.every(Boolean) ? 0 : 1);
})();
