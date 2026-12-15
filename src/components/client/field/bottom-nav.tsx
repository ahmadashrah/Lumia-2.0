"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { CalendarDays, ClipboardList, Home, Trophy, UserRound } from "lucide-react";

type Key = "home" | "schedule" | "reports" | "points" | "profile";
const ITEMS: Array<{ key: Key; href: string; icon: typeof Home; match: (p: string) => boolean }> = [
  { key: "home", href: "/field", icon: Home, match: (p) => p === "/field" || p.startsWith("/field/plan") || p.startsWith("/field/project") || p.startsWith("/field/photos") || p.startsWith("/field/drawings") || p.startsWith("/field/paint") || p.startsWith("/field/contacts") || p.startsWith("/field/messages") },
  { key: "schedule", href: "/field/schedule", icon: CalendarDays, match: (p) => p.startsWith("/field/schedule") },
  { key: "reports", href: "/field/reports", icon: ClipboardList, match: (p) => p.startsWith("/field/report") },
  { key: "points", href: "/field/score", icon: Trophy, match: (p) => p.startsWith("/field/score") },
  { key: "profile", href: "/field/profile", icon: UserRound, match: (p) => p.startsWith("/field/profile") },
];

/** Persistent bottom navigation of the employee portal (hidden on the first-sign-in language picker). */
export function BottomNav({ labels, badges }: { labels: Record<Key, string>; badges: Partial<Record<Key, number>> }) {
  const path = usePathname();
  if (path.startsWith("/field/welcome")) return null;
  return (
    <nav aria-label="Main" className="fixed inset-x-0 bottom-0 z-40 border-t border-slate-200 bg-white pb-[env(safe-area-inset-bottom)] dark:border-navy-800 dark:bg-navy-900">
      <ul className="mx-auto grid max-w-lg grid-cols-5">
        {ITEMS.map(({ key, href, icon: Icon, match }) => {
          const active = match(path);
          const n = badges[key] ?? 0;
          return (
            <li key={key}>
              <Link href={href} aria-current={active ? "page" : undefined} className={`relative flex min-h-16 flex-col items-center justify-center gap-1 text-xs font-semibold ${active ? "text-ops" : "text-slate-600 dark:text-slate-300"}`}>
                <Icon size={24} aria-hidden />
                <span>{labels[key]}</span>
                {n > 0 && <span className="absolute top-1.5 start-1/2 ms-2 min-w-5 rounded-full bg-red-600 px-1.5 text-center text-[11px] leading-5 text-white" aria-label={`${n}`}>{n}</span>}
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
