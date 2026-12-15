"use server";

import { revalidatePath } from "next/cache";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { withActor, type ActionResult } from "@/lib/server/action";
import { clientIp, getAuth } from "@/lib/server/session";
import { acknowledgePlan } from "@/modules/ops/plans";
import { reviseReport } from "@/modules/ops/reports";
import { errorText, fieldDict, PORTAL_LANGUAGES } from "@/i18n/field";
import { setMyLanguage } from "@/modules/platform/users/service";
import { postMessage, startThread } from "@/modules/ops/messages";
import { changePasswordAction } from "@/app/login/actions";

const s = (fd: FormData, k: string) => {
  const v = fd.get(k);
  return typeof v === "string" ? v : "";
};

/** Replace English server messages by the employee's language (error codes are stable). */
async function localized<T>(r: ActionResult<T>, okMessage?: (t: ReturnType<typeof fieldDict>) => string): Promise<ActionResult<T>> {
  const t = fieldDict((await getAuth())?.user.preferredLanguage);
  if (r.ok) return okMessage ? { ...r, message: okMessage(t) } : r;
  const fieldErrors = r.fieldErrors
    ? Object.fromEntries(Object.entries(r.fieldErrors).map(([k, m]) => [k, /too big|at most/i.test(m) ? t.fieldTooLong : t.fieldRequired]))
    : undefined;
  return { ...r, error: errorText(t, r.code), fieldErrors };
}

const LANG_CODES = PORTAL_LANGUAGES.map((l) => l.code);

/** First sign-in language picker (plain form post). */
export async function chooseLanguageAction(fd: FormData) {
  const r = await withActor((actor) => setMyLanguage(actor, s(fd, "lang"), LANG_CODES));
  if (!r.ok) redirect("/field/welcome?error=1");
  redirect("/field");
}

export async function setLanguageAction(_p: ActionResult | null, fd: FormData) {
  const r = await withActor((actor) => setMyLanguage(actor, s(fd, "lang"), LANG_CODES));
  revalidatePath("/field", "layout");
  return localized(r, (t) => t.saved);
}

export async function startThreadAction(_p: ActionResult | null, fd: FormData) {
  const r = await withActor((actor) =>
    startThread(actor, {
      category: s(fd, "category") as "OTHER",
      projectId: s(fd, "projectId"),
      subject: s(fd, "subject"),
      body: s(fd, "body"),
      planId: s(fd, "planId"),
      scoreEntryId: s(fd, "scoreEntryId"),
      photoId: s(fd, "photoId"),
    }),
  );
  if (r.ok) {
    revalidatePath("/field", "layout");
    redirect(`/field/messages/${r.data.id}?sent=1`);
  }
  return localized(r);
}

export async function postMessageAction(_p: ActionResult | null, fd: FormData) {
  const id = s(fd, "threadId");
  const r = await withActor((actor) => postMessage(actor, id, s(fd, "body")));
  if (r.ok) revalidatePath(`/field/messages/${id}`);
  return localized(r, (t) => t.messageSent);
}

export async function portalPasswordAction(prev: ActionResult | null, fd: FormData) {
  const t = fieldDict((await getAuth())?.user.preferredLanguage);
  if (String(fd.get("next") ?? "") !== String(fd.get("confirm") ?? "")) return { ok: false as const, error: t.passwordsDontMatch, fieldErrors: { confirm: t.passwordsDontMatch } };
  const r = await changePasswordAction(prev, fd);
  return r.ok ? { ...r, message: t.passwordChanged } : { ...r, error: r.code === "RATE_LIMITED" ? t.errors.RATE_LIMITED : t.wrongPassword, fieldErrors: undefined };
}

/** "I have read and understood the plan." — bound to the exact published version shown. */
export async function portalAckAction(_p: ActionResult | null, fd: FormData) {
  const h = await headers();
  const planId = s(fd, "planId");
  const ip = await clientIp();
  const r = await withActor((actor) => acknowledgePlan(actor, planId, Number(s(fd, "version")), { ip, userAgent: h.get("user-agent") }));
  if (r.ok) {
    revalidatePath("/field", "layout");
    revalidatePath(`/field/plan/${planId}`);
  }
  return localized(r);
}

/** Employee correction of their own report; earlier revisions stay in the record. */
export async function portalReviseReportAction(_p: ActionResult | null, fd: FormData) {
  const id = s(fd, "reportId");
  const r = await withActor(async (actor) => {
    await reviseReport(actor, id, { workCompleted: s(fd, "workCompleted"), workRemaining: s(fd, "workRemaining"), problems: s(fd, "problems"), materialsNeeded: s(fd, "materialsNeeded"), notes: s(fd, "notes"), language: s(fd, "language"), reason: s(fd, "reason") });
    return null;
  });
  if (r.ok) revalidatePath(`/field/reports/${id}`);
  return localized(r, (t) => t.revisionSaved);
}
