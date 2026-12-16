type Tone = "gray" | "blue" | "green" | "amber" | "red";

export const REVISION_TONE: Record<string, Tone> = { PENDING_APPROVAL: "amber", APPROVED: "green", REJECTED: "red", SUPERSEDED: "gray" };
export const REVISION_LABEL: Record<string, string> = { PENDING_APPROVAL: "Awaiting approval", APPROVED: "Current approved", REJECTED: "Rejected", SUPERSEDED: "Superseded" };
export const HAZARD_TONE: Record<string, Tone> = { REPORTED: "red", UNDER_REVIEW: "amber", CORRECTIVE_ACTION_REQUIRED: "red", AWAITING_VERIFICATION: "amber", RESOLVED: "green", REOPENED: "red" };
export const TRAINING_TONE: Record<string, Tone> = { COMPLETED: "green", DUE: "blue", OVERDUE: "red", RETRAINING_REQUIRED: "amber", RENEWAL_DUE: "amber", AWAITING_GRADING: "blue", NO_ATTEMPTS_LEFT: "red" };
export const TRAINING_LABEL: Record<string, string> = { COMPLETED: "Completed", DUE: "Due", OVERDUE: "Overdue", RETRAINING_REQUIRED: "Retraining required", RENEWAL_DUE: "Renewal due", AWAITING_GRADING: "Awaiting grading", NO_ATTEMPTS_LEFT: "No attempts left" };
export const CERT_TONE: Record<string, Tone> = { VALID: "green", NO_EXPIRY_RECORDED: "blue", EXPIRING: "amber", EXPIRED: "red", UNVERIFIED: "amber", REJECTED: "red", MISSING: "red" };
export const CERT_LABEL: Record<string, string> = { VALID: "Valid", NO_EXPIRY_RECORDED: "Verified · no expiry recorded", EXPIRING: "Expiring soon", EXPIRED: "Expired", UNVERIFIED: "Unverified", REJECTED: "Rejected", MISSING: "Missing" };
export const ATTEMPT_TONE: Record<string, Tone> = { PASSED: "green", FAILED: "red", AWAITING_GRADING: "amber" };
export const SEND_TONE: Record<string, Tone> = { NOT_SENT: "gray", QUEUED: "blue", SENT: "green", FAILED: "red", UNCERTAIN: "amber" };
export const PACKAGE_TONE: Record<string, Tone> = { DRAFT: "amber", APPROVED: "green", SUPERSEDED: "gray" };
export const fileUrl = (id: string, inline = false) => `/api/files/${id}${inline ? "?inline=1" : ""}`;
export const human = (s: string) => s.replace(/_/g, " ").toLowerCase().replace(/^./, (c) => c.toUpperCase());
