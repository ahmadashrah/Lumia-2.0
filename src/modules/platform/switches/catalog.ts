import type { SwitchCategory } from "@prisma/client";

export interface SwitchDef {
  key: string;
  category: SwitchCategory;
  label: string;
  description: string;
  defaultEnabled: boolean;
  /** Modules whose switches must also be ON for this to operate. */
  requiresModules?: Array<"ops" | "crm" | "tender" | "finance" | "safety">;
}

export const SWITCHES: SwitchDef[] = [
  // Modules — independent. Disabling one never disables another.
  { key: "module.ops", category: "MODULE", label: "System A — Operations", description: "Operations module availability.", defaultEnabled: true },
  { key: "module.crm", category: "MODULE", label: "System B — CRM", description: "CRM module availability.", defaultEnabled: true },
  { key: "module.tender", category: "MODULE", label: "System C — Tender & Estimating", description: "Tender module availability.", defaultEnabled: true },
  { key: "module.finance", category: "MODULE", label: "System D — Finance", description: "Finance module availability.", defaultEnabled: true },
  { key: "module.safety", category: "MODULE", label: "Safety Hub", description: "Safety library, forms, training, tests, certifications, hazard register and project safety. Approved safety documents stay readable for emergencies when this is OFF.", defaultEnabled: true },
  { key: "module.ops.materials", category: "MODULE", label: "OPS — Materials & Submittals", description: "Material library, project paint schedules, drawdown requests, PDF templates and supplier contacts. Requires Operations.", defaultEnabled: true, requiresModules: ["ops"] },

  // Authorized integration interfaces
  { key: "integration.a_b.project_contacts", category: "INTEGRATION", label: "A ↔ B project contacts", description: "Operations projects may reference CRM client PMs and superintendents.", defaultEnabled: true, requiresModules: ["ops", "crm"] },
  { key: "integration.b_c.client_lookup", category: "INTEGRATION", label: "B ↔ C client lookup", description: "Tenders may look up CRM companies and contacts.", defaultEnabled: true, requiresModules: ["crm", "tender"] },
  { key: "integration.b_c.contact_create", category: "INTEGRATION", label: "B ↔ C authorized contact creation", description: "Authorized tender users may create CRM contacts through the CRM interface.", defaultEnabled: true, requiresModules: ["crm", "tender"] },
  { key: "integration.b_c.award_info", category: "INTEGRATION", label: "C → B estimate & award records", description: "CRM displays authoritative tender, estimate and award records (read-only).", defaultEnabled: true, requiresModules: ["crm", "tender"] },
  { key: "integration.c_a.handover", category: "INTEGRATION", label: "C → A project handover", description: "Confirmed awards may create/associate OPS projects and transfer approved documents.", defaultEnabled: true, requiresModules: ["tender", "ops"] },
  { key: "integration.c_b.award_registration", category: "INTEGRATION", label: "C → B award registration", description: "Approved award information may be registered in CRM.", defaultEnabled: true, requiresModules: ["tender", "crm"] },
  { key: "integration.c_d.award", category: "INTEGRATION", label: "C → D award delivery", description: "Confirmed award, contract, estimate and client PO information may be delivered to Finance.", defaultEnabled: true, requiresModules: ["tender", "finance"] },
  { key: "integration.d_b.financial_refs", category: "INTEGRATION", label: "D → B financial references", description: "CRM displays authorized invoice references (read-only).", defaultEnabled: true, requiresModules: ["finance", "crm"] },
  { key: "integration.d_a.change_orders", category: "INTEGRATION", label: "D → A scope changes", description: "Approved operational scope changes may be sent to Operations.", defaultEnabled: true, requiresModules: ["finance", "ops"] },
  { key: "integration.c_a.materials_documents", category: "INTEGRATION", label: "C → A drawings & specifications for Materials", description: "Authorized OPS users may select drawings, specifications and addendums of the tender linked to the same company project. Never pricing, estimates, takeoffs or margins.", defaultEnabled: false, requiresModules: ["tender", "ops"] },
  { key: "integration.safety.ops_projects", category: "INTEGRATION", label: "Safety ↔ OPS projects", description: "Safety Hub may reference OPS projects (project safety workspace, hazards, project training) and their assigned people.", defaultEnabled: true, requiresModules: ["safety", "ops"] },
  { key: "integration.safety.crm_contacts", category: "INTEGRATION", label: "Safety → CRM contacts (read-only)", description: "Safety Hub may choose approved client companies' PMs, superintendents and representatives as recipients of safety packages. CRM is never modified.", defaultEnabled: false, requiresModules: ["safety", "crm"] },
  { key: "integration.safety.tender_documents", category: "INTEGRATION", label: "Tender → Safety documents", description: "Safety Hub may manually retrieve the invitation, drawings, specifications and addendums of the tender awarded to the same company project. No estimating or financial data.", defaultEnabled: false, requiresModules: ["safety", "tender"] },
  { key: "integration.safety.external_email", category: "INTEGRATION", label: "Safety external email", description: "Approved project safety packages may be emailed to approved client contacts after a person approves recipients, text and attachment.", defaultEnabled: false, requiresModules: ["safety"] },
  { key: "integration.ops.supplier_email", category: "INTEGRATION", label: "OPS → supplier drawdown emails", description: "Authorized users may send approved drawdown requests to configured supplier representatives through the company email provider.", defaultEnabled: false, requiresModules: ["ops"] },
  { key: "integration.dashboard.summaries", category: "INTEGRATION", label: "Modules → Command Centre", description: "Read-only management summaries for the CEO dashboard.", defaultEnabled: true },

  // Automations — ALL OFF by default
  { key: "automation.safety.reminders", category: "AUTOMATION", label: "Safety training & certification reminders", description: "Create internal in-app reminders for training due and certificates expiring, by rules management configures. Nothing leaves LUMIA.", defaultEnabled: false, requiresModules: ["safety"] },
  { key: "automation.safety.award_handover", category: "AUTOMATION", label: "Safety: automated award handover (not available)", description: "Reserved for a future CEO specification (automatic extraction, package generation, project safety setup, award-triggered distribution). Not implemented: switching it ON does nothing.", defaultEnabled: false, requiresModules: ["safety", "tender"] },
  { key: "automation.tender.deadline_reminders", category: "AUTOMATION", label: "Tender deadline reminders", description: "Send configured internal email/SMS reminders before tender deadlines.", defaultEnabled: false, requiresModules: ["tender"] },
  { key: "automation.handover.ops_project", category: "AUTOMATION", label: "Handover: create OPS project", description: "On confirmed handover, create or associate the OPS project and site (Pending Setup).", defaultEnabled: false, requiresModules: ["tender", "ops"] },
  { key: "automation.handover.document_transfer", category: "AUTOMATION", label: "Handover: transfer documents", description: "On confirmed handover, transfer the selected approved documents to OPS.", defaultEnabled: false, requiresModules: ["tender", "ops"] },
  { key: "automation.handover.crm_registration", category: "AUTOMATION", label: "Handover: CRM award registration", description: "On confirmed handover, register approved award information in CRM.", defaultEnabled: false, requiresModules: ["tender", "crm"] },
  { key: "automation.handover.finance_delivery", category: "AUTOMATION", label: "Handover: deliver to Finance", description: "On confirmed handover, deliver approved financial information to Finance.", defaultEnabled: false, requiresModules: ["tender", "finance"] },
  { key: "automation.handover.notifications", category: "AUTOMATION", label: "Handover: notify personnel", description: "Notify designated operations and finance personnel of a confirmed award.", defaultEnabled: false, requiresModules: ["tender"] },
  { key: "automation.finance.change_order_transfer", category: "AUTOMATION", label: "Change-order transfer", description: "Automatically transfer approved operational scope changes to OPS.", defaultEnabled: false, requiresModules: ["finance", "ops"] },
  { key: "automation.system.failure_notifications", category: "AUTOMATION", label: "Automation failure notifications", description: "Notify designated internal users when an automation fails.", defaultEnabled: false },

  // AI — OFF by default
  { key: "ai.ops.report_writer", category: "AI", label: "OPS client report writer (AI)", description: "AI may translate and rewrite selected report text. Human approval always required before sending.", defaultEnabled: false, requiresModules: ["ops"] },
  { key: "ai.ops.colour_extraction", category: "AI", label: "OPS paint schedule extraction (AI)", description: "AI may read selected drawings/specifications and propose paint schedule entries for human review. Never approves or changes an approved schedule.", defaultEnabled: false, requiresModules: ["ops"] },
  { key: "ai.safety.assistant", category: "AI", label: "AI Safety Assistant", description: "On request only: search and summarize approved safety documents with citations, compare requirements, and draft questions, packages or emails for human review. Never approves, certifies, closes, signs or sends.", defaultEnabled: false, requiresModules: ["safety"] },
  { key: "ai.ops.drawdown_assistant", category: "AI", label: "OPS drawdown email assistant (AI)", description: "AI may draft the wording of a drawdown request email from approved data. Never selects recipients, approves or sends.", defaultEnabled: false, requiresModules: ["ops"] },

  // Security / global
  { key: "security.company_lockdown", category: "SECURITY", label: "Company-wide account suspension", description: "Immediately suspends all non-CEO accounts and revokes their sessions.", defaultEnabled: false },
  { key: "global.automation_shutdown", category: "GLOBAL", label: "EMERGENCY: stop all automations", description: "Stops all new automated actions. Records and audit access are preserved.", defaultEnabled: false },
];

export const SWITCH_MAP = new Map(SWITCHES.map((s) => [s.key, s]));
export type ModuleName = "ops" | "crm" | "tender" | "finance" | "safety";
export const MODULE_LABEL: Record<ModuleName, string> = { ops: "Operations", crm: "CRM", tender: "Tender & Estimating", finance: "Finance", safety: "Safety Hub" };
