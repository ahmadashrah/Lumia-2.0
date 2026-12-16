# Authorized interfaces & automations

Every interface lives in the owning module's `src/modules/<m>/interface.ts`, checks its integration switch (`assertIntegrationEnabled`), validates permitted fields with zod, and audits with the caller's correlation ID.

## Integration switches (all default ON — explicitly authorized interfaces)
| Switch | Direction | Permitted data | Interface |
|---|---|---|---|
| integration.a_b.project_contacts | A ↔ B | OPS project ↔ CRM contact IDs with role PM/Superintendent; contact display fields (name, company, email, phone) read-only | `crm/interface.getContactsBasic`, `getCompaniesBasic`, `searchCompanies`/`searchContacts` (OPS pickers), `validateProjectContact`; `ops/interface.listProjectsForContacts`, `listProjectsForCompanies` (CRM profiles) — implemented Phase 3 |
| integration.b_c.client_lookup | B → C | Company/contact search results (id, names, email, phone, address) | `crm/interface.searchCompanies`, `searchContacts` (with `integration.b_c.client_lookup`) — implemented Phase 3, used by Tender (`tender/tenders.lookupClientCompanies/Contacts`) since Phase 4 |
| integration.b_c.contact_create | C → B | Create a CRM contact (name, company, position, email, phone, role) by a user who also holds `crm.edit` | `crm/interface.createContactFromTender` — implemented Phase 3; tender screen form (“Add a new CRM contact”, sets the tender's client estimator; needs `tender.edit` + `crm.edit`) Phase 8 |
| integration.b_c.award_info | C → B | Tender references, estimate totals, award status/value for a company/contact (read-only) | `tender/interface.listTendersForCompanies` via `crm/related.tendersForCompany` — implemented Phase 4 (company pages; returns unavailable when OFF) |
| integration.c_a.handover | C → A | Create/associate OPS project + site (Pending Setup), transfer selected approved documents | `ops/interface.receiveAwardProject`, `receiveHandoverDocuments` — ✅ Phase 6 (idempotent by source tender / company reference / source document version) |
| integration.c_b.award_registration | C → B | Award registration (company, contacts, project name, reference, awarded value) | `crm/interface.registerAward` — ✅ Phase 6 (idempotent by source key; follows CRM merges) |
| integration.c_d.award | C → D | Confirmed award: reference, client, project, address, contract value + currency, awarded estimate summary, client PO number + document IDs | `finance/interface.receiveAward` — ✅ Phase 6 (financial project in Setup + client PO with source AWARD; idempotent) |
| integration.d_b.financial_refs | D → B | Invoice number, date, total, status, balance for a company (read-only) | `finance/interface.listInvoiceRefsForCompanies` — ✅ Phase 5 (CRM company "Invoices" tab; unavailable when Finance or the switch is OFF) |
| integration.d_a.change_orders | D → A | Approved scope change: reference, title, description, scope text, approved date (no monetary values) | `ops/interface.receiveScopeChange` — ✅ Phase 6 (manual “Send scope to Operations” or the automation; never carries amounts; OPS acknowledges) |
| integration.dashboard.summaries | A/B/C/D → CEO | Aggregated read-only summaries | each module's `interface.getDashboardSummary` |

## Materials & Submittals interfaces (OPS amendment 1) — all default OFF
| Switch | Direction | Permitted data | Interface |
|---|---|---|---|
| integration.c_a.materials_documents | C → A | For the tender awarded (CONFIRMED) to the same company project only: documents in Drawings, Specifications and Addendums, their versions and files. Never estimates, prices, labour or margins | `tender/interface.listSpecDocumentsForCompanyProject`, `getSpecDocumentVersion`, `latestSpecVersions` (switch checked inside every call) |
| integration.ops.supplier_email | A → supplier (email) | One approved drawdown request: subject, body, PDF attachment, to configured supplier representatives | `platform/messages` with `integrationKey` — the switch and the emergency shutdown are rechecked at every send attempt, so a queued retry is suspended when either is OFF |
| ai.ops.colour_extraction | A → AI provider | The selected source document versions of one project | `providers/ai-materials.runPaintScheduleExtraction` (prompt `ops-paint-extraction-v1`) |
| ai.ops.drawdown_assistant | A → AI provider | One drawdown request's project name, colours, dates and instructions (no recipients) | `providers/ai-materials.runDrawdownEmailWriter` (prompt `ops-drawdown-email-v1`) |
Delivery results flow back through the worker's `syncMessageSources` → `ops/interface.recordDrawdownDelivery`. No supplier account, ordering or purchasing interface exists.


## Safety Hub interfaces (amendment 2)
| Switch | Default | Direction | Permitted data | Interface |
|---|---|---|---|---|
| integration.safety.ops_projects | ON | A → Safety | OPS projects, codes, names, the employee's assigned projects, project members | `ops/interface.projectForSafety`, `projectsForSafety`, project membership |
| integration.safety.crm_contacts | OFF | B → Safety (read-only) | Active contacts with email of the project's client company or linked to the project; CRM is never written | `crm/interface` safety contact lookups (re-validated at send) |
| integration.safety.external_email | OFF | Safety → client (email) | One approved package PDF plus approved attachments, approved recipients, subject and text. No confidential, health or training records | `platform/messages` queue with idempotency key per approval; switch and shutdown rechecked at send |
| integration.safety.tender_documents | OFF | C → Safety | Invitation, drawings, specifications and addendums of the tender awarded to the same company project, retrieved manually. No estimating, pricing or labour data | `tender/interface` (switch checked inside each call) |
| ai.safety.assistant | OFF | Safety → AI provider | Text of current approved revisions selected for one request | `providers/ai-safety.runSafetyAssistant` (prompt `safety-assistant-v1`) |
| automation.safety.reminders | OFF | internal | In-app reminders for training due and certificates expiring, by configured rules | worker → `safety/interface.runSafetyReminders` (passes `checkAutomationGate`) |
| automation.safety.award_handover | OFF | — | Reserved; not implemented. Switching it ON does nothing | `safety/interface.runAwardSafetyHandover` always returns `executed: false` |
Delivery results flow back through the worker's `syncMessageSources` → `safety/interface.recordPackageDelivery`.

## Automations (all default OFF) — register: `src/modules/platform/automations/register.ts`
| Key | Trigger | Action | Destinations |
|---|---|---|---|
| automation.tender.deadline_reminders | Reminder due time reached (worker) | Send internal email/SMS to configured recipients | Email/SMS provider |
| automation.handover.ops_project | Handover confirmed | Create/associate OPS project & site (Pending Setup) | System A |
| automation.handover.document_transfer | Handover confirmed | Transfer selected approved documents | System A |
| automation.handover.crm_registration | Handover confirmed | Register award in CRM | System B |
| automation.handover.finance_delivery | Handover confirmed | Deliver award to Finance | System D |
| automation.handover.notifications | Handover confirmed | Notify designated ops & finance personnel | Email/SMS |
| automation.finance.change_order_transfer | Change order approved with "operational scope" | Send scope change to OPS | System A |
| automation.system.failure_notifications | An integration job FAILED, or a message FAILED / UNCERTAIN | Notify the recipients the CEO configured in Admin → Automations (none by default) | Email |

Execution rules:
- Gate: global emergency shutdown OFF ∧ automation switch ON ∧ required modules ON — checked at enqueue **and** again immediately before execution.
- Blocked jobs become `SUSPENDED` (with reason). They are never auto-replayed; a user with `platform.jobs.manage` resumes or cancels them.
- Bounded retries: automated jobs 5 attempts with exponential backoff (1, 2, 4, 8 min, capped at 60 min) then `FAILED` → manual recovery. Manual runs get exactly 1 attempt; “Retry once” adds exactly one more. Permanent errors (validation, business rule, conflict, not found, forbidden) fail immediately.
- Idempotency: every job has a unique idempotency key; receivers enforce unique source keys.
- Email/SMS: max 3 attempts for retryable rejections; uncertain outcomes (`UNCERTAIN`, incl. a send interrupted for > 10 min) are never resent automatically and require reconciliation (delivered / not delivered → one more attempt) in Admin → Messages.
- The worker (`npm run worker`, or “Process queue now” in Admin → Integration jobs) runs: due reminders → due jobs → due messages → mirror message outcomes to their source records → failure notices.
- Handover steps may also be executed manually by an authorized user when the automation is OFF (DECISIONS D-10).

## Award handover (C → A/B/D) — Phase 6
Steps (Tender → Awards & handovers, permission `tender.award`, tender must be Submitted): 1 client PO / award documents (required) → 2 awarded value, currency, scope, client, address, client PO → 3 select drawings/specifications/addendums to transfer, optionally associate an existing OPS project → 4 duplicate check (similar OPS projects, overlapping confirmed awards; any match needs a written reason) → 5 explicit confirmation. On confirmation, in one transaction: permanent company reference allocated (AP-YYYY-NNNN), tender → Won, and one tracked operation per destination:

| Operation | Receiving department | Automation | Receipt by |
|---|---|---|---|
| Operations project & site (Pending Setup; no assignments, no budgets) | OPS | automation.handover.ops_project | `ops.projects.manage` |
| Approved documents | OPS | automation.handover.document_transfer | `ops.projects.manage` |
| CRM award registration | CRM | automation.handover.crm_registration | `crm.edit` |
| Financial project (Setup) + client PO | Finance | automation.handover.finance_delivery | `finance.edit` |
| Notify designated personnel | Ops & Finance | automation.handover.notifications | — |

Automation ON → job queued. Automation or integration OFF → `WAITING_MANUAL` (an authorized user runs it; order does not matter). Not applicable (no CRM company, no documents selected, no recipients) → `SKIPPED`. Each department acknowledges receipt on its own screen. Cancelling an award keeps its reference and every delivered record; pending operations are cancelled.

## Providers
Configured by the CEO in Admin → Providers. Credentials encrypted (AES-256-GCM) and never returned to the browser.
- Storage: local private directory or S3-compatible (env-configured).
- Email: Zoho Mail (SMTP), generic SMTP, or Sandbox (records only).
- SMS: Twilio (REST) or Sandbox.
- AI: Anthropic Messages API (restricted to the OPS client-report writer and the Materials & Submittals extraction and email wording, each behind its own switch; default model `claude-opus-5-5`, CEO-editable; server-side refusal fallbacks enabled) or Sandbox AI (no AI, copies text; test modes). The AI never chooses recipients, attachments or sending; its output is a draft that a person approves (DECISIONS D-50 … D-55).
- Real Zoho/SMTP/Twilio credentials are not part of this build: the CEO enters them (encrypted, write-only) and uses “Test connection”. Until then messages go to the Sandbox provider.
`LUMIA_FORCE_SANDBOX_PROVIDERS=true` forces sandbox providers in development and tests.

## CEO Command Centre (modules → dashboard) — Phase 7
Switch `integration.dashboard.summaries` (default ON). Each module exposes `getDashboardSummary()` in its `interface.ts`: read-only, returns `{available:false, reason}` when the module or the switch is OFF. `src/modules/dashboard/service.ts` assembles them and owns no tables; it requires the CEO or `platform.dashboard.read`, plus each module's read permission for non-CEO viewers (D-56).

## Merged CRM records
Other modules store CRM ids. When CRM records are merged (DECISIONS D-28), the merged record is kept with `mergedIntoId`;
`getContactsBasic` / `getCompaniesBasic` resolve any stored id to the surviving record (`mergedFrom: true`), so references held by OPS (and later Tender/Finance) never break and no other module's tables are modified by CRM.
When CRM or an integration switch is OFF, consumers keep their stored ids and show the related data as unavailable.
