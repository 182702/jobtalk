# Offline feature: preview and rollback plan

Status: prepared on branch `offline-voice-full`. NOT pushed, NOT merged, NOT deployed.

## Production baseline (backup)
- Production = `main` at `bbfb50e` (the owner should confirm the live Vercel deployment matches this commit).
- Local backup: tag `backup/production-main-bbfb50e`, and a source archive `production-main-bbfb50e.tar.gz`
  (SHA-256 `ffccffbad917ea730d2236247aa647a87e46dd3a3206b783fd786723a031377c`).

## Before any Vercel preview
1. Vercel → Environment Variables: no Preview-scoped variable may hold a production Supabase, Stripe, Anthropic
   or Resend secret. A preview that uses the production database would write test invoices into live data.
2. Migration 0015 is NOT applied to production. The app sends a request key; an old database ignores it,
   so duplicate protection is off there. A preview must not share a database with production.
3. Ignored Build Step (if you choose to block branch builds): `if [ "$VERCEL_ENV" = "production" ]; then exit 1; else exit 0; fi`

## Rollback
- Code: Vercel → Deployments → choose the `bbfb50e` production deployment → Instant Rollback (promote). Or revert the merge on `main`.
- Database (only if migration 0015 was ever applied): run `supabase/rollback/0015_down.sql` once in the SQL editor.
  It restores the previous `create_invoice`, drops the key index, and drops the key column. No other data changes.
  Tested on the local sandbox only.
- Source: `git checkout backup/production-main-bbfb50e` or unpack the archive.

## Not covered by any test here
- Real Stripe checkout and webhooks, real AI parsing, real email, and the live Supabase database.
- Offline voice recognition on a phone (see the risks section of the release report).
