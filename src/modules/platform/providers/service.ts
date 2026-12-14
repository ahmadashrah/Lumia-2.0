import { z } from "zod";
import { db } from "@/lib/db";
import { decryptSecret, encryptSecret } from "@/lib/crypto";
import { conflict, notFound, validation } from "@/lib/errors";
import type { Actor } from "../context";
import { recordAudit } from "../audit/service";
import { requireCeo, requirePermission } from "../permissions/check";
import { PROVIDER_KINDS, checkProvider, type ProviderChannel, type ProviderConfig, type ProviderKind } from "./adapters";

export const SANDBOX_AI_MODES = ["ECHO", "OMIT_FACTS", "INVALID", "REFUSE"];

/** Public view: never includes the secret, only whether one is stored. */
function view(p: { id: string; name: string; kind: string; channel: string; config: unknown; secretEnc: string | null; active: boolean; lastCheckAt: Date | null; lastCheckOk: boolean | null; lastCheckMessage: string | null; updatedAt: Date; version: number }) {
  const { secretEnc, ...rest } = p;
  return { ...rest, config: (p.config ?? {}) as Record<string, string | number | boolean>, hasSecret: !!secretEnc };
}

export async function listProviders(actor: Actor) {
  await requirePermission(actor, "platform.jobs.manage", { module: "platform", action: "provider.list" });
  const rows = await db.provider.findMany({ orderBy: [{ channel: "asc" }, { name: "asc" }] });
  return rows.map(view);
}

const providerInput = z.object({
  name: z.string().trim().min(2, "Name is required").max(80),
  kind: z.enum(Object.keys(PROVIDER_KINDS) as [ProviderKind, ...ProviderKind[]]),
  config: z.record(z.string(), z.string().max(300)),
  /** empty = keep the stored secret */
  secret: z.string().max(500).optional(),
});

function cleanConfig(kind: ProviderKind, raw: Record<string, string>) {
  const allowed: readonly string[] = PROVIDER_KINDS[kind].fields;
  const out: Record<string, string | number | boolean> = {};
  for (const k of allowed) {
    const v = (raw[k] ?? "").trim();
    if (!v) continue;
    out[k] = k === "port" ? Number(v) : k === "secure" ? v === "true" : v;
  }
  const errs: Record<string, string> = {};
  if (kind === "SMTP" && !out.host) errs["config.host"] = "Host is required";
  if ((kind === "SMTP" || kind === "ZOHO_MAIL") && !/^[^@\s]+@[^@\s]+$/.test(String(out.fromAddress ?? ""))) errs["config.fromAddress"] = "A valid sender address is required";
  if (kind === "TWILIO" && !/^AC[a-zA-Z0-9]{32}$/.test(String(out.accountSid ?? ""))) errs["config.accountSid"] = "Account SID looks like AC followed by 32 characters";
  if (kind === "TWILIO" && !/^\+[1-9]\d{6,14}$/.test(String(out.fromNumber ?? ""))) errs["config.fromNumber"] = "Sender number in international format, e.g. +16045550100";
  if (out.port !== undefined && !(Number.isInteger(out.port) && Number(out.port) > 0 && Number(out.port) < 65536)) errs["config.port"] = "Invalid port";
  if ((kind === "SANDBOX_EMAIL" || kind === "SANDBOX_SMS") && out.simulate && !["SENT", "REJECTED", "UNCERTAIN"].includes(String(out.simulate))) errs["config.simulate"] = "SENT, REJECTED or UNCERTAIN";
  if (kind === "SANDBOX_AI" && out.simulate && !SANDBOX_AI_MODES.includes(String(out.simulate))) errs["config.simulate"] = SANDBOX_AI_MODES.join(", ");
  if (kind === "ANTHROPIC" && out.model && !/^[a-z0-9][a-z0-9.-]{2,60}$/.test(String(out.model))) errs["config.model"] = "Model id, e.g. claude-opus-5-5";
  if (Object.keys(errs).length) throw validation("Check the provider settings.", errs);
  return out;
}

/** CEO-only. Secrets are encrypted at rest and never returned; an empty secret keeps the stored one. */
export async function saveProvider(actor: Actor, id: string | null, input: z.input<typeof providerInput>) {
  await requireCeo(actor, { module: "platform", action: "provider.save", entityType: "Provider", entityId: id ?? undefined });
  const d = providerInput.parse(input);
  const config = cleanConfig(d.kind, d.config);
  const channel = PROVIDER_KINDS[d.kind].channel;
  return db.$transaction(async (tx) => {
    const before = id ? await tx.provider.findUnique({ where: { id } }) : null;
    if (id && !before) throw notFound("Provider");
    if (before && before.kind !== d.kind) throw conflict("The provider type cannot be changed; create a new provider instead.");
    const secretEnc = d.secret?.trim() ? encryptSecret(d.secret.trim()) : (before?.secretEnc ?? null);
    if (PROVIDER_KINDS[d.kind].secret && !secretEnc) throw validation("Check the provider settings.", { secret: `${PROVIDER_KINDS[d.kind].secret} is required` });
    const row = before
      ? await tx.provider.update({ where: { id: before.id }, data: { name: d.name, config, secretEnc, version: { increment: 1 }, lastCheckAt: null, lastCheckOk: null, lastCheckMessage: null } })
      : await tx.provider.create({ data: { name: d.name, kind: d.kind, channel, config, secretEnc, createdById: actor.userId ?? "system" } });
    await recordAudit(tx, actor, { module: "platform", action: before ? "provider.update" : "provider.create", entityType: "Provider", entityId: row.id, before: before ? view(before) : undefined, after: { ...view(row), secretChanged: !!d.secret?.trim() }, result: "SUCCESS" });
    return view(row);
  });
}

/** Only one active provider per channel; activating one deactivates the others. */
export async function setProviderActive(actor: Actor, id: string, active: boolean) {
  await requireCeo(actor, { module: "platform", action: "provider.activate", entityType: "Provider", entityId: id });
  return db.$transaction(async (tx) => {
    const p = await tx.provider.findUnique({ where: { id } });
    if (!p) throw notFound("Provider");
    if (active) await tx.provider.updateMany({ where: { channel: p.channel, id: { not: id }, active: true }, data: { active: false } });
    const row = await tx.provider.update({ where: { id }, data: { active } });
    await recordAudit(tx, actor, { module: "platform", action: active ? "provider.activate" : "provider.deactivate", entityType: "Provider", entityId: id, before: { active: p.active }, after: { active }, result: "SUCCESS" });
    return view(row);
  });
}

export async function testProvider(actor: Actor, id: string) {
  await requireCeo(actor, { module: "platform", action: "provider.test", entityType: "Provider", entityId: id });
  const p = await db.provider.findUnique({ where: { id } });
  if (!p) throw notFound("Provider");
  const r = await checkProvider(toConfig(p));
  await db.provider.update({ where: { id }, data: { lastCheckAt: new Date(), lastCheckOk: r.ok, lastCheckMessage: r.message } });
  await recordAudit(db, actor, { module: "platform", action: "provider.test", entityType: "Provider", entityId: id, after: r, result: r.ok ? "SUCCESS" : "FAILURE" });
  return r;
}

export function toConfig(p: { kind: string; config: unknown; secretEnc: string | null }): ProviderConfig {
  return { kind: p.kind, config: (p.config ?? {}) as Record<string, unknown>, secret: p.secretEnc ? decryptSecret(p.secretEnc) : null };
}

export async function activeProvider(channel: ProviderChannel) {
  return db.provider.findFirst({ where: { channel, active: true } });
}

/** Provider health for the Command Centre: configured / active / last check. */
export async function providerHealth() {
  const rows = await db.provider.findMany({ where: { active: true } });
  return (["EMAIL", "SMS", "AI"] as const).map((ch) => {
    const p = rows.find((r) => r.channel === ch);
    return { channel: ch, provider: p ? { name: p.name, kind: p.kind, lastCheckAt: p.lastCheckAt, lastCheckOk: p.lastCheckOk, lastCheckMessage: p.lastCheckMessage } : null };
  });
}
