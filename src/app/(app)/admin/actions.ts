"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { withActor, type ActionResult } from "@/lib/server/action";
import { createUser, setUserPermissions, setUserStatus, revokeUserSessions, resetUserPassword, resetUserMfa, updateUserProfile, setCompanyLockdown } from "@/modules/platform/users/service";
import { setSwitch } from "@/modules/platform/switches/service";

export async function createUserAction(_p: ActionResult | null, fd: FormData) {
  return withActor(async (actor) => {
    const r = await createUser(actor, {
      email: String(fd.get("email") ?? ""),
      name: String(fd.get("name") ?? ""),
      role: String(fd.get("role") ?? "") as "FIELD",
      phone: String(fd.get("phone") ?? ""),
      preferredLanguage: String(fd.get("preferredLanguage") ?? "en"),
      applyTemplate: fd.get("applyTemplate") === "on",
    });
    revalidatePath("/admin/users");
    return { userId: r.user.id, tempPassword: r.tempPassword, email: r.user.email };
  });
}

export async function updateUserAction(_p: ActionResult | null, fd: FormData) {
  return withActor(async (actor) => {
    const id = String(fd.get("userId"));
    await updateUserProfile(actor, id, {
      name: String(fd.get("name") ?? "") || undefined,
      phone: String(fd.get("phone") ?? ""),
      preferredLanguage: String(fd.get("preferredLanguage") ?? "") || undefined,
      role: (String(fd.get("role") ?? "") || undefined) as never,
    });
    revalidatePath(`/admin/users/${id}`);
    return null;
  }, "Profile saved.");
}

export async function setPermissionsAction(_p: ActionResult | null, fd: FormData) {
  return withActor(async (actor) => {
    const id = String(fd.get("userId"));
    await setUserPermissions(actor, id, fd.getAll("permission").map(String), String(fd.get("reason") ?? "") || undefined);
    revalidatePath(`/admin/users/${id}`);
    return null;
  }, "Permissions saved. They apply on the user's next request.");
}

export async function setStatusAction(_p: ActionResult | null, fd: FormData) {
  return withActor(async (actor) => {
    const id = String(fd.get("userId"));
    const status = z.enum(["ACTIVE", "SUSPENDED", "TERMINATED"]).parse(fd.get("status"));
    await setUserStatus(actor, id, status, String(fd.get("reason") ?? ""));
    revalidatePath(`/admin/users/${id}`);
    revalidatePath("/admin/users");
    return null;
  }, "Account status updated.");
}

export async function revokeSessionsAction(_p: ActionResult | null, fd: FormData) {
  return withActor(async (actor) => {
    const id = String(fd.get("userId"));
    await revokeUserSessions(actor, id, String(fd.get("reason") ?? ""));
    revalidatePath(`/admin/users/${id}`);
    return null;
  }, "All sessions revoked.");
}

export async function resetPasswordAction(_p: ActionResult | null, fd: FormData) {
  return withActor(async (actor) => {
    const r = await resetUserPassword(actor, String(fd.get("userId")));
    return r;
  });
}

export async function resetMfaAction(_p: ActionResult | null, fd: FormData) {
  return withActor(async (actor) => {
    await resetUserMfa(actor, String(fd.get("userId")), String(fd.get("reason") ?? ""));
    return null;
  }, "MFA reset. The user must enroll again at next sign-in.");
}

export async function setSwitchAction(_p: ActionResult | null, fd: FormData) {
  return withActor(async (actor) => {
    const key = String(fd.get("key"));
    const enabled = fd.get("enabled") === "true";
    if (key === "security.company_lockdown") await setCompanyLockdown(actor, enabled, String(fd.get("reason") ?? ""));
    else await setSwitch(actor, key, enabled, String(fd.get("reason") ?? ""));
    revalidatePath("/admin/switches");
    revalidatePath("/dashboard");
    return null;
  }, "Switch updated.");
}
