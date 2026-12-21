# Migration 0018 (job costs): reconciled runbook, deploy and rollback plan (v2)

Status: **preparation only. Nothing here has been run against production.** No migration, push, merge, deployment, Vercel setting change, cron change or deletion is approved.
Supersedes: the "Step 1 to Step 6" sections of `docs/job-costs-deployment-plan.md` and the "Step 2 to Step 5" sections of `docs/production-apply-runbook.md` (the latter was written for the `offline-voice-full` track and is out of date).

Branch: `feature/cost-tracking`, local only. Base: `main` at `3d22874`.

## 1. Reconciled production state (from P4 results, 2026-12-21)

The old runbook said production was "pre-0015, pre-0016". The P4 results contradict that.

| Item | Old runbook said | Actual (P4) | Meaning |
|---|---|---|---|
| `invoices.client_request_id` | absent | exists | 0015 column is present |
| `create_invoice` SECURITY DEFINER | not checked | true | Consistent with the 0015 body |
| `update_invoice` exists | not checked | true | Present |
| `remember_prices` exists | absent | exists | **0016 is present** |
| `create_invoice` not executable by anon | "anon = false (unchanged)" | true | **Not proof of 0017.** The release checklist (item 43) shows anon was already false from 0001. |
| Job-cost tables absent | absent | absent | Correct for 0018 |

Conclusions:
- 0015 and 0016 are present in production. Do not reapply either.
- 0017 is **not confirmed**. The P4 check cannot tell whether 0017 ran. Run block R5 and R6 of `supabase/checks/production-state-reconcile-readonly.sql` to see the actual grants on `create_invoice`. If `authenticated` can execute it and `PUBLIC` cannot, 0017 is effectively in place. If the ACL is still the 0001 default, 0017 is not applied, and that is a separate decision (it is defence in depth, not required for 0018).
- 0018 has no dependency on 0017. It may be applied either way.
- The md5 of the `create_invoice` body must equal `a4c9278251fe9902afcaf52ca75a5e69` (the rehearsed post-0015 body, block R3). If it differs, stop. That would mean production's function is not the rehearsed one.
- Migration history: if `supabase_migrations.schema_migrations` exists (block R8), read its versions. This is the most direct evidence of what ran and when.
- `docs/release-checklist.md` item 27 ("production migrations applied: OPEN") is stale. It should be updated once R3 and R8 are confirmed.

## 2. Migration 0018 line-by-line review

Migration file: `supabase/migrations/0018_job_costs.sql`. It has been amended in this review (see finding 1).

| # | Lines | Finding | Severity | Status |
|---|---|---|---|---|
| 1 | `job_receipts` policy `with check` | A receipt could link to **another user's expense** (`expense_id` was not checked). Confirmed in a rolled-back sandbox transaction: user B linked a receipt to user A's expense. Impact: a cross-tenant reference (no content exposed, but a cross-user write when A deletes the expense, which nulls B's link). | Medium | **Fixed in the migration file.** The `with check` now requires the expense to belong to the same user and the same invoice. Verified: cross-tenant insert rejected; own-expense insert accepted; RLS suite 16/16 (new check 11 added). |
| 2 | `create index ... job_receipts (expense_id)` | `on delete set null` on `job_expenses` scans `job_receipts` by `expense_id`. Without an index this is a slow scan on large data. | Low | **Added** in the migration. |
| 3 | `storage.buckets` insert | Requires `file_size_limit` and `allowed_mime_types` columns. Older Supabase storage may lack them. | Medium | **Preflight now checks both columns** (`supabase/checks/0018-preflight-readonly.sql`). |
| 4 | Whole file | No `begin` / `commit`. The SQL editor runs one script, so partial failure is possible if run in pieces. | Medium | **Runbook requires one paste, wrapped in begin / commit** (section 4, step 4). |
| 5 | `revoke ... from anon, public` / `grant ... to authenticated` | Correct. Supabase default privileges grant anon on new tables. | OK | Verified by V3 and by the RLS suite. |
| 6 | Owner RLS policies (`for all`) | Correct for the owner-only model. `with check` on expenses and receipts also requires the invoice to belong to the user. | OK | Verified. |
| 7 | `contractor_cost_settings` | Has no invoice link, so no cross-tenant risk. | OK | Verified. |
| 8 | `hours` / `amount` / `bytes` checks | Match the app limits (2 MB receipts, `bytes` between 1 and 2097152). | OK | Verified in RLS suite. |
| 9 | `storage.objects` policies | Owner-only read, upload and delete, keyed on the first path segment (`auth.uid()`). No update policy, so files cannot be overwritten. | OK | Verified in RLS suite (cross-user list and upload blocked). |
| 10 | `on conflict (id) do update` on the bucket | Harmless. Production has no `receipts` bucket (preflight). | OK | — |
| 11 | Delete protection | `invoice_id ... on delete restrict` on expenses and receipts. The app returns 409. The DB guard is the real protection. | OK | Verified (check 6). |
| 13 | `job_expenses` update policy | An owner can move an expense to another of their invoices by a direct API update (`invoice_id` is not locked). Confirmed in sandbox at `dacfabe`: the expense moved while its receipt stayed on the old invoice. The app never does this (PUT keeps `invoice_id`), so it needs a direct API call. Proposed fix, tested in a rolled-back transaction: a BEFORE UPDATE trigger that rejects any change to `invoice_id` or `user_id`. **Not yet in the migration file; awaiting approval.** | Low | Open |
| 12 | Customer-facing reads | None of the new tables is read by customer pages, PDFs, exports, emails, reminders or Stripe. Verified by code search and runtime checks. | OK | — |

Not yet reviewed in this pass: the app code paths for `expense_id` on PUT (the app must send the same invoice's expense, which the new check now enforces). The `expense_id` update path should be tested after the amendment: an edit of an existing receipt should not change its expense link to another invoice.

**Important:** the migration file changed in this review, so the sandbox RLS suite (16/16) is the only test of the new version. Re-run the full sandbox suite (`npx vitest run`, browser e2e, `e2e-costs`) against the amended file before any approval.

## 2a. Sandbox test results at dacfabe (2026-12-21)

All sandbox only. Node v26.15.1 build of `dacfabe`.

- Typecheck, lint (0 errors, 8 pre-existing warnings), unit 129 passed / 14 skipped, HTTP 14/14.
- Receipt link tests (cross-user, cross-invoice, updates, deletion protection, private storage): 27 of 28 pass. The one failure is finding 13.
- Browser: `safety` 27/27, `e2e-costs` 40/40, `fix-resubmit` 11/11, `reload-mid-upload` 12/12, `offline` 18/18, `offline2` 27/27, `offline3` 20/20, `offline4` 9/9.
- Note: these suites depend on fixture invoices and must run in order (`e2e-costs` before `safety`) with cost rows cleared first.

## 3. Preview environment review (read-only, names only, no values)

Code facts, from the repo:
- `instrumentation.ts` refuses to start a Preview deployment if `lib/deploy-guard.ts` finds a problem.
- The guard fails closed. A Preview must set `PREVIEW_SANDBOX=1`. Its `NEXT_PUBLIC_SUPABASE_URL` must be in `PREVIEW_APPROVED_SUPABASE_REFS`. It must not be the production ref (`vkrnpqsritvagumzmjus`, hard-coded). `SUPABASE_SERVICE_ROLE_KEY` must not be set. Stripe must be a test key. `RESEND_API_KEY` and `ANTHROPIC_API_KEY` must not be set unless `PREVIEW_ALLOW_EMAIL=1` or `PREVIEW_ALLOW_AI=1` is set with a sandbox key.
- Email is off in Preview unless explicitly allowed. The reminder cron returns 403 when `VERCEL_ENV=preview`.

What to check in Vercel (for each project, Settings, Environment Variables, filter to Preview). **Report names and yes/no only. Do not paste values.**
1. Is `PREVIEW_SANDBOX` set to `1`? If not, Preview refuses to start (safe, but nothing can be tested there).
2. Is `NEXT_PUBLIC_SUPABASE_URL` in Preview scope? Does it point at the production project? (Yes/no. If yes, Preview is refused at boot, which is the intended guard.)
3. Are `SUPABASE_SERVICE_ROLE_KEY`, `RESEND_API_KEY` or `ANTHROPIC_API_KEY` set in Preview scope? (Presence only.)
4. Is `STRIPE_SECRET_KEY` in Preview scope a test key? (Say "test" or "live" only.)

**Consequence for the plan:** no approved sandbox Supabase project exists for Preview. So the Preview browser test in the earlier plan (step 2.3 of `job-costs-deployment-plan.md`) cannot be run against a database without touching production. Two options, both need your decision:
- **A.** Skip Preview database testing. Rely on the local sandbox results (already passing on Node 26) plus a post-promotion smoke test (section 4, step 9).
- **B.** Create a separate sandbox Supabase project for Preview only. This is a new project, so it needs your explicit approval (the plan forbids new paid services; a free project may still be a new account). Not requested.

## 4. Sequence and approval gates

Each gate needs its own approval. Stop at any failure.

| Step | Action | Who | Gate |
|---|---|---|---|
| 0 | Approve the sequence and the Node 26 setting (both projects) | Owner | Approval |
| 1 | Run `production-state-reconcile-readonly.sql` (R1 to R9). Confirm 0015 and 0016 markers, the `create_invoice` md5, and the 0017 grant state. | Owner runs, reads results | Read-only |
| 2 | Run `0018-preflight-readonly.sql`. Expect job tables and `receipts` ABSENT, dependencies PRESENT, both storage columns PRESENT. | Owner runs | Read-only |
| 3 | Fresh encrypted backup (Termux procedure, `docs/restore-verification-log.md`). Within 24 hours before step 4. Restore check passes. | Owner, on phone | Approval (backup is not a production change) |
| 4 | Apply 0018 as **one script**: `begin;` then the full contents of `supabase/migrations/0018_job_costs.sql` then `commit;`. Do not split it. | Owner | **Approval** |
| 5 | Run `0018-post-verify-readonly.sql` (V1 to V9). Expect every PASS and every count at its expected value. | Owner runs, reads results | Read-only |
| 6 | If step 5 fails: run `supabase/rollback/0018_down.sql` only while the new tables are empty (the table-empty guard enforces this). Otherwise stop and report. | Owner | Approval |
| 7 | Merge `feature/cost-tracking` into `main`. Both Vercel projects build the merge commit, and neither is promoted yet. | Owner | **Approval** |
| 8 | Confirm both builds are Ready on Node 26.x. Record the **Current** production deployment ID on each project (rollback target). | Owner, read-only in Vercel | Read-only |
| 9 | Promote the primary project **outside 14:30 to 15:30 UTC** (cron at 15:00 UTC). | Owner | **Approval** |
| 10 | Watch primary error logs for 60 minutes. Smoke test with a fictional account only, if approved (see section 3, option A). | Owner | Approval for any production write |
| 11 | Secondary project: its promotion is a separate decision (see section 5). | Owner | Approval |

## 5. Deployment and rollback plan for both Vercel projects

**Primary project (`www.voicebillpro.com`)**
- Current production deployment at review time: `dpl_ABLoUTLg2gn4AUNdzR93ExzLxWop`, commit `3d22874`, branch `main`. Re-record before promotion (step 8). If anything was deployed in between, the new Current becomes the rollback target.
- Production Branch = `main`. Ignored Build Step = "Only build production". Auto-assign custom production domains = disabled. Deployment checks = none. Node.js = 26.x.
- `www.voicebillpro.com` is verified on this project. The apex redirects to it (308).

**Secondary project (`voicebillprocom.vercel.app`)**
- Serves only the `vercel.app` domain. Its reminder cron returns 500 because `SUPABASE_SERVICE_ROLE_KEY` is missing. Its cron is **unchanged** per your instruction.
- It shares the same Supabase project as the primary (confirmed). Any code it runs against that database is production behaviour.
- Its auto-assign and Production Branch settings have **not been verified**. Check them read-only before merging.
- **Decision needed before step 7:** merging to `main` will build the secondary. If its production domain auto-assigns, the new code goes live there at once. Options, each a separate approval:
  - A. Verify and turn off auto-assign on the secondary (a Vercel setting change).
  - B. Leave the secondary on the old deployment and do not promote it (keep it as is).
  - C. Retire it later (separate plan).

**Rollback by case**

| Problem | Action | Data effect |
|---|---|---|
| App error after primary promotion | Promote the rollback target deployment (`dpl_ABLo...`, or the newer Current recorded in step 8) in Vercel. Effective immediately. Then revert `main` with a revert commit (no force-push). | None. The old app ignores the new tables. |
| Old app and new tables | Expected. The old invoice delete will fail with a database error instead of 409 if a job has costs. Only happens if costs exist. | None. |
| 0018 migration fails mid-script | The single-script transaction rolls back. Nothing changes. | None. |
| Owner wants the feature removed later | Delete all receipts in the app first (removes photo files). Then `0018_down.sql`, which refuses while rows exist. The `receipts` bucket row stays (storage protects deletes). | Only after approval and a fresh backup. |
| Storage problem | Revert the app. The bucket and rows stay. | None. |

Rules: do not use `drop table` or `delete` on production data as an ad hoc rollback. The only drop is `0018_down.sql`, which is guarded and only for empty tables.

## 6. Open items before any approval

1. Run block R5 and R6 of the reconcile script to confirm 0017 status.
2. Run block R8 if the migration history table exists.
3. Check the secondary's auto-assign and Production Branch settings (read-only).
4. Check the Preview environment (section 3), names and yes/no only.
5. Decide Preview testing option A or B (section 3).
6. Decide the secondary option (section 5).
7. Re-run the full sandbox test suite against the amended 0018 (done for RLS only; browser suites still to repeat).
8. Obtain approval for each gate in section 4.

## 7. Files prepared in this review

- `supabase/checks/production-state-reconcile-readonly.sql`: read-only reconciliation (R1 to R9).
- `supabase/checks/0018-post-verify-readonly.sql`: read-only post-apply verification (V1 to V9).
- `supabase/checks/0018-preflight-readonly.sql`: updated with storage column checks.
- `supabase/migrations/0018_job_costs.sql`: amended (expense ownership check, expense index). Not applied to production.
- `supabase/tests/0018_job_costs_rls.sql`: new check 11 (cross-user expense link). 16/16 in the sandbox.
