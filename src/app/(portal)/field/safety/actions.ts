"use server";

import { revalidatePath } from "next/cache";
import { withActor, type ActionResult } from "@/lib/server/action";
import { getAuth } from "@/lib/server/session";
import { errorText, fieldDict, type FieldDict } from "@/i18n/field";
import { reportHazard } from "@/modules/safety/hazards";
import { submitAttempt, completeCourse } from "@/modules/safety/training";
import { addCertification, markNoticeRead } from "@/modules/safety/certifications";

const s = (fd: FormData, k: string) => {
  const v = fd.get(k);
  return typeof v === "string" ? v : "";
};
async function files(fd: FormData, k: string) {
  const out: { bytes: Buffer; filename: string }[] = [];
  for (const f of fd.getAll(k)) if (f && typeof f !== "string" && f.size > 0) out.push({ bytes: Buffer.from(await f.arrayBuffer()), filename: f.name });
  return out;
}

/** Server messages are English: the portal shows them in the employee's language by error code. */
async function localized<T>(r: ActionResult<T>, ok: (t: FieldDict) => string, special: Partial<Record<string, (t: FieldDict) => string>> = {}): Promise<ActionResult<T>> {
  const t = fieldDict((await getAuth())?.user.preferredLanguage);
  if (r.ok) return { ...r, message: ok(t) };
  const sp = special[r.code ?? ""];
  return { ...r, error: sp ? sp(t) : errorText(t, r.code), fieldErrors: r.fieldErrors ? Object.fromEntries(Object.keys(r.fieldErrors).map((k) => [k, t.fieldRequired])) : undefined };
}

export async function portalReportHazardAction(_p: ActionResult | null, fd: FormData) {
  const r = await withActor(async (a) => {
    const h = await reportHazard(a, { projectId: s(fd, "projectId"), siteLabel: s(fd, "siteLabel"), location: s(fd, "location"), description: s(fd, "description"), activity: s(fd, "activity"), existingControls: s(fd, "existingControls"), immediateAttention: fd.get("immediateAttention") === "on", photos: await files(fd, "photos") });
    return h.code;
  });
  revalidatePath("/field/safety");
  return localized(r, (t) => t.safetyHazardThanks);
}

export async function portalSubmitTestAction(_p: ActionResult | null, fd: FormData) {
  const answers: Record<string, unknown> = {};
  for (const [k, v] of fd.entries()) if (k.startsWith("q:") && typeof v === "string") answers[k.slice(2)] = v;
  const r = await withActor((a) => submitAttempt(a, s(fd, "courseId"), { courseVersionId: s(fd, "courseVersionId"), answers }));
  revalidatePath(`/field/safety/course/${s(fd, "courseId")}`);
  return localized(r, (t) => t.safetyTestSent, { VALIDATION: (t) => t.safetyAnswerAll });
}

export async function portalCompleteCourseAction(_p: ActionResult | null, fd: FormData) {
  const r = await withActor((a) => completeCourse(a, s(fd, "courseId"), { courseVersionId: s(fd, "courseVersionId"), password: s(fd, "password") }));
  revalidatePath("/field/safety", "layout");
  return localized(r, (t) => t.safetyCourseDone, { FORBIDDEN: (t) => t.safetyWrongPassword });
}

export async function portalAddCertificationAction(_p: ActionResult | null, fd: FormData) {
  const r = await withActor(async (a) => addCertification(a, a.userId!, { name: s(fd, "name"), issuer: s(fd, "issuer"), number: s(fd, "number"), completedOn: s(fd, "completedOn"), expiresOn: s(fd, "expiresOn"), file: (await files(fd, "file"))[0] ?? null }));
  revalidatePath("/field/safety", "layout");
  return localized(r, (t) => t.safetyCertSaved);
}

export async function portalDismissNoticeAction(fd: FormData) {
  await withActor((a) => markNoticeRead(a, s(fd, "id")));
  revalidatePath("/field/safety");
}
