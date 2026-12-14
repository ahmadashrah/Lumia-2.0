// E2E smoke for Phase 6: sandbox provider → notification recipients → start award on a SUBMITTED tender →
// 5-step award workflow (documents, details, document selection, duplicate check, confirm) → automations OFF so every
// operation waits for a manual run → run each (Finance first: order does not matter) → permanent reference →
// OPS / Finance / CRM receive and acknowledge → awards list → integration jobs + job detail → outbound messages →
// automation register → sanity on all new pages.
// Prerequisite: npx tsx --env-file=.env e2e/fixture-phase6.ts  (prints {tenderId, companyId, tag})
// Usage: node e2e/smoke-phase6-handover.mjs <baseUrl> <ceoEmail> <ceoPassword> <totpSecret> <tenderId> <companyId> <outDir>
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const { chromium } = require("playwright");
import otplib from "otplib";
const { authenticator } = otplib;

const [base, email, password, secret, tenderId, companyId, out = "."] = process.argv.slice(2);
const tag = Math.random().toString(36).slice(2, 7);
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1400, height: 900 } });
const errors = [];
page.on("pageerror", (e) => errors.push(e.message));
page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
const check = (c, msg) => { console.log(c ? "ok:" : "FAIL:", msg); if (!c) process.exitCode = 1; };
const shot = (n) => page.screenshot({ path: `${out}/p6-${n}.png`, fullPage: true });
const pdf = (s) => Buffer.from(`%PDF-1.4\n${s}\n%%EOF`);
const main = () => page.locator("main").innerText();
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

// 0. Sandbox email provider (CEO) + award notification recipients
await page.goto(base + "/admin/providers");
check((await main()).includes("Sandbox mode is forced"), "providers page states that sandbox sending is forced");
const sandboxDetails = page.locator("details", { hasText: "Sandbox email" });
await sandboxDetails.locator("summary").click();
await sandboxDetails.locator("input[name=name]").fill(`E2E sandbox ${tag}`);
await sandboxDetails.locator("button:has-text('Add provider')").click();
await page.waitForSelector(`text=E2E sandbox ${tag}`);
const provCard = page.locator("section, div.card, article").filter({ hasText: `E2E sandbox ${tag}` }).filter({ has: page.locator("button:has-text('Make active')") }).last();
await confirm(provCard.locator("button:has-text('Make active')"));
check((await page.locator(`text=Active for EMAIL`).count()) >= 1, "sandbox email provider made active");
const smtpDetails = page.locator("details", { hasText: "SMTP server" });
await smtpDetails.locator("summary").click();
await smtpDetails.locator("input[name=name]").fill(`E2E smtp ${tag}`);
await smtpDetails.locator("button:has-text('Add provider')").click();
await page.waitForSelector("text=Host is required");
check(true, "SMTP provider without host/password is rejected with field errors");
await shot("providers");

await page.goto(base + "/admin/automations");
check((await main()).includes("automation.handover.ops_project"), "automation register lists handover automations");
const ceoName = "CEO Dev";
await page.locator("select[name=ops]").selectOption({ label: ceoName });
await page.locator("form", { has: page.locator("select[name=ops]") }).locator("button:has-text('Save recipients')").click();
await page.waitForSelector("text=Recipients saved.");
check(true, "award notification recipients saved");

// 1. Start the award from the submitted tender
await page.goto(`${base}/tender/${tenderId}`);
await page.click("button:has-text('Start award')");
await page.waitForURL(/\/award$/);
check((await main()).includes("In preparation"), "award started in preparation");
await shot("award-start");

// 2. Step 5 readiness lists what is missing
check((await main()).includes("Not ready"), "confirmation blocked until the workflow steps are done");

// Step 1: client PO
await page.selectOption("select[name=kind]", { index: 0 });
await page.setInputFiles("input[name=files]", [{ name: `PO-${tag}.pdf`, mimeType: "application/pdf", buffer: pdf(`PO ${tag}`) }]);
await page.click("button:has-text('Upload')");
await page.waitForSelector("text=Award documents uploaded.");
await page.waitForSelector(`text=PO-${tag}`);
check(true, "client PO uploaded");

// Step 2: details
await page.fill("input[name=awardedValue]", "98500.50");
await page.selectOption("select[name=currency]", "CAD");
await page.fill("textarea[name=scope]", "E2E awarded scope: interior painting");
await page.fill("input[name=clientPoNumber]", `PO-${tag}`);
await page.fill("input[name=clientPoDate]", "2026-12-10");
await page.click("button:has-text('Confirm details')");
await page.waitForLoadState("networkidle");
await page.waitForTimeout(500);

// Step 3: documents
const boxes = page.locator("input[name=versionIds]");
const n = await boxes.count();
for (let i = 0; i < n; i++) await boxes.nth(i).check();
await page.click("button:has-text('Save selection')");
await page.waitForSelector("text=Selection saved");
check(n === 2, `drawing + specification offered for transfer (${n})`);

// Step 4: duplicate check
await page.click("button:has-text('Run check')");
await page.waitForSelector("text=Check completed.");
check((await main()).includes("No similar Operations projects"), "duplicate check run, no similar OPS projects");

// Step 5: confirm without the checkbox → rejected
await page.click("button:has-text('Confirm handover')");
await page.waitForSelector("form [role=alert]");
check(true, "confirmation without the explicit checkbox is rejected");
await page.check("input[name=confirm]");
await page.click("button:has-text('Confirm handover')");
await page.waitForSelector("text=Waiting — run manually");
await page.waitForLoadState("networkidle");
const body = await main();
const ref = (body.match(/AP-\d{4}-\d{4,}/) ?? [])[0];
check(!!ref, `permanent company reference assigned (${ref})`);
const waiting = await page.locator("text=Waiting — run manually").count();
check(waiting === 5, `automations OFF: all 5 operations wait for a manual run (${waiting})`);
await shot("award-confirmed");

// Run operations manually, Finance first
const runRow = async (label) => {
  const row = page.locator("tr", { hasText: label });
  await confirm(row.locator("button:has-text('Run now')"));
  await page.waitForTimeout(300);
  return (await row.innerText());
};
check((await runRow("Financial project & client PO")).includes("Delivered"), "Finance delivery run manually first → delivered");
check((await runRow("Operations project & site")).includes("Delivered"), "OPS project run manually → delivered");
check((await runRow("Approved documents to Operations")).includes("Delivered"), "document transfer → delivered");
check((await runRow("CRM award registration")).includes("Delivered"), "CRM registration → delivered");
check((await runRow("Notify operations")).includes("Delivered"), "notifications → delivered (sandbox)");
await shot("award-delivered");

// 3. Department receipts
await page.goto(base + "/ops/projects?q=" + encodeURIComponent(ref));
await page.locator(`a:has-text("E2E Award Tower")`).first().click();
await page.waitForURL(/\/ops\/projects\/c[a-z0-9]+$/);
check((await main()).includes(ref), "OPS project carries the permanent reference");
check((await main()).includes("Pending setup") || (await main()).includes("PENDING_SETUP"), "OPS project created in pending setup");
check((await main()).includes("Handover from Tender"), "OPS sees the handover receipts");
await page.locator("form", { has: page.locator("button:has-text('Acknowledge receipt')") }).first().locator("button:has-text('Acknowledge receipt')").click();
await page.waitForSelector("text=Received by");
check(true, "OPS acknowledged a receipt");
const opsUrl = page.url();
await page.goto(opsUrl + "?tab=documents");
check((await main()).includes("A-101"), "approved drawing transferred to OPS documents");

await page.goto(base + "/finance/projects");
await page.locator(`a:has-text("E2E Award Tower")`).first().click();
await page.waitForURL(/\/finance\/projects\/c[a-z0-9]+$/);
const fin = await main();
check(fin.includes(ref) && fin.includes("98,500.50"), "Finance project has the reference and awarded value");
check(fin.includes("From the award handover"), "Finance shows the award snapshot");
await page.goto(page.url() + "?tab=purchasing");
check((await main()).includes(`PO-${tag}`), "client PO delivered to Finance");

await page.goto(`${base}/crm/companies/${companyId}?tab=awards`);
const crm = await main();
check(crm.includes(ref) && crm.includes("98,500.50"), "CRM registered the award");
await shot("crm-awards");

// 4. Awards list, jobs, messages
await page.goto(base + "/tender/awards?filter=CONFIRMED");
check((await main()).includes(ref), "awards list shows the confirmed award");
await page.goto(base + "/admin/jobs?status=SUCCEEDED");
const jobs = await main();
check(jobs.includes("Handover: Finance delivery") && jobs.includes("Manual"), "manual jobs recorded in integration jobs");
await page.locator("a:has-text('Handover: Finance delivery')").first().click();
await page.waitForURL(/\/admin\/jobs\/c[a-z0-9]+$/);
check((await main()).includes("SUCCEEDED") || (await main()).includes("Succeeded"), "job detail shows history");
await page.goto(base + "/admin/jobs");
await page.click("button:has-text('Process queue now')");
await page.waitForSelector("text=Queue processed.");
await page.goto(base + "/admin/messages?status=SENT");
check((await main()).includes(ref), "award notification email recorded as sent through the sandbox");
await shot("messages");

// 5. Tender shows WON; cancellation needs a reason (not executed — the award stays confirmed)
await page.goto(`${base}/tender/${tenderId}`);
check((await page.locator("text=Handed over").count()) >= 1, "tender overview links to the handed-over award");

for (const p of ["/admin/jobs", "/admin/messages", "/admin/providers", "/admin/automations", "/tender/awards"]) {
  const r = await page.goto(base + p);
  check(r.status() === 200, `${p} renders`);
}
check(errors.length === 0, `no browser console errors (${errors.length}) ${errors.slice(0, 3).join(" | ")}`);
await browser.close();
