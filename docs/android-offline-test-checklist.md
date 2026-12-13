# Android test checklist: offline invoices, sync and offline voice

Test on the phone you use for the job, on the same browser you use day to day. Use a **test account**
(a new sign-up with an example.com address), never your real customer data. Turn on airplane mode
where a step says "offline". Write PASS, FAIL or NOT TESTED in the last column and note the phone model,
Android version and browser name at the top.

Phone: ________  Android: ________  Browser: ________  Tester date: ________

## A. Setup (online)

| # | Step | Expected | Result |
|---|------|----------|--------|
| A1 | Open VoiceBill Pro, sign in to the test account. | Dashboard loads. | |
| A2 | Settings: set business name, hourly rate, tax. Save. | "Saved." appears. | |
| A3 | Open New invoice, wait about 5 seconds. | "Offline ready" or "Listo sin internet" shows on the offline screen. | |
| A4 | Open /offline. | Status shows "Online". | |

## B. Offline voice recognition (verify separately; do not assume)

The app's offline voice depends on your phone's speech engine and language pack. Typing always
works. Record what really happens.

| # | Step | Expected | Result |
|---|------|----------|--------|
| B1 | Check Settings > Google > Voice/Speech (or Samsung equivalent): is an offline English pack downloaded? Note the answer. | Recorded. | |
| B2 | Turn on airplane mode. Open /offline. Tap the Speak button. | Either speech starts, or a clear message says voice is not available offline. No error page. | |
| B3 | If speech starts, say: "Fixed the sink for Test Customer. One hour at eighty-five dollars." Tap stop. | Text appears in the note box. | |
| B4 | Repeat B3 with the phone's keyboard microphone instead of the app button. | Text appears in the box. | |
| B5 | Turn airplane mode off. Repeat B3 online. | Voice works online. | |
| B6 | Record the outcome in one sentence: "Offline voice worked / did not work on <phone>." | Only this result may be reported as the offline voice status. | |

Do not report offline voice as working unless B2 or B3 produced text with airplane mode on.

## C. Offline invoice creation

| # | Step | Expected | Result |
|---|------|----------|--------|
| C1 | Airplane mode on. Open /offline. Type: "Replaced the water heater for Test Customer. 3 hours, heater $450." Make invoice. | Review screen; price for the 3 hours uses your saved $85 rate or flags a missing price in red. | |
| C2 | Check each line. Tap "Save on this phone". | "Saved on this phone" message; "Waiting to upload: 1" shows. | |
| C3 | Close the browser tab completely. Reopen the app while still offline. | The waiting invoice is still listed (customer name shows only if you are signed in). | |
| C4 | Turn airplane mode off. Wait up to 30 seconds. | Invoice uploads. Waiting count returns to 0. | |
| C5 | Open /invoices. | Exactly one invoice for Test Customer. | |

## D. Synchronization and retries

| # | Step | Expected | Result |
|---|------|----------|--------|
| D1 | Airplane mode on. Save two offline invoices. Turn airplane mode off, then tap Sync now. | Both upload once each. /invoices shows two, not four. | |
| D2 | Turn on airplane mode during an upload (start the sync, then enable airplane mode quickly). | Message says upload failed; draft stays on phone. | |
| D3 | Turn airplane mode off, tap Sync now. | Draft uploads once; no duplicate in /invoices. | |
| D4 | Force a rejected draft: if you can, enter a customer email that is invalid in a saved draft. Sync. | Draft shows "Needs a fix" and is NOT retried automatically. | |
| D5 | Tap "Fix and resubmit" on that draft, correct it, tap "Save and upload". | Corrected invoice appears once; the bad draft is gone from the phone. | |

## E. Account isolation on one phone

| # | Step | Expected | Result |
|---|------|----------|--------|
| E1 | Account 1: save one offline invoice (airplane mode). Do not upload it. | Waiting: 1. | |
| E2 | Tap Log out. Read the warning. Tap Cancel. | You stay signed in; the waiting invoice is still there. | |
| E3 | Log out for real. Sign in as Account 2 (second test account). | Account 1's customer name is NOT shown; only a count. | |
| E4 | Account 2: go online. | Account 1's invoice does NOT upload under Account 2. | |
| E5 | Log in as Account 1 again, go online. | Account 1's waiting invoice uploads once. | |

## F. Network trouble during save

| # | Step | Expected | Result |
|---|------|----------|--------|
| F1 | Online, fill an invoice, and tap Save. Immediately turn on airplane mode before the page responds. | Message says it could not reach the server; no duplicate created later. | |
| F2 | Turn airplane mode off. Tap Save again (or Sync now). | One invoice in /invoices for that job. | |

## G. Stop conditions

Stop testing and report to the developer if any of these happen:
- An invoice appears twice in /invoices.
- An invoice from one test account is visible or uploads under another account.
- A customer name appears on the phone while signed out.
- A real customer's email receives anything during testing. (Use only example.com test addresses.)
- The app shows an error page or blank screen.

Keep the phone's test data separate: sign out of the test accounts and clear site data for the app
when finished.
