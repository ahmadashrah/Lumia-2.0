/**
 * CEO Command Centre (spec §10). Assembles read-only summaries through each module's interface.
 * It stores nothing and touches no tables (enforced by tests/architecture.test.ts): it is not a business database.
 * Each section is independent: a module that is off or fails is reported as unavailable, never as zeros,
 * and does not affect the other sections.
 */
import { todayDateOnly } from "@/lib/dates";
import type { Actor } from "@/modules/platform/context";
import { can, isCeo, requirePermission } from "@/modules/platform/permissions/check";
import { listSwitches } from "@/modules/platform/switches/service";
import { providerHealth } from "@/modules/platform/providers/service";
import { jobStatusCounts } from "@/modules/platform/jobs/service";
import { messageStatusCounts } from "@/modules/platform/messages/service";
import { AUTOMATION_REGISTER } from "@/modules/platform/automations/register";
import { automationHistory } from "@/modules/platform/jobs/service";
import { listUsers } from "@/modules/platform/users/service";
import { getDashboardSummary as opsSummary } from "@/modules/ops/interface";
import { getDashboardSummary as crmSummary } from "@/modules/crm/interface";
import { getDashboardSummary as tenderSummary } from "@/modules/tender/interface";
import { getDashboardSummary as financeSummary } from "@/modules/finance/interface";

export type Section<T> = { state: "ok"; data: T } | { state: "unavailable"; reason: string } | { state: "hidden" };

/** Non-CEO viewers (platform.dashboard.read) also need the module's own read permission for its section (D-56). */
const SECTION_PERMISSION = { ops: "ops.projects.read_all", crm: "crm.read", tender: "tender.read", finance: "finance.read" } as const;

async function section<T>(
  actor: Actor,
  module: keyof typeof SECTION_PERMISSION,
  load: () => Promise<{ available: true; data: T } | { available: false; reason: string }>,
): Promise<Section<T>> {
  if (!isCeo(actor) && !can(actor, SECTION_PERMISSION[module])) return { state: "hidden" };
  try {
    const r = await load();
    return r.available ? { state: "ok", data: r.data } : { state: "unavailable", reason: r.reason };
  } catch {
    return { state: "unavailable", reason: "This summary could not be loaded right now." };
  }
}

async function platformPart<T>(load: () => Promise<T>): Promise<Section<T>> {
  try {
    return { state: "ok", data: await load() };
  } catch {
    return { state: "unavailable", reason: "This summary could not be loaded right now." };
  }
}

export async function getCommandCentre(actor: Actor, now = new Date()) {
  await requirePermission(actor, "platform.dashboard.read", { module: "platform", action: "dashboard.read" });
  const today = todayDateOnly(now);
  const ceo = isCeo(actor);
  const hidden = { state: "hidden" } as const;
  const [ops, crm, tender, finance, providers, jobs, messages, switches, automations, users] = await Promise.all([
    section(actor, "ops", () => opsSummary(today)),
    section(actor, "crm", () => crmSummary(now)),
    section(actor, "tender", () => tenderSummary(now)),
    section(actor, "finance", () => financeSummary()),
    ceo ? platformPart(providerHealth) : hidden,
    ceo ? platformPart(jobStatusCounts) : hidden,
    ceo ? platformPart(messageStatusCounts) : hidden,
    ceo ? platformPart(listSwitches) : hidden,
    ceo
      ? platformPart(async () => {
          const hist = await Promise.all(AUTOMATION_REGISTER.map((a) => automationHistory(a.key, 5)));
          return AUTOMATION_REGISTER.map((a, i) => ({ key: a.key, runs: hist[i] }));
        })
      : hidden,
    ceo
      ? platformPart(async () => {
          const all = await listUsers();
          const byStatus: Record<string, number> = {};
          for (const u of all) byStatus[u.status] = (byStatus[u.status] ?? 0) + 1;
          return { total: all.length, byStatus };
        })
      : hidden,
  ]);
  return { generatedAt: now, isCeo: ceo, ops, crm, tender, finance, providers, jobs, messages, switches, automations, users };
}
