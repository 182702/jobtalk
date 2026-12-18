# Offline deployment readiness review (branch offline-voice-full, HEAD d44632e)

Status: NO-GO until the items in section 7 are closed. Nothing has been pushed, merged, deployed or applied to production.

## 1. Database migrations (corrected)
Production state, per docs/production-release-plan.md and owner-run checks:

| Migration | Production state | Evidence |
|---|---|---|
| 0001 to 0010, 0012 to 0014 | applied | release plan section 1 |
| 0011 invoice_payments | NOT applied (owner decision, commit fc2f7ee) | table absent; live code has fallbacks |
| 0015 invoice request key | applied and verified | key column 1, unique index 1, norm_md5 2fbd9a3976ae52314daf7c767295a5da (51 lines) |
| 0016 remember_prices | applied and verified | function 1, security definer false, advisory lock true, anon false, auth true, public false, norm_md5 36b3097fd0415d23dce267c381e8bd9b (46 lines); counts 4/12/17 |
| 0017 restrict create_invoice | SKIPPED (no effect) | anon and PUBLIC already false; service_role already true |

Correction: an earlier version of this review said 0001 to 0014 were applied. That was wrong: 0011 is intentionally absent.

Why invoice_payments is missing: it is not a failure. 0011 was never applied to production by owner decision when the redesign released. The migration history is therefore 0001 to 0010, 0012 to 0017 (0011 excluded, 0017 skipped). The sandbox `postgres` database has 0011 applied, which is why local app tests did not match production until this run.

History compatibility:
- Production was migrated by hand in the SQL Editor. Supabase's schema_migrations table does not match production: the local sandbox table lists 0001 to 0013 only.
- Never run `supabase db push` or any migration runner against production. It would attempt 0011 (intended absent) and every other migration.

## 2. Test run on this review (HEAD d44632e)
Run from a clean copy of the committed branch with a sandbox-only env file (localhost Supabase, mock AI on 4020, mock email on 4010, Stripe pointed at an unreachable port). The sandbox invoice_payments table was temporarily held aside to match production, then restored and verified.

| Suite | Result |
|---|---|
| Typecheck (repo) | PASS |
| Lint (repo) | 0 errors, 8 warnings |
| Unit (vitest) | 17 files pass, 1 skipped; 118 tests pass, 14 skipped (HTTP and browser, gated) |
| HTTP request keys (tests/http) | 14/14 PASS |
| Browser fix-resubmit | 11/11 PASS |
| Browser reload-mid-upload | 12/12 PASS |
| Deploy guard and preview flags | 19/19 PASS |
| Migration 0016 rehearsal C1 to C8 (clean clone) | all PASS; C6 and C7 fail on the previous version |
| Production build (placeholder env) | PASS |
| Anonymous RPC create_invoice and remember_prices | HTTP 401, error 42501 (denied) |

Not run: a Preview deployment (none exists; see section 4).

## 3. Code review of branch changes (customers, subscriptions, invoices, payments)
- Unchanged vs live main: payment routes, invoice list and detail pages, customer pages, dashboard, webhooks, billing, subscriptions, pricing, legal pages.
- Changed, reviewed:
  - app/api/invoices/route.ts: new optional client_request_id. Lookup returns the existing invoice for the same key; errors return 500. Requires 0015 (applied). Remember-prices is best effort and never blocks the save.
  - app/api/cron/reminders/route.ts: returns 403 in Preview. Production unaffected.
  - instrumentation.ts and lib/deploy-guard.ts: refuse to start only when VERCEL_ENV is preview. Production unaffected (checked in code and tests).
  - lib/stripe.ts: refuses a live key in Preview only. Production unaffected.
  - lib/invoice.ts: optional uuid field; null when absent.
  - lib/price-list.ts: saves prices via remember_prices (requires 0016, applied). Errors are logged, not thrown.
- Not a regression risk to existing data: no migration changes invoices, profiles, subscriptions or existing rows. Row counts unchanged after 0015 and 0016.

## 4. Preview isolation
- Owner-confirmed in Vercel earlier: Preview has no service role, no Supabase URL or anon key; no RESEND, ANTHROPIC or STRIPE variable on Preview; Ignored Build Step "Only build production" on both projects.
- Repo side: PREVIEW_APPROVED_SUPABASE_REFS is empty, so a Preview refuses to start (fail closed). Tests cover this.
- Limit: the guard exists only on this branch. Preview of any other branch is not guarded. No sandbox Supabase project is designated.

## 5. Rollback readiness
- App: promote the previous production deployment in Vercel (known-good commit 7926643 and bbfb50e, tag backup/production-main-bbfb50e). Rolling back the app alone is safe for 0016 and 0015, because the old code does not need them.
- 0016: supabase/rollback/0016_down.sql (drops the function only; price_list rows kept). Tested on a clean clone this session.
- 0015: supabase/rollback/0015_down_exact_production.sql. Tested on a clone earlier.
- Order if ever needed: 0016 rollback, then 0015 rollback, after the app is rolled back.

## 6. Backup
- Fresh backup 20261218T0233Z: completed, 14/14 checksums passed.
- Encryption verification: still pending (owner). Required before deploy.
- Earlier verified backup 20261214T1553Z predates 0015 and 0016.

## 7. Blockers (must close before GO)
1. Complete encryption verification of backup 20261218T0233Z.
2. Owner decision: accept that the branch will reach production without a Preview run (no isolated Preview exists), or delay until a sandbox Preview is set up. This is the main residual risk.
3. Owner approval, separately, of the merge of offline-voice-full into main and the production deploy.
Not blocking the deploy, but to track: Anthropic key-to-project mapping and any rotation; real Stripe, Resend and Anthropic paths are tested only with mocks.

## 8. Recommendation
NO-GO today. Code, database and rollback checks are clean. The remaining blockers are the pending encryption verification and the owner's decision on the no-Preview risk. Once those are closed, the branch can be given a conditional GO for a separate, explicitly approved merge and deploy.

## 9. Final pre-merge review (2026-12-18, branch HEAD 07477f0)

### 9.1 Confirmed
- Vercel: both projects use `main` as Production Branch; Ignored Build Step = Only build production; automatic domain assignment disabled. A merge builds a staged production deployment that does not take over the domain.
- Rollback target: BUEiKoAL6 (commit bbfb50e), promotable instantly, no data change.
- Backup: 20261218T0233Z, encryption verified, two local copies identical, 14/14 checksums. Drive recovery not yet recorded.
- Code: tested commit d44632e. No non-doc code change since then (checked). Merge dry run clean.
- Environment: no new required variables.

### 9.2 Authentication
- The only changed auth-related component is SignOutForm. It clears only the saved settings (rates and customers) on the phone. Waiting invoices are kept (checked in lib/offline/repo.ts).
- The auth callback builds redirects from the request's own origin, so it works on any host allowed by Supabase.
- Supabase Auth URL configuration (Redirect URLs and Site URL) on the production project was not checked from here. Password sign-in does not need a redirect, so this is not a gate. It IS needed for email links (confirmation, reset, magic link), and those must not be tested on the staged URL.

### 9.3 Staged deployment precautions
The staged deployment is a production build. It uses production Supabase, Stripe (live), Resend and Anthropic. So:
- Read-only checks only: page loads, password sign-in, dashboard, invoice list, open an invoice, saved prices.
- Do NOT on the staged URL: create or send invoices, record payments, start Stripe checkout or Connect, parse notes with AI (costs money), sign up, reset passwords, use magic links, or call /api/cron/reminders.
- Links in any email generated by the app point to NEXT_PUBLIC_APP_URL (the production domain), not the staged URL. Never send from the staged URL.
- Sessions are per host. Sign in again on the staged URL; this creates a session only.
- The offline service worker caches static assets for its own origin only, so the staged URL does not affect production.

### 9.4 Risk register
| Risk | Status | Mitigation |
|---|---|---|
| No isolated hosted Preview | accepted by owner | staged production build, read-only checks, manual promotion |
| Live Stripe, Resend, Anthropic paths untested in production | accepted | payment and email code unchanged on the branch except guard lines; not exercised on staged |
| Reminder cron at 15:00 UTC | controlled | do not promote 14:30 to 15:30 UTC |
| Drive recovery unconfirmed | open, recommended | confirm before promotion (encrypted local copies already verified) |
| Supabase redirect URLs | not checked | do not test email-link flows on staged |
| main redeploys after a push | controlled | any rollback followed by git revert before the next push to main |

### 9.5 Decision
**GO for the merge, conditional. NO-GO for promotion until the staged checks pass.**

Conditions for the merge (all must hold on the day):
1. Owner approval for the merge.
2. Read-only re-check of 0015 and 0016 against the checklist values, same day (confirm nothing has changed).
3. Ignored Build Step and Production Branch unchanged since 2026-12-18 (owner confirmed).

Conditions for promotion:
4. Staged build Ready, BUEiKoAL6 still serving the domain, and staged read-only checks pass.
5. Owner approval for promotion, outside 14:30 to 15:30 UTC.
6. Recommended, not a gate: Drive recovery check recorded.

Why GO: the tested code is unchanged, the database changes are already in production and verified, the rollback target is identified and instant, the domain stays on the old build until a manual promotion, and the payment and email code paths are unchanged on this branch.
