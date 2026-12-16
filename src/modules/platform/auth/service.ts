import { hash as argonHash, verify as argonVerify } from "@node-rs/argon2";
import { authenticator } from "otplib";
import type { Role, Session, User } from "@prisma/client";
import { db } from "@/lib/db";
import { AppError, validation } from "@/lib/errors";
import { decryptSecret, encryptSecret, hmacHex, randomToken } from "@/lib/crypto";
import { isPrivilegedRole } from "../permissions/catalog";
import { isSwitchOn } from "../switches/service";
import { recordAudit } from "../audit/service";
import { newCorrelationId, systemActor, type Actor } from "../context";
import { rateLimit } from "../ratelimit";

authenticator.options = { window: 1, step: 30 };

// ── Session policy (restrictive defaults; documented in PERMISSIONS.md) ──
export const SESSION_POLICY = {
  privileged: { absoluteHours: 12, idleMinutes: 120 },
  standard: { absoluteHours: 24 * 14, idleMinutes: 60 * 24 * 3 },
  maxFailedLogins: 5,
  lockoutMinutes: 15,
};

const ARGON = { memoryCost: 19456, timeCost: 2, parallelism: 1 };

export async function hashPassword(pw: string) {
  return argonHash(pw, ARGON);
}

export function validatePasswordStrength(pw: string): string | null {
  if (pw.length < 12) return "Password must be at least 12 characters.";
  if (pw.length > 200) return "Password is too long.";
  const classes = [/[a-z]/, /[A-Z]/, /\d/, /[^A-Za-z0-9]/].filter((r) => r.test(pw)).length;
  if (classes < 3) return "Use at least three of: lowercase, uppercase, digits, symbols.";
  return null;
}

const DUMMY_HASH_PROMISE = hashPassword("lumia-timing-equalizer-not-a-password");

function tokenHash(token: string) {
  return hmacHex(`session:${token}`);
}

function policyFor(role: Role) {
  return isPrivilegedRole(role) ? SESSION_POLICY.privileged : SESSION_POLICY.standard;
}

export type AuthStage = "mfa_verify" | "mfa_enroll" | "change_password" | "active";

export interface AuthState {
  stage: AuthStage;
  user: User;
  session: Session;
  actor: Actor;
}

function stageFor(user: User, session: Session): AuthStage {
  if (user.mfaEnabled && !session.mfaVerified) return "mfa_verify";
  if (!user.mfaEnabled && isPrivilegedRole(user.role)) return "mfa_enroll";
  if (user.mustChangePassword) return "change_password";
  return "active";
}

export async function loadPermissions(userId: string): Promise<Set<string>> {
  const grants = await db.permissionGrant.findMany({ where: { userId }, select: { permission: true } });
  return new Set(grants.map((g) => g.permission));
}

export function actorFromUser(user: Pick<User, "id" | "name" | "role">, permissions: Set<string>, ip?: string | null, correlationId?: string): Actor {
  return { userId: user.id, name: user.name, role: user.role, type: "USER", permissions, correlationId: correlationId ?? newCorrelationId(), ip };
}

export interface LoginResult {
  token: string;
  stage: AuthStage;
}

export async function login(email: string, password: string, meta: { ip?: string | null; userAgent?: string | null }): Promise<LoginResult> {
  const normalized = email.trim().toLowerCase();
  const ip = meta.ip ?? "unknown";
  await rateLimit(`login:ip:${ip}`, 30, 300);
  await rateLimit(`login:email:${normalized}`, 10, 900);
  const anon = { ...systemActor("anonymous"), ip };

  const user = await db.user.findUnique({ where: { email: normalized } });
  if (!user) {
    await argonVerify(await DUMMY_HASH_PROMISE, password).catch(() => false);
    await recordAudit(db, anon, { module: "platform", action: "auth.login", entityType: "User", entityId: normalized, result: "DENIED", reason: "unknown account" });
    throw new AppError("UNAUTHENTICATED", "Invalid email or password.");
  }
  const actor = actorFromUser(user, new Set(), ip);

  if (user.lockedUntil && user.lockedUntil > new Date()) {
    await recordAudit(db, actor, { module: "platform", action: "auth.login", entityType: "User", entityId: user.id, result: "DENIED", reason: "account temporarily locked" });
    throw new AppError("UNAUTHENTICATED", "Account temporarily locked after repeated failures. Try again later.");
  }

  const ok = await argonVerify(user.passwordHash, password).catch(() => false);
  if (!ok) {
    const fails = user.failedLoginCount + 1;
    const lock = fails >= SESSION_POLICY.maxFailedLogins;
    await db.user.update({
      where: { id: user.id },
      data: { failedLoginCount: lock ? 0 : fails, lockedUntil: lock ? new Date(Date.now() + SESSION_POLICY.lockoutMinutes * 60_000) : undefined },
    });
    await recordAudit(db, actor, { module: "platform", action: "auth.login", entityType: "User", entityId: user.id, result: "DENIED", reason: lock ? "bad password; account locked" : "bad password" });
    throw new AppError("UNAUTHENTICATED", "Invalid email or password.");
  }

  if (user.status !== "ACTIVE") {
    await recordAudit(db, actor, { module: "platform", action: "auth.login", entityType: "User", entityId: user.id, result: "DENIED", reason: `account ${user.status}` });
    throw new AppError("UNAUTHENTICATED", "This account is not active. Contact the CEO.");
  }
  if (user.role !== "CEO" && (await isSwitchOn("security.company_lockdown"))) {
    await recordAudit(db, actor, { module: "platform", action: "auth.login", entityType: "User", entityId: user.id, result: "DENIED", reason: "company lockdown active" });
    throw new AppError("UNAUTHENTICATED", "Accounts are suspended company-wide. Contact the CEO.");
  }

  const token = randomToken(32);
  const policy = policyFor(user.role);
  const session = await db.$transaction(async (tx) => {
    await tx.user.update({ where: { id: user.id }, data: { failedLoginCount: 0, lockedUntil: null } });
    const s = await tx.session.create({
      data: {
        tokenHash: tokenHash(token),
        userId: user.id,
        mfaVerified: false,
        expiresAt: new Date(Date.now() + policy.absoluteHours * 3600_000),
        ip: meta.ip ?? null,
        userAgent: meta.userAgent?.slice(0, 300) ?? null,
      },
    });
    await recordAudit(tx, actor, { module: "platform", action: "auth.login", entityType: "Session", entityId: s.id, result: "SUCCESS" });
    return s;
  });
  return { token, stage: stageFor(user, session) };
}

/** Validate a raw session token. Returns null for any invalid/expired/revoked/suspended state. */
export async function getAuthState(token: string | undefined | null, ip?: string | null): Promise<AuthState | null> {
  if (!token || token.length > 200) return null;
  const session = await db.session.findUnique({ where: { tokenHash: tokenHash(token) }, include: { user: true } });
  if (!session || session.revokedAt) return null;
  const now = Date.now();
  if (session.expiresAt.getTime() <= now) return null;
  const { user } = session;
  if (user.status !== "ACTIVE") return null;
  const policy = policyFor(user.role);
  if (now - session.lastSeenAt.getTime() > policy.idleMinutes * 60_000) {
    await db.session.update({ where: { id: session.id }, data: { revokedAt: new Date(), revokedReason: "idle timeout" } });
    return null;
  }
  if (user.role !== "CEO" && (await isSwitchOn("security.company_lockdown"))) return null;
  if (now - session.lastSeenAt.getTime() > 60_000) {
    await db.session.update({ where: { id: session.id }, data: { lastSeenAt: new Date() } });
  }
  const permissions = await loadPermissions(user.id);
  const { user: _u, ...sessionOnly } = session;
  return { stage: stageFor(user, sessionOnly), user, session: sessionOnly, actor: actorFromUser(user, permissions, ip) };
}

function checkTotp(secretEnc: string, code: string, lastStep: number | null): number | null {
  const secret = decryptSecret(secretEnc);
  const clean = code.replace(/\s/g, "");
  if (!/^\d{6}$/.test(clean)) return null;
  const delta = authenticator.checkDelta(clean, secret);
  if (delta === null) return null;
  const step = Math.floor(Date.now() / 30_000) + delta;
  if (lastStep !== null && step <= lastStep) return null; // replay protection
  return step;
}

export async function verifyMfa(state: AuthState, code: string) {
  await rateLimit(`mfa:${state.user.id}`, 10, 300);
  if (!state.user.mfaEnabled || !state.user.mfaSecretEnc) throw validation("MFA is not enrolled.");
  const step = checkTotp(state.user.mfaSecretEnc, code, state.user.mfaLastUsedStep);
  if (step === null) {
    await recordAudit(db, state.actor, { module: "platform", action: "auth.mfa.verify", entityType: "Session", entityId: state.session.id, result: "DENIED" });
    throw validation("Invalid or already-used code.");
  }
  await db.$transaction(async (tx) => {
    await tx.user.update({ where: { id: state.user.id }, data: { mfaLastUsedStep: step } });
    await tx.session.update({ where: { id: state.session.id }, data: { mfaVerified: true } });
    await recordAudit(tx, state.actor, { module: "platform", action: "auth.mfa.verify", entityType: "Session", entityId: state.session.id, result: "SUCCESS" });
  });
}

export async function beginMfaEnrollment(state: AuthState): Promise<{ secret: string; otpauthUrl: string }> {
  if (state.user.mfaEnabled) throw validation("MFA is already enabled.");
  const existing = await db.user.findUniqueOrThrow({ where: { id: state.user.id }, select: { mfaPendingSecretEnc: true } });
  if (existing.mfaPendingSecretEnc) {
    const secret = decryptSecret(existing.mfaPendingSecretEnc);
    return { secret, otpauthUrl: authenticator.keyuri(state.user.email, "LUMIA (Ashrah Painting)", secret) };
  }
  const secret = authenticator.generateSecret(20);
  await db.user.update({ where: { id: state.user.id }, data: { mfaPendingSecretEnc: encryptSecret(secret) } });
  return { secret, otpauthUrl: authenticator.keyuri(state.user.email, "LUMIA (Ashrah Painting)", secret) };
}

export async function confirmMfaEnrollment(state: AuthState, code: string) {
  await rateLimit(`mfa:${state.user.id}`, 10, 300);
  const fresh = await db.user.findUniqueOrThrow({ where: { id: state.user.id } });
  if (!fresh.mfaPendingSecretEnc) throw validation("Start enrollment first.");
  const step = checkTotp(fresh.mfaPendingSecretEnc, code, null);
  if (step === null) throw validation("Invalid code. Check your authenticator app clock and try again.");
  await db.$transaction(async (tx) => {
    await tx.user.update({
      where: { id: fresh.id },
      data: { mfaSecretEnc: fresh.mfaPendingSecretEnc, mfaPendingSecretEnc: null, mfaEnabled: true, mfaLastUsedStep: step, version: { increment: 1 } },
    });
    await tx.session.update({ where: { id: state.session.id }, data: { mfaVerified: true } });
    await recordAudit(tx, state.actor, { module: "platform", action: "auth.mfa.enroll", entityType: "User", entityId: fresh.id, result: "SUCCESS" });
  });
}

export async function changePassword(state: AuthState, current: string, next: string) {
  await rateLimit(`pwchange:${state.user.id}`, 10, 900);
  const ok = await argonVerify(state.user.passwordHash, current).catch(() => false);
  if (!ok) throw validation("Current password is incorrect.", { current: "Incorrect password" });
  const weak = validatePasswordStrength(next);
  if (weak) throw validation(weak, { next: weak });
  if (current === next) throw validation("New password must differ from the current password.");
  const passwordHash = await hashPassword(next);
  await db.$transaction(async (tx) => {
    await tx.user.update({ where: { id: state.user.id }, data: { passwordHash, mustChangePassword: false, passwordChangedAt: new Date(), version: { increment: 1 } } });
    // Revoke every other session after a password change.
    await tx.session.updateMany({ where: { userId: state.user.id, revokedAt: null, id: { not: state.session.id } }, data: { revokedAt: new Date(), revokedReason: "password changed" } });
    await recordAudit(tx, state.actor, { module: "platform", action: "auth.password.change", entityType: "User", entityId: state.user.id, result: "SUCCESS" });
  });
}

export async function logout(token: string | undefined | null, actor?: Actor) {
  if (!token) return;
  const s = await db.session.findUnique({ where: { tokenHash: tokenHash(token) } });
  if (!s || s.revokedAt) return;
  await db.$transaction(async (tx) => {
    await tx.session.update({ where: { id: s.id }, data: { revokedAt: new Date(), revokedReason: "logout" } });
    if (actor) await recordAudit(tx, actor, { module: "platform", action: "auth.logout", entityType: "Session", entityId: s.id, result: "SUCCESS" });
  });
}

export const __testing = { tokenHash };

/**
 * Re-check the signed-in user's own password before an authenticated signature or acknowledgement.
 * Rate-limited; never signs on anyone else's behalf.
 */
export async function verifyOwnPassword(userId: string, password: string): Promise<boolean> {
  await rateLimit(`signature:${userId}`, 10, 900);
  const user = await db.user.findUnique({ where: { id: userId }, select: { passwordHash: true, status: true } });
  if (!user || user.status !== "ACTIVE" || !password) return false;
  return argonVerify(user.passwordHash, password).catch(() => false);
}
