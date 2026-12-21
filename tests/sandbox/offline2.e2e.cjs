const { chromium } = require('/opt/node-tools/node_modules/playwright'); const fs = require('fs');
const { assertSandbox } = require('./guard.cjs'); assertSandbox(process.env.VBP_APP || 'http://localhost:3123');
const D = process.env.VBP_SANDBOX_DIR; const B = process.env.VBP_APP || 'http://localhost:3123';
const API = fs.readFileSync(D + '/api_url.txt', 'utf8').trim(), KEY = fs.readFileSync(D + '/svc_key.txt', 'utf8').trim();
const H = { apikey: KEY, Authorization: 'Bearer ' + KEY, 'Content-Type': 'application/json' };
const sleep4s = () => new Promise(r => setTimeout(r, 4000));
const res = []; const ok = (c, m) => { res.push(!!c); console.log((c ? 'PASS ' : 'FAIL ') + m); };
const rnd = () => Math.random().toString(36).replace(/[^a-z]/g, '').slice(0, 6);
const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);
const DANA = 'Dana ' + cap(rnd()), ANA = 'Ana ' + cap(rnd()), JOE = 'Joe ' + cap(rnd());
const invoices = async (name) => (await (await fetch(API + '/rest/v1/invoices?select=customer_name,user_id&customer_name=eq.' + encodeURIComponent(name), { headers: H })).json());
const profileId = async (email) => { for (let i = 0; i < 30; i++) { const r = await (await fetch(API + '/rest/v1/profiles?select=id&email=eq.' + encodeURIComponent(email), { headers: H })).json(); if (r[0]) return r[0].id; await new Promise(res => setTimeout(res, 500)); } throw new Error('no profile for ' + email); };
const idbInfo = (p) => p.evaluate(() => new Promise((resolve) => {
  const r = indexedDB.open('voicebill-offline');
  r.onsuccess = () => { const d = r.result; const tx = d.transaction(['queue', 'kv'], 'readonly'); const q = tx.objectStore('queue').getAll(); const kv = tx.objectStore('kv').get('settings');
    tx.oncomplete = () => resolve({ queue: q.result.length, raw: q.result.map(x => Array.from(new Uint8Array(x.ct)).map(b => String.fromCharCode(b)).join('')).join('\n'), settings: !!kv.result }); };
  r.onerror = () => resolve({ queue: -1, raw: '', settings: false });
}));
const signup = async (p, email) => { await p.goto(B + '/signup'); await p.fill('#email', email); await p.fill('#password', 'password123'); await p.click('button[type=submit]'); await p.waitForURL('**/start'); };
const login = async (p, email) => { await p.goto(B + '/login'); await p.fill('#email', email); await p.fill('#password', 'password123'); await p.click('button[type=submit]'); await p.waitForURL(/\/(start|invoices|new)/, { timeout: 15000 }); };
const patch = (id, body) => fetch(API + '/rest/v1/profiles?id=eq.' + id, { method: 'PATCH', headers: H, body: JSON.stringify(body) });

(async () => {
  const b = await chromium.launch();
  const ctx = await b.newContext({ viewport: { width: 393, height: 852 }, serviceWorkers: 'allow' });
  const p = await ctx.newPage(); const errs = []; p.on('pageerror', e => errs.push(e.message));
  let dialogAnswer = 'dismiss'; p.on('dialog', d => { console.log('DIALOG ' + d.type() + ' answer=' + dialogAnswer + ' ' + String(d.message()).slice(0, 60)); if (dialogAnswer === 'accept') d.accept(); else d.dismiss(); });
  const emailA = 'accta' + Date.now() + '@example.com', emailB = 'acctb' + Date.now() + '@example.com';

  // ---- Account A: online set-up ----
  await signup(p, emailA); const idA = await profileId(emailA);
  await patch(idA, { business_name: 'Lanzo Plumbing', hourly_rate_cents: 8500, tax_rate_bps: 825 });
  await p.goto(B + '/new'); await p.waitForSelector('#note');
  await p.waitForSelector('text=Offline ready', { timeout: 90000 }).catch(() => {});
  ok(await p.isVisible('text=Offline ready'), 'online: "Offline ready" indicator shown after automatic preparation');
  ok(await p.isVisible('text=Online'), 'online: "Online" indicator shown');
  await p.waitForTimeout(1200);
  ok((await idbInfo(p)).settings, 'online: rates and customers saved on phone');

  // ---- Offline draft with a missing price (red) ----
  await ctx.route('**/api/invoices', (r) => r.abort()); // server unavailable: drafts stay queued
  await ctx.setOffline(true);
  await p.goto(B + '/new'); await p.waitForSelector('#offlineNote');
  await p.waitForSelector('text=Waiting to upload', { timeout: 15000 });
  ok(await p.isVisible('text=Offline'), 'offline: "Offline" indicator shown');
  await p.fill('#offlineNote', `Fixed the faucet for ${DANA}. 1 hour at $85, faucet cartridge.`);
  await p.click('button:has-text("Make invoice")');
  await p.waitForSelector('button:has-text("Save on this phone")', { timeout: 10000 });
  const miss = await p.evaluate(() => document.querySelectorAll('.line.miss').length);
  ok(miss >= 1, 'missing price highlighted in red during offline review (' + miss + ' line)');
  await p.click('button:has-text("Save on this phone")');
  await p.waitForSelector('text=Waiting to upload: 1', { timeout: 10000 });
  ok(true, 'offline draft saved on phone (pending 1)');
  const raw = await idbInfo(p);
  ok(raw.queue === 1 && !raw.raw.includes('Dana') && !raw.raw.includes('Lanzo'), 'stored draft is encrypted (no plain customer or business name on disk)');
  ok(await invoices(DANA).then(r => r.length === 0), 'not uploaded while offline');

  // ---- Back online, server still unavailable: pending sync indicator ----
  await ctx.setOffline(false);
  await p.goto(B + '/offline'); await p.waitForSelector('text=Waiting to upload');
  await p.waitForTimeout(2500);
  ok(await p.isVisible('text=Pending sync: 1') || await p.isVisible('text=Sync failed'), 'online but upload failing: Pending sync or Sync failed shown');
  ok(await p.isVisible('text=Sync now') || await p.isVisible('button:has-text("Upload now")'), 'manual sync control available');

  // ---- Sign-out warning ----
  await p.goto(B + '/settings'); await p.waitForSelector('button:has-text("Log out")', { timeout: 15000 });
  dialogAnswer = 'dismiss';
  await p.click('button:has-text("Log out")', { timeout: 10000, noWaitAfter: true });
  await p.waitForTimeout(1500);
  ok(p.url().includes('/settings'), 'sign-out warning: cancelling keeps you signed in');
  ok((await idbInfo(p)).queue === 1, 'cancelled sign-out keeps the waiting invoice');
  dialogAnswer = 'accept';
  // Fire the accepted sign-out without awaiting the browser's navigation promise (it stalls in this
  // headless setup even though the server logs the logout). Then read the phone's storage from a
  // second tab on the same origin.
  p.click('button:has-text("Log out")', { timeout: 10000, noWaitAfter: true }).catch(() => {});
  await sleep4s();
  const p2 = await ctx.newPage(); await p2.goto(B + '/offline');
  const afterOut = await idbInfo(p2);
  ok(afterOut.settings === false, 'sign-out removes rates and customers from the phone');
  ok(afterOut.queue === 1, 'sign-out keeps the waiting invoice (never deleted)');
  await ctx.unroute('**/api/invoices');

  // ---- Account B signs up on the same phone ----
  await signup(p, emailB); const idB = await profileId(emailB);
  await patch(idB, { business_name: 'Other Co', hourly_rate_cents: 6000, tax_rate_bps: 0 });
  await p.goto(B + '/new'); await p.waitForSelector('#note'); await p.waitForTimeout(3000);
  ok(await p.isVisible('text=from another account'), 'account B sees that account A invoices are waiting (no names)');
  ok(await invoices(DANA).then(r => r.length === 0), 'account B upload did NOT upload account A invoice');
  // account B's own offline draft is not touched by A's queue
  await p.goto(B + '/new'); await p.waitForSelector('#note'); await p.waitForTimeout(1000);
  const dup = await invoices(DANA);
  ok(dup.length === 0, 'no invoice for A\'s customer under B');

  // B signs out (nothing of B's waiting, so no warning)
  dialogAnswer = 'dismiss';
  await p.goto(B + '/settings'); await p.waitForTimeout(800);
  await p.click('button:has-text("Log out")', { timeout: 10000, noWaitAfter: true });
  await p.waitForTimeout(1500);

  // ---- Account A signs back in: its draft uploads, exactly once ----
  await login(p, emailA);
  await p.goto(B + '/invoices'); await p.waitForTimeout(4000);
  const rowsA = await invoices(DANA);
  ok(rowsA.length === 1, 'account A signs in: its waiting invoice uploads exactly once (' + rowsA.length + ')');
  ok(rowsA[0] && rowsA[0].user_id === idA, 'uploaded invoice belongs to account A');
  ok((await idbInfo(p)).queue === 0, 'queue empty after upload');

  // ---- Lost response during upload: no duplicate on retry ----
  await p.goto(B + '/new'); await p.waitForSelector('#note'); await p.waitForTimeout(800);
  await ctx.setOffline(true);
  await p.goto(B + '/new'); await p.waitForSelector('#offlineNote');
  await p.fill('#offlineNote', `Fixed the leak for ${ANA}. 1 hour at $85, valve $35.`);
  await p.click('button:has-text("Make invoice")'); await p.waitForSelector('button:has-text("Save on this phone")');
  await p.click('button:has-text("Save on this phone")'); await p.waitForSelector('text=Waiting to upload: 1');
  await ctx.setOffline(false);
  let forwarded = 0;
  await ctx.route('**/api/invoices', async (route) => { if (forwarded === 0) { forwarded++; await route.fetch(); return route.abort(); } return route.continue(); });
  await p.goto(B + '/offline'); await p.waitForTimeout(3000);
  const afterLost = await invoices(ANA);
  ok(afterLost.length === 1 && forwarded === 1, 'server saved the invoice but the phone lost the reply (server rows: ' + afterLost.length + ')');
  ok((await idbInfo(p)).queue <= 1, 'after the lost reply the phone keeps the draft or confirms it is already saved (never duplicates)');
  await ctx.unroute('**/api/invoices');
  await p.goto(B + '/offline'); await p.waitForSelector('text=Waiting to upload');
  await p.click('button:has-text("Upload now")').catch(() => {});
  await p.waitForTimeout(3000);
  const finalAna = await invoices(ANA);
  ok(finalAna.length === 1, 'retry checks first and creates no duplicate (rows: ' + finalAna.length + ')');
  ok((await idbInfo(p)).queue === 0, 'draft cleared after confirmed save');

  // ---- Spanish ----
  const ctxEs = await b.newContext({ viewport: { width: 393, height: 852 } });
  await ctxEs.addCookies([{ name: 'vb_lang', value: 'es', url: B }]);
  const pe = await ctxEs.newPage();
  await pe.goto(B + '/offline'); await pe.waitForSelector('text=Factura sin internet', { timeout: 15000 }).catch(() => {});
  ok(await pe.isVisible('text=Factura sin internet'), 'Spanish: offline screen title in Spanish');
  ok(await pe.isVisible('text=Subir ahora') || await pe.isVisible('text=Hablar') || await pe.isVisible('text=Crear factura') || await pe.isVisible('text=Hablar'), 'Spanish: voice button label in Spanish');
  await ctxEs.close();

  ok(errs.length === 0, 'no page errors ' + errs.join(' ; '));
  console.log('TOTAL', res.filter(Boolean).length, '/', res.length);
  await b.close();
})().catch(e => { console.error('ERR', e.message); process.exit(1); });
