import { COMMON_ZONES } from "@/lib/zoned-time";
import { Picker, type PickerOption } from "@/components/client/picker";
import { tenderCompanyLookupAction, tenderContactLookupAction } from "./actions";

export interface TenderFormValues {
  clientCompany?: PickerOption | null; clientContact?: PickerOption | null; estimatorId?: string | null; invitationDate?: string; closingLocal?: string; closingTimezone?: string; closingAmbiguity?: "EARLIER" | "LATER" | null;
  siteVisitLocal?: string; siteVisitNotes?: string | null; expectedStart?: string; expectedEnd?: string; scope?: string | null; notes?: string | null;
}

const d = (x: Date | null | undefined) => (x ? x.toISOString().slice(0, 10) : "");
export const dateInput = d;

/** Shared tender fields. Client company/estimator are CRM records chosen through the B ↔ C lookup (never created here). */
export function TenderFields({ v = {}, estimators, crmAvailable }: { v?: TenderFormValues; estimators: Array<{ id: string; name: string }>; crmAvailable: boolean }) {
  return (
    <>
      <fieldset className="space-y-3">
        <legend className="text-sm font-semibold">Client</legend>
        {crmAvailable ? (
          <div className="grid gap-3 sm:grid-cols-2">
            <div><span className="label">Client company (general contractor)</span><Picker name="clientCompanyId" lookup={tenderCompanyLookupAction} initial={v.clientCompany} placeholder="Search CRM companies…" /></div>
            <div><span className="label">Client estimator / contact</span><Picker name="clientContactId" lookup={tenderContactLookupAction} initial={v.clientContact} placeholder="Search CRM contacts…" /></div>
          </div>
        ) : (
          <>
            <p className="rounded-md bg-amber-50 px-3 py-2 text-sm text-amber-800 dark:bg-amber-500/10 dark:text-amber-300">CRM client lookup is switched off. The client cannot be changed right now; existing values are kept.</p>
            <input type="hidden" name="clientCompanyId" value={v.clientCompany?.id ?? ""} />
            <input type="hidden" name="clientContactId" value={v.clientContact?.id ?? ""} />
          </>
        )}
      </fieldset>
      <fieldset className="space-y-3">
        <legend className="text-sm font-semibold">Closing deadline</legend>
        <div className="grid gap-3 sm:grid-cols-3">
          <label className="block"><span className="label">Closing date &amp; time *</span><input type="datetime-local" name="closingLocal" required defaultValue={v.closingLocal} className="input" /></label>
          <label className="block"><span className="label">Timezone of the invitation *</span>
            <select name="closingTimezone" required defaultValue={v.closingTimezone ?? ""} className="input">
              <option value="" disabled>Choose…</option>
              {COMMON_ZONES.map((z) => <option key={z} value={z}>{z.replace(/_/g, " ")}</option>)}
            </select>
          </label>
          <label className="block"><span className="label">If the time occurs twice (clock change)</span>
            <select name="closingAmbiguity" defaultValue={v.closingAmbiguity ?? ""} className="input">
              <option value="">Not applicable</option>
              <option value="EARLIER">First occurrence (daylight time)</option>
              <option value="LATER">Second occurrence (standard time)</option>
            </select>
          </label>
        </div>
        <p className="text-xs text-slate-500">Enter the time exactly as written in the invitation and pick its timezone. LUMIA stores the exact instant and warns if the time is ambiguous or does not exist.</p>
      </fieldset>
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="block"><span className="label">Internal estimator</span>
          <select name="estimatorId" defaultValue={v.estimatorId ?? ""} className="input">
            <option value="">Unassigned</option>
            {estimators.map((e) => <option key={e.id} value={e.id}>{e.name}</option>)}
          </select>
        </label>
        <label className="block"><span className="label">Invitation date</span><input type="date" name="invitationDate" defaultValue={v.invitationDate} className="input" /></label>
        <label className="block"><span className="label">Site visit (same timezone)</span><input type="datetime-local" name="siteVisitLocal" defaultValue={v.siteVisitLocal} className="input" /></label>
        <label className="block"><span className="label">Site visit notes</span><input name="siteVisitNotes" defaultValue={v.siteVisitNotes ?? ""} className="input" /></label>
        <label className="block"><span className="label">Expected construction start</span><input type="date" name="expectedStart" defaultValue={v.expectedStart} className="input" /></label>
        <label className="block"><span className="label">Expected construction end</span><input type="date" name="expectedEnd" defaultValue={v.expectedEnd} className="input" /></label>
      </div>
      <label className="block"><span className="label">Scope</span><textarea name="scope" rows={4} defaultValue={v.scope ?? ""} className="input" /></label>
      <label className="block"><span className="label">Notes</span><textarea name="notes" rows={3} defaultValue={v.notes ?? ""} className="input" /></label>
    </>
  );
}
