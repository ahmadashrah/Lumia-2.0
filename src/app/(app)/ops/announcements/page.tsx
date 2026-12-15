import { requirePagePermission } from "@/lib/server/guards";
import { pageData } from "@/lib/server/page";
import { listAnnouncements } from "@/modules/ops/announcements";
import { listProjects } from "@/modules/ops/projects";
import { PORTAL_LANGUAGES } from "@/i18n/field";
import { Badge, Card, EmptyState, PageHeader, fmtDateTime } from "@/components/ui";
import { ActionForm, ConfirmAction, SubmitButton } from "@/components/client/action-form";
import { archiveAnnouncementAction, createAnnouncementAction, setAnnouncementTranslationAction } from "../actions";

export const metadata = { title: "Portal announcements" };

/** Announcements shown on the employee home screen. Translations are entered by people; missing ones show the original, marked. */
export default async function AnnouncementsPage() {
  const actor = await requirePagePermission("ops.announcements.manage", "ops");
  const [rows, projects] = await Promise.all([pageData(() => listAnnouncements(actor)), pageData(() => listProjects(actor))]);
  return (
    <>
      <PageHeader eyebrow="Operations" tone="ops" title="Portal announcements" subtitle="Shown in the employee portal only. No email, SMS or WhatsApp is sent." />
      <div className="grid gap-6 xl:grid-cols-[1fr_420px]">
        <div className="space-y-4">
          {rows.length === 0 && <Card><EmptyState title="No announcements yet" /></Card>}
          {rows.map((a) => (
            <Card
              key={a.id}
              title={<span dir="auto">{a.title}</span>}
              subtitle={`${a.projectName ?? "All employees"} · ${a.authorName} · ${fmtDateTime(a.createdAt)}${a.expiresAt ? ` · until ${fmtDateTime(a.expiresAt)}` : ""}`}
              actions={a.archivedAt ? <Badge>Removed</Badge> : <div className="flex gap-2">{a.important && <Badge tone="amber">Important</Badge>}<ConfirmAction action={archiveAnnouncementAction} fields={{ id: a.id }} label="Remove" confirmText="Remove this announcement from the portal? It stays in the record." /></div>}
            >
              <p dir="auto" className="whitespace-pre-line text-sm">{a.body}</p>
              <p className="mt-2 text-xs text-slate-500">Original language: {PORTAL_LANGUAGES.find((l) => l.code === a.language)?.name ?? a.language}</p>
              {!a.archivedAt &&
                PORTAL_LANGUAGES.filter((l) => l.code !== a.language).map((l) => {
                  const tr = (a.translations as Record<string, Record<string, string>>);
                  const title = tr.title?.[l.code] ?? "";
                  const body = tr.body?.[l.code] ?? "";
                  return (
                    <details key={l.code} className="mt-3 rounded-lg border border-slate-200 p-3 dark:border-navy-700">
                      <summary className="cursor-pointer text-sm font-medium">{l.name} translation {title || body ? <Badge tone="green">Entered</Badge> : <Badge tone="amber">Missing</Badge>}</summary>
                      <ActionForm action={setAnnouncementTranslationAction}>
                        <input type="hidden" name="id" value={a.id} />
                        <input type="hidden" name="language" value={l.code} />
                        <label className="block"><span className="label">Title</span><input name="title" dir={l.dir} defaultValue={title} maxLength={160} className="input" /></label>
                        <label className="block"><span className="label">Text</span><textarea name="body" dir={l.dir} defaultValue={body} rows={3} maxLength={4000} className="input" /></label>
                        <SubmitButton size="sm">Save translation</SubmitButton>
                        <p className="text-xs text-slate-500">Leave both empty to remove the translation. Employees then see the original, marked as untranslated.</p>
                      </ActionForm>
                    </details>
                  );
                })}
            </Card>
          ))}
        </div>
        <Card title="New announcement">
          <ActionForm action={createAnnouncementAction} resetOnSuccess>
            <label className="block"><span className="label">Who sees it</span>
              <select name="projectId" className="input"><option value="">All field employees</option>{projects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select>
            </label>
            <label className="block"><span className="label">Written in</span>
              <select name="language" className="input">{PORTAL_LANGUAGES.map((l) => <option key={l.code} value={l.code}>{l.name}</option>)}</select>
            </label>
            <label className="block"><span className="label">Title *</span><input name="title" required minLength={2} maxLength={160} dir="auto" className="input" /></label>
            <label className="block"><span className="label">Text *</span><textarea name="body" required minLength={2} rows={5} maxLength={4000} dir="auto" className="input" /></label>
            <label className="block"><span className="label">Show until (optional)</span><input name="expiresAt" type="datetime-local" className="input" /></label>
            <label className="flex items-center gap-2 text-sm"><input type="checkbox" name="important" defaultChecked /> Highlight as important</label>
            <SubmitButton>Publish to the portal</SubmitButton>
          </ActionForm>
        </Card>
      </div>
    </>
  );
}
