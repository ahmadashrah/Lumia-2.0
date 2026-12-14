"use client";

import { reviseReportAction } from "@/app/(app)/ops/actions";
import { ActionForm, SubmitButton } from "../action-form";

export function ReviseReportForm({ report, languages, t }: {
  report: { id: string; workCompleted: string; workRemaining: string; problems: string; notes: string; language: string };
  languages: Array<[string, string]>;
  t: { workCompleted: string; workRemaining: string; problems: string; extraNotes: string; language: string; editReason: string; saveChanges: string; sending: string };
}) {
  return (
    <ActionForm action={reviseReportAction}>
      <input type="hidden" name="reportId" value={report.id} />
      <label className="block"><span className="label">{t.language}</span>
        <select name="language" defaultValue={report.language} className="input">{languages.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select>
      </label>
      <label className="block"><span className="label">{t.workCompleted} *</span><textarea dir="auto" name="workCompleted" required rows={4} defaultValue={report.workCompleted} className="input" /></label>
      <label className="block"><span className="label">{t.workRemaining}</span><textarea dir="auto" name="workRemaining" rows={3} defaultValue={report.workRemaining} className="input" /></label>
      <label className="block"><span className="label">{t.problems}</span><textarea dir="auto" name="problems" rows={3} defaultValue={report.problems} className="input" /></label>
      <label className="block"><span className="label">{t.extraNotes}</span><textarea dir="auto" name="notes" rows={2} defaultValue={report.notes} className="input" /></label>
      <label className="block"><span className="label">{t.editReason} *</span><input dir="auto" name="reason" required minLength={3} className="input" /></label>
      <SubmitButton className="w-full justify-center" pendingLabel={t.sending}>{t.saveChanges}</SubmitButton>
    </ActionForm>
  );
}
