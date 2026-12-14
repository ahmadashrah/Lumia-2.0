import type { PlanSnapshot } from "@/modules/ops/plans";
import { Badge } from "./ui";

const PRIORITY_TONE = { HIGH: "red", MEDIUM: "amber", LOW: "gray" } as const;

export function PlanView({ snapshot, labels }: { snapshot: PlanSnapshot; labels?: { tasks: string; crew: string; notes: string; documents: string; area: string; expected: string; priority: Record<string, string> } }) {
  const L = labels ?? { tasks: "Tasks", crew: "Crew", notes: "Notes", documents: "Documents", area: "Area", expected: "Expected", priority: { HIGH: "High", MEDIUM: "Medium", LOW: "Low" } };
  return (
    <div className="space-y-4">
      {snapshot.siteName && <p className="text-sm"><span className="font-medium">{snapshot.siteName}</span>{snapshot.siteAddress && <span className="block text-slate-500">{snapshot.siteAddress}</span>}</p>}
      <div>
        <p className="label">{L.crew}</p>
        <div className="flex flex-wrap gap-1">{snapshot.assignees.map((a) => <Badge key={a.id}>{a.name}</Badge>)}</div>
      </div>
      <div>
        <p className="label">{L.tasks}</p>
        <ol className="space-y-2">
          {snapshot.tasks.map((t, i) => (
            <li key={i} className="rounded-lg border border-slate-200 p-3 dark:border-navy-700">
              <div className="flex items-start justify-between gap-2">
                <span className="font-medium" dir="auto">{i + 1}. {t.description}</span>
                <Badge tone={PRIORITY_TONE[t.priority as keyof typeof PRIORITY_TONE] ?? "gray"}>{L.priority[t.priority] ?? t.priority}</Badge>
              </div>
              {t.workArea && <p className="text-sm text-slate-600 dark:text-slate-300" dir="auto">{L.area}: {t.workArea}</p>}
              {t.expectedOutcome && <p className="text-sm text-slate-600 dark:text-slate-300" dir="auto">{L.expected}: {t.expectedOutcome}</p>}
              {t.assignees.length > 0 && <p className="mt-1 text-xs text-slate-500">{t.assignees.join(", ")}</p>}
            </li>
          ))}
        </ol>
      </div>
      {snapshot.notes && <div><p className="label">{L.notes}</p><p className="text-sm whitespace-pre-line" dir="auto">{snapshot.notes}</p></div>}
      {snapshot.documents.length > 0 && <div><p className="label">{L.documents}</p><ul className="text-sm">{snapshot.documents.map((d) => <li key={d.id}>{d.title}</li>)}</ul></div>}
    </div>
  );
}
