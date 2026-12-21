// Sandbox only: local API, fictional users A and B. Prints PASS/FAIL per check. No secret values printed.
const { assertSandbox } = require('./guard.cjs'); assertSandbox(process.env.VBP_APP || 'http://127.0.0.1:3123');
const fs = require('fs');
const S = process.env.VBP_OUT;
const API = fs.readFileSync(process.env.VBP_SANDBOX_DIR + '/api_url.txt', 'utf8').trim();
const env = Object.fromEntries(fs.readFileSync(process.env.VBP_BUILD_DIR + '/.env.local', 'utf8').split('\n').filter(l => l.includes('=')).map(l => { const i = l.indexOf('='); return [l.slice(0, i), l.slice(i + 1)]; }));
const ANON = env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
const SVC = fs.readFileSync(process.env.VBP_SANDBOX_DIR + '/svc_key.txt', 'utf8').trim();
const PASS = 'Fictional-Pass-123';
const USERS = { A: { id: 'b3368148-ede1-4b62-bee5-516c91898fa2', email: null }, B: { id: '78fd7671-61c0-4a26-b1e6-5532c56fd57a', email: null } };
const { execSync } = require('child_process');
const sql = (q) => execSync(`docker exec supabase_db_jobtalk psql -U postgres -d postgres -tAc ${JSON.stringify(q)}`).toString().trim();
USERS.A.email = sql(`select email from auth.users where id='${USERS.A.id}'`);
USERS.B.email = sql(`select email from auth.users where id='${USERS.B.id}'`);
const IA = 'a0000000-0000-4000-8000-000000000001', IA2 = 'a0000000-0000-4000-8000-000000000002', IB = 'b0000000-0000-4000-8000-000000000001';
let pass = 0, fail = 0;
const check = (name, ok, detail = '') => { ok ? pass++ : fail++; console.log(`${ok ? 'PASS' : 'FAIL'} ${name} ${detail}`); };

async function login(k) {
  const r = await fetch(API + '/auth/v1/token?grant_type=password', { method: 'POST', headers: { apikey: ANON, 'Content-Type': 'application/json' }, body: JSON.stringify({ email: USERS[k].email, password: PASS }) });
  const j = await r.json(); if (!j.access_token) throw new Error('login failed for ' + k + ' status ' + r.status);
  return j.access_token;
}
async function rest(method, path, token, body, prefer = 'return=representation') {
  const r = await fetch(API + '/rest/v1/' + path, { method, headers: { apikey: ANON, Authorization: 'Bearer ' + token, 'Content-Type': 'application/json', Prefer: prefer }, body: body === undefined ? undefined : JSON.stringify(body) });
  const t = await r.text(); let j; try { j = JSON.parse(t); } catch { j = t; }
  return { status: r.status, body: j };
}
const rejected = (r) => r.status >= 400;
const accepted = (r) => r.status >= 200 && r.status < 300 && Array.isArray(r.body) && r.body.length === 1;
const updatedRows = (r) => Array.isArray(r.body) ? r.body.length : -1;

(async () => {
  const tA = await login('A'), tB = await login('B');
  // Clean any leftovers from earlier runs of this script (test IDs only).
  sql("delete from job_receipts where id::text like 'd0000000-%'");
  sql("delete from job_expenses where id::text like 'd0000000-%'");

  const eA1 = 'd0000000-0000-4000-8000-000000000001', eA2 = 'd0000000-0000-4000-8000-000000000002', eB1 = 'd0000000-0000-4000-8000-000000000003';
  const rA1 = 'd0000000-0000-4000-8000-000000000011', rA2 = 'd0000000-0000-4000-8000-000000000012';

  // Setup: each user creates their own expenses through the API (owner RLS).
  let r = await rest('POST', 'job_expenses', tA, { id: eA1, user_id: USERS.A.id, invoice_id: IA, kind: 'material', description: 'TEST A1', amount_cents: 1000 });
  check('setup: A creates expense on own invoice IA', accepted(r), 'status ' + r.status);
  r = await rest('POST', 'job_expenses', tA, { id: eA2, user_id: USERS.A.id, invoice_id: IA2, kind: 'material', description: 'TEST A2', amount_cents: 1000 });
  check('setup: A creates expense on own second invoice IA2', accepted(r), 'status ' + r.status);
  r = await rest('POST', 'job_expenses', tB, { id: eB1, user_id: USERS.B.id, invoice_id: IB, kind: 'material', description: 'TEST B1', amount_cents: 1000 });
  check('setup: B creates expense on own invoice IB', accepted(r), 'status ' + r.status);

  // Receipt links on insert.
  r = await rest('POST', 'job_receipts', tA, { id: rA1, user_id: USERS.A.id, invoice_id: IA, expense_id: eA1, storage_path: USERS.A.id + '/' + IA + '/test-rA1.jpg', bytes: 1000, mime: 'image/jpeg' });
  check('A links receipt to own expense on same invoice', accepted(r), 'status ' + r.status);
  r = await rest('POST', 'job_receipts', tA, { id: rA2, user_id: USERS.A.id, invoice_id: IA, expense_id: eA2, storage_path: USERS.A.id + '/' + IA + '/test-rA2.jpg', bytes: 1000, mime: 'image/jpeg' });
  check('cross-invoice: A cannot link IA receipt to expense on IA2', rejected(r), 'status ' + r.status);
  r = await rest('POST', 'job_receipts', tA, { user_id: USERS.A.id, invoice_id: IA, expense_id: eB1, storage_path: USERS.A.id + '/' + IA + '/test-x1.jpg', bytes: 1000, mime: 'image/jpeg' });
  check('cross-user: A cannot link receipt to B expense', rejected(r), 'status ' + r.status);
  r = await rest('POST', 'job_receipts', tB, { user_id: USERS.B.id, invoice_id: IB, expense_id: eA1, storage_path: USERS.B.id + '/' + IB + '/test-x2.jpg', bytes: 1000, mime: 'image/jpeg' });
  check('cross-user: B cannot link receipt to A expense', rejected(r), 'status ' + r.status);
  r = await rest('POST', 'job_receipts', tB, { user_id: USERS.B.id, invoice_id: IB, expense_id: null, storage_path: USERS.B.id + '/' + IB + '/test-x3.jpg', bytes: 1000, mime: 'image/jpeg' });
  check('B can create an unlinked receipt on own invoice (expense null allowed)', accepted(r), 'status ' + r.status);
  const bReceiptNull = r.body && r.body[0] ? r.body[0].id : null;

  // Updates to receipt links.
  r = await rest('PATCH', 'job_receipts?id=eq.' + rA1, tA, { expense_id: eB1 });
  check('update: A cannot re-link own receipt to B expense', rejected(r) || updatedRows(r) === 0, 'status ' + r.status + ' rows ' + updatedRows(r));
  r = await rest('PATCH', 'job_receipts?id=eq.' + rA1, tA, { expense_id: eA2 });
  check('update: A cannot re-link IA receipt to IA2 expense', rejected(r) || updatedRows(r) === 0, 'status ' + r.status + ' rows ' + updatedRows(r));
  r = await rest('PATCH', 'job_receipts?id=eq.' + rA1, tA, { expense_id: null });
  check('update: A can unlink own receipt (null)', r.status < 300 && updatedRows(r) === 1, 'status ' + r.status);
  r = await rest('PATCH', 'job_receipts?id=eq.' + rA1, tA, { expense_id: eA1 });
  check('update: A can re-link own receipt to same-invoice expense', r.status < 300 && updatedRows(r) === 1, 'status ' + r.status);
  r = await rest('PATCH', 'job_receipts?id=eq.' + rA1, tB, { expense_id: null });
  check('update: B cannot modify A receipt (0 rows)', updatedRows(r) === 0 || rejected(r), 'status ' + r.status + ' rows ' + updatedRows(r));

  // Expense moved to another invoice (direct API). The app never does this, but RLS allows owner-level writes.
  r = await rest('PATCH', 'job_expenses?id=eq.' + eA1, tA, { invoice_id: IA2 });
  const moved = r.status < 300 && updatedRows(r) === 1;
  check('invariant: A cannot move expense eA1 (linked to receipt rA1) to IA2 via API', !moved, 'status ' + r.status + ' rows ' + updatedRows(r) + (moved ? ' [GAP: expense moved while receipt stays on IA]' : ''));
  if (moved) await rest('PATCH', 'job_expenses?id=eq.' + eA1, tA, { invoice_id: IA }); // restore for next tests

  // Expense update and delete by the other user.
  r = await rest('PATCH', 'job_expenses?id=eq.' + eA1, tB, { amount_cents: 1 });
  check('update: B cannot change A expense (0 rows)', updatedRows(r) === 0 || rejected(r), 'status ' + r.status + ' rows ' + updatedRows(r));
  r = await rest('DELETE', 'job_expenses?id=eq.' + eA2, tB);
  check('delete: B cannot delete A expense (0 rows)', updatedRows(r) === 0 || rejected(r), 'status ' + r.status + ' rows ' + updatedRows(r));
  r = await rest('DELETE', 'job_receipts?id=eq.' + rA1, tB);
  check('delete: B cannot delete A receipt (0 rows)', updatedRows(r) === 0 || rejected(r), 'status ' + r.status + ' rows ' + updatedRows(r));

  // Legitimate owner edits still work after the trigger: amount, description, kind, hours.
  r = await rest('PATCH', 'job_expenses?id=eq.' + eA1, tA, { amount_cents: 2222, description: 'TEST A1 edited', kind: 'equipment' });
  check('edit: owner changes amount, description and category', r.status < 300 && updatedRows(r) === 1 && r.body[0].amount_cents === 2222 && r.body[0].kind === 'equipment' && r.body[0].invoice_id === IA, 'status ' + r.status + ' rows ' + updatedRows(r));
  r = await rest('PATCH', 'job_expenses?id=eq.' + eA1, tA, { kind: 'labor', hours: 2, hourly_cost_cents: 3000, amount_cents: 6000 });
  check('edit: owner switches to labor with hours and rate', r.status < 300 && updatedRows(r) === 1 && r.body[0].hours === 2, 'status ' + r.status + ' rows ' + updatedRows(r));
  // Receipt deletion by the owner still works; the expense stays.
  r = await rest('DELETE', 'job_receipts?id=eq.' + rA1, tA);
  check('receipt delete: owner removes own receipt (1 row)', r.status < 300 && updatedRows(r) === 1, 'status ' + r.status + ' rows ' + updatedRows(r));
  const stillExpense = await rest('GET', 'job_expenses?id=eq.' + eA1 + '&select=id', tA);
  check('receipt delete: expense is kept', Array.isArray(stillExpense.body) && stillExpense.body.length === 1);

  r = await rest('POST', 'job_receipts', tA, { id: rA1, user_id: USERS.A.id, invoice_id: IA, expense_id: eA1, storage_path: USERS.A.id + '/' + IA + '/test-rA1b.jpg', bytes: 1000, mime: 'image/jpeg' });
  // Deletion protection: invoice with an expense and receipt cannot be deleted.
  r = await rest('DELETE', 'invoices?id=eq.' + IA, tA);
  const stillThere = await rest('GET', 'invoices?id=eq.' + IA + '&select=id', tA);
  check('deletion protection: A cannot delete IA while costs/receipts exist', rejected(r) && Array.isArray(stillThere.body) && stillThere.body.length === 1, 'status ' + r.status + ' invoice still present ' + (Array.isArray(stillThere.body) && stillThere.body.length === 1));
  r = await rest('DELETE', 'invoices?id=eq.' + IB, tB);
  const bStill = await rest('GET', 'invoices?id=eq.' + IB + '&select=id', tB);
  check('deletion protection: B cannot delete IB while its expense exists', rejected(r) && Array.isArray(bStill.body) && bStill.body.length === 1, 'status ' + r.status);

  // Private reads: B sees none of A's costs or receipts.
  r = await rest('GET', 'job_expenses?invoice_id=eq.' + IA + '&select=id', tB);
  check('private read: B sees 0 of A expenses', Array.isArray(r.body) && r.body.length === 0, 'rows ' + (Array.isArray(r.body) ? r.body.length : r.status));
  r = await rest('GET', 'job_receipts?invoice_id=eq.' + IA + '&select=id', tB);
  check('private read: B sees 0 of A receipts', Array.isArray(r.body) && r.body.length === 0, 'rows ' + (Array.isArray(r.body) ? r.body.length : r.status));
  const anonR = await rest('GET', 'job_receipts?select=id', ANON);
  check('private read: anonymous sees 0 receipts or is refused', rejected(anonR) || (Array.isArray(anonR.body) && anonR.body.length === 0), 'status ' + anonR.status);

  // Private storage: A uploads a file under own folder; B cannot read or list it; anonymous cannot read it.
  const path = USERS.A.id + '/' + IA + '/private-test.jpg';
  const up = await fetch(API + '/storage/v1/object/receipts/' + path, { method: 'POST', headers: { apikey: ANON, Authorization: 'Bearer ' + tA, 'Content-Type': 'image/jpeg', 'x-upsert': 'false' }, body: Buffer.from([0xff, 0xd8, 0xff, 0xd9]) });
  check('storage: A uploads receipt into own folder', up.status < 300, 'status ' + up.status);
  const bRead = await fetch(API + '/storage/v1/object/receipts/' + path, { headers: { apikey: ANON, Authorization: 'Bearer ' + tB } });
  check('storage: B cannot read A receipt file', bRead.status >= 400, 'status ' + bRead.status);
  const anonRead = await fetch(API + '/storage/v1/object/receipts/' + path, { headers: { apikey: ANON } });
  check('storage: anonymous cannot read receipt file', anonRead.status >= 400, 'status ' + anonRead.status);
  const aRead = await fetch(API + '/storage/v1/object/receipts/' + path, { headers: { apikey: ANON, Authorization: 'Bearer ' + tA } });
  check('storage: A can read own receipt file', aRead.status === 200, 'status ' + aRead.status);
  const bList = await fetch(API + '/storage/v1/object/list/receipts', { method: 'POST', headers: { apikey: ANON, Authorization: 'Bearer ' + tB, 'Content-Type': 'application/json' }, body: JSON.stringify({ prefix: USERS.A.id, limit: 100 }) });
  const bListBody = await bList.text();
  check('storage: B cannot list A folder', bList.status >= 400 || !bListBody.includes('private-test.jpg'), 'status ' + bList.status);
  const bDel = await fetch(API + '/storage/v1/object/receipts/' + path, { method: 'DELETE', headers: { apikey: ANON, Authorization: 'Bearer ' + tB } });
  const aStillThere = await fetch(API + '/storage/v1/object/receipts/' + path, { headers: { apikey: ANON, Authorization: 'Bearer ' + tA } });
  check('storage: B cannot delete A receipt file', aStillThere.status === 200, 'delete status ' + bDel.status);
  // Cleanup of the storage test object by its owner, then rows.
  await fetch(API + '/storage/v1/object/receipts/' + path, { method: 'DELETE', headers: { apikey: ANON, Authorization: 'Bearer ' + tA } });

  // Cleanup (test IDs only).
  sql("delete from job_receipts where id::text like 'd0000000-%' or storage_path like '%test-x%'");
  sql("delete from job_expenses where id::text like 'd0000000-%'");
  console.log(`\nSUMMARY ${pass}/${pass + fail} passed`);
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error('ERROR', e.message); process.exit(2); });
