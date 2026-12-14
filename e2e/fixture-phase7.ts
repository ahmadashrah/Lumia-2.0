/**
 * Creates clearly-labelled E2E sample data in the LOCAL dev database for the Phase 7 smoke test:
 * an OPS project with a CRM client contact (email), one employee daily report (Arabic + English text)
 * and one client-approved photo. Not business data. Refuses to run against anything but a localhost database.
 * Usage: npx tsx --env-file=.env e2e/fixture-phase7.ts
 */
import { randomUUID } from "node:crypto";
import { db } from "@/lib/db";
import { todayDateOnly, toDateOnlyString } from "@/lib/dates";
import { actorFromUser, loadPermissions } from "@/modules/platform/auth/service";
import { createProject } from "@/modules/ops/projects";
import { setProjectClient, addProjectContact } from "@/modules/ops/contacts";
import { submitReport } from "@/modules/ops/reports";
import { uploadPhoto, setPhotoClientApproval } from "@/modules/ops/documents";
import { createCompany } from "@/modules/crm/companies";
import { createContact } from "@/modules/crm/contacts";

const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64");

async function main() {
  if (!/@localhost[:/]/.test(process.env.DATABASE_URL ?? "")) throw new Error("Refusing: not a localhost database");
  const ceoUser = await db.user.findFirstOrThrow({ where: { role: "CEO" } });
  const ceo = actorFromUser(ceoUser, await loadPermissions(ceoUser.id));
  const tag = randomUUID().slice(0, 6);
  const date = toDateOnlyString(todayDateOnly())!;
  const p = await createProject(ceo, { name: `E2E Client Report Tower ${tag}` });
  const company = await createCompany(ceo, { legalName: `E2E Report Client ${tag}` });
  const pm = await createContact(ceo, { firstName: "Sample", lastName: `PM ${tag}`, companyId: company.id, roles: ["PROJECT_MANAGER"], channels: [{ kind: "EMAIL", value: `pm.${tag}@client.example` }] });
  await setProjectClient(ceo, p.id, company.id);
  await addProjectContact(ceo, p.id, { crmContactId: pm.id, role: "PROJECT_MANAGER" });
  const r = await submitReport(ceo, {
    projectId: p.id, reportDate: date, language: "ar", clientSubmissionId: randomUUID(),
    workCompleted: "تم دهان ١٢ شقة في الطابق 4، وحدات 401-412.",
    workRemaining: "Floor 5 primer, 8 units.",
    problems: "Water leak at unit 407 ceiling.",
  });
  const ph = await uploadPhoto(ceo, { projectId: p.id, reportId: r.report.id, clientUploadId: randomUUID(), file: { bytes: png, filename: `level4-${tag}.png` }, caption: `Level 4 ${tag}` });
  await setPhotoClientApproval(ceo, ph.photo.id, true);
  console.log(JSON.stringify({ projectId: p.id, date, tag, contactEmail: `pm.${tag}@client.example` }));
}

main().then(() => process.exit(0), (e) => { console.error(e); process.exit(1); });
