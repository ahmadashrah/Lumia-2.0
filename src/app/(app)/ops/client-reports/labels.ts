export const CLIENT_REPORT_STATUS_LABEL: Record<string, string> = {
  DRAFT: "Draft",
  APPROVED: "Approved — not sent",
  SENT: "Sent",
  FAILED: "Not delivered",
  UNCERTAIN: "Delivery uncertain",
  CANCELLED: "Cancelled",
};
export const AI_RUN_STATUS_LABEL: Record<string, string> = { SUCCEEDED: "Applied", REFUSED: "Declined by the AI", INVALID: "Rejected (invalid output)", FAILED: "Failed" };
