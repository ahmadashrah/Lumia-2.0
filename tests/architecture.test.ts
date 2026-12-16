import { describe, it, expect } from "vitest";
import { readFileSync, readdirSync, statSync } from "node:fs";
import path from "node:path";

/**
 * Architecture fitness test: enforces data ownership.
 * Code under src/modules/<module>/ may only use Prisma delegates for tables carrying that module's prefix.
 */
const OWNERSHIP: Record<string, string> = { platform: "plat_", ops: "ops_", crm: "crm_", tender: "tdr_", finance: "fin_", safety: "sfy_", integration: "plat_", dashboard: "__none__" };

function models(): Map<string, string> {
  const schema = readFileSync("prisma/schema.prisma", "utf8");
  const out = new Map<string, string>();
  const re = /model\s+(\w+)\s*\{([\s\S]*?)\n\}/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(schema))) {
    const map = /@@map\("([^"]+)"\)/.exec(m[2]);
    if (!map) throw new Error(`Model ${m[1]} lacks @@map with an ownership prefix`);
    out.set(m[1][0].toLowerCase() + m[1].slice(1), map[1]);
  }
  return out;
}

function walk(dir: string): string[] {
  return readdirSync(dir).flatMap((f) => {
    const p = path.join(dir, f);
    return statSync(p).isDirectory() ? walk(p) : /\.tsx?$/.test(f) ? [p] : [];
  });
}

describe("architecture: module data ownership", () => {
  const delegates = models();
  it("every model declares an ownership prefix", () => {
    for (const [, table] of delegates) expect(table).toMatch(/^(plat|ops|crm|tdr|fin|sfy)_/);
  });

  for (const mod of Object.keys(OWNERSHIP)) {
    it(`module '${mod}' only touches its own tables`, () => {
      let files: string[] = [];
      try {
        files = walk(`src/modules/${mod}`);
      } catch {
        return;
      }
      const violations: string[] = [];
      for (const f of files) {
        const src = readFileSync(f, "utf8");
        const re = /\b(?:db|tx|client|prisma)\.(\w+)\.(?:find\w*|create\w*|update\w*|upsert|delete\w*|count|aggregate|groupBy)\b/g;
        let m: RegExpExecArray | null;
        while ((m = re.exec(src))) {
          const table = delegates.get(m[1]);
          if (!table) continue;
          if (!table.startsWith(OWNERSHIP[mod])) violations.push(`${f}: ${m[1]} (${table})`);
        }
      }
      expect(violations).toEqual([]);
    });
  }

  it("app routes and pages never access the database directly", () => {
    const files = walk("src/app");
    const offenders = files.filter((f) => /from "@\/lib\/db"/.test(readFileSync(f, "utf8")));
    expect(offenders).toEqual([]);
  });
});
