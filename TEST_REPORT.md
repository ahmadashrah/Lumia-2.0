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

## Phase 3 — 2026-12-14
Commands: `npx vitest run` (twice consecutively), `npx tsc --noEmit`, `npx eslint .`, `npx next build`, `node e2e/smoke-phase3-crm.mjs` (desktop, CEO), regression `node e2e/smoke-phase2-field.mjs` on a fresh fixture.

| Suite | Result |
|---|---|
| tests/crm.test.ts (12) | ✅ pass |
| Earlier suites (51) | ✅ pass |
| **Total** | **63 / 63 passed (2 consecutive runs)** |
| Typecheck / Lint / Build | ✅ clean |
| E2E CRM smoke | ✅ 9/9: company created; duplicate warning shown and the typed input kept; override with reason; contact with employer; client + PM linked on an OPS project through the CRM picker; contact profile lists the OPS project; merged record redirects to the survivor; global search finds the contact; 0 console errors |
| E2E field regression (Phase 2) | ✅ 9/9 |

Mandatory scenarios covered in Phase 3: duplicate clients ✅ (name variants, phone formats, company domains; free mail domains ignored), duplicate contacts ✅ (email, phone, order-insensitive name), unavailable modules ✅ (CRM OFF → CRM blocked, OPS keeps working and shows contacts as unavailable; A↔B integration OFF → links retained but unavailable), unauthorized access ✅ (DENIED audited), changed employer history preserved ✅, merge keeps references from OPS valid ✅.

### Defects found and fixed in Phase 3
1. Forms lost all typed input when the server rejected a submission (React's automatic form reset) — fixed in `ActionForm` (D-15).
2. Error lists showed raw field keys (e.g. `duplicateOverrideReason`) — keys are now humanized.
3. Test data used fixed phone numbers, so a second test run found duplicates from the first — tests now generate unique numbers (suite verified on two consecutive runs).

## Phase 4 — 2026-12-14
Commands: `npx vitest run` (twice consecutively), `npx tsc --noEmit`, `npx eslint .`, `npx next build`, `node e2e/smoke-phase4-tender.mjs` (desktop, CEO), regression `node e2e/smoke-phase3-crm.mjs`.

| Suite | Result |
|---|---|
| tests/tender.test.ts (8) | ✅ pass |
| tests/lib.money-time.test.ts (9) | ✅ pass |
| Earlier suites (63) | ✅ pass |
| **Total** | **80 / 80 passed (2 consecutive runs)** |
| Typecheck / Lint / Build | ✅ clean |
| E2E Tender smoke | ✅ 15/15: ambiguous DST closing time rejected with explanation and input kept; tender created after explicit choice; re-saving keeps the choice; bulk upload + same-name re-upload creates version 2; live estimate calc (500 / 550 / 660); finalize stores server totals; submission records the price; second contractor on the same project; project page lists both; calendar; reminder rule; CRM company "Tenders" tab; global search; 0 console errors |
| E2E CRM regression (Phase 3) | ✅ 9/9 |

Mandatory scenarios covered in Phase 4: multiple contractors bidding on one project ✅, changed tender deadlines ✅ (obsolete reminders cancelled with reason, new ones scheduled, no churn when unchanged), ambiguous / non-existent / invalid timezone values ✅, reminders cancelled for declined tenders and never scheduled in the past ✅, zero-value calculations ✅ (margin n/a), unauthorized access ✅ (DENIED audited), unavailable modules ✅ (Tender OFF; CRM lookup OFF; C → B OFF shows unavailable), concurrent edits ✅ (optimistic versions on tenders and estimates).

### Defects found and fixed in Phase 4
1. Reminder recalculation read the platform user table directly, violating module data ownership (caught by the architecture test) — now uses the platform users service.
2. Editing a tender whose closing time is ambiguous would have been rejected because the form did not remember which occurrence was chosen — the edit form now pre-selects it (unit + E2E test).
3. Test data used a fixed site address, so a second run matched the first run's project as a possible duplicate — tests now use unique addresses.
4. The CRM E2E smoke failed on re-runs because the sample project already had a client selected — the script now clears an existing selection first.


## Phase 5 — 2026-12-14
Commands: `npx vitest run` (three consecutive runs after flaky-test fixes, plus a final run), `npx tsc --noEmit`, `npx eslint .`, `npx next build`, `node e2e/smoke-phase5-finance.mjs` (desktop, CEO).

| Suite | Result |
|---|---|
| tests/finance.test.ts (12) | ✅ pass |
| Earlier suites (80) | ✅ pass |
| **Total** | **92 / 92 passed** |
| Typecheck / Lint / Build | ✅ clean |
| E2E Finance smoke | ✅ 24/24: overhead category; project with generated job number; activation locks contract; budget editor live total + approval; internal PO submit/approve; split expense with live reconciliation; posting; PO overrun flagged; normalized duplicate invoice number rejected with input kept; change order raises revised contract to 105,000; invoice + payment (balance 32,500) + over-payment rejected; receivables list; reversal entries; actual costs net to zero; period close/reopen with reason; CRM "Invoices" tab; global search; dashboard; 0 console errors |

Mandatory scenarios covered in Phase 5: duplicate supplier invoices ✅, split allocations across projects and overhead ✅, currency mixing rejected ✅, PO commitments/overruns without double counting ✅, reversals with append-only ledger (DB trigger verified) ✅, closed/reopened periods ✅, partial payments, credits, holdback, over-application ✅, zero-value calculations (n/a) ✅, closeout blockers ✅, unauthorized access and module OFF ✅, concurrent edits (optimistic versions) ✅.

### Defects found and fixed in Phase 5
1. Reason checks built with zod reported a type error instead of "a reason is required" when the reason was missing — replaced with a shared `requireReason` helper.
2. Two intermittent test failures: an audit lookup could pick up a DENIED entry (now filtered by result), and the platform auth test could hit the per-email rate limit on repeated runs (now uses a unique email).
3. Leaving an expense's Tax field empty made the server reject the document ("enter an amount") — the editor now sends 0 for an empty tax (found by E2E).
4. Field error lists repeated the field name ("Tax: Tax: …") — the prefix is omitted when the message already names the field.
5. A zero "approved deductions" figure was shown in red (negative zero) — now displayed unsigned.

## Phase 6 — 2026-12-14
Commands: `npx vitest run`, `npx tsc --noEmit`, `npx eslint src scripts`, `npx next build`, `npm run worker -- --once`, `npx tsx --env-file=.env e2e/fixture-phase6.ts` then `node e2e/smoke-phase6-handover.mjs` (desktop, CEO).

| Suite | Result |
|---|---|
| tests/handover.test.ts (10) | ✅ pass |
| Earlier suites (92) | ✅ pass |
| **Total** | **102 / 102 passed** |
| Typecheck / Lint / Build | ✅ clean |
| Worker single cycle (`--once`) | ✅ runs and reports an empty cycle |
| E2E handover smoke | ✅ 38/38: sandbox notice; sandbox provider created + activated; SMTP without host/password rejected; automation register; notification recipients; award started from a Submitted tender; readiness blocks confirmation; client PO upload; 2 documents selectable; duplicate check; confirmation without the explicit checkbox rejected; reference AP-2026-0003; automations OFF → 5 operations waiting; each run manually, Finance first, all delivered; OPS project with reference in Pending Setup, receipts shown and acknowledged, drawing transferred; Finance project with reference, value 98,500.50, award snapshot and client PO; CRM award registration; awards list; manual jobs + job detail; notification email recorded as SENT through the sandbox; tender links to the award; 5 new pages render; 0 console errors |

Mandatory scenarios covered by tests/handover.test.ts: missing award documents ✅; unauthorized award ✅; full handover with automations ON executed exactly once (duplicate event replay creates nothing) ✅; no assignments or budgets created ✅; manual partial handover in any order with automations OFF ✅; integration OFF refuses the manual run ✅; jobs suspended by an integration switch and by the emergency shutdown are not replayed, then resumed/cancelled ✅; concurrent confirmations (one wins) ✅; award cancellation keeps history ✅; overlapping awards require a reason ✅; uncertain message never resent until reconciled ✅; bounded message retries ✅; no provider → failed ✅; provider secret encrypted and never returned ✅; reminders OFF skipped / ON sent once / stale skipped ✅; D → A scope transfer manual and automated without amounts ✅.

### Defects found and fixed in Phase 6
1. A reminder queued as a message in one worker cycle was not sent in the same cycle because every step shared one timestamp — each step now reads the clock itself.
2. Award documents showed only Preview/Download buttons without their name — the title is now shown (found by E2E).
3. The award page looked up a cancelled award by listing all awards — replaced by a direct "latest award for this tender" query.

## Phase 7 — 2026-12-14
Commands run: `npx vitest run`, `npx tsc --noEmit`, `npx eslint .`, `npx next build`, `npm run worker -- --once`, `npx tsx --env-file=.env e2e/fixture-phase7.ts`, then `node e2e/smoke-phase7.mjs` (desktop + mobile, CEO).

| Suite | Result |
|---|---|
| tests/client-reports.test.ts (8) | ✅ pass |
| tests/command-centre.test.ts (6) | ✅ pass |
| Earlier suites (102) | ✅ pass |
| **Total** | **116 / 116 passed** |
| Typecheck / Lint / Build | ✅ clean |
| Worker single cycle (`--once`) | ✅ runs |
| E2E Phase 7 smoke | ✅ 39/39, 0 console errors |

The E2E smoke covered:
- Sandbox AI provider created and activated; the Anthropic form asks for a model.
- With the AI switch OFF, Draft with AI is disabled and the reason is shown; the client contact is proposed as recipient.
- Manual draft created, with the original Arabic and English text shown beside it and no AI run recorded.
- The CEO switches the AI ON; Rewrite with AI applies a draft that stays a draft, with the prompt version and outcome recorded.
- Approve; an edit after approval returns the report to draft; approve again and send through the sandbox; the report is listed as sent.
- Command Centre shows all 8 sections, AI provider health, the emergency stop control and the per-currency label. With CRM switched OFF its section shows "Unavailable — Module switched off by the CEO" and the other sections are unaffected. CRM was switched back ON and the AI back OFF.
- The report renders on a 390 px mobile view.

Mandatory scenarios covered:
- **AI and approval**
  - Unauthorized AI requests: no permission, a project outside the user's scope, the switch OFF, emergency shutdown ✅
  - Prompt injection: the injected text stays inside the data block, which cannot be closed early, and the AI never sets recipients or attachments ✅
  - Dropped facts, invalid output and refusals are rejected or flagged ✅
  - Approval is invalidated by a change to the body or the attachments ✅
  - A preparer without send permission cannot approve or send ✅
  - A wrong approval fingerprint is rejected ✅
- **Delivery**
  - The exact approved text is sent ✅
  - An uncertain delivery is reconciled and not resent ✅
  - Cancelling requires a reason ✅
- **Command Centre**
  - Permissions per section; a non-viewer gets an audited denial ✅
  - A module that is OFF shows as unavailable while the other sections are unaffected ✅
  - The summaries switch OFF ✅
  - Totals per currency (CAD and USD deltas checked exactly) ✅
  - Reading the dashboard stores nothing ✅
- **Emergency shutdown during execution**
  - Turned on while the first job of a batch runs: the remaining jobs are suspended and not replayed when the shutdown is lifted ✅
  - Automated messages queued after the shutdown are held, and the already-sent one stays sent ✅

Not tested:
- Real-model behaviour (actual translation quality, and prompt-injection resistance of the live model). This needs an Anthropic API key, which is not available in this environment (D-55).
- The Anthropic request path compiles and is exercised only up to the provider boundary; the Sandbox AI exercises everything else.

### Defects found and fixed in Phase 7
1. Email attachments read the stored file wrapper instead of its bytes; fixed to send the file contents.
2. The fact check stripped the dots from email addresses and links when comparing them, so `attacker@evil.example` became `attacker@evilexample`; only phone numbers are now reduced to digits.
3. Asking for an AI draft while the AI was unavailable created the manual draft and then threw, which left an orphan draft. The gate is now checked before anything is stored, and an AI failure after creation is reported on the draft page instead of thrown.
4. The Command Centre subtitle showed a double period after the time ("p.m.."), found in the E2E screenshot.

## Phase 8 — 2026-12-14
Commands run (final run, after all Phase 8 changes):
- `npx tsc --noEmit`, `npx eslint .`, `npx vitest run`, `npx next build`, `npm run worker -- --once`.
- Fresh fixtures `e2e/fixture-phase2.ts`, `fixture-phase7.ts`, `fixture-phase8.ts`.
- `node e2e/smoke-phase7.mjs` (desktop regression) and `node e2e/smoke-phase8-mobile.mjs` (390 px / Pixel 7).

| Suite | Result |
|---|---|
| tests/backup-restart.test.ts (5) | ✅ pass |
| tests/hardening.test.ts (4) | ✅ pass |
| tests/tender-contact.test.ts (1) | ✅ pass |
| tests/client-reports.test.ts (8, now with `ops.ai.use` refusals) | ✅ pass |
| Earlier suites | ✅ pass |
| **Total** | **126 / 126 passed (15 files)** |
| Typecheck / Lint / Build | ✅ clean |
| Worker single cycle (`--once`) | ✅ runs |
| E2E Phase 7 regression (desktop + mobile) | ✅ 39/39, exit 0 |
| E2E Phase 8 mobile sweep | ✅ 28/28, 0 console errors |

Manual backup/restore round trip of `lumia_test` into a scratch database (`scripts/backup.sh` then `scripts/restore.sh`):
- Result VERIFIED: 10 migrations, 13,683 audit rows with an intact chain, 5 protections active, 418 files checked against their hashes, 84 tables.
- Refusals checked by hand:
  - a non-empty target → exit 4;
  - a wrong passphrase → exit 3;
  - an altered archive → exit 3.
- Scratch databases were dropped afterwards.

The E2E mobile sweep covered:
- All 39 CEO pages and detail pages at 390 px with no page overflow; the phone menu opens.
- Tender → CRM: the contact was created in CRM and shown as the client estimator.
- Field employees in English and Arabic:
  - password change;
  - the home screen fits the phone;
  - the plan is reached in 1 interaction and photo upload with the camera input in 2;
  - the report, score and reports pages fit;
  - finance is not available;
  - the Arabic screens are right-to-left.
- The health probe answers `{status:'ok'}` only.

Mandatory scenarios covered:
- **Application restart:**
  - A job left RUNNING by a crash is recovered after its lock goes stale, marked RECOVERED, and runs exactly once ✅
  - A message left SENDING becomes UNCERTAIN and is never resent ✅
- **Backup restoration** (automated test):
  - The encrypted archive contains no plaintext ✅
  - Restore into an empty scratch database is VERIFIED ✅
  - A marker audit row survives ✅
  - User and file counts are equal ✅
  - The audit log stays append-only after the restore (UPDATE rejected) ✅
- **Restore refusals:**
  - a non-empty target, and the live test database as the target ✅
  - a wrong passphrase ✅
  - an altered archive ✅
- **Rate limiting:** a user past the AI limit gets RATE_LIMITED and another user is unaffected ✅
- **Production configuration:** missing or weak keys, equal keys, test keys in production and an invalid storage driver are rejected; values are never printed ✅
- **Security headers:** frame denial, nosniff, HSTS, CSP `frame-ancestors`/`object-src 'none'`, no `X-Powered-By` ✅
- **Tender → CRM contact:**
  - refused without `crm.edit` ✅
  - refused with the switch OFF ✅
  - email or phone required ✅
  - a duplicate is refused ✅
  - a stale version creates nothing ✅
  - success is audited ✅
- **AI permission:** a preparer without `ops.ai.use` is refused (audited DENIED), nothing is created and no AI run is recorded ✅

Not tested:
- Restoring from S3 file storage (no bucket in this environment; S3 objects are not in the archive by design, D-61).
- A restore on separate production hardware.
- Real email, SMS and Anthropic providers (no credentials).

`npm audit`: 4 high advisories, all in the Prisma CLI's build-time dependencies; the application runtime is not affected (D-59).

### Defects found and fixed in Phase 8
1. `npm run backup` / `npm run restore` pointed at scripts that did not exist, and README/ARCHITECTURE claimed tested backups. The scripts and verification were written and the docs corrected.
2. The backup's outer `.sha256` stored an absolute path, so checking an altered copy validated the original file instead (the inner checksums still caught the change). It now stores a basename hash, and the given file is compared directly.
3. 10 pages overflowed on a 390 px phone (unwrapped tables, wide card header actions, grid children). Fixed with table scrolling on small screens, card header wrapping and `min-w-0` on cards.
4. AI drafting did not require the catalogued `ops.ai.use` permission (a Phase 7 gap). It is now enforced and tested.
5. The README backup section described commands and flags that did not exist; it was rewritten.

## Employee Portal (OPS amendment V2.1) — 2026-12-15
Commands run (final run, after all portal changes): `npx tsc --noEmit`, `npx eslint .`, `npm test`, `npx next build`, `npm run worker -- --once`, plus the E2E and accessibility scripts below against `next start` on localhost with fresh fixtures.

| Suite | Result |
|---|---|
| tests/portal.test.ts (19) | ✅ pass |
| Earlier suites | ✅ pass |
| **Total** | **145 / 145 passed (16 files)** |
| Typecheck / Lint / Build | ✅ clean |
| Worker single cycle (`--once`) | ✅ runs |
| E2E `smoke-portal.mjs` (Pixel 7, en + ar, manager reply) | ✅ 44 checks, 0 failures, 0 console errors |
| Accessibility `a11y-portal.mjs` (axe-core 4, WCAG 2.1 A/AA, 13 pages × en + ar) | ✅ 26 / 26 pages, no violations (after the contrast fixes below) |
| E2E Phase 8 mobile sweep (updated for the language screen) | ✅ exit 0: 22 checks printed, including 39/39 manager pages without overflow; 0 console errors. The earlier record says 28/28; the only script change is the language step, so the counts were tallied differently, and every printed check passed |
| E2E Phase 7 regression | ✅ 39/39, 0 console errors |

Acceptance criteria (§14) and where they were verified:
- English/Arabic switch, RTL, persistence: unit tests (dictionary parity, `dir`, stored preference) and E2E (welcome screen, `dir=rtl`, switch in Profile survives reload).
- Plan within 2 interactions: E2E, one tap from home. Acknowledge or ask for clarification, where a question is not an acknowledgement: unit test and E2E. Revised plan needs a new acknowledgement and stale translations are removed: unit test.
- Arabic report stored verbatim with materials; resubmission not duplicated: unit test; E2E report in Arabic.
- Multiple photos; an interrupted upload retried without a duplicate: unit test (idempotency key) and E2E (two photos in one go).
- Offline: E2E (phone offline → "Waiting to send", never "Received"; online → Try again → server-confirmed).
- Own points with reasons, issuer and project; cannot modify or view others': unit tests.
- Contact management: unit tests (contacts, consent) and E2E (question → manager inbox → reply → employee sees it as new).
- Unauthorized project, plan, thread and financial access rejected: unit tests; E2E (`/finance`, `/ops/messages`, `/admin/users` refused for field employees).
- Suspended account loses its session; OPS switch OFF closes the portal: unit tests.
- Audit: acknowledgement, report, upload, clarification, point-question, photo-correction, reply and language changes produce audit rows (unit tests). Messages cannot be updated or deleted (trigger test).

Defects found and fixed during this phase:
- An offline report was labelled "Failed" instead of "Waiting to send" (found by E2E).
- Colour contrast below AA on the project code and the green confirm button (found by axe).
- Mixed English/Arabic text ordering in the plan header (seen in screenshots).
- Service order: permission check now runs before validation in messaging and announcements.

Not tested: real devices (only Playwright device emulation), screen readers, and native-speaker review of the Arabic text.

## Materials & Submittals (OPS amendment 1) — 2026-12-16
Commands run (final run, after all changes): `npx tsc --noEmit`, `npm run lint`, `npm test`, `npm run build`, plus a Playwright browser smoke of the new pages against `next dev` on the test database (a production `next start` correctly refused to boot with test keys).

| Suite | Result |
|---|---|
| tests/materials.test.ts (22) | ✅ pass |
| tests/client-reports.test.ts (8, AI-confinement test updated to the authorized files and their callers) | ✅ pass |
| Earlier suites | ✅ pass |
| **Total** | **167 / 167 passed (17 files)** |
| Typecheck / Lint / Build | ✅ clean (0 lint warnings) |
| Browser smoke (CEO session, 1400 px): 15 pages — library, add, upload, manufacturers, material detail, schedules list and workspace, extraction, drawdown list, new and detail, templates list and mapping, suppliers, portal data sheets | ✅ all HTTP 200, 0 console errors |
| Portal data sheets on a 390 px phone, English and Arabic | ✅ renders; Arabic `dir=rtl` with locale strings |

Amendment scenarios (§12) and where they are covered in `tests/materials.test.ts`:
- Incorrect extraction: sandbox mode that drops colour codes → entries flagged as missing; corrections logged, AI original kept.
- Conflicting specifications: same reference with different colours → CONFLICT flag blocks approval until resolved with a note.
- Outdated drawings: a newer revision of a used source supersedes the approval and flags OUTDATED_SOURCE.
- Missing data: approval blockers list missing fields; PDF generation asks for undeterminable values.
- Non-fillable PDFs: flat template with coordinate placements; capacity limit; unprintable (Arabic) text refused with a clear message.
- Disabled AI: extraction and email wording refused; manual entry and manual email work.
- Unauthorized access: library edits, template upload, extraction, approval and send refused without permission; another employee's project returns not found; employees get only current revisions.
- Duplicate emails: second send of the same approved request refused (CONFLICT).
- Failed delivery: provider rejection retried, suspended when the switch is turned OFF, then FAILED; explicit retry sends exactly once. Uncertain outcome blocks resending until reconciled.
- Audit: one test walks the chain specification → schedule → approval → PDF → email → delivery and checks every audit row.

Defects found and fixed during this phase:
- A duplicate send returned a business-rule error instead of a conflict (the locked-state check now runs first).
- The sidebar highlighted "Material Library" and "Operations" on every Materials & Submittals page (prefix matching); the most specific link now wins.
- The search test depended on data from earlier runs in the persistent test database; it now uses unique names.

Not tested: real AI extraction on real drawings (no API key; Sandbox AI only), real email delivery (sandbox provider), an actual Sherwin-Williams form (none supplied), screen readers, and native-speaker review of the Arabic text.

## Safety Hub (amendment 2) — 2026-12-16
Commands run (final run, after all changes): `npx tsc --noEmit`, `npm run lint`, `npm test`, `npm run build`. A Playwright browser smoke ran against `next dev` on the test database.

| Suite | Result |
|---|---|
| tests/safety.test.ts (14 scenario tests) | ✅ pass |
| tests/client-reports.test.ts (AI-confinement test now includes `providers/ai-safety.ts` and its callers) | ✅ pass |
| Earlier suites | ✅ pass |
| **Total** | **182 / 182 passed (18 files)** |
| Typecheck / Lint / Build | ✅ clean |
| Browser smoke, CEO at 1400 px: all 19 staff pages (Overview, Manuals and detail, Forms, template and completed record, Training and course, Tests, Certifications, Hazards and detail, Project Safety and workspace, Submissions and package, AI Assistant and run, Settings) | ✅ all HTTP 200, 0 console errors |
| Browser smoke, FIELD employee at 390 px, English and Arabic: home, Safety, procedures, report hazard, certifications, course | ✅ all HTTP 200, 0 console errors; Arabic `dir=rtl`; missing course translations shown as the original, marked |
| Portal hazard report submitted through the form (with the immediate-attention flag) | ✅ confirmation shown; report listed under "My hazard reports" |
| A MANAGER without `ops.field.use` opening portal Safety pages | ✅ 404 (deny by default) |

Amendment scenarios (§15) and where they are covered in `tests/safety.test.ts`:
- **Outdated manuals:** a new approved revision supersedes the old one; employees cannot open the superseded file; the AI refuses superseded revisions; archived documents are hidden.
- **Revised procedures:** a change to a course's procedure is reported, and retraining is required with the old completion kept.
- **Failed tests:** failed attempt, retake limit, written answers awaiting human grading, every attempt recorded, no point entries created.
- **Recurring hazards:** recurrence link; responsible person ≠ verifier; events append-only; project scope enforced.
- **Expired certifications:** missing/expired shown; verification needs a file and a different person; reminders OFF, ON, deduplicated and stopped by the emergency shutdown.
- **Unauthorized signatures:** wrong password and another user's signature refused; the signed content is preserved; signatures are append-only.
- **AI inaccuracies:** an invalid output is refused; citations with an unknown source or a quote not found are dropped with a warning; rejecting an output needs a note.
- **Incorrect recipients:** a contact outside the client company or project is refused, and recipients are re-validated at send; a tampered approval hash is refused.
- **Disabled integrations:** with the CRM switch, email switch or AI switch OFF, the action is refused. The award handover is non-executable. Emergency access works with the module OFF.

Defects found and fixed during this phase:
- The project workspace showed a confidential form, because confidentiality was read from an already-filtered list. It now uses a separate query.
- Inline PDF previews (Safety, and the existing Materials & Submittals pages) were blocked by `frame-ancestors 'none'`. `/api/files/*` now allows same-origin framing only (D-96).
- The portal showed a hard-coded "OK" and English reminder text; both are now locale strings.

Not tested: real AI on real safety manuals (Sandbox AI only), real email delivery (sandbox provider), PDF text extraction for quote checks (D-94), screen readers, and native-speaker review of the Arabic text.
