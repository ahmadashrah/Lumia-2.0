# Progress

Current phase: **Phase 6 — Handovers, integrations, providers, reminders** (next)

| Phase | Scope | Status |
|---|---|---|
| 1 | Repository audit, architecture, DB foundation, auth, permissions, audit | ✅ Complete |
| 2 | UI shell, OPS projects, scheduling, daily plans, employee reporting | ✅ Complete |
| 3 | CRM | ✅ Complete |
| 4 | Tender & Estimating | ✅ Complete |
| 5 | Finance | ✅ Complete |
| 6 | Handovers, integrations, providers, reminders, recovery | ⏳ Next |
| 7 | AI report writer, CEO Command Centre, switches, emergency shutdown | Pending |
| 8 | Testing, mobile, hardening, backup restore, deployment docs | Pending |

## Phase 1 — completed
- Repository audit: repository was empty (no commits, no files). Greenfield TypeScript stack chosen (DECISIONS D-01).
- Prisma schema + migrations for platform: users, sessions, permission grants, switches, append-only audit log, company project registry + module mappings + sequences, stored files, rate limits, retention policies.
- DB triggers: audit log append-only (UPDATE/DELETE/TRUNCATE blocked); company project reference immutable and undeletable.
- Auth: Argon2id passwords, DB sessions (HMAC-hashed tokens), idle/absolute expiry, lockout, Postgres rate limiting, TOTP MFA (mandatory for privileged roles, replay-protected), forced password change, session revocation, suspension/termination, company-wide lockdown.
- Permissions: catalogue with role eligibility, deny-by-default, CEO implicit, optional role templates, DENIED auditing.
- Switch catalogue: 4 modules, 10 integrations, 8 automations (OFF), 1 AI (OFF), lockdown, global emergency shutdown; automation gate.
- Audit: hash chain, verification, search, CSV export (formula-injection safe), secret redaction.
- Files: magic-byte allowlist, private local/S3 storage, ClamAV hook, quarantine.
- UI: design tokens, component library, login/MFA/password pages, app shell (collapsible sidebar, search box, theme toggle), Users & permissions, Switches, Audit log, My account.
- Docs: CLAUDE, REQUIREMENTS, ARCHITECTURE, INTEGRATIONS, PERMISSIONS, FINANCIAL_RULES, DECISIONS, README.

## Phase 2 — completed
- OPS schema + migration `phase2_ops`: projects (OPS-#### code, status workflow, optimistic versioning), sites, members, CRM contact links, phases with manually entered progress + log, assignments (conflict detection, documented override), documents with revisions, paint schedule, photos (idempotent upload), daily plans (draft → published snapshots, versions, acknowledgements per version), employee reports with preserved revisions, scoreboard with reversals.
- Project scope: managers see only their projects unless granted `ops.projects.read_all`; out-of-scope access returns Not Found and is audited as DENIED.
- Manager UI: Operations overview (needs-attention: missing acknowledgements, missing reports, incomplete phases), Projects list/new/detail (overview, phases, documents, paint, photos, activity tabs), Schedule (day/week/month/timeline with overlap flags), Daily plans (editor, publish/revise with change note, acknowledgement tracker, version history), Employee reports (list/detail with revisions), Scoreboard.
- Field mobile UI (English + Arabic RTL): My Work Today home (project, site address, manager call button, plan + acknowledgement state, Upload Photos, Submit Daily Report, Drawings, Paint Colours, My Score, My Reports — each ≤ 2 taps), plan reading + acknowledgement, daily report form with on-device drafts and explicit offline queue, camera photo capture with device queue, drawings, paint colours, score history, own reports with revisions.
- Private file route `/api/files/[id]` with per-module access resolvers.

## Phase 3 — completed
- CRM schema + migration `phase3_crm`: companies (legal/operating names, type, phone, email, website, background, notes, custom fields, office/mailing/billing addresses), contacts (names, position, department, professional roles, multiple emails/phones with primary), employment history, append-only relationship history, documents stored once and linked to many profiles, merge records, duplicate dismissals.
- Duplicate detection (D-29) on create with a documented override; duplicate review page; authorized manual merge of companies and contacts (D-28); "not a duplicate" dismissals.
- Employer change closes the open employment record (kept forever) and opens a new one; former contacts remain visible on the old company.
- CRM interface (`src/modules/crm/interface.ts`): basic lookups with merge resolution, OPS/Tender pickers, project-contact validation (D-27), contact creation from Tender, CRM file access, global-search contribution.
- OPS ↔ CRM (A ↔ B): project client company and client PMs/superintendents linked through the interface; CRM profiles list OPS projects read-only; both sides show "unavailable" (not empty) when the other module or the integration is OFF.
- Global search page across OPS and CRM, scoped to each user's permissions.
- Forms now keep user input after server-side rejections (D-15).

## Phase 4 — completed
- Shared libraries: `src/lib/money.ts` (decimal.js, half-even rounding, strict parsing, per-currency sums, n/a on zero denominators) and `src/lib/zoned-time.ts` (wall-clock + IANA zone → exact instant; ambiguous/non-existent detection).
- Tender schema + migration `phase4_tender`: opportunities (projects that several contractors may invite us to), tenders (T-YYYY-NNNN, client company/estimator from CRM, internal estimator, invitation date, closing date/time/timezone, site visit, expected construction dates, scope, notes, status workflow with log, submitted price, awarded value), documents in 10 folders with version history, estimate revisions with lines, reminder rules and reminder jobs.
- Multiple contractors on one project: one tender each, with separate documents, estimates and pricing; possible duplicate projects and repeat invitations need a written reason (D-32).
- Estimating: labour / materials / equipment / subcontractor lines, overhead (% or fixed), markup, manual bid price, profit and margin; live preview; finalize stores server-computed totals; immutable final revisions; new revisions copy the latest (D-18). No AI.
- Status workflow: Invited → Estimating → Submitted → Lost / Declined / Cancelled → Archived; Won only through the award workflow (D-33).
- Deadline calendar (month agenda in each invitation's timezone), dashboard with overdue/countdown, reminder rules page; reminders recalculated and obsolete ones cancelled on every change (D-19). Sending stays OFF until Phase 6 worker + CEO switch.
- C → B: CRM company pages show the company's tenders read-only (unavailable when Tender or the integration is OFF). Global search includes tenders. Tender files are served through the private file route with Tender access rules.

## Phase 5 — completed
- Finance schema + migrations `phase5_finance` and `fin_ledger_append_only` (DB trigger blocks UPDATE/DELETE/TRUNCATE of `fin_expense_entry`).
- Financial projects (job number J-YYYY-NNNN, optional permanent company reference via the platform registry, client snapshot, contract currency/value locked on activation), client POs, supporting documents, financial closeout with blockers and notes.
- Budgets: original + revisions (copy latest, one draft, approval supersedes previous; no self-approval except CEO). Change orders (signed, approve/reject/void with reason).
- Internal POs (PO-YYYY-NNNN) with draft → pending → approved/rejected → closed/cancelled; CEO-configured approval limits per approver and currency; commitments = unspent part of approved POs; overruns shown separately.
- Expenses: supplier invoices, payroll journals, receipts, other; split allocations across projects (cost category, optional PO) and company overhead categories; live reconciliation; exact reconciliation required to post; duplicate detection (normalized number; similar date+total needs reason); posting into an append-only ledger; corrections by reversal; corrections chain.
- Periods: close/reopen (reason), history, rejected postings into closed periods, adjustments in reopened periods flagged in the audit log.
- Receivables: client invoices recorded from the accounting system, partial payments (over-application rejected), payment reversal, credit notes, holdback held/released, void (only without payments/credits), overdue flag.
- Calculations per FINANCIAL_RULES.md, decimal-exact, per currency, n/a on zero denominators, "projected" labelling; accounting revenue shown as unavailable.
- UI: Finance dashboard, projects list/new/workspace (summary, budget, POs, actual costs, change orders, invoices & payments, documents), internal POs, expenses list/new/detail, receivables, periods, settings (overhead categories, approval limits).
- D → B: CRM company "Invoices" tab (read-only; unavailable when Finance or the switch is OFF). Global search includes financial projects. Finance files served through the private file route with Finance access rules.

## Outstanding / carried forward
- Award workflow, handover, reminder sending worker and providers — Phase 6. Creating a CRM contact from the tender screen (interface exists; UI deferred to Phase 6 handover work).
- Client reports (AI writer) — Phase 7.
