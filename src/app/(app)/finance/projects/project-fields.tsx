import { CURRENCIES } from "@/lib/money";

export function ProjectFields({ v, locked }: { v?: { name?: string; jobNumber?: string; companyReference?: string | null; clientName?: string | null; projectAddress?: string | null; currency?: string; originalContractValue?: string; notes?: string | null }; locked?: boolean }) {
  return (
    <div className="grid gap-3 sm:grid-cols-2">
      <label className="block sm:col-span-2"><span className="label">Project name *</span><input name="name" required defaultValue={v?.name} className="input" /></label>
      <label className="block"><span className="label">Internal job number</span><input name="jobNumber" defaultValue={v?.jobNumber} className="input" placeholder="Generated if left blank" /></label>
      <label className="block"><span className="label">Permanent company reference</span><input name="companyReference" defaultValue={v?.companyReference ?? ""} readOnly={!!v?.companyReference} className="input" placeholder="AP-YYYY-NNNN (assigned at award)" /></label>
      <label className="block"><span className="label">Client</span><input name="clientName" defaultValue={v?.clientName ?? ""} className="input" /></label>
      <label className="block"><span className="label">Project address</span><input name="projectAddress" defaultValue={v?.projectAddress ?? ""} className="input" /></label>
      <label className="block"><span className="label">Contract currency *</span>
        {locked ? <><input type="hidden" name="currency" value={v?.currency} /><input disabled value={v?.currency} className="input" /></> : (
          <select name="currency" required defaultValue={v?.currency ?? ""} className="input"><option value="" disabled>Choose…</option>{CURRENCIES.map((c) => <option key={c}>{c}</option>)}</select>
        )}
      </label>
      <label className="block"><span className="label">Original contract value *</span>
        {locked ? <><input type="hidden" name="originalContractValue" value={v?.originalContractValue} /><input disabled value={v?.originalContractValue} className="input" /></> : <input name="originalContractValue" required inputMode="decimal" defaultValue={v?.originalContractValue} className="input" />}
      </label>
      <label className="block sm:col-span-2"><span className="label">Notes</span><textarea name="notes" rows={2} defaultValue={v?.notes ?? ""} className="input" /></label>
      {locked && <p className="text-xs text-slate-500 sm:col-span-2">Contract value and currency are locked once the project is active. Record changes as change orders.</p>}
    </div>
  );
}
