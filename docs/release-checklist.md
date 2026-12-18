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
| 19 | Vercel Preview variables contain no production secrets | OPEN (was FAIL) | Owner reports both outdated Preview deployments are deleted and the live site works. The production Supabase URL, anon key and service-role key were still enabled for Preview scope; deleting deployments does not change variable scope. Owner must confirm the Preview scope is removed. Not verifiable from here |
| 20 | Production migrations 0015, 0016, 0017 applied | OPEN | requires separate owner approval |
| 21 | Encrypted Google Drive backup verified on phone | PASS | owner reports byte-for-byte verification |
| 22 | Real Stripe, real AI, real email tested | NOT RUN | only local mocks used |
| 23 | Possible earlier real Anthropic call checked | OPEN | owner checks usage page |
| 24 | Android offline test on phone (build 547889b) | PASS | reported by owner: voice, invoice creation, save, reconnect, duplicate prevention |
| 25 | TypeScript 6 pin | PASS | owner approved |
| 26 | Sandbox Supabase ref for PREVIEW_APPROVED_SUPABASE_REFS | OPEN | not established; no sandbox project has been designated |
| 27 | Build at b37bca1 | PASS | next build exit 0 |
| 28 | Unit suite at b37bca1 | PASS | 118 passed, 14 skipped |
| 29 | Ignored Build Step skips Preview builds, on BOTH Vercel projects | OPEN | Not verifiable from here. Owner must check Settings → Git → Ignored Build Step on each project |
| 30 | Read-only production checks for 0015, 0016, 0017 prepared | PASS (local) | supabase/checks/production-readonly-0015-0017.sql; ran in a read-only session on the local sandbox, all SELECT |
| 31 | Read-only check proof (writes refused) | PASS | a CREATE TABLE in a read-only session fails with "cannot execute CREATE TABLE in a read-only transaction" |
| 32 | Production create_invoice matches the repo | RESOLVED (PASS) | Production text reconstructed byte-exact: md5(prosrc) 5adbdd43… , 5345 chars. Logic token-identical to repo 0002 (259 tokens). The difference is indentation only. 0015 adds only request-key logic; no production statement is removed or changed | Production body is 5345 chars, md5 9d2dcbd0…; repo 0002 body is 1496 chars, md5 5e87220e…. Production has logic not in any migration. Migration 0015 as written would overwrite it. 0015 must NOT be applied until the production body is captured and 0015 preserves it |

## Release blockers
- 19 (Preview scope still holds production secrets, unconfirmed): remove the Preview scope from the production Supabase variables in Vercel. Do not change Production scope.
- 29 (Ignored Build Step on both projects): confirm.
- Note: the Preview guard lives only on `offline-voice-full`. Any Preview of `main` (or another branch without the guard) runs with no guard. Only the Ignored Build Step or removing the secrets from Preview protects against that.
- 20 (migrations need owner approval).
- 26 (no sandbox project designated, so Preview cannot be allowed to run).
- Item 22 is a known gap. Decide whether to accept it or to test with a dedicated sandbox before release.

## Run at this step (local only, no production access)
| # | Check | Result | Evidence |
|---|---|---|---|
| 33 | Fresh clone with 0015, 0016, 0017 applied together | PASS | create_invoice md5 a4c9… (repo version); anon cannot execute, authenticated can |
| 34 | 0016 rehearsal C1–C5 on the combined clone | PASS | 5/5 (clone-only sequence reset applied) |
| 35 | 0017 before/after and signed-in create | PASS | anon refused by permission check; signed-in create returns an id |
| 36 | HTTP suite (H1–H12, R1–R2) against sandbox with 0015–0017 | PASS | 14/14 |
| 37 | Browser: fix-and-resubmit / reload mid-upload | PASS | 11/11 and 12/12 |
| 38 | Anon RPC over HTTP: create_invoice and remember_prices | PASS | HTTP 401, 42501 permission denied |
| 39 | Unit suite / typecheck / lint | PASS | 118 passed, 14 skipped; tsc OK; lint 0 errors, 8 warnings |

**Not yet done (blocked on the production function text):** item 32 remains a blocker. The reconstructed production body, its MD5 match, the exact diff, the corrected 0015 and the production-restoring rollback are all pending. The repo-version tests above prove the repo migrations work together, not that they preserve production's logic.

## Step 5 results (local)
| # | Check | Result | Evidence |
|---|---|---|---|
| 40 | Exact production rollback (supabase/rollback/0015_down_exact_production.sql) | PASS (clone) | restores md5(prosrc) 5adbdd43…, len 5345; removes key column and remember_prices; anon execute restored; reapply works |
| 41 | Rollback order | DOCUMENTED | 0017_down, then 0016_down, then 0015_down_exact_production |

## Production checks still to run (read-only, owner)
- P5: create_invoice execute grants (anon, authenticated, PUBLIC)
- P6–P9: remember_prices grants, RLS, row counts, duplicate key count
Run them only in a read-only transaction, one block at a time.

## Production read-only results (owner-run, combined query P5–P9)
| # | Check | Expected | Actual | Result |
|---|---|---|---|---|
| 42 | P5 create_invoice exists | true | true | PASS |
| 43 | P5 anon can execute | false (0001 revoked it) | false | PASS. 0017 is defence in depth, not a fix |
| 44 | P5 authenticated can execute | true | true | PASS |
| 45 | P5 PUBLIC can execute | false | false | PASS |
| 46 | P6 remember_prices exists | false (0016 not applied) | false | PASS |
| 47 | P6 anon / authenticated | absent | absent | PASS |
| 48 | P7 RLS invoices, line_items, profiles, price_list | true | true (all four) | PASS |
| 49 | P8 row counts | match the Termux backup | invoices 4, line_items 12, profiles 17, price_list 12. All match the backup | PASS |
| 50 | P9 request keys / duplicates | 0 / 0 | 0 / 0 | PASS |

**Production matches the repo baseline for all checks that have an expected value, except P8, which needs the backup counts.**
Production is the pre-0015, pre-0016 state. Nothing has been applied.

## Backup comparison (open)
Send the `rows=` lines from the most recent backup's SUMMARY.txt (one per table). The counts only, no data.
Alternatively, run the read-only backup script again now and send the counts. This gives a current baseline just before any migration.

## Production row-count baseline (Termux backup, owner-provided)
Pre-migration baseline. Use these counts for the post-apply comparison in `docs/production-apply-runbook.md`.

| Table | Rows |
|---|---|
| profiles | 17 |
| invoices | 4 |
| line_items | 12 |
| subscriptions | 17 |
| usage | 5 |
| ai_requests | 4 |
| demo_requests | 5 |
| feedback | 0 |
| invoice_signatures | 1 |
| job_request_hits | 1 |
| leads | 1 |
| price_list | 12 |
| waitlist | 0 |
| auth users | 17 |

No duplicate records were reported by the backup. P8 is complete.


## Vercel Preview scope progress (owner-reported, not verifiable from here)
- voicebillpro: `NEXT_PUBLIC_SUPABASE_URL`: Preview scope removed, Production kept, save succeeded (owner confirmed).
- voicebillpro: `SUPABASE_SERVICE_ROLE_KEY`: Production only (owner confirmed earlier).
- Still open: `NEXT_PUBLIC_SUPABASE_ANON_KEY` on voicebillpro; the same three variables on voicebillpro.com; Resend, Anthropic and Stripe live keys in Preview; Ignored Build Step on both projects.
- voicebillpro: `NEXT_PUBLIC_SUPABASE_ANON_KEY`: Preview scope removed, Production kept (owner confirmed).
- voicebillpro.com: `NEXT_PUBLIC_SUPABASE_URL`: Preview scope removed, Production kept (owner confirmed). Save succeeded with a warning (warning only, not blocked).
- voicebillpro.com: `NEXT_PUBLIC_SUPABASE_ANON_KEY`: Preview scope removed, Production kept (owner-reported as "same as the URL": saved with a warning only). Owner to confirm Production checked and Preview unchecked.
- voicebillpro.com: `SUPABASE_SERVICE_ROLE_KEY`: Preview unchecked, Production checked (owner confirmed).

## Preview scope status after these changes (owner-reported)
- voicebillpro: URL, anon key, service-role key: Preview removed, Production kept.
- voicebillpro.com: URL, anon key (owner to confirm), service-role key: Preview removed, Production kept.
- Still open: Resend, Anthropic and Stripe live keys in Preview (names only, not yet reported); Ignored Build Step on both projects (owner to confirm).
- voicebillpro.com: `NEXT_PUBLIC_SUPABASE_ANON_KEY`: Preview unchecked, Production checked (owner confirmed).

## Preview scope check: RESEND, ANTHROPIC, STRIPE (owner-reported)
- voicebillpro: no RESEND/ANTHROPIC/STRIPE variable has Preview checked (owner confirmed).
- voicebillpro.com: no RESEND/ANTHROPIC/STRIPE variable has Preview checked (owner confirmed).
- Still open: Ignored Build Step on both projects; Anthropic usage check.
- voicebillpro: Ignored Build Step set to "Only build production" (owner screenshot confirmed; command begins `if [ "$VERCEL_ENV" == "production" ]; then exit`).
- voicebillpro.com: Ignored Build Step set to "Only build production" (owner screenshot; "Ignored build step updated" confirmed after save).

## Anthropic usage, last 30 days (owner-reported, read-only)
| API key | Spend | Last spend |
|---|---|---|
| Voicebillpro4 | $0.07 | Dec 13 |
| Voicebillpro | $0.03 | Nov 24 |
| devclient-ai (DevClient AI, not VoiceBill Pro) | $0.15 | Dec 13 |
| Dashboard total | $0.24 | |

Per-key amounts add to $0.25, against a $0.24 dashboard total. Likely rounding to the cent; not investigated further.
Keys Voicebillpro2 and Voicebillpro3 show no spend in this period.
No key has been revoked or changed. Do not revoke any key until the live site's Anthropic usage is mapped and a replacement plan is approved.

## Which key each Vercel project uses (NOT YET DETERMINED)
- Method, without exposing any secret: in Vercel, check which ANTHROPIC_API_KEY variables exist on each project and their Environments. Do not copy values. Compare with the key's last-used dates in the Anthropic console.
- Open: which key the live voicebillpro and voicebillpro.com production environments use; what uses Voicebillpro4 (last spend Dec 13).

## Pre-migration backup: COMPLETE (owner-run, 2026-12-14)
- Step 1: backup script on phone matches repo (sha256 prefix 32ee3f23f671, SCRIPT_VERSION=2).
- Step 2: config verified (mode 600, production URL and reference only; key not displayed).
- Step 3: read-only backup COMPLETE and verified, folder 20261214T1553Z. Counts match the baseline. invoice_payments absent (expected, 0011 not applied).
- Step 4: COMPLETE.txt, MANIFEST.sha256 (14 files OK), no duplicates.
- Step 5: encrypted with GnuPG (symmetric AES-256), VoiceBill-Backup-20261214.tar.gz.gpg, prefix e0b051ad85. Yesterday's file was not overwritten.
- Step 5c and Step 6: decrypt listing OK (exit 0 0). Google Drive download returned BACKUP VERIFIED.
- Remaining housekeeping (owner decision): duplicate copies in Downloads (one from cp, one from a share "(1)"). Keep one verified copy in Drive; plain backup folder in Termux stays until the owner decides.

## Migration 0015 preflight (local, read-only and clone-based): PASS
- Production function text reconstructed; prosrc md5 5adbdd43…, 5345 characters (matches production fingerprint).
- Production-like clone (anon revoked, authenticated granted): applying 0015 keeps grants unchanged (anon false, authenticated true, PUBLIC false).
- After 0015: prosrc md5 22b96134fc3a517a04c4e28dd528b360 (len 2083). Use this for the post-apply check, in addition to the functiondef md5 a4c9278… from the earlier rehearsal.
- Exact rollback (supabase/rollback/0015_down_exact_production.sql): restores prosrc md5 5adbdd43…, grants unchanged, key column removed.
- Live site unchanged: all checks were on local copies or read-only queries. No migration applied.

## Migration 0015 production preflight: PASSED (owner-run, 2026-12-14)
- key_column 0, key_index 0, body_md5 5adbdd43afdf653442e1a2e6f10c0f2d, body_length 5345.
- anon_exec false, auth_exec true, public_exec false.
- invoices, line_items, profiles match the backup baseline.

## Migration 0015 apply: ON HOLD
- Owner paused the apply because Supabase reports an ongoing logging and monitoring incident.
- Production unchanged. Migrations 0016 and 0017 not applied.
- Before applying: owner confirms the incident is resolved, then the preflight block is re-run (production may have changed since the check above).

## Production 0015 post-apply: formal logic comparison (method validated; production run pending owner)
- Method: whitespace-normalised line comparison (leading/trailing spaces and blank lines removed; all other characters kept, including comments and literals).
- Expected: norm_md5 2fbd9a3976ae52314daf7c767295a5da, norm_lines 51 (tested migration body).
- Controls: an indented copy matches; a changed string literal does not match.
- Production raw length 7826 vs 2083 is attributed to indentation only; the normalised comparison decides it.
- Owner-run result: pending.

## Production migration 0015: VERIFIED (owner-run, 2026-12-14)
- Post-apply: key_column 1, key_index 1, security definer true, owner postgres, volatility v, search_path public, anon false, authenticated true, PUBLIC false.
- Index: unique on (user_id, client_request_id) where client_request_id is not null.
- Row counts unchanged: invoices 4, line_items 12, profiles 17. keyed_invoices 0 (no keyed invoices yet).
- Formal logic check: norm_md5 2fbd9a3976ae52314daf7c767295a5da, norm_lines 51. Matches the tested migration exactly after whitespace normalisation.
- Raw length 7826 vs 2083 is indentation from the SQL Editor paste (proved by the normalised check).

## Migration 0016 (remember_prices): PREPARED, NOT APPLIED
- Reference fingerprint (normalised): 36b3097fd0415d23dce267c381e8bd9b, 46 lines. File sha256 4fe5b23f3955099130c5c07f22057b06c72dda311342539ce62dceae94c04ddd (revised: invalid rate_cents and names skipped per entry; last valid duplicate wins; regressions C6 to C8). Rehearsal C1-C8 all PASS on a clean clone.
- Pre-check: supabase/checks/pre-0016-preflight-readonly.sql.
- Post-check: supabase/checks/post-0016-verify-readonly.sql.
- Live site: the current production app does not call remember_prices, so applying 0016 does not change live behaviour until the app is deployed.

## Migration 0016 (remember_prices): VERIFIED IN PRODUCTION (owner-run)
- Applied as the wrapped review copy of commit 49b368b (file sha256 4fe5b23f3955099130c5c07f22057b06c72dda311342539ce62dceae94c04ddd; wrapped 239d3fea146f87064057243a5ddc6fafe3885ed29f99f485aac2e6a4d1b417ef). Owner reported "Success. No rows returned."
- Post-apply: function_present 1, security_definer false, advisory_lock true, anon_exec false, auth_exec true, public_exec false, norm_md5 36b3097fd0415d23dce267c381e8bd9b, norm_lines 46.
- Row counts unchanged: invoices 4, line_items 12, profiles 17.
- Live app does not call remember_prices yet; app deploy still needs separate approval.
- Migration 0017: not applied.

## Migration 0017: SKIPPED FOR PRODUCTION (decision recorded)
- Pre-0017 preflight on production (owner-run): create_invoice count 1; anon_exec false; public_exec false; authenticated_exec true; service_role_exec true; remember_prices 1; invoices 4; line_items 12; profiles 17; price_list_rows 12.
- anon and PUBLIC already lack EXECUTE (from migration 0001), so 0017 would change nothing except re-grant service_role, which already has it.
- Decision: do not apply 0017 to production. File kept in repo for the record; supabase/rollback/0017_down.sql unchanged.

## Backup 20261218T0233Z (owner-run, 2026-12-18)
- Read-only export completed; 14 of 14 file checksums passed.
- AES-256 encryption and decryption verification passed.
- Google Drive upload completed; both local copies show matching SHA-256 checksums.
- OPEN: independent Drive recovery verification not yet confirmed by owner. Required before deploy recommended; see docs/production-deploy-plan.md.
- Predecessor verified backup 20261214T1553Z (pre-0015).

## Rollback target confirmed (owner, 2026-12-18)
- Current Vercel production deployment: BUEiKoAL6, status Ready and Current, commit bbfb50e, serving www.voicebillpro.com.
- This is the rollback target for the offline release.

## Backup 20261218T0233Z: verification update
- Encrypted backup verification passed; two separate local files have identical checksums.
- Independent Drive recovery verification: still not recorded. Owner to confirm before deploy.

## Vercel settings confirmed (owner, 2026-12-18)
- Both projects (voicebillpro, voicebillpro.com): Production Branch = main.
- Auto-assign Custom Production Domains: disabled on both. A new production deployment does not take over the domain until promoted manually.
- Ignored Build Step: set on both projects (owner confirmed earlier) to skip non-production builds.

## Pre-merge confirmations (owner, 2026-12-18)
- Both Vercel projects: Production Branch = main; Ignored Build Step = Only build production; Auto-assign Custom Production Domains = disabled.
- Rollback deployment: BUEiKoAL6, commit bbfb50e.
- Encrypted backup verification passed; two separate local files identical.
- Independent Drive recovery check: NOT recorded (recommended before promotion; not a gate for the merge, see docs/offline-deployment-readiness.md section 9).
