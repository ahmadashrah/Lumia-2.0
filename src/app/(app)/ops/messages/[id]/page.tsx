import { notFound } from "next/navigation";
import { requirePagePermission } from "@/lib/server/guards";
import { pageData } from "@/lib/server/page";
import { getThread } from "@/modules/ops/messages";
import { Badge, Card, PageHeader, fmtDateTime } from "@/components/ui";
import { ActionForm, ConfirmAction, SubmitButton } from "@/components/client/action-form";
import { closeThreadAction, staffReplyAction } from "../../actions";
import { MANAGEMENT_PERMS } from "@/modules/ops/access";

export const metadata = { title: "Conversation" };

export default async function StaffThread({ params }: { params: Promise<{ id: string }> }) {
  const actor = await requirePagePermission(["ops.messages.manage", ...MANAGEMENT_PERMS], "ops");
  const { id } = await params;
  const th = await pageData(() => getThread(actor, id));
  if (th.side !== "staff") notFound();
  const t = th.thread;
  return (
    <>
      <PageHeader
        eyebrow="Employee messages"
        tone="ops"
        back={{ href: "/ops/messages", label: "Inbox" }}
        title={<span dir="auto">{t.subject}</span>}
        subtitle={`${th.employeeName}${th.project ? ` · ${th.project.name}` : ""} · ${t.category.replaceAll("_", " ").toLowerCase()}${t.planVersion ? ` · plan version ${t.planVersion}` : ""}`}
        actions={t.status === "OPEN" ? <ConfirmAction action={closeThreadAction} fields={{ threadId: t.id }} label="Close conversation" confirmText="Close this conversation? The employee can still read it and start a new one." /> : <Badge>Closed</Badge>}
      />
      <div className="grid gap-6 lg:grid-cols-[1fr_380px]">
        <Card title="Messages">
          <ol className="space-y-3">
            {th.messages.map((m) => (
              <li key={m.id} className={`rounded-lg p-3 ${m.authorId === t.employeeId ? "bg-slate-50 dark:bg-navy-800" : "bg-blue-50 dark:bg-blue-500/10"}`}>
                <p className="text-xs text-slate-500">{m.authorName} · {fmtDateTime(m.createdAt)}</p>
                <p dir="auto" className="whitespace-pre-line">{m.body}</p>
              </li>
            ))}
          </ol>
        </Card>
        {t.status === "OPEN" && (
          <Card title="Reply">
            <ActionForm action={staffReplyAction} resetOnSuccess>
              <input type="hidden" name="threadId" value={t.id} />
              <textarea name="body" required rows={6} maxLength={4000} dir="auto" className="input" />
              <SubmitButton>Send reply</SubmitButton>
            </ActionForm>
            <p className="mt-2 text-xs text-slate-500">The employee sees the reply in the portal. A reply does not confirm a plan on their behalf.</p>
          </Card>
        )}
      </div>
    </>
  );
}
