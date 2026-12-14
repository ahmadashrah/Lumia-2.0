/**
 * Creates clearly-labelled E2E sample data in the LOCAL dev database for the Phase 2 smoke test.
 * Refuses to run against anything but a localhost database. Not business data.
 * Usage: npx tsx --env-file=.env e2e/fixture-phase2.ts
 */
import { randomUUID } from "node:crypto";
import { db } from "@/lib/db";
import { actorFromUser, loadPermissions } from "@/modules/platform/auth/service";
import { createUser } from "@/modules/platform/users/service";
import { createProject, upsertSite, setProjectStatus } from "@/modules/ops/projects";
import { createAssignment } from "@/modules/ops/schedule";
import { createPlan, publishPlan } from "@/modules/ops/plans";
import { upsertPaintItem } from "@/modules/ops/documents";
import { todayDateOnly, toDateOnlyString } from "@/lib/dates";

async function main() {
  if (!/@localhost[:/]/.test(process.env.DATABASE_URL ?? "")) throw new Error("Refusing: not a localhost database");
  const ceoUser = await db.user.findFirstOrThrow({ where: { role: "CEO" } });
  const ceo = actorFromUser(ceoUser, await loadPermissions(ceoUser.id));
  const tag = randomUUID().slice(0, 6);
  const en = await createUser(ceo, { email: `e2e-field-en-${tag}@example.test`, name: `E2E Field EN ${tag}`, role: "FIELD", preferredLanguage: "en", applyTemplate: true });
  const ar = await createUser(ceo, { email: `e2e-field-ar-${tag}@example.test`, name: `E2E Field AR ${tag}`, role: "FIELD", preferredLanguage: "ar", applyTemplate: true });
  const p = await createProject(ceo, { name: `E2E Sample Project ${tag}` });
  const site = await upsertSite(ceo, p.id, null, { name: "E2E Sample Site", addressLine1: "1 Sample Street", city: "Sample City", isPrimary: true, instructions: "E2E sample instructions" });
  await setProjectStatus(ceo, p.id, "ACTIVE");
  const today = toDateOnlyString(todayDateOnly())!;
  for (const u of [en.user, ar.user]) await createAssignment(ceo, { projectId: p.id, userId: u.id, siteId: site.id, startDate: today, endDate: today });
  const plan = await createPlan(ceo, p.id, today, { siteId: site.id, assigneeIds: [en.user.id, ar.user.id], notes: "E2E sample plan", tasks: [{ description: "E2E sample task", priority: "HIGH", workArea: "Area A", assigneeIds: [en.user.id, ar.user.id] }] });
  await publishPlan(ceo, plan.id);
  await upsertPaintItem(ceo, p.id, null, { location: "E2E corridor", product: "Sample product", colourName: "Sample white", colourCode: "SW-0000", finish: "Eggshell", coats: 2 });
  console.log(JSON.stringify({ projectId: p.id, planId: plan.id, en: { email: en.user.email, password: en.tempPassword }, ar: { email: ar.user.email, password: ar.tempPassword } }));
  await db.$disconnect();
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
