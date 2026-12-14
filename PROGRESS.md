# Progress

Current phase: **Phase 4 — Tender & Estimating** (next)

| Phase | Scope | Status |
|---|---|---|
| 1 | Repository audit, architecture, DB foundation, auth, permissions, audit | ✅ Complete |
| 2 | UI shell, OPS projects, scheduling, daily plans, employee reporting | ✅ Complete |
| 3 | CRM | ✅ Complete |
| 4 | Tender & Estimating | ⏳ Next |
| 5 | Finance | Pending |
| 6 | Handovers, integrations, providers, reminders, recovery | Pending |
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

## Outstanding / carried forward
- CRM display of authoritative tender/estimate/award records (C → B) and invoice references (D → B) — added with Phases 4–6 when those modules exist.
- Client reports (AI writer) — Phase 7.
