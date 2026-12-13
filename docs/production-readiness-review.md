# Production readiness review (VoiceBill Pro, offline invoices and migration 0015)

Status: REVIEW ONLY. Nothing has been applied to production, merged, pushed or deployed.
Owner approval is required for every step marked **[OWNER APPROVAL]**.

Constraints: keep both Supabase projects untouched; no third project; no new costs; keep DevClient AI paused and untouched; production rollback targets `7926643` and `bbfb50e` remain available.

## 1. Read-only production checks

File: `supabase/checks/production-readiness-readonly.sql` (committed locally). It contains only SELECT statements; a scan found no write keywords. It ran without errors against the local rehearsal copy.

What it checks:
- **R1–R2:** database name, server version, and that the expected tables exist.
- **R3:** migration markers. `invoice_payments` must be absent (0011 not applied). The `client_request_id` column and index must be absent before 0015.
- **R4–R6:** `create_invoice` fingerprint, security-definer setting, search path, and who may execute it. Reference values from the rehearsal are in the file header.
- **R7–R9:** row security, the full policy list, and table privileges for `anon` and `authenticated`.
- **R10–R11:** triggers (only `on_auth_user_created` expected) and the foreign-key count.
- **E1–E5:** counts, invoice total sum, duplicate invoice numbers, orphan records, and a subscription fingerprint (md5, no Stripe IDs shown).

How to run: open the Supabase SQL editor for the VoiceBill Pro project and run each numbered block separately. Send only the numbers, true/false values and md5 strings. Do not send names, emails, keys or passwords.

**Expected before deployment:** R3 shows `invoice_payments_present = false` and both 0015 markers at 0. R4 shows the pre-0015 fingerprint `5e87220e…`, with `has_key_logic = false`.

## 2. Code review: request keys in offline synchronization

Files reviewed: `lib/offline/repo.ts`, `lib/offline/sync.ts`, `lib/invoice.ts`, `app/api/invoices/route.ts`, `components/NewInvoice.tsx`.

**Confirmed correct (offline path):**
- **Generation:** `enqueue` assigns `requestId` from `crypto.randomUUID()` (version 4 UUID). It's written to the encrypted local queue before any network call, so a key survives an app restart.
- **Reuse:** `runSyncOnce` sends `client_request_id: item.requestId` on every attempt. The `sending` copy keeps the same `requestId`, so retries reuse the key.
- **Lost reply:** a network exception leaves the item `pending` with the same key. The next sync sends the same key, and the server returns the original invoice.
- **Server failure (500):** the item becomes `failed` but stays queued. The next sync retries with the same key.
- **Success:** the item is removed only after a 200 response.
- **Stuck items:** `listQueue` has no status filter, so items left in `sending` after a crash are retried, not stranded.
- **Account isolation:** items are listed per owner. A different account's items are never sent.
- **Server validation:** `draftSchema` accepts only a valid UUID for `client_request_id`. `draftToRpcPayload` passes it to `create_invoice`.
- **Route:** `app/api/invoices/route.ts` uses the user-scoped client, so `auth.uid()` applies. It has no plan-limit check, so a retry can't be refused after a first success.

**Remaining gaps (not offline-path defects, but risks):**
1. **Online path has no key.** `NewInvoice.tsx` posts to `/api/invoices` without `client_request_id`. If the response is lost after the server saved the invoice, the user sees "Couldn't reach the server" and may save again, creating a duplicate. The button is disabled while busy, which prevents rapid double taps only.
   - Recommended fix: generate one key per editor session and send it with every save attempt. This needs your approval because it changes application code.
2. **Permanent 400 retries.** A queued item that the server rejects with 400 (for example, a field the schema no longer accepts) is retried on every sync and never succeeds. It stays visible as failed, so no data is lost, but the user must delete it manually.
3. **Same key, different payload.** A retry with a different payload returns the original invoice and does not update it. This is documented behaviour. The app never sends a changed payload under an existing key, because queued drafts are immutable.
4. **Post-save side effects repeat on retry.** After `create_invoice`, the route updates the estimate type and records prices again. Both are idempotent in practice, but this has not been tested against the real route.
5. **Local storage limit.** Queued drafts are encrypted on the phone. If the phone is lost while unlocked, the drafts can be read. This was already documented.

## 3. Isolated HTTP integration test plan

Purpose: test the real route and the real database function together, over HTTP, against the local rehearsal stack only. No production URL, no production key.

**Environment (local only):**
- Local Supabase sandbox (`127.0.0.1:54321`) with the rehearsal database, 0015 applied.
- Application built locally and started on a local port, with the sandbox URL and the sandbox anon key. Never the production values.
- Test accounts: synthetic restored accounts A and B only.

**Test cases (HTTP level):**

| ID | Case | Pass condition |
|---|---|---|
| H1 | POST `/api/invoices` with key, signed in as A | 200 with `id`; one row with that key |
| H2 | Same request repeated 3 times | Same `id` each time; one row; counter moved once |
| H3 | Eight parallel POSTs with the same key | One distinct `id`; one row; counter +1 |
| H4 | Eight parallel POSTs with eight keys | Eight distinct rows; contiguous unique numbers |
| H5 | Same key, different payload | Original returned; no new row; original unchanged |
| H6 | Same key, account B | B gets its own invoice; A's unaffected |
| H7 | POST without key (old client) | 200; key null; counter +1 |
| H8 | POST with malformed key | 400 from the schema; no row |
| H9 | POST with no session | 401; no row |
| H10 | Simulated lost reply: send request, drop the response, resend same key | One row total |
| H11 | Simulated server 500 after RPC (stop the function call path with a test double) | Client sees 500; retry with same key returns the original row |
| H12 | Offline sync: enqueue a draft in the test harness, go "offline", return online, sync | Exactly one row per draft; queue empty |
| H13 | Rollback state: after 0015 rollback, same key twice | Documents the known loss of protection (expected two rows); used only to confirm the rollback order rule |

**Execution steps:** start the local stack; apply 0015 to a fresh copy; start the local app; run the HTTP test script (to be written) against `127.0.0.1` only; record results; drop the test copy.

**Not covered by this plan:** Stripe, email, AI parsing, real Vercel routing, mobile browser behaviour, real network loss.

## 4. Deployment sequence and rollback

**Recommended order (each step needs [OWNER APPROVAL]):**
1. **Backup:** confirm the encrypted backup from the phone is verified (already done on the phone; cloud copy still to be verified).
2. **Read-only checks:** run `production-readiness-readonly.sql`. Confirm the pre-0015 expectations.
3. **Apply 0015 to production** in the SQL editor, once. Safe before the app deploy, because the old app sends no key and the new function accepts that.
4. **Post-0015 checks:** R3 and R4 show the new values; E1–E4 match the pre-apply numbers (except real activity during the window).
5. **Smoke test with a test account** (created by you, not a customer): create one online invoice; repeat with a key; confirm one row.
6. **Deploy the application** from the offline branch, only after it is merged to `main` with your approval. Use Vercel's production deployment, keeping the previous one for rollback.
7. **Post-deploy smoke test:** sign in, create an invoice by typing, view it, sign out.

**Rollback (reverse order):**
1. **Application first:** in Vercel, promote `bbfb50e` (or `7926643`) to production. [OWNER APPROVAL]
2. **Database only if needed:** run `supabase/rollback/0015_down.sql` in the SQL editor. [OWNER APPROVAL] This removes the key column and index and restores the 0002 function. It does not delete invoices, customers or subscriptions. The rehearsal confirmed that data is unchanged, but it also confirmed that keyed retries stop being protected after rollback.
3. Verify with R3, R4 and E1–E4.

**Why this order matters:** rolling back the database first would leave the new app sending keys to a function that no longer accepts them (they would be silently ignored), and duplicate protection would disappear while the app still expects it.

## 5. Risks and blockers

**Blockers (must be cleared before production deployment):**
- **B1:** Production read-only checks have not been run. Production's policies, grants and function body are unverified.
- **B2:** The offline branch is not merged or deployed, so the request-key code is not yet in production.
- **B3:** The Android cloud copy of the backup is not yet verified (SHA-256 of the Drive copy vs the original).
- **B4:** The HTTP integration test plan (section 3) is written but not yet executed.
- **B5:** Owner approval for each production step.

**Accepted risks (documented; mitigations shown):**
- **R1 – Online double-save:** no key on the online path. Mitigation: busy button; recommended code change (section 2, item 1) needs approval.
- **R2 – Free plan, no provider backups:** the encrypted export is the only copy. Mitigation: verify the cloud copy; restore rehearsal passed locally.
- **R3 – Auth password hashes not in backup:** restored users must reset passwords.
- **R4 – Export is not a transaction-consistent snapshot:** the script fails if counts change during the run; re-run when quiet.
- **R5 – Rollback loses duplicate protection:** mitigated by the rollback order rule.
- **R6 – Offline voice recognition not verified on any device:** the UI says so.
- **R7 – Stripe, email and AI parsing not tested end-to-end:** they cost money or need live keys; not run.
- **R8 – Phone-lost-while-unlocked exposure:** documented limitation.
- **R9 – Permanent 400 retries:** items stay visible as failed; the user removes them.

**Not verified from this environment:** production state, Vercel environment variables and their names, DevClient AI status, Google Drive copy, Termux behaviour on the phone for the final script version.
