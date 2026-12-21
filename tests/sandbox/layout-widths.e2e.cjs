// Mobile layout sweep: 320, 360, 390, 412 and 430px portrait, plus two landscape phone sizes.
// Checks: no horizontal page overflow, money amounts on one line, and the bottom navigation never
// covering a tappable control at the end of a page. Fictional account and data only. Sandbox only.
const { chromium } = require('/opt/node-tools/node_modules/playwright'); const fs = require('fs'); const crypto = require('crypto');
const { assertSandbox } = require('./guard.cjs'); assertSandbox(process.env.VBP_APP || 'http://127.0.0.1:3123');
const D = process.env.VBP_SANDBOX_DIR; const B = process.env.VBP_APP || 'http://127.0.0.1:3123';
const API = fs.readFileSync(D + '/api_url.txt', 'utf8').trim(), SVC = fs.readFileSync(D + '/svc_key.txt', 'utf8').trim();
const H = { apikey: SVC, Authorization: 'Bearer ' + SVC, 'Content-Type': 'application/json' };
const rest = (p, i = {}) => fetch(API + '/rest/v1/' + p, { ...i, headers: { ...H, ...(i.headers || {}) } });
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const res = []; const ok = (c, m) => { res.push(!!c); console.log((c ? 'PASS ' : 'FAIL ') + m); };
const SIZES = [
  { name: '320p', w: 320, h: 640 }, { name: '360p', w: 360, h: 740 }, { name: '390p', w: 390, h: 844 },
  { name: '412p', w: 412, h: 915 }, { name: '430p', w: 430, h: 932 },
  { name: '667x375 landscape', w: 667, h: 375 }, { name: '740x360 landscape', w: 740, h: 360 },
];

(async () => {
  const email = 'layout' + Date.now() + '@example.com';
  const b = await chromium.launch();
  const setup = await b.newContext({ serviceWorkers: 'block' }); const sp = await setup.newPage();
  await sp.goto(B + '/signup'); await sp.fill('#email', email); await sp.fill('#password', 'password123'); await sp.click('button[type=submit]'); await sp.waitForURL('**/start', { timeout: 20000 });
  let uid; for (let i = 0; i < 30 && !uid; i++) { const r = await (await rest('profiles?select=id&email=eq.' + email)).json(); uid = r[0] && r[0].id; await sleep(300); }
  await rest('profiles?id=eq.' + uid, { method: 'PATCH', headers: { Prefer: 'return=minimal' }, body: JSON.stringify({ business_name: 'Harbor Electric (sample)', hourly_rate_cents: 8500, tax_rate_bps: 825 }) });
  const inv = crypto.randomUUID();
  await rest('invoices', { method: 'POST', headers: { Prefer: 'return=minimal' }, body: JSON.stringify({ id: inv, user_id: uid, number: 9400 + Math.floor(Math.random() * 500), customer_name: 'Maple Street Dental (sample)', customer_email: 'office@example.com', issued_on: '2026-12-20', status: 'unpaid', subtotal_cents: 123456, tax_rate_bps: 825, tax_cents: 10185, total_cents: 133641, public_token: crypto.randomBytes(32).toString('hex'), doc_type: 'invoice', language: 'en', reminders_sent: 0, view_count: 0, reminders_off: false }) });
  await rest('line_items', { method: 'POST', headers: { Prefer: 'return=minimal' }, body: JSON.stringify([{ invoice_id: inv, user_id: uid, description: 'Replace 200A panel and breakers', quantity: 1, rate_cents: 123456, amount_cents: 123456, position: 0 }]) });
  await rest('job_expenses', { method: 'POST', headers: { Prefer: 'return=minimal' }, body: JSON.stringify({ user_id: uid, invoice_id: inv, kind: 'material', description: 'Panel and breakers', amount_cents: 98765 }) });
  await setup.close();

  const PAGES = ['/start', '/invoices', '/invoices/' + inv, '/new', '/customers', '/leads', '/settings'];
  for (const sz of SIZES) {
    const ctx = await b.newContext({ viewport: { width: sz.w, height: sz.h }, deviceScaleFactor: 1, isMobile: sz.w < 500, hasTouch: true, serviceWorkers: 'block' });
    const p = await ctx.newPage(); p.on('dialog', d => d.accept());
    await p.route('**/_vercel/insights/script.js', r => r.fulfill({ status: 200, contentType: 'application/javascript', body: '' }));
    await p.goto(B + '/login'); await p.fill('#email', email); await p.fill('#password', 'password123'); await p.click('button[type=submit]'); await p.waitForURL(/\/(start|invoices|new)/, { timeout: 20000 });
    for (const path of PAGES) {
      await p.goto(B + path); await p.waitForLoadState('networkidle').catch(() => {}); await sleep(400);
      const m = await p.evaluate(() => {
        const vw = window.innerWidth;
        const overflow = document.documentElement.scrollWidth - vw;
        const money = [...document.querySelectorAll('.stat b, .jobAmt, .money, td.num, .amt')].filter(e => e.offsetParent !== null);
        const wrapped = money.filter(e => { const lh = parseFloat(getComputedStyle(e).lineHeight) || parseFloat(getComputedStyle(e).fontSize) * 1.3; return e.getBoundingClientRect().height > lh * 1.6; }).map(e => e.textContent.trim().slice(0, 24));
        const nav = document.querySelector('.tabbar, nav.tabs, .bottomNav');
        const navRect = nav && getComputedStyle(nav).position === 'fixed' ? nav.getBoundingClientRect() : null;
        // Scroll to the bottom, then check the last visible tappable controls are not under the nav.
        window.scrollTo(0, document.documentElement.scrollHeight);
        const blocked = [];
        if (navRect) {
          for (const el of document.querySelectorAll('button, a[href], label.btn, input:not([type=file]), select, textarea')) {
            if (nav.contains(el)) continue; // the bar's own controls
            if (el.closest('details:not([open])')) continue; // folded section: not on screen, so not reachable
            const r = el.getBoundingClientRect(); if (!r.width || !r.height || el.offsetParent === null) continue;
            if (r.bottom <= navRect.top || r.top >= navRect.bottom) continue; // not vertically under the bar
            // The part of the control above the bar must be wide enough to tap and must be the control itself.
            const visTop = Math.max(r.top, 0), visBottom = Math.min(r.bottom, navRect.top);
            const label = (el.textContent || el.getAttribute('aria-label') || el.tagName).trim().slice(0, 30);
            if (visBottom - visTop < 8) { blocked.push(label + ' (sliver)'); continue; }
            const hit = document.elementFromPoint(r.left + r.width / 2, (visTop + visBottom) / 2);
            if (!hit || !(hit === el || el.contains(hit))) blocked.push(label);
          }
        }
        return { overflow, wrapped, blocked: blocked.slice(0, 3) };
      });
      ok(m.overflow <= 0, `${sz.name} ${path}: no horizontal overflow (${m.overflow}px)`);
      ok(m.wrapped.length === 0, `${sz.name} ${path}: money amounts on one line ${m.wrapped.length ? JSON.stringify(m.wrapped) : ''}`);
      ok(m.blocked.length === 0, `${sz.name} ${path}: bottom navigation does not cover controls ${m.blocked.length ? JSON.stringify(m.blocked) : ''}`);
    }
    await ctx.close();
  }
  await b.close();
  const passed = res.filter(Boolean).length;
  console.log(`\n${passed}/${res.length} layout checks passed`);
  process.exitCode = passed === res.length ? 0 : 1;
})().catch(e => { console.log('ERR ' + e.message); process.exitCode = 1; });
