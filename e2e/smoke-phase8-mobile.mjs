// E2E sweep for Phase 8 (mobile optimization + regression):
//  A. CEO on a 390 px phone viewport: every main page and a detail page per module renders with no horizontal page
//     overflow (wide tables scroll inside their card), the menu opens, 0 console errors; the tender → CRM contact flow.
//  B. Field employee (Pixel 7, English and Arabic): first sign-in, today's plan and photo upload reachable within two
//     interactions from home, Arabic is right-to-left, no overflow, health probe.
// Prerequisites: npx tsx --env-file=.env e2e/fixture-phase2.ts (field users) and e2e/fixture-phase8.ts (tender).
// Usage: node e2e/smoke-phase8-mobile.mjs <baseUrl> <ceoEmail> <ceoPassword> <totpSecret> <tenderId> <fieldEnEmail> <fieldEnTemp> <fieldArEmail> <fieldArTemp> <outDir>
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const { chromium, devices } = require("playwright");
import otplib from "otplib";
const { authenticator } = otplib;

const [base, email, password, secret, tenderId, enEmail, enTemp, arEmail, arTemp, out = "."] = process.argv.slice(2);
const tag = Math.random().toString(36).slice(2, 7);
const browser = await chromium.launch();
const errors = [];
const check = (c, msg) => { console.log(c ? "ok:" : "FAIL:", msg); if (!c) process.exitCode = 1; };
const watch = (page, who) => {
  page.on("pageerror", (e) => errors.push(`${who} ${page.url()}: ${e.message}`));
  page.on("console", (m) => m.type() === "error" && errors.push(`${who} ${page.url()}: ${m.text()}`));
};
const overflow = (page) => page.evaluate(() => {
  const w = document.documentElement.clientWidth;
  const offenders = [...document.querySelectorAll("body *")].filter((el) => {
    const r = el.getBoundingClientRect();
    if (r.width === 0 || r.right <= w + 1) return false;
    for (let p = el.parentElement; p; p = p.parentElement) { const s = getComputedStyle(p); if (["auto", "scroll", "hidden"].includes(s.overflowX)) return false; }
    return true;
  }).slice(0, 3).map((el) => `${el.tagName.toLowerCase()}.${String(el.className).split(" ").slice(0, 3).join(".")}`);
  return { page: document.documentElement.scrollWidth > w + 1, offenders };
});

// ── A. CEO on a phone ────────────────────────────────────────────────────────────────────────────────────────
const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
const page = await ctx.newPage();
watch(page, "ceo");
await page.goto(base + "/login");
await page.fill("input[name=email]", email);
await page.fill("input[name=password]", password);
await page.click("button[type=submit]");
await page.waitForURL(/login\/mfa/);
await page.fill("input[name=code]", authenticator.generate(secret));
await page.click("button[type=submit]");
await page.waitForURL((u) => !u.pathname.startsWith("/login"));

const firstLink = async (path, re) => {
  await page.goto(base + path);
  const hrefs = await page.locator("main a[href]").evaluateAll((as) => as.map((a) => a.getAttribute("href")));
  return hrefs.find((h) => re.test(h ?? "")) ?? null;
};
const routes = ["/dashboard", "/ops", "/ops/projects", "/ops/schedule", "/ops/plans", "/ops/reports", "/ops/scores", "/ops/client-reports", "/ops/client-reports/new",
  "/crm", "/crm/companies", "/crm/contacts", "/crm/duplicates", "/tender", "/tender/list", "/tender/calendar", "/tender/reminders", "/tender/awards",
  "/finance", "/finance/projects", "/finance/purchase-orders", "/finance/expenses", "/finance/invoices", "/finance/periods", "/finance/settings",
  "/admin/users", "/admin/switches", "/admin/automations", "/admin/providers", "/admin/jobs", "/admin/messages", "/admin/audit", "/account", "/search?q=E2E"];
const details = [
  await firstLink("/ops/projects", /^\/ops\/projects\/[a-z0-9]+$/), await firstLink("/crm/companies", /^\/crm\/companies\/[a-z0-9]+$/),
  `/tender/${tenderId}`, await firstLink("/finance/projects", /^\/finance\/projects\/[a-z0-9]+$/), await firstLink("/ops/client-reports?status=ALL", /^\/ops\/client-reports\/[a-z0-9]+$/),
].filter(Boolean);
let clean = 0;
for (const r of [...routes, ...details]) {
  const res = await page.goto(base + r);
  await page.waitForLoadState("networkidle");
  const o = await overflow(page);
  const fine = (res?.status() ?? 0) < 400 && !o.page;
  if (fine) clean++; else console.log("FAIL:", `${r} status ${res?.status()} overflow ${o.page} ${o.offenders.join(", ")}`);
  if (!fine) process.exitCode = 1;
  if (["/dashboard", "/ops/projects", "/finance/invoices", "/admin/audit"].includes(r) || r.startsWith("/tender/") && r.length > 20) await page.screenshot({ path: `${out}/p8-mobile${r.replace(/[/?=]/g, "_")}.png`, fullPage: true });
}
check(clean === routes.length + details.length, `${clean}/${routes.length + details.length} pages render on a 390 px phone without page overflow`);
await page.goto(base + "/dashboard");
await page.click("button[aria-label='Open menu']");
check(await page.locator("div.fixed aside nav a[href='/finance']").isVisible(), "phone menu opens and shows the modules");
await page.keyboard.press("Escape");

// Tender → CRM contact (carried-forward feature)
await page.goto(`${base}/tender/${tenderId}`);
await page.locator("summary", { hasText: "Add a new CRM contact" }).click();
await page.fill("input[name=firstName]", "Sample");
await page.fill("input[name=lastName]", `Estimator ${tag}`);
await page.fill("input[name=email]", `estimator.${tag}@client.example`);
await page.click("button:has-text('Create contact in CRM')");
await page.waitForSelector("text=set as the client estimator");
await page.reload();
check((await page.locator("main").innerText()).includes(`Sample Estimator ${tag}`), "tender → CRM: contact created in CRM and shown as client estimator");
await ctx.close();

// ── B. Field employees on a phone ────────────────────────────────────────────────────────────────────────────
for (const [lang, em, temp] of [["en", enEmail, enTemp], ["ar", arEmail, arTemp]]) {
  const fctx = await browser.newContext({ ...devices["Pixel 7"] });
  const f = await fctx.newPage();
  watch(f, `field-${lang}`);
  await f.goto(base + "/login");
  await f.fill("input[name=email]", em);
  await f.fill("input[name=password]", temp);
  await f.click("button[type=submit]");
  await f.waitForURL(/login\/password/);
  await f.fill("input[name=current]", temp);
  await f.fill("input[name=next]", `Field-Sweep-Passw0rd-${tag}`);
  await f.fill("input[name=confirm]", `Field-Sweep-Passw0rd-${tag}`);
  await f.click("button[type=submit]");
  // Employee portal V2.1: the first sign-in asks for the language.
  await f.waitForURL((u) => u.pathname === "/field/welcome");
  await f.click(`button[name=lang][value=${lang}]`);
  await f.waitForURL((u) => u.pathname === "/field");
  check(!(await overflow(f)).page, `${lang}: field home fits the phone`);
  if (lang === "ar") check((await f.locator("html").getAttribute("dir")) === "rtl" || (await f.locator("[dir=rtl]").count()) > 0, "ar: right-to-left layout");
  // Interaction 1: open today's plan from home.
  await f.locator("a[href^='/field/plan/']").first().click();
  await f.waitForURL(/\/field\/plan\//);
  check(true, `${lang}: today's plan reached in 1 interaction`);
  check(!(await overflow(f)).page, `${lang}: plan page fits the phone`);
  await f.goto(base + "/field");
  // Interaction 1: photo upload screen; interaction 2: the camera/file input is right there.
  await f.locator("a[href^='/field/photos']").first().click();
  await f.waitForURL(/\/field\/photos/);
  const cam = f.locator("input[type=file][capture], input[type=file][accept*='image']");
  check((await cam.count()) > 0, `${lang}: photo upload (camera) reachable within 2 interactions`);
  for (const p of ["/field/report", "/field/score", "/field/reports"]) {
    await f.goto(base + p + (p === "/field/report" ? "" : ""));
    check(!(await overflow(f)).page, `${lang}: ${p} fits the phone`);
  }
  // Administrative and financial areas stay hidden/refused for field employees.
  const fin = await f.goto(base + "/finance");
  check((fin?.status() ?? 0) === 404 || !(await f.locator("main").innerText()).includes("Booked sales"), `${lang}: finance is not available to field employees`);
  await f.screenshot({ path: `${out}/p8-field-${lang}.png`, fullPage: true });
  await fctx.close();
}

const health = await (await fetch(base + "/api/health")).json();
check(health.status === "ok" && Object.keys(health).length === 1, "health probe answers {status:'ok'} only");
// 404s for the finance probe above are expected; ignore resource 404 console noise from that navigation only.
const real = errors.filter((e) => !/\/finance: Failed to load resource: the server responded with a status of 404/.test(e));
check(real.length === 0, `no console errors (${real.length})`);
if (real.length) console.log(real.slice(0, 8).join("\n"));
await browser.close();
