import net from "node:net";

export type ScanOutcome = { status: "CLEAN" | "INFECTED" | "UNSCANNED"; detail?: string };

/** ClamAV clamd INSTREAM protocol. If no scanner is configured files are marked UNSCANNED (visible to users). */
export async function scanBytes(bytes: Buffer): Promise<ScanOutcome> {
  if (process.env.MALWARE_SCANNER !== "clamav") return { status: "UNSCANNED", detail: "No malware scanner configured" };
  const host = process.env.CLAMAV_HOST || "127.0.0.1";
  const port = Number(process.env.CLAMAV_PORT || 3310);
  return new Promise((resolve, reject) => {
    const sock = net.createConnection({ host, port });
    let reply = "";
    sock.setTimeout(30_000, () => {
      sock.destroy();
      reject(new Error("Malware scanner timed out"));
    });
    sock.on("connect", () => {
      sock.write("zINSTREAM\0");
      for (let i = 0; i < bytes.length; i += 64 * 1024) {
        const chunk = bytes.subarray(i, i + 64 * 1024);
        const len = Buffer.alloc(4);
        len.writeUInt32BE(chunk.length);
        sock.write(len);
        sock.write(chunk);
      }
      sock.write(Buffer.alloc(4));
    });
    sock.on("data", (d) => (reply += d.toString()));
    sock.on("error", reject);
    sock.on("end", () => {
      const r = reply.replace(/\0/g, "").trim();
      if (r.endsWith("OK")) resolve({ status: "CLEAN" });
      else if (r.includes("FOUND")) resolve({ status: "INFECTED", detail: r });
      else reject(new Error(`Unexpected scanner reply: ${r}`));
    });
  });
}
