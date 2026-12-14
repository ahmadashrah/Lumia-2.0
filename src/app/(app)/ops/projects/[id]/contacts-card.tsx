import Link from "next/link";
import type { Actor } from "@/modules/platform/context";
import type { getProject } from "@/modules/ops/projects";
import { projectClientInfo } from "@/modules/ops/contacts";
import { can } from "@/modules/platform/permissions/check";
import { Badge, Card, Unavailable } from "@/components/ui";
import { ActionForm, ConfirmAction, SubmitButton } from "@/components/client/action-form";
import { Picker } from "@/components/client/picker";
import { addProjectContactAction, opsCompanyLookupAction, opsContactLookupAction, removeProjectContactAction, setProjectClientAction } from "../../actions";

type Project = Awaited<ReturnType<typeof getProject>>;

/** Client company + client PMs & superintendents. Records belong to CRM (System B); OPS stores only the links. */
export async function ProjectContactsCard({ actor, project, manage }: { actor: Actor; project: Project; manage: boolean }) {
  const info = await projectClientInfo(actor, project.id);
  const crmLink = can(actor, "crm.read");
  if (!info.available) {
    return (
      <Card title="Client & client contacts">
        <Unavailable reason="CRM or the A ↔ B project contacts integration is switched off. Links are kept and will reappear when it is switched on." />
        {info.links.length > 0 && <p className="mt-2 text-xs text-slate-500">{info.links.length} linked contact(s) on record.</p>}
      </Card>
    );
  }
  const name = (id: string, label: string, kind: "companies" | "contacts") => (crmLink ? <Link href={`/crm/${kind}/${id}`} className="font-medium hover:underline">{label}</Link> : <span className="font-medium">{label}</span>);
  return (
    <Card title="Client & client contacts" subtitle="From CRM (System B), read-only here.">
      <div className="space-y-4 text-sm">
        <div>
          <p className="label">Client company</p>
          {info.client ? (
            <p>{name(info.client.id, info.client.name, "companies")}{info.client.status === "ARCHIVED" && <Badge className="ms-2">Archived in CRM</Badge>}{info.client.address && <span className="block text-xs text-slate-500">{info.client.address}</span>}</p>
          ) : info.clientCompanyId ? (
            <Unavailable reason="Client record not found in CRM." />
          ) : (
            <p className="text-slate-500">Not set.</p>
          )}
          {manage && (
            <ActionForm action={setProjectClientAction} className="mt-2">
              <input type="hidden" name="projectId" value={project.id} />
              <Picker name="companyId" lookup={opsCompanyLookupAction} initial={info.client ? { id: info.client.id, label: info.client.name } : null} placeholder="Search CRM companies" />
              <SubmitButton size="sm" variant="secondary">Save client</SubmitButton>
            </ActionForm>
          )}
        </div>
        <div>
          <p className="label">Project managers & superintendents</p>
          {info.links.length === 0 && <p className="text-slate-500">None linked.</p>}
          <ul className="space-y-2">
            {info.links.map((l) => (
              <li key={l.id} className="flex items-start justify-between gap-2 rounded-lg border border-slate-200 p-2 dark:border-navy-700">
                <div>
                  <Badge tone="teal">{l.role === "PROJECT_MANAGER" ? "PM" : "Superintendent"}</Badge>{" "}
                  {l.contact ? name(l.contact.id, l.contact.name, "contacts") : <Unavailable reason="Contact not found in CRM" />}
                  {l.contact && (
                    <span className="block text-xs text-slate-500">
                      {[l.contact.position, l.contact.companyName].filter(Boolean).join(" · ")}
                      {l.contact.email && <> · <a href={`mailto:${l.contact.email}`} className="hover:underline">{l.contact.email}</a></>}
                      {l.contact.phone && <> · <a href={`tel:${l.contact.phone}`} className="hover:underline">{l.contact.phone}</a></>}
                      {l.contact.status === "ARCHIVED" && " · archived in CRM"}
                    </span>
                  )}
                </div>
                {manage && <ConfirmAction action={removeProjectContactAction} label="Remove" confirmText="Unlink this contact from the project? The link history is kept." fields={{ projectId: project.id, linkId: l.id }} />}
              </li>
            ))}
          </ul>
          {manage && (
            <ActionForm action={addProjectContactAction} resetOnSuccess className="mt-3 rounded-lg bg-slate-50 p-3 dark:bg-navy-800/50">
              <input type="hidden" name="projectId" value={project.id} />
              <Picker name="crmContactId" lookup={opsContactLookupAction} placeholder="Search CRM contacts" required />
              <select name="role" className="input" aria-label="Role">
                <option value="PROJECT_MANAGER">Project manager</option>
                <option value="SUPERINTENDENT">Superintendent</option>
              </select>
              <details className="text-xs">
                <summary className="cursor-pointer text-slate-600 dark:text-slate-300">Contact works for another company</summary>
                <input name="overrideReason" className="input mt-1" placeholder="Reason (e.g. consultant acting for the client)" />
              </details>
              <SubmitButton size="sm">Link contact</SubmitButton>
            </ActionForm>
          )}
          {manage && !crmLink && <p className="mt-2 text-xs text-slate-500">New contacts are created in CRM by users with CRM edit access.</p>}
        </div>
      </div>
    </Card>
  );
}
