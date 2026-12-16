import type { Role } from "@prisma/client";

export type ModuleKey = "platform" | "ops" | "crm" | "tender" | "finance" | "safety";

export interface PermissionDef {
  key: string;
  module: ModuleKey;
  label: string;
  description: string;
  /** Roles that may ever hold this permission. CEO always holds every permission implicitly. */
  eligibleRoles: Role[];
}

const ALL_STAFF: Role[] = ["EXECUTIVE", "MANAGER", "FINANCE", "ESTIMATOR", "C_AREA", "FIELD"];
const OFFICE: Role[] = ["EXECUTIVE", "MANAGER", "FINANCE", "ESTIMATOR", "C_AREA"];

export const PERMISSIONS: PermissionDef[] = [
  // Platform
  { key: "platform.audit.read", module: "platform", label: "View audit records", description: "Search the audit log.", eligibleRoles: ["EXECUTIVE"] },
  { key: "platform.audit.export", module: "platform", label: "Export audit records", description: "Export audit search results to CSV.", eligibleRoles: ["EXECUTIVE"] },
  { key: "platform.dashboard.read", module: "platform", label: "View Command Centre", description: "Read-only company summaries.", eligibleRoles: ["EXECUTIVE"] },
  { key: "platform.jobs.manage", module: "platform", label: "Recover integration jobs", description: "Retry, reconcile or cancel failed integration jobs and messages.", eligibleRoles: ["EXECUTIVE"] },

  // System A — Operations
  { key: "ops.access", module: "ops", label: "Open Operations", description: "Access the Operations module.", eligibleRoles: ALL_STAFF },
  { key: "ops.projects.read_all", module: "ops", label: "View all projects", description: "View every operational project (otherwise only assigned projects).", eligibleRoles: ["EXECUTIVE", "MANAGER"] },
  { key: "ops.projects.manage", module: "ops", label: "Manage projects", description: "Create and edit projects, sites, documents, paint schedules and phases on accessible projects.", eligibleRoles: ["EXECUTIVE", "MANAGER"] },
  { key: "ops.schedule.manage", module: "ops", label: "Manage schedule", description: "Assign employees and authorize scheduling overrides.", eligibleRoles: ["EXECUTIVE", "MANAGER"] },
  { key: "ops.plans.manage", module: "ops", label: "Manage daily plans", description: "Create and publish daily work plans.", eligibleRoles: ["EXECUTIVE", "MANAGER"] },
  { key: "ops.field.use", module: "ops", label: "Field employee access", description: "View own assignments and plans, acknowledge plans, submit reports and photos.", eligibleRoles: ALL_STAFF },
  { key: "ops.reports.read", module: "ops", label: "Read employee reports", description: "Read daily reports for accessible projects.", eligibleRoles: ["EXECUTIVE", "MANAGER"] },
  { key: "ops.scores.manage", module: "ops", label: "Manage scoreboards", description: "Manually add or deduct employee points.", eligibleRoles: ["EXECUTIVE", "MANAGER"] },
  { key: "ops.client_reports.prepare", module: "ops", label: "Prepare client reports", description: "Prepare client daily report emails (manual or AI-assisted).", eligibleRoles: ["EXECUTIVE", "MANAGER"] },
  { key: "ops.client_reports.send", module: "ops", label: "Approve & send client reports", description: "Approve exact email content, recipients and attachments, and initiate sending.", eligibleRoles: ["EXECUTIVE", "MANAGER"] },
  { key: "ops.messages.manage", module: "ops", label: "Operations management inbox", description: "Read and answer every employee message, including messages not tied to a project (otherwise managers see messages for their own projects).", eligibleRoles: ["EXECUTIVE", "MANAGER"] },
  { key: "ops.announcements.manage", module: "ops", label: "Publish announcements", description: "Publish and withdraw announcements shown on the employee home screen.", eligibleRoles: ["EXECUTIVE", "MANAGER"] },
  { key: "ops.materials.read", module: "ops", label: "View material library", description: "Search and view the company material library and its data sheets.", eligibleRoles: ALL_STAFF },
  { key: "ops.materials.manage", module: "ops", label: "Manage material library", description: "Add, edit, archive and restore manufacturers and materials; upload and revise data sheets; associate materials with accessible projects.", eligibleRoles: ["EXECUTIVE", "MANAGER"] },
  { key: "ops.paint_schedules.manage", module: "ops", label: "Manage project paint schedules", description: "Select project drawings/specifications, review, correct and approve paint schedules on accessible projects.", eligibleRoles: ["EXECUTIVE", "MANAGER"] },
  { key: "ops.ai.paint_extraction", module: "ops", label: "Request AI paint schedule extraction", description: "Request AI extraction of paint schedules from selected documents (only when the AI switch is ON).", eligibleRoles: ["EXECUTIVE", "MANAGER"] },
  { key: "ops.drawdowns.manage", module: "ops", label: "Prepare drawdown requests", description: "Create drawdown requests, generate PDFs, prepare emails and track status on accessible projects.", eligibleRoles: ["EXECUTIVE", "MANAGER"] },
  { key: "ops.drawdowns.send", module: "ops", label: "Approve & send drawdown requests", description: "Approve exact recipients, email content and PDF, and send to the supplier.", eligibleRoles: ["EXECUTIVE", "MANAGER"] },
  { key: "ops.pdf_templates.manage", module: "ops", label: "Manage supplier PDF templates", description: "Upload supplier drawdown forms and configure field mappings.", eligibleRoles: ["EXECUTIVE", "MANAGER"] },
  { key: "ops.suppliers.manage", module: "ops", label: "Manage supplier contacts", description: "Configure approved supplier representatives and email addresses.", eligibleRoles: ["EXECUTIVE", "MANAGER"] },
  // Safety Hub
  { key: "safety.read", module: "safety", label: "View Safety Hub", description: "View approved safety documents, forms, courses and registers (non-confidential).", eligibleRoles: ALL_STAFF },
  { key: "safety.library.manage", module: "safety", label: "Manage safety library", description: "Categories; upload, revise, approve, publish and archive safety documents.", eligibleRoles: ["EXECUTIVE", "MANAGER"] },
  { key: "safety.forms.manage", module: "safety", label: "Manage safety forms", description: "Create and publish form templates; review completed forms.", eligibleRoles: ["EXECUTIVE", "MANAGER"] },
  { key: "safety.training.manage", module: "safety", label: "Manage training", description: "Courses, tests, assignments, grading and retraining requirements.", eligibleRoles: ["EXECUTIVE", "MANAGER"] },
  { key: "safety.certifications.manage", module: "safety", label: "Manage certifications", description: "Record and verify certifications; configure required qualifications and reminder rules.", eligibleRoles: ["EXECUTIVE", "MANAGER"] },
  { key: "safety.hazards.manage", module: "safety", label: "Manage hazards", description: "Review hazards, assign corrective actions, verify and close.", eligibleRoles: ["EXECUTIVE", "MANAGER"] },
  { key: "safety.projects.manage", module: "safety", label: "Manage project safety", description: "Project safety workspaces, safety packages and tender safety documents.", eligibleRoles: ["EXECUTIVE", "MANAGER"] },
  { key: "safety.confidential.read", module: "safety", label: "Confidential incident & health records", description: "Open confidential incident, near-miss and health records.", eligibleRoles: ["EXECUTIVE", "MANAGER"] },
  { key: "safety.external.send", module: "safety", label: "Approve & send safety packages", description: "Approve the exact recipients, text and attachment of external safety emails and send them.", eligibleRoles: ["EXECUTIVE", "MANAGER"] },
  { key: "safety.ai.use", module: "safety", label: "Use AI Safety Assistant", description: "Ask the AI Safety Assistant (when the CEO has switched it on).", eligibleRoles: ["EXECUTIVE", "MANAGER"] },
  { key: "ops.ai.use", module: "ops", label: "Use AI report writer", description: "Request AI translation/rewrite of selected report text (only when AI switch is ON).", eligibleRoles: ["EXECUTIVE", "MANAGER"] },

  // System B — CRM
  { key: "crm.read", module: "crm", label: "View CRM", description: "View client companies and contacts.", eligibleRoles: OFFICE },
  { key: "crm.edit", module: "crm", label: "Edit CRM", description: "Create and edit companies, contacts and documents.", eligibleRoles: ["EXECUTIVE", "MANAGER", "C_AREA"] },
  { key: "crm.merge", module: "crm", label: "Merge duplicates", description: "Manually merge duplicate companies or contacts.", eligibleRoles: ["EXECUTIVE", "MANAGER", "C_AREA"] },

  // System C — Tender & Estimating
  { key: "tender.read", module: "tender", label: "View tenders", description: "View tender workspaces, estimates and calendar.", eligibleRoles: OFFICE },
  { key: "tender.edit", module: "tender", label: "Edit tenders", description: "Create and edit tenders, documents and deadlines.", eligibleRoles: ["EXECUTIVE", "MANAGER", "ESTIMATOR"] },
  { key: "tender.estimate.edit", module: "tender", label: "Edit estimates", description: "Create estimate revisions and record bid prices.", eligibleRoles: ["EXECUTIVE", "ESTIMATOR"] },
  { key: "tender.award", module: "tender", label: "Record awards", description: "Mark tenders Won and confirm award handovers.", eligibleRoles: ["EXECUTIVE"] },
  { key: "tender.reminders.manage", module: "tender", label: "Configure reminders", description: "Configure deadline reminder rules and recipients.", eligibleRoles: ["EXECUTIVE", "ESTIMATOR"] },

  // System D — Finance
  { key: "finance.read", module: "finance", label: "View finance", description: "View financial projects, budgets, costs, invoices and payments.", eligibleRoles: ["EXECUTIVE", "FINANCE"] },
  { key: "finance.edit", module: "finance", label: "Edit finance", description: "Record budgets, expenses, POs, sales, invoices and payments.", eligibleRoles: ["EXECUTIVE", "FINANCE"] },
  { key: "finance.budget.approve", module: "finance", label: "Approve budgets", description: "Approve budget revisions.", eligibleRoles: ["EXECUTIVE", "FINANCE"] },
  { key: "finance.po.approve", module: "finance", label: "Approve internal POs", description: "Approve internal POs up to the user's configured approval limit.", eligibleRoles: ["EXECUTIVE", "FINANCE", "MANAGER"] },
  { key: "finance.period.close", module: "finance", label: "Close periods", description: "Close and reopen monthly financial periods.", eligibleRoles: ["EXECUTIVE", "FINANCE"] },
  { key: "finance.closeout", module: "finance", label: "Financial closeout", description: "Perform project financial closeout.", eligibleRoles: ["EXECUTIVE", "FINANCE"] },
  { key: "finance.change_orders.transfer", module: "finance", label: "Transfer scope changes", description: "Send approved operational scope changes to Operations.", eligibleRoles: ["EXECUTIVE", "FINANCE"] },
];

export const PERMISSION_KEYS = new Set(PERMISSIONS.map((p) => p.key));

/** Permissions only the CEO may ever hold. These are not grantable. */
export const CEO_ONLY_CAPABILITIES = [
  "manage users and permissions",
  "operate module, integration, automation and AI switches",
  "global emergency automation shutdown",
  "company-wide account suspension",
  "configure providers and approval limits",
] as const;

/**
 * Suggested starting templates. They are NOT applied automatically: a new user has zero permissions
 * (deny by default) until the CEO explicitly applies a template or grants individual permissions.
 */
export const ROLE_TEMPLATES: Record<Exclude<Role, "CEO">, string[]> = {
  EXECUTIVE: ["platform.dashboard.read", "platform.audit.read", "ops.access", "ops.projects.read_all", "crm.read", "tender.read", "finance.read"],
  MANAGER: ["ops.access", "ops.projects.manage", "ops.schedule.manage", "ops.plans.manage", "ops.reports.read", "ops.scores.manage", "ops.client_reports.prepare", "ops.field.use", "crm.read"],
  FINANCE: ["finance.read", "finance.edit", "crm.read"],
  ESTIMATOR: ["tender.read", "tender.edit", "tender.estimate.edit", "crm.read"],
  C_AREA: ["crm.read", "crm.edit"],
  FIELD: ["ops.access", "ops.field.use"],
};

/** Roles for which MFA is mandatory. */
export const PRIVILEGED_ROLES: Role[] = ["CEO", "EXECUTIVE", "MANAGER", "FINANCE"];

export function isPrivilegedRole(role: Role): boolean {
  return PRIVILEGED_ROLES.includes(role);
}

export function getPermission(key: string): PermissionDef | undefined {
  return PERMISSIONS.find((p) => p.key === key);
}
