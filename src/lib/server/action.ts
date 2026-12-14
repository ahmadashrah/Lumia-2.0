import "server-only";
import { ZodError } from "zod";
import { unstable_rethrow } from "next/navigation";
import { Prisma } from "@prisma/client";
import { isAppError } from "@/lib/errors";
import { getAuth } from "./session";
import { limitFor } from "@/modules/platform/ratelimit";
import type { Actor } from "@/modules/platform/context";

export type ActionResult<T = unknown> = { ok: true; data: T; message?: string } | { ok: false; error: string; code?: string; fieldErrors?: Record<string, string> };

function fromZod(e: ZodError): ActionResult<never> {
  const fieldErrors: Record<string, string> = {};
  for (const i of e.issues) fieldErrors[i.path.join(".") || "_"] = i.message;
  return { ok: false, code: "VALIDATION", error: "Please correct the highlighted fields.", fieldErrors };
}

/** Convert any thrown error into a safe ActionResult. Internal details are never returned to the client. */
export function toActionError(e: unknown): ActionResult<never> {
  if (isAppError(e)) return { ok: false, code: e.code, error: e.message, fieldErrors: e.fieldErrors };
  if (e instanceof ZodError) return fromZod(e);
  if (e instanceof Prisma.PrismaClientKnownRequestError) {
    if (e.code === "P2002") return { ok: false, code: "CONFLICT", error: "A record with these details already exists." };
    if (e.code === "P2025") return { ok: false, code: "NOT_FOUND", error: "The record no longer exists." };
    if (e.code === "P2034") return { ok: false, code: "CONFLICT", error: "The record was changed by someone else. Reload and try again." };
  }
  const msg = (e as Error)?.message ?? "";
  if (msg.includes("append-only") || msg.includes("immutable")) return { ok: false, code: "FORBIDDEN", error: "This record is protected and cannot be changed." };
  console.error("[lumia] unhandled action error", (e as Error)?.name, msg.slice(0, 500));
  return { ok: false, error: "Something went wrong. The action was not completed." };
}

/** Wrap a server action body: requires a fully authenticated session and normalizes errors. */
export async function withActor<T>(fn: (actor: Actor) => Promise<T>, message?: string): Promise<ActionResult<T>> {
  try {
    const state = await getAuth();
    if (!state || state.stage !== "active") return { ok: false, code: "UNAUTHENTICATED", error: "Your session has ended. Please sign in again." };
    await limitFor("action", state.actor.userId ?? state.actor.name);
    const data = await fn(state.actor);
    return { ok: true, data, message };
  } catch (e) {
    unstable_rethrow(e); // let redirect()/notFound() propagate
    return toActionError(e);
  }
}
