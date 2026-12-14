import { describe, it, expect } from "vitest";
import { readFileSync, readdirSync, statSync } from "node:fs";
import path from "node:path";
import { checkEnvironment } from "@/lib/env";
import { databaseHealthy } from "@/modules/platform/health";
import nextConfig from "../next.config";

const good = {
  NODE_ENV: "production",
  DATABASE_URL: "postgresql://lumia:s3cret@db:5432/lumia",
  LUMIA_MASTER_KEY: Buffer.alloc(32, 7).toString("base64"),
  LUMIA_SESSION_SECRET: "x".repeat(48),
  APP_URL: "https://lumia.example",
  STORAGE_DRIVER: "local",
  MALWARE_SCANNER: "clamav",
};

describe("Phase 8 — hardening", () => {
  it("production refuses missing, weak, reused or test secrets; warns about sandbox, plain http and no malware scanner", () => {
    expect(checkEnvironment(good)).toEqual({ errors: [], warnings: [] });
    expect(checkEnvironment({ ...good, LUMIA_MASTER_KEY: undefined }).errors.join()).toMatch(/LUMIA_MASTER_KEY is not set/);
    expect(checkEnvironment({ ...good, LUMIA_MASTER_KEY: Buffer.alloc(16).toString("base64") }).errors.join()).toMatch(/32 random bytes/);
    expect(checkEnvironment({ ...good, LUMIA_SESSION_SECRET: "short" }).errors.join()).toMatch(/at least 32/);
    expect(checkEnvironment({ ...good, LUMIA_SESSION_SECRET: good.LUMIA_MASTER_KEY }).errors.join()).toMatch(/must be different/);
    expect(checkEnvironment({ ...good, LUMIA_MASTER_KEY: "dGVzdC1tYXN0ZXIta2V5LTMyLWJ5dGVzLWxvbmchISE=" }).errors.join()).toMatch(/test keys/);
    expect(checkEnvironment({ ...good, DATABASE_URL: "postgresql://lumia:CHANGE_ME@x/lumia" }).errors.join()).toMatch(/example password/);
    expect(checkEnvironment({ ...good, STORAGE_DRIVER: "s3" }).errors.join()).toMatch(/S3_BUCKET/);
    const w = checkEnvironment({ ...good, LUMIA_FORCE_SANDBOX_PROVIDERS: "true", APP_URL: "http://lumia.example", MALWARE_SCANNER: "none" }).warnings.join(" ");
    expect(w).toMatch(/no real email/);
    expect(w).toMatch(/not https/);
    expect(w).toMatch(/not virus-scanned/);
    // Error messages never contain the secret values.
    const leaked = checkEnvironment({ ...good, LUMIA_SESSION_SECRET: "short-secret-value" }).errors.join();
    expect(leaked).not.toContain("short-secret-value");
  });

  it("health probe reports the database without revealing anything else", async () => {
    expect(await databaseHealthy()).toBe(true);
    const { GET } = await import("@/app/api/health/route");
    const res = await GET();
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ status: "ok" });
    expect(res.headers.get("cache-control")).toBe("no-store");
  });

  it("security headers: CSP, no framing, no sniffing, HSTS", async () => {
    const rules = await nextConfig.headers!();
    const h = Object.fromEntries(rules[0].headers.map((x) => [x.key, x.value]));
    expect(h["X-Frame-Options"]).toBe("DENY");
    expect(h["X-Content-Type-Options"]).toBe("nosniff");
    expect(h["Strict-Transport-Security"]).toMatch(/max-age=\d+/);
    expect(h["Content-Security-Policy"]).toMatch(/frame-ancestors 'none'/);
    expect(h["Content-Security-Policy"]).toMatch(/object-src 'none'/);
    expect(nextConfig.poweredByHeader).toBe(false);
  });

  it("no code writes secrets to logs, renders raw HTML or updates the audit log", () => {
    const files: string[] = [];
    const walk = (d: string) => {
      for (const f of readdirSync(d)) {
        const p = path.join(d, f);
        if (statSync(p).isDirectory()) walk(p);
        else if (/\.(ts|tsx)$/.test(f)) files.push(p);
      }
    };
    walk("src");
    for (const f of files) {
      const src = readFileSync(f, "utf8");
      expect(src, f).not.toMatch(/dangerouslySetInnerHTML/);
      expect(src, f).not.toMatch(/console\.(log|error|warn|info)\([^)]*(password|secret|apiKey|token|MASTER_KEY)/i);
      expect(src, f).not.toMatch(/auditLog\.(update|delete|upsert)/);
    }
  });
});
