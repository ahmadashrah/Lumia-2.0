import Link from "next/link";
import { requirePagePermission, can, isCeo } from "@/lib/server/guards";
import { pageData } from "@/lib/server/page";
import { listCategories, listDocuments } from "@/modules/safety/library";
import { Badge, Card, EmptyState, PageHeader, buttonClass, fmtDate } from "@/components/ui";
import { ActionForm, SubmitButton } from "@/components/client/action-form";
import { createDocumentAction } from "../actions";
import { DocumentFields } from "./doc-fields";
import { EYEBROW, SAFETY_STAFF, SafetyTabs } from "../tabs";
import { REVISION_LABEL, REVISION_TONE } from "../status";

export const metadata = { title: "Safety Manuals" };
const STATES = [["current", "Active"], ["pending", "Awaiting approval"], ["archived", "Archived"], ["all", "All"]] as const;

export default async function Manuals({ searchParams }: { searchParams: Promise<{ q?: string; categoryId?: string; state?: string }> }) {
  const actor = await requirePagePermission(SAFETY_STAFF, "safety");
  const sp = await searchParams;
  const state = (STATES.find(([k]) => k === sp.state)?.[0] ?? "current") as "current" | "pending" | "archived" | "all";
  const [docs, categories] = await Promise.all([pageData(() => listDocuments(actor, { q: sp.q, categoryId: sp.categoryId, state })), pageData(() => listCategories(actor))]);
  const manage = isCeo(actor) || can(actor, "safety.library.manage");
  return (
    <>
      <PageHeader eyebrow={EYEBROW} tone="safety" title="Safety Manuals" subtitle="Manuals, safe work procedures, JHAs, FLRAs, SDS, PPE, WCB/COR and client requirements. Originals and every revision are kept; only the current approved revision is shown to employees." />
      <SafetyTabs active="manuals" />
      <form className="mb-4 flex flex-wrap items-end gap-2">
        <label className="block"><span className="label">Search</span><input name="q" defaultValue={sp.q} className="input" /></label>
        <label className="block"><span className="label">Category</span>
          <select name="categoryId" defaultValue={sp.categoryId ?? ""} className="input"><option value="">All</option>{categories.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select>
        </label>
        <label className="block"><span className="label">Show</span>
          <select name="state" defaultValue={state} className="input">{STATES.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>
        </label>
        <button className={buttonClass("secondary", "md")}>Filter</button>
      </form>
      <div className="grid gap-6 xl:grid-cols-[1fr_420px]">
        <Card padded={false}>
          {docs.length === 0 ? <div className="p-5"><EmptyState title="No documents" /></div> : (
            <table className="table-base">
              <thead><tr><th>Document</th><th>Category</th><th>Current revision</th><th>Status</th></tr></thead>
              <tbody>
                {docs.map((d) => (
                  <tr key={d.id}>
                    <td><Link href={`/safety/manuals/${d.id}`} className="font-medium underline">{d.title}</Link> {d.isEmergency && <Badge tone="red">Emergency</Badge>} {d.audience === "MANAGEMENT" && <Badge>Management</Badge>}</td>
                    <td>{d.category.name}</td>
                    <td>{d.current ? <>Rev {d.current.revision} · {fmtDate(d.current.publishedAt)}</> : <span className="text-slate-500">None approved</span>}</td>
                    <td>{d.archivedAt ? <Badge>Archived</Badge> : d.pending ? <Badge tone={REVISION_TONE.PENDING_APPROVAL}>{d.pending} {REVISION_LABEL.PENDING_APPROVAL.toLowerCase()}</Badge> : d.current ? <Badge tone="green">Current</Badge> : <Badge tone="amber">Not approved</Badge>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </Card>
        {manage && (
          <Card title="Add document" subtitle="PDF, Word, Excel, photos or approved training videos. The first revision needs approval by another person.">
            {categories.length === 0 ? <EmptyState title="Create a category first">Categories are managed in Settings.</EmptyState> : (
              <ActionForm action={createDocumentAction}>
                <DocumentFields categories={categories} />
                <label className="mt-3 block"><span className="label">File</span><input type="file" name="file" required className="input" /></label>
                <label className="mt-3 block"><span className="label">Change summary (optional)</span><input name="changeSummary" className="input" /></label>
                <SubmitButton>Upload for approval</SubmitButton>
              </ActionForm>
            )}
          </Card>
        )}
      </div>
    </>
  );
}
