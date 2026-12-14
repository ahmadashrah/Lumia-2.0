// E2E smoke for CRM: company create → duplicate warning (input kept) → override → contact → link to OPS project → merge → search.
// Usage: node e2e/smoke-phase3-crm.mjs <baseUrl> <ceoEmail> <ceoPassword> <totpSecret> <opsProjectId> <outDir>
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const { chromium } = require("playwright");
import otplib from "otplib";
const { authenticator } = otplib;

const [base, email, password, secret, projectId, out = "."] = process.argv.slice(2);
const tag = Math.random().toString(36).slice(2, 7);
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1400, height: 900 } });
const errors = [];
page.on("pageerror", (e) => errors.push(e.message));
page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
const check = (c, msg) => { console.log(c ? "ok:" : "FAIL:", msg); if (!c) process.exitCode = 1; };
const shot = (n) => page.screenshot({ path: `${out}/p3-${n}.png`, fullPage: true });

await page.goto(base + "/login");
await page.fill("input[name=email]", email);
await page.fill("input[name=password]", password);
await page.click("button[type=submit]");
await page.waitForURL(/login\/mfa/);
await page.fill("input[name=code]", authenticator.generate(secret));
await page.click("button[type=submit]");
await page.waitForURL((u) => !u.pathname.startsWith("/login"));

// Create company
await page.goto(base + "/crm/companies/new");
await page.fill("input[name=legalName]", `Smoke Builders ${tag} Ltd`);
await page.fill("input[name=phone]", `604 55${Math.floor(10000 + Math.random() * 89999)}`);
await page.fill("input[name=line1]", "100 Smoke Street");
await page.fill("input[name=city]", "Vancouver");
await page.click("button[type=submit]");
await page.waitForURL(/crm\/companies\/c/);
const companyUrl = page.url();
check((await page.locator("h1").innerText()).includes(`Smoke Builders ${tag}`), "company created");

// Duplicate warning keeps input
await page.goto(base + "/crm/companies/new");
await page.fill("input[name=legalName]", `SMOKE BUILDERS ${tag} INC.`);
await page.fill("textarea[name=background]", "kept text");
await page.click("button[type=submit]");
await page.waitForSelector("form [role=alert]");
check((await page.locator("form [role=alert]").innerText()).includes("Possible duplicate"), "duplicate warning shown");
check((await page.inputValue("input[name=legalName]")) === `SMOKE BUILDERS ${tag} INC.`, "input kept after server rejection");
await shot("duplicate-warning");
await page.locator("summary", { hasText: "possible duplicate" }).click();
await page.fill("textarea[name=duplicateOverrideReason]", "Separate legal entity for smoke test");
await page.click("button[type=submit]");
await page.waitForURL((u) => u.pathname.startsWith("/crm/companies/c") && u.href !== companyUrl);
const dupUrl = page.url();
check(true, "override with reason created second company");

// Contact at the first company
await page.goto(companyUrl.replace(/\?.*$/, "") );
await page.click("text=Add contact");
await page.waitForURL(/crm\/contacts\/new/);
await page.fill("input[name=firstName]", "Smoke");
await page.fill("input[name=lastName]", `Person${tag}`);
await page.check("input[value=PROJECT_MANAGER]");
await page.locator("input[name=chValue]").first().fill(`smoke.${tag}@example.test`);
await page.click("button[type=submit]");
await page.waitForURL(/crm\/contacts\/c/);
check((await page.locator("h1").innerText()).includes(`Person${tag}`), "contact created with employer");
await shot("contact");

// OPS: set client + link PM through A ↔ B card
await page.goto(`${base}/ops/projects/${projectId}`);
const clientForm = page.locator("form", { has: page.locator("input[name=companyId]") });
// Re-runs: the project may already have a client selected from an earlier run.
if (await clientForm.locator("button[aria-label='Clear selection']").count()) await clientForm.locator("button[aria-label='Clear selection']").click();
await clientForm.locator("input[placeholder='Search CRM companies']").fill(`Smoke Builders ${tag}`);
await page.locator("[role=option]", { hasText: `Smoke Builders ${tag} Ltd` }).first().click();
await clientForm.locator("button[type=submit]").click();
await page.waitForTimeout(1200);
const linkForm = page.locator("form", { has: page.locator("input[name=crmContactId]") });
await linkForm.locator("input[placeholder='Search CRM contacts']").fill(`Person${tag}`);
await page.locator("[role=option]", { hasText: `Person${tag}` }).first().click();
await linkForm.locator("button[type=submit]").click();
await page.waitForTimeout(1500);
await page.reload();
check((await page.locator(`text=Smoke Person${tag}`).count()) > 0, "PM linked on OPS project via CRM");
await shot("ops-contacts");

// Contact shows the project (A ↔ B read-only)
await page.goto(base + "/crm/contacts?q=" + `Person${tag}`);
await page.locator(`a:has-text("Person${tag}")`).first().click();
await page.waitForURL(/crm\/contacts\/c/);
await page.goto(page.url() + "?tab=projects");
check((await page.locator(`a[href="/ops/projects/${projectId}"]`).count()) > 0, "contact profile lists the OPS project");

// Merge the duplicate company pair
await page.goto(base + "/crm/duplicates");
const card = page.locator(".card", { hasText: `SMOKE BUILDERS ${tag} INC.` }).first();
await card.locator(`label:has-text("Smoke Builders ${tag} Ltd") input[type=radio]`).check();
await card.locator("input[name=reason]").fill("Same company entered twice (smoke)");
await card.locator("button:has-text('Merge')").click();
await page.waitForURL((u) => u.href.startsWith(companyUrl.replace(/\?.*$/, "")));
await page.goto(dupUrl);
await page.waitForLoadState("load");
check(page.url().startsWith(companyUrl.replace(/\?.*$/, "")), "merged record redirects to the survivor");
await shot("after-merge");

// Global search
await page.goto(`${base}/search?q=Person${tag}`);
check((await page.locator(`text=Smoke Person${tag}`).count()) > 0, "global search finds the contact");
await shot("search");
for (const p of ["/crm", "/crm/companies", "/crm/contacts", "/crm/duplicates?kind=CONTACT"]) {
  await page.goto(base + p);
  await shot(p.replace(/[/?=]/g, "_"));
}
console.log("console errors:", errors.length ? errors : "none");
await browser.close();
