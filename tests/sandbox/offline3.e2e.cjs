const { chromium } = require('/opt/node-tools/node_modules/playwright'); const fs = require('fs');
const { assertSandbox } = require('./guard.cjs'); assertSandbox(process.env.VBP_APP || 'http://localhost:3123');
const D = process.env.VBP_SANDBOX_DIR; const B = process.env.VBP_APP || 'http://localhost:3123';
const API = fs.readFileSync(D + '/api_url.txt', 'utf8').trim(), KEY = fs.readFileSync(D + '/svc_key.txt', 'utf8').trim();
const H = { apikey: KEY, Authorization: 'Bearer ' + KEY, 'Content-Type': 'application/json' };
const res = []; const ok = (c, m) => { res.push(!!c); console.log((c ? 'PASS ' : 'FAIL ') + m); };
const rnd = () => Math.random().toString(36).replace(/[^a-z]/g, '').slice(0, 6);
const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);
const ANA = 'Ana ' + cap(rnd());
const invoices = async (name) => (await (await fetch(API + '/rest/v1/invoices?select=id,customer_name,user_id,client_request_id&customer_name=eq.' + encodeURIComponent(name), { headers: H })).json());
const profileId = async (email) => { for (let i = 0; i < 30; i++) { const r = await (await fetch(API + '/rest/v1/profiles?select=id&email=eq.' + encodeURIComponent(email), { headers: H })).json(); if (r[0]) return r[0].id; await new Promise(res => setTimeout(res, 500)); } throw new Error('no profile for ' + email); };
const TIMINGS = [];
const until = async (label, fn, ms = 20000, step = 150) => {
  const t0 = Date.now(); let last = null;
  while (Date.now() - t0 < ms) { last = await fn(); if (last) break; await new Promise(r => setTimeout(r, step)); }
  const took = Date.now() - t0; TIMINGS.push(label + ' ' + took + 'ms ' + (last ? 'met' : 'TIMEOUT'));
  return { ok: !!last, value: last, ms: took };
};
const idbInfo = (p) => p.evaluate(() => new Promise((resolve) => {
  const r = indexedDB.open('voicebill-offline');
  r.onsuccess = () => { const d = r.result; const tx = d.transaction(['queue', 'kv'], 'readonly'); const q = tx.objectStore('queue').getAll(); const kv = tx.objectStore('kv').get('settings');
    tx.oncomplete = () => resolve({ queue: q.result.length, settings: !!kv.result }); };
  r.onerror = () => resolve({ queue: -1, settings: false });
}));
const signup = async (p, email) => { await p.goto(B + '/signup'); await p.fill('#email', email); await p.fill('#password', 'password123'); await p.click('button[type=submit]'); await p.waitForURL('**/start'); };
const login = async (p, email) => { await p.goto(B + '/login'); await p.fill('#email', email); await p.fill('#password', 'password123'); await p.click('button[type=submit]'); await p.waitForURL(/\/(start|invoices|new)/, { timeout: 15000 }); };
const patch = (id, body) => fetch(API + '/rest/v1/profiles?id=eq.' + id, { method: 'PATCH', headers: H, body: JSON.stringify(body) });

(async () => {
  const b = await chromium.launch();
  const ctx = await b.newContext({ viewport: { width: 393, height: 852 }, serviceWorkers: 'allow' });
  const p = await ctx.newPage(); const errs = []; p.on('pageerror', e => errs.push(e.message));
  p.on('dialog', d => d.accept());
  const emailA = 'acct3a' + Date.now() + '@example.com', emailB = 'acct3b' + Date.now() + '@example.com';

  // ---- Account A: online set-up, then a waiting invoice offline ----
  await signup(p, emailA); const idA = await profileId(emailA);
  await patch(idA, { business_name: 'Lanzo Plumbing', hourly_rate_cents: 8500, tax_rate_bps: 825 });
  await p.goto(B + '/new'); await p.waitForSelector('#note');
  const aSaved = await until('A-rates-on-phone', async () => (await idbInfo(p)).settings === true);
  ok(aSaved.ok, 'A: rates and customers saved on phone while online');
  // Gate: the offline page must be stored before the phone goes offline (the app's own 'Offline ready' state).
  const aReady = await until('A-offline-ready', async () => (await p.evaluate(() => new Promise((resolve) => {
    const r = indexedDB.open('voicebill-offline');
    r.onsuccess = () => { const tx = r.result.transaction(['kv'], 'readonly'); const g = tx.objectStore('kv').get('status:offlineReady'); tx.oncomplete = () => resolve(!!g.result); };
    r.onerror = () => resolve(false);
  }))) === true, 60000);
  ok(aReady.ok, 'A: offline page stored on phone before going offline');
  await ctx.setOffline(true);
  await p.goto(B + '/new'); await p.waitForSelector('#offlineNote');
  await p.fill('#offlineNote', `Fixed the tap for ${ANA}. 1 hour at $85, washer $20.`);
  await p.click('button:has-text("Make invoice")'); await p.waitForSelector('button:has-text("Save on this phone")');
  await p.click('button:has-text("Save on this phone")'); await p.waitForSelector('text=Waiting to upload: 1');
  await ctx.setOffline(false);

  // ---- Item 1: session ends (not via the Log out button): the phone must drop rates and customers ----
  await ctx.clearCookies();
  await p.goto(B + '/offline');
  await until('signed-out-settings-removed', async () => (await idbInfo(p)).settings === false);
  await until('signed-out-screen-ready', async () => (await p.evaluate(() => document.body.innerText)).includes('Sign in to see them'));
  const afterEnd = await idbInfo(p);
  ok(afterEnd.settings === false, 'signed out (server says no one is signed in): rates and customers removed from phone');
  ok(afterEnd.queue === 1, 'signed out: waiting invoice is kept, not deleted');
  const bodyNoNames = await p.evaluate(() => document.body.innerText);
  ok(!bodyNoNames.includes(ANA), 'signed out: the waiting invoice name is not shown');
  ok(bodyNoNames.includes('Sign in to see them'), 'signed out: waiting invoices are counted, with a sign-in prompt');
  ok((await invoices(ANA)).length === 0, 'signed out: nothing uploaded');

  // ---- Item 2: account B signs in on the same phone ----
  await signup(p, emailB); const idB = await profileId(emailB);
  await patch(idB, { business_name: 'Other Co', hourly_rate_cents: 6000, tax_rate_bps: 0 });
  await p.goto(B + '/offline');
  await until('B-screen-ready', async () => (await p.evaluate(() => document.body.innerText)).includes('from another account'));
  const bodyB = await p.evaluate(() => document.body.innerText);
  ok(!bodyB.includes(ANA), 'account B: account A\'s invoice name is NOT shown');
  ok(bodyB.includes('from another account'), 'account B: shows only a count of another account\'s waiting invoice');
  ok((await invoices(ANA)).length === 0, 'account B: A\'s invoice not uploaded');
  const bRates = await until('B-rates-on-phone', async () => (await idbInfo(p)).settings === true);
  ok(bRates.ok, 'account B: its own rates are on the phone');

  // ---- Item 3 (server): the same request key always gives the same invoice ----
  const key = '6f1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d';
  const payload = { customer_name: 'Key Test ' + rnd(), customer_email: '', issued_on: '2026-12-13', notes: '', original_note: 'key test', tax_rate_bps: 0, language: 'en', items: [{ description: 'Labor', quantity: 1, rate_cents: 100 }], client_request_id: key };
  const posts = await p.evaluate(async (body) => { const out = []; for (let i = 0; i < 3; i++) { const r = await fetch('/api/invoices', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }); out.push([r.status, (await r.json()).id]); } return out; }, payload);
  ok(posts.every(x => x[0] === 200 && x[1] === posts[0][1]), 'same request key sent 3 times returns the same invoice id (' + JSON.stringify(posts.map(x => x[0])) + ')');
  ok((await invoices(payload.customer_name)).length === 1, 'exactly one invoice row for that key');

  // ---- Speech: browser without speech recognition ----
  const noSpeech = await b.newContext({ viewport: { width: 393, height: 852 } });
  await noSpeech.addInitScript(() => { try { Object.defineProperty(window, 'SpeechRecognition', { value: undefined, configurable: true }); Object.defineProperty(window, 'webkitSpeechRecognition', { value: undefined, configurable: true }); } catch (e) {} });
  const pn = await noSpeech.newPage(); const errN = []; pn.on('pageerror', e => errN.push(e.message));
  await pn.goto(B + '/offline'); await pn.waitForSelector('#offlineNote'); await pn.waitForLoadState('networkidle');
  ok(errN.length === 0, 'no speech support: the offline screen loads without page errors');
  ok(!(await pn.isVisible('button:has-text("Speak")')) && !(await pn.isVisible('button:has-text("Hablar")')), 'no speech support: Speak button is hidden');
  await pn.fill('#offlineNote', 'Fixed the tap for Typed Customer. 1 hour at $85.');
  await pn.click('button:has-text("Make invoice")'); await pn.waitForSelector('button:has-text("Save on this phone")', { timeout: 8000 }).catch(() => {});
  ok(await pn.isVisible('text=Open VoiceBill Pro once while online first') && (await pn.inputValue('#offlineNote')).includes('Typed Customer'), 'no speech support: typed note is kept; asks for online setup (no rates on this new phone)');
  await noSpeech.close();

  // ---- Speech: browser whose speech API throws everywhere ----
  const broken = await b.newContext({ viewport: { width: 393, height: 852 } });
  await broken.addInitScript(() => {
    class Broken { constructor() { throw new Error('speech unavailable'); } static available() { return Promise.reject(new Error('no')); } }
    Object.defineProperty(window, 'SpeechRecognition', { value: Broken, configurable: true });
  });
  const pb = await broken.newPage(); const errB = []; pb.on('pageerror', e => errB.push(e.message));
  await pb.goto(B + '/offline'); await pb.waitForSelector('#offlineNote'); await pb.waitForLoadState('networkidle');
  ok(errB.length === 0, 'broken speech API: the offline screen loads without page errors');
  const speak = pb.locator('button:has-text("Speak"), button:has-text("Hablar")').first();
  if (await speak.isVisible().catch(() => false)) {
    await speak.click();
    await until('broken-speech-message', async () => (await pb.innerText('body')).includes("The mic isn't available here"));
    ok((await pb.innerText('body')).includes("The mic isn't available here"), 'broken speech API: tapping Speak shows a clear message');
  } else {
    ok(true, 'broken speech API: Speak hidden, typing still available');
  }
  await pb.fill('#offlineNote', 'Typed after speech failed. 1 hour at $85.');
  ok(await pb.inputValue('#offlineNote').then(v => v.includes('Typed after')), 'broken speech API: text can still be typed');
  ok(errB.length === 0, 'broken speech API: no page errors after tapping Speak (' + errB.join(' ; ') + ')');
  await broken.close();

  ok(errs.length === 0, 'account flow: no page errors ' + errs.join(' ; '));
  console.log('TIMINGS ' + TIMINGS.join(' | '));
  console.log('TOTAL', res.filter(Boolean).length, '/', res.length);
  await b.close();
})().catch(e => { console.error('ERR', e.message); process.exit(1); });
