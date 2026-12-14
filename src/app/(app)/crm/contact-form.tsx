import { CONTACT_ROLES } from "@/modules/crm/contacts";
import { ChannelsEditor, type ChannelRow } from "@/components/client/crm-editors";
import { ROLE_LABEL } from "./labels";

export function ContactFields({ v = {} }: { v?: { firstName?: string; lastName?: string; position?: string | null; department?: string | null; roles?: string[]; notes?: string | null; channels?: ChannelRow[] } }) {
  return (
    <>
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="block"><span className="label">First name *</span><input name="firstName" required defaultValue={v.firstName} className="input" /></label>
        <label className="block"><span className="label">Last name *</span><input name="lastName" required defaultValue={v.lastName} className="input" /></label>
        <label className="block"><span className="label">Position</span><input name="position" defaultValue={v.position ?? ""} className="input" /></label>
        <label className="block"><span className="label">Department</span><input name="department" defaultValue={v.department ?? ""} className="input" /></label>
      </div>
      <fieldset>
        <legend className="label">Professional roles</legend>
        <div className="flex flex-wrap gap-3">
          {CONTACT_ROLES.map((r) => (
            <label key={r} className="flex items-center gap-1.5 text-sm"><input type="checkbox" name="roles" value={r} defaultChecked={v.roles?.includes(r)} /> {ROLE_LABEL[r]}</label>
          ))}
        </div>
      </fieldset>
      <div><p className="label">Emails & phones</p><ChannelsEditor initial={v.channels ?? []} /></div>
      <label className="block"><span className="label">Notes</span><textarea name="notes" rows={3} defaultValue={v.notes ?? ""} className="input" /></label>
    </>
  );
}
