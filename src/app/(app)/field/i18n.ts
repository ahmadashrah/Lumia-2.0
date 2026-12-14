import "server-only";
import { requireAuth } from "@/lib/server/session";
import { fieldDict } from "@/i18n/field";

export async function fieldContext() {
  const { actor, user } = await requireAuth();
  const t = fieldDict(user.preferredLanguage);
  return { actor, user, t, lang: user.preferredLanguage === "ar" ? "ar" : "en" };
}
