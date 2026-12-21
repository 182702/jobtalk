// Local sandbox only: 127.0.0.1 fictional accounts. No production, Stripe, email or reminders.
const { chromium } = require("/opt/node-tools/node_modules/playwright");
const { execSync } = require("child_process");
const path = require("path");
const S = process.env.VBP_OUT;
const BASE = process.env.VBP_APP || "http://127.0.0.1:3100";
const { assertSandbox } = require('./guard.cjs');
assertSandbox(process.env.VBP_APP || 'http://127.0.0.1:3100');
const PASS = "Fictional-Pass-123";
const A = "b3368148-ede1-4b62-bee5-516c91898fa2", B = "78fd7671-61c0-4a26-b1e6-5532c56fd57a";
const I101 = "a0000000-0000-4000-8000-000000000001", I102 = "a0000000-0000-4000-8000-000000000002", I103 = "a0000000-0000-4000-8000-000000000003", IB = "b0000000-0000-4000-8000-000000000001";
const results = [];
const check = (name, ok, detail = "") => { results.push({ name, ok: !!ok, detail }); console.log(`${ok ? "PASS" : "FAIL"} ${name} ${detail}`); };
const sql = (q) => execSync(`docker exec supabase_db_jobtalk psql -U postgres -d postgres -tAc ${JSON.stringify(q)}`).toString().trim();
const shot = (page, name) => page.screenshot({ path: `${S}/shots/${name}.png`, fullPage: true });

async function newPhone(browser, lang) {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
  if (lang) await ctx.addCookies([{ name: "vb_lang", value: lang, url: BASE }]);
  return ctx;
}
async function login(page, email) {
  await page.goto(`${BASE}/login`);
  await page.fill("#email", email);
  await page.fill("input[type=password]", PASS);
  await Promise.all([page.waitForURL((u) => !u.pathname.startsWith("/login"), { timeout: 30000 }), page.click("button[type=submit]")]);
}
const body = (page) => page.locator("body").innerText();
async function addExpense(page, { kind, desc, amount = "", hours = "" }) {
  await page.selectOption("#cost-kind", kind);
  await page.fill("#cost-desc", desc);
  await page.fill("#cost-amount", amount);
  if (kind === "labor") await page.fill("#cost-hours", hours);
  const btn = page.getByRole("button", { name: /^(Add cost|Agregar costo)$/ });
  const [res] = await Promise.all([page.waitForResponse((r) => r.url().includes("/expenses") && r.request().method() === "POST"), btn.click()]);
  await page.waitForTimeout(1200);
  return res.status();
}
async function deleteExpense(page, desc) {
  page.once("dialog", (d) => d.accept());
  const row = page.locator("li").filter({ hasText: desc });
  await Promise.all([page.waitForResponse((r) => r.url().includes("/expenses/") && r.request().method() === "DELETE"), row.getByRole("button", { name: /^(Delete|Eliminar)$/ }).click()]);
  await page.waitForTimeout(1200);
}

(async () => {
  const browser = await chromium.launch({ executablePath: "/opt/pw-browsers/chromium", args: ["--no-sandbox"] });
  try {
    // ---------- Contractor A (English) ----------
    const ctxA = await newPhone(browser, "en");
    const pA = await ctxA.newPage();
    await login(pA, "fict-a@example.test");
    await pA.goto(`${BASE}/settings`);
    await pA.fill("#labor-cost", "30");
    await pA.getByRole("button", { name: "Save labor cost" }).click();
    await pA.waitForTimeout(1200);
    check("labor cost saved (private setting)", sql(`select labor_hourly_cost_cents from contractor_cost_settings where user_id='${A}'`) === "3000");
    await shot(pA, "01-settings-labor-cost-en");

    await pA.goto(`${BASE}/invoices/${I101}`);
    check("job costs panel shows on invoice (EN)", (await body(pA)).includes("Job costs (private)"));
    check("no costs yet -> profit not shown as a number", (await body(pA)).includes("Add costs to see profit"));

    // Invoice 101: subtotal $1,000 (sent)
    check("add material $300 accepted", (await addExpense(pA, { kind: "material", desc: "Lumber", amount: "300" })) === 200);
    check("expense stored 30000 cents", sql(`select amount_cents from job_expenses where description='Lumber' and invoice_id='${I101}'`) === "30000");
    await addExpense(pA, { kind: "subcontractor", desc: "Tile crew", amount: "1200" });
    let t = await body(pA);
    check("red alert after send when costs exceed invoice", t.includes("Red alert:") && t.includes("already sent"));
    await shot(pA, "02-red-alert-after-send-en");
    await deleteExpense(pA, "Tile crew");
    check("delete cost updates totals (profit 70%)", (await body(pA)).includes("70%"));

    // Labor from private rate: 4 h x $30 = $120
    await addExpense(pA, { kind: "labor", desc: "Tile work", hours: "4" });
    check("labor uses private rate: 4h x $30 = 12000", sql(`select amount_cents from job_expenses where description='Tile work' and invoice_id='${I101}'`) === "12000");
    check("labor snapshot stores rate 3000", sql(`select hourly_cost_cents from job_expenses where description='Tile work' and invoice_id='${I101}'`) === "3000");
    check("profit 58% after labor", (await body(pA)).includes("58%"));

    // Changing the rate must not change saved job costs.
    await pA.goto(`${BASE}/settings`);
    await pA.fill("#labor-cost", "50");
    await pA.getByRole("button", { name: "Save labor cost" }).click();
    await pA.waitForTimeout(1200);
    check("changing hourly cost keeps historical labor 12000", sql(`select amount_cents from job_expenses where description='Tile work' and invoice_id='${I101}'`) === "12000");
    await pA.goto(`${BASE}/invoices/${I101}`);
    check("historical job still shows 58% after rate change", (await body(pA)).includes("58%"));
    await shot(pA, "03-invoice-profit-ok-en");

    // Customer pages never show costs.
    const token101 = sql(`select public_token from invoices where id='${I101}'`);
    const cust = await ctxA.newPage();
    await cust.goto(`${BASE}/i/${token101}`);
    const cb = await body(cust);
    check("customer page hides job costs and profit", !cb.includes("Job costs") && !cb.includes("Profit") && !cb.includes("Tile work") && !cb.includes("Lumber"));

    // Invoice 102 (unsent, $500): missing labor cost -> incomplete, not a fake profit
    await pA.goto(`${BASE}/settings`);
    await pA.fill("#labor-cost", "");
    await pA.getByRole("button", { name: "Save labor cost" }).click();
    await pA.waitForTimeout(1200);
    await pA.goto(`${BASE}/invoices/${I102}`);
    await addExpense(pA, { kind: "labor", desc: "Demo work", hours: "3" });
    t = await body(pA);
    check("missing labor cost shows warning, not profit", t.includes("Some costs are missing") && t.includes("Unconfirmed") && !t.includes("· 100%"));
    check("missing labor cost stored as 0 (never guessed)", sql(`select amount_cents from job_expenses where description='Demo work' and invoice_id='${I102}'`) === "0");
    await shot(pA, "04-missing-cost-warning-en");

    // Restore rate and fix the incomplete labor by editing it.
    await pA.goto(`${BASE}/settings`);
    await pA.fill("#labor-cost", "30");
    await pA.getByRole("button", { name: "Save labor cost" }).click();
    await pA.waitForTimeout(1200);
    await pA.goto(`${BASE}/invoices/${I102}`);
    const row = pA.locator("li").filter({ hasText: "Demo work" });
    await row.getByRole("button", { name: "Edit" }).click();
    await pA.fill("#cost-hours", "3");
    await Promise.all([pA.waitForResponse((r) => r.url().includes("/expenses/") && r.request().method() === "PUT"), pA.getByRole("button", { name: "Save changes" }).click()]);
    await pA.waitForTimeout(1200);
    check("editing an incomplete labor entry applies current rate (3h x $30 = 9000)", sql(`select amount_cents from job_expenses where description='Demo work' and invoice_id='${I102}'`) === "9000");

    // Red alert before send: costs $600 > $500 unsent invoice
    await addExpense(pA, { kind: "subcontractor", desc: "Plumber", amount: "600" });
    t = await body(pA);
    check("red alert before send (unsent invoice)", t.includes("Red alert:") && t.includes("Review the price or costs before you send"));
    await shot(pA, "05-red-alert-before-send-en");

    // Receipt upload: 9.3 MB photo must be compressed on the phone to 2 MB or less
    const [up] = await Promise.all([
      pA.waitForResponse((r) => r.url().includes("/receipts") && r.request().method() === "POST", { timeout: 60000 }),
      pA.setInputFiles("input[type=file]", `${S}/receipt-big.jpg`),
    ]);
    check("large photo compressed and accepted", up.status() === 200, `status ${up.status()}`);
    await pA.waitForTimeout(1500);
    const rid = sql(`select id from job_receipts where invoice_id='${I102}' order by created_at desc limit 1`);
    const rpath = sql(`select storage_path from job_receipts where id='${rid}'`);
    const rbytes = Number(sql(`select bytes from job_receipts where id='${rid}'`) || 0);
    check("stored receipt is at most 2 MB", rbytes > 0 && rbytes <= 2 * 1024 * 1024, `${rbytes} bytes`);
    const img = await pA.request.get(`${BASE}/api/invoices/${I102}/receipts/${rid}`);
    check("receipt served to owner with private caching", img.status() === 200 && (img.headers()["cache-control"] || "").includes("private"));
    // Receipt photos are folded by default (collapsible sections): open them first, as a person would.
    const rec = pA.locator('details.collapsible summary', { hasText: 'Receipt photos' }).first();
    if (!(await rec.evaluate((el) => el.parentElement.open))) await rec.click();
    await pA.getByRole("button", { name: "View receipt photo" }).first().click();
    await pA.waitForTimeout(800);
    await shot(pA, "06-receipt-preview-en");
    await pA.locator('[role=dialog]').click({ position: { x: 5, y: 5 } });
    await pA.waitForTimeout(500);
    check("receipt preview closes on background tap", (await pA.locator('[role=dialog]').count()) === 0);

    // Deletion protection: invoice with costs and receipts cannot be deleted
    const del = await pA.evaluate(async (id) => { const r = await fetch(`/api/invoices/${id}`, { method: "DELETE" }); return { s: r.status, j: await r.json() }; }, I102);
    check("invoice with costs/receipts cannot be deleted (409)", del.s === 409, del.j.error);
    check("receipt still exists after blocked delete", sql(`select count(*) from job_receipts where id='${rid}'`) === "1");
    await shot(pA, "07-deletion-protected-en");

    // Delete a receipt explicitly removes it; a receipt file is removed from storage too.
    pA.once("dialog", (d) => d.accept());
    await Promise.all([pA.waitForResponse((r) => r.url().includes("/receipts/") && r.request().method() === "DELETE"), pA.getByRole("button", { name: "Delete photo" }).first().click()]);
    await pA.waitForTimeout(1000);
    check("explicit receipt delete removes row", sql(`select count(*) from job_receipts where id='${rid}'`) === "0");
    check("receipt file removed from private storage", sql(`select count(*) from storage.objects where bucket_id='receipts' and name='${rpath}'`) === "0", rpath);

    // Expense delete keeps its receipts (they are not deleted by accident)
    await addExpense(pA, { kind: "fuel", desc: "Gas run", amount: "40" });
    await pA.setInputFiles("input[type=file]", `${S}/receipt-small.png`);
    await pA.waitForTimeout(2000);
    await deleteExpense(pA, "Gas run");
    check("deleting a cost keeps its receipt", sql(`select count(*) from job_receipts where invoice_id='${I102}' and expense_id is null`) >= "1");

    // Expense edit/delete and validation
    const bad = await pA.evaluate(async (id) => (await fetch(`/api/invoices/${id}/expenses`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ kind: "material", description: "x", amount_cents: -5 }) })).status, I102);
    check("negative amount rejected by server", bad === 400);

    // Estimate: no costs or profit
    await pA.goto(`${BASE}/invoices/${I103}`);
    t = await body(pA);
    check("estimate shows 'turn into invoice' note, no cost form", t.includes("Turn this estimate into an invoice") && !t.includes("Add a cost"));
    const est = await pA.evaluate(async (id) => (await fetch(`/api/invoices/${id}/expenses`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ kind: "material", description: "x", amount_cents: 100 }) })).status, I103);
    check("server refuses costs on estimates (409)", est === 409);
    await shot(pA, "08-estimate-no-costs-en");

    // ---------- Contractor B: isolation ----------
    const ctxB = await newPhone(browser, "en");
    const pB = await ctxB.newPage();
    await login(pB, "fict-b@example.test");
    const crossRes = await pB.evaluate(async ([inv, rid]) => (await fetch(`/api/invoices/${inv}/receipts/${rid}`)).status, [I102, sql(`select id from job_receipts where invoice_id='${I102}' limit 1`)]);
    check("contractor B cannot fetch A's receipt (404)", crossRes === 404, String(crossRes));
    const crossExp = await pB.evaluate(async (inv) => (await fetch(`/api/invoices/${inv}/expenses`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ kind: "other", description: "x", amount_cents: 1 }) })).status, I101);
    check("contractor B cannot add costs to A's invoice", crossExp === 404, String(crossExp));
    const bPage = await pB.goto(`${BASE}/invoices/${I101}`);
    check("contractor B cannot open A's invoice costs page", bPage.status() === 404 || (await body(pB)).includes("not be found") || (await body(pB)).includes("404"), String(bPage.status()));
    await pB.goto(`${BASE}/invoices/${IB}`);
    check("contractor B sees own invoice costs panel", (await body(pB)).includes("Job costs (private)"));
    const bsettings = await pB.evaluate(async () => { const r = await fetch("/api/job-costs/settings", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ labor_hourly_cost_cents: 999 }) }); return r.status; });
    check("contractor B has own labor rate separate from A", sql(`select labor_hourly_cost_cents from contractor_cost_settings where user_id='${A}'`) === "3000" && bsettings === 200);

    // ---------- Spanish on mobile ----------
    const ctxES = await newPhone(browser, "es");
    const pES = await ctxES.newPage();
    await login(pES, "fict-a@example.test");
    await pES.goto(`${BASE}/invoices/${I101}`);
    const es = await body(pES);
    check("Spanish: costs panel translated", es.includes("Costos del trabajo (privado)") && es.includes("Solo usted ve esto"));
    await shot(pES, "09-invoice-costs-es");
    await pES.goto(`${BASE}/settings`);
    check("Spanish: labor cost card translated", (await body(pES)).includes("Su costo de mano de obra (privado)"));
    await shot(pES, "10-settings-labor-cost-es");
    await pES.goto(`${BASE}/invoices/${I102}`);
    await pES.screenshot({ path: `${S}/shots/11-invoice-costs-es-full.png`, fullPage: true });
    check("Spanish: red alert text translated when present", !(await body(pES)).includes("Red alert:"));

    // ---------- Existing features still work ----------
    const list = await pA.goto(`${BASE}/invoices`);
    check("invoices list loads (existing feature)", list.status() === 200);
    const home = await pA.goto(`${BASE}/`);
    check("home page loads (existing feature)", home.status() < 500, String(home.status()));
    const newInv = await pA.evaluate(async () => (await fetch("/api/invoices/a0000000-0000-4000-8000-000000000002/payments", { method: "GET" })).status);
    check("payments route still responds (existing feature)", newInv !== 500, String(newInv));
  } catch (err) {
    check("UNCAUGHT", false, String(err && err.stack || err).slice(0, 400));
  } finally {
    await browser.close();
    const failed = results.filter((r) => !r.ok);
    console.log(`\nSUMMARY ${results.length - failed.length}/${results.length} passed`);
    require("fs").writeFileSync(`${S}/e2e-costs-results.json`, JSON.stringify(results, null, 2));
    // Non-zero exit on any failed check, so the regression runner cannot report a failed suite as passed.
    process.exitCode = failed.length === 0 ? 0 : 1;
  }
})();
