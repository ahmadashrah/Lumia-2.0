import Link from "next/link";
import { cookies } from "next/headers";
import { requireAuth } from "@/lib/server/session";
import { ModuleGate } from "@/lib/server/page";
import { fieldDict, portalLang } from "@/i18n/field";
import { ThemeToggle } from "@/components/client/theme-toggle";
import { BottomNav } from "@/components/client/field/bottom-nav";
import { portalBadges } from "@/modules/ops/messages";

/** Employee portal shell: mobile-first, bottom navigation, the employee's own language and direction. */
export default async function PortalLayout({ children }: { children: React.ReactNode }) {
  const { actor, user } = await requireAuth();
  const lang = portalLang(user.preferredLanguage);
  const t = fieldDict(lang);
  const theme = (await cookies()).get("lumia_theme")?.value === "dark" ? "dark" : "light";
  const badges = await portalBadges(actor).catch(() => ({ unreadMessages: 0, plansToConfirm: 0 }));
  return (
    <div dir={t.dir} lang={lang} className="portal min-h-screen pb-28">
      <header className="sticky top-0 z-30 border-b border-slate-200 bg-white/95 backdrop-blur dark:border-navy-800 dark:bg-navy-900/95">
        <div className="mx-auto flex h-14 max-w-lg items-center gap-2 px-4">
          <Link href="/field" className="text-lg font-bold tracking-wide text-navy-900 dark:text-white">LUMIA</Link>
          {user.role !== "FIELD" && <Link href="/" className="text-xs text-slate-500 underline">Lumia</Link>}
          <div className="ms-auto"><ThemeToggle initial={theme} /></div>
        </div>
      </header>
      <ModuleGate module="ops">
        <main className="mx-auto w-full max-w-lg px-4 py-4">{children}</main>
      </ModuleGate>
      <BottomNav
        labels={{ home: t.navHome, schedule: t.navSchedule, reports: t.navReports, points: t.navPoints, profile: t.navProfile }}
        badges={{ home: badges.plansToConfirm + badges.unreadMessages }}
      />
    </div>
  );
}
