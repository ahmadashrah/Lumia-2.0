import type { Role } from "@prisma/client";
import { randomUUID } from "node:crypto";

export type ActorType = "USER" | "SYSTEM" | "AUTOMATION";

/** Who is acting. Built server-side from a verified session (or for automations); never from client input. */
export interface Actor {
  userId: string | null;
  name: string;
  role: Role | "SYSTEM";
  type: ActorType;
  permissions: ReadonlySet<string>;
  correlationId: string;
  ip?: string | null;
  automationKey?: string;
  automationVersion?: string;
}

export function newCorrelationId(): string {
  return randomUUID();
}

export function automationActor(automationKey: string, automationVersion: string, correlationId?: string): Actor {
  return {
    userId: null,
    name: `automation:${automationKey}`,
    role: "SYSTEM",
    type: "AUTOMATION",
    permissions: new Set(),
    correlationId: correlationId ?? newCorrelationId(),
    automationKey,
    automationVersion,
  };
}

export function systemActor(name = "system", correlationId?: string): Actor {
  return { userId: null, name, role: "SYSTEM", type: "SYSTEM", permissions: new Set(), correlationId: correlationId ?? newCorrelationId() };
}
