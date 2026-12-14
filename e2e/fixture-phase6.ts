/**
 * Creates clearly-labelled E2E sample data in the LOCAL dev database for the Phase 6 smoke test:
 * a CRM client company and a SUBMITTED tender (drawings + specification, finalized estimate). Not business data.
 * Refuses to run against anything but a localhost database.
 * Usage: npx tsx --env-file=.env e2e/fixture-phase6.ts
 */
import { randomUUID } from "node:crypto";
import { db } from "@/lib/db";
import { actorFromUser, loadPermissions } from "@/modules/platform/auth/service";
import { createCompany } from "@/modules/crm/companies";
import { createTender, setTenderStatus } from "@/modules/tender/tenders";
import { createRevision, saveDraft, finalizeRevision } from "@/modules/tender/estimates";
import { uploadTenderDocuments } from "@/modules/tender/documents";

const pdf = (s: string) => Buffer.from(`%PDF-1.4\n${s}\n%%EOF`);

async function main() {
  if (!/@localhost[:/]/.test(process.env.DATABASE_URL ?? "")) throw new Error("Refusing: not a localhost database");
  const ceoUser = await db.user.findFirstOrThrow({ where: { role: "CEO" } });
  const ceo = actorFromUser(ceoUser, await loadPermissions(ceoUser.id));
  const tag = randomUUID().slice(0, 6);
  const company = await createCompany(ceo, { legalName: `E2E Award Client ${tag}` });
  const t = await createTender(ceo, {
    closingLocal: new Date(Date.now() + 10 * 86_400_000).toISOString().slice(0, 16), closingTimezone: "America/Toronto", estimatorId: ceoUser.id, clientCompanyId: company.id,
    scope: "E2E sample scope", opportunity: { projectName: `E2E Award Tower ${tag}`, addressLine1: `${tag} Sample Road`, city: "Toronto" },
  });
  await uploadTenderDocuments(ceo, t.id, "DRAWINGS", [{ bytes: pdf(`E2E A-101 ${tag}`), filename: "A-101.pdf" }]);
  await uploadTenderDocuments(ceo, t.id, "SPECIFICATIONS", [{ bytes: pdf(`E2E spec ${tag}`), filename: "Spec-09.pdf" }]);
  const r = await createRevision(ceo, t.id, "CAD");
  await saveDraft(ceo, r.id, r.version, { currency: "CAD", overheadMode: "PERCENT", overheadValue: "0", markupPercent: "0", manualBidPrice: "1000", lines: [] });
  const fresh = await db.tdrEstimateRevision.findUniqueOrThrow({ where: { id: r.id } });
  await finalizeRevision(ceo, r.id, fresh.version);
  await setTenderStatus(ceo, t.id, "SUBMITTED", { revisionId: r.id });
  console.log(JSON.stringify({ tenderId: t.id, companyId: company.id, tag }));
}

main().then(() => process.exit(0), (e) => { console.error(e); process.exit(1); });
