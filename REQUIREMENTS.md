# LUMIA — Approved functional requirements

Source: CEO master specification (Ashrah Painting Ltd.). This file is the condensed, numbered requirement register.
Status per requirement is tracked in PROGRESS.md. Nothing outside this register may be implemented.

## R0 — Non-negotiables
- R0.1 CEO retains ultimate control (permissions, switches, providers, approval limits, lockdown).
- R0.2 Each system has independent permissions, data ownership, configuration, audit records and ON/OFF control.
- R0.3 Systems communicate only through explicitly authorized interfaces (see INTEGRATIONS.md).
- R0.4 No autonomous AI agents. AI only for translating/rewriting client daily reports in OPS.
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
