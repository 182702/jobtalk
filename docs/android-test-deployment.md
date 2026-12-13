# Android test deployment (isolated from customer data)

Purpose: let you test the offline invoice feature on your Android phone without touching production
customers, invoices, or billing. Nothing here changes production.

## What stays separate

| Item | Production | Android test build |
| --- | --- | --- |
| Database | existing Supabase project | **new** Supabase project (free), used only for testing |
| Vercel scope | Production | **Preview** only |
| Stripe | live keys | test mode keys, or leave unset |
| Anthropic (AI parsing) | live key | **leave unset**: no paid calls |
| Resend (email) | live key | **leave unset**: no emails sent |
| Banner | none | "TEST BUILD, not the live app" on every page |

## Steps (run by the owner; nothing has been created yet)

1. **New Supabase project.** Create a project named `voicebillpro-test`. Do not open or change the
   existing project. Note its project URL and anon key. Do not paste keys into chat.
2. **Apply the schema to the test project only.** In the test project's SQL editor, run
   `supabase/migrations/0001_init.sql` through `0015_invoice_request_key.sql`, in order. Check that
   the SQL editor's project name says `voicebillpro-test` before each run.
3. **Auth settings (test project).** Authentication → URL Configuration: Site URL = the preview URL,
   and add `<preview URL>/auth/callback` to Redirect URLs.
4. **Vercel, Preview scope only.** For the `offline-voice-full` branch, set these under
   *Preview* (not *Production*):
   - `NEXT_PUBLIC_APP_URL` = the preview URL
   - `NEXT_PUBLIC_SUPABASE_URL` and `NEXT_PUBLIC_SUPABASE_ANON_KEY` = test project values
   - `SUPABASE_SERVICE_ROLE_KEY` = test project service key
   - Stripe: test-mode keys, or leave unset
   - Anthropic, Resend: leave unset
5. **Turn on Deployment Protection** for preview deployments, so only you can open the test URL.
6. **Deploy the branch as a preview** (this is not a production deploy and is not a merge).
7. **Check before testing:**
   - The orange "TEST BUILD" banner shows at the top.
   - Sign up with a test email. It appears in the *test* project's Authentication list and not in production.
   - The production project's Authentication and invoices lists have no new rows.

## Android test steps

Use Chrome on the phone, opened to the preview URL. Then follow the airplane-mode checklist in the
previous report (setup online, airplane mode, draft with a missing price, Speak, keyboard mic,
reconnect, sign-out warning, two accounts, Spanish, restart).

## Cost

Expected cost: $0.
- Vercel preview builds are included in the Vercel plan you already use. Check your plan's build-minute limit.
- The new Supabase project uses the free plan. Free plans allow a limited number of projects, and a
  project pauses after a period of inactivity. Pausing the test project does not affect production.
- Stripe test mode and the unset Anthropic and Resend keys mean no paid calls.
- If you add a paid key later, the cost changes. Ask before doing so.

## Remove the test build when finished

Delete the preview deployment in Vercel. Optionally delete the `voicebillpro-test` Supabase project.
Production is not affected.
