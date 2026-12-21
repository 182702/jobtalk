// Regression: a phone that goes offline right after its FIRST online visit keeps the cached customers.
// Before the fix, the online sign-in was recorded only by a background sync. If the phone lost signal
// first, the customers were judged expired offline and purged, although the owner had just signed in.
// Runs ONLY against the local sandbox. Fictional accounts and customers only.
const { chromium } = require('/opt/node-tools/node_modules/playwright'); const fs = require('fs');
const { assertSandbox } = require('./guard.cjs'); assertSandbox(process.env.VBP_APP || 'http://127.0.0.1:3123');
const D = process.env.VBP_SANDBOX_DIR; const B = process.env.VBP_APP || 'http://127.0.0.1:3123';
const API = fs.readFileSync(D + '/api_url.txt', 'utf8').trim(), KEY = fs.readFileSync(D + '/svc_key.txt', 'utf8').trim();
const H = { apikey: KEY, Authorization: 'Bearer ' + KEY, 'Content-Type': 'application/json' };
const res = []; const ok = (c, m) => { res.push(!!c); console.log((c ? 'PASS ' : 'FAIL ') + m); };
const rnd = () => Math.random().toString(36).replace(/[^a-z]/g, '').slice(0, 6);
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const CUST = 'Fia First ' + rnd().charAt(0).toUpperCase() + rnd().slice(1);
const CUST_EMAIL = 'fia.' + rnd() + '@example.com';
const ROUNDS = Number(process.env.FIRST_VISIT_ROUNDS || 6);

const profileId = async (email) => { for (let i = 0; i < 30; i++) { const r = await (await fetch(API + '/rest/v1/profiles?select=id&email=eq.' + encodeURIComponent(email), { headers: H })).json(); if (r[0]) return r[0].id; await sleep(500); } throw new Error('no profile'); };
const patch = (id, body) => fetch(API + '/rest/v1/profiles?id=eq.' + id, { method: 'PATCH', headers: H, body: JSON.stringify(body) });
const seedInvoice = async (userId) => fetch(API + '/rest/v1/invoices', { method: 'POST', headers: { ...H, Prefer: 'return=minimal' }, body: JSON.stringify({ id: require('crypto').randomUUID(), user_id: userId, number: 8000 + Math.floor(Math.random() * 900), customer_name: CUST, customer_email: CUST_EMAIL, issued_on: '2026-12-20', status: 'unpaid', subtotal_cents: 10000, tax_rate_bps: 0, tax_cents: 0, total_cents: 10000, public_token: 'fv-' + rnd() + rnd(), doc_type: 'invoice', language: 'en', reminders_sent: 0, view_count: 0, reminders_off: false }) });
// The check goes through the offline draft: the email is filled only while the customer is still cached.
const draftEmail = async (p) => {
  await p.goto(B + '/new'); await p.waitForSelector('#offlineNote', { timeout: 15000 });
  await p.fill('#offlineNote', `Replaced the valve for ${CUST}. 1 hour at $85.`);
  await p.click('button:has-text("Make invoice")');
  await p.waitForFunction(() => document.querySelector('#r1') || document.querySelector('[role=alert]'), null, { timeout: 15000 }).catch(() => {});
  await sleep(300);
  return p.evaluate(() => { const e = document.querySelector('input[type=email]'); return e ? e.value : null; });
};

(async () => {
  const b = await chromium.launch();
  let passed = 0;
  for (let round = 1; round <= ROUNDS; round++) {
    const ctx = await b.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, serviceWorkers: 'allow' });
    const p = await ctx.newPage(); p.on('dialog', d => d.accept());
    try {
      const email = 'first' + Date.now() + rnd() + '@example.com';
      await p.goto(B + '/signup'); await p.fill('#email', email); await p.fill('#password', 'password123'); await p.click('button[type=submit]'); await p.waitForURL('**/start', { timeout: 20000 });
      const id = await profileId(email);
      await patch(id, { business_name: 'First Visit Works', hourly_rate_cents: 8500, tax_rate_bps: 0 });
      await seedInvoice(id);
      // The FIRST visit, online. Then the phone loses signal at once: no waiting for the offline page.
      await p.goto(B + '/new'); await p.waitForSelector('#note', { timeout: 20000 });
      // Wait only for the offline page to be stored (the same point the trust suite reached), then lose signal.
      for (let i = 0; i < 200; i++) { const ready = await p.evaluate(() => new Promise((resolve) => {
        const r = indexedDB.open('voicebill-offline');
        r.onsuccess = () => { const q = r.result.transaction(['kv'], 'readonly').objectStore('kv').get('status:offlineReady'); q.onsuccess = () => resolve(!!q.result); };
        r.onerror = () => resolve(false); })); if (ready) break; await sleep(100); }
      await ctx.setOffline(true);
      const got = await draftEmail(p);
      const good = got === CUST_EMAIL;
      ok(good, `round ${round}: offline draft right after the first online visit keeps the customer email (got ${JSON.stringify(got)})`);
      if (good) passed++;
    } catch (e) {
      ok(false, `round ${round}: ${e.message.slice(0, 160)}`);
    } finally { await ctx.close(); }
  }
  await b.close();
  const all = res.every(Boolean);
  console.log(`${passed}/${ROUNDS} rounds kept the customer email`);
  process.exit(all ? 0 : 1);
})().catch(e => { console.log('ERR ' + e.message); process.exit(1); });
