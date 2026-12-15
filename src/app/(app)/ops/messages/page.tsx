import Link from "next/link";
import { requirePagePermission } from "@/lib/server/guards";
import { pageData } from "@/lib/server/page";
import { staffInbox } from "@/modules/ops/messages";
import { Badge, Card, EmptyState, PageHeader, Tabs, fmtDateTime } from "@/components/ui";
import { MANAGEMENT_PERMS } from "@/modules/ops/access";

export const metadata = { title: "Employee messages" };

const TOPICS: Record<string, string> = {
  WORK_INSTRUCTIONS: "Work instructions", PLAN_QUESTION: "Plan question", SITE_PROBLEM: "Site problem", MATERIALS: "Materials / equipment",
  SAFETY: "Safety", SCORE_CLARIFICATION: "Points question", PHOTO_CORRECTION: "Photo correction", OTHER: "Other",
};

export default async function StaffInbox({ searchParams }: { searchParams: Promise<{ status?: string }> }) {
  const actor = await requirePagePermission(["ops.messages.manage", ...MANAGEMENT_PERMS], "ops");
  const sp = await searchParams;
  const status = sp.status === "CLOSED" ? "CLOSED" : "OPEN";
  const threads = await pageData(() => staffInbox(actor, { status }));
  return (
    <>
      <PageHeader eyebrow="Operations" tone="ops" title="Employee messages" subtitle="Questions and requests from field employees. Replies are written by people; nothing is sent outside LUMIA." />
      <Tabs active={status} tabs={[{ key: "OPEN", label: "Open", href: "/ops/messages" }, { key: "CLOSED", label: "Closed", href: "/ops/messages?status=CLOSED" }]} />
      <Card padded={false} className="mt-4">
        {threads.length === 0 ? (
          <EmptyState title={status === "OPEN" ? "No open conversations" : "No closed conversations"} />
        ) : (
          <ul className="divide-y divide-slate-100 dark:divide-navy-800">
            {threads.map((t) => (
              <li key={t.id}>
                <Link href={`/ops/messages/${t.id}`} className="flex items-start gap-3 px-4 py-3 hover:bg-slate-50 dark:hover:bg-navy-800/60">
                  <div className="min-w-0 flex-1">
                    <p className={`truncate ${t.unread ? "font-semibold" : ""}`} dir="auto">{t.subject}</p>
                    <p className="text-xs text-slate-500">{t.employeeName}{t.projectName ? ` · ${t.projectName}` : ""} · {fmtDateTime(t.lastMessageAt)}</p>
                  </div>
                  <Badge tone={t.category === "SAFETY" ? "red" : t.category === "PLAN_QUESTION" ? "amber" : "gray"}>{TOPICS[t.category]}</Badge>
                  {t.unread && <Badge tone="blue">New</Badge>}
                </Link>
              </li>
            ))}
          </ul>
        )}
      </Card>
    </>
  );
}
