// E2E smoke for Phase 7: Sandbox AI provider (CEO) → client report prepared manually while the AI switch is OFF
// (AI button disabled with its reason) → AI switch ON → Rewrite with AI (draft only, run history, prompt version) →
// approve the exact email → an edit clears the approval → approve again → send (sandbox) → Command Centre renders every
// section, a module switched off shows "Unavailable" (not zeros) while the rest stays available → AI switch back OFF.
// Prerequisite: npx tsx --env-file=.env e2e/fixture-phase7.ts  (prints {projectId, date, tag, contactEmail})
// Usage: node e2e/smoke-phase7.mjs <baseUrl> <ceoEmail> <ceoPassword> <totpSecret> <projectId> <date> <contactEmail> <outDir>
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const { chromium } = require("playwright");
import otplib from "otplib";
const { authenticator } = otplib;

const [base, email, password, secret, projectId, date, contactEmail, out = "."] = process.argv.slice(2);
const tag = Math.random().toString(36).slice(2, 7);
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1400, height: 900 } });
const errors = [];
page.on("pageerror", (e) => errors.push(e.message));
page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
const check = (c, msg) => { console.log(c ? "ok:" : "FAIL:", msg); if (!c) process.exitCode = 1; };
const shot = (n) => page.screenshot({ path: `${out}/p7-${n}.png`, fullPage: true });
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
const setSwitch = async (label, on) => {
  await page.goto(base + "/admin/switches");
  const row = page.locator("li", { hasText: label });
  const btn = row.locator(`button:has-text('${on ? "Turn ON" : "Turn OFF"}')`);
  if (await btn.count()) await confirm(btn, `E2E ${tag}: ${on ? "enable" : "disable"} for smoke test`);
  await page.reload();
  return (await row.innerText()).includes(on ? "ON" : "OFF");
};

await page.goto(base + "/login");
await page.fill("input[name=email]", email);
await page.fill("input[name=password]", password);
await page.click("button[type=submit]");
await page.waitForURL(/login\/mfa/);
await page.fill("input[name=code]", authenticator.generate(secret));
await page.click("button[type=submit]");
await page.waitForURL((u) => !u.pathname.startsWith("/login"));

// 0. Make sure the AI switch starts OFF (default), then add + activate a Sandbox AI provider.
check(await setSwitch("OPS client report writer (AI)", false), "AI report writer switch is OFF");
await page.goto(base + "/admin/providers");
const aiDetails = page.locator("details", { hasText: "Sandbox AI" });
await aiDetails.locator("summary").click();
await aiDetails.locator("input[name=name]").fill(`E2E sandbox AI ${tag}`);
check((await aiDetails.locator("select[name='config.simulate'] option").allInnerTexts()).some((t) => t.includes("Copy the original text")), "Sandbox AI offers its own simulation modes");
await aiDetails.locator("button:has-text('Add provider')").click();
await page.waitForSelector(`text=E2E sandbox AI ${tag}`);
const provCard = page.locator("section, div.card, article").filter({ hasText: `E2E sandbox AI ${tag}` }).filter({ has: page.locator("button:has-text('Make active')") }).last();
await confirm(provCard.locator("button:has-text('Make active')"));
check((await page.locator("text=Active for AI").count()) >= 1, "Sandbox AI provider made active");
const anth = page.locator("details", { hasText: "Anthropic Claude" });
await anth.locator("summary").click();
check((await anth.innerText()).toLowerCase().includes("model"), "Anthropic provider form asks for a model (API key stored encrypted)");
await shot("providers");

// 1. New client report: AI unavailable while the switch is OFF; prepare manually.
await page.goto(`${base}/ops/client-reports/new?projectId=${projectId}&date=${date}`);
await page.waitForSelector("text=Employee reports");
check(await page.locator("button:has-text('Draft with AI')").isDisabled(), "Draft with AI is disabled while the switch is OFF");
check((await main()).includes("The AI report writer is switched off"), "the reason is shown");
check((await main()).includes(contactEmail), "the project's client contact is the proposed recipient");
await page.locator("input[name=photoId]").first().check();
await shot("new");
await page.click("button:has-text('Prepare manually')");
await page.waitForURL(/\/ops\/client-reports\/[a-z0-9]+$/);
const reportUrl = page.url();
let t = await main();
check(t.includes("Manual draft") && t.includes("Draft"), "manual draft created");
check(t.includes("تم دهان ١٢ شقة") && t.includes("Water leak at unit 407"), "original employee text shown beside the draft");
check(t.includes("The AI was not used for this report"), "no AI run recorded for a manual draft");
check(t.includes("AI rewriting unavailable"), "Rewrite with AI unavailable while OFF");

// 2. Switch the AI writer ON (CEO) and rewrite.
check(await setSwitch("OPS client report writer (AI)", true), "AI report writer switched ON by the CEO");
await page.goto(reportUrl);
await page.click("button:has-text('Rewrite with AI')");
await page.waitForSelector("text=AI draft applied");
await page.reload();
t = await main();
check(t.includes("AI-assisted draft"), "draft marked AI-assisted");
check(t.includes("ops-client-report-v1") && t.includes("Applied"), "AI run recorded with prompt version and outcome");
check(t.includes("Draft") && !t.includes("Approved —"), "AI output stays a draft (never approved or sent by AI)");
await shot("ai-draft");

// 3. Approve, then an edit clears the approval.
await confirm(page.locator("button:has-text('Approve this exact email')"));
await page.reload();
check((await main()).includes("Approved — not sent"), "approved");
check((await main()).includes("exactly what will be sent"), "approved email preview shown");
const body = page.locator("textarea[name=body]");
await body.fill((await body.inputValue()) + "\nE2E edit " + tag);
await page.click("button:has-text('Save draft')");
await page.waitForSelector("text=approval was cleared");
await page.reload();
t = await main();
check(t.includes("Not approved") && !t.includes("Approved — not sent"), "editing after approval returned the report to draft");
check(t.includes(`E2E edit ${tag}`), "edit saved");

// 4. Approve again and send (sandbox provider; nothing leaves the system).
await confirm(page.locator("button:has-text('Approve this exact email')"));
await page.reload();
await confirm(page.locator("button:has-text('Send to client')"));
await page.reload();
t = await main();
check(t.includes("Sent") && t.includes(contactEmail), "sent to the approved recipient");
await shot("sent");

await page.goto(base + "/ops/client-reports?status=SENT");
check((await main()).includes(`E2E Client Report Tower`), "client report listed as sent");

// 5. Command Centre.
await page.goto(base + "/dashboard");
t = await main();
for (const s of ["Operations", "Clients & contacts", "Tenders", "Finance", "Provider health", "Automation execution", "Switches", "Users & audit"]) check(t.includes(s), `Command Centre shows ${s}`);
check(t.includes("AI (client report writer)"), "provider health includes the AI channel");
check(await page.locator("button:has-text('Emergency stop')").count() === 1, "emergency stop control present");
check(t.includes("never combined"), "finance totals labelled per currency");
await shot("dashboard");
check(await setSwitch("System B — CRM", false), "CRM module switched OFF");
await page.goto(base + "/dashboard");
t = await main();
check(/Clients & contacts[\s\S]*Unavailable — Module switched off by the CEO/.test(t), "CRM section shows Unavailable (not zeros)");
check(t.toLowerCase().includes("active projects") && t.toLowerCase().includes("booked sales"), "other sections unaffected");
await shot("dashboard-crm-off");
check(await setSwitch("System B — CRM", true), "CRM module switched back ON");

// 6. Restore the default: AI OFF.
check(await setSwitch("OPS client report writer (AI)", false), "AI report writer switched back OFF");

// 7. Mobile view of the client report.
await page.setViewportSize({ width: 390, height: 844 });
await page.goto(reportUrl);
await shot("mobile-report");
check((await main()).includes("Original employee text"), "client report readable on mobile");

check(errors.length === 0, `no console errors (${errors.length})`);
if (errors.length) console.log(errors.slice(0, 5).join("\n"));
await browser.close();
