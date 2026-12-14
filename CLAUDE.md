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
- AI exists ONLY in the OPS client-report writer, behind `ai.ops.report_writer` (default OFF), with human approval before sending.
- No invented business data, policies or financial figures. Unknown policies → restrictive configurable default + entry in DECISIONS.md.
- Money: `decimal.js` via `src/lib/money.ts`, `Decimal(18,2)` columns. Never use JS floats for money. Never sum across currencies.
- Audit log is append-only (DB trigger + hash chain). Never write code that updates/deletes `plat_audit_log`.
- Secrets: encrypted at rest with `encryptSecret`; never sent to the client or logged (`redactSecrets`).
- Never send real email/SMS in dev/test (`LUMIA_FORCE_SANDBOX_PROVIDERS=true`). Never run destructive DB commands against non-test DBs.
- Unavailable data is shown as unavailable (`<Unavailable/>`), never as zero.

## Commands
`npm run typecheck` · `npm run lint` · `npm test` (uses `.env.test` → `lumia_test`, non-destructive `migrate deploy`) · `npm run build` · `npm run worker`

## Workflow
Implement incrementally per phase, keep the app working, update PROGRESS.md / TEST_REPORT.md / DECISIONS.md at the end of each phase.
Record only actually executed test results.
