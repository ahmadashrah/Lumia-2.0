import Link from "next/link";
import { requirePagePermission } from "@/lib/server/guards";
import { pageData } from "@/lib/server/page";
import { listMessages, messageStatusCounts } from "@/modules/platform/messages/service";
import { Card, EmptyState, Notice, PageHeader, StatusBadge, Tabs, fmtDateTime } from "@/components/ui";
import { ConfirmAction } from "@/components/client/action-form";
import { messageAction } from "../integration-actions";
import { MSG_STATUS_LABEL } from "../integration-labels";

export const metadata = { title: "Outbound messages" };
const FILTERS = ["ATTENTION", "QUEUED", "SENT", "UNCERTAIN", "FAILED", "SUSPENDED", "CANCELLED", "ALL"] as const;

export default async function MessagesPage({ searchParams }: { searchParams: Promise<{ status?: string }> }) {
  const actor = await requirePagePermission("platform.jobs.manage");
  const sp = await searchParams;
  const status = (FILTERS as readonly string[]).includes(sp.status ?? "") ? sp.status! : "ATTENTION";
  const [rows, counts] = await Promise.all([
    status === "ATTENTION" ? pageData(async () => (await listMessages(actor, {})).filter((m) => ["UNCERTAIN", "FAILED", "SUSPENDED"].includes(m.status))) : pageData(() => listMessages(actor, { status })),
    messageStatusCounts(),
  ]);
  return (
    <>
      <PageHeader back={{ href: "/admin/jobs", label: "Integration jobs" }} eyebrow="Administration" title="Outbound messages" subtitle="Internal email and SMS sent by authorized automations. Delivery is recorded per message." />
      {(counts.UNCERTAIN ?? 0) > 0 && (
        <div className="mb-4">
          <Notice tone="warn" title={`${counts.UNCERTAIN} message(s) with uncertain delivery`}>
            The provider may or may not have received these. They are never resent automatically, to avoid duplicates. Check the provider&apos;s log, then record whether each was delivered.
          </Notice>
        </div>
      )}
      <Tabs
        active={status}
        tabs={FILTERS.map((f) => ({ key: f, label: f === "ATTENTION" ? "Needs attention" : f === "ALL" ? "All" : MSG_STATUS_LABEL[f], href: `/admin/messages?status=${f}`, count: f === "ATTENTION" ? (counts.UNCERTAIN ?? 0) + (counts.FAILED ?? 0) + (counts.SUSPENDED ?? 0) : f === "ALL" ? undefined : counts[f as keyof typeof counts] }))}
      />
      <Card padded={false}>
        {rows.length === 0 ? <div className="p-6"><EmptyState title="No messages" /></div> : (
          <table className="table-base">
            <thead><tr><th>Message</th><th>To</th><th>Attempts</th><th>Status</th><th>Created</th><th /></tr></thead>
            <tbody>
              {rows.map((m) => (
                <tr key={m.id}>
                  <td><span className="font-medium">{m.subject ?? m.body.slice(0, 60)}</span><span className="block text-xs text-slate-500">{m.channel} · {m.sourceType ?? "—"}{m.providerKind ? ` · via ${m.providerKind}` : ""}</span></td>
                  <td className="text-xs">{m.toAddress}</td>
                  <td className="text-xs">{m.attempts} / {m.maxAttempts}</td>
                  <td>
                    <StatusBadge status={m.status} label={MSG_STATUS_LABEL[m.status]} />
                    {m.lastError && <span className="block max-w-xs truncate text-xs text-slate-500" title={m.lastError}>{m.lastError}</span>}
                    {m.reconcileNote && <span className="block text-xs text-slate-500">Note: {m.reconcileNote}</span>}
                  </td>
                  <td className="text-xs">{fmtDateTime(m.createdAt)}{m.sentAt && <span className="block">Sent {fmtDateTime(m.sentAt)}</span>}</td>
                  <td className="text-end">
                    <span className="inline-flex flex-wrap justify-end gap-1">
                      {m.status === "UNCERTAIN" && (
                        <>
                          <ConfirmAction action={messageAction} variant="success" label="Was delivered" confirmText="Record that this message was delivered (verified with the provider)?" requireReason reasonLabel="How was this verified?" fields={{ messageId: m.id, resolution: "DELIVERED" }} />
                          <ConfirmAction action={messageAction} label="Not delivered — send again" confirmText="Record that the provider did not deliver it and send it once more?" requireReason reasonLabel="How was this verified?" fields={{ messageId: m.id, resolution: "NOT_DELIVERED" }} />
                        </>
                      )}
                      {m.status === "FAILED" && <ConfirmAction action={messageAction} label="Retry once" confirmText="Try sending this message one more time?" requireReason reasonLabel="Note" fields={{ messageId: m.id, resolution: "RETRY" }} />}
                      {m.status === "SUSPENDED" && <ConfirmAction action={messageAction} label="Resume" confirmText="Resume sending this message? Its switch is checked again before sending." requireReason reasonLabel="Note" fields={{ messageId: m.id, resolution: "RESUME" }} />}
                      {["QUEUED", "UNCERTAIN", "SUSPENDED", "FAILED"].includes(m.status) && <ConfirmAction action={messageAction} variant="danger" label="Cancel" confirmText="Cancel this message? It will not be sent." requireReason fields={{ messageId: m.id, resolution: "CANCEL" }} />}
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Card>
      <p className="mt-3 text-xs text-slate-500">Providers are configured by the CEO in <Link className="hover:underline" href="/admin/providers">Providers</Link>.</p>
    </>
  );
}
