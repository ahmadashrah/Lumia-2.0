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

## Phase 2 — 2026-12-14
Commands: `npx vitest run`, `npx tsc --noEmit`, `npx eslint .`, `npx next build`, `npx tsx --env-file=.env e2e/fixture-phase2.ts` (labelled sample data, local dev DB only), `node e2e/smoke-phase2-field.mjs` (Pixel 7 emulation, English and Arabic users), `SMOKE_PATHS=… node e2e/smoke-phase1.mjs` (16 OPS manager pages as CEO).

| Suite | Result |
|---|---|
| tests/ops.test.ts (16) | ✅ pass |
| Phase 1 suites (35) | ✅ pass |
| **Total** | **51 / 51 passed** |
| Typecheck / Lint | ✅ 0 errors, 0 warnings |
| Production build | ✅ success, no warnings |
| E2E field smoke — English (LTR) | ✅ 9/9 checks: forced password change → /field; plan acknowledged; offline submission shown as "NOT sent yet"; queue persisted across reload; after reconnect server-confirmed receipt shown; exactly one report stored (no duplicate); paint colours; field user gets 404 on /ops/projects |
| E2E field smoke — Arabic (RTL) | ✅ same 9/9 checks with `dir=rtl` |
| E2E OPS manager pages (16 routes) | ✅ all render, 0 console errors |

Mandatory scenarios covered in Phase 2: unauthorized project access ✅, terminated employee loses OPS access immediately ✅, revised plans require re-acknowledgement of the new version ✅, conflicting assignments require documented override ✅, offline reports (device queue, idempotent resubmission) ✅ (E2E), duplicate photo uploads (idempotency key) ✅, unavailable module (OPS switched OFF) ✅. Failed photo uploads: queue keeps the photo with status "Failed" and retry — exercised via code path in E2E offline run only for reports; a dedicated photo-failure E2E is scheduled for Phase 8.

### Defects found and fixed in Phase 2
1. Assignment conflicts were rejected without saying which assignment overlapped → conflict details now returned in the override-reason field error.
2. Sidebar and header linked to routes from later phases (404s in console) → navigation limited to implemented routes (D-13).
3. Arabic home screen reordered Latin addresses (bidi) → user-entered text isolated with `dir="auto"`.
4. Plan version history showed the publisher as "Unknown" → publisher included in the user lookup.
5. Turbopack file-tracing warning from storage path resolution → paths marked as runtime-only.

