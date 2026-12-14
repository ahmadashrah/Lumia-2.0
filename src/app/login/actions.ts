"use server";

import { redirect } from "next/navigation";
import { headers } from "next/headers";
import { z } from "zod";
import { login, verifyMfa, confirmMfaEnrollment, changePassword, logout } from "@/modules/platform/auth/service";
import { clearSessionCookie, clientIp, getAuth, setSessionCookie, SESSION_COOKIE } from "@/lib/server/session";
import { toActionError, type ActionResult } from "@/lib/server/action";
import { cookies } from "next/headers";
import { unstable_rethrow } from "next/navigation";

const STAGE_PATH = { mfa_verify: "/login/mfa", mfa_enroll: "/login/mfa-setup", change_password: "/login/password", active: "/" } as const;

export async function loginAction(_prev: ActionResult | null, fd: FormData): Promise<ActionResult> {
  let target: string;
  try {
    const { email, password } = z.object({ email: z.string().min(3).max(200), password: z.string().min(1).max(200) }).parse({ email: fd.get("email"), password: fd.get("password") });
    const h = await headers();
    const r = await login(email, password, { ip: await clientIp(), userAgent: h.get("user-agent") });
    await setSessionCookie(r.token);
    target = STAGE_PATH[r.stage];
  } catch (e) {
    unstable_rethrow(e);
    return toActionError(e);
  }
  redirect(target);
}

async function requireStage(stage: "mfa_verify" | "mfa_enroll" | "change_password") {
  const s = await getAuth();
  if (!s) redirect("/login");
  if (s.stage !== stage) redirect(STAGE_PATH[s.stage]);
  return s;
}

export async function verifyMfaAction(_prev: ActionResult | null, fd: FormData): Promise<ActionResult> {
  const s = await requireStage("mfa_verify");
  try {
    await verifyMfa(s, String(fd.get("code") ?? ""));
  } catch (e) {
    return toActionError(e);
  }
  const next = await getAuth();
  redirect(next ? STAGE_PATH[next.stage] : "/login");
}

export async function confirmMfaAction(_prev: ActionResult | null, fd: FormData): Promise<ActionResult> {
  const s = await requireStage("mfa_enroll");
  try {
    await confirmMfaEnrollment(s, String(fd.get("code") ?? ""));
  } catch (e) {
    return toActionError(e);
  }
  const next = await getAuth();
  redirect(next ? STAGE_PATH[next.stage] : "/login");
}

export async function changePasswordAction(_prev: ActionResult | null, fd: FormData): Promise<ActionResult> {
  const s = await getAuth();
  if (!s) redirect("/login");
  if (s.stage === "mfa_verify" || s.stage === "mfa_enroll") redirect(STAGE_PATH[s.stage]);
  try {
    const next = String(fd.get("next") ?? "");
    if (next !== String(fd.get("confirm") ?? "")) return { ok: false, error: "The new passwords do not match.", fieldErrors: { confirm: "Does not match" } };
    await changePassword(s, String(fd.get("current") ?? ""), next);
  } catch (e) {
    return toActionError(e);
  }
  if (s.stage === "change_password") redirect("/");
  return { ok: true, data: null, message: "Password changed. Your other sessions were signed out." };
}

export async function logoutAction() {
  const s = await getAuth();
  const token = (await cookies()).get(SESSION_COOKIE)?.value;
  await logout(token, s?.actor);
  await clearSessionCookie();
  redirect("/login");
}
