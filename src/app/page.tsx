import { redirect } from "next/navigation";
import { requireAuth } from "@/lib/server/session";
import { buildNav, homePathFor } from "@/lib/server/nav";

export default async function Home() {
  const { actor } = await requireAuth();
  redirect(homePathFor(actor, await buildNav(actor)));
}
