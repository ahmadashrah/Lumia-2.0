# Progress

Current phase: **All 8 phases, the Employee Portal and Materials & Submittals complete; Safety Hub next.** Remaining items need external credentials or CEO decisions (see below).

| Phase | Scope | Status |
|---|---|---|
| 1 | Repository audit, architecture, DB foundation, auth, permissions, audit | ✅ Complete |
| 2 | UI shell, OPS projects, scheduling, daily plans, employee reporting | ✅ Complete |
| 3 | CRM | ✅ Complete |
| 4 | Tender & Estimating | ✅ Complete |
| 5 | Finance | ✅ Complete |
| 6 | Handovers, integrations, providers, reminders, recovery | ✅ Complete |
| 7 | AI report writer, CEO Command Centre, switches, emergency shutdown | ✅ Complete |
| 8 | Testing, mobile, hardening, backup restore, deployment docs | ✅ Complete |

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

## Phase 6 — completed
- Schema + migrations `phase6_handover` (with a partial unique index: one active award per tender) and `tdr_reminder_queued`: integration jobs + events, outbound messages, providers, automation settings, awards, award documents, handover operations, CRM award registrations, change-order transfer state, OPS scope-change references.
- Platform: job runner (idempotent enqueue in the business transaction, atomic claim, gate re-check, suspend/fail/retry with bounded backoff, resume/retry/cancel with audit), outbound messages (sandbox/SMTP/Zoho/Twilio adapters, SENT/REJECTED/UNCERTAIN, reconciliation), providers (CEO-only, encrypted write-only secrets, connection test, one active per channel), automation register with versions, CEO-configured recipients, background worker (`npm run worker`).
- Award workflow (Tender → Awards & handovers): documents, details, document selection + optional association with an existing OPS project, duplicate/overlap check with written override, explicit confirmation → permanent reference, tender Won, five tracked handover operations (automated when ON, manual otherwise, any order, idempotent receivers), award cancellation with history.
- Receivers: OPS project + site in Pending Setup and document transfer; CRM award registration; Finance project in Setup with client PO and award snapshot; designated-personnel notifications. Receipt acknowledgement on OPS project, Finance project and CRM company screens.
- D → A: approved change-order scope sent to Operations (automation or manual button), amounts never transferred; OPS acknowledges.
- Reminder sending: due reminders become outbound messages (gate, stale > 6 h skipped, inactive recipients failed); delivery status mirrored on the reminder.
- Admin: Integration jobs (+ detail, resume/retry/cancel, process queue now), Outbound messages (reconcile/retry/resume/cancel), Providers, Automation register (switch state, version, history, recipients).

## Phase 7 — completed
- Schema + migration `phase7_client_reports`: client reports (`ops_client_report`) with a source snapshot, draft, clarifications, recipients, photos, approval fingerprint and delivery state; AI run records (`ops_client_report_ai_run`); attachments on outbound messages.
- OPS client reports (Operations → Client reports, also from a project's header). The preparer picks employee-report sections and client-approved photos for a date, then chooses one of two actions:
  - Prepare manually.
  - Draft with AI. This is disabled, with the reason shown, unless the AI switch is ON, there is no emergency shutdown and an AI provider is active.
- The report page shows the original text beside the editable draft, plus the clarifications, the fact check and the AI run history. Rewrite with AI is available on drafts.
- Approve: the exact email with recipients and attachments. Any edit clears the approval. Send checks the fingerprint, then the outcome is mirrored: sent, not delivered, or uncertain. Uncertain deliveries are reconciled by the CEO and never resent blindly. Cancel requires a reason.
- The restricted AI writer (`src/modules/platform/providers/ai.ts`) is the only AI in LUMIA. It sits behind `ai.ops.report_writer` (default OFF) and the module and shutdown gates, uses a versioned prompt with injection-resistant data delimiting and schema-validated output, and handles refusals and invalid output. It has no access to recipients, attachments or sending.
- AI providers (CEO): Sandbox AI (simulation modes) and Anthropic (model + encrypted API key, connection test).
- CEO Command Centre (`/dashboard`), with each module's summary read through its interface (`getDashboardSummary`). It covers:
  - Operations: active projects and progress, staffing conflicts and missing reports today, client-report counts.
  - CRM: client and contact summaries.
  - Tenders: deadlines, pending awards and handovers.
  - Finance: booked sales, invoiced, payments and outstanding per currency, pending approvals, overruns and profitability.
  - Administration: provider health, jobs, messages and recent automated runs, switch states, users, and links to users/permissions and the audit search/export.
  - An emergency stop / lift control.
- A module, or the summaries switch, that is OFF shows as "Unavailable" and the other sections are unaffected.

## Phase 8 — completed
- Encrypted backups: `scripts/backup.sh` (pg_dump custom format plus local file storage, inner SHA256SUMS and a manifest, AES-256 with PBKDF2 from a passphrase file, outer `.sha256`).
- Restoration: `scripts/restore.sh`. It only restores into an empty database and an empty storage folder (never overwrites), checks both checksums, then runs `scripts/verify-restore.ts`, which checks:
  - migrations match the backup;
  - the audit row count matches and the audit hash chain is intact;
  - the append-only and immutability triggers are present and enabled;
  - every stored file matches its hash.
- Restart safety tests: a job stuck RUNNING after a crash is recovered and not run twice; a message stuck SENDING becomes UNCERTAIN and is never resent.
- Hardening:
  - Usage limits per user: server actions, photo uploads, file downloads, audit exports, and AI drafting (per user and company-wide).
  - Production startup check of the configuration (web and worker); it never prints values.
  - `/api/health` answers `{status:"ok"}` or 503 and reveals nothing else.
  - A source scan for unsafe HTML, secret logging and audit-log mutation.
- Defect fixed: AI drafting now also requires the catalogued `ops.ai.use` permission (D-53).
- Mobile: all 39 manager/CEO pages fit a 390 px phone (wide tables scroll inside their card); field flows were checked in English and Arabic (RTL).
- Carried-forward feature done: create a CRM contact from the tender screen. It needs `crm.edit` and the `integration.b_c.contact_create` switch, and the new contact becomes the client estimator.
- Docs:
  - README: installation, configuration, startup, testing, deployment, backups and restoration, operating the service.
  - ARCHITECTURE, PERMISSIONS, INTEGRATIONS updated; DECISIONS D-58 to D-61 added.

## Employee Portal (OPS amendment V2.1) — completed 2026-12-15
Built inside OPS, reusing its accounts, permissions, records and audit. Migration `20261215090000_employee_portal`.
1. **Navigation, sign-in and languages:**
   - mobile portal shell with a bottom navigation;
   - English and Arabic locale files with full RTL;
   - language chosen at first sign-in, changeable in Profile and stored on the user;
   - translated error and validation messages;
   - in-portal password change.
2. **Home, project, scope, schedule, plans:**
   - home with a project selector, address and directions, staff, working hours with change marks, plan status, points, unsent reports and announcements;
   - read-only project information (current document revisions only);
   - today/week schedule;
   - plan with responsible manager, acknowledgement and "I need clarification";
   - manager-entered translations (plans, scope, site instructions, announcements), marked when missing and removed when the original changes;
   - superintendent role and working hours on assignments.
3. **Reports, photos, offline:**
   - report form with a materials field, Save draft, Preview and Submit;
   - Draft / Waiting to send / Failed / Received status, where "Received" needs server confirmation;
   - offline queue revalidated by the server;
   - photo preview with descriptions, per-photo progress, link to today's report, idempotent retry;
   - "My photos" with a correction request.
4. **Points, messages, contacts, notifications:**
   - My points (total, earned, deducted, issuer, project, corrections, "Ask about this");
   - contacts (project managers and superintendents, phone only with consent; operations management; CEO-approved company contacts);
   - employee messages with topics, unread markers and append-only history;
   - staff inbox `/ops/messages` with replies and closing;
   - announcements `/ops/announcements`;
   - CEO page `/ops/portal-contacts`;
   - phone-sharing setting on My account;
   - unread badges.
5. **Testing:**
   - `tests/portal.test.ts` (19 acceptance tests);
   - E2E `e2e/smoke-portal.mjs` (English and Arabic on a Pixel 7, offline sync, manager reply);
   - axe accessibility check `e2e/a11y-portal.mjs`;
   - regressions re-run;
   - defects fixed: an offline report was shown as "Failed" instead of "Waiting to send"; low contrast on the project code and success buttons; mixed English/Arabic ordering in the plan header.

## Materials & Submittals (OPS amendment 1) — completed 2026-12-16
Migrations `20261216090000_materials_submittals`, `20261216090100_message_integration_gate`. Operations → Materials & Submittals.
1. **Material library:** manufacturers, materials (versioned edits, archive/restore), data sheets with append-only revisions, multi-file, bulk and CSV upload, search and filters, project associations, portal page "Product data sheets" (en/ar).
2. **Sources and schedules:** explicit selection of OPS documents or (switch, OFF) awarded-tender drawings, specifications and addendums; outdated-revision detection; manual entries; review screen side by side with the source; flags; fingerprinted approval with automatic supersession.
3. **AI extraction (OFF):** on request only, against the exact selected versions; proposals with sources and excerpts; AI originals and corrections kept; run log with provider, model and prompt version.
4. **PDF templates:** upload of the official form; fields read from the PDF; mapping editor (fillable fields or coordinates for flat forms); separate filled copy per request; pending state when no form exists.
5. **Drawdowns:** request from approved colours; generate or upload the PDF; email to configured supplier representatives (AI wording optional, OFF); approve exact content; explicit send through the gated provider; duplicate prevention; failed/uncertain handling; sent outside LUMIA; manual statuses, attachments, notes and history.
6. **Testing:** `tests/materials.test.ts` (22 acceptance tests), AI-confinement architecture test updated, browser smoke of all 15 new pages.

## Safety Hub (amendment 2) — completed 2026-12-16
Migrations `20261216120000_safety_hub`, `20261216120100_safety_project_item_file`. Module `src/modules/safety`; staff tab **Safety Hub** (amber); portal **Safety** (en/ar).
1. **Library and forms:**
   - library: free categories; upload, revise, approve (not by the uploader), supersede, archive and preview; emergency access while the module is OFF;
   - forms: fillable-PDF and digital templates, completed records with attachments, and password-confirmed signatures preserved with a content hash;
   - confidential records sit behind their own permission.
2. **Training, tests and certifications:**
   - courses with versions, current-revision reading, media, translations, and assignment by employee, role, project or activity;
   - MC/TF/written/photo tests: automatic objective grading, human grading of written answers, attempt limits, retraining after a procedure change; signed completion that is "not an external certification", with no points;
   - certification register with verification (not by the holder), missing/expired/expiring views, and internal reminder rules (OFF).
3. **Hazard register:** manual statuses, corrective actions, verification by a different person, recurrence links, append-only events. Portal hazard reporting with immediate-attention flag, photos, no-blame note and an emergency stop-work banner.
4. **Project safety and connections:**
   - per-project workspace and versioned package PDF with approval;
   - recipients from CRM client or project contacts (OFF), approved email send (OFF), manual tender document retrieval (OFF);
   - non-executable automated award handover.
5. **AI Safety Assistant (OFF):** on request only, over current approved revisions, with validated citations, run log and human review (accept/reject).
6. **UI and testing:**
   - 11 staff tabs (19 pages) and 6 portal pages in en/ar;
   - `tests/safety.test.ts` (14 scenario tests); AI-confinement test updated;
   - browser smoke of every page.

## Outstanding / carried forward
- Safety Hub:
  - real package email needs email credentials (D-49) and the CEO switching `integration.safety.crm_contacts` and `integration.safety.external_email` ON;
  - the AI assistant was tested with the Sandbox AI only (D-55);
  - no reminder rules, categories or courses are preconfigured (D-88): the company must enter its own manuals, forms and renewal periods;
  - the Arabic UI text was written by the developer and needs review by a native speaker;
  - videos over 50 MB are not supported (D-86).
- Materials & Submittals:
  - the official Sherwin-Williams form must be uploaded and mapped by the company (D-81);
  - real supplier email needs real email credentials (D-49) and the CEO switching `integration.ops.supplier_email` ON;
  - AI extraction quality on real drawings is untested (only the Sandbox AI was used; no API key, D-55);
  - Arabic UI text for the data-sheets page was written by the developer, not reviewed by a native speaker.
- Employee portal:
  - no push, email or SMS notifications (in-app only, D-68);
  - no UI for the CEO to set another person's phone-sharing consent (D-66);
  - plan photos are not modelled (D-71);
  - Arabic translations of the UI were written by the developer, not reviewed by a native speaker; a company review is recommended before rollout.
- Real email/SMS credentials (DECISIONS D-49).
- A real Anthropic API key for the AI writer (DECISIONS D-55); until then only the Sandbox AI is usable.
- Backup schedule, retention and off-site copy location are CEO/IT decisions (D-61); S3 file storage must be backed up with the bucket's own versioning or replication.
- `npm audit` reports 4 high advisories in the Prisma CLI's build-time dependencies (D-59); fix requires the Prisma 7 upgrade.
- Public deployment has not been done (not authorized); the README has the steps.
