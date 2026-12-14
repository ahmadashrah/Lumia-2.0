/**
 * Startup configuration check (web server and worker). In production any error stops the process before it serves
 * anything; warnings are logged. Values are never printed — only the names of the settings concerned.
 */
const KNOWN_NON_PRODUCTION = new Set([
  "dGVzdC1tYXN0ZXIta2V5LTMyLWJ5dGVzLWxvbmchISE=", // .env.test
  "dGVzdC1zZXNzaW9uLXNlY3JldC0zMi1ieXRlcyEhISE=",
]);

export function checkEnvironment(env: Record<string, string | undefined> = process.env) {
  const errors: string[] = [];
  const warnings: string[] = [];
  const prod = env.NODE_ENV === "production";

  if (!env.DATABASE_URL) errors.push("DATABASE_URL is not set.");
  else if (prod && /CHANGE_ME/.test(env.DATABASE_URL)) errors.push("DATABASE_URL still contains the example password.");

  const mk = env.LUMIA_MASTER_KEY ? Buffer.from(env.LUMIA_MASTER_KEY, "base64") : null;
  if (!mk) errors.push("LUMIA_MASTER_KEY is not set.");
  else if (mk.length !== 32) errors.push("LUMIA_MASTER_KEY must be 32 random bytes, base64-encoded.");
  if (!env.LUMIA_SESSION_SECRET) errors.push("LUMIA_SESSION_SECRET is not set.");
  else if (env.LUMIA_SESSION_SECRET.length < 32) errors.push("LUMIA_SESSION_SECRET must be at least 32 characters.");
  if (env.LUMIA_MASTER_KEY && env.LUMIA_MASTER_KEY === env.LUMIA_SESSION_SECRET) errors.push("LUMIA_MASTER_KEY and LUMIA_SESSION_SECRET must be different.");
  if (prod && (KNOWN_NON_PRODUCTION.has(env.LUMIA_MASTER_KEY ?? "") || KNOWN_NON_PRODUCTION.has(env.LUMIA_SESSION_SECRET ?? ""))) errors.push("Development/test keys must not be used in production.");

  if (env.STORAGE_DRIVER === "s3" && !env.S3_BUCKET) errors.push("STORAGE_DRIVER=s3 requires S3_BUCKET.");
  if (env.STORAGE_DRIVER && !["local", "s3"].includes(env.STORAGE_DRIVER)) errors.push("STORAGE_DRIVER must be local or s3.");

  if (prod) {
    if (env.LUMIA_FORCE_SANDBOX_PROVIDERS === "true") warnings.push("LUMIA_FORCE_SANDBOX_PROVIDERS=true: no real email, SMS or AI request will be made (expected for staging only).");
    if (!env.APP_URL?.startsWith("https://")) warnings.push("APP_URL is not https: sessions require TLS in production (secure cookies).");
    if ((env.MALWARE_SCANNER ?? "none") === "none") warnings.push("MALWARE_SCANNER=none: uploaded files are marked 'not virus-scanned'.");
  }
  return { errors, warnings };
}

export function assertEnvironment(process_: "web" | "worker") {
  const { errors, warnings } = checkEnvironment();
  for (const w of warnings) console.warn(`[lumia:${process_}] configuration warning: ${w}`);
  if (errors.length) {
    for (const e of errors) console.error(`[lumia:${process_}] configuration error: ${e}`);
    if (process.env.NODE_ENV === "production") throw new Error(`LUMIA ${process_} refused to start: ${errors.length} configuration error(s).`);
  }
}
