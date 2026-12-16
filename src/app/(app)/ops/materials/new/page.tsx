import { requirePagePermission } from "@/lib/server/guards";
import { pageData } from "@/lib/server/page";
import { listManufacturers, listCategories, DOC_TYPES, DOC_TYPE_LABEL } from "@/modules/ops/materials";
import { Card, PageHeader } from "@/components/ui";
import { ActionForm, SubmitButton } from "@/components/client/action-form";
import { createMaterialAction } from "../actions";

export const metadata = { title: "Add material" };

export default async function NewMaterial() {
  const actor = await requirePagePermission("ops.materials.manage", "ops");
  const [makers, categories] = await Promise.all([pageData(() => listManufacturers(actor)), pageData(() => listCategories(actor))]);
  return (
    <>
      <PageHeader eyebrow="Materials & Submittals" tone="ops" title="Add Material" back={{ href: "/ops/materials", label: "Material Library" }} />
      <Card className="max-w-3xl">
        <ActionForm action={createMaterialAction}>
          <div className="grid gap-4 sm:grid-cols-2">
            <label className="block"><span className="label">Existing manufacturer</span>
              <select name="manufacturerId" className="input"><option value="">— new manufacturer —</option>{makers.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}</select>
            </label>
            <label className="block"><span className="label">…or new manufacturer name</span><input name="manufacturerName" className="input" maxLength={120} placeholder="e.g. Sherwin-Williams, Benjamin Moore, Dulux, Sika" /></label>
            <label className="block"><span className="label">Product name <span className="text-red-500">*</span></span><input name="productName" className="input" required maxLength={200} /></label>
            <label className="block"><span className="label">Product code</span><input name="productCode" className="input" maxLength={80} /></label>
            <label className="block"><span className="label">Category <span className="text-red-500">*</span></span><input name="category" className="input" required maxLength={80} list="categories" placeholder="e.g. Interior paint, Primer, Sealant" /><datalist id="categories">{categories.map((c) => <option key={c} value={c} />)}</datalist></label>
            <label className="block"><span className="label">Available finishes</span><input name="finishes" className="input" placeholder="Separate with ; e.g. Flat; Eggshell; Semi-gloss" /></label>
          </div>
          <label className="block"><span className="label">Description</span><textarea name="description" rows={3} className="input" maxLength={4000} /></label>
          <label className="block"><span className="label">Notes</span><textarea name="notes" rows={2} className="input" maxLength={4000} /></label>
          <fieldset className="rounded-lg border border-slate-200 p-4 dark:border-navy-700">
            <legend className="px-1 text-sm font-semibold">Data sheets (optional)</legend>
            <div className="grid gap-4 sm:grid-cols-[1fr_2fr]">
              <label className="block"><span className="label">Document type</span><select name="docType" className="input">{DOC_TYPES.map((t) => <option key={t} value={t}>{DOC_TYPE_LABEL[t]}</option>)}</select></label>
              <label className="block"><span className="label">Files (PDF, Word, Excel, images)</span><input type="file" name="files" multiple className="input" /></label>
            </div>
            <p className="mt-2 text-xs text-slate-500">More documents of other types can be added afterwards with “Upload Data Sheets”.</p>
          </fieldset>
          <SubmitButton size="lg">Add material</SubmitButton>
        </ActionForm>
      </Card>
    </>
  );
}
