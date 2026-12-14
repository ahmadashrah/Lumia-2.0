// E2E smoke for the field interface (mobile viewport): first sign-in password change → home → plan ack →
// offline report (queued on device, NOT sent) → back online → confirmed by server → paint/drawings/score/reports.
// Usage: node e2e/smoke-phase2-field.mjs <baseUrl> <email> <tempPassword> <outDir> <prefix>
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const { chromium, devices } = require("playwright");

const [base, email, temp, out = ".", prefix = "en"] = process.argv.slice(2);
const NEWPW = "Field-Smoke-Passw0rd-42";
const browser = await chromium.launch();
const ctx = await browser.newContext({ ...devices["Pixel 7"] });
const page = await ctx.newPage();
const errors = [];
page.on("pageerror", (e) => errors.push(e.message));
page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
const shot = (n) => page.screenshot({ path: `${out}/p2-${prefix}-${n}.png`, fullPage: true });
const check = (cond, msg) => { if (!cond) { console.log("FAIL:", msg); process.exitCode = 1; } else console.log("ok:", msg); };

await page.goto(base + "/login");
await page.fill("input[name=email]", email);
await page.fill("input[name=password]", temp);
await page.click("button[type=submit]");
await page.waitForURL(/login\/password/);
await page.fill("input[name=current]", temp);
const pwInputs = page.locator("input[type=password]");
const n = await pwInputs.count();
await page.fill("input[name=next]", NEWPW); await page.fill("input[name=confirm]", NEWPW); void n;
await page.click("button[type=submit]");
await page.waitForURL((u) => u.pathname.startsWith("/field"));
check(page.url().endsWith("/field"), "field employee lands on /field");
const dir = await page.locator("[dir]").first().getAttribute("dir");
check(dir === (prefix === "ar" ? "rtl" : "ltr"), `direction is ${dir}`);
await shot("home");

// Plan in one tap, acknowledge
await page.locator('a[href^="/field/plan/"]').first().click();
await page.waitForURL(/field\/plan\//);
await shot("plan");
await page.locator("form button[type=submit]").click();
await page.waitForTimeout(1500);
await page.reload();
check((await page.locator("text=/" + (prefix === "ar" ? "لقد أكدت" : "You confirmed") + "/").count()) > 0, "plan acknowledged and shown as confirmed");

// Offline report → queued only
await page.goto(base + "/field");
await page.locator('a[href^="/field/report"]').first().click();
await page.waitForURL(/field\/report/);
await page.waitForSelector("textarea");
await page.locator("textarea").first().fill(prefix === "ar" ? "تم دهان الممر — اختبار" : "Painted corridor — smoke test");
await page.waitForTimeout(300);
await ctx.setOffline(true);
await page.locator("form button[type=submit]").first().click();
await page.waitForTimeout(1500);
const queuedText = prefix === "ar" ? "لم يُرسل بعد" : "NOT sent yet";
check((await page.locator(`text=${queuedText}`).count()) > 0, "offline submission shown as saved on phone, NOT sent");
await shot("report-offline");
// Survives reload (still offline → cannot reload network page; go online first then check queue still there before retry)
await ctx.setOffline(false);
await page.reload();
await page.waitForSelector("textarea");
await page.waitForTimeout(800);
check((await page.locator(`text=${queuedText}`).count()) > 0, "queued report persisted on device after reload");
await page.locator("div[role=alert] button").first().click();
await page.waitForTimeout(2500);
const okText = prefix === "ar" ? "استلم المكتب التقرير" : "Report received by the office";
check((await page.locator(`text=${okText}`).count()) > 0, "after reconnect: server-confirmed receipt shown");
await shot("report-sent");
// Retry the same queue again (nothing left) — ensure only one report exists on /field/reports
await page.goto(base + "/field/reports");
const rows = await page.locator('a[href^="/field/reports/"]').count();
check(rows === 1, `exactly one report on server (got ${rows})`);
await shot("reports");

const projectHref = await page.goto(base + "/field").then(() => page.locator('a[href^="/field/paint/"]').first().getAttribute("href"));
await page.goto(base + projectHref);
check((await page.locator("text=SW-0000").count()) > 0, "paint colours visible");
await shot("paint");
await page.goto(base + projectHref.replace("/paint/", "/drawings/"));
await shot("drawings");
await page.goto(base + "/field/score");
await shot("score");
await page.goto(base + "/field/photos");
await shot("photos");
// Field employee cannot open management pages
const r = await page.goto(base + "/ops/projects");
check(r.status() === 404, `field user gets 404 on /ops/projects (got ${r.status()})`);
console.log("console errors:", errors.length ? errors : "none");
await browser.close();
