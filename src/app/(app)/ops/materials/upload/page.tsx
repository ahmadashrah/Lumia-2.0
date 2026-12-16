import { requirePagePermission } from "@/lib/server/guards";
import { pageData } from "@/lib/server/page";
import { listMaterials, DOC_TYPES, DOC_TYPE_LABEL, IMPORT_COLUMNS } from "@/modules/ops/materials";
import { Card, PageHeader } from "@/components/ui";
import { ResultsForm } from "@/components/client/materials-forms";
import { importCsvAction, uploadDocsAction } from "../actions";

export const metadata = { title: "Upload data sheets" };

export default async function UploadDataSheets({ searchParams }: { searchParams: Promise<{ material?: string }> }) {
  const actor = await requirePagePermission("ops.materials.manage", "ops");
  const { material } = await searchParams;
  const materials = await pageData(() => listMaterials(actor));
  const typeSelect = <label className="block"><span className="label">Document type</span><select name="docType" className="input">{DOC_TYPES.map((t) => <option key={t} value={t}>{DOC_TYPE_LABEL[t]}</option>)}</select></label>;
  return (
    <>
      <PageHeader eyebrow="Materials & Submittals" tone="ops" title="Upload Data Sheets" subtitle="A file with the same type and title as an existing document becomes its next revision. Earlier revisions are always kept." back={{ href: "/ops/materials", label: "Material Library" }} />
      <div className="grid gap-6 xl:grid-cols-2">
        <Card title="For one material" subtitle="Several files at once (up to 50).">
          <ResultsForm action={uploadDocsAction} submitLabel="Upload">
            <input type="hidden" name="mode" value="single" />
            <label className="block"><span className="label">Material</span>
              <select name="materialId" defaultValue={material ?? ""} className="input" required><option value="" disabled>Choose…</option>{materials.map((m) => <option key={m.id} value={m.id}>{m.manufacturer.name} — {m.productName}{m.productCode ? ` (${m.productCode})` : ""}</option>)}</select>
            </label>
            {typeSelect}
            <label className="block"><span className="label">Title (single file only; default: file name)</span><input name="title" className="input" maxLength={200} /></label>
            <label className="block"><span className="label">Revision label (optional)</span><input name="label" className="input" maxLength={40} placeholder="e.g. 2026 edition" /></label>
            <label className="block"><span className="label">Files</span><input type="file" name="files" multiple required className="input" /></label>
          </ResultsForm>
        </Card>
        <Card title="Bulk, across materials" subtitle="Each file is matched by the product code at the start of its name, e.g. “SW6000 - TDS.pdf” or “B-101__SDS.pdf”. Files that match no material (or several) are not stored.">
          <ResultsForm action={uploadDocsAction} submitLabel="Upload and match">
            <input type="hidden" name="mode" value="bulk" />
            {typeSelect}
            <label className="block"><span className="label">Revision label (optional)</span><input name="label" className="input" maxLength={40} /></label>
            <label className="block"><span className="label">Files</span><input type="file" name="files" multiple required className="input" /></label>
          </ResultsForm>
        </Card>
        <Card title="Bulk import materials (CSV)" className="xl:col-span-2">
          <div id="import" />
          <p className="mb-3 text-sm text-slate-600 dark:text-slate-300">Columns: <code className="text-xs">{IMPORT_COLUMNS.join(", ")}</code>. Required: manufacturer, product_name, category. Finishes are separated with “;”. Existing products are skipped, never overwritten.</p>
          <ResultsForm action={importCsvAction} submitLabel="Import">
            <label className="block"><span className="label">CSV file</span><input type="file" name="file" accept=".csv,text/csv" required className="input" /></label>
          </ResultsForm>
        </Card>
      </div>
    </>
  );
}
