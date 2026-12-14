import { NextResponse, type NextRequest } from "next/server";
import { getAuth } from "@/lib/server/session";
import { sameOrigin } from "@/lib/server/file-access";
import { uploadPhoto } from "@/modules/ops/documents";
import { toActionError } from "@/lib/server/action";
import { limitFor } from "@/modules/platform/ratelimit";
import { isAppError } from "@/lib/errors";

/**
 * Photo upload endpoint used by the field device queue. Idempotent by clientUploadId:
 * a retry after a lost response returns the already-stored photo instead of duplicating it.
 */
export async function POST(req: NextRequest) {
  if (!sameOrigin(req)) return NextResponse.json({ ok: false, error: "Bad origin" }, { status: 403 });
  const s = await getAuth();
  if (!s || s.stage !== "active") return NextResponse.json({ ok: false, error: "Your session has ended. Please sign in again." }, { status: 401 });
  try {
    await limitFor("photoUpload", s.actor.userId ?? s.actor.name);
  } catch (e) {
    if (isAppError(e) && e.code === "RATE_LIMITED") return NextResponse.json({ ok: false, code: "RATE_LIMITED", error: e.message }, { status: 429, headers: { "retry-after": "60" } });
    throw e;
  }
  try {
    const fd = await req.formData();
    const f = fd.get("file");
    if (!f || typeof f === "string") return NextResponse.json({ ok: false, error: "No file" }, { status: 400 });
    const str = (k: string) => (typeof fd.get(k) === "string" ? (fd.get(k) as string) : "");
    const r = await uploadPhoto(s.actor, {
      projectId: str("projectId"),
      siteId: str("siteId") || null,
      reportId: str("reportId") || null,
      caption: str("caption"),
      clientUploadId: str("clientUploadId") || undefined,
      file: { bytes: Buffer.from(await f.arrayBuffer()), filename: f.name || "photo.jpg" },
    });
    return NextResponse.json({ ok: true, photoId: r.photo.id, duplicate: r.duplicate, uploadedAt: r.photo.uploadedAt });
  } catch (e) {
    const r = toActionError(e);
    return NextResponse.json(r, { status: 400 });
  }
}
