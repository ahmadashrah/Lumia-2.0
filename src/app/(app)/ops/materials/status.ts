type Tone = "gray" | "blue" | "green" | "amber" | "red";
const TONE: Record<string, Tone> = { DRAFT: "gray", PENDING_REVIEW: "amber", APPROVED: "blue", SENT: "blue", RECEIVED: "green", SUBMITTED_TO_CLIENT: "blue", ACCEPTED: "green", REJECTED: "red", REVISION_REQUIRED: "amber", CANCELLED: "gray" };
export const statusTone = (s: string): Tone => TONE[s] ?? "gray";
export const sendTone = (s: string): Tone => (s === "SENT" || s === "SENT_OUTSIDE" ? "green" : s === "FAILED" || s === "UNCERTAIN" ? "red" : s === "QUEUED" ? "amber" : "gray");
export const SEND_LABEL: Record<string, string> = { NOT_SENT: "Not sent", QUEUED: "Queued", SENT: "Delivered to provider", FAILED: "Failed", UNCERTAIN: "Outcome uncertain", SENT_OUTSIDE: "Sent outside LUMIA" };
