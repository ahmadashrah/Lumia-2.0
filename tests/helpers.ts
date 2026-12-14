import type { Role } from "@prisma/client";
import { randomUUID } from "node:crypto";
import { db } from "@/lib/db";
import { hashPassword, actorFromUser } from "@/modules/platform/auth/service";
import type { Actor } from "@/modules/platform/context";
import { seedSwitches } from "@/modules/platform/switches/service";

export const TEST_PASSWORD = "Correct-Horse-9-Battery";
let pwHash: string | null = null;

export async function makeUser(role: Role, permissions: string[] = [], opts: { mustChangePassword?: boolean; name?: string } = {}) {
  pwHash ??= await hashPassword(TEST_PASSWORD);
  const id = randomUUID().slice(0, 8);
  const user = await db.user.create({
    data: {
      email: `${role.toLowerCase()}-${id}@test.local`,
      name: opts.name ?? `${role} ${id}`,
      role,
      passwordHash: pwHash,
      mustChangePassword: opts.mustChangePassword ?? false,
      permissions: { create: permissions.map((permission) => ({ permission, grantedById: "test" })) },
    },
  });
  return { user, actor: actorFromUser(user, new Set(permissions)) as Actor };
}

let ceoCache: { actor: Actor; userId: string } | null = null;
export async function ceo() {
  if (ceoCache) return ceoCache;
  const { user, actor } = await makeUser("CEO");
  ceoCache = { actor, userId: user.id };
  return ceoCache;
}

export async function resetSwitches() {
  await seedSwitches();
  const { SWITCHES } = await import("@/modules/platform/switches/catalog");
  for (const s of SWITCHES) await db.systemSwitch.update({ where: { key: s.key }, data: { enabled: s.defaultEnabled } });
}

export async function setSwitchRaw(key: string, enabled: boolean) {
  await seedSwitches();
  await db.systemSwitch.update({ where: { key }, data: { enabled } });
}

export function uid() {
  return randomUUID().slice(0, 8);
}
