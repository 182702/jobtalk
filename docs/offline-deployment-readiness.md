# Offline deployment readiness review (branch offline-voice-full, HEAD 9042638)

Status: NOT APPROVED FOR MERGE OR DEPLOY. Owner approval required. Nothing has been pushed, merged or deployed.

## 1. Database migrations and history
| Migration | Production state | Evidence |
|---|---|---|
| 0001 to 0014 | applied earlier | existing baseline |
| 0015 invoice request key | applied and verified | key column 1, unique index 1, logic check norm_md5 2fbd9a3976ae52314daf7c767295a5da (51 lines) |
| 0016 remember_prices | applied and verified | function 1, security definer false, advisory lock true, anon false, auth true, public false, norm_md5 36b3097fd0415d23dce267c381e8bd9b (46 lines); counts 4/12/17 unchanged |
| 0017 restrict create_invoice | SKIPPED (no effect) | anon and public already false; service_role already true |

History compatibility:
- Production migrations were applied manually in the SQL Editor. Supabase's schema_migrations table does not record 0015, 0016 or the skipped 0017.
- Do NOT run `supabase db push` or any migration runner against production. SETUP.md mentions `db push` for new projects; it would attempt every migration again.
- No CI workflow applies migrations (checked .github).

## 2. Backups
- Last verified backup: ~/vbp-backup/20261214T1553Z (manifest OK, GPG encrypted, Drive copy verified). It predates 0015 and 0016.
- Recommended before any app deploy: one fresh read-only backup with the same script, verified the same way. Owner-run.

## 3. Rollback readiness
- Database: 0016 rollback is supabase/rollback/0016_down.sql (drop function only; price_list rows kept). 0015 rollback is supabase/rollback/0015_down_exact_production.sql. Order if ever needed: 0016 then 0015. The app must stop calling the function first.
- App: Vercel previous deployment promotion. Known-good commits: 7926643 and bbfb50e (tag backup/production-main-bbfb50e).
- Note: 0016 is in production but the live app does not call it. Rolling back the app alone is therefore safe for 0016.

## 4. Security
- create_invoice: anon and PUBLIC execute false; authenticated true (production verified).
- remember_prices: security invoker; caller uid only; anon and PUBLIC revoked; 150-row cap; 1000-character names; rates 1 to 100000000; invalid entries skipped without failing the save.
- Preview isolation: the deploy guard (lib/deploy-guard.ts, instrumentation.ts) exists only on this branch. Both Vercel projects use "Only build production" as the Ignored Build Step, and Preview has no service role, Supabase URL or anon key. No RESEND, ANTHROPIC or STRIPE variable is set for Preview.
- Open: Anthropic key-to-project mapping is not determined; no keys have been revoked. Owner decision.
- Open: real Stripe, Resend and Anthropic paths are tested only with local mocks, not in production.

## 5. Tests run for this review (HEAD 9042638)
- npm run typecheck: PASS (exit 0).
- npm run lint: 0 errors, 8 warnings.
- npx vitest run: 17 files passed, 1 skipped; 118 tests passed, 14 skipped. Skipped = HTTP and browser suites, which need the local sandbox app and are gated by env.
- tests/deploy-guard.test.ts: 17/17 PASS.
- next build (placeholder env, no production contact): PASS.
- 0016 rehearsal C1 to C8 on a clean clone (rt_k): all PASS. C6 and C7 fail on the previous version, confirming they are real regression tests.
- Not re-run in this review: HTTP request-key suite and browser e2e against the sandbox app. They passed on earlier commits (14/14, 11/11, 12/12). Re-run before merge if the offline code changed since then.
- Earlier phone lab test (Termux, build 547889b): offline voice, invoice save, reconnect and duplicate prevention reported PASS by owner.

## 6. Blockers and decisions for the owner
1. Live-site checks after 0015 (sign in, dashboard, invoice list, open an existing invoice) are still not recorded. Required before deploy.
2. Fresh verified backup before the app deploy (recommended).
3. No Preview environment is isolated, so the 82-file change cannot be checked on a Preview URL first. It goes straight to production on merge. Decide whether to accept that or delay.
4. Approve merge of offline-voice-full into main and the production deploy, separately.
5. Anthropic key mapping and any rotation: not part of this deploy.

## 7. Recommendation
Code-level checks are clean. Deployment is not yet ready until items 1 and 2 are done and item 3 is accepted. Merge and deploy need separate approval.
