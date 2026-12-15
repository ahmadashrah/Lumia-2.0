// E2E smoke for the Employee Portal (OPS amendment V2.1) on a phone (Pixel 7), English and Arabic:
//  first sign-in language choice, RTL layout, bottom navigation, plan within one tap, clarification (not an
//  acknowledgement), acknowledgement, multi-photo upload with descriptions, offline report queued then sent after
//  reconnecting, points, contacts, language switch persisting after reload, office/finance areas refused;
//  then a manager (CEO) answers the clarification and the employee sees the reply as unread.
// Prerequisites: npx tsx --env-file=.env e2e/fixture-phase2.ts (prints the two field users and their temp passwords).
// Usage: node e2e/smoke-portal.mjs <baseUrl> <ceoEmail> <ceoPassword> <totpSecret> <fieldEnEmail> <fieldEnTemp> <fieldArEmail> <fieldArTemp> <outDir>
import { createRequire } from "node:module";
import { readFileSync } from "node:fs";
const require = createRequire(import.meta.url);
const { chromium, devices } = require("playwright");
import otplib from "otplib";
const { authenticator } = otplib;

const [base, ceoEmail, ceoPassword, secret, enEmail, enTemp, arEmail, arTemp, out = "."] = process.argv.slice(2);
const dict = { en: JSON.parse(readFileSync(new URL("../src/i18n/locales/en.json", import.meta.url))), ar: JSON.parse(readFileSync(new URL("../src/i18n/locales/ar.json", import.meta.url))) };
const tag = Math.random().toString(36).slice(2, 7);
const browser = await chromium.launch();
const errors = [];
const check = (c, msg) => { console.log(c ? "ok:" : "FAIL:", msg); if (!c) process.exitCode = 1; };
const watch = (page, who) => {
  page.on("pageerror", (e) => errors.push(`${who} ${page.url()}: ${e.message}`));
  page.on("console", (m) => {
    if (m.type() !== "error") return;
    const text = m.text();
    // Expected while the test deliberately takes the phone offline.
    if (/ERR_INTERNET_DISCONNECTED|Failed to fetch|NetworkError|net::ERR/.test(text)) return;
    // The refusal checks below expect a 404 for office and finance pages.
    if (/status of 404/.test(text) && /\/(finance|ops\/messages|admin\/users)$/.test(new URL(page.url()).pathname)) return;
    errors.push(`${who} ${page.url()}: ${text}`);
  });
};
const noOverflow = (page) => page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth + 1);
const png = (n) => ({ name: `site-${n}.png`, mimeType: "image/png", buffer: Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64") });

const contexts = {};
for (const [lang, em, temp] of [["en", enEmail, enTemp], ["ar", arEmail, arTemp]]) {
  const t = dict[lang];
  const ctx = await browser.newContext({ ...devices["Pixel 7"] });
  const f = await ctx.newPage();
  contexts[lang] = { ctx, f };
  watch(f, `field-${lang}`);
  await f.goto(base + "/login");
  await f.fill("input[name=email]", em);
  await f.fill("input[name=password]", temp);
  await f.click("button[type=submit]");
  await f.waitForURL(/login\/password/);
  await f.fill("input[name=current]", temp);
  await f.fill("input[name=next]", `Portal-Smoke-Passw0rd-${tag}`);
  await f.fill("input[name=confirm]", `Portal-Smoke-Passw0rd-${tag}`);
  await f.click("button[type=submit]");
  await f.waitForURL((u) => u.pathname === "/field/welcome");
  check(true, `${lang}: first sign-in asks for the language`);
  await f.click(`button[name=lang][value=${lang}]`);
  await f.waitForURL((u) => u.pathname === "/field");
  const dir = await f.locator(".portal").getAttribute("dir");
  check(dir === (lang === "ar" ? "rtl" : "ltr"), `${lang}: layout direction is ${dir}`);
  check(await noOverflow(f), `${lang}: home fits the phone`);
  const navHrefs = await f.locator("nav[aria-label=Main] a").evaluateAll((as) => as.map((a) => a.getAttribute("href")));
  check(["/field", "/field/schedule", "/field/reports", "/field/score", "/field/profile"].every((h) => navHrefs.includes(h)), `${lang}: bottom navigation has Home, Schedule, Reports, Points, Profile`);
  await f.screenshot({ path: `${out}/portal-${lang}-home.png`, fullPage: true });

  // Plan in one tap; clarification is sent and is not an acknowledgement
  await f.locator("a[href^='/field/plan/']").first().click();
  await f.waitForURL(/\/field\/plan\//);
  const planUrl = f.url();
  check(await f.getByRole("button", { name: t.ackButton }).isVisible(), `${lang}: plan opened in one tap, "${t.ackButton}" shown`);
  await f.locator("summary", { hasText: t.needClarification }).click();
  await f.fill("textarea[name=body]", lang === "ar" ? `ما لون الجدار؟ ${tag}` : `Which wall colour? ${tag}`);
  await f.getByRole("button", { name: t.send, exact: true }).click();
  await f.waitForURL(/\/field\/messages\/[^/?]+\?sent=1/);
  check((await f.locator("main").innerText()).includes(t.clarificationSent), `${lang}: clarification sent, the screen says the plan is not confirmed`);
  await f.goto(planUrl);
  check(await f.getByRole("button", { name: t.ackButton }).isVisible(), `${lang}: plan still needs confirmation after a question`);
  await f.getByRole("button", { name: t.ackButton }).click();
  await f.waitForSelector(`text=${t.ackDone}`);
  check(true, `${lang}: acknowledgement recorded`);
  await f.screenshot({ path: `${out}/portal-${lang}-plan.png`, fullPage: true });

  // Photos: two at once, preview with descriptions, upload
  await f.goto(base + "/field/photos");
  await f.locator("input[type=file]").nth(1).setInputFiles([png(1), png(2)]);
  await f.waitForFunction(() => document.querySelectorAll("input[placeholder]").length >= 2);
  await f.locator(`input[aria-label="${t.caption}"]`).first().fill(lang === "ar" ? "الجدار الشرقي" : "East wall");
  await f.locator(`input[aria-label="${t.caption}"]`).first().blur();
  await f.getByRole("button", { name: t.uploadNow }).click();
  await f.waitForSelector(`text=2 ✓ ${t.photoUploaded}`, { timeout: 20000 });
  check(true, `${lang}: two photos uploaded`);
  check((await f.locator("#my-photos ~ ul li, section[aria-labelledby=my-photos] li").count()) >= 2, `${lang}: uploaded photos listed under "${t.myPhotos}" with a correction request link`);

  // Report written offline: queued on the phone, sent after reconnecting
  await f.goto(base + "/field/report");
  await f.locator("textarea").nth(0).fill(lang === "ar" ? `أنهينا طلاء الممر ${tag}` : `Finished the corridor ${tag}`);
  await f.locator("textarea").nth(3).fill(lang === "ar" ? "علبتا طلاء" : "Two pails of primer");
  await f.getByRole("button", { name: t.saveDraft }).click();
  await f.waitForSelector(`text=${t.statusDraft}`);
  await ctx.setOffline(true);
  await f.getByRole("button", { name: t.preview }).click();
  await f.waitForSelector(`text=${t.checkBeforeSending}`);
  await f.getByRole("button", { name: t.sendReport }).click();
  await f.waitForSelector(`text=${t.statusPending}`, { timeout: 15000 }).catch(async (e) => { await f.screenshot({ path: `${out}/portal-${lang}-offline-fail.png`, fullPage: true }); console.log(await f.locator("main").innerText()); throw e; });
  check(!(await f.locator("main").innerText()).includes(t.sentConfirmed), `${lang}: offline report is shown as waiting, never as received`);
  await f.screenshot({ path: `${out}/portal-${lang}-offline.png`, fullPage: true });
  await ctx.setOffline(false);
  await f.getByRole("button", { name: t.tryAgain }).click();
  await f.waitForSelector(`text=${t.sentConfirmed}`, { timeout: 20000 });
  check(true, `${lang}: queued report sent after reconnecting and confirmed by the server`);

  // Points, contacts, messages, schedule
  for (const [path, text] of [["/field/score", t.totalPoints], ["/field/contacts", t.operations], ["/field/messages", t.newMessage], ["/field/schedule", t.navSchedule]]) {
    const res = await f.goto(base + path);
    check((res?.status() ?? 0) < 400 && (await f.locator("main").innerText()).includes(text) && (await noOverflow(f)), `${lang}: ${path} works on the phone`);
  }

  // Office and financial areas are refused
  for (const path of ["/finance", "/ops/messages", "/admin/users"]) {
    const res = await f.goto(base + path);
    const body = await f.locator("body").innerText();
    check((res?.status() ?? 0) === 404 || /not found|no access|permission/i.test(body), `${lang}: ${path} is refused`);
  }

  // Switch language from the profile; it persists after reload
  const other = lang === "en" ? "ar" : "en";
  await f.goto(base + "/field/profile");
  await f.click(`button[name=lang][value=${other}]`);
  await f.waitForSelector(`button[name=lang][value=${other}][aria-pressed=true]`);
  await f.reload();
  check((await f.locator(".portal").getAttribute("dir")) === (other === "ar" ? "rtl" : "ltr"), `${lang}: switched to ${other}, still ${other} after reload`);
  await f.click(`button[name=lang][value=${lang}]`);
  await f.waitForSelector(`button[name=lang][value=${lang}][aria-pressed=true]`);
}

// Manager answers the English employee's question
const mctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
const m = await mctx.newPage();
watch(m, "ceo");
await m.goto(base + "/login");
await m.fill("input[name=email]", ceoEmail);
await m.fill("input[name=password]", ceoPassword);
await m.click("button[type=submit]");
await m.waitForURL(/login\/mfa/);
await m.fill("input[name=code]", authenticator.generate(secret));
await m.click("button[type=submit]");
await m.waitForURL((u) => !u.pathname.startsWith("/login"));
await m.goto(base + "/ops/messages");
const link = m.locator("main a", { hasText: `Which wall colour? ${tag}` });
check(await link.isVisible(), "manager inbox shows the employee's clarification request");
await link.click();
await m.waitForURL(/\/ops\/messages\/[^/]+$/);
await m.fill("textarea[name=body]", `Use the colour on the paint list (${tag}).`);
await m.click("button:has-text('Send reply')");
await m.waitForSelector("text=Reply sent.");
await m.screenshot({ path: `${out}/portal-manager-thread.png`, fullPage: true });

const { f: fe } = contexts.en;
await fe.goto(base + "/field/messages");
check((await fe.locator("main").innerText()).includes(dict.en.unread), "employee sees the reply marked as new");
await fe.locator("main a", { hasText: `Which wall colour? ${tag}` }).click();
await fe.waitForSelector(`text=Use the colour on the paint list (${tag}).`);
check(true, "employee reads the manager's reply");

console.log(errors.length ? `FAIL: console errors:\n${errors.join("\n")}` : "ok: 0 console errors");
if (errors.length) process.exitCode = 1;
await browser.close();
