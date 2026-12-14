import { execSync } from "node:child_process";
import { config } from "dotenv";

/**
 * Applies migrations to the dedicated test database (non-destructive).
 * Tests create uniquely-named data, so repeated runs do not need a database reset.
 */
export default function setup() {
  const env = config({ path: ".env.test", override: true }).parsed ?? {};
  if (!env.DATABASE_URL?.includes("lumia_test")) throw new Error("Refusing to run tests against a non-test database");
  execSync("npx prisma migrate deploy", { stdio: "pipe", env: { ...process.env, ...env } });
  // Rate-limit counters are transient; reset them so repeated runs within an hour do not hit the limits.
  const url = env.DATABASE_URL.replace(/\?.*$/, "");
  execSync(`psql "${url}" -qc "DELETE FROM plat_rate_limit"`, { stdio: "pipe" });
}
