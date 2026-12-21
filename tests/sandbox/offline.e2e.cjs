const { chromium } = require('/opt/node-tools/node_modules/playwright'); const fs = require('fs');
const { assertSandbox } = require('./guard.cjs'); assertSandbox(process.env.VBP_APP || 'http://localhost:3123');
const D = process.env.VBP_SANDBOX_DIR; const B = process.env.VBP_APP || 'http://localhost:3123';
const API = fs.readFileSync(D + '/api_url.txt', 'utf8').trim(), KEY = fs.readFileSync(D + '/svc_key.txt', 'utf8').trim();
const H = { apikey: KEY, Authorization: 'Bearer ' + KEY, 'Content-Type': 'application/json' };
const res = []; const ok = (c, m) => { res.push(!!c); console.log((c ? 'PASS ' : 'FAIL ') + m); };
const suffix = Math.random().toString(36).replace(/[^a-z]/g,'').slice(0,6) || 'qwzx';
const DANA = 'Dana ' + suffix.charAt(0).toUpperCase() + suffix.slice(1), ANA = 'Ana ' + suffix.split('').reverse().join('').charAt(0).toUpperCase() + suffix.split('').reverse().join('').slice(1);
const idbInfo = (p) => p.evaluate(() => new Promise((resolve) => {
  const r = indexedDB.open('voicebill-offline');
  r.onsuccess = () => { const d = r.result; const tx = d.transaction(['queue', 'kv'], 'readonly'); const q = tx.objectStore('queue').getAll(); const kv = tx.objectStore('kv').get('settings');
    tx.oncomplete = () => resolve({ queue: q.result.length, raw: '', settings: !!kv.result }); };
  r.onerror = () => resolve({ queue: -1, raw: '', settings: false });
}));
const dbInv = async (name) => (await (await fetch(API + '/rest/v1/invoices?select=customer_name,total_cents,notes&customer_name=eq.' + encodeURIComponent(name), { headers: H })).json());
(async () => {
  const b = await chromium.launch();
  const email = 'off' + Date.now() + '@example.com';
  const ctx = await b.newContext({ viewport: { width: 393, height: 852 }, serviceWorkers: 'allow' });
  const p = await ctx.newPage(); const errs = []; p.on('pageerror', e => errs.push(e.message));
  await p.goto(B + '/signup'); await p.fill('#email', email); await p.fill('#password', 'password123');
  await p.click('button[type=submit]'); await p.waitForURL('**/start');
  const pid = (await (await fetch(API + '/rest/v1/profiles?select=id&email=eq.' + encodeURIComponent(email), { headers: H })).json())[0].id;
  await fetch(API + '/rest/v1/profiles?id=eq.' + pid, { method: 'PATCH', headers: H, body: JSON.stringify({ business_name: 'Lanzo Plumbing', hourly_rate_cents: 8500, tax_rate_bps: 825 }) });

  // 1. Online: app loads, service worker installs, settings saved on the phone
  await p.goto(B + '/new'); await p.waitForSelector('#note');
  await p.waitForFunction(() => navigator.serviceWorker.getRegistration('/').then(r => !!r && !!r.active), null, { timeout: 20000 }).catch(() => {});
  await p.goto(B + '/new'); // reload so the page is controlled by the worker
  await p.waitForFunction(() => !!navigator.serviceWorker.controller, null, { timeout: 20000 }).catch(() => {});
  ok(await p.evaluate(() => !!navigator.serviceWorker.controller), 'service worker controls the page');
  await p.goto(B + '/offline'); await p.waitForSelector('text=Waiting to upload');
  await p.waitForTimeout(800);
  ok(await p.evaluate(async () => (await caches.keys()).length > 0 && !!(await (await caches.open((await caches.keys())[0])).match('/offline'))), 'offline page cached');
  await p.waitForTimeout(1500);
  const snapOk = (await idbInfo(p)).settings;
  console.log('SNAP', await p.evaluate(() => new Promise((res) => { const r = indexedDB.open('voicebill-offline'); r.onsuccess = () => { const t = r.result.transaction('kv').objectStore('kv').get('snapshot'); t.onsuccess = () => res(JSON.stringify(t.result)); }; })));
  ok(snapOk, 'rate, tax and user saved on phone');

  // 2. Go offline: open the app from the home screen, offline page appears
  await ctx.setOffline(true);
  await p.goto(B + '/new');
  ok(await p.isVisible('text=Invoice without internet'), 'offline: /new shows the offline voice screen');
  await p.waitForSelector('text=Waiting to upload');
  await p.fill('#offlineNote', `Replaced water heater for ${DANA}. 3 hours labor at $85, 40-gallon heater $450, $40 disposal fee.`);
  await p.click('button:has-text("Make invoice")');
  await p.waitForSelector('text=Save on this phone', { timeout: 10000 });
  const inputs = await p.evaluate(() => [...document.querySelectorAll('input')].map(i => i.value));
  ok(inputs.includes('Labor'), 'review shows Labor line');
  ok(inputs.includes(DANA), 'customer name read from note: ' + DANA + ' ' + (inputs.includes('Labor') ? '' : '(Labor line?)'));
  await p.click('button:has-text("Save on this phone")');
  await p.waitForSelector('text=Saved on this phone', { timeout: 10000 });
  await p.waitForSelector('text=Waiting to upload: 1', { timeout: 8000 }).catch(() => {}); ok(await p.isVisible('text=Waiting to upload: 1'), 'draft waiting on phone (1)'); ok(await p.isVisible('text=Offline'), 'offline status shown');
  ok((await dbInv(DANA)).length === 0, 'not uploaded while offline');

  // 3. Back online: uploads automatically
  await ctx.setOffline(false);
  await p.waitForFunction(() => document.body.innerText.includes('uploaded'), null, { timeout: 20000 }).catch(() => {});
  await p.waitForTimeout(1500);
  const rows = await dbInv(DANA);
  ok(rows.length === 1, 'draft uploaded when back online');
  console.log('DBROW', JSON.stringify(rows));
  ok(rows[0] && rows[0].total_cents === 80646, 'total is $806.46 (3h x $85 + $450 + $40 + 8.25% tax)');
  ok(await p.isVisible('text=Waiting to upload: 0'), 'queue empty after upload');

  // 4. Dropped connection while on New invoice: fallback draft, then save to phone
  await p.goto(B + '/new'); await p.waitForSelector('#note');
  await ctx.setOffline(true);
  await p.fill('#note', `Fixed the leaking faucet for ${ANA}. 1 hour at $85, faucet cartridge $35.`);
  await p.click('button:has-text("Make invoice")');
  await p.waitForSelector('text=No connection: this draft was read', { timeout: 10000 }).catch(() => {});
  ok(await p.isVisible('text=No connection: this draft was read'), 'New invoice falls back to offline reading');
  await p.click('button:has-text("Save invoice")');
  await p.waitForURL('**/offline', { timeout: 10000 }).catch(() => {});
  ok(p.url().endsWith('/offline'), 'saved offline goes to the offline screen');
  ok((await dbInv(ANA)).length === 0, ANA + ' not uploaded while offline');
  await ctx.setOffline(false);
  await p.waitForTimeout(3000);
  await p.reload(); await p.waitForSelector('text=Waiting to upload');
  await p.waitForTimeout(1000);
  ok((await dbInv(ANA)).length === 1, ANA + ' uploaded after reconnect');
  const ana = (await dbInv(ANA))[0];
  ok(ana && ana.total_cents === Math.round((8500 + 3500) * 1.0825), 'Ana total $130.31 (1h $85 + $35 + 8.25% tax)');

  ok(errs.length === 0, 'no page errors ' + errs.join('; '));
  await p.screenshot({ path: D + '/navshots/offline-final.png' });
  console.log('TOTAL', res.filter(Boolean).length, '/', res.length);
  await b.close();
})().catch(e => { console.error('ERR', e.message); process.exit(1); });
