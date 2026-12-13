# Release checklist (offline branch `offline-voice-full`)

Status key: PASS, FAIL (blocks release), OPEN (needs owner action), NOT RUN.
Nothing here has been pushed, merged, deployed, or applied to production.

| # | Check | Result | Evidence |
|---|---|---|---|
| 1 | Unit tests (vitest) | PASS | 116 passed, 14 skipped (HTTP suite, see 2) |
| 2 | HTTP request-key and price-list suite (H1–H12, R1–R2) | PASS | 14/14 with HTTP_TESTS=1 against local sandbox |
| 3 | Browser: fix-and-resubmit | PASS | 11/11 |
| 4 | Browser: reload mid-upload | PASS | 12/12 |
| 5 | Migration 0015 rehearsal: apply, md5 after = a4c9278…, rollback md5 = 5e87220…, reapply | PASS | clone rt_g |
| 6 | Migration 0016 rehearsal C1–C5 | PASS | clone rt_f, 5/5 |
| 7 | Migration 0017 (anon cannot execute create_invoice) before/after | PASS | clone rt_g; signed-in create still works |
| 8 | Migration 0017 rollback restores anon execute | PASS | clone rt_g |
| 9 | Typecheck (TypeScript 6.0.3) | PASS | tsc --noEmit |
| 10 | Lint | PASS with 8 warnings | 0 errors |
| 11 | Production build | PASS | next build exit 0 at 130eb17 |
| 12 | Secret scan of tracked files | PASS | no live keys found |
| 13 | Production baseline tag and source archive | PASS | bbfb50e; archive SHA-256 ffccffba… |
| 14 | Lockfile sources | PASS | registry.npmjs.org only |
| 15 | Unit suite cannot reach external APIs (bogus keys, dead proxy) | PASS | 116 passed |
| 16 | HTTP and browser tests refuse non-local targets | PASS | assertLocal; localhost:3123 hard-coded |
| 17 | Preview deploy guard: allowlist of approved sandbox refs | PASS in tests | 17/17 in deploy-guard tests, including the exact Vercel Preview config found |
| 18 | Production Supabase denylist populated | PASS (local, commit b37bca1) | vkrnpq… is denylisted and refused even when listed as approved |
| 19 | Vercel Preview variables contain no production secrets | FAIL | Owner reports the production Supabase URL, anon key and service-role key are enabled for Preview. Preview must stay blocked until fixed |
| 20 | Production migrations 0015, 0016, 0017 applied | OPEN | requires separate owner approval |
| 21 | Encrypted Google Drive backup verified on phone | PASS | owner reports byte-for-byte verification |
| 22 | Real Stripe, real AI, real email tested | NOT RUN | only local mocks used |
| 23 | Possible earlier real Anthropic call checked | OPEN | owner checks usage page |
| 24 | Android offline test on phone (build 547889b) | PASS | reported by owner: voice, invoice creation, save, reconnect, duplicate prevention |
| 25 | TypeScript 6 pin | PASS | owner approved |
| 26 | Sandbox Supabase ref for PREVIEW_APPROVED_SUPABASE_REFS | OPEN | not established; no sandbox project has been designated |
| 27 | Build at b37bca1 | PASS | next build exit 0 |
| 28 | Unit suite at b37bca1 | PASS | 118 passed, 14 skipped |

## Release blockers
- 19 (Preview holds production secrets): fix in Vercel, or block Preview builds entirely (Ignored Build Step, $0).
- 20 (migrations need owner approval).
- 26 (no sandbox project designated, so Preview cannot be allowed to run).
- Item 22 is a known gap. Decide whether to accept it or to test with a dedicated sandbox before release.
