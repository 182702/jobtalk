# Before pushing the branch to GitHub (owner checks in the dashboards)

Do these before any push of `offline-voice-full`. The sandbox cannot see these settings.

## 1. Vercel: no preview build can reach production credentials

Vercel project → Settings → Environment Variables:
- For every variable that holds a Supabase, Stripe, Anthropic, or Resend secret, check which
  environments it applies to. If "Preview" is ticked (or "All Environments"), a branch build would use
  the live key. Untick Preview for those, or remove them from Preview.
- Note the result for each variable.

Vercel project → Settings → Git:
- Production Branch must be `main`.
- Choose one:
  a. **Simplest:** add this Ignored Build Step, so only production builds run and branch builds are skipped:
     `if [ "$VERCEL_ENV" = "production" ]; then exit 1; else exit 0; fi`
     (Exit 1 means build, exit 0 means skip.) Production deploys from `main` are unaffected.
  b. Or turn off automatic preview deployments for branches.

Vercel → Deployments: confirm no preview deployment appears after a push. Until you have checked, do not push.

## 2. GitHub

- The repository has no GitHub Actions workflows (checked in the repository).
- In github.com → Settings → Secrets and variables → Actions: confirm no workflow secrets are needed for
  preview builds. Vercel builds run on Vercel, not GitHub.

## 3. Repository content

- `.env*.local` is git-ignored. Confirm the branch contains no `.env` files:
  `git log --all --oneline -- '*.env*'` should print nothing.

## Result

Write the result of each item here before pushing: 
- Preview env vars with production secrets: none / list
- Ignored Build Step set: yes / no
- Production branch is `main`: yes / no
