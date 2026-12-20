# Job costs: production deployment and rollback plan

Status: **not approved.** Nothing here has been run against production.
Branch: `feature/cost-tracking` (local only). Scope: migration `0018_job_costs.sql`, the job-cost app code, and the Settings labor-cost card.

## What changes in production
- New tables (all owner-only with row-level security): `contractor_cost_settings`, `job_expenses`, `job_receipts`.
- New private storage bucket `receipts` (not public, 2 MB limit, JPEG/PNG/WebP only).
- Invoice delete now returns 409 when the job has costs or receipts. Previously it always deleted.
- New invoice-page section "Job costs (private)" and a Settings card "Your labor cost (private)".
- **Unchanged:** customer invoice pages, PDFs, CSV/PDF exports, emails, reminders, Stripe, customer signatures and payments. Verified by code search and runtime checks (see the test report).

## Preconditions (all required before step 1)
1. Owner approves merging `feature/cost-tracking` into `main` and pushing it.
2. Owner confirms the **current** production migration state (0015, 0016 and 0017 status, and `invoice_payments` absent as designed). Migration 0018 has no dependency on 0017 changes, but the state must be confirmed, not assumed.
3. A fresh verified backup of production is taken with the same procedure as backup `20261218T0233Z` (encrypted, stored outside the repo, restore check).
4. Owner approves each step below separately.

## Step 1: database (before the app deploy)
Apply `supabase/migrations/0018_job_costs.sql` once, in the SQL editor, as one transaction.
- The migration is additive: it creates tables, policies, a bucket and grants. It drops nothing and changes no existing row.
- Run read-only verification afterwards: the three tables exist; RLS is enabled on each; anon and public have no privileges on them; the `receipts` bucket is `public = false` with `file_size_limit = 2097152`; storage policies for `receipts` exist (read, upload, delete).
- Expected result: all checks pass. If any check fails, stop and roll back the transaction (do not commit).

Do **not** run `supabase/rollback/0018_down.sql` as part of the deploy. It is only for removing an unused schema.

## Step 2: app code (Vercel)
1. Merge to `main` (after owner approval) so both Vercel projects build the merge commit.
2. Check the build succeeds on both projects. Do not promote yet.
3. On the primary project, test the preview deployment as a fictional account only: add a cost, upload a receipt photo, check red alert, check invoice delete is blocked, check a PDF and CSV export have no costs.
4. Owner approves promotion. Promote the primary project first. Watch error logs for 30 minutes. Then promote the second project only after owner approval (its retirement is still pending, see `docs/production-deploy-plan.md`).

## Step 3: post-deploy checks (read-only where possible)
- Open an existing real invoice's page as the owner: it loads, and the Job costs section shows "Add costs to see profit" (no data yet, nothing changed).
- Customer invoice link still loads and shows no cost section.
- Invoice create, send, sign and mark-paid work on one test invoice (fictional customer email) — only with owner approval, since this sends email in production.

## Rollback
Rollback is designed so that no customer data is lost and the old app keeps working with the new tables present.

| Problem | Action | Data effect |
|---|---|---|
| App error after promotion | Promote the previous deployment (commit `3d22874`) on each Vercel project. This takes effect at once. | None. The old app ignores the new tables. |
| Database migration fails mid-transaction | The transaction rolls back automatically. Nothing is changed. | None. |
| Owner wants the feature removed later | Leave the tables in place (recommended). If they must go: the owner deletes all receipts in the app first (this removes the photo files), then runs `0018_down.sql`, which refuses to run while any expense or receipt row exists. | Only after owner approval and a fresh backup. |
| Receipt storage problem | Turn off uploads by reverting the app (above). The bucket stays. | None. |

Do not use `drop table` or `delete` on production data as a rollback step.

## What is not yet proven in production
- Real Supabase storage on production (only the local sandbox storage service was tested, with its auth configured to match the local stack).
- Real phone cameras and HEIC photos.
- Behavior on the second Vercel project, which still needs the separate retirement decision.
