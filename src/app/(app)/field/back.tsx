import Link from "next/link";
import { ArrowLeft } from "lucide-react";

export function FieldHeader({ title, back, sub }: { title: string; back: string; sub?: string }) {
  return (
    <div className="space-y-1">
      <Link href="/field" className="inline-flex min-h-11 items-center gap-1 text-sm font-medium text-ops">
        <ArrowLeft size={18} className="rtl:rotate-180" /> {back}
      </Link>
      <h1 className="text-2xl font-bold text-navy-900 dark:text-white">{title}</h1>
      {sub && <p className="text-sm text-slate-500">{sub}</p>}
    </div>
  );
}
