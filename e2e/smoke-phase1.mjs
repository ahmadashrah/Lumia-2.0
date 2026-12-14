// E2E smoke: CEO sign-in → MFA enrollment → admin pages. Usage: node e2e/smoke-phase1.mjs <baseUrl> <email> <password> <outDir>
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const { chromium } = require("playwright");
import otplib from "otplib";
const { authenticator } = otplib;

const [base = "http://localhost:3100", email, password, out = ".", existingSecret] = process.argv.slice(2);
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1400, height: 900 } });
const errors = [];
page.on("pageerror", (e) => errors.push(e.message));
page.on("console", (m) => m.type() === "error" && errors.push(m.text() + " @ " + (m.location()?.url ?? "")));

await page.goto(base + "/");
await page.fill('input[name=email]', email);
await page.fill('input[name=password]', password);
await page.click('button[type=submit]');
await page.waitForURL(/login\/(mfa-setup|mfa)|dashboard|admin|account/);
let secret = existingSecret ?? null;
if (page.url().endsWith("/login/mfa")) {
  await page.fill('input[name=code]', authenticator.generate(secret));
  await page.click('button[type=submit]');
}
if (page.url().includes("mfa-setup")) {
  secret = (await page.locator("p.font-mono").innerText()).trim();
  await page.fill('input[name=code]', authenticator.generate(secret));
  await page.click('button[type=submit]');
  await page.waitForURL((u) => !u.pathname.startsWith("/login"));
}
await page.waitForTimeout(1500);
console.log("after-mfa url:", page.url());
const PATHS = process.env.SMOKE_PATHS ? process.env.SMOKE_PATHS.split(",") : ["/admin/users", "/admin/switches", "/admin/audit", "/account"];
for (const path of PATHS) {
  await page.goto(base + path);
  await page.waitForLoadState("load");
  const h1 = await page.locator("h1").first().innerText();
  console.log(path, "→", h1);
  await page.screenshot({ path: `${out}/p1${path.replace(/\//g, "_")}.png`, fullPage: false });
}
console.log("secret:", secret);
console.log("console errors:", errors.length ? errors : "none");
await browser.close();
