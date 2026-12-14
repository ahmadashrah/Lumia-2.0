import { NextResponse, type NextRequest } from "next/server";
import { getAuth } from "@/lib/server/session";
import { canAccessFile } from "@/lib/server/file-access";
import { readFileBytes } from "@/modules/platform/files/service";
import { recordDenied } from "@/modules/platform/permissions/check";
import { limitFor } from "@/modules/platform/ratelimit";

const INLINE = new Set(["application/pdf", "image/jpeg", "image/png", "image/webp", "text/plain"]);

export async function GET(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const s = await getAuth();
  if (!s || s.stage !== "active") return NextResponse.json({ error: "unauthenticated" }, { status: 401 });
  try {
    await limitFor("fileDownload", s.actor.userId ?? s.actor.name);
  } catch {
    return NextResponse.json({ error: "Too many requests. Please wait and try again." }, { status: 429, headers: { "retry-after": "60" } });
  }
  const { id } = await ctx.params;
  if (!(await canAccessFile(s.actor, id))) {
    await recordDenied(s.actor, { module: "platform", action: "file.download", entityType: "StoredFile", entityId: id });
    return NextResponse.json({ error: "not found" }, { status: 404 });
  }
  try {
    const { file, bytes } = await readFileBytes(id);
    const inline = req.nextUrl.searchParams.get("inline") === "1" && INLINE.has(file.mimeType);
    return new NextResponse(new Uint8Array(bytes), {
      headers: {
        "content-type": file.mimeType,
        "content-length": String(bytes.length),
        "content-disposition": `${inline ? "inline" : "attachment"}; filename*=UTF-8''${encodeURIComponent(file.originalName)}`,
        "cache-control": "private, no-store",
        "x-content-type-options": "nosniff",
        "content-security-policy": "sandbox; default-src 'none'; img-src 'self'; style-src 'unsafe-inline'; object-src 'self'",
      },
    });
  } catch {
    return NextResponse.json({ error: "unavailable" }, { status: 409 });
  }
}
