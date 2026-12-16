/**
 * Automation register (spec §9): every authorized automation with its trigger, who may operate it, the data it may
 * carry, its destinations and its version. Execution history and failures come from integration jobs and messages.
 * Bump the version whenever an automation's behaviour or permitted data changes.
 */
export interface AutomationRegisterEntry {
  key: string;
  version: string;
  trigger: string;
  operatedBy: string;
  allowedData: string[];
  destinations: string[];
}

export const AUTOMATION_REGISTER: AutomationRegisterEntry[] = [
  {
    key: "automation.tender.deadline_reminders",
    version: "1.0.0",
    trigger: "A scheduled reminder for an open tender reaches its due time (worker).",
    operatedBy: "Switch: CEO. Rules and recipients: users with “Configure reminders”.",
    allowedData: ["Tender code and project name", "Deadline (with timezone)", "Recipient name"],
    destinations: ["Internal email / SMS to the assigned estimator and named internal users"],
  },
  {
    key: "automation.handover.ops_project",
    version: "1.0.0",
    trigger: "An award handover is confirmed.",
    operatedBy: "Switch: CEO. Award confirmation: users with “Record awards”.",
    allowedData: ["Permanent company reference", "Project name", "Client company id", "Site address", "Awarded scope", "Source tender id"],
    destinations: ["Operations: new project in Pending Setup (or association with the chosen existing project) and its site"],
  },
  {
    key: "automation.handover.document_transfer",
    version: "1.0.0",
    trigger: "An award handover is confirmed with approved drawings, specifications or addendums selected.",
    operatedBy: "Switch: CEO. Document selection: users with “Record awards”.",
    allowedData: ["Selected tender document versions (file references, titles, folder)"],
    destinations: ["Operations project documents (source: tender handover)"],
  },
  {
    key: "automation.handover.crm_registration",
    version: "1.0.0",
    trigger: "An award handover is confirmed for a tender with a CRM client company.",
    operatedBy: "Switch: CEO.",
    allowedData: ["Tender code", "Project name", "Permanent company reference", "Awarded value and currency", "Award date"],
    destinations: ["CRM company award registrations (read-only in CRM)"],
  },
  {
    key: "automation.handover.finance_delivery",
    version: "1.0.0",
    trigger: "An award handover is confirmed.",
    operatedBy: "Switch: CEO.",
    allowedData: ["Permanent company reference", "Project name", "Client name and company id", "Address", "Awarded value and currency", "Awarded estimate summary", "Client PO number, date and document"],
    destinations: ["Finance: financial project in Setup with the client PO"],
  },
  {
    key: "automation.handover.notifications",
    version: "1.0.0",
    trigger: "An award handover is confirmed.",
    operatedBy: "Switch and recipients: CEO (Automations page).",
    allowedData: ["Permanent company reference", "Project name", "Link to LUMIA"],
    destinations: ["Internal email to designated operations and finance personnel"],
  },
  {
    key: "automation.finance.change_order_transfer",
    version: "1.0.0",
    trigger: "A change order with an operational scope is approved in Finance.",
    operatedBy: "Switch: CEO. Approval: users with “Approve budgets & change orders”.",
    allowedData: ["Change-order number and title", "Operational scope text", "Approval date"],
    destinations: ["Operations project scope changes (for acknowledgement)"],
  },
  {
    key: "automation.system.failure_notifications",
    version: "1.0.0",
    trigger: "An integration job fails permanently or a message delivery becomes uncertain.",
    operatedBy: "Switch and recipients: CEO (Automations page).",
    allowedData: ["Job/message kind, status and error summary (no business payload)"],
    destinations: ["Internal email to designated administrators"],
  },
  {
    key: "automation.safety.reminders",
    version: "1.0.0",
    trigger: "Worker cycle, when a reminder rule configured in Safety Hub → Settings matches a training due date or certification expiry.",
    operatedBy: "Switch: CEO. Rules: users with “Manage certifications”.",
    allowedData: ["Course title and due date", "Certification name and expiry date"],
    destinations: ["In-app Safety Hub notices to the employee (and managers when the rule says so). No email or SMS."],
  },
  {
    key: "automation.safety.award_handover",
    version: "0.0.0",
    trigger: "Not implemented. Requires a separate CEO specification; switching it ON does nothing.",
    operatedBy: "Switch: CEO.",
    allowedData: [],
    destinations: [],
  },
];

export const REGISTER_MAP = new Map(AUTOMATION_REGISTER.map((e) => [e.key, e]));
export function automationVersion(key: string) {
  return REGISTER_MAP.get(key)?.version ?? "0.0.0";
}
