/**
 * Verifies a restored LUMIA database + storage (run by scripts/restore.sh; read-only).
 * Checks: applied migrations equal the backup's and the repository's, audit row count equals the backup's,
 * the audit hash chain is intact, and every stored file (local driver) exists with its recorded SHA-256.
 * Exit code 0 = verified; 1 = a check failed.
 */
import { readdirSync } from "node:fs";
import path from "node:path";
import { db } from "@/lib/db";
import { sha256Hex } from "@/lib/crypto";
import { verifyAuditChain } from "@/modules/platform/audit/service";
import { getStorage } from "@/modules/platform/files/storage";

async function main() {
  const failures: string[] = [];
  const applied = (await db.$queryRaw<{ migration_name: string }[]>`SELECT migration_name FROM _prisma_migrations WHERE finished_at IS NOT NULL AND rolled_back_at IS NULL ORDER BY migration_name`).map((r) => r.migration_name);
  const expected = (process.env.EXPECTED_MIGRATIONS ?? "").split(",").filter(Boolean);
  if (expected.length && expected.join(",") !== applied.join(",")) failures.push("applied migrations differ from the backup manifest");
  const repo = readdirSync(path.join(process.cwd(), "prisma", "migrations"), { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name).sort();
  const pending = repo.filter((m) => !applied.includes(m));
  const unknown = applied.filter((m) => !repo.includes(m));
  if (unknown.length) failures.push(`database has migrations this code does not know: ${unknown.join(", ")}`);

  const auditRows = await db.auditLog.count();
  if (process.env.EXPECTED_AUDIT_ROWS && Number(process.env.EXPECTED_AUDIT_ROWS) !== auditRows) failures.push(`audit rows ${auditRows} ≠ backup ${process.env.EXPECTED_AUDIT_ROWS}`);
  const chain = await verifyAuditChain();
  if (!chain.ok) failures.push(`audit hash chain broken at row ${chain.brokenAt}`);

  // The append-only / immutability protections must have been restored with the data.
  const PROTECTIONS = ["plat_audit_log_no_update", "plat_audit_log_no_truncate", "plat_company_project_immutable", "fin_expense_entry_no_update", "fin_expense_entry_no_truncate", "ops_message_no_update", "ops_message_no_truncate", "ops_schedule_item_change_no_update", "ops_drawdown_event_no_update", "ops_material_doc_revision_no_update", "sfy_signature_no_update", "sfy_hazard_event_no_update", "sfy_completion_no_update", "sfy_document_revision_guard", "sfy_test_attempt_guard"];
  const triggers = (await db.$queryRaw<{ tgname: string }[]>`SELECT tgname FROM pg_trigger WHERE NOT tgisinternal AND tgenabled <> 'D'`).map((t) => t.tgname);
  const missingProtections = PROTECTIONS.filter((t) => !triggers.includes(t));
  if (missingProtections.length) failures.push(`append-only protections missing: ${missingProtections.join(", ")}`);

  let filesChecked = 0;
  const fileProblems: string[] = [];
  if (process.env.STORAGE_DRIVER !== "s3") {
    const storage = getStorage();
    for (const f of await db.storedFile.findMany({ select: { id: true, storageKey: true, sha256: true } })) {
      try {
        if (sha256Hex(await storage.get(f.storageKey)) !== f.sha256) fileProblems.push(`${f.id}: content differs`);
      } catch {
        fileProblems.push(`${f.id}: missing`);
      }
      filesChecked++;
    }
    if (fileProblems.length) failures.push(`${fileProblems.length} stored file(s) missing or altered (first: ${fileProblems[0]})`);
  }

  const counts = await db.$queryRaw<{ t: string; n: bigint }[]>`
    SELECT relname AS t, n_live_tup AS n FROM pg_stat_user_tables WHERE schemaname = 'public' ORDER BY relname`;
  const report = {
    migrationsApplied: applied.length,
    migrationsPendingForThisCode: pending,
    auditRows,
    auditChain: chain.ok ? `intact (${chain.checked} rows)` : `BROKEN at ${chain.brokenAt}`,
    appendOnlyProtections: missingProtections.length ? "MISSING" : `active (${PROTECTIONS.length})`,
    filesChecked,
    tables: counts.length,
    result: failures.length ? "FAILED" : "VERIFIED",
    failures,
  };
  console.log(JSON.stringify(report, null, 2));
  if (pending.length) console.log(`Note: run "npm run db:migrate" against the restored database before starting this version (${pending.length} pending).`);
  process.exit(failures.length ? 1 : 0);
}

main().catch((e) => {
  console.error("[verify] error:", (e as Error).message);
  process.exit(1);
});
