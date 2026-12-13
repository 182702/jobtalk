# Migration 0015: deploy and rollback plan

**Status: NOT applied to production. Apply only after the owner approves this plan in writing.**

## What it changes

- Adds `invoices.client_request_id` (uuid, empty for every existing invoice).
- Adds a unique index on `(user_id, client_request_id)` where the key is not empty.
- Replaces `create_invoice(p_invoice, p_items)` with a version that returns the existing invoice
  when the same key comes back for the same account. Everything else in the function is the same as 0002.

It does not change any existing row, any other function, any table permission, or any other table.
It does not depend on migration 0011.

## Before anything runs (read-only checks in the production SQL editor)

1. Confirm the current function matches 0002:
   `select pg_get_functiondef('public.create_invoice(jsonb,jsonb)'::regprocedure);`
   If the body differs from `supabase/migrations/0002_invoice_language.sql`, stop and send it to the owner.
2. Confirm the column does not exist yet:
   `select column_name from information_schema.columns where table_name = 'invoices' and column_name = 'client_request_id';` (expect no rows)
3. Confirm a recent backup exists in the Supabase dashboard (Database → Backups). Do not start the
   migration without one.
4. Confirm the owner has approved a time window. The index build locks `invoices` for writes for a
   moment. The table is small, so this should take well under a second, but do it when no one is creating invoices.

## Apply (after approval)

1. Run `supabase/migrations/0015_invoice_request_key.sql` once, in the production SQL editor. Nothing else.
2. Run the read-only checks from "Verify" below.
3. Only then deploy the app release that sends request keys. The order matters: an app that sends
   keys before 0015 is applied gets no protection against duplicates.

## Verify (read-only, no test invoices)

- `select count(*) from information_schema.columns where table_name='invoices' and column_name='client_request_id';` → 1
- `select indexname from pg_indexes where indexname = 'invoices_user_client_request_key';` → one row
- `select pg_get_functiondef('public.create_invoice(jsonb,jsonb)'::regprocedure);` → contains `client_request_id`
- `select has_function_privilege('authenticated', 'public.create_invoice(jsonb,jsonb)', 'execute');` → true (unchanged)
- Do not create or edit invoices to test. The duplicate protection was tested on the local sandbox.

## Rollback (if something is wrong)

1. Roll back the app release first (the app must not send keys that the database no longer checks).
   An app that sends keys to the old function is harmless, so this step is optional for data safety.
2. Run `supabase/rollback/0015_down.sql` in the production SQL editor, once. It restores the 0002
   function, drops the index, and drops the column. It does not touch any other data.
3. Run the verify checks again. The column should be gone and the function should match 0002.

The rollback was tested on the local sandbox database only: apply, rollback, reapply.

## Risks

- A lost request key only means the duplicate protection is off for that invoice. Nothing is deleted.
- If two identical requests arrive at the same moment, the profile row lock serializes them. The
  concurrent test on the local sandbox produced one invoice and no skipped invoice numbers.
- Invoice numbers come from the same counter as before. The key check happens before the counter moves,
  so a repeated request does not use up an invoice number.
