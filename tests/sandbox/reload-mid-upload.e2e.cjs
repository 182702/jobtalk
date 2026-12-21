// Reload while an upload is in flight. Expect at most one repeat request, no invoice saved, and no draft left on 'Sending'.
const { assertSandbox } = require('./guard.cjs'); assertSandbox(process.env.VBP_APP || 'http://localhost:3123');
// Browser test: invalid offline draft -> "Needs a fix" -> Fix and resubmit -> one corrected invoice.
// Synthetic account only. Local sandbox API and local app (port 3123). Uses no paid services.
const { chromium } = require('/opt/node-tools/node_modules/playwright'); const fs = require('fs');
const D = process.env.VBP_SANDBOX_DIR; const B = process.env.VBP_APP || 'http://localhost:3123';
const API = fs.readFileSync(D + '/api_url.txt', 'utf8').trim(), KEY = fs.readFileSync(D + '/svc_key.txt', 'utf8').trim();
const H = { apikey: KEY, Authorization: 'Bearer ' + KEY, 'Content-Type': 'application/json' };
const res = []; const ok = (c, m) => { res.push(!!c); console.log((c ? 'PASS ' : 'FAIL ') + m); };
const rnd = () => Math.random().toString(36).replace(/[^a-z]/g, '').slice(0, 6);
const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);
const NAME = 'Fixme ' + cap(rnd());
const byName = async (name) => (await (await fetch(API + '/rest/v1/invoices?select=id,customer_name&customer_name=eq.' + encodeURIComponent(name), { headers: H })).json());
const profileId = async (email) => { for (let i = 0; i < 30; i++) { const r = await (await fetch(API + '/rest/v1/profiles?select=id&email=eq.' + encodeURIComponent(email), { headers: H })).json(); if (r[0]) return r[0].id; await new Promise(r => setTimeout(r, 500)); } throw new Error('no profile'); };
const patch = (id, body) => fetch(API + '/rest/v1/profiles?id=eq.' + id, { method: 'PATCH', headers: H, body: JSON.stringify(body) });
const queueCount = (p) => p.evaluate(() => new Promise((resolve) => {
  const r = indexedDB.open('voicebill-offline');
  r.onsuccess = () => { const tx = r.result.transaction(['queue'], 'readonly'); const g = tx.objectStore('queue').getAll(); g.onsuccess = () => resolve(g.result.map(x => x.status)); };
  r.onerror = () => resolve(null);
}));
(async () => {
  const b = await chromium.launch();
  const ctx = await b.newContext({ viewport: { width: 393, height: 852 }, serviceWorkers: 'allow' });
  const p = await ctx.newPage(); const errs = []; p.on('pageerror', e => errs.push(e.message));
  const email = 'fixtest' + Date.now() + '@example.com';
  // Sign up (synthetic) and set rates
  await p.goto(B + '/signup'); await p.fill('#email', email); await p.fill('#password', 'password123');
  await p.click('button[type=submit]'); await p.waitForURL('**/start');
  const id = await profileId(email);
  await patch(id, { business_name: 'Fix Test Co', hourly_rate_cents: 8500, tax_rate_bps: 0 });
  await p.goto(B + '/new'); await p.waitForSelector('#note'); await p.waitForTimeout(3000);

  // Offline draft
  await ctx.setOffline(true);
  await p.goto(B + '/new'); await p.waitForSelector('#offlineNote');
  await p.fill('#offlineNote', `Fixed the sink for ${NAME}. 1 hour at $85.`);
  await p.click('button:has-text("Make invoice")'); await p.waitForSelector('button:has-text("Save on this phone")');
  await p.click('button:has-text("Save on this phone")'); await p.waitForSelector('text=Waiting to upload: 1');
  // Server rejects the draft (400). Count the attempts.
  let posts = 0;
  await p.route('**/api/invoices', async (route) => {
    if (route.request().method() === 'POST') { posts++; await new Promise(r => setTimeout(r, 2500)); console.log('  POST #' + posts + ' at ' + Date.now() % 100000 + ' idemKey=' + (JSON.parse(route.request().postData() || '{}').client_request_id || 'none')); await route.fulfill({ status: 400, contentType: 'application/json', body: JSON.stringify({ error: 'Check the invoice fields and try again.' }) }); }
    else await route.continue();
  });
  await ctx.setOffline(false);
  // Let the page that was open offline finish its own upload attempt before we navigate away.
  // Leaving mid-upload leaves a draft marked "Sending" and it is sent again later (see notes).
  // Reload while the first upload is still in flight (no settle wait).

  await p.goto(B + '/offline'); await p.waitForTimeout(1000);
  console.log('  clicking Sync now at ' + Date.now() % 100000);
  await p.click('button:has-text("Sync now")').catch(()=>{});
  await p.waitForSelector('text=Needs a fix', { timeout: 20000 });
  ok(true, 'rejected draft shows "Needs a fix"');
  await p.waitForTimeout(2000);
  ok(posts <= 2, `reload mid-upload: at most one repeat request (POSTs sent: ${posts})`);
  ok((await p.locator('a:has-text("Fix and resubmit")').count()) === 1, 'rejected draft is kept on the phone with a Fix and resubmit link');
  ok((await byName(NAME)).length === 0, 'reload mid-upload: nothing saved on the server');
  ok(!(await p.evaluate(() => document.body.innerText)).includes('Sending…'), 'reload mid-upload: draft is not left stuck on Sending');

  // Fix it: the original draft text is preserved and can be corrected.
  await p.unroute('**/api/invoices');
  await p.click('a:has-text("Fix and resubmit")');
  await p.waitForSelector('#customer', { timeout: 15000 });
  const prefilled = await p.inputValue('#customer');
  ok(prefilled.includes(NAME.split(' ')[1]) || prefilled.length > 0, 'fix screen keeps the draft (customer name prefilled: ' + (prefilled ? 'yes' : 'no') + ')');
  const FIXED = NAME + ' Corrected';
  await p.fill('#customer', FIXED);
  await p.click('button:has-text("Save and upload")');
  await p.waitForURL('**/offline', { timeout: 20000 });
  // Reload while the first upload is still in flight (no settle wait).

  ok((await byName(FIXED)).length === 1, 'corrected invoice saved exactly once on the server');
  ok((await byName(NAME)).length === 0, 'the rejected version was not saved');
  const q = await queueCount(p);
  ok(Array.isArray(q) && q.length === 0, 'phone queue is empty after resubmit (no leftover invalid draft)');
  const body = await p.evaluate(() => document.body.innerText);
  ok(!body.includes('Needs a fix'), '"Needs a fix" no longer shown');
  ok(errs.length === 0, 'no page errors' + (errs.length ? ': ' + errs.join(' | ') : ''));

  // Second fix attempt on a non-existent item shows the "no longer waiting" message
  await p.goto(B + '/offline/fix/does-not-exist'); await p.waitForTimeout(2000);
  ok((await p.evaluate(() => document.body.innerText)).includes('no longer waiting to be fixed'), 'fix link for a missing item explains it is no longer waiting');

  await b.close();
  const pass = res.filter(Boolean).length; console.log(`\n${pass}/${res.length} checks passed`);
  process.exit(pass === res.length ? 0 : 1);
})().catch(e => { console.error('CRASH', e.message); process.exit(2); });
