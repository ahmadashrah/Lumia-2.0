# Architecture & data ownership

## Shape
Modular monolith: one Next.js application + one PostgreSQL database + one background worker process (`npm run worker`) for integration jobs, reminders and outbound messages.

```
src/
  app/                    UI (server components) + server actions + route handlers. Never imports the DB.
    (app)/                authenticated desktop shell (sidebar, search)
    (app)/field/          field-employee mobile interface (also inside the shell, mobile-first)
    login/                sign-in, MFA, password change
    api/                  file download/upload, audit export, health
  components/             design system (ui.tsx server-safe; client/* interactive)
  lib/                    db client, money, errors, crypto, server session & action helpers
  modules/
    platform/             identity, sessions, permissions, switches, audit, project-reference registry,
                          file registry & storage, providers, automations register, integration jobs, messages
    ops/                  System A — owns ops_* tables
    crm/                  System B — owns crm_* tables
    tender/               System C — owns tdr_* tables
    finance/              System D — owns fin_* tables
    integration/          orchestrators (award handover, change orders) — call module interfaces only
    dashboard/            CEO Command Centre read models — call module interfaces only, owns no tables
scripts/                  worker, backup, restore
tests/                    vitest suites (unit + DB integration) incl. architecture fitness tests
```

## Data ownership
| Owner | Prefix | Authoritative records |
|---|---|---|
| Platform | `plat_` | users, sessions, grants, switches, audit, company project references + module mappings, stored file blobs, providers, automation register, integration jobs, outbound messages |
| A — Operations | `ops_` | projects, sites, assignments, documents & revisions, paint schedules, phases, photos, daily plans + acknowledgements, employee reports + revisions, scores, client report drafts/approvals/AI runs, received scope changes |
| B — CRM | `crm_` | companies, contacts, employment history, project-contact links, CRM documents (historical uploads), duplicates/merges, award registrations |
| C — Tender | `tdr_` | tenders, folders/documents/versions, estimates + revisions, reminders, awards, handover operations |
| D — Finance | `fin_` | financial projects, contract values & change orders, client POs, internal POs, budgets & revisions, expenses & allocations, supplier invoices, sales, client invoices, payments, holdbacks, periods |

Rules:
1. A module's code may only use Prisma delegates for its own prefix (`tests/architecture.test.ts`).
2. Another module is reached only through its `interface.ts`, which validates permitted fields and checks the integration switch (`assertIntegrationEnabled`). ESLint `no-restricted-imports` enforces this.
3. Records are referenced across modules by ID only (no foreign keys across prefixes), so modules stay independently switchable.
4. Exactly one editable authoritative copy per business record. Other modules display read-only projections fetched through interfaces.

## Request pipeline
`page/action` → `requireAuth()` (session validated against DB every request: revoked? expired? idle? user ACTIVE? company lockdown?) → `Actor` → module service:
`assertModuleEnabled` → permission check (+ project scope) → zod validation → `db.$transaction` (optimistic `version` checks where concurrent edits matter) → `recordAudit(tx, …)` in the same transaction.

## Integration jobs (Phase 6)
- `plat_integration_job`: kind, idempotency key (unique), correlation ID, automation key + version, payload (validated, permitted fields only), status `PENDING → RUNNING → SUCCEEDED | FAILED | SUSPENDED | CANCELLED`, bounded attempts with backoff.
- Jobs are created inside the business transaction (transactional outbox). Execution claims a job atomically (`PENDING → RUNNING` conditional update), so concurrent workers never run a job twice; jobs stuck in RUNNING for > 10 min return to PENDING.
- Handlers are registered by `src/modules/integration/handlers.ts` (the only place that combines module interfaces) and loaded lazily by the job runner. Each handler mirrors its outcome onto the owning business record (e.g. `tdr_handover_operation`, `fin_change_order`) through that module's interface.
- Before every execution the worker re-checks the automation gate. If blocked → `SUSPENDED` with reason. Suspended jobs are **not** replayed automatically after reactivation; an authorized user must resume them.
- Receivers are idempotent (unique source keys), so duplicate events never create duplicate records.

## Outbound messages
`plat_outbound_message` with statuses `QUEUED → SENDING → SENT | FAILED | UNCERTAIN`. A provider timeout after the request was sent yields `UNCERTAIN`; it is never retried automatically — an authorized user reconciles (confirm delivered / confirm not delivered → requeue).
Providers (`plat_provider`): Sandbox email/SMS, SMTP, Zoho Mail, Twilio; one active per channel; secret encrypted and write-only. `LUMIA_FORCE_SANDBOX_PROVIDERS=true` (or NODE_ENV=test) makes every send go to the sandbox adapter.

## Worker
`scripts/worker.ts` (`npm run worker`, `--once` for a single cycle; interval `LUMIA_WORKER_INTERVAL_SECONDS`, default 30). Each step reads the clock itself. Every automated item passes `checkAutomationGate` (emergency shutdown → automation switch → required modules) immediately before it runs.

## AI confinement (Phase 7)
The only AI capability is `src/modules/platform/providers/ai.ts` (the only importer of `@anthropic-ai/sdk`), called only by `src/modules/ops/client-reports.ts`; both rules are enforced by tests. Gates: emergency shutdown → `module.ops` → `ai.ops.report_writer` → active AI provider. Input is the stored source snapshot; output is schema-validated, fact-checked conventionally and stored as a DRAFT with an AI run record. Approval and sending are conventional code paths that need `ops.client_reports.send`.

## CEO Command Centre (Phase 7)
`/dashboard` → `modules/dashboard/service.ts` → each module's `getDashboardSummary()` + platform read helpers. Sections load independently; failures and switched-off modules render `<Unavailable/>`, never zeros. Nothing is stored.

## Security
- Server-side authorization on every action and page; 404 for unauthorized pages; DENIED audit rows.
- Passwords: Argon2id. Session tokens: 256-bit random, stored as HMAC-SHA256.
- Secrets (provider credentials, MFA seeds): AES-256-GCM with `LUMIA_MASTER_KEY`; never returned to the browser; `redactSecrets` applied to every audit payload.
- Files: magic-byte allowlist, size limit, sanitized names, server-generated keys, private storage (local dir 0700/0600 or private S3 with SSE), malware scan with quarantine, download only through authorized route handlers.
- Rate limiting in Postgres (works across instances). CSP, HSTS, frame-deny and nosniff headers.
- Concurrency: transactions; atomic sequence allocation; unique constraints for idempotency; `version` columns for optimistic locking.
- Rate limiting in Postgres also covers every server action, photo uploads, file downloads, audit exports and AI drafting (per user, `platform/ratelimit.ts` LIMITS; D-58).
- Startup configuration check (`src/lib/env.ts`, run by `src/instrumentation.ts` and the worker): production refuses missing/weak/reused/test keys; values are never logged.
- Health probe `GET /api/health` (database reachability only).
- Backups (Phase 8): `scripts/backup.sh` writes one AES-256 encrypted archive (pg_dump custom format + local file storage + manifest with checksums); `scripts/restore.sh` restores only into an empty database/directory and runs `scripts/verify-restore.ts` (migrations, audit row count, audit hash chain, append-only triggers, every file's SHA-256). Exercised on every test run (`tests/backup-restart.test.ts`).
- Mobile: tables scroll inside their own box under 768 px; cards never widen the page; the field interface is mobile-first (Pixel 7 / 390 px verified, Arabic RTL).
