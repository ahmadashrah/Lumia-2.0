import Link from "next/link";
import { ArrowLeft } from "lucide-react";

export function FieldHeader({ title, back, sub, href = "/field" }: { title: string; back: string; sub?: string; href?: string }) {
  return (
    <div className="space-y-1">
      <Link href={href} className="inline-flex min-h-11 items-center gap-1 text-base font-medium text-ops">
        <ArrowLeft size={20} className="rtl:rotate-180" aria-hidden /> {back}
      </Link>
      <h1 className="text-2xl font-bold text-navy-900 dark:text-white">{title}</h1>
      {sub && <p className="text-sm text-slate-600 dark:text-slate-300" dir="auto">{sub}</p>}
    </div>
  );
}
