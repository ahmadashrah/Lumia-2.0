import "server-only";
import type { Actor } from "@/modules/platform/context";
import { isCeo } from "@/modules/platform/permissions/check";
import { canAccessOpsFile } from "@/modules/ops/interface";
import { canAccessCrmFile } from "@/modules/crm/interface";
import { canAccessTenderFile } from "@/modules/tender/interface";
import { canAccessFinanceFile } from "@/modules/finance/interface";
import { canAccessSafetyFile } from "@/modules/safety/interface";

type Resolver = (actor: Actor, fileId: string) => Promise<boolean | null>;

/** Each module decides access to files attached to its own records. null = "not mine". */
const RESOLVERS: Resolver[] = [canAccessOpsFile, canAccessCrmFile, canAccessTenderFile, canAccessFinanceFile, canAccessSafetyFile];

export function registerFileResolver(r: Resolver) {
  if (!RESOLVERS.includes(r)) RESOLVERS.push(r);
}

export async function canAccessFile(actor: Actor, fileId: string): Promise<boolean> {
  if (isCeo(actor)) return true;
  for (const r of RESOLVERS) {
    const v = await r(actor, fileId);
    if (v === true) return true;
  }
  return false;
}

/** Same-origin check for state-changing route handlers (server actions have this built in). */
export function sameOrigin(req: Request): boolean {
  const origin = req.headers.get("origin");
  const host = req.headers.get("host");
  if (!origin || !host) return false;
  try {
    return new URL(origin).host === host;
  } catch {
    return false;
  }
}
