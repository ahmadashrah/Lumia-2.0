import Link from "next/link";
import { Plus, Upload } from "lucide-react";
import { requirePagePermission, can, isCeo } from "@/lib/server/guards";
import { pageData } from "@/lib/server/page";
import { listMaterials, listManufacturers, listCategories, DOC_TYPE_LABEL } from "@/modules/ops/materials";
import { Badge, Card, EmptyState, LinkButton, PageHeader, buttonClass } from "@/components/ui";
import { MsTabs } from "./tabs";

export const metadata = { title: "Material Library" };

export default async function MaterialLibrary({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const actor = await requirePagePermission(["ops.materials.read", "ops.materials.manage"], "ops");
  const sp = await searchParams;
  const status = sp.status === "archived" || sp.status === "all" ? sp.status : "active";
  const [rows, makers, categories] = await Promise.all([
    pageData(() => listMaterials(actor, { q: sp.q, manufacturerId: sp.manufacturer, category: sp.category, status })),
    pageData(() => listManufacturers(actor)),
    pageData(() => listCategories(actor)),
  ]);
  const manage = isCeo(actor) || can(actor, "ops.materials.manage");
  return (
    <>
      <PageHeader
        eyebrow="Operations · Materials & Submittals"
        tone="ops"
        title="Material Library"
        subtitle="Company-wide products and their manufacturer documents. Documents are stored exactly as uploaded; earlier revisions are kept."
        actions={manage ? (
          <div className="flex flex-wrap gap-2">
            <LinkButton href="/ops/materials/new" size="lg"><Plus size={18} aria-hidden /> Add Material</LinkButton>
            <LinkButton href="/ops/materials/upload" size="lg" variant="secondary"><Upload size={18} aria-hidden /> Upload Data Sheets</LinkButton>
          </div>
        ) : undefined}
      />
      <MsTabs active="library" />
      <Card>
        <form className="grid gap-3 sm:grid-cols-[2fr_1fr_1fr_auto_auto]" role="search">
          <label className="block"><span className="label">Search</span><input name="q" defaultValue={sp.q} placeholder="Product, code, manufacturer, description" className="input" /></label>
          <label className="block"><span className="label">Manufacturer</span>
            <select name="manufacturer" defaultValue={sp.manufacturer ?? ""} className="input"><option value="">All</option>{makers.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}</select>
          </label>
          <label className="block"><span className="label">Category</span>
            <select name="category" defaultValue={sp.category ?? ""} className="input"><option value="">All</option>{categories.map((c) => <option key={c} value={c}>{c}</option>)}</select>
          </label>
          <label className="block"><span className="label">Show</span>
            <select name="status" defaultValue={status} className="input"><option value="active">Active</option><option value="archived">Archived</option><option value="all">All</option></select>
          </label>
          <div className="flex items-end"><button className={buttonClass("secondary")}>Filter</button></div>
        </form>
      </Card>
      <div className="mt-4">
        {rows.length === 0 ? (
          <Card><EmptyState title="No materials found" action={manage ? <LinkButton href="/ops/materials/new">Add Material</LinkButton> : undefined}>Any manufacturer and product can be added; the library is not limited to a fixed list.</EmptyState></Card>
        ) : (
          <Card padded={false}>
            <div className="overflow-x-auto">
              <table className="table-base">
                <thead><tr><th>Product</th><th>Manufacturer</th><th>Category</th><th>Documents</th><th>Projects</th></tr></thead>
                <tbody>
                  {rows.map((m) => {
                    const types = [...new Set(m.documents.map((d) => d.type))];
                    return (
                      <tr key={m.id}>
                        <td><Link className="font-medium text-ops hover:underline" href={`/ops/materials/${m.id}`}>{m.productName}</Link>{m.productCode && <span className="ms-2 font-mono text-xs text-slate-500">{m.productCode}</span>}{m.archivedAt && <Badge className="ms-2">Archived</Badge>}</td>
                        <td>{m.manufacturer.name}</td>
                        <td>{m.category}</td>
                        <td>{types.length ? <div className="flex flex-wrap gap-1">{types.map((t) => <Badge key={t} tone="blue">{DOC_TYPE_LABEL[t].split(" (")[0].split(" /")[0]}</Badge>)}</div> : <span className="text-sm text-amber-700 dark:text-amber-300">None yet</span>}</td>
                        <td>{m._count.projectLinks}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </Card>
        )}
      </div>
      {manage && <p className="mt-4 text-sm"><Link className="text-ops hover:underline" href="/ops/materials/manufacturers">Manage manufacturers</Link> · <Link className="text-ops hover:underline" href="/ops/materials/upload#import">Bulk import materials (CSV)</Link></p>}
    </>
  );
}
