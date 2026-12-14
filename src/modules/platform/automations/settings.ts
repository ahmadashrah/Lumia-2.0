import { z } from "zod";
import { db } from "@/lib/db";
import { validation } from "@/lib/errors";
import type { Actor } from "../context";
import { recordAudit } from "../audit/service";
import { requireCeo } from "../permissions/check";

/** Company configuration for automations. No recipients are pre-configured (nothing is assumed). */
export const SETTINGS = {
  "handover.notify.recipients": { label: "Award notification recipients", schema: z.object({ ops: z.array(z.string()).max(50), finance: z.array(z.string()).max(50) }), empty: { ops: [] as string[], finance: [] as string[] } },
  "failure.notify.recipients": { label: "Automation failure notification recipients", schema: z.object({ users: z.array(z.string()).max(50) }), empty: { users: [] as string[] } },
} as const;
export type SettingKey = keyof typeof SETTINGS;

export async function getSetting<K extends SettingKey>(key: K): Promise<z.output<(typeof SETTINGS)[K]["schema"]>> {
  const row = await db.automationSetting.findUnique({ where: { key } });
  const parsed = SETTINGS[key].schema.safeParse(row?.value);
  return (parsed.success ? parsed.data : SETTINGS[key].empty) as z.output<(typeof SETTINGS)[K]["schema"]>;
}

export async function setSetting<K extends SettingKey>(actor: Actor, key: K, value: unknown) {
  await requireCeo(actor, { module: "platform", action: "automation.setting", entityType: "AutomationSetting", entityId: key });
  const parsed = SETTINGS[key].schema.safeParse(value);
  if (!parsed.success) throw validation("Invalid setting value.");
  return db.$transaction(async (tx) => {
    const before = await tx.automationSetting.findUnique({ where: { key } });
    const row = await tx.automationSetting.upsert({ where: { key }, create: { key, value: parsed.data, updatedById: actor.userId ?? "system" }, update: { value: parsed.data, updatedById: actor.userId ?? "system" } });
    await recordAudit(tx, actor, { module: "platform", action: "automation.setting", entityType: "AutomationSetting", entityId: key, before: before?.value, after: parsed.data, result: "SUCCESS" });
    return row;
  });
}
