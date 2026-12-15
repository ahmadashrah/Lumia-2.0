import { db } from "@/lib/db";
import { notFound } from "@/lib/errors";
import { addDays, todayDateOnly, toDateOnlyString } from "@/lib/dates";
import type { Actor } from "@/modules/platform/context";
import { getUsersBasic } from "@/modules/platform/users/service";
import { opsGuard } from "./access";
import { myPlans, type PlanSnapshot } from "./plans";
import { announcementsFor } from "./announcements";
import { loadTranslations, localize } from "./translations";

/**
 * Employee portal read models (OPS amendment V2.1). Conventional logic only, no AI.
 * Employees see their own assigned projects and nothing financial, administrative or about other employees.
 */
const OPEN_STATUSES = ["ACTIVE", "PENDING_SETUP", "ON_HOLD"] as const;
const STAFF_ROLES = ["MANAGER", "SUPERINTENDENT"] as const;

const addressOf = (s: { addressLine1: string; addressLine2: string | null; city: string; region: string | null; postalCode: string | null }) =>
  [s.addressLine1, s.addressLine2, s.city, s.region, s.postalCode].filter(Boolean).join(", ");

/** Opens the phone's map app with the destination only. No location of the employee is read or stored. */
export const directionsUrl = (address: string) => `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(address)}`;

/** Managers / superintendents of projects. A phone number is included only if that person agreed to share it. */
async function projectStaff(projectIds: string[]) {
  const members = projectIds.length ? await db.opsProjectMember.findMany({ where: { projectId: { in: projectIds }, removedAt: null, role: { in: [...STAFF_ROLES] } } }) : [];
  const ids = [...new Set(members.map((m) => m.userId))];
  const [users, consents] = await Promise.all([getUsersBasic(ids), ids.length ? db.opsContactConsent.findMany({ where: { userId: { in: ids }, sharePhone: true } }) : []]);
  const shared = new Set(consents.map((c) => c.userId));
  return (projectId: string) =>
    members
      .filter((m) => m.projectId === projectId)
      .map((m) => ({ m, u: users.find((u) => u.id === m.userId && u.status === "ACTIVE") }))
      .filter((x) => x.u)
      .map(({ m, u }) => ({ userId: u!.id, name: u!.name, role: m.role as "MANAGER" | "SUPERINTENDENT", phone: shared.has(u!.id) ? u!.phone : null }));
}

/** Everything the employee home screen needs: one entry per project the employee works on today. */
export async function fieldHome(actor: Actor, date = todayDateOnly(), lang = "en") {
  await opsGuard(actor, "ops.field.use", "field.home");
  const [assignments, plans, scoreAgg] = await Promise.all([
    db.opsAssignment.findMany({ where: { userId: actor.userId!, cancelledAt: null, startDate: { lte: date }, endDate: { gte: date }, project: { status: { in: [...OPEN_STATUSES] } } } }),
    myPlans(actor, date),
    db.opsScoreEntry.aggregate({ where: { userId: actor.userId! }, _sum: { points: true } }),
  ]);
  const projectIds = [...new Set([...assignments.map((a) => a.projectId), ...plans.map((p) => p.snapshot.projectId)])];
  const projects = projectIds.length ? await db.opsProject.findMany({ where: { id: { in: projectIds } }, include: { sites: { where: { active: true } } }, orderBy: { name: "asc" } }) : [];
  const staffOf = await projectStaff(projectIds);
  const counts = await Promise.all(
    projectIds.map(async (id) => ({
      id,
      drawings: await db.opsDocument.count({ where: { projectId: id, archived: false, category: { in: ["DRAWING", "SPECIFICATION", "ADDENDUM"] } } }),
      paint: await db.opsPaintItem.count({ where: { projectId: id, archived: false } }),
    })),
  );
  const reportsToday = await db.opsReport.findMany({ where: { authorId: actor.userId!, reportDate: date }, select: { projectId: true, id: true, submittedAt: true } });
  const siteTr = await loadTranslations("SITE_INSTRUCTIONS", projects.flatMap((p) => p.sites.map((s) => s.id)));

  const work = projects.map((p) => {
    const asg = assignments.find((a) => a.projectId === p.id);
    const plan = plans.find((pl) => pl.snapshot.projectId === p.id) ?? null;
    const siteId = plan?.snapshot.siteId ?? asg?.siteId ?? p.sites.find((s) => s.isPrimary)?.id ?? p.sites[0]?.id ?? null;
    const site = p.sites.find((s) => s.id === siteId) ?? null;
    const staff = staffOf(p.id);
    return {
      projectId: p.id,
      projectName: p.name,
      projectCode: p.companyReference ?? p.code,
      status: p.status,
      site: site
        ? { id: site.id, name: site.name, address: addressOf(site), directionsUrl: directionsUrl(addressOf(site)), instructions: site.instructions, instructionsLocalized: localize(site.instructions, p.contentLanguage, siteTr[site.id]?.instructions, lang) }
        : null,
      managers: staff,
      workStart: asg?.workStart ?? null,
      workEnd: asg?.workEnd ?? null,
      scheduleChanged: Boolean(asg?.changedAt),
      plan,
      drawings: counts.find((c) => c.id === p.id)?.drawings ?? 0,
      paintItems: counts.find((c) => c.id === p.id)?.paint ?? 0,
      reportSubmitted: reportsToday.find((r) => r.projectId === p.id) ?? null,
    };
  });
  const announcements = await announcementsFor(actor, projectIds, lang);
  return {
    date: toDateOnlyString(date)!,
    employeeName: actor.name,
    work,
    score: scoreAgg._sum.points ?? 0,
    unsubmittedReports: work.filter((w) => !w.reportSubmitted).length,
    announcements,
  };
}

/** Assigned-project information for an employee. Read-only; no budget, contract or CRM data. */
export async function myProjectInfo(actor: Actor, projectId: string, lang = "en") {
  await opsGuard(actor, "ops.field.use", "field.project.view", projectId);
  const today = todayDateOnly();
  const project = await db.opsProject.findUnique({
    where: { id: projectId },
    include: { sites: { where: { active: true }, orderBy: [{ isPrimary: "desc" }, { name: "asc" }] }, phases: { orderBy: { sortOrder: "asc" } } },
  });
  if (!project) throw notFound("Project");
  const [scopeTr, siteTr, staffOf, myAssignments, plans, documents, photos, paintCount] = await Promise.all([
    loadTranslations("PROJECT_SCOPE", [projectId]),
    loadTranslations("SITE_INSTRUCTIONS", project.sites.map((s) => s.id)),
    projectStaff([projectId]),
    db.opsAssignment.findMany({ where: { projectId, userId: actor.userId!, cancelledAt: null, endDate: { gte: today } }, orderBy: { startDate: "asc" } }),
    myPlans(actor, today),
    db.opsDocument.findMany({
      where: { projectId, archived: false, category: { in: ["DRAWING", "SPECIFICATION", "ADDENDUM", "PAINT_SCHEDULE", "SAFETY"] } },
      include: { revisions: { orderBy: { revision: "desc" }, take: 1 } },
      orderBy: [{ category: "asc" }, { title: "asc" }],
    }),
    db.opsPhoto.findMany({ where: { projectId }, orderBy: { uploadedAt: "desc" }, take: 24, select: { id: true, fileId: true, caption: true, uploadedAt: true } }),
    db.opsPaintItem.count({ where: { projectId, archived: false } }),
  ]);
  const plan = plans.find((p) => p.snapshot.projectId === projectId) ?? null;
  const planText = plan ? localizePlan(plan.snapshot, lang) : null;
  const myName = actor.name;
  return {
    project: { id: project.id, name: project.name, code: project.companyReference ?? project.code, status: project.status },
    scope: localize(project.scopeOfWork, project.contentLanguage, scopeTr[projectId]?.scopeOfWork, lang),
    sites: project.sites.map((s) => ({ id: s.id, name: s.name, address: addressOf(s), directionsUrl: directionsUrl(addressOf(s)), instructions: localize(s.instructions, project.contentLanguage, siteTr[s.id]?.instructions, lang) })),
    staff: staffOf(projectId),
    phases: project.phases.map((p) => ({ id: p.id, name: p.name, status: p.status, percentComplete: p.percentComplete, plannedStart: toDateOnlyString(p.plannedStart), plannedEnd: toDateOnlyString(p.plannedEnd) })),
    responsibilities: myAssignments.map((a) => ({ id: a.id, startDate: toDateOnlyString(a.startDate)!, endDate: toDateOnlyString(a.endDate)!, workStart: a.workStart, workEnd: a.workEnd, notes: a.notes })),
    myTasksToday: planText ? planText.tasks.filter((t) => t.assignees.includes(myName)) : [],
    workInstructions: planText?.notes ?? null,
    planId: plan?.id ?? null,
    // Only the latest revision of each document is offered: superseded revisions are never shown as current.
    documents: documents.map((d) => ({ id: d.id, title: d.title, category: d.category, revision: d.revisions[0]?.revision ?? null, label: d.revisions[0]?.label ?? null, fileId: d.revisions[0]?.fileId ?? null, uploadedAt: d.revisions[0]?.uploadedAt ?? null })),
    photos,
    paintCount,
  };
}

/** A published plan snapshot in the employee's language, with per-field "translation missing" flags. */
export function localizePlan(snap: PlanSnapshot, lang: string) {
  const original = snap.contentLanguage ?? "en";
  const tr = snap.translations?.[lang];
  const pick = (text: string | null, translated: string | undefined) => localize(text, original, translated ? { [lang]: translated } : undefined, lang);
  return {
    originalLanguage: original,
    notes: pick(snap.notes, tr?.notes),
    tasks: snap.tasks.map((t, i) => ({
      description: pick(t.description, tr?.tasks?.[i]?.description),
      workArea: pick(t.workArea, tr?.tasks?.[i]?.workArea),
      expectedOutcome: pick(t.expectedOutcome, tr?.tasks?.[i]?.expectedOutcome),
      priority: t.priority,
      assignees: t.assignees,
    })),
  };
}

/** The employee's own schedule (read-only), including cancelled or changed assignments so changes are visible. */
export async function mySchedule(actor: Actor, from: Date, days: number) {
  await opsGuard(actor, "ops.field.use", "field.schedule");
  const to = addDays(from, days - 1);
  const assignments = await db.opsAssignment.findMany({
    where: { userId: actor.userId!, startDate: { lte: to }, endDate: { gte: from } },
    include: { project: { include: { sites: true } } },
    orderBy: { startDate: "asc" },
  });
  const staffOf = await projectStaff([...new Set(assignments.map((a) => a.projectId))]);
  return {
    from: toDateOnlyString(from)!,
    to: toDateOnlyString(to)!,
    items: assignments.map((a) => {
      const site = a.project.sites.find((s) => s.id === a.siteId) ?? a.project.sites.find((s) => s.isPrimary) ?? a.project.sites[0] ?? null;
      return {
        id: a.id,
        projectId: a.projectId,
        projectName: a.project.name,
        address: site ? addressOf(site) : null,
        directionsUrl: site ? directionsUrl(addressOf(site)) : null,
        startDate: toDateOnlyString(a.startDate)!,
        endDate: toDateOnlyString(a.endDate)!,
        workStart: a.workStart,
        workEnd: a.workEnd,
        managers: staffOf(a.projectId).map((m) => m.name),
        changedAt: a.changedAt,
        changeNote: a.changeNote,
        cancelled: Boolean(a.cancelledAt),
      };
    }),
  };
}
