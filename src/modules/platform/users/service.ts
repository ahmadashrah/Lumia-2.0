import type { Role, UserStatus } from "@prisma/client";
import { z } from "zod";
import { db } from "@/lib/db";
import { AppError, conflict, notFound, rule, validation } from "@/lib/errors";
import { randomToken } from "@/lib/crypto";
import type { Actor } from "../context";
import { requireCeo } from "../permissions/check";
import { PERMISSIONS, ROLE_TEMPLATES } from "../permissions/catalog";
import { recordAudit } from "../audit/service";
import { hashPassword, validatePasswordStrength } from "../auth/service";
import { setSwitch } from "../switches/service";

const ROLES = ["CEO", "EXECUTIVE", "MANAGER", "FINANCE", "ESTIMATOR", "C_AREA", "FIELD"] as const;

export const createUserSchema = z.object({
  email: z.string().trim().toLowerCase().email().max(200),
  name: z.string().trim().min(2).max(120),
  role: z.enum(ROLES),
  phone: z.string().trim().max(40).optional().or(z.literal("")),
  preferredLanguage: z.string().trim().min(2).max(10).default("en"),
  applyTemplate: z.boolean().default(false),
});

/** Generates a strong one-time password that the user must change at first sign-in. */
export function generateTemporaryPassword() {
  return `Lm-${randomToken(12)}9a`;
}

export async function listUsers() {
  return db.user.findMany({
    orderBy: [{ status: "asc" }, { name: "asc" }],
    select: { id: true, email: true, name: true, role: true, status: true, mfaEnabled: true, phone: true, preferredLanguage: true, createdAt: true, permissions: { select: { permission: true } } },
  });
}

export async function createUser(actor: Actor, input: z.input<typeof createUserSchema>) {
  await requireCeo(actor, { module: "platform", action: "user.create" });
  const data = createUserSchema.parse(input);
  if (data.role === "CEO") throw rule("Additional CEO accounts cannot be created from the application.");
  const exists = await db.user.findUnique({ where: { email: data.email } });
  if (exists) throw conflict("A user with this email already exists.");
  const tempPassword = generateTemporaryPassword();
  const passwordHash = await hashPassword(tempPassword);
  const grants = data.applyTemplate ? ROLE_TEMPLATES[data.role as Exclude<Role, "CEO">] : [];
  const user = await db.$transaction(async (tx) => {
    const u = await tx.user.create({
      data: { email: data.email, name: data.name, role: data.role, phone: data.phone || null, preferredLanguage: data.preferredLanguage, passwordHash, mustChangePassword: true },
    });
    if (grants.length) await tx.permissionGrant.createMany({ data: grants.map((permission) => ({ userId: u.id, permission, grantedById: actor.userId! })) });
    await recordAudit(tx, actor, { module: "platform", action: "user.create", entityType: "User", entityId: u.id, after: { email: u.email, name: u.name, role: u.role, permissions: grants }, result: "SUCCESS" });
    return u;
  });
  return { user, tempPassword };
}

export async function updateUserProfile(actor: Actor, userId: string, input: { name?: string; phone?: string | null; preferredLanguage?: string; role?: Role }) {
  await requireCeo(actor, { module: "platform", action: "user.update", entityType: "User", entityId: userId });
  const u = await db.user.findUnique({ where: { id: userId }, include: { permissions: true } });
  if (!u) throw notFound("User");
  if (input.role && input.role !== u.role) {
    if (u.role === "CEO" || input.role === "CEO") throw rule("The CEO role cannot be assigned or removed from the application.");
  }
  return db.$transaction(async (tx) => {
    const updated = await tx.user.update({
      where: { id: userId },
      data: { name: input.name ?? undefined, phone: input.phone === undefined ? undefined : input.phone || null, preferredLanguage: input.preferredLanguage ?? undefined, role: input.role ?? undefined, version: { increment: 1 } },
    });
    let removed: string[] = [];
    if (input.role && input.role !== u.role) {
      // Drop permissions the new role can never hold.
      removed = u.permissions.map((p) => p.permission).filter((p) => !PERMISSIONS.find((d) => d.key === p)?.eligibleRoles.includes(input.role!));
      if (removed.length) await tx.permissionGrant.deleteMany({ where: { userId, permission: { in: removed } } });
      await tx.session.updateMany({ where: { userId, revokedAt: null }, data: { revokedAt: new Date(), revokedReason: "role changed" } });
    }
    await recordAudit(tx, actor, {
      module: "platform",
      action: "user.update",
      entityType: "User",
      entityId: userId,
      before: { name: u.name, phone: u.phone, preferredLanguage: u.preferredLanguage, role: u.role },
      after: { name: updated.name, phone: updated.phone, preferredLanguage: updated.preferredLanguage, role: updated.role, removedPermissions: removed },
      result: "SUCCESS",
    });
    return updated;
  });
}

/** Replace a user's grants. Every permission must exist and be eligible for the user's role. */
export async function setUserPermissions(actor: Actor, userId: string, permissions: string[], reason?: string) {
  await requireCeo(actor, { module: "platform", action: "user.permissions.set", entityType: "User", entityId: userId });
  const u = await db.user.findUnique({ where: { id: userId }, include: { permissions: true } });
  if (!u) throw notFound("User");
  if (u.role === "CEO") throw rule("The CEO holds every permission implicitly.");
  const wanted = [...new Set(permissions)];
  for (const p of wanted) {
    const def = PERMISSIONS.find((d) => d.key === p);
    if (!def) throw validation(`Unknown permission ${p}`);
    if (!def.eligibleRoles.includes(u.role)) throw validation(`"${def.label}" cannot be granted to role ${u.role}.`);
  }
  const before = u.permissions.map((p) => p.permission).sort();
  await db.$transaction(async (tx) => {
    await tx.permissionGrant.deleteMany({ where: { userId, permission: { notIn: wanted } } });
    const toAdd = wanted.filter((p) => !before.includes(p));
    if (toAdd.length) await tx.permissionGrant.createMany({ data: toAdd.map((permission) => ({ userId, permission, grantedById: actor.userId! })) });
    await recordAudit(tx, actor, { module: "platform", action: "user.permissions.set", entityType: "User", entityId: userId, before, after: wanted.sort(), reason, result: "SUCCESS" });
  });
}

/** Suspension/termination is immediate: all sessions are revoked in the same transaction. */
export async function setUserStatus(actor: Actor, userId: string, status: UserStatus, reason: string) {
  await requireCeo(actor, { module: "platform", action: "user.status.set", entityType: "User", entityId: userId });
  if (!reason?.trim()) throw validation("A reason is required.");
  const u = await db.user.findUnique({ where: { id: userId } });
  if (!u) throw notFound("User");
  if (u.role === "CEO") throw rule("The CEO account cannot be suspended from the application.");
  await db.$transaction(async (tx) => {
    await tx.user.update({ where: { id: userId }, data: { status, version: { increment: 1 } } });
    const revoked = status === "ACTIVE" ? { count: 0 } : await tx.session.updateMany({ where: { userId, revokedAt: null }, data: { revokedAt: new Date(), revokedReason: `account ${status.toLowerCase()}` } });
    await recordAudit(tx, actor, { module: "platform", action: "user.status.set", entityType: "User", entityId: userId, before: { status: u.status }, after: { status, sessionsRevoked: revoked.count }, reason, result: "SUCCESS" });
  });
}

export async function revokeUserSessions(actor: Actor, userId: string, reason: string) {
  await requireCeo(actor, { module: "platform", action: "user.sessions.revoke", entityType: "User", entityId: userId });
  await db.$transaction(async (tx) => {
    const r = await tx.session.updateMany({ where: { userId, revokedAt: null }, data: { revokedAt: new Date(), revokedReason: reason || "revoked by CEO" } });
    await recordAudit(tx, actor, { module: "platform", action: "user.sessions.revoke", entityType: "User", entityId: userId, after: { sessionsRevoked: r.count }, reason, result: "SUCCESS" });
  });
}

export async function resetUserPassword(actor: Actor, userId: string) {
  await requireCeo(actor, { module: "platform", action: "user.password.reset", entityType: "User", entityId: userId });
  const u = await db.user.findUnique({ where: { id: userId } });
  if (!u) throw notFound("User");
  if (u.id === actor.userId) throw rule("Use 'Change password' for your own account.");
  const tempPassword = generateTemporaryPassword();
  const passwordHash = await hashPassword(tempPassword);
  await db.$transaction(async (tx) => {
    await tx.user.update({ where: { id: userId }, data: { passwordHash, mustChangePassword: true, failedLoginCount: 0, lockedUntil: null, version: { increment: 1 } } });
    await tx.session.updateMany({ where: { userId, revokedAt: null }, data: { revokedAt: new Date(), revokedReason: "password reset" } });
    await recordAudit(tx, actor, { module: "platform", action: "user.password.reset", entityType: "User", entityId: userId, result: "SUCCESS" });
  });
  return { tempPassword };
}

export async function resetUserMfa(actor: Actor, userId: string, reason: string) {
  await requireCeo(actor, { module: "platform", action: "user.mfa.reset", entityType: "User", entityId: userId });
  if (userId === actor.userId) throw rule("The CEO's own MFA cannot be reset from inside the application. Use the documented recovery procedure.");
  await db.$transaction(async (tx) => {
    await tx.user.update({ where: { id: userId }, data: { mfaEnabled: false, mfaSecretEnc: null, mfaPendingSecretEnc: null, mfaLastUsedStep: null, version: { increment: 1 } } });
    await tx.session.updateMany({ where: { userId, revokedAt: null }, data: { revokedAt: new Date(), revokedReason: "MFA reset" } });
    await recordAudit(tx, actor, { module: "platform", action: "user.mfa.reset", entityType: "User", entityId: userId, reason, result: "SUCCESS" });
  });
}

/** Company-wide suspension: flips the lockdown switch and revokes every non-CEO session immediately. */
export async function setCompanyLockdown(actor: Actor, enabled: boolean, reason: string) {
  await requireCeo(actor, { module: "platform", action: "security.lockdown" });
  await setSwitch(actor, "security.company_lockdown", enabled, reason);
  if (enabled) {
    await db.$transaction(async (tx) => {
      const r = await tx.session.updateMany({ where: { revokedAt: null, user: { role: { not: "CEO" } } }, data: { revokedAt: new Date(), revokedReason: "company lockdown" } });
      await recordAudit(tx, actor, { module: "platform", action: "security.lockdown.revoke_sessions", after: { sessionsRevoked: r.count }, reason, result: "SUCCESS" });
    });
  }
}

export async function setInitialCeoPassword(password: string) {
  const weak = validatePasswordStrength(password);
  if (weak) throw new AppError("VALIDATION", weak);
  return hashPassword(password);
}

export async function getUserDetail(userId: string) {
  return db.user.findUnique({
    where: { id: userId },
    select: {
      id: true, email: true, name: true, role: true, status: true, mfaEnabled: true, phone: true, preferredLanguage: true, createdAt: true, mustChangePassword: true, lockedUntil: true,
      permissions: { select: { permission: true, grantedAt: true } },
      sessions: { where: { revokedAt: null, expiresAt: { gt: new Date() } }, select: { id: true, createdAt: true, lastSeenAt: true, ip: true, userAgent: true, mfaVerified: true }, orderBy: { lastSeenAt: "desc" } },
    },
  });
}

/** Lightweight directory for pickers (assignments, reminder recipients). Never exposes credentials. */
export async function listActiveUsersBasic(roles?: Role[]) {
  return db.user.findMany({ where: { status: "ACTIVE", ...(roles ? { role: { in: roles } } : {}) }, select: { id: true, name: true, role: true, email: true, phone: true, preferredLanguage: true }, orderBy: { name: "asc" } });
}

export async function getUsersBasic(ids: string[]) {
  if (ids.length === 0) return [];
  return db.user.findMany({ where: { id: { in: ids } }, select: { id: true, name: true, role: true, email: true, phone: true, status: true, preferredLanguage: true } });
}

/** Users holding a permission (explicitly) plus the CEO. Used to route notifications. */
export async function usersWithPermission(permission: string | string[]) {
  const perms = Array.isArray(permission) ? permission : [permission];
  return db.user.findMany({ where: { status: "ACTIVE", OR: [{ role: "CEO" }, { permissions: { some: { permission: { in: perms } } } }] }, select: { id: true, name: true, email: true, phone: true, role: true }, orderBy: { name: "asc" } });
}

/** Self-service: the signed-in user sets their own interface language (employee portal). */
export async function setMyLanguage(actor: Actor, language: string, allowed: readonly string[]) {
  if (!actor.userId) throw new AppError("UNAUTHENTICATED", "Please sign in.");
  const lang = z.string().trim().refine((l) => allowed.includes(l), "Unsupported language").parse(language);
  const u = await db.user.findUniqueOrThrow({ where: { id: actor.userId }, select: { preferredLanguage: true, languageConfirmedAt: true } });
  await db.$transaction(async (tx) => {
    await tx.user.update({ where: { id: actor.userId! }, data: { preferredLanguage: lang, languageConfirmedAt: u.languageConfirmedAt ?? new Date() } });
    await recordAudit(tx, actor, { module: "platform", action: "user.language.set", entityType: "User", entityId: actor.userId!, before: { preferredLanguage: u.preferredLanguage }, after: { preferredLanguage: lang }, result: "SUCCESS" });
  });
}
