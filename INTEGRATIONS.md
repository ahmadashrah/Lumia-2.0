# Authorized interfaces & automations

Every interface lives in the owning module's `src/modules/<m>/interface.ts`, checks its integration switch (`assertIntegrationEnabled`), validates permitted fields with zod, and audits with the caller's correlation ID.

## Integration switches (all default ON — explicitly authorized interfaces)
| Switch | Direction | Permitted data | Interface |
|---|---|---|---|
| integration.a_b.project_contacts | A ↔ B | OPS project ↔ CRM contact IDs with role PM/Superintendent; contact display fields (name, company, email, phone) read-only | `crm/interface.getContactsBasic`, `getCompaniesBasic`, `searchCompanies`/`searchContacts` (OPS pickers), `validateProjectContact`; `ops/interface.listProjectsForContacts`, `listProjectsForCompanies` (CRM profiles) — implemented Phase 3 |
| integration.b_c.client_lookup | B → C | Company/contact search results (id, names, email, phone, address) | `crm/interface.searchCompanies`, `searchContacts` (with `integration.b_c.client_lookup`) — implemented Phase 3, used by Tender (`tender/tenders.lookupClientCompanies/Contacts`) since Phase 4 |
| integration.b_c.contact_create | C → B | Create a CRM contact (name, company, position, email, phone, role) by a user who also holds `crm.edit` | `crm/interface.createContactFromTender` — implemented Phase 3 |
| integration.b_c.award_info | C → B | Tender references, estimate totals, award status/value for a company/contact (read-only) | `tender/interface.listTendersForCompanies` via `crm/related.tendersForCompany` — implemented Phase 4 (company pages; returns unavailable when OFF) |
| integration.c_a.handover | C → A | Create/associate OPS project + site (Pending Setup), transfer selected approved documents | `ops/interface.receiveHandoverProject`, `receiveHandoverDocument` |
| integration.c_b.award_registration | C → B | Award registration (company, contacts, project name, reference, awarded value) | `crm/interface.registerAward` |
| integration.c_d.award | C → D | Confirmed award: reference, client, project, address, contract value + currency, awarded estimate summary, client PO number + document IDs | `finance/interface.receiveAward` |
| integration.d_b.financial_refs | D → B | Invoice number, date, total, status, balance for a company (read-only) | `finance/interface.listInvoiceRefsForCompanies` — ✅ Phase 5 (CRM company "Invoices" tab; unavailable when Finance or the switch is OFF) |
| integration.d_a.change_orders | D → A | Approved scope change: reference, title, description, scope text, approved date (no monetary values) | `ops/interface.receiveScopeChange` |
| integration.dashboard.summaries | A/B/C/D → CEO | Aggregated read-only summaries | each module's `interface.getDashboardSummary` |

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
| automation.system.failure_notifications | An automation job FAILED | Notify users with `platform.jobs.manage` + CEO | Email |

Execution rules:
- Gate: global emergency shutdown OFF ∧ automation switch ON ∧ required modules ON — checked at enqueue **and** again immediately before execution.
- Blocked jobs become `SUSPENDED` (with reason). They are never auto-replayed; a user with `platform.jobs.manage` resumes or cancels them.
- Bounded retries: 5 attempts, exponential backoff (1, 2, 4, 8 min) then `FAILED` → manual recovery.
- Idempotency: every job has a unique idempotency key; receivers enforce unique source keys.
- Email/SMS: uncertain outcomes (`UNCERTAIN`) require reconciliation before any resend.
- Handover steps may also be executed manually by an authorized user when the automation is OFF (DECISIONS D-10).

## Providers
Configured by the CEO in Admin → Providers. Credentials encrypted (AES-256-GCM) and never returned to the browser.
- Storage: local private directory or S3-compatible (env-configured).
- Email: Zoho Mail (SMTP), generic SMTP, or Sandbox (records only).
- SMS: Twilio (REST) or Sandbox.
- AI: Anthropic Messages API (restricted report writer only) or Sandbox.
`LUMIA_FORCE_SANDBOX_PROVIDERS=true` forces sandbox providers in development and tests.

## Merged CRM records
Other modules store CRM ids. When CRM records are merged (DECISIONS D-28), the merged record is kept with `mergedIntoId`;
`getContactsBasic` / `getCompaniesBasic` resolve any stored id to the surviving record (`mergedFrom: true`), so references held by OPS (and later Tender/Finance) never break and no other module's tables are modified by CRM.
When CRM or an integration switch is OFF, consumers keep their stored ids and show the related data as unavailable.
