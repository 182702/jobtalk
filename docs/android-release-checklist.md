# VoiceBill Pro release: step-by-step checklist (for your Android phone)

Every step marked APPROVAL waits for your explicit "yes" in chat. Nothing else changes production.
Stop at the first failure. Tell me what you see; do not try to fix it under time pressure.
Do not paste any password, key, token or service-role value anywhere. Describe yes/no or names only.

## Before anything: decisions I need from you
- D1. Migration 0017: keep it unapplied (current decision) or apply it? (It changes nothing that 0018 or 0019 needs.)
- D2. Secondary Vercel project (voicebillprocom.vercel.app): turn off its auto-assign of the production domain,
      leave it on the old build, or retire it later. (Same database as the live site.)
- D3. Is Google Drive recovery of backup 20261218T0233Z verified? If not, do a fresh backup first (step 3).

## Phase 1: confirm the live site (read-only, no changes)
1. Open Vercel (Deployments) for project `voicebillpro`.
   - Note which deployment is **Current** and its commit. Write down its ID.
   - Expected from the records: `BUEiKoAL6` at `bbfb50e`. If it says something else (e.g. `dpl_ABLo…` at `3d22874`), stop and tell me.
2. Do the same for `voicebillpro.com` (or the domain's project). Confirm Production Branch = main.
3. Settings → Git → Ignored Build Step: must read "Only build production" on both projects.
4. Settings → Domains: "Auto-assign Custom Production Domains" must be **off** on both.

## Phase 2: backup (APPROVAL, then read-only on the phone)
5. APPROVAL: fresh encrypted backup from Termux (`scripts/termux-backup.sh`, the verified procedure in `docs/restore-verification-log.md`).
6. Check the backup folder: 14 checksums pass, the encrypted file decrypts (exit 0), and the file is in Google Drive.
7. Download the file back from Google Drive on the phone. Its SHA-256 must match the local copy. Record "Drive recovery: PASS".
   If it does not match, stop.

## Phase 3: database (APPROVAL for each block; read-only checks first)
8. Run the read-only reconciliation: `supabase/checks/production-state-reconcile-readonly.sql` (blocks R1 to R9) in the Supabase SQL editor, one block at a time, in a read-only transaction. Send me the PASS/FAIL results (no row data).
   - Expect 0015 and 0016 present; `create_invoice` md5 `a4c9278251fe9902afcaf52ca75a5e69`.
   - If the md5 differs, stop.
9. Run `supabase/checks/0018-preflight-readonly.sql`. Expect job tables absent, dependencies present, storage columns present.
10. APPROVAL: apply migration 0018 as ONE script: `begin;` then the whole file `supabase/migrations/0018_job_costs.sql`, then `commit;`.
    Do not split it. If it errors, it rolls back. Send me the error text if any.
11. Run `supabase/checks/0018-post-verify-readonly.sql` (V1 to V9). Expect every row PASS.
12. APPROVAL: apply migration 0019 as ONE script: `begin;` + `supabase/migrations/0019_signing_lock.sql` + `commit;`.
    **This is mandatory before the code is promoted.**
13. Read-only check: `signing_locks` exists, RLS enabled, owner has select/insert/update but NOT delete
    (in SQL: `select has_table_privilege('authenticated','public.signing_locks','DELETE')` must return false).
14. Row counts unchanged from the last baseline: profiles 17, invoices 4, line_items 12, price_list 12 (update these numbers if the live counts have legitimately changed; tell me).

## Phase 3b: environment names (names only, never values)
- Confirm these exist in the production scope of Vercel: NEXT_PUBLIC_SUPABASE_URL, NEXT_PUBLIC_SUPABASE_ANON_KEY,
  SUPABASE_SERVICE_ROLE_KEY, STRIPE_SECRET_KEY (live key), STRIPE_WEBHOOK_SECRET, STRIPE_CONNECT_WEBHOOK_SECRET,
  RESEND_API_KEY, EMAIL_FROM (a verified sender), NEXT_PUBLIC_APP_URL, CRON_SECRET, ADMIN_EMAILS, SIGNUP_NOTIFY_EMAIL.
- **CRON_SECRET must be set in production before promotion.** The reminder route now refuses every call without it.
  Without it, the daily reminder cron stops (it fails closed, on purpose).
- STRIPE_API_HOST must NOT exist in production (it points Stripe at a test mock).
- PLATFORM_FEE_BPS must be unset or 0 unless you approve a fee.
- Preview scope must not contain the production service-role key, live Stripe, Resend or Anthropic keys.

## Phase 4: code (APPROVAL)
15. APPROVAL: merge `feature/cost-tracking` into `main` and push. (Both projects build the merge commit; neither is promoted yet.)
    Vercel builds a new production deployment that is NOT attached to the domain.
16. Confirm both new builds show Ready and that no preview deployments were created. The live site still serves the old deployment.
    Supabase → Authentication → URL Configuration must list the new build's URL pattern, or sign-in on that URL will fail (test it after promotion instead, and say so).
17. Open the new build's own URL on your phone (read-only smoke test): sign-in page loads; after signing in:
    dashboard, invoice list, open an invoice, Settings with saved prices. Watch the Vercel logs.
    Do not create or change real customer data in this step.

## Phase 5: promote (APPROVAL, and not between 14:30 and 15:30 UTC)
18. Check the time in UTC. If it is between 14:30 and 15:30 UTC, wait.
19. APPROVAL: promote the new build to Production (Deployments → the new build → Promote to Production).
20. Immediately smoke test www.voicebillpro.com on your phone: sign in, dashboard, one invoice, Settings.
    Note the time and the result for each item.
21. Watch the logs for 60 minutes.

## Rollback (any of: sign-in fails, invoice list or open fails, invoice save fails, sustained 500s)
R1. Promote the previous Current deployment (BUEiKoAL6 or the one you recorded in step 1) in Vercel. This takes effect at once and changes no data.
R2. Tell me. We then decide whether to revert `main` with a revert commit (no force-push).
R3. Do NOT run any database rollback during an incident. The old app works with 0018 and 0019 present.
R4. Only later, and only with approval: run `supabase/rollback/0019_down.sql` after the old app is live again. It refuses while any lock is active.
    Run `supabase/rollback/0018_down.sql` only if no job costs or receipts exist (it refuses otherwise).

## After a clean hour
22. Tell me the result. I will record it in `docs/release-checklist.md`.
23. Do not merge or push again to `main` until we agree on the next step.
