// Mobile layout and customer-signing privacy. LOCAL SANDBOX ONLY (guard.cjs enforces it).
// Every check is mandatory. The customer's signing screen must hold no private data after
// refresh, Back, reopened tabs, typed URLs, cancellation or completion, and leaving signing
// mode needs the contractor's password.
const { assertSandbox } = require('./guard.cjs'); assertSandbox(process.env.VBP_APP || 'http://127.0.0.1:3123');
const { chromium } = require(process.env.PW_PATH || '/opt/node-tools/node_modules/playwright');
const fs = require('fs'); const path = require('path'); const crypto = require('crypto');
const D = process.env.VBP_SANDBOX_DIR; const B = process.env.VBP_APP || 'http://127.0.0.1:3123';
const OUT = process.env.VBP_OUT || '.';
const API = fs.readFileSync(path.join(D, 'api_url.txt'), 'utf8').trim();
const SVC = fs.readFileSync(path.join(D, 'svc_key.txt'), 'utf8').trim();
const H = { apikey: SVC, Authorization: 'Bearer ' + SVC, 'Content-Type': 'application/json' };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const res = []; let lastStep = 'start'; const ok = (c, m) => { res.push(!!c); lastStep = m; console.log((c ? 'PASS ' : 'FAIL ') + m); };
const rest = (p, init = {}) => fetch(API + '/rest/v1/' + p, { ...init, headers: { ...H, ...(init.headers || {}) } });
async function until(fn, ms = 15000) { const t = Date.now(); while (Date.now() - t < ms) { if (await fn()) return true; await sleep(200); } return false; }
// Opens a collapsible invoice card by tapping its heading, if it is folded.
async function expand(p, title) {
  const d = p.locator('details.collapsible', { hasText: title }).first();
  if (!(await d.evaluate((e) => e.open))) await d.locator('summary').click();
  await p.waitForFunction((t) => [...document.querySelectorAll('details.collapsible')].some((e) => e.open && e.innerText.includes(t)), title, { timeout: 5000 });
}
const PRIVATE = /Job costs \(private\)|Secret supplier copper|Recorded costs|Receipt photos|Customer signature|Profit|Mobile Customer|Other Customer/;

(async () => {
  const email = 'mob' + crypto.randomBytes(4).toString('hex') + '@example.com';
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 360, height: 780 }, serviceWorkers: 'block' });
  const p = await ctx.newPage();
  // Vercel's analytics script is served only by Vercel; locally it is a 404 page. Stub it so the
  // error check covers the app itself. (Only this one URL is stubbed.)
  await ctx.route('**/_vercel/insights/script.js', (route) => route.fulfill({ status: 200, contentType: 'application/javascript', body: '' }));
  const pageErrors = []; p.on('pageerror', (e) => pageErrors.push(e.message + ' @' + (p.url() || '').replace(/[0-9a-f-]{36}/g, 'ID') + ' AFTER: ' + lastStep.slice(0, 120)));

  // Fictional account A with one invoice, a private cost and a receipt row, and a second invoice
  // for another customer (so the customer list would show a name if it were reachable).
  await p.goto(B + '/signup'); await p.fill('#email', email); await p.fill('#password', 'password123');
  await p.click('button[type=submit]'); await p.waitForURL('**/start', { timeout: 20000 });
  let uid = null; await until(async () => { const r = await (await rest('profiles?select=id&email=eq.' + email)).json(); if (r[0]) uid = r[0].id; return !!uid; });
  await rest('profiles?id=eq.' + uid, { method: 'PATCH', headers: { Prefer: 'return=minimal' }, body: JSON.stringify({ business_name: 'Fixture Works', hourly_rate_cents: 8500, tax_rate_bps: 0 }) });
  const mkInv = async (name, number) => { const id = crypto.randomUUID(); const r = await rest('invoices', { method: 'POST', headers: { Prefer: 'return=minimal' }, body: JSON.stringify({ id, user_id: uid, number, customer_name: name, customer_email: name.replace(/ /g, '.').toLowerCase() + '@example.com', issued_on: '2026-12-20', status: 'unpaid', subtotal_cents: 100000, tax_rate_bps: 0, tax_cents: 0, total_cents: 100000, public_token: 'mb-' + crypto.randomBytes(6).toString('hex'), doc_type: 'invoice', language: 'en', reminders_sent: 0, view_count: 0, reminders_off: false }) }); if (!r.ok) throw new Error('seed ' + r.status); return id; };
  const invId = await mkInv('Mobile Customer', 7000 + Math.floor(Math.random() * 900));
  await mkInv('Other Customer', 7950 + Math.floor(Math.random() * 40));
  await rest('job_expenses', { method: 'POST', headers: { Prefer: 'return=minimal' }, body: JSON.stringify({ user_id: uid, invoice_id: invId, kind: 'material', description: 'Secret supplier copper', amount_cents: 42000 }) });
  await rest('job_receipts', { method: 'POST', headers: { Prefer: 'return=minimal' }, body: JSON.stringify({ user_id: uid, invoice_id: invId, storage_path: uid + '/' + crypto.randomUUID() + '.jpg', bytes: 1000, mime: 'image/jpeg' }) });

  // ---- Layout (phone widths) ----
  for (const width of [360, 390]) {
    await p.setViewportSize({ width, height: 780 });
    await p.goto(B + '/invoices/' + invId); await p.waitForSelector('text=Job costs (private)', { timeout: 20000 }); await sleep(400);
    const amounts = await p.evaluate(() => [...document.querySelectorAll('.stat b, .jobAmt')].map((el) => {
      const fs = parseFloat(getComputedStyle(el).fontSize);
      return { t: el.textContent, h: el.getBoundingClientRect().height, fs, overflow: el.scrollWidth > el.parentElement.clientWidth + 1 || el.getBoundingClientRect().right > el.closest('.card, .stat, li').getBoundingClientRect().right + 1 };
    }));
    ok(amounts.length >= 3 && amounts.every((a) => a.h < a.fs * 1.8), `${width}px: every money amount is on one line (${amounts.map((a) => `${a.t} h=${Math.round(a.h)} fs=${a.fs}`).join('; ')})`);
    ok(amounts.every((a) => !a.overflow), `${width}px: no money amount overflows its card`);
    await expand(p, 'Receipt photos');
    const cam = await p.evaluate(() => { const i = document.querySelector('input[capture=environment]'); const l = i && i.closest('label'); if (!l) return null; return { h: l.getBoundingClientRect().height, text: l.innerText.trim() }; });
    ok(cam && cam.h >= 44 && /Take photo|Tomar foto/.test(cam.text), `${width}px: clear camera button "Take photo" is at least 44px tall (${cam ? cam.h : 'missing'})`);
    await p.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight)); await sleep(300);
    const nav = await p.evaluate(() => { const bar = document.querySelector('.tabbar').getBoundingClientRect(); const last = [...document.querySelector('main').children].filter((c) => c.getBoundingClientRect().height > 0).pop().getBoundingClientRect(); return { barTop: bar.top, lastBottom: last.bottom }; });
    ok(nav.lastBottom <= nav.barTop + 1, `${width}px: bottom navigation does not cover the last content at the end of the page`);
    const fb = await p.evaluate(() => ({ top: getComputedStyle(document.querySelector('.fbTop')).display, float: getComputedStyle(document.querySelector('.fbBtn')).display }));
    ok(fb.top !== 'none' && fb.float === 'none', `${width}px: feedback button is in the top bar (top=${fb.top}, floating=${fb.float})`);
  }
  await p.setViewportSize({ width: 1024, height: 800 }); await p.goto(B + '/invoices/' + invId); await sleep(400);
  const wide = await p.evaluate(() => ({ top: getComputedStyle(document.querySelector('.fbTop')).display, float: getComputedStyle(document.querySelector('.fbBtn')).display }));
  ok(wide.float !== 'none' && wide.top === 'none', `1024px: feedback stays as the floating button (top=${wide.top}, floating=${wide.float})`);
  await p.setViewportSize({ width: 360, height: 780 });

  // ---- Customer signing privacy ----
  const sigCount = async () => (await (await rest('invoice_signatures?select=id&invoice_id=eq.' + invId)).json()).length;
  const bodyText = () => p.evaluate(() => document.body.innerText);
  const isLock = () => p.evaluate(() => location.pathname === '/signing-lock');
  const startSigning = async (label) => {
    await p.goto(B + '/invoices/' + invId); await p.waitForSelector('text=Job costs (private)');
    await expand(p, 'Customer signature');
    await p.click(`button:has-text("${label}")`);
    await p.waitForURL('**/invoices/' + invId + '/sign', { timeout: 15000 }); await p.waitForSelector('.signPage');
  };
  const unlockWith = async (password) => {
    await p.goto(B + '/signing-lock'); await p.fill('#lock-password', password);
    await p.click('button[type=submit]');
  };

  await startSigning('Approve (before the job)');
  ok(await p.evaluate(() => !!document.querySelector('.signPage canvas.signPad')), 'signing: the customer screen is its own page with the signing pad');
  ok(await p.evaluate(() => getComputedStyle(document.querySelector('.topbar')).display === 'none' && getComputedStyle(document.querySelector('.tabbar')).display === 'none'), 'signing: app bar and tabs are hidden on the customer screen');
  ok(!PRIVATE.test(await bodyText()), 'signing: the customer screen has no costs, profit, receipts, signature list or other customers');
  // Refresh: stays on the signing page, still no private data.
  await p.reload(); await p.waitForSelector('.signPage', { timeout: 15000 });
  ok(!PRIVATE.test(await bodyText()) && (await p.evaluate(() => location.pathname.endsWith('/sign'))), 'refresh while signing: stays on the customer screen with no private data');
  // What the server sends, not just what is shown: the raw customer-screen HTML (including the
  // server-rendered data for the page) must hold no costs, receipts, profit or other customers.
  const rawSign = await p.reload({ waitUntil: 'domcontentloaded' }); const signHtml = await rawSign.text();
  const RAW_PRIVATE = [/Secret supplier copper/, /job_expenses|job_receipts|storage_path/, /contractor_cost/, /Recorded costs|Job costs \(private\)/, new RegExp(uid), /Other Customer/, /hourly_rate_cents|labor_hourly_cost/];
  const leaked = RAW_PRIVATE.filter((re) => re.test(signHtml)).map(String);
  ok(signHtml.length > 1000 && leaked.length === 0, `signing: the customer screen's raw HTML and server data hold no private fields (${leaked.length ? 'leaked ' + leaked.join(' ') : 'clean'})`);
  // Private receipt and cost requests are refused by the server while locked (not just hidden).
  const receiptStatus = await p.evaluate(async (id) => (await fetch(`/api/invoices/${id}/receipts/00000000-0000-4000-8000-000000000000`)).status, invId);
  ok(receiptStatus === 423, `signing: a private receipt request is refused by the server (status ${receiptStatus})`);

  // Direct navigation to private pages and the API: refused while signing mode is on.
  for (const path of ['/invoices/' + invId, '/invoices', '/customers', '/settings', '/leads']) {
    await p.goto(B + path); await sleep(500);
    const r = await p.evaluate(() => ({ path: location.pathname, text: document.body.innerText }));
    ok(r.path === '/signing-lock' && !PRIVATE.test(r.text) && !/Other Customer/.test(r.text), `direct navigation to ${path} while signing: sent to the lock page, no private data`);
  }
  const apiStatus = await p.evaluate(async (id) => ({
    invoices: (await fetch('/api/invoices', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' })).status,
    offline: (await fetch('/api/offline-check', { method: 'POST' })).status,
    ownSignature: (await fetch(`/api/invoices/${id}/signatures`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' })).status,
  }), invId);
  ok(apiStatus.invoices === 423, `signing: creating an invoice over the API is refused while locked (status ${apiStatus.invoices})`);
  ok(apiStatus.offline === 200, `signing: the sign-in check still answers, so offline trust is not reset (status ${apiStatus.offline})`);
  ok(apiStatus.ownSignature !== 423, `signing: the customer's own signature request is not blocked by the lock (status ${apiStatus.ownSignature})`);

  // Browser back from the customer screen returns to the invoice page, which is locked.
  await p.goBack({ waitUntil: 'domcontentloaded' }).catch(() => {}); await sleep(700);
  ok((await isLock()) && !PRIVATE.test(await bodyText()), 'browser back while signing: lands on the lock page, no private data');
  // Reopened tab: a new page in the same browser context is still locked.
  const p2 = await ctx.newPage(); await p2.goto(B + '/invoices/' + invId); await sleep(700);
  ok((await p2.evaluate(() => location.pathname)) === '/signing-lock' && !PRIVATE.test(await p2.evaluate(() => document.body.innerText)), 'reopened tab: still locked, no private data');
  // A new browser session with only the cookies is locked too (the lock is held server-side).
  const cookies = await ctx.cookies(); const ctx2 = await browser.newContext({ viewport: { width: 360, height: 780 } }); await ctx2.addCookies(cookies);
  const p3 = await ctx2.newPage(); await p3.goto(B + '/invoices'); await sleep(700);
  ok((await p3.evaluate(() => location.pathname)) === '/signing-lock', 'new browser session with the same cookies: still locked');
  await ctx2.close(); await p2.close();

  // Cancellation: back to the lock page; no signature saved. The lock is still held, so the
  // customer screen is opened directly (it is the only page the lock allows for this invoice).
  await p.goto(B + '/invoices/' + invId + '/sign'); await p.waitForSelector('.signPage', { timeout: 15000 });
  await p.click('button:has-text("Cancel")'); await p.waitForURL('**/signing-lock', { timeout: 15000 });
  ok((await sigCount()) === 0 && !PRIVATE.test(await bodyText()), 'cancel: returns to the lock page, no signature saved, no private data');

  const lockHtml = await (await p.reload({ waitUntil: 'domcontentloaded' })).text();
  ok(!/Mobile Customer|Other Customer|Secret supplier|Job costs \(private\)/.test(lockHtml), 'signing: the lock page HTML holds no customer, invoice or cost data');
  // Leaving signing mode needs the contractor's password: a wrong one is refused.
  await unlockWith('not-the-password');
  await p.waitForSelector('text=That password is not right.', { timeout: 10000 }).catch(() => {});
  ok((await p.evaluate(() => location.pathname)) === '/signing-lock' && (await p.evaluate(() => document.body.innerText)).includes('That password is not right.'), 'leaving signing mode: a wrong password is refused and the phone stays locked');
  await p.goto(B + '/invoices/' + invId); await sleep(500);
  ok((await p.evaluate(() => location.pathname)) === '/signing-lock', 'leaving signing mode: a refused password does not open private pages');

  // Completion: sign on the customer screen, then the phone returns to the lock page.
  await p.goto(B + '/invoices/' + invId + '/sign'); await p.waitForSelector('.signPage', { timeout: 15000 });
  const box = await (await p.$('canvas.signPad')).boundingBox();
  await p.mouse.move(box.x + 20, box.y + 30); await p.mouse.down(); await p.mouse.move(box.x + 120, box.y + 60, { steps: 6 }); await p.mouse.up();
  await p.fill('#signer', 'Mobile Customer');
  await p.click('.signOk');
  ok(await until(async () => (await p.evaluate(() => location.pathname)) === '/signing-lock' && (await sigCount()) === 1), 'completion: exactly one signature is saved and the phone returns to the lock page');
  ok(!PRIVATE.test(await bodyText()) && (await bodyText()).includes('Signature saved'), 'completion: the lock page shows only the saved message');
  await p.goto(B + '/invoices/' + invId); await sleep(500);
  ok((await p.evaluate(() => location.pathname)) === '/signing-lock', 'completion does not unlock: private pages stay refused');

  // Leaving signing mode with the right password restores private access.
  await unlockWith('password123');
  ok(await until(async () => (await p.evaluate(() => location.pathname)) === '/invoices', 15000), 'correct password: leaves signing mode and opens the invoice list');
  await p.goto(B + '/invoices/' + invId); await p.waitForSelector('text=Job costs (private)', { timeout: 15000 });
  ok(true, 'after re-authentication: private job costs are back for the contractor');
  await p.goto(B + '/invoices/' + invId + '/sign'); await sleep(500);
  ok((await p.evaluate(() => location.pathname)) === '/invoices/' + invId, 'after re-authentication: the customer screen is not reachable without a new signing lock');

  ok(pageErrors.length === 0, 'no page errors during the layout and signing checks ' + JSON.stringify(pageErrors.slice(0, 2)));
  const passed = res.filter(Boolean).length;
  fs.writeFileSync(path.join(OUT, 'mobile-signing-summary.txt'), `${passed}/${res.length} checks passed\n`);
  await browser.close();
  console.log(`${passed}/${res.length} checks passed`);
  process.exit(passed === res.length ? 0 : 1);
})().catch((e) => { console.log('FAIL suite error: ' + e.message); process.exit(1); });
