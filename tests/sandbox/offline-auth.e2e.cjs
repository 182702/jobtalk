// Offline authentication behaviour, run ONLY against the local sandbox.
// Covers: authentication outage (cached rates and a waiting invoice kept, nothing uploaded),
// reconnection with exactly one upload, expired or invalid session (rates removed, waiting
// invoice kept), account switching on the same phone (no upload under the wrong account),
// signing back in (the waiting invoice uploads once, under its own account), and normal logout.
const { chromium } = require('/opt/node-tools/node_modules/playwright'); const fs = require('fs');
const { execSync } = require('child_process');
const { assertSandbox } = require('./guard.cjs'); assertSandbox(process.env.VBP_APP || 'http://127.0.0.1:3123');
const D = process.env.VBP_SANDBOX_DIR; const B = process.env.VBP_APP || 'http://127.0.0.1:3123';
const API = fs.readFileSync(D + '/api_url.txt', 'utf8').trim(), KEY = fs.readFileSync(D + '/svc_key.txt', 'utf8').trim();
const H = { apikey: KEY, Authorization: 'Bearer ' + KEY, 'Content-Type': 'application/json' };
const res = []; const ok = (c, m) => { res.push(!!c); console.log((c ? 'PASS ' : 'FAIL ') + m); };
const rnd = () => Math.random().toString(36).replace(/[^a-z]/g, '').slice(0, 6);
const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);
const CUST_1 = 'Ana ' + cap(rnd()), CUST_2 = 'Ben ' + cap(rnd());
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const TIMINGS = [];
const until = async (label, fn, ms = 20000, step = 150) => {
  const t0 = Date.now(); let last = null;
  while (Date.now() - t0 < ms) { last = await fn(); if (last) break; await sleep(step); }
  TIMINGS.push(label + ' ' + (Date.now() - t0) + 'ms ' + (last ? 'met' : 'TIMEOUT'));
  return !!last;
};
const docker = (cmd) => execSync('docker ' + cmd, { stdio: ['ignore', 'pipe', 'pipe'] }).toString().trim();
const authUp = () => { try { return docker('inspect -f "{{.State.Health.Status}}" supabase_auth_jobtalk') === 'healthy'; } catch { return false; } };
const stopAuth = () => docker('stop supabase_auth_jobtalk');
const startAuth = async () => { docker('start supabase_auth_jobtalk'); await until('auth-healthy', async () => authUp(), 60000, 500); };
// Phone storage: queue length and an opaque fingerprint of the saved rates (settings are encrypted).
const idbInfo = (p) => p.evaluate(() => new Promise((resolve) => {
  const r = indexedDB.open('voicebill-offline');
  r.onsuccess = () => { const d = r.result; const tx = d.transaction(['queue', 'kv'], 'readonly'); const q = tx.objectStore('queue').getAll(); const kv = tx.objectStore('kv').get('settings');
    tx.oncomplete = () => resolve({ queue: q.result.length, settings: !!kv.result, sig: kv.result ? JSON.stringify(kv.result).slice(0, 200) : null }); };
  r.onerror = () => resolve({ queue: -1, settings: false, sig: null });
}));
const offlineReady = (p) => p.evaluate(() => new Promise((resolve) => {
  const r = indexedDB.open('voicebill-offline');
  r.onsuccess = () => { const tx = r.result.transaction(['kv'], 'readonly'); const g = tx.objectStore('kv').get('status:offlineReady'); tx.oncomplete = () => resolve(!!g.result); };
  r.onerror = () => resolve(false);
}));
const invoicesNamed = async (name) => (await (await fetch(API + '/rest/v1/invoices?select=id,customer_name,user_id&customer_name=eq.' + encodeURIComponent(name), { headers: H })).json());
const profileId = async (email) => { for (let i = 0; i < 30; i++) { const r = await (await fetch(API + '/rest/v1/profiles?select=id&email=eq.' + encodeURIComponent(email), { headers: H })).json(); if (r[0]) return r[0].id; await sleep(500); } throw new Error('no profile for ' + email); };
const patch = (id, body) => fetch(API + '/rest/v1/profiles?id=eq.' + id, { method: 'PATCH', headers: H, body: JSON.stringify(body) });
const signup = async (p, email) => { await p.goto(B + '/signup'); await p.fill('#email', email); await p.fill('#password', 'password123'); await p.click('button[type=submit]'); await p.waitForURL('**/start'); };
const login = async (p, email) => { await p.goto(B + '/login'); await p.fill('#email', email); await p.fill('#password', 'password123'); await p.click('button[type=submit]'); await p.waitForURL(/\/(start|invoices|new)/, { timeout: 15000 }); };
// Save one invoice on the phone while offline (the same steps the offline suites use), then go back online.
const saveOnPhone = async (ctx, p, customer, expectQueue, { stayOffline = false } = {}) => {
  await ctx.setOffline(true);
  await p.goto(B + '/new'); await p.waitForSelector('#offlineNote');
  await p.fill('#offlineNote', `Fixed the tap for ${customer}. 1 hour at $85, washer $20.`);
  await p.click('button:has-text("Make invoice")'); await p.waitForSelector('button:has-text("Save on this phone")');
  await p.click('button:has-text("Save on this phone")');
  const saved = await until('saved-' + customer, async () => (await idbInfo(p)).queue === expectQueue, 15000);
  if (!stayOffline) await ctx.setOffline(false);
  return saved;
};

(async () => {
  const emailA = 'autha' + Date.now() + '@example.com', emailB = 'authb' + Date.now() + '@example.com';
  const b = await chromium.launch();
  const ctx = await b.newContext({ viewport: { width: 393, height: 852 }, serviceWorkers: 'allow' });
  const p = await ctx.newPage(); const errs = []; p.on('pageerror', e => errs.push(e.message));
  p.on('dialog', d => d.accept());
  let invoicePosts = 0; p.on('request', r => { if (r.method() === 'POST' && r.url().includes('/api/invoices')) invoicePosts++; });

  try {
    // ---- Setup: account A, rates saved on phone, offline page ready ----
    await signup(p, emailA); const idA = await profileId(emailA);
    await patch(idA, { business_name: 'Lanzo Plumbing', hourly_rate_cents: 8500, tax_rate_bps: 825 });
    await p.goto(B + '/new'); await p.waitForSelector('#note');
    ok(await until('A-settings', async () => (await idbInfo(p)).settings), 'A: rates and customers saved on phone while online');
    ok(await until('A-offline-ready', async () => offlineReady(p), 60000), 'A: offline page stored before testing outages');

    // ---- 1. Authentication outage while signed in, with one invoice waiting on the phone ----
    ok(await saveOnPhone(ctx, p, CUST_1, 1, { stayOffline: true }), 'A: one invoice saved on phone while offline (queue 1)');
    stopAuth();
    await ctx.setOffline(false); // network back, Auth still down: the app can reach the server but sign-in cannot be checked
    try {
      const status = await p.evaluate(async () => (await fetch('/api/offline-check', { method: 'POST' })).status);
      ok(status === 503, 'outage: /api/offline-check answers 503 (not 401) while Auth is down, got ' + status);
      await p.goto(B + '/offline'); await sleep(1500);
      const during = await idbInfo(p);
      ok(during.settings === true, 'outage: rates and customers are kept on the phone');
      ok(during.queue === 1, 'outage: the waiting invoice is kept (queue 1)');
      const before = invoicePosts;
      await sleep(2500);
      ok(invoicePosts === before, 'outage: nothing is uploaded while Auth is down');
    } finally { await startAuth(); }

    // ---- 2. Reconnection: the waiting invoice uploads exactly once ----
    await p.goto(B + '/offline');
    ok(await until('reconnect-sync', async () => (await idbInfo(p)).queue === 0, 30000), 'reconnect: waiting invoice syncs after Auth recovers');
    const rows1 = await invoicesNamed(CUST_1);
    ok(rows1.length === 1 && rows1[0].user_id === idA, 'reconnect: exactly one server invoice for it, owned by account A (rows ' + rows1.length + ')');

    // ---- 3. Expired or invalid session: rates removed, waiting invoice kept ----
    // The second invoice is saved while still offline, so it is not uploaded before the session test.
    const aSig = (await idbInfo(p)).sig;
    ok(await saveOnPhone(ctx, p, CUST_2, 1, { stayOffline: true }), 'A: second invoice saved on phone while offline (queue 1)');
    const cookies = await ctx.cookies(B);
    const badCookies = cookies.map(c => ({ ...c, value: c.name.includes('auth-token') ? 'expired-invalid-session' : c.value }));
    await ctx.clearCookies(); await ctx.addCookies(badCookies);
    await ctx.setOffline(false);
    const bad = await p.evaluate(async () => (await fetch('/api/offline-check', { method: 'POST' })).status);
    ok(bad === 401, 'expired session: /api/offline-check answers 401, got ' + bad);
    await p.goto(B + '/offline');
    ok(await until('expired-rates-removed', async () => (await idbInfo(p)).settings === false), 'expired session: rates and customers removed from the phone');
    ok(await until('expired-signin-shown', async () => (await p.evaluate(() => document.body.innerText)).includes('Sign in to see them'), 15000), 'expired session: screen asks to sign in');
    ok((await idbInfo(p)).queue === 1, 'expired session: the waiting invoice is kept on the phone');
    ok((await invoicesNamed(CUST_2)).length === 0, 'expired session: nothing uploaded for the expired session');

    // ---- 4. Account switching on the same phone (no logout): B must not upload A's invoice ----
    await ctx.clearCookies();
    await signup(p, emailB); const idB = await profileId(emailB);
    await patch(idB, { business_name: 'Bee Electric', hourly_rate_cents: 9000, tax_rate_bps: 0 });
    await p.goto(B + '/new'); await p.waitForSelector('#note');
    ok(await until('B-settings-replaced', async () => { const s = await idbInfo(p); return s.settings && s.sig !== aSig; }), 'account switch: phone rates replaced by account B settings');
    await p.goto(B + '/offline'); await sleep(4000);
    ok((await invoicesNamed(CUST_2)).length === 0, 'account switch: A\'s waiting invoice is not uploaded under B');
    ok((await idbInfo(p)).queue === 1, 'account switch: A\'s waiting invoice stays on the phone for A');

    // ---- 5. Account A signs back in: its waiting invoice uploads once, under A ----
    await ctx.clearCookies();
    await login(p, emailA);
    await p.goto(B + '/new'); await p.waitForSelector('#note');
    ok(await until('A-settings-restored', async () => (await idbInfo(p)).settings), 'A signs in again: rates saved on phone');
    await p.goto(B + '/offline');
    ok(await until('A-sync', async () => (await idbInfo(p)).queue === 0, 30000), 'A signs in again: waiting invoice syncs');
    const rows2 = await invoicesNamed(CUST_2);
    ok(rows2.length === 1 && rows2[0].user_id === idA, 'A signs in again: invoice saved once, under account A (rows ' + rows2.length + ')');

    // ---- 6. Normal logout removes rates and customers ----
    await p.goto(B + '/settings'); await p.waitForSelector('button:has-text("Log out")', { timeout: 15000 });
    const logout = p.locator('button:has-text("Log out")').first();
    ok(await logout.count() > 0, 'logout: sign-out control present');
    // Same handling as offline2: the accepted sign-out is fired without waiting for the navigation promise,
    // then the phone's storage is read from a second tab on the same origin.
    logout.click({ timeout: 10000, noWaitAfter: true }).catch(() => {});
    await sleep(4000);
    const p2 = await ctx.newPage(); await p2.goto(B + '/offline');
    ok(await until('logout-clears-settings', async () => (await idbInfo(p2)).settings === false, 15000), 'logout: rates and customers cleared from the phone');
  } catch (e) {
    console.log('ERROR ' + e.message); res.push(false);
  } finally {
    try { await startAuth(); } catch {}
    console.log('TIMINGS ' + TIMINGS.join(' | '));
    if (errs.length) console.log('page errors: ' + errs.length);
    await b.close();
  }
  console.log('\n' + res.filter(Boolean).length + '/' + res.length + ' passed');
  process.exit(res.length && res.every(Boolean) ? 0 : 1);
})();
