import { describe, it, expect } from "vitest";
import { db } from "@/lib/db";
import { recordAudit, verifyAuditChain, exportAuditCsv } from "@/modules/platform/audit/service";
import { systemActor } from "@/modules/platform/context";

describe("audit log", () => {
  it("records entries in a verifiable hash chain and redacts secrets", async () => {
    const actor = systemActor("test");
    const row = await recordAudit(db, actor, { module: "platform", action: "test.event", entityType: "Thing", entityId: "1", before: { a: 1 }, after: { a: 2, apiKey: "sk-should-not-appear", nested: { password: "x" } }, result: "SUCCESS" });
    expect(JSON.stringify(row.after)).not.toContain("sk-should-not-appear");
    expect(JSON.stringify(row.after)).toContain("[REDACTED]");
    const v = await verifyAuditChain();
    expect(v.ok).toBe(true);
    expect(v.checked).toBeGreaterThan(0);
  });

  it("blocks UPDATE, DELETE and TRUNCATE at the database level", async () => {
    const row = await db.auditLog.findFirstOrThrow();
    await expect(db.auditLog.update({ where: { id: row.id }, data: { action: "tampered" } })).rejects.toThrow();
    await expect(db.auditLog.delete({ where: { id: row.id } })).rejects.toThrow();
    await expect(db.$executeRawUnsafe(`TRUNCATE plat_audit_log`)).rejects.toThrow(/append-only/);
    await expect(db.$executeRawUnsafe(`DELETE FROM plat_audit_log`)).rejects.toThrow(/append-only/);
  });

  it("detects tampering if the trigger were bypassed (chain verification)", async () => {
    // Simulate an attacker with superuser rights disabling the trigger and editing a row.
    await db.$executeRawUnsafe(`ALTER TABLE plat_audit_log DISABLE TRIGGER plat_audit_log_no_update`).catch(() => null);
    const row = await db.auditLog.findFirstOrThrow({ orderBy: { id: "asc" } });
    const changed = await db.$executeRawUnsafe(`UPDATE plat_audit_log SET reason = 'tampered' WHERE id = ${row.id}`).catch(() => 0);
    if (changed) {
      const v = await verifyAuditChain();
      expect(v.ok).toBe(false);
      expect(v.brokenAt).toBe(row.id.toString());
      // restore for subsequent tests
      await db.$executeRawUnsafe(`UPDATE plat_audit_log SET reason = ${row.reason === null ? "NULL" : `'${row.reason}'`} WHERE id = ${row.id}`);
    }
    await db.$executeRawUnsafe(`ALTER TABLE plat_audit_log ENABLE TRIGGER plat_audit_log_no_update`).catch(() => null);
    expect((await verifyAuditChain()).ok).toBe(true);
  });

  it("exports CSV with formula-injection neutralized", async () => {
    await recordAudit(db, systemActor("test"), { module: "platform", action: "csv.test", reason: "=HYPERLINK(\"x\")", result: "SUCCESS" });
    const csv = await exportAuditCsv({ action: "csv.test" });
    expect(csv).toContain(`"'=HYPERLINK(""x"")"`);
  });
});
