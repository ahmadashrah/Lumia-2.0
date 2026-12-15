// Accessibility check (axe-core, WCAG 2.1 A/AA rules) of the employee portal pages on a phone, English and Arabic.
// axe-core is not a project dependency: pass the path to axe.min.js (e.g. from `npm i axe-core` in a scratch folder).
// Prerequisites: npx tsx --env-file=.env e2e/fixture-phase2.ts
// Usage: node e2e/a11y-portal.mjs <baseUrl> <axeMinJsPath> <fieldEnEmail> <fieldEnTemp> <fieldArEmail> <fieldArTemp>
import { createRequire } from "node:module";
import { readFileSync } from "node:fs";
const require = createRequire(import.meta.url);
const { chromium, devices } = require("playwright");

const [base, axePath, enEmail, enTemp, arEmail, arTemp] = process.argv.slice(2);
const axe = readFileSync(axePath, "utf8");
const browser = await chromium.launch();
let total = 0;
for (const [lang, em, temp] of [["en", enEmail, enTemp], ["ar", arEmail, arTemp]]) {
  const ctx = await browser.newContext({ ...devices["Pixel 7"] });
  const f = await ctx.newPage();
  await f.goto(base + "/login");
  await f.fill("input[name=email]", em);
  await f.fill("input[name=password]", temp);
  await f.click("button[type=submit]");
  await f.waitForURL(/login\/password/);
  await f.fill("input[name=current]", temp);
  await f.fill("input[name=next]", "A11y-Check-Passw0rd-1");
  await f.fill("input[name=confirm]", "A11y-Check-Passw0rd-1");
  await f.click("button[type=submit]");
  await f.waitForURL((u) => u.pathname === "/field/welcome");
  const pages = ["/field/welcome"];
  await f.click(`button[name=lang][value=${lang}]`);
  await f.waitForURL((u) => u.pathname === "/field");
  const plan = await f.locator("a[href^='/field/plan/']").first().getAttribute("href");
  const project = await f.locator("a[href^='/field/project/']").first().getAttribute("href");
  pages.push("/field", plan, project, "/field/schedule", "/field/report", "/field/reports", "/field/photos", "/field/score", "/field/contacts", "/field/messages", "/field/messages/new", "/field/profile", "/field/profile/password");
  for (const p of pages.slice(1)) {
    await f.goto(base + p);
    await f.addScriptTag({ content: axe });
    const r = await f.evaluate(async () => (await window.axe.run(document, { runOnly: { type: "tag", values: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"] } })).violations.map((v) => ({ id: v.id, impact: v.impact, n: v.nodes.length, target: v.nodes[0]?.target.join(" ") })));
    total += r.length;
    console.log(r.length ? "FAIL:" : "ok:", `${lang} ${p}`, r.length ? JSON.stringify(r) : "no WCAG A/AA violations");
  }
  await ctx.close();
}
if (total) process.exitCode = 1;
await browser.close();
