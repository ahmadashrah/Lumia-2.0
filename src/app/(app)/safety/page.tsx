import Link from "next/link";
import { requirePagePermission } from "@/lib/server/guards";
import { tryData } from "@/lib/server/page";
import { listCurrentApproved, listDocuments } from "@/modules/safety/library";
import { listHazards } from "@/modules/safety/hazards";
import { procedureChanges, trainingMatrix, listAttempts } from "@/modules/safety/training";
import { certificationRegister } from "@/modules/safety/certifications";
import { isModuleEnabled } from "@/modules/platform/switches/service";
import { Badge, Card, EmptyState, Notice, PageHeader, Stat, Unavailable } from "@/components/ui";
import { EYEBROW, SAFETY_STAFF, SafetyTabs } from "./tabs";
import { fileUrl } from "./status";

export const metadata = { title: "Safety Hub" };

export default async function SafetyOverview() {
  const actor = await requirePagePermission(SAFETY_STAFF, "safety");
  const enabled = await isModuleEnabled("safety");
  const emergency = await tryData(() => listCurrentApproved(actor, { emergencyOnly: true }));
  const [pending, hazards, changes, matrix, register, grading] = enabled
    ? await Promise.all([
        tryData(() => listDocuments(actor, { state: "pending" })),
        tryData(() => listHazards(actor, { open: true })),
        tryData(() => procedureChanges(actor)),
        tryData(() => trainingMatrix(actor)),
        tryData(() => certificationRegister(actor)),
        tryData(() => listAttempts(actor, { status: "AWAITING_GRADING" })),
      ])
    : [null, null, null, null, null, null];
  const num = <T,>(r: { ok: true; data: T[] } | { ok: false; error: string } | null, f: (x: T) => boolean = () => true) => (r && r.ok ? r.data.filter(f).length : null);
  const show = (v: number | null) => (v === null ? <Unavailable reason="No access or switched off" /> : v);
  return (
    <>
      <PageHeader eyebrow={EYEBROW} tone="safety" title="Safety Hub" subtitle="Approved procedures, forms, training, certifications, hazards and project safety packages. LUMIA records and organizes; people decide." />
      <SafetyTabs active="overview" />
      <Notice tone="warn" title="Emergencies and stop-work">
        In an emergency, or when work is unsafe, follow the emergency and stop-work procedures immediately. Never wait for this software. LUMIA never declares a site, task or person safe.
      </Notice>
      {!enabled && (
        <div className="mt-4">
          <Notice tone="warn" title="The Safety Hub is switched off">Only approved procedures and emergency information remain readable. Records are preserved.</Notice>
        </div>
      )}
      {enabled && (
        <div className="mt-5 grid gap-3 sm:grid-cols-3 xl:grid-cols-6">
          <Stat tone="safety" label="Revisions awaiting approval" value={show(num(pending))} href="/safety/manuals?state=pending" />
          <Stat tone="safety" label="Open hazards" value={show(num(hazards))} hint={hazards?.ok ? `${hazards.data.filter((h) => h.immediateAttention).length} need immediate attention` : undefined} href="/safety/hazards?open=1" />
          <Stat tone="safety" label="Procedure changes to review" value={show(num(changes))} href="/safety/training" />
          <Stat tone="safety" label="Training overdue / retraining" value={show(num(matrix, (r) => ["OVERDUE", "RETRAINING_REQUIRED", "RENEWAL_DUE", "NO_ATTEMPTS_LEFT"].includes(r.status)))} href="/safety/training" />
          <Stat tone="safety" label="Certifications missing or expired" value={register && register.ok ? register.data.rows.filter((r) => r.state === "MISSING" || r.state === "EXPIRED").length : <Unavailable reason="No access" />} href="/safety/certifications" />
          <Stat tone="safety" label="Written answers to grade" value={show(num(grading))} href="/safety/tests" />
        </div>
      )}
      <div className="mt-6 grid gap-6 xl:grid-cols-2">
        <Card title="Emergency procedures (current approved)">
          {!emergency.ok ? <Unavailable reason={emergency.error} /> : emergency.data.length === 0 ? <EmptyState title="No emergency procedure is marked yet">Mark approved documents as emergency information in Safety Manuals.</EmptyState> : (
            <ul className="divide-y divide-slate-100 dark:divide-navy-800">
              {emergency.data.map((d) => (
                <li key={d.id} className="flex items-center justify-between gap-3 py-2 text-sm">
                  <span><span className="font-medium">{d.title}</span> <Badge tone="amber">Rev {d.current.revision}</Badge></span>
                  <a className="text-safety underline" href={fileUrl(d.current.fileId, true)} target="_blank" rel="noopener">Open</a>
                </li>
              ))}
            </ul>
          )}
        </Card>
        <Card title="Hazards needing immediate attention">
          {!hazards ? <Unavailable reason="Switched off" /> : !hazards.ok ? <Unavailable reason={hazards.error} /> : hazards.data.filter((h) => h.immediateAttention).length === 0 ? <EmptyState title="None open" /> : (
            <ul className="divide-y divide-slate-100 dark:divide-navy-800">
              {hazards.data.filter((h) => h.immediateAttention).slice(0, 10).map((h) => (
                <li key={h.id} className="py-2 text-sm"><Link className="font-medium underline" href={`/safety/hazards/${h.id}`}>{h.code}</Link> · {h.location}</li>
              ))}
            </ul>
          )}
        </Card>
      </div>
    </>
  );
}
