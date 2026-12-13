# Production apply runbook (NOT EXECUTED. Requires separate owner approval at each step)

Status at writing: production is the pre-0015, pre-0016 state. P5–P9 verified (see release checklist).
Repo commit: the latest local commit on `offline-voice-full`. Nothing has been pushed or merged.

## Step 0. Approval gate
- Owner approves the migrations and the app deploy, separately.
- Owner confirms the Vercel Preview scopes and Ignored Build Step (items 19 and 29).

## Step 1. Current backup and baseline
1. Run the read-only Termux backup (`scripts/termux-backup.sh`) on the phone.
2. Record the row counts per table as the baseline.
3. Confirm it prints COMPLETE and the checksum manifest verifies.
4. Keep a copy in Drive, verified as before.

## Step 2. Apply migration 0015 (production SQL editor, one transaction)
    begin;
    -- paste the full contents of supabase/migrations/0015_invoice_request_key.sql
    commit;
Verify immediately with the read-only checks, expecting:
- column_present = 1 and index_present = 1
- create_invoice functiondef md5 = a4c9278251fe9902afcaf52ca75a5e69
- row counts unchanged apart from real activity

Rollback if anything is wrong: `supabase/rollback/0015_down_exact_production.sql`, which restores the exact production text (prosrc md5 5adbdd43…). Roll back in order: 0017, 0016, then 0015.

## Step 3. Apply migration 0016
    begin;
    -- paste supabase/migrations/0016_remember_prices.sql
    commit;
Expected after: remember_prices exists = true; security definer = false; advisory lock present = true.
Rollback: `supabase/rollback/0016_down.sql`. It is safe after the app is rolled back.

## Step 4. Apply migration 0017 (grants only, defence in depth)
    begin;
    -- paste supabase/migrations/0017_restrict_create_invoice_execute.sql
    commit;
Expected after: anon = false (unchanged), authenticated = true, PUBLIC = false.
Rollback: `supabase/rollback/0017_down.sql`.

## Step 5. Deploy the app (separate approval)
- Merge `offline-voice-full` into `main`. This is a large change (68 files), so it needs its own review.
- Deploy to production. Vercel's Ignored Build Step must be set so Preview builds don't run.
- Smoke test with a dedicated test account only. Use no real customer data and no paid services.

## Step 6. Post-deploy verification
- Re-run the combined P5–P9 check and the migration checks. Compare with the expected after-values above.
- Row counts match the baseline plus real activity only.
- Create one test invoice online and one offline (via the phone). Confirm one invoice each, and confirm a retry creates no duplicate.

## Stop conditions
- Any row count drops: stop and roll back, following the recovery plan.
- create_invoice md5 differs from the expected value after 0015: stop.
- Any anonymous execute returns true after 0017: stop.
