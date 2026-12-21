// Offline trust window, shared phones, account switching and temporary errors (HTTP 429).
// Runs ONLY against the local sandbox. Fictional accounts and customers only.
//
// Every check is a mandatory assertion. A failure exits non-zero.
// KNOWN-LIMIT lines describe a risk that is NOT fixed in code and needs a product decision
// (see the report). They are printed, never asserted.
const { chromium } = require('/opt/node-tools/node_modules/playwright'); const fs = require('fs');
const path = require('path');
const { assertSandbox } = require('./guard.cjs'); assertSandbox(process.env.VBP_APP || 'http://127.0.0.1:3123');
const D = process.env.VBP_SANDBOX_DIR; const B = process.env.VBP_APP || 'http://127.0.0.1:3123';
const OUT = process.env.VBP_OUT || '.';
const API = fs.readFileSync(D + '/api_url.txt', 'utf8').trim(), KEY = fs.readFileSync(D + '/svc_key.txt', 'utf8').trim();
const H = { apikey: KEY, Authorization: 'Bearer ' + KEY, 'Content-Type': 'application/json' };
const res = []; const ok = (c, m) => { res.push(!!c); console.log((c ? 'PASS ' : 'FAIL ') + m); };
const known = (m) => console.log('KNOWN-LIMIT (not asserted) ' + m);
const rnd = () => Math.random().toString(36).replace(/[^a-z]/g, '').slice(0, 6);
// Capitalised names: the offline note parser reads customer names from capitalised words.
const nm = () => rnd().charAt(0).toUpperCase() + rnd().slice(1);
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const TIMINGS = [];
const until = async (label, fn, ms = 20000, step = 150) => {
  const t0 = Date.now(); let last = null;
  while (Date.now() - t0 < ms) { last = await fn(); if (last) break; await sleep(step); }
  TIMINGS.push(label + ' ' + (Date.now() - t0) + 'ms ' + (last ? 'met' : 'TIMEOUT'));
  return !!last;
};
const DANA = 'Dana Trust ' + nm(), DANA_EMAIL = 'dana.' + rnd() + '@example.com';
const BO = 'Bo Other ' + nm(), BO_EMAIL = 'bo.' + rnd() + '@example.com';
const QUEUED = 'Queued Client ' + nm();

// Reads this phone's stored data by decrypting it in the page with the phone's own key.
// Settings: rates, business name and the cached customer list. Queue: waiting drafts with their owner.
const readPhone = (p) => p.evaluate(async () => {
  const db = await new Promise((resolve, reject) => { const r = indexedDB.open('voicebill-offline'); r.onsuccess = () => resolve(r.result); r.onerror = () => reject(r.error); });
  const get = (store, key) => new Promise((resolve) => { const q = db.transaction([store], 'readonly').objectStore(store).get(key); q.onsuccess = () => resolve(q.result); });
  const all = (store) => new Promise((resolve) => { const q = db.transaction([store], 'readonly').objectStore(store).getAll(); q.onsuccess = () => resolve(q.result); });
  const key = await get('kv', 'key');
  const dec = async (sealed) => JSON.parse(new TextDecoder().decode(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: sealed.iv }, key, sealed.ct)));
  const s = await get('kv', 'settings');
  const settings = s && key ? await dec(s) : null;
  const queue = [];
  for (const row of await all('queue')) { const item = await dec(row); queue.push({ owner: item.owner, customer_name: item.draft.customer_name, customer_email: item.draft.customer_email, status: item.status }); }
  const conf = await get('kv', 'status:confirmed');
  db.close();
  return { settings, queue, confirmedAt: conf ? conf.at : null, confirmedUser: conf ? conf.userId : null };
}).catch((e) => ({ error: String(e), settings: null, queue: [], confirmedAt: null, confirmedUser: null }));

// Moves the stored "last confirmed online" time to a given instant (the trust window's clock).
const setConfirmedAt = (p, iso) => p.evaluate((iso) => new Promise((resolve) => {
  const r = indexedDB.open('voicebill-offline');
  r.onsuccess = () => { const tx = r.result.transaction(['kv'], 'readwrite'); const st = tx.objectStore('kv');
    const g = st.get('status:confirmed'); g.onsuccess = () => { if (g.result) st.put({ userId: g.result.userId, at: iso }, 'status:confirmed'); };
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
  const r = await fetch(API + '/rest/v1/invoices', { method: 'POST', headers: { ...H, Prefer: 'return=minimal' }, body: JSON.stringify({ id: require('crypto').randomUUID(), user_id: userId, number, customer_name: customer, customer_email: email, issued_on: '2026-12-20', status: 'unpaid', subtotal_cents: 10000, tax_rate_bps: 0, tax_cents: 0, total_cents: 10000, public_token: 'trust-' + rnd() + rnd(), doc_type: 'invoice', language: 'en', reminders_sent: 0, view_count: 0, reminders_off: false }) });
  if (!r.ok) throw new Error('seed invoice failed ' + r.status + ' ' + (await r.text()).slice(0, 200));
};
const invoicesNamed = async (name) => (await (await fetch(API + '/rest/v1/invoices?select=id,customer_name,user_id&customer_name=eq.' + encodeURIComponent(name), { headers: H })).json());
const signup = async (p, email) => { await p.goto(B + '/signup'); await p.fill('#email', email); await p.fill('#password', 'password123'); await p.click('button[type=submit]'); await p.waitForURL('**/start'); };
const login = async (p, email) => { await p.goto(B + '/login'); await p.fill('#email', email); await p.fill('#password', 'password123'); await p.click('button[type=submit]'); await p.waitForURL(/\/(start|invoices|new)/, { timeout: 15000 }); };

// Types a job note offline and reports what happened: the draft editor (and its email), or the refusal message.
const draftAttempt = async (p, customer) => {
  await p.goto(B + '/new'); await p.waitForSelector('#offlineNote', { timeout: 15000 });
  await p.fill('#offlineNote', `Fixed the tap for ${customer}. 1 hour at $85.`);
  await p.click('button:has-text("Make invoice")');
  // Wait until the editor has its line items (or the refusal message), not just its first field.
  await p.waitForFunction(() => document.querySelector('#r1') || document.querySelector('[role=alert]'), null, { timeout: 15000 }).catch(() => {});
  await sleep(300);
  const seen = await p.evaluate(() => {
    const e = document.querySelector('input[type=email]');
    const alert = document.querySelector('[role=alert]');
    const rate = document.querySelector('#r1');
    const cust = document.querySelector('#customer');
    return { editor: !!e, email: e ? e.value : null, error: alert ? alert.innerText : '', rate: rate ? rate.value : null, customer: cust ? cust.value : null };
  });
  // Diagnostic: how many customers the phone had cached when the draft was made.
  const ph = await readPhone(p);
  return { ...seen, cachedCustomers: ph.settings ? ph.settings.customers.length : null };
};
// Saves the open draft on the phone. Leaves the phone offline when stayOffline is set.
const saveDraft = async (ctx, p, expectQueue, { stayOffline = true } = {}) => {
  await p.click('button:has-text("Save on this phone")');
  const saved = await until('queue-' + expectQueue, async () => (await readPhone(p)).queue.length === expectQueue, 15000);
  if (!stayOffline) await ctx.setOffline(false);
  return saved;
};

(async () => {
  const emailA = 'trusta' + Date.now() + '@example.com', emailB = 'trustb' + Date.now() + '@example.com';
  const b = await chromium.launch();
  const ctx = await b.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, serviceWorkers: 'allow' });
  const p = await ctx.newPage(); const errs = []; p.on('pageerror', e => errs.push(e.message)); p.on('dialog', d => d.accept());
  let idA = null, idB = null;

  try {
    // ---- Setup: account A with one customer, one online visit to /new (first visit) ----
    await signup(p, emailA); idA = await profileId(emailA);
    await patch(idA, { business_name: 'Lanzo Plumbing', hourly_rate_cents: 8500, tax_rate_bps: 825 });
    await seedInvoice(idA, DANA, DANA_EMAIL, 9001);
    await p.goto(B + '/new'); await p.waitForSelector('#note');
    ok(await until('A-first-visit-settings', async () => (await readPhone(p)).settings, 20000), 'A: rates saved on phone after the first online visit');
    ok(await until('A-first-visit-customer', async () => { const s = (await readPhone(p)).settings; return s && s.customers.some(c => c.name === DANA); }, 20000),
      'A: customer cached on the FIRST online visit (no second visit needed)');
    ok(await until('A-offline-ready', async () => offlineReady(p), 60000), 'A: offline page stored');
    // Regression: the online sign-in is recorded on the phone during the first visit itself, not only
    // by a later background sync. Without it, going offline right away purged the cached customers.
    const confirmedNow = await p.evaluate(() => new Promise((resolve) => {
      const r = indexedDB.open('voicebill-offline');
      r.onsuccess = () => { const q = r.result.transaction(['kv'], 'readonly').objectStore('kv').get('status:confirmed'); q.onsuccess = () => resolve(q.result || null); q.onerror = () => resolve(null); };
      r.onerror = () => resolve(null);
    }));
    ok(confirmedNow && confirmedNow.userId === idA, 'A: the online sign-in is recorded on the phone by the first visit (before going offline)');

    // ---- 1. Inside the window, session on the phone: legitimate offline invoice creation keeps working ----
    await ctx.setOffline(true);
    const inWindow = await draftAttempt(p, DANA);
    ok(inWindow.editor && inWindow.email === DANA_EMAIL, 'window open + session: offline draft editor opens with the cached email (legitimate use kept) ' + JSON.stringify(inWindow));
    ok(await saveDraft(ctx, p, 1), 'window open + session: draft saved on the phone (queue 1)');
    const afterSave1 = await readPhone(p);
    ok(afterSave1.queue.length === 1 && afterSave1.queue[0].owner === idA, 'window open + session: the saved draft belongs to account A');

    // ---- 2. After the 12-hour window: customers purged, names hidden, no email auto-filled ----
    const thirteenHoursAgo = new Date(Date.now() - 13 * 60 * 60 * 1000).toISOString();
    ok(await setConfirmedAt(p, thirteenHoursAgo), 'expiry: last sign-in check moved to 13 hours ago (test clock)');
    await p.goto(B + '/offline'); await sleep(1500);
    const expiredPage = await p.evaluate(() => document.body.innerText);
    ok(expiredPage.includes("hasn't checked your sign-in") || expiredPage.includes('Customer names are hidden'), 'expiry: /offline says customer names are hidden');
    ok(!expiredPage.includes(DANA) && !expiredPage.includes(DANA_EMAIL), 'expiry: no customer name or email on /offline');
    const expiredPhone = await readPhone(p);
    ok(expiredPhone.settings && expiredPhone.settings.customers.length === 0, 'expiry: cached customer names and emails are removed from the phone');
    ok(expiredPhone.settings && expiredPhone.settings.hourlyRateCents === 8500, 'expiry: rates are kept (not customer data)');
    ok(expiredPhone.queue.length === 1 && expiredPhone.queue[0].owner === idA, 'expiry: the waiting invoice is kept, still owned by A');
    const expiredDraft = await draftAttempt(p, DANA);
    ok(expiredDraft.editor && expiredDraft.email === '', 'expiry: a new draft does NOT get the cached customer email (was RISK-OBSERVED)');
    ok(expiredDraft.editor, 'expiry + session: offline drafting still works for the legitimate owner (kept as approved)');
    ok(expiredDraft.rate === '85.00', 'expiry + session: offline draft is priced from the saved hourly rate ' + JSON.stringify(expiredDraft));
    await ctx.setOffline(false);
    // The phone's next online visit refreshes the cache (legitimate caching, not a leak).
    await p.goto(B + '/new'); await p.waitForSelector('#note');
    ok(await until('A-cache-restored-online', async () => { const s = (await readPhone(p)).settings; return s && s.customers.some(c => c.name === DANA); }, 20000), 'online again: customer cache refreshed for the signed-in account');
    ok(!('businessName' in ((await readPhone(p)).settings || {})), 'business name is not cached on the phone');

    // ---- 3. Shared phone, nobody signed in, inside the window (was RISK-OBSERVED) ----
    await p.goto(B + '/new'); await p.waitForSelector('#note');
    await until('A-confirmed-fresh', async () => { const i = await readPhone(p); return i.confirmedAt && Date.now() - Date.parse(i.confirmedAt) < 60000; });
    await ctx.setOffline(true);
    await ctx.clearCookies();
    const queueBefore = (await readPhone(p)).queue.length;
    await p.goto(B + '/offline'); await sleep(1500);
    const sharedText = await p.evaluate(() => document.body.innerText);
    ok(!sharedText.includes(DANA) && !sharedText.includes(DANA_EMAIL), 'shared phone, no session, inside window: no customer name or email on /offline');
    const sharedPhone = await readPhone(p);
    ok(sharedPhone.settings && sharedPhone.settings.customers.length === 0, 'shared phone, no session: cached customers are not kept for an unsigned phone');
    ok(sharedPhone.settings && sharedPhone.settings.hourlyRateCents === 8500, 'shared phone, no session: rates are kept (only customer data is removed)');
    const sharedDraft = await draftAttempt(p, DANA);
    ok(!sharedDraft.editor, 'shared phone, no session: no draft editor opens (was RISK-OBSERVED: email was filled)');
    ok(sharedDraft.error.includes('Sign in on this phone'), 'shared phone, no session: the user is told to sign in on this phone');
    // Business name and pricing are cached too. With nobody signed in they must not appear on screen.
    const sharedScreen = await p.evaluate(() => document.body.innerText);
    ok(!sharedScreen.includes('Lanzo Plumbing'), 'shared phone, no session: cached business name is not shown');
    ok(!sharedScreen.includes('$85') && !sharedScreen.includes('85.00'), 'shared phone, no session: cached hourly rate is not shown');
    ok((await readPhone(p)).queue.length === queueBefore, 'shared phone, no session: no draft is created or assigned to account A');
    ok(!(await readPhone(p)).queue.some(q => q.owner !== idA && q.customer_name === DANA), 'shared phone, no session: no draft for A\'s customer under any other owner');
    known('shared phone WITH a live session still on the phone (a different person using A\'s unlocked, signed-in phone): customer data is usable inside the window. Needs a device lock or re-auth decision.');
    await ctx.setOffline(false);

    // ---- 4. Account switching on the same phone ----
    await ctx.clearCookies();
    await signup(p, emailB); idB = await profileId(emailB);
    await patch(idB, { business_name: 'Bee Electric', hourly_rate_cents: 9000, tax_rate_bps: 0 });
    await seedInvoice(idB, BO, BO_EMAIL, 9101);
    await p.goto(B + '/new'); await p.waitForSelector('#note');
    ok(await until('B-settings', async () => { const i = await readPhone(p); return i.settings && i.settings.userId === idB && i.confirmedUser === idB; }, 20000), 'switch: B signed in online, phone now holds B\'s settings');
    const bPhone = await readPhone(p);
    ok(bPhone.settings && !bPhone.settings.customers.some(c => c.name === DANA), 'switch: A\'s customers are not on the phone for B');
    ok(bPhone.settings && bPhone.settings.hourlyRateCents === 9000, 'switch: B\'s rates are in use (A\'s rates were replaced)');
    await ctx.setOffline(true);
    const switchDraft = await draftAttempt(p, DANA);
    ok(!switchDraft.editor || switchDraft.email !== DANA_EMAIL, 'switch: A\'s customer email is NOT offered to account B');
    ok(!(await p.evaluate(() => document.body.innerText)).includes(DANA_EMAIL), 'switch: A\'s customer email is not on B\'s screens');
    const queueBeforeB = (await readPhone(p)).queue.length;
    ok((await draftAttempt(p, QUEUED)).editor && await saveDraft(ctx, p, queueBeforeB + 1), 'switch: B creates an offline draft (session present, legitimate)');
    const switchPhone = await readPhone(p);
    ok(switchPhone.queue.some(q => q.customer_name === QUEUED && q.owner === idB), 'switch: B\'s new draft is owned by B');
    ok(switchPhone.queue.filter(q => q.customer_name === DANA).every(q => q.owner === idA), 'switch: A\'s waiting draft is still owned by A (never reassigned to B)');
    // The phone stays offline until the 429 responses below are in place, so nothing uploads early.

    // ---- 5. Temporary errors: HTTP 429 on sign-in check and on upload ----
    await p.route('**/api/offline-check', (route) => route.fulfill({ status: 429, contentType: 'application/json', body: '{"error":"Too many requests"}' }));
    await p.route('**/api/invoices', (route) => route.request().method() === 'POST' ? route.fulfill({ status: 429, contentType: 'application/json', body: '{"error":"Too many requests"}' }) : route.continue());
    await ctx.setOffline(false);
    await p.goto(B + '/offline'); await sleep(2000);
    const after429 = await readPhone(p);
    ok(after429.settings && after429.settings.userId === idB, 'HTTP 429 on sign-in check: rates kept on the phone (not treated as signed out)');
    ok(!(await p.evaluate(() => document.body.innerText)).includes('Sign in to see them'), 'HTTP 429 on sign-in check: screen does not say "Sign in to see them"');
    ok(after429.queue.some(q => q.customer_name === QUEUED && q.owner === idB), 'HTTP 429 on sign-in check: the waiting B draft is kept');
    await p.unroute('**/api/offline-check');
    await p.goto(B + '/offline'); await sleep(2500);
    const sync429 = await readPhone(p);
    ok(sync429.queue.some(q => q.customer_name === QUEUED && q.status !== 'invalid'), 'HTTP 429 on upload: the B draft stays on the phone and is not marked invalid');
    ok((await invoicesNamed(QUEUED)).length === 0, 'HTTP 429 on upload: nothing saved on the server yet');
    await p.unroute('**/api/invoices');
    await p.goto(B + '/offline');
    ok(await until('429-recovered', async () => !(await readPhone(p)).queue.some(q => q.customer_name === QUEUED), 30000), 'HTTP 429 on upload: the draft uploads after the limit clears');
    const rows429 = await invoicesNamed(QUEUED);
    ok(rows429.length === 1 && rows429[0].user_id === idB, 'HTTP 429 on upload: exactly one server invoice, owned by account B (rows ' + rows429.length + ')');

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
  console.log('\n' + res.filter(Boolean).length + '/' + res.length + ' checks passed');
  process.exit(res.length && res.every(Boolean) ? 0 : 1);
})();
