# LUMIA — Approved functional requirements

Source: CEO master specification (Ashrah Painting Ltd.). This file is the condensed, numbered requirement register.
Status per requirement is tracked in PROGRESS.md. Nothing outside this register may be implemented.

## R0 — Non-negotiables
- R0.1 CEO retains ultimate control (permissions, switches, providers, approval limits, lockdown).
- R0.2 Each system has independent permissions, data ownership, configuration, audit records and ON/OFF control.
- R0.3 Systems communicate only through explicitly authorized interfaces (see INTEGRATIONS.md).
- R0.4 No autonomous AI agents. AI only for translating/rewriting client daily reports in OPS, and (OPS amendment 1) for proposing paint-schedule entries from selected documents and suggesting drawdown email wording, each OFF by default with human review.
- R0.5 Only explicitly authorized automations; each with independent ON/OFF switch; all new automations and AI OFF by default.
- R0.6 Never invent policies, financial or operational data. Never expose confidential data or credentials.
- R0.7 Every material action auditable.

## R1 — Platform
- R1.1 Single application, unified design, CEO administrative interface.
- R1.2 Centralized authentication; per-module permissions; deny by default; roles: CEO, Authorized executive, Manager, Finance, Estimating, C-Area, Field.
- R1.3 MFA for privileged accounts; session revocation; immediate company-wide suspension.
- R1.4 Immutable company project reference (AP-YYYY-NNNN) for awarded projects; independent module identifiers + mappings.
- R1.5 No unrestricted cross-module database access.

## R2 — System A Operations
- R2.1 Projects with multiple sites, addresses, instructions; client PMs/superintendents (via CRM); internal managers/employees.
- R2.2 Drawings/specifications with document revisions; paint schedules (product, colour code, finish, location).
- R2.3 Planned/actual dates; phases with manually entered completion %; project photographs.
- R2.4 Daily/weekly/monthly calendars and Gantt; planned vs actual duration, elapsed time.
- R2.5 Detect overlapping assignments and incomplete phases; documented authorized overrides. No AI scheduling.
- R2.6 Daily work plans (employees, tasks, areas, priorities, expected accomplishments, documents); publish; versioned.
- R2.7 Acknowledgement "I have read and understood this daily work plan." with identity, timestamp, plan version; revisions require re-acknowledgement; missing acknowledgements shown to management.
- R2.8 Employee reports: work completed, remaining, problems, notes, photos; multilingual; originals + revisions preserved; controlled offline drafts; pending vs submitted clearly distinguished.
- R2.9 Scoreboards: manual +/- points with reason, responsible user, timestamp, optional evidence; employees see own score; no AI/automatic penalties.
- R2.10 Client daily reports: AI (if ON) translates/rewrites selected text only → subject, body, clarifications; originals side by side; human approves exact email/recipients/attachments; any change invalidates approval; manual path when AI OFF.

## R2-P — Employee Portal (OPS amendment V2.1)
Part of OPS (System A): same accounts, permissions (`ops.field.use`), records and audit. There is no separate employee database.
- R2-P.1 English and Arabic with full right-to-left layout; chosen at first sign-in, changeable any time in Profile, stored on the user. Labels, errors and validation messages are in hand-maintained files (`src/i18n/locales/*.json`); more languages are added there. No AI translation.
- R2-P.2 Managers enter plan, scope, site-instruction and announcement translations by hand. A missing translation shows the original, marked as untranslated. A changed original removes its old translations. Employee reports keep their original language.
- R2-P.3 Home: name, date, assigned projects (a selector if several), address with an "Open directions" button, managers and superintendents, working hours (changes marked), plan status, points, unsent reports, announcements. With no work assigned, a contact-management option is shown. No financial or admin data.
- R2-P.4 Project info (read-only): site access, staff, scope, phases, own responsibilities, documents (current revision only), paint list, photos. No GPS.
- R2-P.5 Daily plan: tasks, areas, priorities, expected results, documents, special instructions, responsible manager, and two buttons: "I have read and understood the plan." / "قرأت وفهمت خطة العمل." and "I need clarification." / "أحتاج إلى توضيح.". A clarification is a message to management, not an acknowledgement. A revision needs a new acknowledgement.
- R2-P.6 Daily report: name, project and date filled in; work completed and remaining, problems, materials/equipment, comments, photos. Save draft → Preview → Submit. Status is Draft, Waiting to send, Failed or Received. "Received" is shown only after the server confirms. Offline drafts and queue; revisions keep the original.
- R2-P.7 Photos: camera or multiple selection, preview with descriptions, linked to a project or today's report, progress bar, retry without duplicates. Employees cannot delete photos; they request a correction through management. No facial recognition, AI or location tracking.
- R2-P.8 My points: total, earned, deducted, each entry's date, reason, issuer and project, plus "Ask about this". Own points only, read-only, no rankings.
- R2-P.9 Contacts and messages: project managers and superintendents (phone shown only with that person's consent), operations management, CEO-approved company contacts. Internal messages with topics, unread markers, append-only history. Human-written only; nothing leaves LUMIA.
- R2-P.10 Schedule: today and this week, read-only, with changes and cancellations marked. No payroll, time tracking or attendance.
- R2-P.11 Mobile first: bottom navigation (Home, Schedule, Reports, Points, Profile), large touch targets, light and dark modes, every button working.

## R2-M — Materials & Submittals (OPS amendment 1)
- R2-M.1 Company-wide material library (any manufacturer): manufacturer, product name and code, category, description, finishes, notes, project associations. Add, edit (versioned), archive and restore; search and filter; CSV bulk import. Fully usable with AI OFF.
- R2-M.2 Data sheets (TDS, SDS, application/installation instructions, certifications, submittals): multi-file and bulk upload, preview, download; replacing a sheet adds a revision and keeps every earlier one (append-only). Manufacturer content is never altered or generated by AI.
- R2-M.3 Materials are associated with projects without copying files. Employees see and download only the current revision of active documents for materials on their own projects (portal page "Product data sheets"); they cannot modify the library.
- R2-M.4 Paint schedule sources are explicitly selected: OPS project documents, or (switch `integration.c_a.materials_documents`, OFF) drawings, specifications and addendums of the tender awarded to the same company project. No estimating, pricing, labour or margin data.
- R2-M.5 AI extraction (switch `ai.ops.colour_extraction`, OFF) runs only on request, on the selected document versions; proposals carry source, page, section, revision and excerpt; documents are untrusted data; no invented values or assumed Sherwin-Williams equivalents. Results are proposals awaiting review.
- R2-M.6 Review: accept, correct, reject, add manually, resolve conflicts, mark drawdowns; flags for missing data, conflicts, outdated sources, unverified equivalents and substitutions. The AI original and every correction are kept. Approval covers exact entries and source versions; any material change or newer source revision supersedes it.
- R2-M.7 Supplier PDF templates are uploaded by the CEO or an authorized manager; fields are read from the PDF (fillable) or placed by coordinates (non-fillable); only existing fields are filled; undeterminable values are asked of a person. The original is never modified; each request gets its own PDF. No template is bundled.
- R2-M.8 Drawdown requests: built from approved colours; PDF generated or uploaded; email to configured supplier representatives only; approval of the exact PDF, recipients and text; explicit send behind `integration.ops.supplier_email` (OFF); no duplicates; uncertain outcomes need reconciliation; "sent outside LUMIA" can be recorded. No orders or purchasing commitments.
- R2-M.9 Register with manual statuses (Draft … Cancelled), attachments (photos, supplier confirmations, sample documents, client approvals), notes and full append-only history. Nothing is marked received or approved automatically.

## R3 — System B CRM
- R3.1 Companies: legal/operating names, office/mailing/billing addresses, phone, email, website, background, relationship history, notes, custom fields, contacts, projects, documents.
- R3.2 Contacts: name, employer, position, department, emails/phones, professional roles, projects, notes, employment & relationship history; contact roles PM/superintendent/estimator/executive/property manager/AP.
- R3.3 Many PMs/superintendents per project, many projects per contact; validate company associations; preserve history on employer change.
- R3.4 Duplicate detection + authorized manual merge.
- R3.5 Display authoritative estimates/awards (C) and invoice references (D) read-only; historical uploads clearly marked non-authoritative; documents stored once, linked to many profiles.
- R3.6 CRM never generates estimates, invoices, payments or financial transactions. No AI.

## R4 — System C Tender & Estimating
- R4.1 Tender workspace per invitation with unique ID and all listed fields; closing date + exact time + timezone.
- R4.2 Folders: invitations, drawings, specifications, addendums, takeoffs, estimates, submitted pricing, correspondence, purchase orders, handover; bulk upload, preview, version history, private storage.
- R4.3 Multiple contractor invitations for the same opportunity, kept separate.
- R4.4 Manual estimating (labour, materials, equipment, subcontractors, overhead, markup, margin, bid price), revisions, uploaded estimate documents; conventional calculations; no AI takeoff/pricing/auto-submission.
- R4.5 Calendar: deadlines, countdowns, estimators, site visits, overdue; configurable internal email/SMS reminders; recalculation on deadline change; cancellation on terminal statuses.
- R4.6 Award workflow (7 steps) with duplicate/overlap checks, permanent reference, tracked handover operations, departmental receipt acknowledgements, partial-failure handling, cancelled-award history preserved. OPS project starts Pending Setup; no auto staffing/budgets/scheduling.

## R5 — System D Finance
- R5.1 Financial profile per awarded project (fields as specified).
- R5.2 Client POs vs internal POs vs internal job numbers; multiple internal POs; approval limits (CEO-only until delegated); POs are commitments.
- R5.3 Expenses reduce remaining commitments without double counting; no negative remaining commitment; overruns shown separately.
- R5.4 Budgets by category with original + revisions preserved.
- R5.5 Supplier invoice allocation across projects/overhead, reconciling to invoice total; duplicate invoice detection; corrections via revisions/reversals.
- R5.6 Calculations per FINANCIAL_RULES.md; decimal-safe; zero denominators; credits; taxes; multi-currency without implicit conversion.
- R5.7 Sales (awarded + change orders), invoices, due dates, partial payments, credits, balances, holdbacks; booked/invoiced/revenue/payments separate.
- R5.8 Monthly periods, authorized closure, controlled historical adjustments; overhead separate; authorized closeout.
- R5.9 No auto invoicing/purchasing/payments; no bank/QuickBooks/payroll connection. No AI.

## R6 — Integrations, providers, automations — see INTEGRATIONS.md
## R7 — CEO Command Centre (summaries, health, switches, emergency shutdown, audit search/export)
## R8 — Design & UX (identity colours, light/dark, desktop + field mobile, Arabic RTL, every control functional)
## R9 — Security & auditability (see ARCHITECTURE.md §Security)
## R10 — Mandatory test scenarios (see TEST_REPORT.md)
