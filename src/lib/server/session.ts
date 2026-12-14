import "server-only";
import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import { cache } from "react";
import { getAuthState, type AuthState } from "@/modules/platform/auth/service";
import type { Actor } from "@/modules/platform/context";

export const SESSION_COOKIE = "lumia_session";

export async function clientIp(): Promise<string | null> {
  const h = await headers();
  // Only trust X-Forwarded-For when deployed behind a trusted proxy (see README).
  const xff = process.env.TRUST_PROXY === "true" ? h.get("x-forwarded-for")?.split(",")[0]?.trim() : null;
  return xff || h.get("x-real-ip") || null;
}

export const getAuth = cache(async (): Promise<AuthState | null> => {
  const jar = await cookies();
  return getAuthState(jar.get(SESSION_COOKIE)?.value, await clientIp());
});

export async function setSessionCookie(token: string) {
  const jar = await cookies();
  jar.set(SESSION_COOKIE, token, { httpOnly: true, secure: process.env.NODE_ENV === "production", sameSite: "lax", path: "/", maxAge: 60 * 60 * 24 * 14 });
}

export async function clearSessionCookie() {
  const jar = await cookies();
  jar.delete(SESSION_COOKIE);
}

const STAGE_PATH = { mfa_verify: "/login/mfa", mfa_enroll: "/login/mfa-setup", change_password: "/login/password" } as const;

/** For pages: returns a fully-authenticated state or redirects. */
export async function requireAuth(): Promise<AuthState> {
  const state = await getAuth();
  if (!state) redirect("/login");
  if (state.stage !== "active") redirect(STAGE_PATH[state.stage]);
  return state;
}

export async function requireActor(): Promise<Actor> {
  return (await requireAuth()).actor;
}
