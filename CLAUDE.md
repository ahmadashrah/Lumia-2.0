# LUMIA — permanent development rules

LUMIA is the internal construction management platform of Ashrah Painting Ltd. The CEO retains ultimate control.
Read PROGRESS.md first, then the doc relevant to your phase (ARCHITECTURE, INTEGRATIONS, PERMISSIONS, FINANCIAL_RULES, DECISIONS).

## Hard rules
- Four independent modules: `ops` (A), `crm` (B), `tender` (C), `finance` (D) + `platform`. Modular monolith — no microservices.
- **Data ownership by table prefix** (`plat_`, `ops_`, `crm_`, `tdr_`, `fin_`). Code in `src/modules/<m>/` touches only its own tables
  (enforced by `tests/architecture.test.ts`). Cross-module calls go only through `src/modules/<m>/interface.ts` (enforced by ESLint).
- `src/app/**` never imports `@/lib/db`. Pages/actions call module services with an `Actor` built from the verified session.
- Every service entry point: `assertModuleEnabled` → permission check (`can`/`requirePermission`) → zod validation → transaction → `recordAudit(tx, …)`.
- Deny by default. CEO holds everything implicitly; CEO-only operations use `requireCeo`.
- Every automation has its own switch (default OFF) and must pass `checkAutomationGate` (honours global emergency shutdown).
- AI exists ONLY where the CEO authorized it, each behind its own switch (default OFF) and with human review before anything is used or sent:
  OPS client-report writer (`ai.ops.report_writer`, `providers/ai.ts`); Materials & Submittals paint-schedule extraction (`ai.ops.colour_extraction`)
  and drawdown email wording (`ai.ops.drawdown_assistant`), both in `providers/ai-materials.ts`. `tests/client-reports.test.ts` pins these files and their callers.
  AI never approves, selects recipients, sends, orders, or changes manufacturer instructions.
- No invented business data, policies or financial figures. Unknown policies → restrictive configurable default + entry in DECISIONS.md.
- Money: `decimal.js` via `src/lib/money.ts`, `Decimal(18,2)` columns. Never use JS floats for money. Never sum across currencies.
- Audit log is append-only (DB trigger + hash chain). Never write code that updates/deletes `plat_audit_log`.
- Secrets: encrypted at rest with `encryptSecret`; never sent to the client or logged (`redactSecrets`).
- Never send real email/SMS in dev/test (`LUMIA_FORCE_SANDBOX_PROVIDERS=true`). Never run destructive DB commands against non-test DBs.
- Unavailable data is shown as unavailable (`<Unavailable/>`), never as zero.

## Employee portal (OPS amendment V2.1)
- Lives in `src/app/(portal)/field` and is part of OPS. It uses the same users, `ops.field.use`, project scope (`opsGuard`) and audit. Never add a separate employee store.
- Every portal string comes from `src/i18n/locales/<lang>.json`, and the keys must match across languages (a test checks this). Never machine-translate: content translations are entered by managers (`ops_translation`), and a missing one shows the original, marked.
- Employees see only their own records and assigned projects: never budgets, contracts, finance, estimating, CRM notes, others' points or admin controls. Phone numbers only with consent (`ops_contact_consent`).
- Messages are append-only (DB trigger). Portal messaging is internal only, with no AI replies or external channels.

## Commands
`npm run typecheck` · `npm run lint` · `npm test` (uses `.env.test` → `lumia_test`, non-destructive `migrate deploy`) · `npm run build` · `npm run worker`

## Workflow
Implement incrementally per phase, keep the app working, update PROGRESS.md / TEST_REPORT.md / DECISIONS.md at the end of each phase.
Record only actually executed test results.

## Materials & Submittals (OPS amendment 1)
- Lives in `src/modules/ops/{materials,paint-schedules,extraction,pdf-templates,suppliers,drawdowns}.ts` and `src/app/(app)/ops/materials`; tables are `ops_*`.
  Area switch `module.ops.materials`; tender documents only via `tender/interface` behind `integration.c_a.materials_documents` (no estimating data).
- Approved paint schedules and drawdown requests bind to fingerprints; any material change supersedes the approval. Never auto-modify the approved schedule.
- Supplier email goes only to configured contacts, after approval of the exact PDF, recipients and text, behind `integration.ops.supplier_email` (rechecked at every send attempt).
  Never bundle or imitate a Sherwin-Williams form: templates are uploaded by the company and their fields read from the PDF.
