# Release candidate review: feature/cost-tracking (local only)

Status: REVIEW ONLY. Nothing has been pushed, merged, deployed, migrated or changed in production.
Approval required at each gate in the checklist. Work so far was sandbox-only.

## 1. Result in one paragraph
The release candidate is ready to be considered, not ready to ship. Three things must happen before
promotion, and the older plan is out of date on one of them:
1. Migrations 0018 (job costs) and **0019 (signing lock)** must be applied to production first.
   The old plan (`docs/production-deploy-plan.md` section 9) says the release changes no schema.
   That is no longer true. 0019 is mandatory: the new proxy fails closed when `signing_locks` is missing,
   so deploying the code without 0019 would lock every signed-in contractor out of the app.
2. The production baseline must be confirmed in Vercel (see section 4, item 4).
3. A fresh backup and the Google Drive recovery check must be recorded.

## 2. Security review
| # | Finding | Severity | Status |
|---|---|---|---|
| S1 | Owner's signed-in session could delete its own signing lock through the API, without the password. A device still signed in could clear the lock. | High (breaks "re-authentication before private access") | **Fixed** in `feb9f4e`: owner delete policy and grant removed; the password-verified unlock route removes the row with the admin client. Verified in sandbox: direct DELETE returns 403 and the lock stays. RLS test 8/8. |
| S2 | Customer signing page sent the owner's account id to the browser inside the invoice data. | Medium | **Fixed** in `74c3b83`: only customer-visible fields are passed. Raw-HTML privacy check in the mobile suite. |
| S3 | Receipt could be linked to another user's expense (cross-user reference). | Medium | **Fixed** in migration 0018 (ownership check in policy). RLS test. |
| S4 | Owner could move an expense to another invoice, leaving a receipt linked to the old one. | Medium | **Fixed** in 0018 (trigger rejects invoice or owner change). |
| S5 | Offline customer data purged after an online first visit when the phone lost signal early. | Medium (data loss on phone, not a leak) | **Fixed** in `5001f50`, with a deterministic regression suite (`offline-first-visit`). |
| S6 | Secret scan of tracked files. | — | Clean: only placeholder prefixes (`sk_test_`, `re_`) in code, tests and docs. No live key values found. `.env.example` is the only tracked env file. |
| S7 | Session cookie is not httpOnly. | Known, accepted | Required by the Supabase browser library. Secure flag verified in the local HTTPS sandbox (11/11). Offline data is encrypted with AES-GCM. |
| S8 | Customer pages and public routes. | — | Verified: public invoice data uses a fixed column list; cost tables are never joined into invoice, PDF, export, email, cron or Stripe code. |

## 3. Migrations
### 0018 job costs
- Additive: three new tables, one private storage bucket, one trigger, owner-only RLS, `restrict` foreign keys.
- No existing data is changed. Existing invoices are untouched.
- Invoice delete is refused with a clear message (HTTP 409) when costs or receipts exist.
- **Account deletion check (rehearsal, rolled back):** deleting auth users that own expenses succeeds (29 users, one transaction, then rollback; row count unchanged at 34). The cascade order does not trip the `restrict` rule.
- Rollback: `supabase/rollback/0018_down.sql` refuses while rows exist. Only use it on empty tables.
- Preflight and post-apply checks: `supabase/checks/0018-preflight-readonly.sql`, `0018-post-verify-readonly.sql`.

### 0019 signing lock
- Additive: one table (`signing_locks`), owner-only RLS, no delete right for the owner session (see S1).
- Mandatory before the code is promoted (fail-closed proxy).
- Rollback: `supabase/rollback/0019_down.sql` (new in this review). It refuses while a lock is active. Run it
  only after the app has been rolled back to a build that does not check the table. Rehearsed in a rolled-back
  transaction: refused with a live lock, removed when locks are cleared.
- Tests: `supabase/tests/0019_signing_lock_rls.sql` 8/8.

### Compatibility
- Old app (`bbfb50e`) with 0018 and 0019 present: works. It ignores the new tables. The only visible change is
  that an invoice with costs can't be deleted (it was impossible before, since no costs existed).
- New app with 0015 and 0016 present (production): works. The app requires 0016 (remember_prices), which is verified in production.
- New app without 0019: every signed-in request is redirected to the lock page. **Do not deploy before 0019.**
- 0017: not applied to production (owner decision recorded). Not needed by 0018 or 0019. The reconciliation step in
  `docs/0018-runbook-v2.md` section 1 still lists it as unconfirmed; confirm the grant state before apply.

## 4. Production state and baseline (from the repo records, to be re-verified read-only)
1. Production schema: 0015 and 0016 verified in production (2026-12-14). 0017 skipped by decision. 0018, 0019 not applied.
2. Backups: `20261218T0233Z`, encrypted, checksums verified, two local copies identical. **Open:** independent Google Drive
   recovery check not recorded. A fresh backup within 24 hours of applying 0018 is required by the 0018 runbook.
3. Row counts at last baseline: profiles 17, invoices 4, line_items 12, price_list 12 (match the backup).
4. **Baseline conflict:** `docs/release-checklist.md` says the live deployment is `BUEiKoAL6` at commit `bbfb50e`.
   `docs/0018-runbook-v2.md` says `dpl_ABLo…` at `main` `3d22874`. Confirm in Vercel which deployment is Current and
   record that one as the rollback target before anything else.
5. Secondary Vercel project (`voicebillprocom.vercel.app`) shares the same Supabase project. Its auto-assign and
   production branch were not verified. Its reminder cron returns 500 (service-role key missing). Decide before merge.
6. Ignored Build Step: "Only build production" on both projects (owner-confirmed).

## 5. Payments, email reminders and cron
- Stripe webhooks (`/api/stripe/webhook`, `/api/stripe/connect-webhook`) are excluded from the proxy matcher, and carry no
  session. The signing lock cannot block them. Stripe was tested with mocks only (known gap; see section 7).
- Reminder cron (`/api/cron/reminders`, daily 15:00 UTC): does not read the job-cost or lock tables. Its own
  behaviour is unchanged. Do not promote between 14:30 and 15:30 UTC.
- Customer reminder and invoice emails: no job-cost data in the content (verified by code search).

## 6. Features
Regression evidence for the final commit is recorded in section 8 (filled in after the two passes).
Features covered by suites: invoice create, edit, delete (incl. 409 with costs), send, PDF, export, payments, signatures,
customer public view, reminders, leads, price list, offline voice drafting, offline sync and duplicate prevention,
offline trust window, shared phones, account switching, HTTP 429, upload authorization, job costs and receipts, collapsible
sections, signing lock and re-authentication, HTTPS cookies, mobile layout, English and Spanish strings.

## 7. Known gaps (accepted or to decide)
- Real Stripe, Resend and Anthropic production paths: tested with mocks only.
- Sandbox stubs the Vercel analytics script (Vercel-only file).
- Real-phone Android test of the new signing and cost screens: not yet done (the owner's Android test procedure is in `docs/android-test-procedure.md`).
- 8 pre-existing lint warnings in unrelated files (0 errors).
- Anthropic key mapping and any rotation: separate decision, not part of this release.
