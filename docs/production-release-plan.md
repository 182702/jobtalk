# Production release plan (VoiceBill Pro)

Status: PREPARED, NOT EXECUTED. Nothing here has been applied to production.
Owner approval is required before each step marked **[OWNER APPROVAL]**.

Constraints: do not delete, pause or modify either Supabase project (VoiceBill Pro and DevClient AI). No third project. No new costs. Keep production commit `7926643` / `bbfb50e` available for rollback.

## 1. Current production state

- Production code: `main` = `bbfb50e`. Rollback targets: `7926643` (before the industrial redesign) and tag `backup/production-main-bbfb50e`.
- Database migrations applied in production: 0001–0010 and 0012–0014.
- **Migration 0011 (`invoice_payments`) is not applied.** This was an explicit owner decision when the redesign was released ("Option 1: release the industrial redesign without running migration 0011", commit `fc2f7ee`). The code falls back without the table:
  - Card payments mark the whole invoice paid (no payment rows).
  - Payment history, partial payments and payment exports stay hidden.
  - Existing invoice statuses are not rewritten.
- **Migration 0015 (`invoice_request_key`) is not applied.** Offline sync needs it for server-enforced duplicate protection. The offline branch sends `client_request_id`; without 0015 the server ignores it, so duplicate protection is **not** active in production. This is the main reason 0015 must be applied before offline sync is released.

## 2. Dependencies

- 0015 depends only on `invoices` and `create_invoice` (0002). It does **not** depend on 0011.
- 0011 depends on `invoices` and `auth.users` only.
- Neither migration changes `profiles`, `subscriptions`, or existing invoice/customer rows.
- 0011 enables RLS on `invoice_payments` and revokes UPDATE on it from `authenticated` and `anon`.
- 0015 adds one nullable column, one partial unique index, and replaces `create_invoice` (same signature; it adds a row lock on `profiles` and returns the existing invoice when the key matches).

## 3. Verified on a local rehearsal copy only (`migcheck`)

Rehearsal database: a local copy in the sandbox. The production Supabase projects were not accessed.

| Check | Result |
|---|---|
| Row counts and content checksums (invoices, line_items, profiles, subscriptions) before and after applying 0011 then 0015 | Identical |
| Rollback of 0015 (`supabase/rollback/0015_down.sql`) | Runs cleanly; 0011 data untouched |
| Re-apply 0015 after rollback | Runs cleanly |
| Anonymous role sees invoices or payments | 0 rows |
| Account A reads only its own invoices | Yes |
| Account B reads or inserts against account A's invoices | 0 rows / blocked |
| Account A adds a payment to its own invoice | Allowed |
| Account A changes its own plan (subscriptions) | Blocked (0 rows changed) |
| Old invoice totals and statuses | Unchanged |
| Duplicate key sent 3× | 1 row |
| Four identical concurrent calls | 1 row, contiguous numbers |

Notes on the rollback check: the rollback drops `invoices.client_request_id` and its index. Invoices created **after** 0015 keep their rows but lose the key, so a retry after rollback could create a duplicate. Roll back 0015 only if the app is also rolled back to a build that does not send the key.

Known limits: the rehearsal used `pg_dump` (3 non-fatal restore errors, mostly roles and extensions) and default Supabase grants were recreated by hand. A dashboard check of production's grants and function body is still required (section 4, step P1).

## 4. Production execution order **[OWNER APPROVAL for each step]**

**Step P0 – Backup**
1. In the Supabase dashboard for the VoiceBill Pro project, confirm daily backups / point-in-time recovery are on. Note the time of the most recent backup. Do not change the plan.
2. Download a logical backup (dashboard export or `pg_dump` from the project's connection string, stored only on your own device). Record its SHA-256.

**Step P1 – Read-only pre-checks (SQL editor, SELECT only)**
- `select pg_get_functiondef('public.create_invoice(jsonb,jsonb)'::regprocedure);` — should match 0002.
- `select to_regclass('public.invoice_payments');` — expected null today.
- `select column_name from information_schema.columns where table_name='invoices' and column_name='client_request_id';` — expected none.
- `select count(*) from public.invoices;` and the same count for `line_items`, `profiles`, `subscriptions`. Save the numbers.

**Step P2 – Apply migration 0011** (creates `invoice_payments`, policies, revokes UPDATE). Paste the file `supabase/migrations/0011_payments.sql` into the SQL editor and run it once. Only if you decide to enable payments (see section 5).

**Step P3 – Apply migration 0015** (`supabase/migrations/0015_invoice_request_key.sql`). Run once. Do not run it twice in a different order.

**Step P4 – Verify (SELECT only)**
- Row counts from P1 are unchanged.
- `select indexname from pg_indexes where indexname='invoices_user_client_request_key';` — one row.
- Function definition now contains `client_request_id`.
- Use a test account (not a customer account) to create one invoice twice with the same key. Expect one row. Delete the test invoice afterwards.

**Step P5 – Deploy the application** (Vercel) **[OWNER APPROVAL]**: production deploys from `main`, so this requires the offline branch to be merged first, which also needs approval. Deploy only after P3–P4 pass.

**Step P6 – Smoke tests** on production with a test account: sign-in, create an invoice by typing, view invoice, Stripe checkout is not tested here unless you approve a paid test.

## 5. Decision needed before P2

Applying 0011 changes behaviour for existing users:
- Card payments start creating payment rows instead of marking the whole invoice paid.
- Partial payments and payment history appear.
- Existing hand-marked paid invoices and card-paid invoices stay `paid` (verified in the rehearsal).

If you prefer no behaviour change, skip P2 and keep the table absent. The code tolerates that (section 1). Then only 0015 is applied.

## 6. Rollback

Order (reverse): (1) Revert the Vercel deployment to `7926643` or `bbfb50e` (Vercel dashboard → Deployments → Promote to production). (2) Only if necessary, run `supabase/rollback/0015_down.sql` in the SQL editor. (3) Do not drop `invoice_payments` unless you have confirmed you have no payment data you need — dropping it deletes payment rows. Prefer leaving 0011 in place.

The rollback file restores the old `create_invoice` body and removes the key column and index. It does not delete invoices.

## 7. Android steps (phone only)

1. Open the Supabase dashboard in your phone browser. Select the VoiceBill Pro project (not DevClient AI).
2. Settings → Database → Backups. Confirm the latest backup time. Note it.
3. Open SQL Editor. Run the read-only checks from P1. Copy the results into a note.
4. Tell me the results so I can confirm they match this plan. **Do not run any write yet.**
5. [OWNER APPROVAL] When you approve, run the file for 0011 (only if decided), then 0015, pasting each file as a whole and running once. Stop if any error appears and send me the message text (not secrets).
6. Re-run the P4 checks.
7. [OWNER APPROVAL] Vercel → VoiceBill Pro → Deployments → choose the new production deployment → Promote. Keep the previous deployment for rollback.
8. Test with a test account: sign-in, create an invoice, view it.

Never paste API keys, Stripe keys, or database passwords into chat.

## 8. Open items and remaining risks

- Offline on-device speech recognition is **not verified** on any device. The UI now says so.
- Stripe checkout, webhooks, real AI parsing and real email were not tested (they cost money or need live keys).
- Production grants and the function body are not verified from here; P1 must confirm them.
- The offline branch is not pushed or merged. Nothing here changes production.
