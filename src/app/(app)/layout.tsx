import Link from "next/link";
import { cookies } from "next/headers";
import { Search } from "lucide-react";
import { requireAuth } from "@/lib/server/session";
import { buildNav, isImplemented } from "@/lib/server/nav";
import { Sidebar } from "@/components/client/sidebar";
import { ThemeToggle } from "@/components/client/theme-toggle";
import { logoutAction } from "@/app/login/actions";

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const { actor, user } = await requireAuth();
  const nav = await buildNav(actor);
  const jar = await cookies();
  const theme = jar.get("lumia_theme")?.value === "dark" ? "dark" : "light";
  const collapsed = jar.get("lumia_sidebar")?.value === "collapsed";
  return (
    <div className="flex min-h-screen">
      <Sidebar main={nav.main} admin={nav.admin} initialCollapsed={collapsed} />
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-30 flex h-14 items-center gap-3 border-b border-slate-200 bg-white/85 px-4 ps-14 backdrop-blur md:ps-4 dark:border-navy-800 dark:bg-navy-900/85">
          {isImplemented("/search") && user.role !== "FIELD" ? (
            <form action="/search" className="relative max-w-md flex-1">
              <Search size={16} className="pointer-events-none absolute start-3 top-1/2 -translate-y-1/2 text-slate-400" />
              <input name="q" placeholder="Search projects, clients, tenders…" className="input ps-9" aria-label="Search" />
            </form>
          ) : (
            <div className="flex-1" />
          )}
          <div className="ms-auto flex items-center gap-1">
            <ThemeToggle initial={theme} />
            <Link href="/account" className="hidden items-center gap-2 rounded-lg px-2 py-1.5 text-sm hover:bg-slate-100 sm:flex dark:hover:bg-navy-800">
              <span className="grid h-7 w-7 place-items-center rounded-full bg-navy-900 text-xs font-semibold text-white dark:bg-sky-700">{user.name.slice(0, 1).toUpperCase()}</span>
              <span className="leading-tight">
                <span className="block font-medium text-slate-800 dark:text-slate-100">{user.name}</span>
                <span className="block text-[11px] text-slate-500">{user.role.replace("_", "-")}</span>
              </span>
            </Link>
            <form action={logoutAction}>
              <button className="rounded-lg px-3 py-1.5 text-sm text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-navy-800">Sign out</button>
            </form>
          </div>
        </header>
        <main className="mx-auto w-full max-w-[1400px] flex-1 px-4 py-6 md:px-8">{children}</main>
      </div>
    </div>
  );
}
