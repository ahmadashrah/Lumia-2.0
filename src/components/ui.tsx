import Link from "next/link";
import clsx from "clsx";
import type { ReactNode } from "react";

export type ModuleTone = "ops" | "crm" | "tender" | "finance" | "safety" | "platform";

export const toneText: Record<ModuleTone, string> = {
  ops: "text-ops",
  crm: "text-crm",
  tender: "text-tender",
  finance: "text-finance",
  safety: "text-safety dark:text-amber-400",
  platform: "text-navy-900 dark:text-slate-100",
};
export const toneBg: Record<ModuleTone, string> = {
  ops: "bg-ops",
  crm: "bg-crm",
  tender: "bg-tender",
  finance: "bg-finance",
  safety: "bg-safety",
  platform: "bg-navy-900",
};
export const toneSoft: Record<ModuleTone, string> = {
  ops: "bg-ops-soft text-ops dark:bg-ops/15",
  crm: "bg-crm-soft text-crm dark:bg-crm/15",
  tender: "bg-tender-soft text-tender dark:bg-tender/15",
  finance: "bg-finance-soft text-finance dark:bg-finance/15",
  safety: "bg-safety-soft text-safety dark:bg-amber-500/15 dark:text-amber-300",
  platform: "bg-platform-soft text-navy-900 dark:bg-navy-800 dark:text-slate-200",
};

export function PageHeader({ title, subtitle, tone = "platform", actions, eyebrow, back }: { title: ReactNode; subtitle?: ReactNode; tone?: ModuleTone; actions?: ReactNode; eyebrow?: ReactNode; back?: { href: string; label: string } }) {
  return (
    <div className="mb-6 flex flex-col gap-3 md:flex-row md:items-end md:justify-between">
      <div className="min-w-0">
        {back && (
          <Link href={back.href} className="mb-2 inline-flex items-center gap-1 text-xs font-medium text-slate-500 hover:text-slate-800 dark:hover:text-slate-200">
            <span className="rtl-flip">←</span> {back.label}
          </Link>
        )}
        {eyebrow && <div className={clsx("mb-1 text-xs font-semibold tracking-wider uppercase", toneText[tone])}>{eyebrow}</div>}
        <h1 className="truncate text-2xl font-semibold tracking-tight text-navy-900 dark:text-white">{title}</h1>
        {subtitle && <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">{subtitle}</p>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </div>
  );
}

export function Card({ title, actions, children, className, padded = true, subtitle }: { title?: ReactNode; subtitle?: ReactNode; actions?: ReactNode; children: ReactNode; className?: string; padded?: boolean }) {
  return (
    <section className={clsx("card", className)}>
      {(title || actions) && (
        <header className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 px-4 py-3 dark:border-navy-800">
          <div className="min-w-0">
            {title && <h2 className="text-sm font-semibold text-navy-900 dark:text-slate-100">{title}</h2>}
            {subtitle && <p className="text-xs text-slate-500">{subtitle}</p>}
          </div>
          {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
        </header>
      )}
      <div className={clsx(padded && "p-4")}>{children}</div>
    </section>
  );
}

type Variant = "primary" | "secondary" | "ghost" | "danger" | "success";
const variantCls: Record<Variant, string> = {
  primary: "bg-navy-900 text-white hover:bg-navy-800 dark:bg-sky-600 dark:hover:bg-sky-500",
  secondary: "border border-slate-300 bg-white text-slate-700 hover:bg-slate-50 dark:border-navy-700 dark:bg-navy-900 dark:text-slate-200 dark:hover:bg-navy-800",
  ghost: "text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-navy-800",
  danger: "bg-red-600 text-white hover:bg-red-700",
  success: "bg-emerald-700 text-white hover:bg-emerald-800",
};
export function buttonClass(variant: Variant = "primary", size: "sm" | "md" | "lg" = "md") {
  return clsx(
    "inline-flex items-center justify-center gap-2 rounded-lg font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-50",
    size === "sm" && "px-2.5 py-1.5 text-xs",
    size === "md" && "px-3.5 py-2 text-sm",
    size === "lg" && "px-5 py-3 text-base",
    variantCls[variant],
  );
}

export function LinkButton({ href, children, variant = "primary", size = "md" }: { href: string; children: ReactNode; variant?: Variant; size?: "sm" | "md" | "lg" }) {
  return (
    <Link href={href} className={buttonClass(variant, size)}>
      {children}
    </Link>
  );
}

const badgeTones = {
  gray: "bg-slate-100 text-slate-700 dark:bg-navy-800 dark:text-slate-300",
  blue: "bg-blue-50 text-blue-700 ring-blue-600/20 dark:bg-blue-500/15 dark:text-blue-300",
  green: "bg-emerald-50 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300",
  amber: "bg-amber-50 text-amber-800 dark:bg-amber-500/15 dark:text-amber-300",
  red: "bg-red-50 text-red-700 dark:bg-red-500/15 dark:text-red-300",
  violet: "bg-violet-50 text-violet-700 dark:bg-violet-500/15 dark:text-violet-300",
  teal: "bg-teal-50 text-teal-700 dark:bg-teal-500/15 dark:text-teal-300",
} as const;
export type BadgeTone = keyof typeof badgeTones;

export function Badge({ children, tone = "gray", className }: { children: ReactNode; tone?: BadgeTone; className?: string }) {
  return <span className={clsx("inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-medium whitespace-nowrap", badgeTones[tone], className)}>{children}</span>;
}

const STATUS_TONES: Record<string, BadgeTone> = {
  ACTIVE: "green", SUCCESS: "green", SUCCEEDED: "green", CLEAN: "green", PUBLISHED: "green", SUBMITTED: "blue", APPROVED: "green", WON: "green", PAID: "green", COMPLETED: "green", DELIVERED: "green", ACKNOWLEDGED: "green", OPEN: "blue",
  PENDING: "amber", PENDING_SETUP: "amber", WAITING_MANUAL: "amber", SKIPPED: "gray", SENT: "green", SENDING: "blue", NOT_SENT: "amber", CONFIRMED: "green", DRAFT: "gray", UNSCANNED: "amber", IN_PROGRESS: "blue", RUNNING: "blue", QUEUED: "gray", SCHEDULED: "gray", PARTIALLY_PAID: "amber", PENDING_APPROVAL: "amber", ON_HOLD: "amber", UNCERTAIN: "amber", SUSPENDED: "amber", SENT_FOR_APPROVAL: "amber",
  FAILED: "red", DENIED: "red", FAILURE: "red", TERMINATED: "red", INFECTED: "red", REJECTED: "red", LOST: "red", CANCELLED: "gray", DECLINED: "gray", ARCHIVED: "gray", CLOSED: "gray", OVERDUE: "red", VOID: "gray", SUPERSEDED: "gray", REVERSED: "gray",
};
export function StatusBadge({ status, label }: { status: string; label?: string }) {
  return <Badge tone={STATUS_TONES[status] ?? "gray"}>{label ?? status.replace(/_/g, " ").toLowerCase().replace(/^\w/, (c) => c.toUpperCase())}</Badge>;
}

export function EmptyState({ title, children, action }: { title: string; children?: ReactNode; action?: ReactNode }) {
  return (
    <div className="flex flex-col items-center justify-center rounded-xl border border-dashed border-slate-300 px-6 py-10 text-center dark:border-navy-700">
      <p className="text-sm font-semibold text-slate-700 dark:text-slate-200">{title}</p>
      {children && <div className="mt-1 max-w-md text-sm text-slate-500">{children}</div>}
      {action && <div className="mt-4">{action}</div>}
    </div>
  );
}

/** Explicitly marks information as unavailable — never substitute a misleading zero. */
export function Unavailable({ reason }: { reason: string }) {
  return (
    <span className="inline-flex items-center gap-1 rounded-md bg-slate-100 px-2 py-0.5 text-xs text-slate-500 italic dark:bg-navy-800" title={reason}>
      Unavailable — {reason}
    </span>
  );
}

export function Stat({ label, value, hint, tone = "platform", href }: { label: string; value: ReactNode; hint?: ReactNode; tone?: ModuleTone; href?: string }) {
  const body = (
    <div className="card h-full p-4 transition-shadow hover:shadow-md">
      <div className="flex items-center gap-2">
        <span className={clsx("h-2 w-2 rounded-full", toneBg[tone])} />
        <span className="text-xs font-semibold tracking-wide text-slate-500 uppercase">{label}</span>
      </div>
      <div className="mt-2 text-2xl font-semibold text-navy-900 num dark:text-white">{value}</div>
      {hint && <div className="mt-1 text-xs text-slate-500">{hint}</div>}
    </div>
  );
  return href ? <Link href={href}>{body}</Link> : body;
}

export function DefinitionList({ items }: { items: Array<[ReactNode, ReactNode]> }) {
  return (
    <dl className="grid grid-cols-1 gap-x-6 gap-y-3 sm:grid-cols-2">
      {items.map(([k, v], i) => (
        <div key={i} className="min-w-0">
          <dt className="text-xs font-medium text-slate-500">{k}</dt>
          <dd className="mt-0.5 text-sm break-words text-slate-900 dark:text-slate-100">{v ?? <span className="text-slate-400">—</span>}</dd>
        </div>
      ))}
    </dl>
  );
}

export function Tabs({ tabs, active }: { tabs: Array<{ key: string; label: string; href: string; count?: number }>; active: string }) {
  return (
    <nav className="mb-5 flex gap-1 overflow-x-auto border-b border-slate-200 dark:border-navy-700">
      {tabs.map((t) => (
        <Link
          key={t.key}
          href={t.href}
          className={clsx(
            "-mb-px border-b-2 px-3 py-2 text-sm font-medium whitespace-nowrap",
            t.key === active ? "border-navy-900 text-navy-900 dark:border-sky-400 dark:text-sky-300" : "border-transparent text-slate-500 hover:text-slate-800 dark:hover:text-slate-200",
          )}
        >
          {t.label}
          {t.count !== undefined && <span className="ms-1.5 rounded-full bg-slate-100 px-1.5 text-xs text-slate-600 dark:bg-navy-800">{t.count}</span>}
        </Link>
      ))}
    </nav>
  );
}

export function Notice({ tone = "info", title, children }: { tone?: "info" | "warn" | "error" | "success"; title?: string; children: ReactNode }) {
  const cls = {
    info: "border-sky-200 bg-sky-50 text-sky-900 dark:border-sky-500/30 dark:bg-sky-500/10 dark:text-sky-200",
    warn: "border-amber-200 bg-amber-50 text-amber-900 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-200",
    error: "border-red-200 bg-red-50 text-red-900 dark:border-red-500/30 dark:bg-red-500/10 dark:text-red-200",
    success: "border-emerald-200 bg-emerald-50 text-emerald-900 dark:border-emerald-500/30 dark:bg-emerald-500/10 dark:text-emerald-200",
  }[tone];
  return (
    <div className={clsx("rounded-lg border px-4 py-3 text-sm", cls)}>
      {title && <p className="font-semibold">{title}</p>}
      <div className={clsx(title && "mt-0.5")}>{children}</div>
    </div>
  );
}

export function fmtDate(d: Date | string | null | undefined, opts: Intl.DateTimeFormatOptions = { dateStyle: "medium" }, timeZone?: string) {
  if (!d) return "—";
  return new Intl.DateTimeFormat("en-CA", { ...opts, timeZone }).format(new Date(d));
}
export function fmtDateTime(d: Date | string | null | undefined, timeZone?: string) {
  return fmtDate(d, { dateStyle: "medium", timeStyle: "short" }, timeZone);
}
