import clsx from "clsx";

export function ProgressBar({ value, tone = "ops", className }: { value: number | null; tone?: "ops" | "crm" | "tender" | "finance"; className?: string }) {
  if (value === null) return <span className="text-xs text-slate-400">No phases</span>;
  const bg = { ops: "bg-ops", crm: "bg-crm", tender: "bg-tender", finance: "bg-finance" }[tone];
  return (
    <div className={clsx("flex items-center gap-2", className)}>
      <div className="h-2 flex-1 overflow-hidden rounded-full bg-slate-100 dark:bg-navy-800" role="progressbar" aria-valuenow={value} aria-valuemin={0} aria-valuemax={100}>
        <div className={clsx("h-full rounded-full", bg)} style={{ width: `${Math.max(0, Math.min(100, value))}%` }} />
      </div>
      <span className="w-9 text-end text-xs font-medium num">{value}%</span>
    </div>
  );
}
