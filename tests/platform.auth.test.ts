import { describe, it, expect, beforeAll } from "vitest";
import { authenticator } from "otplib";
import { db } from "@/lib/db";
import { login, getAuthState, beginMfaEnrollment, confirmMfaEnrollment, verifyMfa, changePassword, logout } from "@/modules/platform/auth/service";
import { setUserStatus, setCompanyLockdown, revokeUserSessions, createUser, setUserPermissions } from "@/modules/platform/users/service";
import { makeUser, TEST_PASSWORD, ceo, resetSwitches } from "./helpers";

const ipFor = () => `10.${Math.floor(Math.random() * 255)}.${Math.floor(Math.random() * 255)}.${Math.floor(Math.random() * 255)}`;
const meta = { get ip() { return ipFor(); }, userAgent: "vitest" };

describe("authentication & sessions", () => {
  beforeAll(resetSwitches);

  it("logs in a non-privileged user straight to active", async () => {
    const { user } = await makeUser("FIELD", ["ops.access", "ops.field.use"]);
    const r = await login(user.email, TEST_PASSWORD, meta);
    expect(r.stage).toBe("active");
    const s = await getAuthState(r.token);
    expect(s?.actor.userId).toBe(user.id);
    expect(s?.actor.permissions.has("ops.field.use")).toBe(true);
  });

  it("rejects wrong passwords with a generic message and locks after 5 failures", async () => {
    const { user } = await makeUser("FIELD");
    for (let i = 0; i < 5; i++) await expect(login(user.email, "wrong-password-x", meta)).rejects.toThrow(/Invalid email or password/);
    await expect(login(user.email, TEST_PASSWORD, meta)).rejects.toThrow(/locked/);
    const audits = await db.auditLog.count({ where: { entityId: user.id, action: "auth.login", result: "DENIED" } });
    expect(audits).toBeGreaterThanOrEqual(6);
  });

  it("rate-limits repeated attempts from one IP", async () => {
    const ip = ipFor();
    for (let i = 0; i < 30; i++) await login(`nobody${i}@test.local`, "x-wrong-pass", { ip }).catch(() => null);
    await expect(login("nobody-final@test.local", "x-wrong-pass", { ip })).rejects.toThrow(/Too many attempts/);
  });

  it("unknown accounts get the same generic error", async () => {
    // Unique per run: the per-email rate limit (10 / 15 min) would otherwise trip when the suite is run repeatedly.
    await expect(login(`nobody-${Math.random().toString(36).slice(2, 10)}@test.local`, "whatever-123", meta)).rejects.toThrow(/Invalid email or password/);
  });

  it("forces MFA enrollment for privileged roles, then requires TOTP and rejects replay", async () => {
    const { user } = await makeUser("MANAGER");
    const r = await login(user.email, TEST_PASSWORD, meta);
    expect(r.stage).toBe("mfa_enroll");
    let state = (await getAuthState(r.token))!;
    const { secret } = await beginMfaEnrollment(state);
    await expect(confirmMfaEnrollment(state, "000000")).rejects.toThrow();
    await confirmMfaEnrollment(state, authenticator.generate(secret));
    state = (await getAuthState(r.token))!;
    expect(state.stage).toBe("active");

    // Next login requires verification
    const r2 = await login(user.email, TEST_PASSWORD, meta);
    expect(r2.stage).toBe("mfa_verify");
    const s2 = (await getAuthState(r2.token))!;
    // Same code (same time step) was already used at enrollment → replay rejected
    await expect(verifyMfa(s2, authenticator.generate(secret))).rejects.toThrow(/already-used|Invalid/);
    // Simulate next time step
    await db.user.update({ where: { id: user.id }, data: { mfaLastUsedStep: Math.floor(Date.now() / 30000) - 5 } });
    const s3 = (await getAuthState(r2.token))!;
    await verifyMfa(s3, authenticator.generate(secret));
    expect((await getAuthState(r2.token))!.stage).toBe("active");
  });

  it("requires password change when flagged, and revokes other sessions after change", async () => {
    const { user } = await makeUser("FIELD", [], { mustChangePassword: true });
    const a = await login(user.email, TEST_PASSWORD, meta);
    const b = await login(user.email, TEST_PASSWORD, meta);
    expect(a.stage).toBe("change_password");
    const sa = (await getAuthState(a.token))!;
    await expect(changePassword(sa, TEST_PASSWORD, "short")).rejects.toThrow();
    await changePassword(sa, TEST_PASSWORD, "New-Strong-Passw0rd!");
    expect((await getAuthState(a.token))!.stage).toBe("active");
    expect(await getAuthState(b.token)).toBeNull();
  });

  it("suspension and termination revoke existing sessions immediately", async () => {
    const { actor: ceoActor } = await ceo();
    const { user } = await makeUser("FIELD");
    const r = await login(user.email, TEST_PASSWORD, meta);
    expect(await getAuthState(r.token)).not.toBeNull();
    await setUserStatus(ceoActor, user.id, "TERMINATED", "employment ended");
    expect(await getAuthState(r.token)).toBeNull();
    await expect(login(user.email, TEST_PASSWORD, meta)).rejects.toThrow(/not active/);
  });

  it("CEO can revoke sessions; logout revokes the session", async () => {
    const { actor: ceoActor } = await ceo();
    const { user } = await makeUser("FIELD");
    const r = await login(user.email, TEST_PASSWORD, meta);
    await revokeUserSessions(ceoActor, user.id, "lost phone");
    expect(await getAuthState(r.token)).toBeNull();
    const r2 = await login(user.email, TEST_PASSWORD, meta);
    await logout(r2.token);
    expect(await getAuthState(r2.token)).toBeNull();
  });

  it("idle sessions expire", async () => {
    const { user } = await makeUser("FIELD");
    const r = await login(user.email, TEST_PASSWORD, meta);
    await db.session.updateMany({ where: { userId: user.id }, data: { lastSeenAt: new Date(Date.now() - 10 * 24 * 3600_000) } });
    expect(await getAuthState(r.token)).toBeNull();
  });

  it("company lockdown suspends every non-CEO account immediately; CEO keeps access", async () => {
    const { actor: ceoActor, userId: ceoId } = await ceo();
    const { user } = await makeUser("FIELD");
    const r = await login(user.email, TEST_PASSWORD, meta);
    await setCompanyLockdown(ceoActor, true, "security incident drill");
    expect(await getAuthState(r.token)).toBeNull();
    await expect(login(user.email, TEST_PASSWORD, meta)).rejects.toThrow(/suspended company-wide/);
    const ceoUser = await db.user.findUniqueOrThrow({ where: { id: ceoId } });
    const rc = await login(ceoUser.email, TEST_PASSWORD, meta);
    expect(rc.token).toBeTruthy();
    await setCompanyLockdown(ceoActor, false, "drill complete");
    const r3 = await login(user.email, TEST_PASSWORD, meta);
    expect((await getAuthState(r3.token))?.stage).toBe("active");
  });

  it("non-CEO cannot manage users or permissions, and the denial is audited", async () => {
    const { actor } = await makeUser("EXECUTIVE", ["platform.audit.read"]);
    await expect(createUser(actor, { email: "x@test.local", name: "X Person", role: "FIELD" })).rejects.toThrow(/Only the CEO/);
    await expect(setUserPermissions(actor, actor.userId!, ["finance.read"])).rejects.toThrow(/Only the CEO/);
    const denied = await db.auditLog.count({ where: { actorUserId: actor.userId, result: "DENIED" } });
    expect(denied).toBe(2);
  });

  it("new users have no permissions by default; ineligible permissions are refused", async () => {
    const { actor: ceoActor } = await ceo();
    const { user, tempPassword } = await createUser(ceoActor, { email: `new-${Date.now()}@test.local`, name: "New Field Worker", role: "FIELD" });
    expect(await db.permissionGrant.count({ where: { userId: user.id } })).toBe(0);
    expect(tempPassword.length).toBeGreaterThan(12);
    await expect(setUserPermissions(ceoActor, user.id, ["finance.read"])).rejects.toThrow(/cannot be granted/);
    await setUserPermissions(ceoActor, user.id, ["ops.access", "ops.field.use"]);
    expect(await db.permissionGrant.count({ where: { userId: user.id } })).toBe(2);
  });
});
