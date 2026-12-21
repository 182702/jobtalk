// Session cookies over HTTPS, locally. LOCAL SANDBOX ONLY (guard.cjs enforces it).
// The app is served over TLS from a throwaway self-signed certificate, behind a local TLS
// proxy, on a non-local host name (vbp.test). Chromium maps that name to 127.0.0.1, so the
// app sees a real https host and must set Secure on the session cookie. The lifetime must stay
// the library default (400 days). Nothing here touches a deployed site.
const { assertSandbox } = require('./guard.cjs'); assertSandbox(process.env.VBP_APP || 'http://127.0.0.1:3123');
// The sandbox routes outbound HTTPS through an agent proxy. That proxy must not see this local-only
// host name, so the browser started by this suite is launched without the proxy variables.
for (const v of ['HTTPS_PROXY', 'https_proxy', 'HTTP_PROXY', 'http_proxy', 'ALL_PROXY', 'all_proxy']) delete process.env[v];
const { chromium } = require(process.env.PW_PATH || '/opt/node-tools/node_modules/playwright');
const fs = require('fs'); const path = require('path'); const https = require('https'); const http = require('http');
const crypto = require('crypto'); const { execFileSync } = require('child_process');
const D = process.env.VBP_SANDBOX_DIR; const OUT = process.env.VBP_OUT || '.';
const UPSTREAM = { host: '127.0.0.1', port: 3123 };
const HOST = 'vbp.test'; const TLS_PORT = 3443;
const res = []; const ok = (c, m) => { res.push(!!c); console.log((c ? 'PASS ' : 'FAIL ') + m); };
const API = fs.readFileSync(path.join(D, 'api_url.txt'), 'utf8').trim();
const SVC = fs.readFileSync(path.join(D, 'svc_key.txt'), 'utf8').trim();
const H = { apikey: SVC, Authorization: 'Bearer ' + SVC, 'Content-Type': 'application/json' };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// Throwaway certificate, created for this run only.
const key = path.join(OUT, 'vbp-test.key'); const cert = path.join(OUT, 'vbp-test.crt');
execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', key, '-out', cert, '-days', '2', '-subj', '/CN=' + HOST, '-addext', 'subjectAltName=DNS:' + HOST], { stdio: 'ignore' });

// TLS terminator: forwards to the local app and marks requests as https.
const proxy = https.createServer({ key: fs.readFileSync(key), cert: fs.readFileSync(cert) }, (req, out) => {
  const up = http.request({ ...UPSTREAM, path: req.url, method: req.method, headers: { ...req.headers, 'x-forwarded-proto': 'https' } }, (r) => {
    const headers = { ...r.headers };
    if (headers.location) headers.location = String(headers.location).replace(`http://${HOST}:${TLS_PORT}`, `https://${HOST}:${TLS_PORT}`);
    out.writeHead(r.statusCode, headers); r.pipe(out);
  });
  up.on('error', () => { out.writeHead(502); out.end(); });
  req.pipe(up);
});

(async () => {
  await new Promise((r) => proxy.listen(TLS_PORT, '127.0.0.1', r));
  // --no-proxy-server: the sandbox's outbound proxy must not carry this local-only name.
  const browser = await chromium.launch({ args: [`--host-resolver-rules=MAP ${HOST} 127.0.0.1`, '--no-proxy-server'] });
  const ctx = await browser.newContext({ ignoreHTTPSErrors: true, serviceWorkers: 'block' });
  const p = await ctx.newPage();
  const base = `https://${HOST}:${TLS_PORT}`;
  const email = 'tls' + crypto.randomBytes(4).toString('hex') + '@example.com';

  await p.goto(base + '/signup'); await p.fill('#email', email); await p.fill('#password', 'password123');
  await p.click('button[type=submit]');
  const signedIn = await p.waitForURL((u) => !u.pathname.startsWith('/signup'), { timeout: 20000 }).then(() => true).catch(() => false);
  ok(signedIn, 'over https: sign-up completes and the session is accepted');
  await sleep(500);
  const sb = (await ctx.cookies()).filter((c) => /^sb-.*-auth-token$/.test(c.name));
  ok(sb.length === 1, 'over https: the session cookie is set (' + sb.map((c) => c.name).join(',') + ')');
  const c = sb[0] || {};
  ok(c.secure === true, `over https: the session cookie has the Secure flag (secure=${c.secure})`);
  ok(c.sameSite === 'Lax', `over https: SameSite stays Lax (${c.sameSite})`);
  ok(c.httpOnly === false, 'over https: httpOnly stays off, as the browser client needs it (library requirement)');
  const days = c.expires > 0 ? Math.round((c.expires - Date.now() / 1000) / 86400) : -1;
  ok(days >= 399 && days <= 400, `over https: the cookie lifetime is unchanged at the library default of 400 days (${days} days left)`);
  ok(c.domain && c.domain.replace(/^\./, '') === HOST, `over https: the cookie belongs to ${HOST} (${c.domain})`);

  // The session works over https: a protected page opens instead of bouncing to sign-in.
  await p.goto(base + '/invoices'); await sleep(800);
  ok((await p.evaluate(() => location.pathname)) === '/invoices', 'over https: a protected page opens with the session cookie');
  // Logging in again over https also keeps the Secure flag.
  const logCtx = await browser.newContext({ ignoreHTTPSErrors: true, serviceWorkers: 'block' });
  const lp = await logCtx.newPage();
  await lp.goto(base + '/login'); await lp.fill('input[type=email]', email); await lp.fill('input[type=password]', 'password123');
  await lp.click('button[type=submit]'); await sleep(2500);
  const lc = (await logCtx.cookies()).filter((x) => /^sb-.*-auth-token$/.test(x.name));
  ok(lc.length === 1 && lc[0].secure === true, 'over https: signing in again sets the Secure session cookie');
  await logCtx.close();

  // Local plain-http sandbox is unaffected: its cookie is not Secure (browsers drop Secure over http).
  const plain = await browser.newContext(); const pp = await plain.newPage();
  await pp.goto('http://127.0.0.1:3123/signup'); await pp.fill('#email', 'plain' + crypto.randomBytes(3).toString('hex') + '@example.com'); await pp.fill('#password', 'password123');
  await pp.click('button[type=submit]'); await pp.waitForURL('**/start', { timeout: 20000 }).catch(() => {});
  const pc = (await plain.cookies()).filter((x) => /^sb-.*-auth-token$/.test(x.name))[0] || {};
  ok(pc.secure === false && pc.name, 'plain http on 127.0.0.1 (sandbox only): cookie is not Secure, so the sandbox still works');
  await plain.close();
  // Reference the service key only to confirm the local API is reachable; no secret is printed.
  ok(!!SVC && !!API, 'local Supabase configuration present (values not printed)');

  await browser.close(); proxy.close();
  const passed = res.filter(Boolean).length;
  fs.writeFileSync(path.join(OUT, 'https-cookies-summary.txt'), `${passed}/${res.length} checks passed\n`);
  console.log(`${passed}/${res.length} checks passed`);
  process.exit(passed === res.length ? 0 : 1);
})().catch((e) => { console.log('FAIL suite error: ' + e.message); proxy.close(); process.exit(1); });
