import type { Actor } from "@/modules/platform/context";
import { handoverReceipts } from "@/modules/tender/interface";
import { Card, Unavailable, fmtDateTime } from "@/components/ui";
import { ActionForm, SubmitButton } from "@/components/client/action-form";
import { acknowledgeReceiptAction } from "./tender/award-actions";

/** Handover deliveries from Tender to a department, with that department's receipt acknowledgement. */
export async function HandoverReceiptsCard({ actor, department, companyProjectId, clientCompanyId, path }: { actor: Actor; department: "OPS" | "FINANCE" | "CRM"; companyProjectId?: string | null; clientCompanyId?: string | null; path: string }) {
  const rows = await handoverReceipts(actor, { department, companyProjectId, clientCompanyId });
  if (rows && rows.length === 0) return null;
  return (
    <Card title="Handover from Tender" subtitle="What the award handover delivered here. Acknowledge each item once it has been checked.">
      {rows === null ? <Unavailable reason="Tender module is off" /> : (
        <ul className="divide-y divide-slate-100 text-sm dark:divide-slate-800">
          {rows.map((r) => (
            <li key={r.id} className="py-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span><span className="font-medium">{r.label}</span> <span className="font-mono text-xs text-slate-500">{r.reference ?? r.tenderCode}</span></span>
                <span className="text-xs text-slate-500">Delivered {r.completedAt ? fmtDateTime(r.completedAt) : "—"}</span>
              </div>
              {r.resultLabel && <p className="text-xs text-slate-600 dark:text-slate-300">{r.resultLabel}</p>}
              {r.receivedAt ? (
                <p className="text-xs text-emerald-700 dark:text-emerald-300">Received by {r.receivedBy ?? "Unknown"} on {fmtDateTime(r.receivedAt)}{r.receiptNote ? ` — ${r.receiptNote}` : ""}</p>
              ) : r.canAcknowledge ? (
                <ActionForm action={acknowledgeReceiptAction} className="mt-2 flex flex-wrap items-end gap-2">
                  <input type="hidden" name="opId" value={r.id} />
                  <input type="hidden" name="path" value={path} />
                  <label className="block flex-1"><span className="label">Note (optional)</span><input name="note" className="input" /></label>
                  <SubmitButton size="sm" variant="secondary">Acknowledge receipt</SubmitButton>
                </ActionForm>
              ) : (
                <p className="text-xs text-amber-700 dark:text-amber-300">Receipt not yet acknowledged.</p>
              )}
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}
