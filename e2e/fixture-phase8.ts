/**
 * Phase 8 E2E sample data in the LOCAL dev database (clearly labelled, not business data):
 * an open tender with a CRM client company (for the tender → CRM contact flow).
 * Refuses to run against anything but a localhost database.
 * Usage: npx tsx --env-file=.env e2e/fixture-phase8.ts
 */
import { randomUUID } from "node:crypto";
import { db } from "@/lib/db";
import { actorFromUser, loadPermissions } from "@/modules/platform/auth/service";
import { createCompany } from "@/modules/crm/companies";
import { createTender } from "@/modules/tender/tenders";

async function main() {
  if (!/@localhost[:/]/.test(process.env.DATABASE_URL ?? "")) throw new Error("Refusing: not a localhost database");
  const ceoUser = await db.user.findFirstOrThrow({ where: { role: "CEO" } });
  const ceo = actorFromUser(ceoUser, await loadPermissions(ceoUser.id));
  const tag = randomUUID().slice(0, 6);
  const company = await createCompany(ceo, { legalName: `E2E Contact Client ${tag}` });
  const t = await createTender(ceo, {
    closingLocal: new Date(Date.now() + 12 * 86_400_000).toISOString().slice(0, 16), closingTimezone: "America/Toronto", estimatorId: ceoUser.id, clientCompanyId: company.id,
    opportunity: { projectName: `E2E Contact Tower ${tag}`, city: "Toronto" },
  });
  console.log(JSON.stringify({ tenderId: t.id, tag }));
}

main().then(() => process.exit(0), (e) => { console.error(e); process.exit(1); });
