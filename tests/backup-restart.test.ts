import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, writeFileSync, readdirSync, rmSync, chmodSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { PrismaClient } from "@prisma/client";
import { db } from "@/lib/db";
import { recordAudit } from "@/modules/platform/audit/service";
import { enqueueJob, registerJobHandler, runDueJobs } from "@/modules/platform/jobs/service";
import { queueMessage, sendDueMessages, sendMessage } from "@/modules/platform/messages/service";
import { saveProvider, setProviderActive } from "@/modules/platform/providers/service";
import { ceo, resetSwitches, setSwitchRaw, uid } from "./helpers";

const SOURCE_URL = process.env.DATABASE_URL!;
const base = SOURCE_URL.replace(/\/[^/?]+(\?.*)?$/, "");
const pgEnv = { ...process.env };

describe("Phase 8 — encrypted backup and tested restoration", () => {
  const tag = uid().replace(/[^a-z0-9]/gi, "").toLowerCase();
  const scratch = `lumia_restore_${tag}`;
  const scratchUrl = `${base}/${scratch}?schema=public`;
  let dir: string;
  let pass: string;
  let backupFile: string;

  beforeAll(() => {
    // Safety: only ever reads the test database and writes into a scratch database this test creates.
    expect(SOURCE_URL).toMatch(/\/lumia_test(\?|$)/);
    dir = mkdtempSync(path.join(tmpdir(), "lumia-backup-"));
    pass = path.join(dir, "passphrase");
    writeFileSync(pass, `test-passphrase-${tag}-0123456789`);
    chmodSync(pass, 0o600);
  });
  afterAll(() => {
    for (const name of [scratch, `${scratch}_b`]) spawnSync("dropdb", ["--if-exists", name], { env: { ...pgEnv, PGHOST: "localhost", PGUSER: "lumia", PGPASSWORD: "lumia_dev" } });
    rmSync(dir, { recursive: true, force: true });
  });

  it("backs up the database and files into one encrypted archive; restores it into an empty database and verifies it", async () => {
    await recordAudit(db, (await ceo()).actor, { module: "platform", action: "backup.test_marker", entityType: "Test", entityId: tag, result: "SUCCESS" });
    const out = execFileSync("bash", ["scripts/backup.sh", "--out", path.join(dir, "out")], { env: { ...pgEnv, LUMIA_BACKUP_PASSPHRASE_FILE: pass }, encoding: "utf8" });
    expect(out).toMatch(/\[backup\] done/);
    backupFile = path.join(dir, "out", readdirSync(path.join(dir, "out")).find((f) => f.endsWith(".tar.enc"))!);
    // Encrypted: no plaintext table names or the marker in the archive.
    const raw = execFileSync("bash", ["-c", `grep -c -a -e plat_audit_log -e ${tag} "${backupFile}" || true`], { encoding: "utf8" }).trim();
    expect(raw).toBe("0");

    execFileSync("createdb", [scratch], { env: { ...pgEnv, PGHOST: "localhost", PGUSER: "lumia", PGPASSWORD: "lumia_dev" } });
    const res = spawnSync("bash", ["scripts/restore.sh", backupFile, "--target-db", scratchUrl, "--target-storage", path.join(dir, "restored-storage")], { env: { ...pgEnv, LUMIA_BACKUP_PASSPHRASE_FILE: pass }, encoding: "utf8" });
    expect(res.status, res.stderr + res.stdout).toBe(0);
    expect(res.stdout).toMatch(/"result": "VERIFIED"/);
    expect(res.stdout).toMatch(/"appendOnlyProtections": "active/);

    // The restored copy works as a database for the application (a "restart" on restored data).
    const restored = new PrismaClient({ datasources: { db: { url: scratchUrl } } });
    try {
      expect(await restored.auditLog.count({ where: { action: "backup.test_marker", entityId: tag } })).toBe(1);
      expect(await restored.user.count()).toBe(await db.user.count());
      expect(await restored.storedFile.count()).toBe(await db.storedFile.count());
      // Append-only protection is active in the restored database.
      await expect(restored.$executeRawUnsafe(`UPDATE plat_audit_log SET reason = 'x' WHERE "entityId" = '${tag}'`)).rejects.toThrow();
    } finally {
      await restored.$disconnect();
    }
  }, 240_000);

  it("refuses to overwrite: a non-empty target database, a wrong passphrase and an altered file are rejected", () => {
    const env = { ...pgEnv, LUMIA_BACKUP_PASSPHRASE_FILE: pass };
    const nonEmpty = spawnSync("bash", ["scripts/restore.sh", backupFile, "--target-db", scratchUrl, "--target-storage", path.join(dir, "s2")], { env, encoding: "utf8" });
    expect(nonEmpty.status).toBe(4);
    expect(nonEmpty.stderr).toMatch(/not empty/);
    // The test database itself is never a valid restore target.
    const live = spawnSync("bash", ["scripts/restore.sh", backupFile, "--target-db", SOURCE_URL, "--target-storage", path.join(dir, "s3")], { env, encoding: "utf8" });
    expect(live.status).toBe(4);

    const wrong = path.join(dir, "wrong");
    writeFileSync(wrong, "definitely-not-the-passphrase");
    execFileSync("createdb", [`${scratch}_b`], { env: { ...pgEnv, PGHOST: "localhost", PGUSER: "lumia", PGPASSWORD: "lumia_dev" } });
    const bad = spawnSync("bash", ["scripts/restore.sh", backupFile, "--target-db", `${base}/${scratch}_b`, "--target-storage", path.join(dir, "s4")], { env: { ...pgEnv, LUMIA_BACKUP_PASSPHRASE_FILE: wrong }, encoding: "utf8" });
    expect(bad.status).toBe(3);
    expect(bad.stderr).toMatch(/could not be decrypted/);

    const altered = path.join(dir, "altered.tar.enc");
    execFileSync("bash", ["-c", `cp "${backupFile}" "${altered}" && cp "${backupFile}.sha256" "${altered}.sha256" && printf X | dd of="${altered}" bs=1 seek=4000 conv=notrunc 2>/dev/null`]);
    const tampered = spawnSync("bash", ["scripts/restore.sh", altered, "--target-db", scratchUrl, "--target-storage", path.join(dir, "s5")], { env, encoding: "utf8" });
    expect(tampered.status).toBe(3);
    expect(tampered.stderr).toMatch(/damaged or altered/);
  });
});

describe("Phase 8 — application restart", () => {
  const tag = uid();
  const KEY = "automation.tender.deadline_reminders";
  beforeAll(async () => {
    await resetSwitches();
    await setSwitchRaw(KEY, true);
  });
  afterAll(async () => {
    await resetSwitches();
  });

  it("a job interrupted mid-run by a restart is re-queued and completes exactly once (idempotent receiver)", async () => {
    let runs = 0;
    registerJobHandler(`test.restart.${tag}`, { async run() { runs++; return { label: "ok" }; } });
    const { job } = await db.$transaction((tx) => enqueueJob(tx, { kind: `test.restart.${tag}`, idempotencyKey: `restart-${tag}`, correlationId: tag, automationKey: KEY, payload: {}, source: { module: "tender", type: "Test", id: tag } }));
    // Simulate a worker that claimed the job and died 15 minutes ago.
    await db.integrationJob.update({ where: { id: job.id }, data: { status: "RUNNING", lockedAt: new Date(Date.now() - 15 * 60_000), attempts: 1 } });
    await runDueJobs(200);
    const after = await db.integrationJob.findUniqueOrThrow({ where: { id: job.id }, include: { events: true } });
    expect(after.status).toBe("SUCCEEDED");
    expect(runs).toBe(1);
    expect(after.events.map((e) => e.event)).toContain("RECOVERED");
    await runDueJobs(200);
    expect(runs).toBe(1);
  });

  it("a message interrupted mid-send by a restart becomes UNCERTAIN and is never resent automatically", async () => {
    const boss = await ceo();
    const sb = await saveProvider(boss.actor, null, { name: `Sandbox restart ${tag}`, kind: "SANDBOX_EMAIL", config: { simulate: "SENT" } });
    await setProviderActive(boss.actor, sb.id, true);
    const { message } = await db.$transaction((tx) => queueMessage(tx, { idempotencyKey: `restart-msg-${tag}`, correlationId: tag, channel: "EMAIL", automationKey: KEY, toAddress: `ops.${tag}@ashrah.local`, subject: "Reminder", body: "Restart test", source: { module: "tender", type: "Test", id: tag } }));
    await db.outboundMessage.update({ where: { id: message.id }, data: { status: "SENDING", lockedAt: new Date(Date.now() - 15 * 60_000), attempts: 1 } });
    await sendDueMessages(200);
    expect((await db.outboundMessage.findUniqueOrThrow({ where: { id: message.id } })).status).toBe("UNCERTAIN");
    await sendDueMessages(200);
    expect(await sendMessage(message.id)).toBeNull();
    expect((await db.outboundMessage.findUniqueOrThrow({ where: { id: message.id } })).status).toBe("UNCERTAIN");
  });
});

describe("Phase 8 — rate limits", () => {
  it("server actions, AI requests and exports are limited per user; exceeding a limit is refused, not queued", async () => {
    const { LIMITS, limitFor } = await import("@/modules/platform/ratelimit");
    const saved = { ...LIMITS.aiPerUser };
    LIMITS.aiPerUser = { limit: 2, windowSeconds: 3600 };
    try {
      const who = `limit-test-${uid()}`;
      await limitFor("aiPerUser", who);
      await limitFor("aiPerUser", who);
      await expect(limitFor("aiPerUser", who)).rejects.toMatchObject({ code: "RATE_LIMITED" });
      // Another user is unaffected.
      await expect(limitFor("aiPerUser", `${who}-other`)).resolves.toBeGreaterThanOrEqual(0);
    } finally {
      LIMITS.aiPerUser = saved;
    }
  });
});
