// E2E smoke for Finance: project setup → activate (locks contract) → budget draft/approve → internal PO submit/approve →
// expense with split allocation (project + overhead) and live reconciliation → post → PO overrun → duplicate supplier
// invoice rejected (input kept) → change order → client invoice, payment, over-payment rejection → expense reversal →
// period close/reopen → settings → CRM "Invoices" tab → global search → dashboard.
// Usage: node e2e/smoke-phase5-finance.mjs <baseUrl> <ceoEmail> <ceoPassword> <totpSecret> <outDir>
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const { chromium } = require("playwright");
import otplib from "otplib";
const { authenticator } = otplib;

const [base, email, password, secret, out = "."] = process.argv.slice(2);
const tag = Math.random().toString(36).slice(2, 7);
const num = String(Math.floor(Math.random() * 9_000_000) + 1_000_000);
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1400, height: 900 } });
const errors = [];
page.on("pageerror", (e) => errors.push(e.message));
page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
const check = (c, msg) => { console.log(c ? "ok:" : "FAIL:", msg); if (!c) process.exitCode = 1; };
const shot = (n) => page.screenshot({ path: `${out}/p5-${n}.png`, fullPage: true });
const confirm = async (trigger, reason) => {
  await trigger.click();
  const dlg = page.locator("dialog[open]");
  await dlg.waitFor();
  if (reason) await dlg.locator("textarea[name=reason]").fill(reason);
  await dlg.locator("button:has-text('Confirm')").click();
  await dlg.waitFor({ state: "detached" }).catch(() => {});
  await page.waitForLoadState("networkidle");
};

await page.goto(base + "/login");
await page.fill("input[name=email]", email);
await page.fill("input[name=password]", password);
await page.click("button[type=submit]");
await page.waitForURL(/login\/mfa/);
await page.fill("input[name=code]", authenticator.generate(secret));
await page.click("button[type=submit]");
await page.waitForURL((u) => !u.pathname.startsWith("/login"));

// 0. Overhead category (settings) so the expense can be split
await page.goto(base + "/finance/settings");
await page.getByRole("textbox", { name: "New category" }).fill(`Office rent ${tag}`);
await page.click("button:text-is('Add')");
await page.waitForSelector(`text=Office rent ${tag}`);
check(true, "overhead category created in settings");
check((await page.locator("text=Internal PO approval limits").count()) === 1, "approval limits section shown to CEO");

// 1. Financial project
await page.goto(base + "/finance/projects/new");
await page.fill("input[name=name]", `Smoke Finance ${tag}`);
await page.fill("input[name=clientName]", "Smoke Client Ltd.");
await page.selectOption("select[name=currency]", "CAD");
await page.fill("input[name=originalContractValue]", "100000");
await page.click("button:has-text('Create')");
await page.waitForURL(/\/finance\/projects\/c[a-z0-9]+$/);
const projUrl = page.url();
const job = (await page.locator("header .font-mono, [class*=eyebrow] .font-mono, .font-mono").first().innerText()).split(" ")[0];
check(job.startsWith("J-"), `job number generated (${job})`);
await confirm(page.locator("button:has-text('Activate')"));
check((await page.locator("text=Contract value and currency are locked").count()) === 1, "activation locks contract value and currency");

// 2. Budget
await page.goto(projUrl + "?tab=budget");
await page.click("button:has-text('Create original budget')");
await page.waitForSelector("text=Revision 1 — draft");
await page.click("button:has-text('Add line')");
await page.selectOption("select[aria-label='Budget line 1 category']", "LABOUR");
await page.fill("input[aria-label='Budget line 1 amount']", "40000");
await page.click("button:has-text('Add line')");
await page.selectOption("select[aria-label='Budget line 2 category']", "MATERIALS");
await page.fill("input[aria-label='Budget line 2 amount']", "20000");
check((await page.locator("tfoot").innerText()).includes("60,000.00"), "budget editor totals live");
await page.click("button:has-text('Save draft')");
await page.waitForSelector("text=Budget saved", { timeout: 10000 }).catch(() => {});
await confirm(page.locator("button:has-text('Approve')").first());
await page.goto(projUrl);
check((await page.locator("main").innerText()).includes("60,000.00"), "approved budget shown on summary");

// 3. Internal PO
await page.goto(projUrl + "?tab=purchasing");
await page.fill("input[name=supplier]", `Smoke Paints ${tag}`);
await page.fill("input[name=description]", "Primer and finish coats");
await page.selectOption("select[name=category]", "MATERIALS");
await page.fill("input[name=subtotal]", "10000");
await page.fill("input[name=tax]", "500");
await page.click("button:has-text('Create draft PO')");
await page.waitForSelector("text=Primer and finish coats");
await confirm(page.locator("button:has-text('Submit')").first());
await confirm(page.locator("button:has-text('Approve')").first());
const poText = await page.locator("table").first().innerText();
check(poText.includes("Approved") && poText.includes("10,000.00"), "internal PO approved; full subtotal committed");
const poNumber = poText.match(/PO-\d{4}-\d{4}/)[0];
await shot("purchasing");

// 4. Expense split between project (against the PO) and overhead
await page.goto(base + "/finance/expenses/new");
await page.getByRole("textbox", { name: /^Supplier/ }).fill(`Smoke Paints ${tag}`);
await page.getByRole("textbox", { name: /^Document \/ invoice number/ }).fill(`INV-${num}`);
await page.getByRole("textbox", { name: /^Subtotal/ }).fill("12500");
await page.getByRole("textbox", { name: "Tax", exact: true }).fill("625");
const projOpt = await page.locator("select[aria-label='Allocation 1 target'] option", { hasText: `${job} — ` }).getAttribute("value");
await page.selectOption("select[aria-label='Allocation 1 target']", projOpt);
await page.selectOption("select[aria-label='Allocation 1 category']", "MATERIALS");
await page.selectOption("select[aria-label='Allocation 1 PO']", { label: poNumber });
await page.fill("input[aria-label='Allocation 1 amount']", "12000");
await page.fill("input[aria-label='Allocation 1 tax']", "600");
check((await page.locator("text=Unallocated").count()) === 1, "live reconciliation shows the unallocated remainder");
await page.click("button:has-text('Add allocation')");
await page.selectOption("select[aria-label='Allocation 2 target']", { label: `Office rent ${tag}` });
await page.fill("input[aria-label='Allocation 2 amount']", "500");
await page.fill("input[aria-label='Allocation 2 tax']", "25");
check((await page.locator("text=Reconciled: allocations equal the document").count()) === 1, "reconciled once allocations equal the document");
await page.click("button:has-text('Save draft')");
await page.waitForURL(/\/finance\/expenses\/c[a-z0-9]+$/);
const expUrl = page.url();
await confirm(page.locator("button:has-text('Post to ledger')"));
await page.waitForSelector("text=Nothing posted yet", { state: "detached" });
check((await page.locator("main").innerText()).includes("POSTED") || (await page.locator("text=Posted").count()) > 0, "posted: ledger entries written");
await shot("expense-posted");

await page.goto(projUrl + "?tab=purchasing");
check((await page.locator("text=Overrun").count()) > 0, "PO overrun (12,000 spent on 10,000 PO) flagged separately");

// 5. Duplicate supplier invoice
await page.goto(base + "/finance/expenses/new");
await page.getByRole("textbox", { name: /^Supplier/ }).fill(`Smoke Paints ${tag}`);
await page.getByRole("textbox", { name: /^Document \/ invoice number/ }).fill(`inv ${num}`);
await page.getByRole("textbox", { name: /^Subtotal/ }).fill("1");
await page.selectOption("select[aria-label='Allocation 1 target']", { label: `Office rent ${tag}` });
await page.fill("input[aria-label='Allocation 1 amount']", "1");
await page.click("button:has-text('Save draft')");
await page.waitForSelector("form [role=alert]");
check((await page.locator("form [role=alert]").innerText()).toLowerCase().includes("already"), "duplicate supplier invoice number (normalized) rejected");
check((await page.getByRole("textbox", { name: /^Supplier/ }).inputValue()) === `Smoke Paints ${tag}`, "input kept after rejection");
await shot("duplicate");

// 6. Change order
await page.goto(projUrl + "?tab=changes");
await page.fill("input[name=title]", "Extra stairwell");
await page.fill("input[name=amount]", "5000");
await page.click("button:has-text('Save as draft')");
await page.waitForSelector("text=CO-1");
await confirm(page.locator("button:has-text('Approve')").first());
await page.goto(projUrl);
check((await page.locator("main").innerText()).includes("105,000.00"), "approved change order raises revised contract value to 105,000");
await shot("summary");

// 7. Client invoice + payments
await page.goto(projUrl + "?tab=invoices");
await page.fill("input[name=invoiceNumber]", `AR-${num}`);
await page.fill("input[name=issueDate]", "2026-12-01");
await page.fill("input[name=subtotal]", "50000");
await page.fill("input[name=tax]", "2500");
await page.fill("input[name=holdbackAmount]", "5000");
await page.click("button:has-text('Record invoice')");
await page.waitForSelector(`text=AR-${num}`);
await page.fill("input[name=receivedDate]", "2026-12-10");
await page.fill("input[aria-label='Payment amount']", "20000");
await page.click("button:has-text('Record payment')");
await page.waitForSelector("text=Payment Dec");
check((await page.locator("main").innerText()).includes("32,500.00"), "balance 52,500 − 20,000 = 32,500");
await page.fill("input[name=receivedDate]", "2026-12-11");
await page.fill("input[aria-label='Payment amount']", "40000");
await page.click("button:has-text('Record payment')");
await page.waitForSelector("text=exceeds the open balance");
check(true, "over-payment rejected");
await shot("invoices");
await page.goto(base + "/finance/invoices");
check((await page.locator(`text=AR-${num}`).count()) === 1, "invoice listed under receivables");

// 8. Reverse the expense
await page.goto(expUrl);
await confirm(page.locator("button:has-text('Reverse')"), "Wrong amount on supplier invoice");
check((await page.locator("text=Reversal").count()) > 0, "reversal entries appended (posted entries untouched)");
await page.goto(projUrl);
check(!(await page.locator("main").innerText()).includes("12,000.00"), "actual costs net to zero after reversal");

// 9. Periods
const y = 1900 + Math.floor(Math.random() * 99);
const key = `${y}-0${1 + Math.floor(Math.random() * 9)}`;
await page.goto(base + "/finance/periods");
await page.fill("input[type=month][name=key]", key);
await page.click("button:has-text('Close period')");
await page.waitForSelector(`td:has-text('${key}')`);
const row = page.locator("tr", { has: page.locator(`td:has-text('${key}')`) });
await confirm(row.locator("button:has-text('Reopen')"), "Correction of supplier invoice");
check((await page.locator("text=Correction of supplier invoice").count()) > 0, "period closed and reopened with reason in history");
await shot("periods");

// 10. CRM invoices tab, search, dashboard
await page.goto(base + "/crm/companies");
const first = page.locator("table a").first();
if (await first.count()) {
  await first.click();
  await page.waitForURL(/crm\/companies\/c/);
  await page.goto(page.url().split("?")[0] + "?tab=invoices");
  check((await page.locator("text=Client invoices").count()) === 1, "CRM company has a read-only Invoices tab (D → B)");
}
await page.goto(base + "/search?q=" + encodeURIComponent(job));
check((await page.locator(`text=Smoke Finance ${tag}`).count()) === 1, "global search finds the financial project");
await page.goto(base + "/finance");
await shot("dashboard");
check((await page.locator("h1").innerText()).length > 0, "finance dashboard renders");

check(errors.length === 0, `no console errors (${errors.length}) ${errors.slice(0, 3).join(" | ")}`);
await browser.close();
