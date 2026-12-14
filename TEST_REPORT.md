# Test report

Only executed results are recorded. Environment: Node 22.23, PostgreSQL 16.15 (local), Chromium (Playwright) for E2E smoke.

## Phase 1 — 2026-12-14
Commands: `npx vitest run` (twice consecutively, to prove repeatability without DB reset), `npx tsc --noEmit`, `npx eslint .`, `npx next build`, `node e2e/smoke-phase1.mjs`.

| Suite | Result |
|---|---|
| tests/platform.auth.test.ts (11) | ✅ pass |
| tests/platform.audit.test.ts (4) | ✅ pass |
| tests/platform.core.test.ts (10) | ✅ pass |
| tests/architecture.test.ts (9) | ✅ pass |
| **Total** | **35 / 35 passed (2 consecutive runs)** |
| Typecheck | ✅ 0 errors |
| Lint | ✅ 0 errors, 0 warnings |
| Production build | ✅ success |
| E2E smoke (CEO sign-in → MFA enrollment with real TOTP → users, switches, audit, account pages) | ✅ pages render; only console errors were 404 prefetches of later-phase routes |

Mandatory scenarios covered so far: terminated employees & revoked sessions ✅, unauthorized access (DENIED audited) ✅, company lockdown ✅, MFA replay ✅, rate limiting ✅, audit immutability + tamper detection ✅, immutable project references + concurrent allocation ✅, unavailable/disabled modules independence ✅, emergency shutdown gate ✅.

### Defects found and fixed in Phase 1
1. Registry: mapping a module record already linked to a *different* company project surfaced a raw unique-constraint error → now a clear conflict error (test added).
2. Test suite assumed a fresh DB → made repeatable (unique data, randomized IPs) after Prisma correctly refused an AI-initiated `migrate reset`.
3. Sidebar called setState inside an effect (lint) → replaced with render-time state adjustment.
4. MFA setup page regenerated the pending secret on every render → now reuses the pending secret.
