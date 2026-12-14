import { db, type Tx } from "@/lib/db";
import { conflict, notFound, rule } from "@/lib/errors";
import type { Actor } from "@/modules/platform/context";
import { recordAudit } from "@/modules/platform/audit/service";
import { crmGuard } from "./access";

type Kind = "COMPANY" | "CONTACT";
const pairKey = (a: string, b: string) => (a < b ? [a, b] : [b, a]) as [string, string];

export interface CandidatePair {
  kind: Kind;
  a: { id: string; label: string; status: string };
  b: { id: string; label: string; status: string };
  reasons: string[];
}

/** Candidate duplicate pairs (not merged, not dismissed). Conventional matching only. */
export async function listDuplicateCandidates(actor: Actor, kind: Kind): Promise<CandidatePair[]> {
  await crmGuard(actor, ["crm.read"], "duplicates.list");
  const dismissed = await db.crmDuplicateDismissal.findMany({ where: { kind }, select: { aId: true, bId: true } });
  const skip = new Set(dismissed.map((d) => `${d.aId}:${d.bId}`));
  const pairs = new Map<string, CandidatePair>();
  const add = (x: { id: string; label: string; status: string }, y: { id: string; label: string; status: string }, reason: string) => {
    const [a, b] = pairKey(x.id, y.id);
    const key = `${a}:${b}`;
    if (skip.has(key)) return;
    const p = pairs.get(key) ?? { kind, a: x.id === a ? x : y, b: x.id === a ? y : x, reasons: [] };
    if (!p.reasons.includes(reason)) p.reasons.push(reason);
    pairs.set(key, p);
  };
  if (kind === "COMPANY") {
    const rows = await db.crmCompany.findMany({ where: { status: { not: "MERGED" } }, select: { id: true, legalName: true, status: true, normalizedName: true, phoneNormalized: true, emailDomain: true } });
    for (const [field, reason] of [["normalizedName", "same name"], ["phoneNormalized", "same phone"], ["emailDomain", "same email/web domain"]] as const) {
      const groups = new Map<string, typeof rows>();
      for (const r of rows) {
        const v = r[field];
        if (!v) continue;
        groups.set(v, [...(groups.get(v) ?? []), r]);
      }
      for (const g of groups.values()) {
        if (g.length < 2 || g.length > 25) continue;
        for (let i = 0; i < g.length; i++) for (let j = i + 1; j < g.length; j++) add({ id: g[i].id, label: g[i].legalName, status: g[i].status }, { id: g[j].id, label: g[j].legalName, status: g[j].status }, reason);
      }
    }
  } else {
    const rows = await db.crmContact.findMany({ where: { status: { not: "MERGED" } }, select: { id: true, firstName: true, lastName: true, status: true, normalizedName: true, channels: { select: { normalized: true, kind: true } } } });
    const label = (r: (typeof rows)[number]) => ({ id: r.id, label: `${r.firstName} ${r.lastName}`, status: r.status });
    const byName = new Map<string, typeof rows>();
    const byChannel = new Map<string, { rows: typeof rows; kind: string }>();
    for (const r of rows) {
      byName.set(r.normalizedName, [...(byName.get(r.normalizedName) ?? []), r]);
      for (const c of r.channels) {
        const e = byChannel.get(c.normalized) ?? { rows: [], kind: c.kind };
        if (!e.rows.includes(r)) e.rows.push(r);
        byChannel.set(c.normalized, e);
      }
    }
    for (const g of byName.values()) if (g.length >= 2 && g.length <= 25) for (let i = 0; i < g.length; i++) for (let j = i + 1; j < g.length; j++) add(label(g[i]), label(g[j]), "same name");
    for (const [v, e] of byChannel) if (e.rows.length >= 2 && e.rows.length <= 25) for (let i = 0; i < e.rows.length; i++) for (let j = i + 1; j < e.rows.length; j++) add(label(e.rows[i]), label(e.rows[j]), `same ${e.kind === "EMAIL" ? "email" : "phone"} ${v}`);
  }
  return [...pairs.values()].sort((x, y) => y.reasons.length - x.reasons.length);
}

export async function dismissDuplicate(actor: Actor, kind: Kind, id1: string, id2: string, reason: string) {
  await crmGuard(actor, "crm.merge", "duplicates.dismiss");
  if (reason.trim().length < 3) throw rule("A reason is required.");
  const [aId, bId] = pairKey(id1, id2);
  return db.$transaction(async (tx) => {
    const d = await tx.crmDuplicateDismissal.upsert({ where: { kind_aId_bId: { kind, aId, bId } }, create: { kind, aId, bId, reason, dismissedById: actor.userId! }, update: {} });
    await recordAudit(tx, actor, { module: "crm", action: "duplicates.dismiss", entityType: kind === "COMPANY" ? "CrmCompany" : "CrmContact", entityId: aId, after: { aId, bId }, reason, result: "SUCCESS" });
    return d;
  });
}

async function moveDocumentLinks(tx: Tx, field: "companyId" | "contactId", fromId: string, toId: string) {
  const links = await tx.crmDocumentLink.findMany({ where: { [field]: fromId } });
  for (const l of links) {
    const exists = await tx.crmDocumentLink.findFirst({ where: { documentId: l.documentId, [field]: toId } });
    if (exists) await tx.crmDocumentLink.delete({ where: { id: l.id } });
    else await tx.crmDocumentLink.update({ where: { id: l.id }, data: { [field]: toId } });
  }
}

/**
 * Authorized manual merge. The merged record is kept (status MERGED, mergedIntoId) with a full snapshot,
 * so references held by other modules keep resolving to the survivor through the CRM interface.
 */
export async function mergeCompanies(actor: Actor, survivorId: string, mergedId: string, reason: string) {
  await crmGuard(actor, "crm.merge", "company.merge", { type: "CrmCompany", id: survivorId });
  if (survivorId === mergedId) throw rule("Choose two different records.");
  if (reason.trim().length < 5) throw rule("Explain why these records are the same company.");
  return db.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('crm.merge'))`;
    const [s, m] = await Promise.all([tx.crmCompany.findUnique({ where: { id: survivorId }, include: { addresses: true } }), tx.crmCompany.findUnique({ where: { id: mergedId }, include: { addresses: true, employments: true, interactions: true, documentLinks: true } })]);
    if (!s || !m) throw notFound("Company");
    if (s.status === "MERGED" || m.status === "MERGED") throw conflict("One of these companies was already merged.");
    await tx.crmEmployment.updateMany({ where: { companyId: mergedId }, data: { companyId: survivorId } });
    await tx.crmContact.updateMany({ where: { currentCompanyId: mergedId }, data: { currentCompanyId: survivorId } });
    await tx.crmInteraction.updateMany({ where: { companyId: mergedId }, data: { companyId: survivorId } });
    await moveDocumentLinks(tx, "companyId", mergedId, survivorId);
    for (const a of m.addresses) {
      if (!s.addresses.some((x) => x.kind === a.kind)) await tx.crmAddress.update({ where: { id: a.id }, data: { companyId: survivorId } });
    }
    const fill = {
      operatingName: s.operatingName ?? m.operatingName,
      phone: s.phone ?? m.phone,
      phoneNormalized: s.phoneNormalized ?? m.phoneNormalized,
      email: s.email ?? m.email,
      emailDomain: s.emailDomain ?? m.emailDomain,
      website: s.website ?? m.website,
      background: s.background ?? m.background,
      notes: [s.notes, m.notes ? `[Merged from ${m.legalName}] ${m.notes}` : null].filter(Boolean).join("\n\n") || null,
      customFields: [...((s.customFields as unknown[]) ?? []), ...((m.customFields as unknown[]) ?? [])].slice(0, 30) as object[],
    };
    const survivor = await tx.crmCompany.update({ where: { id: survivorId }, data: { ...fill, version: { increment: 1 } } });
    await tx.crmCompany.update({ where: { id: mergedId }, data: { status: "MERGED", mergedIntoId: survivorId, version: { increment: 1 } } });
    // Flatten chains: anything previously merged into the merged record now points to the survivor.
    await tx.crmCompany.updateMany({ where: { mergedIntoId: mergedId }, data: { mergedIntoId: survivorId } });
    await tx.crmMerge.create({ data: { kind: "COMPANY", survivorId, mergedId, snapshot: JSON.parse(JSON.stringify(m)), reason, mergedById: actor.userId! } });
    await recordAudit(tx, actor, { module: "crm", action: "company.merge", entityType: "CrmCompany", entityId: survivorId, before: { survivor: s, merged: m }, after: survivor, reason, result: "SUCCESS" });
    return survivor;
  });
}

export async function mergeContacts(actor: Actor, survivorId: string, mergedId: string, reason: string) {
  await crmGuard(actor, "crm.merge", "contact.merge", { type: "CrmContact", id: survivorId });
  if (survivorId === mergedId) throw rule("Choose two different records.");
  if (reason.trim().length < 5) throw rule("Explain why these records are the same person.");
  return db.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('crm.merge'))`;
    const [s, m] = await Promise.all([tx.crmContact.findUnique({ where: { id: survivorId }, include: { channels: true } }), tx.crmContact.findUnique({ where: { id: mergedId }, include: { channels: true, employments: true, interactions: true, documentLinks: true } })]);
    if (!s || !m) throw notFound("Contact");
    if (s.status === "MERGED" || m.status === "MERGED") throw conflict("One of these contacts was already merged.");
    for (const ch of m.channels) {
      const dup = s.channels.some((x) => x.kind === ch.kind && x.normalized === ch.normalized);
      if (!dup) await tx.crmContactChannel.update({ where: { id: ch.id }, data: { contactId: survivorId, isPrimary: false } });
    }
    // Two open employments at the same company collapse into the survivor's.
    const sOpen = await tx.crmEmployment.findFirst({ where: { contactId: survivorId, current: true } });
    for (const e of m.employments) {
      const close = e.current && !!sOpen;
      await tx.crmEmployment.update({ where: { id: e.id }, data: { contactId: survivorId, current: e.current && !close, note: close ? [e.note, "Closed on merge"].filter(Boolean).join(" — ") : e.note } });
    }
    await tx.crmInteraction.updateMany({ where: { contactId: mergedId }, data: { contactId: survivorId } });
    await moveDocumentLinks(tx, "contactId", mergedId, survivorId);
    const survivor = await tx.crmContact.update({
      where: { id: survivorId },
      data: {
        roles: [...new Set([...s.roles, ...m.roles])],
        position: s.position ?? m.position,
        department: s.department ?? m.department,
        currentCompanyId: s.currentCompanyId ?? m.currentCompanyId,
        notes: [s.notes, m.notes ? `[Merged from ${m.firstName} ${m.lastName}] ${m.notes}` : null].filter(Boolean).join("\n\n") || null,
        version: { increment: 1 },
      },
    });
    await tx.crmContact.update({ where: { id: mergedId }, data: { status: "MERGED", mergedIntoId: survivorId, version: { increment: 1 } } });
    await tx.crmContact.updateMany({ where: { mergedIntoId: mergedId }, data: { mergedIntoId: survivorId } });
    await tx.crmMerge.create({ data: { kind: "CONTACT", survivorId, mergedId, snapshot: JSON.parse(JSON.stringify(m)), reason, mergedById: actor.userId! } });
    await recordAudit(tx, actor, { module: "crm", action: "contact.merge", entityType: "CrmContact", entityId: survivorId, before: { survivor: s, merged: m }, after: survivor, reason, result: "SUCCESS" });
    return survivor;
  });
}

export async function mergeHistory(actor: Actor, survivorId: string) {
  await crmGuard(actor, "crm.read", "merge.history");
  return db.crmMerge.findMany({ where: { survivorId }, orderBy: { mergedAt: "desc" } });
}
