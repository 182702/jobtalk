const { chromium } = require('/opt/node-tools/node_modules/playwright'); const fs = require('fs');
const { assertSandbox } = require('./guard.cjs'); assertSandbox(process.env.VBP_APP || 'http://localhost:3123');
const D = process.env.VBP_SANDBOX_DIR; const B = process.env.VBP_APP || 'http://localhost:3123';
const API = fs.readFileSync(D + '/api_url.txt', 'utf8').trim(), KEY = fs.readFileSync(D + '/svc_key.txt', 'utf8').trim();
const H = { apikey: KEY, Authorization: 'Bearer ' + KEY, 'Content-Type': 'application/json' };
const res = []; const ok = (c, m) => { res.push(!!c); console.log((c ? 'PASS ' : 'FAIL ') + m); };
const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);
const rnd = () => Math.random().toString(36).replace(/[^a-z]/g, '').slice(0, 6);
const NAME = 'Trust ' + cap(rnd());
const TWO = 'Customer Two ' + cap(rnd());
const invoices = async (name) => (await (await fetch(API + '/rest/v1/invoices?select=id&customer_name=eq.' + encodeURIComponent(name), { headers: H })).json());
const profileId = async (email) => { for (let i = 0; i < 30; i++) { const r = await (await fetch(API + '/rest/v1/profiles?select=id&email=eq.' + encodeURIComponent(email), { headers: H })).json(); if (r[0]) return r[0].id; await new Promise(res => setTimeout(res, 500)); } throw new Error('no profile'); };
const signup = async (p, email) => { await p.goto(B + '/signup'); await p.fill('#email', email); await p.fill('#password', 'password123'); await p.click('button[type=submit]'); await p.waitForURL('**/start'); };
const setConfirmed = (p, userId, at) => p.evaluate(({ userId, at }) => new Promise((resolve, reject) => {
  const r = indexedDB.open('voicebill-offline'); r.onsuccess = () => { const d = r.result; const tx = d.transaction('kv', 'readwrite'); tx.objectStore('kv').put({ userId, at }, 'status:confirmed'); tx.oncomplete = () => resolve(true); tx.onerror = () => reject(tx.error); };
  r.onerror = () => reject(r.error);
}), { userId, at });
const queueCount = (p) => p.evaluate(() => new Promise((resolve) => { const r = indexedDB.open('voicebill-offline'); r.onsuccess = () => { const tx = r.result.transaction('queue', 'readonly'); const q = tx.objectStore('queue').count(); tx.oncomplete = () => resolve(q.result); }; }));

(async () => {
  const b = await chromium.launch();
  const ctx = await b.newContext({ viewport: { width: 393, height: 852 }, serviceWorkers: 'allow' });
  const p = await ctx.newPage(); const errs = []; p.on('pageerror', e => errs.push(e.message));
  const email = 'trust' + Date.now() + '@example.com';
  await signup(p, email); const id = await profileId(email);
  await fetch(API + '/rest/v1/profiles?id=eq.' + id, { method: 'PATCH', headers: H, body: JSON.stringify({ business_name: 'Trust Co', hourly_rate_cents: 8500, tax_rate_bps: 0 }) });
  await p.goto(B + '/new'); await p.waitForSelector('#note'); await p.waitForTimeout(3000);

  // Offline draft for a customer name
  await ctx.setOffline(true);
  await p.goto(B + '/new'); await p.waitForSelector('#offlineNote');
  await p.fill('#offlineNote', `Fixed the pipe for ${NAME}. 1 hour at $85, fitting $12.`);
  await p.click('button:has-text("Make invoice")'); await p.waitForSelector('button:has-text("Save on this phone")');
  await p.click('button:has-text("Save on this phone")'); await p.waitForSelector('text=Waiting to upload: 1');

  // Trust expires while still offline: the last online check was 13 hours ago.
  // (Going online here would upload the draft, so the change is written on the offline page.)
  await setConfirmed(p, id, new Date(Date.now() - 13 * 3600 * 1000).toISOString());
  await p.goto(B + '/offline'); await p.waitForTimeout(2500);
  let text = await p.evaluate(() => document.body.innerText);
  ok(!text.includes(NAME), 'untrusted offline session: draft customer name is hidden');
  ok(text.includes("hasn't checked your sign-in"), 'untrusted offline session: explains why names are hidden');
  ok((await queueCount(p)) === 1, 'untrusted offline session: the waiting invoice is preserved on the phone');
  ok(text.includes('Waiting to upload: 1'), 'untrusted offline session: waiting count is still shown');

  // Still usable offline: a new draft can be saved (rates were kept)
  await p.fill('#offlineNote', 'Second job for ' + TWO + '. 1 hour at $85.');
  await p.click('button:has-text("Make invoice")'); await p.waitForSelector('button:has-text("Save on this phone")', { timeout: 8000 });
  await p.click('button:has-text("Save on this phone")'); await p.waitForSelector('text=Waiting to upload: 2', { timeout: 8000 });
  ok(true, 'untrusted offline session: a new invoice can still be made and saved on the phone');

  // Back online: names return, both invoices upload once
  await ctx.setOffline(false);
  await p.goto(B + '/offline'); await p.waitForTimeout(6000);
  text = await p.evaluate(() => document.body.innerText);
  ok((await invoices(NAME)).length === 1, 'online again: the first invoice uploaded exactly once');
  ok((await invoices(TWO)).length === 1, 'online again: the second invoice uploaded exactly once');
  ok((await queueCount(p)) === 0, 'online again: nothing left waiting');
  ok(errs.length === 0, 'no page errors ' + errs.join(' ; '));
  console.log('TOTAL', res.filter(Boolean).length, '/', res.length);
  await b.close();
})().catch(e => { console.error('ERR', e.message); process.exit(1); });
