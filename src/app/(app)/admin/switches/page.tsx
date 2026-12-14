import { requireCeoPage } from "@/lib/server/guards";
import { listSwitches } from "@/modules/platform/switches/service";
import { Badge, Card, PageHeader, Notice, fmtDateTime } from "@/components/ui";
import { ConfirmAction } from "@/components/client/action-form";
import { setSwitchAction } from "../actions";

export const metadata = { title: "Switches" };

const SECTIONS = [
  { cat: "GLOBAL", title: "Emergency control", note: "Stops every new automated action immediately. Running records and audit access are preserved. Messages already delivered externally cannot be recalled." },
  { cat: "SECURITY", title: "Security", note: "Company-wide suspension signs out and blocks every account except the CEO." },
  { cat: "MODULE", title: "Modules", note: "Each module is independent. Turning one off never turns off another." },
  { cat: "INTEGRATION", title: "Authorized integrations", note: "Interfaces between modules. Turning one off blocks that interface only." },
  { cat: "AUTOMATION", title: "Automations", note: "All automations are OFF by default. Jobs suspended by a switch are NOT replayed automatically when it is turned back on." },
  { cat: "AI", title: "AI", note: "AI is limited to translating and rewriting client daily reports in Operations. Human approval is always required." },
] as const;

export default async function SwitchesPage() {
  await requireCeoPage();
  const all = await listSwitches();
  const shutdown = all.find((s) => s.key === "global.automation_shutdown")?.enabled;
  return (
    <>
      <PageHeader eyebrow="CEO Administration" title="System switches" subtitle="Independent ON/OFF controls. Every change requires a reason and is audited." />
      {shutdown && <div className="mb-6"><Notice tone="error" title="Emergency automation shutdown is ACTIVE">No automated actions will start until you turn it off.</Notice></div>}
      <div className="space-y-6">
        {SECTIONS.map((sec) => (
          <Card key={sec.cat} title={sec.title} subtitle={sec.note} padded={false}>
            <ul className="divide-y divide-slate-100 dark:divide-navy-800">
              {all.filter((s) => s.category === sec.cat).map((s) => {
                const danger = s.category === "GLOBAL" || s.category === "SECURITY";
                return (
                  <li key={s.key} className="flex flex-col gap-3 px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <span className="font-medium">{s.label}</span>
                        {s.enabled ? <Badge tone={danger ? "red" : "green"}>ON</Badge> : <Badge>OFF</Badge>}
                      </div>
                      <p className="text-xs text-slate-500">{s.description}</p>
                      {s.updatedById && s.updatedAt && <p className="mt-0.5 text-[11px] text-slate-400">Last changed {fmtDateTime(s.updatedAt)}{s.reason ? ` — “${s.reason}”` : ""}</p>}
                    </div>
                    <ConfirmAction
                      action={setSwitchAction}
                      fields={{ key: s.key, enabled: String(!s.enabled) }}
                      label={s.enabled ? "Turn OFF" : "Turn ON"}
                      variant={danger && !s.enabled ? "danger" : s.enabled ? "secondary" : "primary"}
                      confirmText={`${s.enabled ? "Turn OFF" : "Turn ON"}: ${s.label}. ${s.description}`}
                      requireReason
                    />
                  </li>
                );
              })}
            </ul>
          </Card>
        ))}
      </div>
    </>
  );
}
