import { NextResponse, type NextRequest } from "next/server";
import { getAuth } from "@/lib/server/session";
import { can, recordDenied } from "@/modules/platform/permissions/check";
import { exportAuditCsv } from "@/modules/platform/audit/service";
import { recordAudit } from "@/modules/platform/audit/service";
import { withRootClient } from "@/modules/platform/audit/export-helper";
import { limitFor } from "@/modules/platform/ratelimit";

export async function GET(req: NextRequest) {
  const s = await getAuth();
  if (!s || s.stage !== "active") return NextResponse.json({ error: "unauthenticated" }, { status: 401 });
  if (!can(s.actor, "platform.audit.export")) {
    await recordDenied(s.actor, { module: "platform", action: "audit.export" });
    return NextResponse.json({ error: "forbidden" }, { status: 403 });
  }
  try {
    await limitFor("auditExport", s.actor.userId ?? s.actor.name);
  } catch {
    return NextResponse.json({ error: "Too many exports. Please wait and try again." }, { status: 429, headers: { "retry-after": "600" } });
  }
  const sp = req.nextUrl.searchParams;
  const q = {
    q: sp.get("q") || undefined,
    module: sp.get("module") || undefined,
    result: (sp.get("result") || undefined) as "SUCCESS" | undefined,
    correlationId: sp.get("correlationId") || undefined,
    from: sp.get("from") ? new Date(sp.get("from")!) : undefined,
    to: sp.get("to") ? new Date(sp.get("to") + "T23:59:59") : undefined,
  };
  const csv = await exportAuditCsv(q);
  await withRootClient((client) => recordAudit(client, s.actor, { module: "platform", action: "audit.export", after: { filters: q }, result: "SUCCESS" }));
  return new NextResponse(csv, {
    headers: { "content-type": "text/csv; charset=utf-8", "content-disposition": `attachment; filename="lumia-audit-${new Date().toISOString().slice(0, 10)}.csv"`, "cache-control": "no-store" },
  });
}
