import { db, type DbOrTx } from "@/lib/db";
import { AppError, forbidden, notFound } from "@/lib/errors";
import { SWITCH_MAP, SWITCHES, MODULE_LABEL, type ModuleName } from "./catalog";
import type { Actor } from "../context";
import { recordAudit } from "../audit/service";

/** Reads are uncached on purpose: switching must take effect immediately. Missing rows fall back to the catalog default. */
export async function isSwitchOn(key: string, client: DbOrTx = db): Promise<boolean> {
  const def = SWITCH_MAP.get(key);
  if (!def) throw new Error(`Unknown switch ${key}`);
  const row = await client.systemSwitch.findUnique({ where: { key } });
  return row ? row.enabled : def.defaultEnabled;
}

export async function getSwitchStates(keys: string[], client: DbOrTx = db): Promise<Record<string, boolean>> {
  const rows = await client.systemSwitch.findMany({ where: { key: { in: keys } } });
  const out: Record<string, boolean> = {};
  for (const k of keys) {
    const r = rows.find((x) => x.key === k);
    out[k] = r ? r.enabled : (SWITCH_MAP.get(k)?.defaultEnabled ?? false);
  }
  return out;
}

export async function isModuleEnabled(module: ModuleName, client: DbOrTx = db) {
  return isSwitchOn(`module.${module}`, client);
}

export async function assertModuleEnabled(module: ModuleName, client: DbOrTx = db) {
  if (!(await isModuleEnabled(module, client))) {
    throw new AppError("MODULE_DISABLED", `${MODULE_LABEL[module]} is currently switched off by the CEO.`);
  }
}

/** An integration interface may be used only when its switch and all modules it touches are ON. */
export async function assertIntegrationEnabled(key: string, client: DbOrTx = db) {
  const def = SWITCH_MAP.get(key);
  if (!def || def.category !== "INTEGRATION") throw new Error(`Unknown integration ${key}`);
  for (const m of def.requiresModules ?? []) await assertModuleEnabled(m, client);
  if (!(await isSwitchOn(key, client))) throw new AppError("SWITCH_DISABLED", `Integration "${def.label}" is switched off.`);
}

export interface AutomationGate {
  allowed: boolean;
  reason?: string;
}

/** Automations require: no global shutdown, automation switch ON, and all required modules ON. */
export async function checkAutomationGate(key: string, client: DbOrTx = db): Promise<AutomationGate> {
  const def = SWITCH_MAP.get(key);
  if (!def || def.category !== "AUTOMATION") throw new Error(`Unknown automation ${key}`);
  if (await isSwitchOn("global.automation_shutdown", client)) return { allowed: false, reason: "Global emergency automation shutdown is active." };
  if (!(await isSwitchOn(key, client))) return { allowed: false, reason: `Automation "${def.label}" is switched off.` };
  for (const m of def.requiresModules ?? []) {
    if (!(await isModuleEnabled(m, client))) return { allowed: false, reason: `${MODULE_LABEL[m]} module is switched off.` };
  }
  return { allowed: true };
}

export async function listSwitches(client: DbOrTx = db) {
  const rows = await client.systemSwitch.findMany();
  return SWITCHES.map((def) => {
    const row = rows.find((r) => r.key === def.key);
    return { ...def, enabled: row ? row.enabled : def.defaultEnabled, reason: row?.reason ?? null, updatedAt: row?.updatedAt ?? null, updatedById: row?.updatedById ?? null };
  });
}

/** CEO-only. Every change is audited with previous and new value and a mandatory reason. */
export async function setSwitch(actor: Actor, key: string, enabled: boolean, reason: string) {
  if (actor.role !== "CEO") {
    await recordAudit(db, actor, { module: "platform", action: "switch.set", entityType: "SystemSwitch", entityId: key, result: "DENIED", reason });
    throw forbidden("Only the CEO can change system switches.");
  }
  const def = SWITCH_MAP.get(key);
  if (!def) throw notFound("Switch");
  if (!reason?.trim()) throw new AppError("VALIDATION", "A reason is required to change a switch.");
  return db.$transaction(async (tx) => {
    const prev = await tx.systemSwitch.findUnique({ where: { key } });
    const before = prev ? prev.enabled : def.defaultEnabled;
    const row = await tx.systemSwitch.upsert({
      where: { key },
      create: { key, category: def.category, label: def.label, description: def.description, enabled, reason, updatedById: actor.userId },
      update: { enabled, reason, updatedById: actor.userId, version: { increment: 1 } },
    });
    await recordAudit(tx, actor, {
      module: "platform",
      action: "switch.set",
      entityType: "SystemSwitch",
      entityId: key,
      before: { enabled: before },
      after: { enabled },
      reason,
      result: "SUCCESS",
    });
    return row;
  });
}

export async function seedSwitches(client: DbOrTx = db) {
  for (const def of SWITCHES) {
    await client.systemSwitch.upsert({
      where: { key: def.key },
      create: { key: def.key, category: def.category, label: def.label, description: def.description, enabled: def.defaultEnabled },
      update: { label: def.label, description: def.description, category: def.category },
    });
  }
}
