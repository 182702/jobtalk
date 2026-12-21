// Offline trust window, shared phones, account switching and temporary errors (HTTP 429).
// Runs ONLY against the local sandbox. Fictional accounts and customers only.
//
// Hard checks (must pass): another account's customers never reach a different account's screens,
// a 429 never signs anyone out, and the 12-hour trust window hides customer names on /offline.
// RISK lines: behaviour that is observed and reported, not asserted, because it is a design
// decision to be made before any code change (see the report).
const { chromium } = require('/opt/node-tools/node_modules/playwright'); const fs = require('fs');
const path = require('path');
const { assertSandbox } = require('./guard.cjs'); assertSandbox(process.env.VBP_APP || 'http://127.0.0.1:3123');
const D = process.env.VBP_SANDBOX_DIR; const B = process.env.VBP_APP || 'http://127.0.0.1:3123';
const OUT = process.env.VBP_OUT || '.';
const API = fs.readFileSync(D + '/api_url.txt', 'utf8').trim(), KEY = fs.readFileSync(D + '/svc_key.txt', 'utf8').trim();
const H = { apikey: KEY, Authorization: 'Bearer ' + KEY, 'Content-Type': 'application/json' };
const res = []; const ok = (c, m) => { res.push(!!c); console.log((c ? 'PASS ' : 'FAIL ') + m); };
const risk = (present, m) => console.log((present ? 'RISK-OBSERVED ' : 'RISK-NOT-OBSERVED ') + m);
const rnd = () => Math.random().toString(36).replace(/[^a-z]/g, '').slice(0, 6);
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const TIMINGS = [];
const until = async (label, fn, ms = 20000, step = 150) => {
  const t0 = Date.now(); let last = null;
  while (Date.now() - t0 < ms) { last = await fn(); if (last) break; await sleep(step); }
  TIMINGS.push(label + ' ' + (Date.now() - t0) + 'ms ' + (last ? 'met' : 'TIMEOUT'));
  return !!last;
};
// Capitalised names: the offline note parser reads customer names from capitalised words.
const nm = () => rnd().charAt(0).toUpperCase() + rnd().slice(1);
const DANA = 'Dana Trust ' + nm(), DANA_EMAIL = 'dana.' + rnd() + '@example.com';
const BO = 'Bo Other ' + nm(), BO_EMAIL = 'bo.' + rnd() + '@example.com';
const QUEUED = 'Queued Client ' + nm();
const idbInfo = (p) => p.evaluate(() => new Promise((resolve) => {
  const r = indexedDB.open('voicebill-offline');
  r.onsuccess = () => { const d = r.result; const tx = d.transaction(['queue', 'kv'], 'readonly');
    const q = tx.objectStore('queue').getAll(); const kv = tx.objectStore('kv').get('settings'); const cf = tx.objectStore('kv').get('status:confirmed');
    tx.oncomplete = () => resolve({ queue: q.result, settings: !!kv.result, confirmedAt: cf.result ? cf.result.at : null, confirmedUser: cf.result ? cf.result.userId : null }); };
  r.onerror = () => resolve({ queue: [], settings: false, confirmedAt: null, confirmedUser: null });
}));
// Moves the stored "last confirmed online" time (status:confirmed) to a given instant, as if the phone had not checked since then.
const setConfirmedAt = (p, iso) => p.evaluate((iso) => new Promise((resolve) => {
  const r = indexedDB.open('voicebill-offline');
  r.onsuccess = () => { const tx = r.result.transaction(['kv'], 'readwrite'); const st = tx.objectStore('kv');
    const g = st.get('status:confirmed'); g.onsuccess = () => { if (!g.result) return; st.put({ userId: g.result.userId, at: iso }, 'status:confirmed'); };
    tx.oncomplete = () => resolve(true); tx.onerror = () => resolve(false); };
  r.onerror = () => resolve(false);
}), iso);
const offlineReady = (p) => p.evaluate(() => new Promise((resolve) => {
  const r = indexedDB.open('voicebill-offline');
  r.onsuccess = () => { const tx = r.result.transaction(['kv'], 'readonly'); const g = tx.objectStore('kv').get('status:offlineReady'); tx.oncomplete = () => resolve(!!g.result); };
  r.onerror = () => resolve(false);
}));
const profileId = async (email) => { for (let i = 0; i < 30; i++) { const r = await (await fetch(API + '/rest/v1/profiles?select=id&email=eq.' + encodeURIComponent(email), { headers: H })).json(); if (r[0]) return r[0].id; await sleep(500); } throw new Error('no profile for ' + email); };
const patch = (id, body) => fetch(API + '/rest/v1/profiles?id=eq.' + id, { method: 'PATCH', headers: H, body: JSON.stringify(body) });
const seedInvoice = async (userId, customer, email, number) => {
  const id = require('crypto').randomUUID();
  const r = await fetch(API + '/rest/v1/invoices', { method: 'POST', headers: { ...H, Prefer: 'return=minimal' }, body: JSON.stringify({ id, user_id: userId, number, customer_name: customer, customer_email: email, issued_on: '2026-12-20', status: 'unpaid', subtotal_cents: 10000, tax_rate_bps: 0, tax_cents: 0, total_cents: 10000, public_token: 'trust-' + rnd() + rnd(), doc_type: 'invoice', language: 'en', reminders_sent: 0, view_count: 0, reminders_off: false }) });
  if (!r.ok) throw new Error('seed invoice failed ' + r.status + ' ' + (await r.text()).slice(0, 200));
};
const invoicesNamed = async (name) => (await (await fetch(API + '/rest/v1/invoices?select=id,customer_name,user_id&customer_name=eq.' + encodeURIComponent(name), { headers: H })).json());
const signup = async (p, email) => { await p.goto(B + '/signup'); await p.fill('#email', email); await p.fill('#password', 'password123'); await p.click('button[type=submit]'); await p.waitForURL('**/start'); };
const login = async (p, email) => { await p.goto(B + '/login'); await p.fill('#email', email); await p.fill('#password', 'password123'); await p.click('button[type=submit]'); await p.waitForURL(/\/(start|invoices|new)/, { timeout: 15000 }); };
// Types a job note offline and returns what the draft editor shows for the customer email (value of any email input).
const draftEmailOffline = async (ctx, p, customer) => {
  await ctx.setOffline(true);
  await p.goto(B + '/new'); await p.waitForSelector('#offlineNote', { timeout: 15000 });
  await p.fill('#offlineNote', `Fixed the tap for ${customer}. 1 hour at $85.`);
  await p.click('button:has-text("Make invoice")');
  await p.waitForSelector('input[type=email]', { timeout: 15000 }).catch(() => {});
  return await p.evaluate(() => { const e = document.querySelector('input[type=email]'); return e ? e.value : null; });
};
const saveOnPhone = async (ctx, p, customer, expectQueue) => {
  await ctx.setOffline(true);
  await p.goto(B + '/new'); await p.waitForSelector('#offlineNote');
  await p.fill('#offlineNote', `Fixed the tap for ${customer}. 1 hour at $85, washer $20.`);
  await p.click('button:has-text("Make invoice")'); await p.waitForSelector('button:has-text("Save on this phone")');
  await p.click('button:has-text("Save on this phone")');
  return until('saved-' + customer, async () => (await idbInfo(p)).queue.length === expectQueue, 15000);
};

(async () => {
  const emailA = 'trusta' + Date.now() + '@example.com', emailB = 'trustb' + Date.now() + '@example.com';
  const b = await chromium.launch();
  const ctx = await b.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, serviceWorkers: 'allow' });
  const p = await ctx.newPage(); const errs = []; p.on('pageerror', e => errs.push(e.message)); p.on('dialog', d => d.accept());
  let invoicePosts = 0; p.on('request', r => { if (r.method() === 'POST' && r.url().includes('/api/invoices')) invoicePosts++; });

  try {
    // ---- Setup: account A with a customer, rates on the phone, offline page ready ----
    await signup(p, emailA); const idA = await profileId(emailA);
    await patch(idA, { business_name: 'Lanzo Plumbing', hourly_rate_cents: 8500, tax_rate_bps: 825 });
    await seedInvoice(idA, DANA, DANA_EMAIL, 9001);
    // Customers are saved to the phone on the second online visit (NewInvoice saves once settings exist).
    await p.goto(B + '/new'); await p.waitForSelector('#note'); await sleep(2000);
    await p.goto(B + '/new'); await p.waitForSelector('#note');
    ok(await until('A-settings', async () => (await idbInfo(p)).settings, 20000), 'A: rates and customers saved on phone while online');
    ok(await until('A-offline-ready', async () => offlineReady(p), 60000), 'A: offline page stored');
    ok((await idbInfo(p)).confirmedAt !== null, 'A: last online sign-in check recorded on the phone');

    // ---- 1. Inside the 12-hour window: cached customer is used offline (positive control) ----
    const emailInWindow = await draftEmailOffline(ctx, p, DANA);
    ok(emailInWindow === DANA_EMAIL, 'window open: cached customer email is used for the offline draft (control)');
    await ctx.setOffline(false);

    // ---- 2. After the 12-hour window: names hidden on /offline, and what the draft editor still shows ----
    await p.goto(B + '/new'); await p.waitForSelector('#note'); // online refresh
    await until('A-confirmed-online', async () => (await idbInfo(p)).confirmedAt !== null);
    const thirteenHoursAgo = new Date(Date.now() - 13 * 60 * 60 * 1000).toISOString();
    ok(await setConfirmedAt(p, thirteenHoursAgo), 'expiry: last sign-in check moved to 13 hours ago (test clock)');
    await ctx.setOffline(true);
    await p.goto(B + '/offline'); await sleep(1500);
    const hiddenText = (await p.evaluate(() => document.body.innerText));
    ok(hiddenText.includes("hasn't checked your sign-in") || hiddenText.includes('Customer names are hidden'), 'expiry: /offline says customer names are hidden');
    ok(!hiddenText.includes(DANA), 'expiry: customer name not shown on /offline');
    const emailAfter = await draftEmailOffline(ctx, p, DANA);
    risk(emailAfter === DANA_EMAIL, 'after 12h, the offline draft editor still fills customer email "' + (emailAfter || '') + '" from the cached list (names hidden but email shown)');
    await ctx.setOffline(false);

    // ---- 3. Shared phone: nobody signed in, still inside the window (offline) ----
    await p.goto(B + '/new'); await p.waitForSelector('#note');
    await until('A-confirmed-fresh', async () => { const i = await idbInfo(p); return i.confirmedAt && Date.now() - Date.parse(i.confirmedAt) < 60000; });
    await ctx.setOffline(true);
    await ctx.clearCookies();
    await p.goto(B + '/offline'); await sleep(1500);
    const sharedText = await p.evaluate(() => document.body.innerText);
    risk(sharedText.includes(DANA), 'shared phone, no session, offline, inside the window: /offline shows customer "' + DANA + '"');
    const sharedEmail = await draftEmailOffline(ctx, p, DANA);
    risk(sharedEmail === DANA_EMAIL, 'shared phone, no session, offline: new draft gets customer email from account A');
    ok((await idbInfo(p)).settings === true, 'shared phone, no session, offline: A\'s rates are kept (no wipe while offline)');
    await ctx.setOffline(false);

    // ---- 4. Account switching on the same phone, online then offline ----
    await ctx.clearCookies();
    await signup(p, emailB); const idB = await profileId(emailB);
    await patch(idB, { business_name: 'Bee Electric', hourly_rate_cents: 9000, tax_rate_bps: 0 });
    await seedInvoice(idB, BO, BO_EMAIL, 9101);
    await p.goto(B + '/new'); await p.waitForSelector('#note');
    ok(await until('B-settings', async () => { const i = await idbInfo(p); return i.settings && i.confirmedUser === idB; }, 20000), 'switch: B signed in online, phone now confirmed for B');
    await ctx.setOffline(true);
    const switchEmail = await draftEmailOffline(ctx, p, DANA);
    ok(switchEmail !== DANA_EMAIL, 'switch: account A\'s customer email is NOT offered to account B (got "' + (switchEmail || '') + '")');
    await p.goto(B + '/offline'); await sleep(1000);
    const bText = await p.evaluate(() => document.body.innerText);
    ok(!bText.includes(DANA) && !bText.includes(DANA_EMAIL), 'switch: A\'s customer name and email are not on B\'s screens');
    ok(await p.evaluate(() => document.body.innerText).then(t => !t.includes(DANA)), 'switch: confirmed no A customer on B\'s offline screen');
    await ctx.setOffline(false);

    // ---- 5. Temporary errors: HTTP 429 on sign-in check and on invoice upload ----
    await ctx.clearCookies();
    await login(p, emailB);
    await p.goto(B + '/new'); await p.waitForSelector('#note');
    await until('B-settings-again', async () => (await idbInfo(p)).settings, 20000);
    await p.route('**/api/offline-check', (route) => route.fulfill({ status: 429, contentType: 'application/json', body: '{"error":"Too many requests"}' }));
    await p.goto(B + '/offline'); await sleep(2000);
    const after429 = await idbInfo(p);
    ok(after429.settings === true, 'HTTP 429 on sign-in check: rates kept on the phone (not treated as signed out)');
    const notSignedOut = !(await p.evaluate(() => document.body.innerText)).includes('Sign in to see them');
    ok(notSignedOut, 'HTTP 429 on sign-in check: screen does not say "Sign in to see them"');
    await p.unroute('**/api/offline-check');

    ok(await saveOnPhone(ctx, p, QUEUED, 1), 'B: an invoice saved on the phone while offline');
    await p.route('**/api/invoices', (route) => route.request().method() === 'POST' ? route.fulfill({ status: 429, contentType: 'application/json', body: '{"error":"Too many requests"}' }) : route.continue());
    await ctx.setOffline(false);
    await p.goto(B + '/offline'); await sleep(2500);
    const sync429 = await idbInfo(p);
    ok(sync429.queue.length === 1, 'HTTP 429 on upload: the invoice stays on the phone (queue 1)');
    ok(sync429.queue.length === 1 && sync429.queue[0].status !== 'invalid', 'HTTP 429 on upload: the invoice is not marked invalid');
    ok((await invoicesNamed(QUEUED)).length === 0, 'HTTP 429 on upload: nothing saved on the server yet');
    await p.unroute('**/api/invoices');
    await p.goto(B + '/offline');
    ok(await until('429-recovered', async () => (await idbInfo(p)).queue.length === 0, 30000), 'HTTP 429 on upload: the invoice uploads after the limit clears');
    const rows429 = await invoicesNamed(QUEUED);
    ok(rows429.length === 1, 'HTTP 429 on upload: exactly one server invoice after recovery (rows ' + rows429.length + ')');

    // ---- 6. Mobile screenshot: invoice creation (fictional data) ----
    await p.goto(B + '/new'); await p.waitForSelector('#note'); await sleep(800);
    await p.screenshot({ path: path.join(OUT, 'shots3-invoice-creation-en.png'), fullPage: true });
    console.log('SCREENSHOT invoice creation saved');
  } catch (e) {
    console.log('ERROR ' + e.message); res.push(false);
  } finally {
    console.log('TIMINGS ' + TIMINGS.join(' | '));
    if (errs.length) console.log('page errors: ' + errs.length);
    await b.close();
  }
  console.log('\n' + res.filter(Boolean).length + '/' + res.length + ' hard checks passed');
  process.exit(res.length && res.every(Boolean) ? 0 : 1);
})();
