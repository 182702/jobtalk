# VoiceBill Pro: consolidated release runbook

Status: PREPARED, NOT APPROVED. Nothing here has been run against production.
Every step marked APPROVAL needs an explicit owner "yes" in chat. Phone steps: `docs/android-release-checklist.md`.
Commit and branch: the final commit ID and `feature/cost-tracking` are in the release report (local only, never pushed).

## 1. What is in this release
- Job costs per invoice: expenses, labor (private hourly rate), subcontractors, receipts (private storage), profit and loss alerts.
- Customer signing lock: contractor re-authentication before private access is restored.
- Offline drafting: first-visit customer caching, 12-hour trust window, account switching, exact-once sync.
- Security fixes made in this cycle: signing lock cannot be cleared without the password; reminder cron fails closed;
  customer signing page receives only customer-visible fields; error logs keep only messages and codes.
- Financial fix: a labor entry with no amount, hours or private rate is reported as incomplete, never as a clean profit.
- Layout: checked at 320, 360, 390, 412, 430 portrait and two landscape sizes (147/147 checks).

## 2. Database order (APPROVAL at each step)
Production currently (records of 2026-12-14 to 2026-12-18): 0015 and 0016 verified. 0017 skipped by decision.
0018 and 0019 not applied.

| Step | Action | Why this order |
|---|---|---|
| D0 | Read-only: `supabase/checks/production-state-reconcile-readonly.sql` (R1 to R9). Confirm `create_invoice` md5 `a4c9278251fe9902afcaf52ca75a5e69`. | Stop if production differs from the rehearsed state. |
| D1 | Read-only: `supabase/checks/0018-preflight-readonly.sql`. | Job tables absent, dependencies present, storage columns present. |
| D2 | Fresh encrypted backup (section 3). | Recovery point before any schema change. |
| D3 | APPROVAL: apply `supabase/migrations/0018_job_costs.sql` inside ONE `begin; ... commit;` script. | Additive. The old app ignores the new tables. |
| D4 | Read-only: `supabase/checks/0018-post-verify-readonly.sql`. Every row PASS. | Confirms RLS, grants, bucket, counts. |
| D5 | APPROVAL: apply `supabase/migrations/0019_signing_lock.sql` inside ONE `begin; ... commit;` script. | **Mandatory before the new code is promoted.** The new proxy fails closed without this table. |
| D6 | Read-only: `signing_locks` exists, RLS on, and `has_table_privilege('authenticated','public.signing_locks','DELETE')` is **false**. | Confirms the security fix in migration 0019. |
| D7 | Row counts vs the last baseline (profiles 17, invoices 4, line_items 12, price_list 12). | No data lost or changed. |

Rollback limits:
- 0018: `supabase/rollback/0018_down.sql` refuses while any expense or receipt exists. Removing receipt files needs the
  owner to delete them in the app first. Use only on empty tables.
- 0019: `supabase/rollback/0019_down.sql` refuses while any lock is active. Run it only after the app is rolled back to a build
  that does not read `signing_locks`. Running it while the new build is live locks every signed-in contractor out.
- Neither migration changes existing invoices, customers or payments. Rollback of the app alone needs no database change.

### 2a. Formatting exception: create_invoice md5 (reconciled)

The production `create_invoice(jsonb,jsonb)` function text differs from the rehearsed text only by
accumulated leading indentation. Reported read-only result (ChatGPT, against production, 2026-12-21):
`md5(pg_get_functiondef(...))` = `48f75404b4eb3a2cd5ac546d8f961dd9`. After removing the accumulated indentation,
the text gives `a4c9278251fe9902afcaf52ca75a5e69` (expected) and `prosrc` md5 `22b96134fc3a517a04c4e28dd528b360`.

Verified locally against migration 0015 (`supabase/migrations/0015_invoice_request_key.sql`, function block only):
- Sandbox Postgres 17.11: functiondef md5 `a4c9278251fe9902afcaf52ca75a5e69`, prosrc md5 `22b96134fc3a517a04c4e28dd528b360`, length 2083.
- Throwaway Postgres 15.8 container (removed afterward): same functiondef md5, so the server version does not change the hash.
- Whitespace-only variants (CRLF, trailing spaces, tabs) each give different hashes, so a paste that alters whitespace
  is a real way to get a different md5. The production text is therefore a formatting variant, not a logic variant.
- The function body has no multi-line string literals and no nested dollar quoting. Its only multi-line text is inside
  `--` comments, so leading-whitespace changes cannot change behavior.

Decision: this is an accepted formatting exception. The production function is NOT overwritten. Do not run
`create or replace` on it for this release. The expected md5 applies to the rehearsed text; production is
functionally identical. Re-verify with the R3 query before 0018 and record the value. Limitation: the raw production
text was read by ChatGPT, not by this repository; the reconciliation is as reported.

## 3. Backups and recovery
- Tool: `scripts/termux-backup.sh` (read-only export, checksums, GnuPG AES-256). Procedure: `docs/restore-verification-log.md`.
- Recovery point before this release: `20261218T0233Z` (14/14 checksums, encryption verified, two identical local copies).
  **OPEN:** independent Google Drive recovery check not recorded.
- Required: a fresh backup within 24 hours before D3, and the Drive download checked by SHA-256 before D3.
- Store only in private Termux storage and Google Drive. Never in public Downloads. Never print the service-role key.

## 4. Current production and rollback target
- Two records disagree: `docs/release-checklist.md` names `BUEiKoAL6` at commit `bbfb50e`; `docs/0018-runbook-v2.md`
  names `dpl_ABLo…` at `main` `3d22874`. **Confirm the Current deployment in Vercel first** and record its ID and commit.
- That Current deployment is the rollback target. Promotion of it is instant and changes no data.

## 5. Vercel projects
| Setting | Primary (`voicebillpro` / www.voicebillpro.com) | Secondary (`voicebillprocom.vercel.app`) |
|---|---|---|
| Production branch | `main` (owner-confirmed) | **Not verified** |
| Auto-assign custom production domain | Disabled (owner-confirmed) | **Not verified** |
| Ignored Build Step | "Only build production" (owner-confirmed) | Owner-confirmed earlier; re-check |
| Shares the production Supabase project | Yes | Yes (confirmed) |
| Reminder cron | Daily 15:00 UTC | Returns 500 (service-role key missing) |

**Decision D-SEC:** Leave the secondary on its current build, or disable its auto-assign, or retire it later (separate plan).
Merging to `main` builds the secondary too. If its domain auto-assigns, the new code reaches its visitors when promoted.

## 6. Environment variables (names only)
Set in Vercel Production scope. Never paste values in chat or commits. Source of truth: `.env.example`.
- Required: `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`, `NEXT_PUBLIC_APP_URL`,
  `CRON_SECRET`, `ADMIN_EMAILS`, `RESEND_API_KEY`, `EMAIL_FROM`, `SIGNUP_NOTIFY_EMAIL`, `ANTHROPIC_API_KEY`.
- Stripe: `STRIPE_SECRET_KEY` (live), `STRIPE_WEBHOOK_SECRET`, `STRIPE_CONNECT_WEBHOOK_SECRET`, `STRIPE_PRICE_SOLO`.
- Must NOT be set in production: `STRIPE_API_HOST` (test mock hook).
- Fee: `PLATFORM_FEE_BPS` unset or 0 unless the owner approves a fee.
- Preview scope: must not hold the production service-role key, live Stripe, Resend or Anthropic keys (guard in `lib/deploy-guard.ts`).

Checks you can make without secret values: Vercel shows names and scope; Stripe dashboard shows webhook endpoints
(each must point at this app's `/api/stripe/webhook` and `/api/stripe/connect-webhook`); Resend shows the sending domain as verified.
Not verifiable from the sandbox: live Stripe and Resend behaviour (tested with mocks only).

## 7. Promotion order (APPROVAL at each step)
1. D0 to D7 complete (section 2). Backup and Drive check complete (section 3).
2. Merge `feature/cost-tracking` into `main` (`--no-ff`). Both projects build; neither is promoted.
3. Both builds Ready. Current deployment IDs recorded (section 4).
4. Smoke test the new build's own URL with a fictional account only, or after promotion if sign-in on that URL is not allowed.
5. Promote the primary build **outside 14:30 to 15:30 UTC** (reminder cron at 15:00 UTC).
6. Smoke test www.voicebillpro.com (section 8). Watch logs 60 minutes.
7. The secondary: only with its own decision (D-SEC).

## 8. Post-deploy smoke tests (fictional account; no real customer data changed)
- Sign in; dashboard numbers; invoice list; open an invoice; saved prices in Settings.
- Create one estimate and one invoice by voice note offline and online; sync once; no duplicate.
- Add a material cost and a labor cost to a fictional invoice; profit or incomplete warning shows; customer public page has no cost data.
- Public invoice link opens; no owner account data in its HTML.
- Signing: open the signing screen for a fictional invoice, then confirm refresh and Back return to the lock screen.
- Reminder cron: confirm the 15:00 UTC run succeeds in the logs (do not trigger a manual send).

## 9. Emergency rollback
| Symptom | Action | Data effect |
|---|---|---|
| Sign-in, invoice list or open fails; save fails; sustained 500s | Promote the rollback target in Vercel (section 4). | None. |
| Signing lock traps a contractor | Owner signs in and enters the password on the lock screen. If the password is lost, use Supabase password reset, then sign in. | None. |
| Reminder cron refused (401) | Set `CRON_SECRET` in Vercel Production, redeploy. | None. The cron was refused, not sent. |
| Need to undo the database | Only after the app is rolled back: 0019 down, then 0018 down (guards apply). | Refused while rows exist. |

After any rollback, `main` still holds the new code. Do not force-push. Revert with a new commit, then get approval for promotion.

## 10. Decisions that need the owner
- D-0017: keep migration 0017 unapplied (current decision) or apply it. It is not needed by 0018 or 0019.
- D-SEC: the secondary project (section 5).
- D-DRIVE: record the Google Drive recovery check, or take a fresh backup first.
- D-FEE: confirm `PLATFORM_FEE_BPS` is 0 or unset.
- D-STRIPE: confirm live Stripe and Resend are configured as in section 6; this cannot be tested from the sandbox.
- D-WINDOW: confirm the promotion time is outside 14:30 to 15:30 UTC.
