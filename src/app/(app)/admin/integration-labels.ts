export const JOB_STATUS_LABEL: Record<string, string> = { PENDING: "Pending", RUNNING: "Running", SUCCEEDED: "Succeeded", FAILED: "Failed", SUSPENDED: "Suspended", CANCELLED: "Cancelled" };
export const MSG_STATUS_LABEL: Record<string, string> = { QUEUED: "Queued", SENDING: "Sending", SENT: "Sent", FAILED: "Failed", UNCERTAIN: "Uncertain", SUSPENDED: "Suspended", CANCELLED: "Cancelled" };
export const KIND_LABEL: Record<string, string> = {
  "handover.ops_project": "Handover: Operations project",
  "handover.document_transfer": "Handover: document transfer",
  "handover.crm_registration": "Handover: CRM registration",
  "handover.finance_delivery": "Handover: Finance delivery",
  "handover.notifications": "Handover: notifications",
  "finance.change_order_transfer": "Change order scope → Operations",
};
