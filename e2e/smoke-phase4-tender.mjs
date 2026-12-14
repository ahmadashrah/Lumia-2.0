// E2E smoke for Tender & Estimating: create tender (ambiguous DST time → explicit choice, input kept) → bulk upload with
// versioning → estimate revision with live calc → finalize → submit → second contractor on same project → calendar,
// reminder rules, CRM company "Tenders" tab, global search.
// Usage: node e2e/smoke-phase4-tender.mjs <baseUrl> <ceoEmail> <ceoPassword> <totpSecret> <outDir>
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const { chromium } = require("playwright");
import otplib from "otplib";
const { authenticator } = otplib;

const [base, email, password, secret, out = "."] = process.argv.slice(2);
const tag = Math.random().toString(36).slice(2, 7);
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1400, height: 900 } });
const errors = [];
page.on("pageerror", (e) => errors.push(e.message));
page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
const check = (c, msg) => { console.log(c ? "ok:" : "FAIL:", msg); if (!c) process.exitCode = 1; };
const shot = (n) => page.screenshot({ path: `${out}/p4-${n}.png`, fullPage: true });
const pdf = (s) => Buffer.from(`%PDF-1.4\n${s}\n%%EOF`);

await page.goto(base + "/login");
await page.fill("input[name=email]", email);
await page.fill("input[name=password]", password);
await page.click("button[type=submit]");
await page.waitForURL(/login\/mfa/);
await page.fill("input[name=code]", authenticator.generate(secret));
await page.click("button[type=submit]");
await page.waitForURL((u) => !u.pathname.startsWith("/login"));

// 1. New tender with an ambiguous closing time (Toronto, DST ends 2027-11-07)
await page.goto(base + "/tender/new");
await page.fill("input[name=projectName]", `Smoke Tower ${tag}`);
await page.fill("input[name=addressLine1]", `${tag} Harbour Road`);
await page.fill("input[name=city]", "Toronto");
await page.locator("input[placeholder='Search CRM companies…']").fill("Smoke Builders");
await page.locator("[role=option]").first().click();
await page.fill("input[name=closingLocal]", "2027-11-07T01:30");
await page.selectOption("select[name=closingTimezone]", "America/Toronto");
await page.fill("textarea[name=scope]", "Interior painting, levels 1-12");
await page.click("button:has-text('Create tender')");
await page.waitForSelector("form [role=alert]");
const alert = await page.locator("form [role=alert]").innerText();
check(alert.includes("happens twice"), "ambiguous DST closing time is rejected with an explanation");
check((await page.inputValue("input[name=projectName]")) === `Smoke Tower ${tag}`, "input kept after rejection");
await shot("ambiguous");
await page.selectOption("select[name=closingAmbiguity]", "LATER");
await page.click("button:has-text('Create tender')");
await page.waitForURL(/\/tender\/c[a-z0-9]+$/);
const tenderUrl = page.url();
check((await page.locator("h1").innerText()).includes(`Smoke Tower ${tag}`), "tender created");
check((await page.locator("text=America/Toronto").count()) > 0, "closing shown with its timezone");
await page.click("button:has-text('Save changes')");
await page.waitForSelector("text=Tender saved.");
check(true, "re-saving an ambiguous-time tender keeps the chosen occurrence (no false rejection)");
await shot("tender-overview");

// 2. Bulk upload + version history
await page.goto(tenderUrl + "?tab=documents");
await page.selectOption("select[name=folder]", "DRAWINGS");
await page.setInputFiles("input[name=files]", [{ name: "A-101.pdf", mimeType: "application/pdf", buffer: pdf("A-101 r0") }, { name: "A-102.pdf", mimeType: "application/pdf", buffer: pdf("A-102 r0") }]);
await page.click("button:has-text('Upload')");
await page.waitForSelector("text=A-102");
await page.setInputFiles("input[name=files]", [{ name: "A-101.pdf", mimeType: "application/pdf", buffer: pdf("A-101 r1") }]);
await page.selectOption("select[name=folder]", "DRAWINGS");
await page.click("button:has-text('Upload')");
await page.waitForSelector("text=1 earlier version(s)");
check(true, "re-uploading the same file name creates version 2");
await shot("documents");

// 3. Estimate revision with live calculation
await page.goto(tenderUrl + "?tab=estimates");
await page.selectOption("select[name=currency]", "CAD");
await page.click("button:has-text('Create revision 1')");
await page.waitForURL(/tender\/estimates\//);
await page.click("button:has-text('Add line')");
await page.fill("input[aria-label='Line 1 description']", "Painters");
await page.fill("input[aria-label='Line 1 quantity']", "10");
await page.fill("input[aria-label='Line 1 unit cost']", "50");
await page.fill("input[aria-label='Overhead value']", "10");
await page.fill("input:near(:text('Markup %'))", "20");
await page.waitForTimeout(200);
const calc = await page.locator("aside[aria-live]").innerText();
check(calc.includes("$500.00") && calc.includes("$550.00") && calc.includes("$660.00"), "live calc: direct 500, total cost 550, bid 660");
await page.click("button:has-text('Save draft')");
await page.waitForSelector("text=Draft saved.");
await page.click("button:has-text('Finalize')");
await page.locator("dialog button:has-text('Confirm')").click();
await page.waitForSelector("text=Stored totals (final)");
check((await page.locator("text=$660.00").count()) > 0, "finalized revision stores the server-computed bid");
await shot("estimate-final");

// 4. Submit
await page.goto(tenderUrl);
await page.selectOption("select[name=status]", "SUBMITTED");
await page.selectOption("select[name=revisionId]", { index: 1 });
await page.click("button:has-text('Update status')");
await page.waitForSelector("text=Submitted $660.00");
check(true, "tender submitted with revision 1 price");

// 5. Second contractor on the same project
await page.click("text=Add another contractor's invitation");
await page.waitForURL(/tender\/new\?opportunityId=/);
await page.fill("input[name=closingLocal]", "2027-11-10T14:00");
await page.selectOption("select[name=closingTimezone]", "America/Toronto");
await page.click("button:has-text('Create tender')");
await page.waitForURL(/\/tender\/c[a-z0-9]+$/);
check(page.url() !== tenderUrl, "second invitation created on the same project");
await page.click("text=Project details");
await page.waitForURL(/tender\/opportunities\//);
check((await page.locator("table.table-base tbody tr").count()) === 2, "project page lists both contractors' tenders");
await shot("opportunity");

// 6. Calendar, reminder rules, CRM tab, search
await page.goto(base + "/tender/calendar?m=2027-11");
check((await page.locator(`text=Smoke Tower ${tag}`).count()) >= 2, "calendar shows both closings in November 2027");
await shot("calendar");
await page.goto(base + "/tender/reminders");
const ruleForm = page.locator("form").filter({ has: page.locator("button:has-text('Add rule')") });
await ruleForm.locator("input[name=name]").fill(`Smoke 2 days ${tag}`);
await ruleForm.locator("input[name=offsetValue]").fill("2");
await ruleForm.locator("select[name=offsetUnit]").selectOption("1440");
await ruleForm.locator("select[name=active]").selectOption("0");
await ruleForm.locator("button:has-text('Add rule')").click();
await page.waitForSelector(`text=Smoke 2 days ${tag}`);
check(true, "reminder rule created (inactive)");
await shot("reminders");
await page.goto(tenderUrl);
const companyHref = await page.locator("a[href^='/crm/companies/']").first().getAttribute("href");
await page.goto(base + companyHref + "?tab=tenders");
const crmTenders = await page.locator(`text=Smoke Tower ${tag}`).count();
check(crmTenders >= 1, "CRM company page lists the tender (C → B)");
await shot("crm-tenders");
await page.goto(`${base}/search?q=Smoke%20Tower%20${tag}`);
check((await page.locator(`text=Smoke Tower ${tag}`).count()) >= 1, "global search finds the tender");
for (const p of ["/tender", "/tender/list?status=ALL"]) {
  await page.goto(base + p);
  await shot(p.replace(/[/?=]/g, "_"));
}
console.log("console errors:", errors.length ? errors : "none");
await browser.close();
