# Recovery and migration plan (VoiceBill Pro)

Status: PLAN ONLY. Nothing in this document has been applied to production.
Each step marked **[OWNER APPROVAL]** needs your explicit approval first.

## 1. What the backup contains and does not contain

Produced by `scripts/termux-backup.sh` (version 2), encrypted with AES-256 on the phone.

| Included | Not included |
|---|---|
| Rows of profiles, invoices, line_items, subscriptions, usage, ai_requests, demo_requests, feedback, invoice_signatures, job_request_hits, leads, price_list, waitlist | Database functions (`create_invoice` and others), RLS policies, grants, triggers |
| invoice_payments (present only if migration 0011 is applied; absent in production today, so it is recorded as absent) | Schema (tables, indexes, constraints). Only the migration files in the repo describe it |
| Auth users: id, email, metadata, timestamps. Password hashes are NOT returned by the admin API | Password hashes and sessions. Restored users would need to reset passwords |
| SHA-256 manifest and COMPLETE marker | Storage bucket `logos` (business logos) |
| | Stripe data (lives in Stripe; subscription state is copied only through the subscriptions table) |
| | Vercel environment variables and deployment history |

Consistency limit: the export reads over the API while the live site may write. The script fails if a table's total changes mid-run, so a COMPLETE result means each table was internally consistent during its own pass. It is **not** one transaction-consistent snapshot across tables. For a consistent snapshot, use point-in-time recovery or `pg_dump` with a single transaction, which needs the database password.

## 2. Limitations to accept or fix

1. **No provider backup on the Free plan.** Supabase does not keep automatic backups for Free projects. The encrypted export is currently the only copy. Recovery from a bad migration or deleted rows is therefore limited to what the export contains. Upgrading to Pro enables daily backups and point-in-time recovery, but it costs money, so it needs your explicit decision.
2. **The encryption passphrase is critical.** Without it the backup cannot be opened by anyone. Store it in a password manager or on paper in a secure place, separate from the backup file.
3. **Cloud copy not verified by this assistant.** The Google Drive copy has to be checked on your side (section 5).
4. **Auth users cannot be fully restored.** Password hashes are not exported. Restored accounts would require password resets or magic links. Stripe customer and subscription IDs stay in the `profiles` and `subscriptions` tables, so billing links survive a restore only if those rows are restored too.
5. **Schema and functions are not in the export.** A restore must first recreate the schema from the repo migrations, in order, and the production function bodies must match the repo. Production has not been compared to the repo from here.
6. **Not run on Android production yet.** The script was tested on Linux only. The first production run on the phone is the real test of Termux compatibility.

## 3. Restore rehearsal (not production)

Purpose: prove that the backup can actually be read and loaded, before anyone relies on it.

- **Target:** the local Supabase sandbox only, on a new empty database. Not the VoiceBill Pro project, not DevClient AI, no third Supabase project.
- **Steps:**
  1. Decrypt the archive on the phone or a laptop, and verify SHA-256 against the manifest.
  2. Recreate the schema in the sandbox by applying the migrations in repo order, excluding 0011 (matching production today).
  3. Load the JSON files in dependency order: profiles, subscriptions, invoices, line_items, then the other tables. Use the service key in the sandbox only.
  4. Compare row counts and checksums of key columns (invoice totals, invoice numbers, customer names) against the export.
- **Success criteria:** row counts match each JSON file; invoice totals and next_invoice_number are unchanged; no duplicate invoice numbers per user.
- **Status:** not yet run. This is the recommended next step, and it costs nothing.

### Rehearsal finding (local, synthetic data)
- Inserting into `auth.users` fires trigger `on_auth_user_created` (migration 0001, function `handle_new_user`). It automatically inserts a `profiles` row and a `subscriptions` row for the new user, with default values.
- A restore that inserts `auth.users` first, then `profiles`, fails with a duplicate primary key on `profiles`. The first attempt rolled back cleanly and left the target empty.
- A real recovery must either disable that trigger for the restore session, or restore profiles and subscriptions with upsert, so the exported values replace the defaults. It must not leave default subscription rows in place.
- Status: fix not yet applied or tested. Requires owner approval for a revised rehearsal run.

## 4. Migration plan: migration 0015 only (0011 excluded)

Decision recorded: keep 0011 absent; apply only 0015.

### Why applying 0015 before the app is safe
- 0015 replaces `create_invoice(jsonb, jsonb)` with the same signature and return type (`uuid`). The current production app keeps working.
- When no key is sent, the function behaves like the old one (tested on the local copy: online path succeeded with a null key).
- 0015 does not reference `invoice_payments` (grep and a local test without 0011 both confirmed this).
- The new column is nullable, so existing rows are unchanged.

### Prerequisites (all required)
1. Restore rehearsal in section 3 passed. **[OWNER APPROVAL]** to confirm.
2. Backup from the phone is verified (section 5). **[OWNER APPROVAL]** to confirm.
3. Read-only checks C1–C9 in `supabase/checks/0015_readonly_production_checks.sql` were run in the production SQL editor, and the results were reviewed. Expected: `column_present = 0`, `index_present = 0`, `invoice_payments_table = null`, `has_key_logic = false`, RLS on for all four tables.
4. Row counts recorded (invoices, line_items, profiles, subscriptions).
5. Low-traffic window chosen, with no active invoice creation in progress.
6. Rollback file `supabase/rollback/0015_down.sql` reviewed.

### Apply steps **[OWNER APPROVAL for each]**
1. In the Supabase SQL editor for VoiceBill Pro, paste the contents of `supabase/migrations/0015_invoice_request_key.sql` and run it once. Do not run 0011.
2. Re-run checks C2 and C4: expected `column_present = 1`, `index_present = 1`, `has_key_logic = true`.
3. Re-run C5 row counts: invoices, line_items, profiles and subscriptions must match the numbers recorded before. Invoices may increase only by real activity during the window.
4. Smoke test with a test account (not a customer account): create one invoice online, then call it again with the same key and confirm one row. Delete the test invoice afterwards.
5. **Only after steps 1–4 pass:** deploy the application from the offline branch, after it is merged to `main` with approval.

### Stop conditions
- Any error when running 0015: stop, do not retry blindly, send me the error text (no keys).
- Any row count drops: stop and roll back (section 6).

## 5. Verify the cloud copy (you, on the phone and Drive)

I cannot access Google Drive from here, so these checks must be done on your side:

1. Record the SHA-256 of the encrypted archive **from the phone** before upload (it should match the value shown when it was created).
2. In Google Drive, download the file back to a new empty folder on the phone (not Downloads if avoidable).
3. Compute its SHA-256 and compare with step 1. They must match exactly.
4. Decrypt the downloaded copy with the passphrase. Run the archive verification. Confirm `COMPLETE.txt` and `MANIFEST.sha256` are present, and that `sha256sum -c MANIFEST.sha256` shows OK for every file.
5. Check the file size is not zero, and that the Drive file is the one you intended (name and date).
6. Remove the decrypted copy from the phone once verified. Keep the encrypted copy.

Report only the SHA-256 matches and the pass/fail results, never the passphrase or key.

## 6. Rollback

Order matters. Roll back the application first, then the database.

1. **Application:** in Vercel, promote the previous production deployment (`bbfb50e` or `7926643`) to production. **[OWNER APPROVAL]**
2. **Database (only if needed):** run `supabase/rollback/0015_down.sql` in the SQL editor. **[OWNER APPROVAL]**
   - It restores the old `create_invoice` body and removes the key column and index.
   - It does not delete invoices, customers or subscriptions.
   - Invoices created after 0015 keep their rows but lose their key. A retry after rollback could create a duplicate. This is why the app is rolled back before the database.
3. Verify with checks C2 and C4 and the row counts.
4. Keep `invoice_payments` absent. Do not drop it unless the owner decides so.

If the backup itself is needed for recovery: restore to a new empty database first, verify it, and only then decide how to bring data back. Never overwrite production tables from the export without a separate approval.

## 7. Future decisions (need your approval, cost money or are irreversible)

- Upgrade to Pro for daily backups and point-in-time recovery (costs money).
- Apply migration 0011 (changes card-payment behaviour; see docs/production-release-plan.md section 5).
- Merge the offline branch into `main` and deploy.
- Use `pg_dump` for a consistent snapshot (requires the database password; it is safe to reset only after checking no other connection depends on it).
- Apply migration 0015 to production.

## 8. Open risks

- Free plan has no provider-side backup; the export is the only copy.
- Auth password hashes are not recoverable from the export.
- Functions, policies and grants are not in the export; they must come from the repo, and production has not been compared to the repo.
- Offline on-device speech recognition is not verified on any device.
- Stripe checkout, webhooks, real AI parsing and real email have not been tested in production.
- DevClient AI: not inspected from here; keep it paused and untouched.
