/** Allowlist of document types, identified by magic bytes — never by the client-declared MIME type or extension alone. */
export interface DetectedType {
  mime: string;
  ext: string;
  kind: "image" | "pdf" | "office" | "cad" | "text" | "video";
}

export const MAX_FILE_BYTES = 50 * 1024 * 1024;

const startsWith = (b: Buffer, sig: number[], offset = 0) => sig.every((v, i) => b[offset + i] === v);

export function detectFileType(bytes: Buffer, filename: string): DetectedType | null {
  const ext = filename.toLowerCase().split(".").pop() ?? "";
  if (startsWith(bytes, [0x25, 0x50, 0x44, 0x46, 0x2d])) return { mime: "application/pdf", ext: "pdf", kind: "pdf" };
  if (startsWith(bytes, [0xff, 0xd8, 0xff])) return { mime: "image/jpeg", ext: "jpg", kind: "image" };
  if (startsWith(bytes, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return { mime: "image/png", ext: "png", kind: "image" };
  if (startsWith(bytes, [0x52, 0x49, 0x46, 0x46]) && startsWith(bytes, [0x57, 0x45, 0x42, 0x50], 8)) return { mime: "image/webp", ext: "webp", kind: "image" };
  if (startsWith(bytes, [0x66, 0x74, 0x79, 0x70], 4)) {
    const brand = bytes.subarray(8, 12).toString("ascii");
    if (["heic", "heix", "mif1", "msf1", "hevc"].includes(brand)) return { mime: "image/heic", ext: "heic", kind: "image" };
    if (["isom", "iso2", "iso4", "iso5", "iso6", "mp41", "mp42", "avc1", "M4V ", "dash"].includes(brand) && ["mp4", "m4v"].includes(ext)) return { mime: "video/mp4", ext: "mp4", kind: "video" };
    if (brand === "qt  " && ext === "mov") return { mime: "video/quicktime", ext: "mov", kind: "video" };
  }
  if (startsWith(bytes, [0x1a, 0x45, 0xdf, 0xa3]) && ext === "webm") return { mime: "video/webm", ext: "webm", kind: "video" };
  if (startsWith(bytes, [0x41, 0x43, 0x31, 0x30])) return { mime: "image/vnd.dwg", ext: "dwg", kind: "cad" }; // "AC10"
  if (startsWith(bytes, [0x50, 0x4b, 0x03, 0x04])) {
    const map: Record<string, string> = {
      docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
      xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      pptx: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
    };
    if (map[ext]) {
      // OOXML packages must contain [Content_Types].xml
      if (bytes.includes(Buffer.from("[Content_Types].xml"))) return { mime: map[ext], ext, kind: "office" };
    }
    return null; // arbitrary zip archives are rejected
  }
  if (startsWith(bytes, [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]) && ["doc", "xls"].includes(ext)) {
    return { mime: ext === "doc" ? "application/msword" : "application/vnd.ms-excel", ext, kind: "office" };
  }
  if (["txt", "csv"].includes(ext) && isPlainText(bytes)) return { mime: ext === "csv" ? "text/csv" : "text/plain", ext, kind: "text" };
  return null;
}

function isPlainText(b: Buffer) {
  const sample = b.subarray(0, 8192);
  for (const c of sample) if (c === 0) return false;
  return true;
}

export function sanitizeFilename(name: string): string {
  const base = name.split(/[\\/]/).pop() ?? "file";
  return base.replace(/[^\p{L}\p{N}._\- ()]/gu, "_").slice(0, 180) || "file";
}
