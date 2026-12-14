import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { db } from "@/lib/db";
import { D } from "@/lib/money";
import { getCommandCentre } from "@/modules/dashboard/service";
import { createFinProject } from "@/modules/finance/projects";
import { enqueueJob, registerJobHandler, runJob } from "@/modules/platform/jobs/service";
import { queueMessage, sendMessage } from "@/modules/platform/messages/service";
import { saveProvider, setProviderActive } from "@/modules/platform/providers/service";
import { ceo, makeUser, resetSwitches, setSwitchRaw, uid } from "./helpers";

describe("Phase 7 — CEO Command Centre", () => {
  const tag = uid();
  let boss: Awaited<ReturnType<typeof ceo>>;

  beforeAll(async () => {
    await resetSwitches();
    boss = await ceo();
  });
  afterAll(async () => {
    await resetSwitches();
  });

  it("requires the CEO or platform.dashboard.read; other viewers see only sections their own permissions allow", async () => {
    const nobody = await makeUser("MANAGER", ["ops.access", "crm.read", "finance.read"]);
    await expect(getCommandCentre(nobody.actor)).rejects.toMatchObject({ code: "FORBIDDEN" });
    const denied = await db.auditLog.findFirst({ where: { actorUserId: nobody.user.id, action: "dashboard.read", result: "DENIED" } });
    expect(denied).not.toBeNull();

    const exec = await makeUser("EXECUTIVE", ["platform.dashboard.read", "crm.read"]);
    const cc = await getCommandCentre(exec.actor);
    expect(cc.crm.state).toBe("ok");
    for (const s of [cc.ops, cc.tender, cc.finance, cc.providers, cc.jobs, cc.messages, cc.switches, cc.automations, cc.users]) expect(s.state).toBe("hidden");
  });

  it("a module that is off is reported as unavailable (not zero) and does not affect the other sections", async () => {
    await setSwitchRaw("module.crm", false);
    try {
      const cc = await getCommandCentre(boss.actor);
      expect(cc.crm).toMatchObject({ state: "unavailable", reason: expect.stringMatching(/switched off/) });
      for (const s of [cc.ops, cc.tender, cc.finance, cc.providers, cc.switches]) expect(s.state).toBe("ok");
    } finally {
      await setSwitchRaw("module.crm", true);
    }
    await setSwitchRaw("integration.dashboard.summaries", false);
    try {
      const cc = await getCommandCentre(boss.actor);
      for (const s of [cc.ops, cc.crm, cc.tender, cc.finance]) expect(s.state).toBe("unavailable");
      // Platform administration stays reachable for the CEO.
      expect(cc.switches.state).toBe("ok");
    } finally {
      await setSwitchRaw("integration.dashboard.summaries", true);
    }
  });

  it("financial totals are kept per currency and never combined", async () => {
    const before = await getCommandCentre(boss.actor);
    if (before.finance.state !== "ok") throw new Error("finance unavailable");
    const booked0 = before.finance.data.bookedSales;
    await createFinProject(boss.actor, { name: `CC CAD ${tag}`, currency: "CAD", originalContractValue: "1000.10" });
    await createFinProject(boss.actor, { name: `CC USD ${tag}`, currency: "USD", originalContractValue: "250.05" });
    const after = await getCommandCentre(boss.actor);
    if (after.finance.state !== "ok") throw new Error("finance unavailable");
    const booked1 = after.finance.data.bookedSales;
    const delta = (c: string) => (booked1.get(c) ?? new D(0)).minus(booked0.get(c) ?? new D(0)).toFixed(2);
    expect(delta("CAD")).toBe("1000.10");
    expect(delta("USD")).toBe("250.05");
    for (const k of booked1.keys()) expect(k).toMatch(/^[A-Z]{3}$/);
  });

  it("the Command Centre stores nothing: reading it creates no business records", async () => {
    const counts = async () => Promise.all([db.integrationJob.count(), db.outboundMessage.count(), db.finProject.count(), db.opsProject.count()]);
    const a = await counts();
    await getCommandCentre(boss.actor);
    expect(await counts()).toEqual(a);
  });
});

describe("Phase 7 — emergency shutdown during execution", () => {
  const tag = uid();
  const KEY = "automation.tender.deadline_reminders";

  beforeAll(async () => {
    await resetSwitches();
    await setSwitchRaw(KEY, true);
  });
  afterAll(async () => {
    await resetSwitches();
  });

  it("jobs: a shutdown switched on while a batch runs suspends every remaining job; none is replayed silently", async () => {
    const ran: string[] = [];
    registerJobHandler(`test.shutdown.${tag}`, {
      async run(job) {
        ran.push(job.id);
        // The emergency stop is pressed while this first job is executing.
        if (ran.length === 1) await setSwitchRaw("global.automation_shutdown", true);
        return { label: "done" };
      },
    });
    const ids: string[] = [];
    for (let i = 0; i < 3; i++) {
      const { job } = await db.$transaction((tx) => enqueueJob(tx, { kind: `test.shutdown.${tag}`, idempotencyKey: `shutdown-${tag}-${i}`, correlationId: tag, automationKey: KEY, payload: {}, source: { module: "tender", type: "Test", id: `${tag}-${i}` } }));
      ids.push(job.id);
    }
    try {
      const results = [];
      for (const id of ids) results.push(await runJob(id));
      expect(results.map((r) => r?.status)).toEqual(["SUCCEEDED", "SUSPENDED", "SUSPENDED"]);
      expect(ran).toHaveLength(1);
      expect(results[1]?.suspendedReason).toMatch(/emergency/i);
      // Lifting the shutdown does not run them by itself: a suspended job needs an explicit resume.
      await setSwitchRaw("global.automation_shutdown", false);
      expect(await runJob(ids[1])).toBeNull();
      expect((await db.integrationJob.findUniqueOrThrow({ where: { id: ids[1] } })).status).toBe("SUSPENDED");
    } finally {
      await setSwitchRaw("global.automation_shutdown", false);
    }
  });

  it("messages: queued automated messages are held once the shutdown is on; already-sent ones are not recalled", async () => {
    const sb = await saveProvider((await ceo()).actor, null, { name: `Sandbox email shutdown ${tag}`, kind: "SANDBOX_EMAIL", config: { simulate: "SENT" } });
    await setProviderActive((await ceo()).actor, sb.id, true);
    const ids: string[] = [];
    for (let i = 0; i < 3; i++) {
      const { message } = await db.$transaction((tx) => queueMessage(tx, { idempotencyKey: `shutdown-msg-${tag}-${i}`, correlationId: tag, channel: "EMAIL", automationKey: KEY, toAddress: `ops.${tag}@ashrah.local`, subject: "Reminder", body: "Test reminder", source: { module: "tender", type: "Test", id: `${tag}-${i}` } }));
      ids.push(message.id);
    }
    try {
      const first = await sendMessage(ids[0]);
      expect(first?.status).toBe("SENT");
      await setSwitchRaw("global.automation_shutdown", true);
      const rest = [await sendMessage(ids[1]), await sendMessage(ids[2])];
      expect(rest.map((r) => r?.status)).toEqual(["SUSPENDED", "SUSPENDED"]);
      expect((await db.outboundMessage.findUniqueOrThrow({ where: { id: ids[0] } })).status).toBe("SENT");
    } finally {
      await setSwitchRaw("global.automation_shutdown", false);
    }
  });
});
