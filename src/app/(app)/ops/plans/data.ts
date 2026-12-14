import "server-only";
import type { Actor } from "@/modules/platform/context";
import { getProject } from "@/modules/ops/projects";
import { listDocuments } from "@/modules/ops/documents";
import { getSchedule } from "@/modules/ops/schedule";
import { getUsersBasic } from "@/modules/platform/users/service";
import { addDays, todayDateOnly } from "@/lib/dates";

/** People eligible for a plan: active project team + anyone scheduled on the project around now. */
export async function planEditorData(actor: Actor, projectId: string) {
  const project = await getProject(actor, projectId);
  const [docs, sched] = await Promise.all([listDocuments(actor, projectId), getSchedule(actor, addDays(todayDateOnly(), -7), addDays(todayDateOnly(), 30), projectId)]);
  const ids = [...new Set([...project.members.map((m) => m.userId), ...sched.assignments.map((a) => a.userId)])];
  const people = (await getUsersBasic(ids)).filter((u) => u.status === "ACTIVE").map((u) => ({ id: u.id, name: u.name, role: u.role }));
  return { project, people, sites: project.sites.filter((s) => s.active).map((s) => ({ id: s.id, name: s.name })), documents: docs.map((d) => ({ id: d.id, title: d.title, category: d.category })) };
}
