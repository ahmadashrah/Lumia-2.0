import { Badge, buttonClass } from "./ui";

export function FileLink({ file, compact }: { file: { id: string; originalName: string; mimeType: string; sizeBytes: number; scanStatus: string }; compact?: boolean }) {
  const previewable = ["application/pdf", "image/jpeg", "image/png", "image/webp", "text/plain"].includes(file.mimeType);
  const quarantined = file.scanStatus !== "CLEAN" && file.scanStatus !== "UNSCANNED";
  if (quarantined) return <Badge tone="red">Quarantined</Badge>;
  return (
    <span className="inline-flex items-center gap-2">
      {file.scanStatus === "UNSCANNED" && !compact && <Badge tone="amber">Not virus-scanned</Badge>}
      {previewable && <a href={`/api/files/${file.id}?inline=1`} target="_blank" rel="noopener" className={buttonClass("ghost", "sm")}>Preview</a>}
      <a href={`/api/files/${file.id}`} className={buttonClass("secondary", "sm")}>{compact ? "Download" : `Download (${Math.max(1, Math.round(file.sizeBytes / 1024))} KB)`}</a>
    </span>
  );
}
