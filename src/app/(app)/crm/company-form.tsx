import { COMPANY_TYPES } from "@/modules/crm/companies";
import { CustomFieldsEditor } from "@/components/client/crm-editors";
import { COMPANY_TYPE_LABEL } from "./labels";

export interface CompanyFormValues {
  legalName?: string; operatingName?: string | null; type?: string; phone?: string | null; email?: string | null; website?: string | null; background?: string | null; notes?: string | null; customFields?: Array<{ label: string; value: string }>;
}

export function CompanyFields({ v = {} }: { v?: CompanyFormValues }) {
  return (
    <>
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="block"><span className="label">Legal name *</span><input name="legalName" required minLength={2} defaultValue={v.legalName} className="input" /></label>
        <label className="block"><span className="label">Operating name</span><input name="operatingName" defaultValue={v.operatingName ?? ""} className="input" /></label>
        <label className="block"><span className="label">Type</span>
          <select name="type" defaultValue={v.type ?? "OTHER"} className="input">{COMPANY_TYPES.map((t) => <option key={t} value={t}>{COMPANY_TYPE_LABEL[t]}</option>)}</select>
        </label>
        <label className="block"><span className="label">Main phone</span><input name="phone" type="tel" defaultValue={v.phone ?? ""} className="input" /></label>
        <label className="block"><span className="label">General email</span><input name="email" type="email" defaultValue={v.email ?? ""} className="input" /></label>
        <label className="block"><span className="label">Website</span><input name="website" defaultValue={v.website ?? ""} className="input" placeholder="example.com" /></label>
      </div>
      <label className="block"><span className="label">Company background</span><textarea name="background" rows={3} defaultValue={v.background ?? ""} className="input" /></label>
      <label className="block"><span className="label">Notes</span><textarea name="notes" rows={3} defaultValue={v.notes ?? ""} className="input" /></label>
      <div><p className="label">Custom fields</p><CustomFieldsEditor initial={v.customFields ?? []} /></div>
    </>
  );
}

export function AddressFields({ v }: { v?: { line1?: string; line2?: string | null; city?: string | null; region?: string | null; postalCode?: string | null; country?: string | null } }) {
  return (
    <div className="grid gap-3 sm:grid-cols-2">
      <label className="block sm:col-span-2"><span className="label">Street address</span><input name="line1" defaultValue={v?.line1 ?? ""} className="input" /></label>
      <label className="block sm:col-span-2"><span className="label">Address line 2</span><input name="line2" defaultValue={v?.line2 ?? ""} className="input" /></label>
      <label className="block"><span className="label">City</span><input name="city" defaultValue={v?.city ?? ""} className="input" /></label>
      <label className="block"><span className="label">Province / state</span><input name="region" defaultValue={v?.region ?? ""} className="input" /></label>
      <label className="block"><span className="label">Postal code</span><input name="postalCode" defaultValue={v?.postalCode ?? ""} className="input" /></label>
      <label className="block"><span className="label">Country</span><input name="country" defaultValue={v?.country ?? ""} className="input" /></label>
    </div>
  );
}
