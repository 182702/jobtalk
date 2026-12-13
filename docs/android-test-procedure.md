# Android test procedure (Termux lab, fake data only)

This is the only Android test to run before a release. It uses the **phone test lab**: the app's real
offline screens, running on the phone against a fake backend. It cannot reach Supabase, Stripe, Resend or
Anthropic, and it needs no paid service and no new Supabase project.

Do **not** test on the real app with real sign-ups until the owner approves that separately. The
production-like tests need a sandbox that is not production.

## What the lab proves and what it does not

| Proves | Does not prove |
|---|---|
| Offline screens, drafts, red missing-price lines, encrypted storage on the phone | Real login, row security, real database behaviour (covered by the HTTP tests and the local rehearsal) |
| Upload exactly once, lost-reply handling, backend down/up, account switching on one phone | Speech recognition quality (see step C; it depends on the phone's own speech engine) |
| Sign-out warning and that waiting invoices are never deleted | Email, payments, AI output quality |

Offline voice recognition is **not verified** until a tester records a PASS in section C of
`PHONE-TESTS.md` on the actual phone.

## Part 1: Prepare the test package (on a computer, once per build)

The package is built from the current code and the lab folder. It contains only fake data and no keys.
Run this from a scratch folder, not from the production checkout:

```bash
git clone <repo> voicebill-lab-build && cd voicebill-lab-build
git checkout offline-voice-full                  # the branch being tested
git checkout origin/offline-test-lab -- lab      # adds the lab folder only (not a merge)
mkdir -p ~/lab-tools && cd ~/lab-tools && npm init -y >/dev/null && npm i esbuild@0.25.0
cd - && ESBUILD_DIR=$HOME/lab-tools bash lab/make-zip.sh
```

Check before copying to the phone (must print nothing):

```bash
unzip -p lab/dist/voicebill-lab.zip voicebill-lab/public/bundle.js | grep -aoE "supabase\.co|api\.stripe\.com|api\.resend\.com|api\.anthropic\.com|sk_live" || echo "clean"
```

Run the desktop scenario test (must print `TOTAL 30 / 30`):

```bash
LAB_DATA_DIR=/tmp/lab-data node lab/test/lab-check.cjs
```

## Part 2: Set up the phone (once)

1. Install **Termux from F-Droid** (the Google Play version is no longer maintained). Open it once.
2. In Termux, run `termux-setup-storage` and tap Allow. This gives access to Downloads.
3. Install the tools (free, Termux packages): `pkg update -y && pkg install -y nodejs unzip`
4. Copy `voicebill-lab.zip` to the phone's Downloads folder (USB cable or the file transfer you already use).
5. In Termux:
   ```bash
   cd ~ && unzip -o ~/storage/downloads/voicebill-lab.zip && cd voicebill-lab
   bash start.sh
   ```
   Leave this Termux window open for the whole test. It should say the lab is running on localhost:8787.
6. Open **Chrome** on the phone at `http://localhost:8787`. Check that the page says it is the test lab.
   Chrome must be the browser you test with. Do not use the Termux browser.

## Part 3: Run the test

Follow `PHONE-TESTS.md` in the package, sections A to H, in order. Each step has an expected result.
Write PASS or FAIL and a short note in the Result column. Keep the Termux window open.

Record at the top of the results: phone model, Android version, Chrome version, date, tester.

Use only the fake accounts `tester1@example.test` and `tester2@example.test`. The sign-in accepts any
example.test address; do not type a real email address.

## Part 4: Stop and report

Stop the test and report to the owner if any of these happen:
- The page asks for a real email, a password for a real account, or a payment.
- Anything appears to contact a website other than localhost (Chrome shows a different address in the bar).
- An invoice appears twice on `/control`.
- A customer name shows on the phone while signed out.
- The page shows an error screen or goes blank.

## Part 5: Clean up

1. In Chrome, open `http://localhost:8787/control` and tap reset: this clears the fake invoices on the lab server.
   To clear the phone's copy, open Chrome Settings > Site settings > localhost:8787 > Clear & reset.
2. In Termux, press Ctrl+C to stop the lab.
3. Delete the unzipped `voicebill-lab` folder and the zip from Downloads if you do not need them.
