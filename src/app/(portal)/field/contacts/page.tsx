import Link from "next/link";
import { notFound } from "next/navigation";
import { Building2, Mail, MessageSquare, Phone } from "lucide-react";
import { fieldContext } from "../i18n";
import { FieldHeader } from "../back";
import { StaffRole } from "../ui";
import { pageData } from "@/lib/server/page";
import { employeeContacts } from "@/modules/ops/messages";
import { can } from "@/modules/platform/permissions/check";

export const metadata = { title: "Contacts" };

/** Managers of the employee's projects and CEO-approved company contacts. Phones only with the person's consent. */
export default async function FieldContacts() {
  const { actor, t } = await fieldContext();
  if (!can(actor, "ops.field.use")) notFound();
  const c = await pageData(() => employeeContacts(actor));
  return (
    <div className="mx-auto max-w-lg space-y-4 pb-10">
      <FieldHeader back={t.back} title={t.contactManagement} />
      <Link href="/field/messages/new" className="card flex min-h-16 items-center gap-3 p-4 font-semibold">
        <Building2 className="text-ops" aria-hidden />
        <span className="flex-1">{t.operations}<span className="block text-sm font-normal text-slate-600 dark:text-slate-300">{t.operationsHint}</span></span>
        <MessageSquare aria-hidden />
      </Link>
      {c.projects.map((p) => (
        <section key={p.projectId} className="card space-y-2 p-4" aria-label={p.projectName}>
          <h2 dir="auto" className="font-semibold">{p.projectName}</h2>
          {p.people.length === 0 && <p className="text-sm text-slate-600 dark:text-slate-300">—</p>}
          {p.people.map((m) => (
            <div key={m.userId} className="rounded-lg bg-slate-50 p-3 dark:bg-navy-800">
              <p dir="auto" className="font-semibold">{m.name}</p>
              <p className="text-sm text-slate-600 dark:text-slate-300"><StaffRole role={m.role} t={t} /></p>
              <div className="mt-2 grid grid-cols-2 gap-2">
                {m.phone ? (
                  <a href={`tel:${m.phone.replace(/[^+\d]/g, "")}`} className="flex min-h-12 items-center justify-center gap-2 rounded-lg bg-emerald-700 font-semibold text-white"><Phone size={18} aria-hidden /> {t.call}</a>
                ) : (
                  <p className="flex min-h-12 items-center justify-center rounded-lg text-center text-xs text-slate-600 ring-1 ring-slate-200 dark:text-slate-300 dark:ring-navy-700">{t.noPhone}</p>
                )}
                <Link href={`/field/messages/new?projectId=${p.projectId}`} className="flex min-h-12 items-center justify-center gap-2 rounded-lg bg-navy-900 font-semibold text-white dark:bg-ops"><MessageSquare size={18} aria-hidden /> {t.sendMessage}</Link>
              </div>
            </div>
          ))}
        </section>
      ))}
      <section className="card space-y-2 p-4">
        <h2 className="font-semibold">{t.company}</h2>
        {c.company.length === 0 && <p className="text-sm text-slate-600 dark:text-slate-300">{t.noContacts}</p>}
        {c.company.map((x) => (
          <div key={x.id} className="rounded-lg bg-slate-50 p-3 dark:bg-navy-800">
            <p dir="auto" className="font-semibold">{x.name}</p>
            <p dir="auto" className="text-sm text-slate-600 dark:text-slate-300">{x.title}</p>
            <div className="mt-2 grid grid-cols-2 gap-2">
              {x.phone && <a href={`tel:${x.phone.replace(/[^+\d]/g, "")}`} className="flex min-h-12 items-center justify-center gap-2 rounded-lg bg-emerald-700 font-semibold text-white"><Phone size={18} aria-hidden /> {t.call}</a>}
              {x.email && <a href={`mailto:${x.email}`} className="flex min-h-12 items-center justify-center gap-2 rounded-lg font-semibold ring-1 ring-slate-300 dark:ring-navy-700"><Mail size={18} aria-hidden /> {t.email}</a>}
            </div>
          </div>
        ))}
      </section>
    </div>
  );
}
