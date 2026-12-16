"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useState } from "react";
import clsx from "clsx";
import { Activity, Bot, Building2, ChevronsLeft, ChevronsRight, FileText, Gauge, HardHat, Menu, PaintBucket, Plug, ScrollText, Shield, ToggleRight, Users, Wallet, X, ShieldAlert } from "lucide-react";

const ICONS = { gauge: Gauge, hardhat: HardHat, building: Building2, users: Users, file: FileText, wallet: Wallet, shield: Shield, toggle: ToggleRight, bot: Bot, plug: Plug, paint: PaintBucket, safety: ShieldAlert, activity: Activity, scroll: ScrollText } as const;
const TONE_DOT: Record<string, string> = { ops: "bg-ops", crm: "bg-crm", tender: "bg-tender", finance: "bg-finance", safety: "bg-amber-500", platform: "bg-slate-400" };

export interface SidebarItem {
  href: string;
  label: string;
  icon: string;
  tone: string;
  disabled?: boolean;
  children?: Array<{ href: string; label: string }>;
}

export function Sidebar({ main, admin, initialCollapsed }: { main: SidebarItem[]; admin: SidebarItem[]; initialCollapsed: boolean }) {
  const pathname = usePathname();
  const [collapsed, setCollapsed] = useState(initialCollapsed);
  const [mobileOpen, setMobileOpen] = useState(false);
  const [lastPath, setLastPath] = useState(pathname);
  if (pathname !== lastPath) {
    setLastPath(pathname);
    setMobileOpen(false);
  }

  function toggle() {
    const next = !collapsed;
    setCollapsed(next);
    document.cookie = `lumia_sidebar=${next ? "collapsed" : "open"}; path=/; max-age=31536000; samesite=lax`;
  }

  const matches = (href: string) => pathname === href || pathname.startsWith(href + "/");
  /** The most specific matching link wins, so /ops does not light up on /ops/materials pages. */
  const best = (hrefs: string[]) => hrefs.filter(matches).sort((a, b) => b.length - a.length)[0];
  const activeTop = best([...main, ...admin].flatMap((i) => [i.href, ...(i.children ?? []).map((c) => c.href)]));
  const activeItem = [...main, ...admin].find((i) => i.href === activeTop || (i.children ?? []).some((c) => c.href === activeTop));

  const renderItem = (item: SidebarItem) => {
    const Icon = ICONS[item.icon as keyof typeof ICONS] ?? Gauge;
    const active = item === activeItem;
    const activeChild = best((item.children ?? []).map((c) => c.href));
    return (
      <li key={item.href}>
        <Link
          href={item.href}
          title={collapsed ? item.label : undefined}
          className={clsx(
            "group flex items-center gap-3 rounded-lg px-3 py-2 text-sm font-medium transition-colors",
            active ? "bg-white/10 text-white" : "text-slate-300 hover:bg-white/5 hover:text-white",
            item.disabled && "opacity-60",
          )}
        >
          <span className="relative">
            <Icon size={18} />
            <span className={clsx("absolute -end-1 -top-1 h-1.5 w-1.5 rounded-full", TONE_DOT[item.tone])} />
          </span>
          {!collapsed && <span className="flex-1 truncate">{item.label}</span>}
          {!collapsed && item.disabled && <span className="rounded bg-white/10 px-1.5 text-[10px] tracking-wide uppercase">Off</span>}
        </Link>
        {!collapsed && active && item.children && (
          <ul className="mt-1 mb-2 space-y-0.5 border-s border-white/10 ps-3 ms-5">
            {item.children.map((c) => (
              <li key={c.href}>
                <Link href={c.href} className={clsx("block rounded-md px-2 py-1.5 text-[13px]", c.href === activeChild ? "text-white" : "text-slate-400 hover:text-white")}>
                  {c.label}
                </Link>
              </li>
            ))}
          </ul>
        )}
      </li>
    );
  };

  const content = (
    <div className="flex h-full flex-col">
      <div className={clsx("flex h-14 items-center border-b border-white/10", collapsed ? "justify-center" : "justify-between px-4")}>
        <Link href="/" className="flex items-center gap-2 text-white">
          <span className="grid h-8 w-8 place-items-center rounded-lg bg-white/10 text-sm font-bold ring-1 ring-white/20">L</span>
          {!collapsed && (
            <span className="leading-tight">
              <span className="block text-sm font-semibold tracking-[0.2em]">LUMIA</span>
              <span className="block text-[10px] text-slate-400">Ashrah Painting Ltd.</span>
            </span>
          )}
        </Link>
        <button className="text-slate-400 hover:text-white md:hidden" onClick={() => setMobileOpen(false)} aria-label="Close menu">
          <X size={20} />
        </button>
      </div>
      <nav className="flex-1 overflow-y-auto px-2 py-4">
        <ul className="space-y-1">{main.map(renderItem)}</ul>
        {admin.length > 0 && (
          <>
            {!collapsed && <p className="mt-6 mb-2 px-3 text-[10px] font-semibold tracking-widest text-slate-500 uppercase">CEO Administration</p>}
            {collapsed && <div className="my-4 border-t border-white/10" />}
            <ul className="space-y-1">{admin.map(renderItem)}</ul>
          </>
        )}
      </nav>
      <button onClick={toggle} className="hidden h-10 items-center justify-center border-t border-white/10 text-slate-400 hover:text-white md:flex" aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"}>
        {collapsed ? <ChevronsRight size={18} className="rtl-flip" /> : <ChevronsLeft size={18} className="rtl-flip" />}
      </button>
    </div>
  );

  return (
    <>
      <button className="fixed start-3 top-3 z-40 rounded-lg bg-navy-900 p-2 text-white shadow md:hidden" onClick={() => setMobileOpen(true)} aria-label="Open menu">
        <Menu size={18} />
      </button>
      <aside className={clsx("sticky top-0 hidden h-screen shrink-0 bg-navy-900 transition-[width] md:block", collapsed ? "w-16" : "w-64")}>{content}</aside>
      {mobileOpen && (
        <div className="fixed inset-0 z-50 md:hidden">
          <div className="absolute inset-0 bg-navy-950/60" onClick={() => setMobileOpen(false)} />
          <aside className="absolute inset-y-0 start-0 w-72 bg-navy-900">{content}</aside>
        </div>
      )}
    </>
  );
}
