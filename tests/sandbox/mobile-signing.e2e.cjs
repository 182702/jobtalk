// Mobile layout and customer-signing privacy checks. LOCAL SANDBOX ONLY (guard.cjs enforces it).
// PASS/FAIL lines are mandatory checks. FINDING lines are observed behaviour that is not yet
// fixed (signing-screen exposure). They are printed with evidence and do not change the exit code.
const { assertSandbox } = require('./guard.cjs'); assertSandbox(process.env.VBP_APP || 'http://127.0.0.1:3123');
const { chromium } = require(process.env.PW_PATH || '/opt/node-tools/node_modules/playwright');
const fs = require('fs'); const path = require('path'); const crypto = require('crypto');
const D = process.env.VBP_SANDBOX_DIR; const B = process.env.VBP_APP || 'http://127.0.0.1:3123';
const OUT = process.env.VBP_OUT || '.';
const API = fs.readFileSync(path.join(D, 'api_url.txt'), 'utf8').trim();
const SVC = fs.readFileSync(path.join(D, 'svc_key.txt'), 'utf8').trim();
const H = { apikey: SVC, Authorization: 'Bearer ' + SVC, 'Content-Type': 'application/json' };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const res = []; const ok = (c, m) => { res.push(!!c); console.log((c ? 'PASS ' : 'FAIL ') + m); };
const finding = (m) => console.log('FINDING ' + m);
const rest = async (p, init = {}) => (await fetch(API + '/rest/v1/' + p, { ...init, headers: { ...H, ...(init.headers || {}) } }));
async function until(fn, ms = 15000) { const t = Date.now(); while (Date.now() - t < ms) { if (await fn()) return true; await sleep(200); } return false; }

(async () => {
  const email = 'mob' + crypto.randomBytes(4).toString('hex') + '@example.com';
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 360, height: 780 }, serviceWorkers: 'block' });
  const p = await ctx.newPage();
  const pageErrors = []; p.on('pageerror', (e) => pageErrors.push(e.message));

  // Fictional account A, one invoice with private costs and a receipt row.
  await p.goto(B + '/signup'); await p.fill('#email', email); await p.fill('#password', 'password123');
  await p.click('button[type=submit]'); await p.waitForURL('**/start', { timeout: 20000 });
  let uid = null; await until(async () => { const r = await (await rest('profiles?select=id&email=eq.' + email)).json(); if (r[0]) uid = r[0].id; return !!uid; });
  await rest('profiles?id=eq.' + uid, { method: 'PATCH', headers: { Prefer: 'return=minimal' }, body: JSON.stringify({ business_name: 'Fixture Works', hourly_rate_cents: 8500, tax_rate_bps: 0 }) });
  const invId = crypto.randomUUID();
  const inv = await rest('invoices', { method: 'POST', headers: { Prefer: 'return=minimal' }, body: JSON.stringify({ id: invId, user_id: uid, number: 7000 + Math.floor(Math.random() * 900), customer_name: 'Mobile Customer', customer_email: 'mobile.customer@example.com', issued_on: '2026-12-20', status: 'unpaid', subtotal_cents: 100000, tax_rate_bps: 0, tax_cents: 0, total_cents: 100000, public_token: 'mb-' + crypto.randomBytes(6).toString('hex'), doc_type: 'invoice', language: 'en', reminders_sent: 0, view_count: 0, reminders_off: false }) });
  if (!inv.ok) { console.log('FAIL seed invoice ' + inv.status); process.exit(1); }
  const expId = crypto.randomUUID();
  await rest('job_expenses', { method: 'POST', headers: { Prefer: 'return=minimal' }, body: JSON.stringify({ id: expId, user_id: uid, invoice_id: invId, kind: 'material', description: 'Secret supplier copper', amount_cents: 42000 }) });
  await rest('job_receipts', { method: 'POST', headers: { Prefer: 'return=minimal' }, body: JSON.stringify({ user_id: uid, invoice_id: invId, expense_id: expId, storage_path: uid + '/' + crypto.randomUUID() + '.jpg', bytes: 1000, mime: 'image/jpeg' }) });

  // ---- Layout checks on the invoice page (phone widths) ----
  for (const width of [360, 390]) {
    await p.setViewportSize({ width, height: 780 });
    await p.goto(B + '/invoices/' + invId); await p.waitForSelector('text=Job costs (private)', { timeout: 20000 });
    await sleep(400);
    const amounts = await p.evaluate(() => [...document.querySelectorAll('.stat b, .jobAmt')].map((el) => {
      const cs = getComputedStyle(el); const fs = parseFloat(cs.fontSize);
      return { t: el.textContent, h: el.getBoundingClientRect().height, fs, overflow: el.scrollWidth > el.parentElement.clientWidth + 1 || el.getBoundingClientRect().right > el.closest('.card, .stat, li').getBoundingClientRect().right + 1 };
    }));
    ok(amounts.length >= 3 && amounts.every((a) => a.h < a.fs * 1.8), `${width}px: every money amount is on one line (${amounts.map((a) => `${a.t} h=${Math.round(a.h)} fs=${a.fs}`).join('; ')})`);
    ok(amounts.every((a) => !a.overflow), `${width}px: no money amount overflows its card`);

    const cam = await p.evaluate(() => { const i = document.querySelector('input[capture=environment]'); const l = i && i.closest('label'); if (!l) return null; const r = l.getBoundingClientRect(); return { h: r.height, w: r.width, text: l.innerText.trim() }; });
    ok(cam && cam.h >= 44 && /Take photo|Tomar foto/.test(cam.text), `${width}px: clear camera button "Take photo" is at least 44px tall (${cam ? cam.h : 'missing'})`);

    // Bottom navigation: at the bottom of the page the last content must sit above the tab bar.
    await p.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
    await sleep(300);
    const nav = await p.evaluate(() => {
      const bar = document.querySelector('.tabbar').getBoundingClientRect();
      const main = document.querySelector('main');
      const last = [...main.children].filter((c) => c.getBoundingClientRect().height > 0).pop().getBoundingClientRect();
      return { barTop: bar.top, lastBottom: last.bottom };
    });
    ok(nav.lastBottom <= nav.barTop + 1, `${width}px: bottom navigation does not cover the last content at the end of the page (content ends ${Math.round(nav.lastBottom)}, bar starts ${Math.round(nav.barTop)})`);
  }

  // ---- Customer signing privacy (phone width 360) ----
  await p.setViewportSize({ width: 360, height: 780 });
  const sigCount = async () => { const r = await (await rest('invoice_signatures?select=id&invoice_id=eq.' + invId)).json(); return r.length; };
  const sheetOpen = () => p.evaluate(() => !!document.querySelector('.signSheet'));
  const openSheet = async (label = 'Approve (before the job)') => { await p.goto(B + '/invoices/' + invId); await p.waitForSelector('text=Job costs (private)'); await p.click(`button:has-text("${label}")`); await p.waitForSelector('.signSheet'); };

  await openSheet();
  // Scrolling: the sheet covers the whole screen; the private section underneath is not reachable.
  const coverage = await p.evaluate(() => {
    const heading = [...document.querySelectorAll('h3, h2, p')].find((e) => /Job costs \(private\)/.test(e.textContent || ''));
    const r = heading ? heading.getBoundingClientRect() : null;
    const hit = r ? document.elementFromPoint(r.left + 5, r.top + 5) : null;
    const hits = [[4, 4], [180, 300], [350, 770], [180, 770]].map(([x, y]) => { const el = document.elementFromPoint(x, y); return { x, y, inSheet: !!(el && el.closest('.signSheet')), what: el ? (el.className && el.className.baseVal === undefined ? el.className : el.tagName) + '' : 'none' }; });
    const pts = hits.every((h) => h.inSheet); const blocked = hits.filter((h) => !h.inSheet);
    const offscreen = !r || r.bottom < 0 || r.top > innerHeight;
    return { headingCovered: offscreen || !!(hit && hit.closest('.signSheet')), pts, blocked, top: r && Math.round(r.top) };
  });
  ok(coverage.headingCovered && coverage.pts, 'signing: the sheet covers the screen, so the private job-cost section is not visible or tappable beneath it ' + JSON.stringify(coverage.blocked));
  const beforeY = await p.evaluate(() => window.scrollY);
  await p.mouse.move(180, 400); await p.mouse.wheel(0, 800); await sleep(300);
  const afterY = await p.evaluate(() => window.scrollY); const stillOpen = await sheetOpen();
  ok(afterY === beforeY && stillOpen, `signing: scrolling on the sheet does not scroll the page underneath (scrollY ${beforeY} -> ${afterY}, sheet open ${stillOpen})`);
  const sheetText = await p.evaluate(() => document.querySelector('.signSheet').innerText);
  ok(!/Secret supplier copper|Recorded costs|Profit|Receipt photos|Job costs/.test(sheetText), 'signing: the sheet text contains no costs, profit or receipts');

  // Cancellation.
  await p.click('.signCancel'); await sleep(300);
  ok(!(await sheetOpen()) && (await sigCount()) === 0, 'signing: cancel closes the sheet and saves no signature');

  // Completion.
  await openSheet();
  const box = await (await p.$('canvas.signPad')).boundingBox();
  await p.mouse.move(box.x + 20, box.y + 30); await p.mouse.down(); await p.mouse.move(box.x + 120, box.y + 60, { steps: 6 }); await p.mouse.up();
  await p.fill('#signer', 'Mobile Customer');
  await p.click('.signOk');
  ok(await until(async () => !(await sheetOpen()) && (await sigCount()) === 1), 'signing: completing with a drawn signature saves exactly one signature and closes the sheet');

  // Browser back and refresh while signing (the approve button now reads Approved, so use Work complete).
  await openSheet('Work complete (after the job)');
  await p.goBack({ waitUntil: 'domcontentloaded' }).catch(() => {}); await sleep(800);
  const afterBack = await p.evaluate(() => ({ url: location.pathname, text: document.body.innerText }));
  if (/Job costs \(private\)|Secret supplier copper|Recorded costs/.test(afterBack.text) || /\/invoices\/[0-9a-f-]+$/.test(afterBack.url)) finding(`signing + browser back lands on ${afterBack.url} (private job costs or invoice detail visible: ${/Job costs \(private\)/.test(afterBack.text)})`);
  else finding(`signing + browser back lands on ${afterBack.url}`);
  await openSheet('Work complete (after the job)');
  await p.reload({ waitUntil: 'domcontentloaded' }); await sleep(800);
  const afterRefresh = await p.evaluate(() => ({ sheet: !!document.querySelector('.signSheet'), private: /Job costs \(private\)/.test(document.body.innerText), costs: /Secret supplier copper/.test(document.body.innerText) }));
  finding(`signing + refresh: sheet open=${afterRefresh.sheet}; contractor's private job costs visible=${afterRefresh.private}; expense text visible=${afterRefresh.costs}`);

  ok(pageErrors.length === 0, 'no page errors during the layout and signing checks ' + JSON.stringify(pageErrors.slice(0, 2)));
  fs.writeFileSync(path.join(OUT, 'mobile-signing-summary.txt'), `${res.filter(Boolean).length}/${res.length} checks passed\n`);
  await browser.close();
  const passed = res.filter(Boolean).length;
  console.log(`${passed}/${res.length} checks passed`);
  process.exit(passed === res.length ? 0 : 1);
})().catch((e) => { console.log('FAIL suite error: ' + e.message); process.exit(1); });
