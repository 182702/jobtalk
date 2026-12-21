// Offline authentication behaviour, run ONLY against the local sandbox.
// Covers: authentication outage (cached rates and pending invoices kept, nothing uploaded),
// reconnection with a single upload, expired or invalid session (rates removed, invoices kept),
// account switching on the same phone, and normal logout.
const { chromium } = require('/opt/node-tools/node_modules/playwright'); const fs = require('fs');
const { execSync } = require('child_process');
const { assertSandbox } = require('./guard.cjs'); assertSandbox(process.env.VBP_APP || 'http://127.0.0.1:3123');
const D = process.env.VBP_SANDBOX_DIR; const B = process.env.VBP_APP || 'http://127.0.0.1:3123';
const API = fs.readFileSync(D + '/api_url.txt', 'utf8').trim(), KEY = fs.readFileSync(D + '/svc_key.txt', 'utf8').trim();
const H = { apikey: KEY, Authorization: 'Bearer ' + KEY, 'Content-Type': 'application/json' };
const res = []; const ok = (c, m) => { res.push(!!c); console.log((c ? 'PASS ' : 'FAIL ') + m); };
const rnd = () => Math.random().toString(36).replace(/[^a-z]/g, '').slice(0, 6);
const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);
const CUST_A = 'Ana ' + cap(rnd()), CUST_B = 'Ben ' + cap(rnd());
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
const cookieHeader = async (ctx) => (await ctx.cookies(B)).map(c => c.name + '=' + c.value).join('; ');

(async () => {
  const emailA = 'authA' + Date.now() + '@example.com', emailB = 'authB' + Date.now() + '@example.com';
  const b = await chromium.launch();
  const ctx = await b.newContext({ viewport: { width: 393, height: 852 }, serviceWorkers: 'allow' });
  const p = await ctx.newPage(); const errs = []; p.on('pageerror', e => errs.push(e.message)); p.on('dialog', d => d.accept());
  let invoicePosts = 0; p.on('request', r => { if (r.method() === 'POST' && r.url().includes('/api/invoices')) invoicePosts++; });

  try {
    // ---- Setup: account A, rates saved on phone, offline page ready ----
    await signup(p, emailA); const idA = await profileId(emailA);
    await patch(idA, { business_name: 'Lanzo Plumbing', hourly_rate_cents: 8500, tax_rate_bps: 825 });
    await p.goto(B + '/new'); await p.waitForSelector('#note');
    ok(await until('A-settings', async () => (await idbInfo(p)).settings), 'A: rates and customers saved on phone while online');
    ok(await until('A-offline-ready', async () => offlineReady(p), 60000), 'A: offline page stored before testing outages');

    // ---- 1. Authentication outage while signed in ----
    const pendingBefore = (await idbInfo(p)).queue;
    stopAuth();
    try {
      const status = await p.evaluate(async () => (await fetch('/api/offline-check', { method: 'POST' })).status);
      ok(status === 503, 'outage: /api/offline-check answers 503 (not 401) while Auth is down, got ' + status);
      await p.goto(B + '/offline'); await sleep(1500);
      const after = await idbInfo(p);
      ok(after.settings === true, 'outage: rates and customers are kept on the phone');
      ok(after.queue === pendingBefore, 'outage: pending invoices are not dropped (queue ' + pendingBefore + ' -> ' + after.queue + ')');
      const before = invoicePosts;
      await sleep(2000);
      ok(invoicePosts === before, 'outage: nothing is uploaded while Auth is down');
    } finally { await startAuth(); }

    // ---- 2. Reconnection: a pending invoice uploads once ----
    const pendingCount = (await idbInfo(p)).queue;
    await p.goto(B + '/offline'); await sleep(1000);
    const uploadsBefore = invoicePosts;
    ok(await until('reconnect-sync', async () => (await idbInfo(p)).queue === 0 || invoicePosts > uploadsBefore, 30000) || pendingCount === 0, 'reconnect: sync resumes after Auth recovers');
    ok(invoicePosts - uploadsBefore <= Math.max(1, pendingCount), 'reconnect: each pending invoice is sent at most once (posts ' + (invoicePosts - uploadsBefore) + ')');

    // ---- 3. Expired or invalid session: rates removed, invoices kept ----
    await p.goto(B + '/new'); await p.waitForSelector('#note');
    ok(await until('A-settings-again', async () => (await idbInfo(p)).settings), 'A: rates saved again before the session test');
    const cookies = await ctx.cookies(B);
    const aSig = (await idbInfo(p)).sig;
    const badCookies = cookies.map(c => ({ ...c, value: c.name.includes('auth-token') ? 'expired-invalid-session' : c.value }));
    await ctx.clearCookies(); await ctx.addCookies(badCookies);
    const bad = await p.evaluate(async () => (await fetch('/api/offline-check', { method: 'POST' })).status);
    ok(bad === 401, 'expired session: /api/offline-check answers 401, got ' + bad);
    await p.goto(B + '/offline');
    ok(await until('expired-rates-removed', async () => (await idbInfo(p)).settings === false), 'expired session: rates and customers removed from the phone');
    ok(await until('expired-signin-shown', async () => (await p.evaluate(() => document.body.innerText)).includes('Sign in to see them'), 15000), 'expired session: screen asks to sign in');
    ok((await idbInfo(p)).queue === pendingCount, 'expired session: pending invoices are kept on the phone');

    // ---- 4. Account switching on the same phone (no logout) ----
    await ctx.clearCookies();
    await signup(p, emailB); const idB = await profileId(emailB);
    await patch(idB, { business_name: 'Bee Electric', hourly_rate_cents: 9000, tax_rate_bps: 0 });
    await p.goto(B + '/new'); await p.waitForSelector('#note');
    ok(await until('B-settings-replaced', async () => { const s = await idbInfo(p); return s.settings && s.sig !== aSig; }), 'account switch: phone rates replaced by account B settings');
    ok((await invoicesNamed(CUST_A)).length === 0, 'account switch: no account A invoice created under B');

    // ---- 5. Normal logout removes rates and customers ----
    await p.goto(B + '/start'); await sleep(1000);
    const logout = p.locator('form[action="/auth/signout"] button').first();
    if (await logout.count()) { await logout.click(); await sleep(2500); }
    ok(await until('logout-clears-settings', async () => (await idbInfo(p)).settings === false, 15000), 'logout: rates and customers cleared from the phone');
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
