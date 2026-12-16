import Link from "next/link";
import { requirePagePermission, can, isCeo } from "@/lib/server/guards";
import { pageData } from "@/lib/server/page";
import { COLOUR_KEYS, DATA_KEYS, MAX_COLOUR_ROWS, getTemplateVersion, type MappingEntry } from "@/modules/ops/pdf-templates";
import { Badge, Card, Notice, PageHeader, fmtDateTime } from "@/components/ui";
import { ActionForm, SubmitButton } from "@/components/client/action-form";
import { saveMappingAction } from "../../actions";
import { MsTabs } from "../../tabs";

export const metadata = { title: "Template field mapping" };

const EXTRA_FLAT_ROWS = 12;

function Row({ i, target, fixedTarget, type, options, entry, flat, disabled }: { i: number; target: string; fixedTarget: boolean; type?: string; options?: string[]; entry?: MappingEntry; flat: boolean; disabled: boolean }) {
  const p = entry?.placement;
  return (
    <tr>
      <td className="align-top">
        {fixedTarget ? <><input type="hidden" name={`e${i}.target`} value={target} /><span className="font-mono text-xs">{target}</span>{type && <span className="ms-2"><Badge>{type}</Badge></span>}{options?.length ? <p className="text-xs text-slate-500">Options: {options.join(", ")}</p> : null}</>
          : <input name={`e${i}.target`} defaultValue={target} className="input" placeholder="Label, e.g. Colour 1 name" aria-label="Placement label" disabled={disabled} />}
      </td>
      <td className="align-top">
        <select name={`e${i}.source`} defaultValue={entry?.source ?? "BLANK"} className="input" aria-label="Value source" disabled={disabled}>
          <option value="BLANK">Leave blank</option>
          <option value="DATA">LUMIA data</option>
          <option value="MANUAL">Ask a person</option>
          <option value="STATIC">Fixed text</option>
        </select>
      </td>
      <td className="align-top"><input name={`e${i}.key`} list="data-keys" defaultValue={entry?.key ?? ""} className="input font-mono text-xs" placeholder="e.g. projectName or colour.1.colourCode" aria-label="Data key" disabled={disabled} /></td>
      <td className="align-top"><input name={`e${i}.value`} defaultValue={entry?.source === "MANUAL" ? entry.label ?? "" : entry?.value ?? ""} className="input" placeholder={type === "checkbox" ? "checked / unchecked" : "Question or fixed text"} aria-label="Question or fixed text" disabled={disabled} /></td>
      {flat && (
        <td className="align-top">
          <div className="grid grid-cols-5 gap-1">
            <input name={`e${i}.page`} defaultValue={p?.page ?? ""} className="input" placeholder="pg" aria-label="Page" inputMode="numeric" disabled={disabled} />
            <input name={`e${i}.x`} defaultValue={p?.x ?? ""} className="input" placeholder="x" aria-label="X (points from left)" inputMode="decimal" disabled={disabled} />
            <input name={`e${i}.y`} defaultValue={p?.y ?? ""} className="input" placeholder="y" aria-label="Y (points from bottom)" inputMode="decimal" disabled={disabled} />
            <input name={`e${i}.size`} defaultValue={p?.size ?? ""} className="input" placeholder="pt" aria-label="Font size" inputMode="decimal" disabled={disabled} />
            <input name={`e${i}.maxWidth`} defaultValue={p?.maxWidth ?? ""} className="input" placeholder="w" aria-label="Maximum width" inputMode="decimal" disabled={disabled} />
          </div>
        </td>
      )}
    </tr>
  );
}

export default async function TemplateMapping({ params }: { params: Promise<{ versionId: string }> }) {
  const { versionId } = await params;
  const actor = await requirePagePermission(["ops.pdf_templates.manage", "ops.drawdowns.manage"], "ops");
  const v = await pageData(() => getTemplateVersion(actor, versionId));
  const manage = isCeo(actor) || can(actor, "ops.pdf_templates.manage");
  const latest = v.template.versions[0]?.id === v.id;
  const disabled = !manage || !latest || !!v.template.archivedAt;
  const flat = v.kind === "FLAT";
  const byTarget = new Map((v.mapping?.entries ?? []).map((e) => [e.target, e]));
  const flatEntries = flat ? v.mapping?.entries ?? [] : [];
  type R = { target: string; entry?: MappingEntry; type?: string; options?: string[] };
  const rows: R[] = flat
    ? [...flatEntries.map((e) => ({ target: e.target, entry: e })), ...Array.from({ length: EXTRA_FLAT_ROWS }, () => ({ target: "" }))]
    : v.detectedFields.map((f) => ({ target: f.name, entry: byTarget.get(f.name), type: f.type, options: f.options }));
  return (
    <>
      <PageHeader eyebrow="Operations · Materials & Submittals" tone="ops" title={`${v.template.name} · v${v.version}`} subtitle={`${v.template.supplier} · uploaded ${fmtDateTime(v.uploadedAt)} · ${v.pages.length} page(s) · ${flat ? "non-fillable PDF: text is placed at coordinates you set" : `fillable PDF with ${v.detectedFields.length} detected field(s)`}`} back={{ href: "/ops/materials/templates", label: "PDF templates" }} />
      <MsTabs active="templates" />
      <div className="mb-4 space-y-3">
        {!latest && <Notice tone="warn" title="Older version">Only the latest version of a template can be mapped and used. <Link className="underline" href={`/ops/materials/templates/${v.template.versions[0]!.id}`}>Open v{v.template.versions[0]!.version}</Link>.</Notice>}
        {v.mapping ? <Notice tone="success" title="Mapped">Mapped {v.mappedAt ? fmtDateTime(v.mappedAt) : ""}. Room for {v.capacity} colour row(s) per request.</Notice> : <Notice tone="warn" title="Pending mapping">This template cannot generate requests until its fields are mapped.</Notice>}
        {!flat && v.detectedFields.length === 0 && <Notice tone="info" title="No form fields found">This PDF reports no fillable text fields. Check that the correct file was uploaded.</Notice>}
      </div>
      <div className="grid gap-6 xl:grid-cols-[1fr_380px]">
        <Card title="Field mapping" subtitle={flat ? "Coordinates are in PDF points from the bottom-left corner of the page (page sizes listed on the right). Preview a generated request to check placement." : "These are the actual fields read from the uploaded PDF. Map only fields that exist; anything LUMIA cannot determine is asked of a person when generating."}>
          <ActionForm action={saveMappingAction}>
            <input type="hidden" name="versionId" value={v.id} />
            <input type="hidden" name="count" value={rows.length} />
            <datalist id="data-keys">
              {Object.entries(DATA_KEYS).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
              {Array.from({ length: MAX_COLOUR_ROWS }, (_, n) => Object.entries(COLOUR_KEYS).map(([k, l]) => <option key={`${n}.${k}`} value={`colour.${n + 1}.${k}`}>{`Colour ${n + 1}: ${l}`}</option>))}
            </datalist>
            <div className="overflow-x-auto">
              <table className="table-base">
                <thead><tr><th>{flat ? "Placement" : "PDF field"}</th><th>Source</th><th>Data key</th><th>Question / fixed text</th>{flat && <th>Page · x · y · size · width</th>}</tr></thead>
                <tbody>{rows.map((r, i) => <Row key={i} i={i} target={r.target} fixedTarget={!flat} type={r.type} options={r.options} entry={r.entry} flat={flat} disabled={disabled} />)}</tbody>
              </table>
            </div>
            {!disabled && <SubmitButton>Save mapping</SubmitButton>}
          </ActionForm>
        </Card>
        <div className="space-y-4">
          <Card title="Original form"><a className="text-ops hover:underline" href={`/api/files/${v.fileId}?inline=1`} target="_blank" rel="noopener">Open the uploaded PDF</a><p className="mt-2 text-xs text-slate-500">SHA-256 {v.sha256.slice(0, 16)}… · the original is never modified; each request is a separate copy.</p></Card>
          <Card title="Pages">{v.pages.map((p, i) => <p key={i} className="text-sm">Page {i + 1}: {Math.round(p.width)} × {Math.round(p.height)} pt</p>)}</Card>
          <Card title="Available LUMIA data">
            <ul className="space-y-1 text-xs">{Object.entries(DATA_KEYS).map(([k, l]) => <li key={k}><code>{k}</code> — {l}</li>)}</ul>
            <p className="mt-2 text-xs">Colour rows: <code>colour.N.key</code> with N = 1…{MAX_COLOUR_ROWS} and key one of {Object.keys(COLOUR_KEYS).map((k) => <code key={k} className="me-1">{k}</code>)}.</p>
          </Card>
        </div>
      </div>
    </>
  );
}
