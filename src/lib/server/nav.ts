import "server-only";
import type { Actor } from "@/modules/platform/context";
import { can, canAny, isCeo } from "@/modules/platform/permissions/check";
import { getSwitchStates } from "@/modules/platform/switches/service";
import { staffUnreadCount } from "@/modules/ops/messages";
import type { ModuleTone } from "@/components/ui";

export interface NavItem {
  href: string;
  label: string;
  icon: string;
  tone: ModuleTone;
  disabled?: boolean;
  children?: Array<{ href: string; label: string }>;
}

/**
 * Routes that exist in the current build. Navigation never shows a link that would 404:
 * each phase adds its routes here when they are implemented.
 */
const SAFETY_STAFF = ["safety.read", "safety.library.manage", "safety.forms.manage", "safety.training.manage", "safety.certifications.manage", "safety.hazards.manage", "safety.projects.manage", "safety.external.send", "safety.ai.use", "safety.confidential.read"];

export const IMPLEMENTED_ROUTES = new Set<string>([
  "/field",
  "/ops", "/ops/projects", "/ops/schedule", "/ops/plans", "/ops/reports", "/ops/scores",
  "/crm", "/crm/companies", "/crm/contacts", "/crm/duplicates", "/search",
  "/tender", "/tender/list", "/tender/calendar", "/tender/reminders", "/tender/awards",
  "/finance", "/finance/projects", "/finance/purchase-orders", "/finance/expenses", "/finance/invoices", "/finance/periods", "/finance/settings",
  "/safety", "/safety/manuals", "/safety/forms", "/safety/training", "/safety/tests", "/safety/certifications", "/safety/hazards", "/safety/projects", "/safety/submissions", "/safety/assistant", "/safety/settings",
  "/ops/materials", "/ops/materials/schedules", "/ops/materials/extraction", "/ops/materials/drawdowns", "/ops/materials/templates", "/ops/materials/suppliers",
  "/dashboard", "/ops/client-reports", "/ops/messages", "/ops/announcements", "/ops/portal-contacts",
  "/admin/users", "/admin/switches", "/admin/automations", "/admin/providers", "/admin/jobs", "/admin/audit", "/account",
]);

export function isImplemented(href: string) {
  return IMPLEMENTED_ROUTES.has(href);
}

function onlyImplemented(items: NavItem[]): NavItem[] {
  return items
    .filter((i) => isImplemented(i.href))
    .map((i) => (i.children ? { ...i, children: i.children.filter((c) => isImplemented(c.href)) } : i));
}

export async function buildNav(actor: Actor): Promise<{ main: NavItem[]; admin: NavItem[] }> {
  const sw = await getSwitchStates(["module.ops.materials", "module.ops", "module.crm", "module.tender", "module.finance", "module.safety"]);
  const main: NavItem[] = [];
  if (isCeo(actor) || can(actor, "platform.dashboard.read")) main.push({ href: "/dashboard", label: "Command Centre", icon: "gauge", tone: "platform" });
  if (can(actor, "ops.field.use") && !isCeo(actor)) main.push({ href: "/field", label: "My Work Today", icon: "hardhat", tone: "ops", disabled: !sw["module.ops"] });
  const opsStaff = canAny(actor, ["ops.projects.manage", "ops.projects.read_all", "ops.plans.manage", "ops.reports.read", "ops.schedule.manage", "ops.scores.manage", "ops.client_reports.prepare"]);
  if (opsStaff || can(actor, "ops.messages.manage") || can(actor, "ops.announcements.manage")) {
    const unread = sw["module.ops"] ? await staffUnreadCount(actor) : 0;
    const portal: Array<{ href: string; label: string }> = [{ href: "/ops/messages", label: unread > 0 ? `Employee messages (${unread})` : "Employee messages" }];
    if (isCeo(actor) || can(actor, "ops.announcements.manage")) portal.push({ href: "/ops/announcements", label: "Portal announcements" });
    if (isCeo(actor)) portal.push({ href: "/ops/portal-contacts", label: "Portal contacts" });
    main.push({
      href: "/ops",
      label: "Operations",
      icon: "building",
      tone: "ops",
      disabled: !sw["module.ops"],
      children: [
        { href: "/ops/projects", label: "Projects" },
        { href: "/ops/schedule", label: "Schedule" },
        { href: "/ops/plans", label: "Daily plans" },
        { href: "/ops/reports", label: "Employee reports" },
        { href: "/ops/client-reports", label: "Client reports" },
        { href: "/ops/scores", label: "Scoreboard" },
        ...portal,
      ].filter((c) => opsStaff || c.href.startsWith("/ops/messages") || c.href === "/ops/announcements"),
    });
  }
  const msAny = (p: string[]) => isCeo(actor) || canAny(actor, p);
  const msChildren = [
    { href: "/ops/materials", label: "Material Library", show: msAny(["ops.materials.manage"]) || (opsStaff && can(actor, "ops.materials.read")) },
    { href: "/ops/materials/schedules", label: "Project Paint Schedules", show: msAny(["ops.paint_schedules.manage", "ops.ai.paint_extraction", "ops.drawdowns.manage"]) },
    { href: "/ops/materials/extraction", label: "AI Colour Extraction", show: msAny(["ops.ai.paint_extraction", "ops.paint_schedules.manage"]) },
    { href: "/ops/materials/drawdowns", label: "Drawdown Requests", show: msAny(["ops.drawdowns.manage", "ops.drawdowns.send"]) },
    { href: "/ops/materials/templates", label: "PDF Templates", show: msAny(["ops.pdf_templates.manage", "ops.drawdowns.manage"]) },
    { href: "/ops/materials/suppliers", label: "Supplier Contacts", show: msAny(["ops.suppliers.manage", "ops.drawdowns.manage", "ops.drawdowns.send"]) },
  ].filter((c) => c.show).map(({ href, label }) => ({ href, label }));
  if (msChildren.length) main.push({ href: msChildren[0]!.href, label: "Materials & Submittals", icon: "paint", tone: "ops", disabled: !sw["module.ops"] || !sw["module.ops.materials"], children: msChildren });
  if (isCeo(actor) || canAny(actor, SAFETY_STAFF))
    main.push({
      href: "/safety",
      label: "Safety Hub",
      icon: "safety",
      tone: "safety",
      // Stays reachable when switched off: approved procedures and emergency information remain readable.
      children: [
        { href: "/safety/manuals", label: "Safety Manuals" },
        { href: "/safety/forms", label: "Safety Forms" },
        { href: "/safety/training", label: "Training Centre" },
        { href: "/safety/tests", label: "Safety Tests" },
        { href: "/safety/certifications", label: "Certifications" },
        { href: "/safety/hazards", label: "Hazard Register" },
        { href: "/safety/projects", label: "Project Safety" },
        { href: "/safety/submissions", label: "Document Submissions" },
        { href: "/safety/assistant", label: "AI Assistant" },
        { href: "/safety/settings", label: "Settings" },
      ].filter((c) => sw["module.safety"] || c.href === "/safety/manuals"),
    });
  if (can(actor, "crm.read"))
    main.push({ href: "/crm", label: "CRM", icon: "users", tone: "crm", disabled: !sw["module.crm"], children: [{ href: "/crm/companies", label: "Companies" }, { href: "/crm/contacts", label: "Contacts" }, { href: "/crm/duplicates", label: "Duplicates" }] });
  if (can(actor, "tender.read"))
    main.push({ href: "/tender", label: "Tenders", icon: "file", tone: "tender", disabled: !sw["module.tender"], children: [{ href: "/tender/list", label: "All tenders" }, { href: "/tender/calendar", label: "Deadline calendar" }, { href: "/tender/reminders", label: "Reminder rules" }, { href: "/tender/awards", label: "Awards & handovers" }] });
  if (can(actor, "finance.read"))
    main.push({
      href: "/finance",
      label: "Finance",
      icon: "wallet",
      tone: "finance",
      disabled: !sw["module.finance"],
      children: [
        { href: "/finance/projects", label: "Financial projects" },
        { href: "/finance/purchase-orders", label: "Internal POs" },
        { href: "/finance/expenses", label: "Expenses" },
        { href: "/finance/invoices", label: "Invoices & payments" },
        { href: "/finance/periods", label: "Periods" },
        { href: "/finance/settings", label: "Settings" },
      ],
    });
  const admin: NavItem[] = [];
  if (isCeo(actor)) {
    admin.push({ href: "/admin/users", label: "Users & permissions", icon: "shield", tone: "platform" });
    admin.push({ href: "/admin/switches", label: "Switches", icon: "toggle", tone: "platform" });
    admin.push({ href: "/admin/automations", label: "Automations", icon: "bot", tone: "platform" });
    admin.push({ href: "/admin/providers", label: "Providers", icon: "plug", tone: "platform" });
  }
  if (isCeo(actor) || can(actor, "platform.jobs.manage")) admin.push({ href: "/admin/jobs", label: "Integration jobs", icon: "activity", tone: "platform" });
  if (isCeo(actor) || can(actor, "platform.audit.read")) admin.push({ href: "/admin/audit", label: "Audit log", icon: "scroll", tone: "platform" });
  return { main: onlyImplemented(main), admin: onlyImplemented(admin) };
}

export function homePathFor(actor: Actor, nav: { main: NavItem[]; admin: NavItem[] }): string {
  if (actor.role === "FIELD") return "/field";
  const first = nav.main.find((n) => !n.disabled) ?? nav.main[0] ?? nav.admin[0];
  return first?.href ?? "/account";
}
