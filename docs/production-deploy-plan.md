# Production deployment plan: offline-voice-full (HEAD e6d790c)

Status: PLAN ONLY. Nothing is pushed, merged, deployed or applied. Each [OWNER APPROVAL] step needs a separate go-ahead.

## 0. What the production database already has
- 0001 to 0010, 0012 to 0014: applied.
- 0015 (client_request_id column and unique index): applied and verified.
- 0016 (remember_prices function): applied and verified.
- 0011 (invoice_payments): intentionally absent. Do not apply.
- 0017: skipped; anon and PUBLIC already lack EXECUTE.
- The current app does not need any further database change. The new app only needs 0015 and 0016, both present.
- Never run `supabase db push` against production.

## 1. Preview isolation without extra cost
- A Vercel Preview with its own Supabase project would need a third project. The owner's rule is no third project and no added cost, so this is not available.
- Vercel Preview with no backend: the guard refuses to start Preview (PREVIEW_SANDBOX unset and no approved sandbox ref), so a Preview here is inert and proves nothing about the app.
- Zero-cost option that is available now: the production build run against the local Supabase sandbox, with mock AI, email and Stripe. This passed in this review (HTTP 14/14, browser 11/11 and 12/12, unit tests, rehearsal). Plus the Termux phone lab for mobile behaviour.
- Conclusion: no truly isolated hosted Preview is possible within the constraints. The local run is the isolated pre-deploy test. Accept that the first hosted check is production itself, guarded by the steps below.

## 2. Before any approval (owner, read-only)
1. Record the Vercel deployment ID and URL of the current production deployment for commit bbfb50e (Vercel → VoiceBill Pro → Deployments). This is the rollback target. Write it into the checklist.
2. Re-run the 0015 and 0016 read-only checks. Expected values are in the checklist. Stop if anything differs.
3. Confirm the live site works: sign in, dashboard, invoice list, open an existing invoice.
4. Recommended: confirm Drive recovery of backup 20261218T0233Z (download the file from Drive and check its SHA-256 matches). Do not overwrite older backups.
5. Choose a time outside the daily reminder run (vercel.json: 15:00 UTC), with someone available for 60 minutes afterwards.

## 3. Deployment [OWNER APPROVAL]
Production deploys from `main`, so this means merging offline-voice-full into main. Vercel then builds and promotes that commit to production.
1. Merge offline-voice-full into main (fast-forward or merge commit; no rebase or force-push).
2. Watch the Vercel build for the new production deployment. Do not promote anything else.
3. Do not change environment variables during the deploy.

## 4. Smoke checks right after the deploy (read-only)
- Sign in with the owner account.
- Dashboard loads with the expected totals.
- Invoice list shows existing invoices; open one.
- Settings → saved prices list loads.
- Vercel logs for 30 minutes: no new 500s on /api/invoices, /api/cron/reminders, sign-in.
- No test invoices or test customers are created on production. Synthetic-account writes would need separate owner approval.

## 5. Rollback (ready)
Trigger if any of these happen: sign-in fails, invoice list or invoice open fails, invoice save fails, or Vercel logs show a sustained 500 rate.
1. Vercel → Deployments → the deployment for bbfb50e (recorded in step 2.1) → Promote to Production. This is instant and changes no data.
2. Verify the smoke checks again on the old deployment.
3. Do NOT roll back the database. The old app does not use 0015 or 0016 and works with them in place. Rolling back 0015 removes the key column and can allow duplicate invoices on retry.
4. Fallback commit if the bbfb50e deployment is unavailable: 7926643 (older) via tag backup/production-main-bbfb50e.

## 6. Protecting customers
- No deploy step deletes, updates or moves invoices, payments, subscriptions or profiles.
- The reminder cron is unchanged. If it misbehaves, keep the rollback ready; it sends at most one reminder per invoice per day.
- If invoice data is damaged: stop, do not write to production, and restore only the affected rows from the encrypted backup after owner approval.
- Keep the encrypted backups in private storage. Do not store decrypted copies in Downloads.

## 7. Owner decisions needed
1. Accept that the first hosted run is production (no isolated Preview available at zero cost).
2. Confirm the Drive recovery check (step 2.4).
3. Choose the deploy window (step 2.5).
4. Approve merge and deploy, separately.

## 8. Final instructions (v2, 2026-12-18)

### 8.1 Confirmed facts
- Rollback target: Vercel deployment BUEiKoAL6, commit bbfb50e, Ready and Current, serving www.voicebillpro.com.
- Backup: 20261218T0233Z, 14/14 checksums, encryption verified, two local files identical. Drive recovery check still open.
- Database: 0015 and 0016 applied and verified. 0011 absent by design. 0017 skipped.

### 8.2 Does merging main deploy to production?
- Repo docs state that Vercel's Production Branch must be `main`. With that setting, a merge or push to `main` makes Vercel build and promote a production deployment automatically.
- I cannot see Vercel's settings from here. Owner must confirm: Vercel → VoiceBill Pro → Settings → Git → Production Branch = `main`. Repeat for voicebillpro.com.
- Pushing the branch `offline-voice-full` alone should not deploy to production. Confirm the Ignored Build Step on both projects still skips non-production builds.

### 8.3 Safe rollback procedure
Vercel rollback works on deployments, not on git. So:
1. Promote BUEiKoAL6 to Production (Deployments → BUEiKoAL6 → Promote / Instant Rollback). Changes no data.
2. Run the smoke checks in section 4 on the live site.
3. Immediately fix git: `main` still contains the new code, so the next push to `main` would redeploy it. Before anything else, decide with the owner whether to revert the merge commit on `main` (a new revert commit, no force-push).
4. Do not roll back the database (see section 5).

### 8.4 Final instructions (run in order; each step needs approval where marked)
1. [OWNER] Confirm the Drive recovery check for 20261218T0233Z.
2. [OWNER] Confirm the Vercel Production Branch setting (8.2).
3. [OWNER] Re-run the 0015 and 0016 read-only checks; compare with the checklist.
4. [OWNER] Confirm the live site is healthy (sign in, dashboard, invoice list, open an invoice).
5. [OWNER APPROVAL] Choose the window: not at 15:00 UTC, with someone available for 60 minutes after.
6. [OWNER APPROVAL] Merge offline-voice-full into main (merge commit, no rebase or force-push). Vercel then deploys production automatically.
7. Watch the new production deployment reach Ready. If it fails to build, production stays on BUEiKoAL6; do nothing further.
8. Run smoke checks (section 4). Watch logs for 60 minutes.
9. If any rollback trigger fires (section 5), promote BUEiKoAL6 immediately, then follow 8.3.
10. After a clean hour, record the result in the checklist. No database step is required.

### 8.5 Not covered by this plan
- Real Stripe, Resend and Anthropic production paths are not tested end to end; they were tested with mocks only.
- Anthropic key-to-project mapping and any key rotation are separate decisions.

## 9. Staged production deployment with manual promotion (v3, supersedes sections 3 to 8.4 where they differ)

### 9.1 Settings now in place
- Production Branch = `main` on both projects.
- Auto-assign Custom Production Domains = disabled on both. So a merge builds a new production deployment that is NOT attached to www.voicebillpro.com. The domain keeps serving BUEiKoAL6 until you promote the new one.
- Ignored Build Step = set on both (skips non-production builds). Owner to re-check that it still shows "Only build production" (or the equivalent script in docs/before-push-checklist.md) before the merge.

### 9.2 Backup requirements
- Recovery point: 20261218T0233Z. Encryption verified, two local copies identical, 14/14 checksums.
- OPEN before the merge: Drive recovery check (download from Drive, confirm SHA-256 matches).
- Not required for this release: a new backup. The release changes no database schema or data (0015 and 0016 are already in production). A fresh backup is only needed if the deploy slips far beyond today.

### 9.3 Cron behaviour
- Schedule: daily 15:00 UTC, `/api/cron/reminders` (vercel.json). It sends customer reminder emails and is limited to one reminder per invoice per day.
- The cron runs against the production deployment that is currently promoted. Until you promote the new build, BUEiKoAL6 runs it. After promotion, the new build runs it.
- Rule: do not promote between 14:30 and 15:30 UTC.
- The branch changes the cron route only to return 403 in Preview. Production behaviour is unchanged.

### 9.4 Rollback readiness
- Before the merge, confirm BUEiKoAL6 still shows Ready in Vercel Deployments. Note: this is the rollback target.
- Rollback is an instant promotion of BUEiKoAL6. It changes no data.
- If the staged build fails, production is not affected at all.
- Git: after any rollback, `main` still holds the new code. Do not merge or push to `main` again until it is reverted (new revert commit, no force-push). A revert on `main` creates another staged build, which also needs a manual promotion.
- Database: no rollback. The old app works with 0015 and 0016 in place.

### 9.5 Final merge and deployment instructions
Each step needs your separate approval where marked.

1. [OWNER] Complete the Drive recovery check.
2. [OWNER] Confirm Ignored Build Step on both projects.
3. [OWNER] Confirm BUEiKoAL6 is Ready and Current, and that the 0015/0016 read-only checks still match the checklist.
4. [OWNER] Confirm Supabase Auth → URL Configuration lists the Vercel deployment URL pattern you will test with (needed for sign-in on the staged URL). If it does not, skip sign-in on the staged URL and test it after promotion.
5. [OWNER APPROVAL] Merge and push, locally:
   ```
   cd /home/user/jobtalk
   git checkout main
   git merge --no-ff offline-voice-full -m "Merge offline-voice-full: offline capture, request keys, price list

   Co-Authored-By: Claude Haiku 5.5 <noreply@anthropic.com>
   Claude-Session: https://claude.ai/code/session_012DDJfi3yrfnzGQB28HkWJx"
   git push -u origin offline-voice-full
   git push origin main
   ```
   - The dry run on 2026-12-18 merged cleanly (no conflicts; 84 files; main is an ancestor of the branch).
   - `--no-ff` creates one merge commit, so it can be reverted as one unit.
   - Never force-push. If the push is rejected, stop and report.
6. Vercel builds a new production deployment from `main`. It is NOT attached to the domain. Confirm: it shows Ready, no preview deployments appear, and BUEiKoAL6 still serves www.voicebillpro.com.
7. Smoke-test the new deployment's own URL, read-only: page loads, sign-in (if step 4 allowed it), dashboard, invoice list, open an existing invoice, saved prices in Settings. Watch its logs. No writes to production data.
8. [OWNER APPROVAL] Promote the new deployment to Production in Vercel (Deployments → new build → Promote to Production). Do not promote between 14:30 and 15:30 UTC.
9. Repeat the smoke checks on www.voicebillpro.com. Watch logs for 60 minutes.
10. Rollback trigger (any of: sign-in fails, invoice list or invoice open fails, invoice save fails, sustained 500s): promote BUEiKoAL6 immediately. Then ask the owner to decide on the git revert (9.4).
11. After a clean hour, record the result in docs/release-checklist.md.

### 9.6 Still open
- Drive recovery check (step 1).
- Real Stripe, Resend and Anthropic production paths: tested with mocks only.
- Anthropic key mapping and rotation: separate decision.
