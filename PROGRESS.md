# Progress

Current phase: **Phase 2 — OPS module** (next)

| Phase | Scope | Status |
|---|---|---|
| 1 | Repository audit, architecture, DB foundation, auth, permissions, audit | ✅ Complete |
| 2 | UI shell, OPS projects, scheduling, daily plans, employee reporting | ⏳ Next |
| 3 | CRM | Pending |
| 4 | Tender & Estimating | Pending |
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

## Outstanding / carried forward
- Global search page (`/search`) — Phase 3 (needs module data).
- Sidebar links to later-phase modules are visible but those routes arrive in their phases.
