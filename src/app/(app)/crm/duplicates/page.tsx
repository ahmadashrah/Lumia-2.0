import Link from "next/link";
import { requirePagePermission } from "@/lib/server/guards";
import { pageData } from "@/lib/server/page";
import { listDuplicateCandidates, type CandidatePair } from "@/modules/crm/merge";
import { can } from "@/modules/platform/permissions/check";
import { Badge, Card, EmptyState, PageHeader, StatusBadge, Tabs } from "@/components/ui";
import { ActionForm, ConfirmAction, SubmitButton } from "@/components/client/action-form";
import { dismissDuplicateAction, mergeAction } from "../actions";

export const metadata = { title: "Possible duplicates" };

export default async function DuplicatesPage({ searchParams }: { searchParams: Promise<{ kind?: string }> }) {
  const actor = await requirePagePermission("crm.read", "crm");
  const kind = (await searchParams).kind === "CONTACT" ? "CONTACT" : "COMPANY";
  const pairs = await pageData(() => listDuplicateCandidates(actor, kind));
  const merge = can(actor, "crm.merge");
  return (
    <>
      <PageHeader back={{ href: "/crm", label: "CRM" }} eyebrow="CRM" tone="crm" title="Possible duplicates" subtitle="Found by matching normalized names, phone numbers, emails and company domains. Nothing is merged automatically." />
      <Tabs active={kind} tabs={[{ key: "COMPANY", label: "Companies", href: "/crm/duplicates" }, { key: "CONTACT", label: "Contacts", href: "/crm/duplicates?kind=CONTACT" }]} />
      {pairs.length === 0 ? (
        <EmptyState title="No possible duplicates">Pairs marked as “not duplicates” are not shown again.</EmptyState>
      ) : (
        <div className="space-y-4">
          {pairs.map((p) => <PairCard key={`${p.a.id}-${p.b.id}`} p={p} merge={merge} />)}
        </div>
      )}
    </>
  );
}

function PairCard({ p, merge }: { p: CandidatePair; merge: boolean }) {
  const href = (id: string) => (p.kind === "COMPANY" ? `/crm/companies/${id}` : `/crm/contacts/${id}`);
  return (
    <Card>
      <div className="flex flex-wrap items-center gap-2">
        {p.reasons.map((r) => <Badge key={r} tone="amber">{r}</Badge>)}
      </div>
      <div className="mt-3 grid gap-3 sm:grid-cols-2">
        {[p.a, p.b].map((x) => (
          <div key={x.id} className="rounded-lg border border-slate-200 p-3 dark:border-navy-700">
            <Link href={href(x.id)} className="font-medium hover:underline" target="_blank">{x.label}</Link> <StatusBadge status={x.status} />
          </div>
        ))}
      </div>
      {merge && (
        <div className="mt-4 grid gap-4 border-t border-slate-100 pt-4 sm:grid-cols-[1fr_auto] dark:border-navy-800">
          <ActionForm action={mergeAction}>
            <input type="hidden" name="kind" value={p.kind} />
            <input type="hidden" name="a" value={p.a.id} />
            <input type="hidden" name="b" value={p.b.id} />
            <fieldset className="flex flex-wrap gap-4 text-sm">
              <legend className="label">Keep this record (the other is merged into it and kept for history)</legend>
              <label className="flex items-center gap-1.5"><input type="radio" name="survivorId" value={p.a.id} required /> {p.a.label}</label>
              <label className="flex items-center gap-1.5"><input type="radio" name="survivorId" value={p.b.id} /> {p.b.label}</label>
            </fieldset>
            <label className="block"><span className="label">Why are these the same?</span><input name="reason" required minLength={5} className="input" /></label>
            <SubmitButton variant="danger">Merge</SubmitButton>
          </ActionForm>
          <div className="self-end">
            <ConfirmAction action={dismissDuplicateAction} label="Not duplicates" confirmText="This pair will not be proposed again." fields={{ kind: p.kind, a: p.a.id, b: p.b.id }} requireReason />
          </div>
        </div>
      )}
    </Card>
  );
}
