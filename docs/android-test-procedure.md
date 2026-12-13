# Android offline test: safe, free, isolated

## Why this setup

- **No new database, no cloud cost.** The test uses the local Supabase sandbox on your computer (Docker).
  It is a separate copy, so it cannot touch VoiceBill Pro or DevClient AI.
- **No production keys.** The test `.env.local` gets only the local Supabase URL and keys printed by
  `npx supabase status`. Leave Stripe, Anthropic, and Resend empty.
- **No deployment.** The phone connects to your computer over USB with `adb reverse`, so nothing is published.
- **Real secure origin.** Chrome treats `localhost` as secure, so the service worker and "Offline ready" work.

What this does not test: real cellular or Wi-Fi conditions. A final check on a real airplane-mode
phone is still needed before production.

## One-time setup on your computer

1. Install Docker Desktop (or Docker Engine), Node 20 or newer, and Android platform-tools (`adb`).
   All are free.
2. Get the branch without pushing to GitHub. The owner will send a file `offline-voice-full.bundle`.
   Run: `git clone offline-voice-full.bundle voicebill-test -b offline-voice-full`
3. `cd voicebill-test && npm ci`
4. Start the local database: `npx supabase start -x studio,imgproxy,mailpit,edge-runtime,logflare,vector,realtime`
   This applies migrations 0001 to 0015 to the local database only.
5. Run `npx supabase status` and copy the API URL and anon key. Create `.env.local` with ONLY:
   ```
   NEXT_PUBLIC_APP_URL=http://localhost:3000
   NEXT_PUBLIC_SUPABASE_URL=http://127.0.0.1:54321
   NEXT_PUBLIC_SUPABASE_ANON_KEY=<anon key from supabase status>
   SUPABASE_SERVICE_ROLE_KEY=<service role key from supabase status>
   ```
   Do not add any other keys. Never paste keys into chat or commit this file.
6. Build and start the app: `npx next build && npx next start -p 3000`
7. Phone: Settings → About phone → tap Build number 7 times. Then Developer options → USB debugging on.
   Plug in by USB and accept the computer's prompt.
8. Computer: `adb devices` must list the phone. Then:
   ```
   adb reverse tcp:3000 tcp:3000
   adb reverse tcp:54321 tcp:54321
   ```
9. Phone Chrome: install or update Chrome. For Spanish testing, switch the app's language in Settings.
   For on-device speech, open Chrome's voice input once with Wi-Fi on and let it download the English and Spanish packs.

## Test procedure

Use test customer names only (for example "Test Customer One"). Each step says what you should see.

**A. Setup while online**
1. Open `http://localhost:3000` in Chrome. Create a test account (for example `tester1@example.test`). Use a password you make up.
2. Settings: set business name, hourly rate $85, tax 0%. Save.
3. Open New invoice. Wait for the green "Offline ready" pill. Open "Work without internet" once.
   Expected: "Offline ready" shows. If not, wait 30 seconds and reload.

**B. Offline draft with a missing price**
4. Stop the computer's app server (Ctrl+C in its window). The offline page must still open from the phone's
   saved copy. Turn on airplane mode.
5. Open Chrome and go to `http://localhost:3000/offline`. Expected: the offline screen opens, status "Offline".
6. Type: `Fixed the faucet for Test Customer One. 1 hour at $85, faucet cartridge.` Tap Make invoice.
   Expected: the faucet cartridge line is red at $0.
7. Tap Save on this phone. Expected: "Waiting to upload: 1" and "Pending sync".

**C. Voice (verify each)**
8. Tap Speak and say a short job note in English. Note the "Voice" line and whether words appear.
   Expected: if the phone can recognise offline, "Offline voice verified" appears after the recording.
   If not, the message says voice didn't work, and typing still works. Record which happened.
9. Tap the keyboard's microphone (not the app's Speak button) and dictate a note. Expected: text appears in the note box.
10. Switch the app to Español and repeat steps 5 and 8 in Spanish.

**D. Reconnect and upload**
11. Restart the computer's app server (`npx next start -p 3000`). Turn airplane mode off, and turn Wi-Fi on.
12. Expected within about 30 seconds: the draft uploads and the pill changes to Synced. Open Invoices and
    confirm the invoice appears exactly once.
13. Reload the offline page. Expected: "Waiting to upload: 0".

**E. Duplicates**
14. Create one more offline draft. Start the upload, and turn airplane mode on quickly while it is
    uploading. Then turn it off. Expected: the invoice appears exactly once in Invoices (the server returns
    the same invoice for the same key).

**F. Sign-out and account safety**
15. Create one offline draft, then go online and sign out from Settings. Expected: the warning asks
    first. Tap Cancel, confirm you are still signed in, and the draft is still listed.
16. Sign out again and accept. Expected: rates and customers are removed from the phone; the draft is still
    waiting on the offline screen, with names hidden ("Sign in to see them").
17. Create a second account (`tester2@example.test`). Open the offline screen. Expected: tester1's customer
    name is not shown; the screen says invoices from another account are waiting.
18. Sign back in as tester1 while online. Expected: the waiting draft uploads once.

**G. Trust window**
19. Optional: once the phone is online, sign in, then turn airplane mode on and wait over 12 hours (or ask the
    owner for a shortcut test). Expected: customer names are hidden with the message about sign-in,
    and waiting invoices are still listed as a count.

**H. Restart**
20. Force-stop Chrome (App info → Force stop). With the app server still stopped and airplane mode on, open
    `http://localhost:3000/offline`. Expected: the page opens and waiting drafts are still there.

## Stop and report if

- Any invoice appears twice, or a name from one account appears under another.
- A red line becomes a normal price, or a draft disappears without uploading.
- The page shows an error or blank screen.
- Anything asks for a password or key you did not expect.

## Clean up

Stop the app and Supabase (`npx supabase stop`). Run `adb reverse --remove-all`. Nothing outside your computer
and phone is changed, and no production data is touched.
