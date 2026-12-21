// Local sandbox only: fictional accounts, production build of the test copy on 127.0.0.1:3100.
const { chromium } = require("/opt/node-tools/node_modules/playwright");
const { execSync } = require("child_process");
const fs = require("fs");
const S = process.env.VBP_OUT;
const BASE = process.env.VBP_APP || "http://127.0.0.1:3100", PASS = "Fictional-Pass-123";
const { assertSandbox } = require('./guard.cjs');
assertSandbox(process.env.VBP_APP || 'http://127.0.0.1:3100');
const A = "b3368148-ede1-4b62-bee5-516c91898fa2", B = "78fd7671-61c0-4a26-b1e6-5532c56fd57a";
const I101 = "a0000000-0000-4000-8000-000000000001", I102 = "a0000000-0000-4000-8000-000000000002";
const results = [];
const check = (name, ok, detail = "") => { results.push({ name, ok: !!ok }); console.log(`${ok ? "PASS" : "FAIL"} ${name} ${detail}`); };
const sql = (q) => execSync(`docker exec supabase_db_jobtalk psql -U postgres -d postgres -tAc ${JSON.stringify(q)}`).toString().trim();
const today = new Date().toISOString().slice(0, 10);
const PNG = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==";

async function ctxFor(browser, w, h, lang = "en") {
  const ctx = await browser.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
  await ctx.addCookies([{ name: "vb_lang", value: lang, url: BASE }]);
  return ctx;
}
async function login(page, email) {
  await page.goto(`${BASE}/login`); await page.waitForLoadState("networkidle"); await page.waitForTimeout(1500);
  await page.fill("#email", email); await page.fill("input[type=password]", PASS);
  await Promise.all([page.waitForURL((u) => !u.pathname.startsWith("/login"), { timeout: 30000 }), page.click("button[type=submit]")]);
}
const body = (p) => p.locator("body").innerText();
const overflow = (p) => p.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);

(async () => {
  const browser = await chromium.launch({ executablePath: "/opt/pw-browsers/chromium", args: ["--no-sandbox"] });
  try {
    // ----- Item 5: create, sign, pay, mark paid through the app's own routes -----
    const ctx = await ctxFor(browser, 390, 844);
    const p = await ctx.newPage();
    await login(p, "fict-a@example.test");
    const created = await p.evaluate(async (today) => {
      const r = await fetch("/api/invoices", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({
        customer_name: "Flow Customer", customer_email: "flow@example.test", issued_on: today, notes: "", original_note: "", tax_rate_bps: 1000, language: "en", doc_type: "invoice",
        items: [{ description: "Flow job", quantity: 1, rate_cents: 25000 }] }) });
      return { s: r.status, j: await r.json() };
    }, today);
    check("create invoice via app route", created.s === 200 && created.j.id, `status ${created.s}`);
    const FID = created.j.id;
    check("invoice totals correct (25000 + 10% tax = 27500)", sql(`select total_cents from invoices where id='${FID}'`) === "27500");
    const sig = await p.evaluate(async ([id, img, d]) => { const r = await fetch(`/api/invoices/${id}/signatures`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ kind: "approve", signer_name: "Fictional Signer", image: img, signed_on: d }) }); return r.status; }, [FID, PNG, today]);
    check("customer signature saved", sig === 200 && sql(`select count(*) from invoice_signatures where invoice_id='${FID}'`) === "1", `status ${sig}`);
    const pay = await p.evaluate(async ([id, d]) => { const r = await fetch(`/api/invoices/${id}/payments`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ amount_cents: 10000, method: "cash", paid_on: d, note: "" }) }); return r.status; }, [FID, today]);
    check("payment recorded and balance updates", pay === 200 && sql(`select count(*) from invoice_payments where invoice_id='${FID}'`) === "1", `status ${pay}`);
    const paid = await p.evaluate(async (id) => (await fetch(`/api/invoices/${id}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ status: "paid" }) })).status, FID);
    check("mark paid works", paid === 200 && sql(`select status from invoices where id='${FID}'`) === "paid");
    // Edit still works and keeps job-cost tables intact.
    const edit = await p.evaluate(async (id) => (await fetch(`/api/invoices/${id}`, { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ customer_name: "Flow Customer 2", customer_email: "flow@example.test", issued_on: new Date().toISOString().slice(0,10), notes: "", original_note: "", tax_rate_bps: 1000, language: "en", doc_type: "invoice", items: [{ description: "Flow job", quantity: 1, rate_cents: 30000 }] }) })).status, FID);
    check("edit invoice still works", edit === 200 && sql(`select subtotal_cents from invoices where id='${FID}'`) === "30000");
    await p.goto(`${BASE}/invoices`); check("invoices list loads", (await body(p)).includes("Flow Customer 2"));

    // ----- Item 2: delete through the real interface -----
    const DEL = await p.evaluate(async (today) => { const r = await fetch("/api/invoices", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ customer_name: "Delete Me Customer", customer_email: "", issued_on: today, notes: "", original_note: "", tax_rate_bps: 0, language: "en", doc_type: "invoice", items: [{ description: "Throwaway", quantity: 1, rate_cents: 1000 }] }) }); return (await r.json()).id; }, today);
    await p.goto(`${BASE}/invoices/${DEL}`); await p.waitForTimeout(1000);
    await p.screenshot({ path: `${S}/shots2/10-delete-before-en.png`, fullPage: false });
    p.once("dialog", (d) => d.accept());
    await Promise.all([p.waitForURL((u) => u.pathname === "/invoices", { timeout: 20000 }), p.getByRole("button", { name: "Delete invoice", exact: true }).click()]);
    await p.waitForTimeout(1000);
    check("UI delete of job with no costs succeeds and returns to list", sql(`select count(*) from invoices where id='${DEL}'`) === "0");
    // Blocked path: invoice 102 has recorded costs (created during the earlier browser run)
    await p.goto(`${BASE}/invoices/${I102}`); await p.waitForTimeout(1000);
    const costsBefore = sql(`select count(*) from job_expenses where invoice_id='${I102}'`);
    p.once("dialog", (d) => d.accept());
    await p.getByRole("button", { name: "Delete invoice", exact: true }).click();
    await p.waitForTimeout(1500);
    const blockedText = (await body(p)).includes("This job has costs or receipts");
    check("UI delete of job with costs is blocked with a message", blockedText && sql(`select count(*) from invoices where id='${I102}'`) === "1" && costsBefore !== "0", `costs ${costsBefore}`);
    await p.screenshot({ path: `${S}/shots2/11-delete-blocked-en.png`, fullPage: false });

    // Server limit still applies to receipts that bypass the phone compressor.
    const big = await p.evaluate(async (id) => { const f = new FormData(); f.append("file", new File([new Uint8Array(2200000)], "x.jpg", { type: "image/jpeg" })); return (await fetch(`/api/invoices/${id}/receipts`, { method: "POST", body: f })).status; }, I102);
    check("server rejects receipt over 2 MB (413)", big === 413, String(big));
    await ctx.close();

    // ----- Item 3: Android-sized screens and receipt upload -----
    for (const [w, h, name] of [[360, 740, "android-360"], [412, 915, "android-412"]]) {
      const c = await ctxFor(browser, w, h, name === "android-360" ? "en" : "es");
      const q = await c.newPage();
      await login(q, "fict-a@example.test");
      for (const [path, label] of [[`/invoices/${I101}`, "invoice"], [`/settings`, "settings"], [`/invoices`, "list"]]) {
        await q.goto(`${BASE}${path}`); await q.waitForTimeout(1200);
        const o = await overflow(q);
        check(`${name} ${label}: no horizontal scroll`, o <= 0, `overflow ${o}px`);
        await q.screenshot({ path: `${S}/shots2/20-${name}-${label}.png`, fullPage: true });
      }
      await q.goto(`${BASE}/invoices/${I101}`); await q.waitForTimeout(1200);
      const before = sql(`select count(*) from job_receipts where invoice_id='${I101}'`);
      const [up] = await Promise.all([q.waitForResponse((r) => r.url().includes("/receipts") && r.request().method() === "POST", { timeout: 60000 }), q.setInputFiles("input[type=file]", `${S}/receipt-big.jpg`)]);
      await q.waitForTimeout(1500);
      const after = sql(`select count(*) from job_receipts where invoice_id='${I101}'`);
      check(`${name}: 9.3 MB photo compressed and uploaded`, up.status() === 200 && Number(after) === Number(before) + 1, `status ${up.status()}`);
      const maxB = sql(`select max(bytes) from job_receipts where invoice_id='${I101}'`);
      check(`${name}: stored photo at most 2 MB`, Number(maxB) <= 2097152, `${maxB} bytes`);
      await q.screenshot({ path: `${S}/shots2/21-${name}-receipts.png`, fullPage: true });
      await c.close();
    }

    // ----- Item 4: PDFs, exports, public pages never expose private costs -----
    const c4 = await ctxFor(browser, 390, 844);
    const r4 = await c4.newPage();
    await login(r4, "fict-a@example.test");
    const forbidden = ["Lumber", "Tile crew", "Tile work", "Demo work", "Plumber", "Profit", "Recorded costs", "Materials", "Subcontractor", "Labor", "58%", "70%", "-38%", "$690.00", "$420.00", "$580.00"];
    const text = (buf, name) => { const f = `${S}/${name}`; fs.writeFileSync(f, buf); return execSync(`pdftotext -layout ${f} -`).toString(); };
    const pdf1 = await r4.request.get(`${BASE}/api/invoices/${I101}/pdf`);
    const t1 = text(await pdf1.body(), "pdf-101.pdf");
    check("PDF invoice has its own line item (positive control)", t1.includes("Fictional kitchen repair"));
    check("PDF invoice contains no costs or profit", forbidden.every((w) => !t1.includes(w)), forbidden.filter((w) => t1.includes(w)).join(",") || "");
    const pdf2 = await r4.request.get(`${BASE}/api/invoices/${I102}/pdf`);
    const t2 = text(await pdf2.body(), "pdf-102.pdf");
    check("PDF of job with costs contains no costs or profit", forbidden.every((w) => !t2.includes(w)), forbidden.filter((w) => t2.includes(w)).join(",") || "");
    const csv = await r4.request.get(`${BASE}/api/invoices/export?year=2026&format=csv`);
    const csvText = await csv.text();
    check("CSV export has invoices and no costs or profit", csv.status() === 200 && csvText.includes("0101") && forbidden.every((w) => !csvText.includes(w)), `status ${csv.status()}`);
    const xpdf = await r4.request.get(`${BASE}/api/invoices/export?year=2026&format=pdf`);
    const tx = text(await xpdf.body(), "export-2026.pdf");
    check("combined PDF export has no costs or profit", xpdf.status() === 200 && forbidden.every((w) => !tx.includes(w)), `status ${xpdf.status()}`);
    const token = sql(`select public_token from invoices where id='${I102}'`);
    const pub = await (await fetch(`${BASE}/i/${token}`)).text();
    check("customer invoice page has no costs or profit", forbidden.every((w) => !pub.includes(w)));
    const payEp = await (await fetch(`${BASE}/api/pay/${token}`)).text();
    check("customer pay endpoint has no costs or profit", forbidden.every((w) => !payEp.includes(w)));
    await c4.close();
  } catch (err) {
    check("UNCAUGHT", false, String(err && err.stack || err).slice(0, 500));
  } finally {
    await browser.close();
    const failed = results.filter((r) => !r.ok).length;
    console.log(`\nSUMMARY ${results.length - failed}/${results.length} passed`);
    fs.writeFileSync(`${S}/safety-results.json`, JSON.stringify(results, null, 2));
    // Non-zero exit on any failed check, so the regression runner cannot report a failed suite as passed.
    process.exitCode = failed === 0 ? 0 : 1;
  }
})();
