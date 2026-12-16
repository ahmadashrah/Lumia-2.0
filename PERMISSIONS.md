# Access & approval matrix

Source of truth in code: `src/modules/platform/permissions/catalog.ts`. Checks are server-side only (`can`, `requirePermission`, `requireCeo`).

## Principles
- **Deny by default.** New accounts have zero permissions. Suggested role templates exist but are applied only if the CEO explicitly ticks "apply template".
- **CEO** implicitly holds every permission and is the only role that can: manage users/permissions, operate switches, trigger emergency shutdown or company-wide suspension, configure providers, approval limits and retention policies.
- Each permission lists the **roles eligible** to hold it; the CEO cannot grant a permission to an ineligible role (e.g. Finance permissions to Field employees).
- Changing a user's role removes ineligible permissions and revokes their sessions.
- **Project scope (OPS):** users without `ops.projects.read_all` only see projects they are assigned to (as manager or employee).
- Unauthorized page access renders 404 and is audited as `DENIED`.

## Authentication
| Control | Rule |
|---|---|
| MFA | Mandatory (TOTP) for CEO, Executive, Manager, Finance; enrollment forced at first sign-in; codes single-use |
| Sessions | DB-backed, HMAC-hashed token; checked on every request; revoked on logout, password change, role change, suspension, termination, MFA reset |
| Suspension | Immediate (all sessions revoked in the same transaction) |
| Company lockdown | `security.company_lockdown` switch: every non-CEO session revoked and sign-in blocked |
| Brute force | Rate limit per IP (30/5 min) and per email (10/15 min); 5 failures → 15-min lockout |
| Usage limits (per user) | 300 actions/5 min; 120 photo uploads/10 min; 600 downloads/10 min; 10 audit exports/10 min; AI drafts 20/h per user and 100/h company-wide (D-58) |

## Permission catalogue
| Key | Meaning | Eligible roles |
|---|---|---|
| platform.dashboard.read | Command Centre (read-only) | Executive |
| platform.audit.read / .export | Search / export audit | Executive |
| platform.jobs.manage | Recover integration jobs & messages | Executive |
| ops.access | Open Operations | all staff |
| ops.projects.read_all | See all projects | Executive, Manager |
| ops.projects.manage | Projects, sites, documents, paint schedules, phases | Executive, Manager |
| ops.schedule.manage | Assignments & authorized overrides | Executive, Manager |
| ops.plans.manage | Create/publish daily plans | Executive, Manager |
| ops.field.use | Own plans, acknowledgements, reports, photos | all staff |
| ops.reports.read | Read employee reports | Executive, Manager |
| ops.messages.manage | Answer all employee-portal messages (operations management inbox) | eligible: Executive, Manager — not in templates, CEO grants |
| ops.announcements.manage | Publish, translate and remove portal announcements | eligible: Executive, Manager — not in templates, CEO grants |
| ops.scores.manage | Manual points | Executive, Manager |
| ops.client_reports.prepare | Prepare client report emails | Executive, Manager |
| ops.client_reports.send | Approve & send client reports | Executive, Manager |
| ops.ai.use | Request AI drafts/rewrites — in addition to `ops.client_reports.prepare`, and only while the AI switch is ON (enforced since Phase 8) | Executive, Manager |
| crm.read / crm.edit / crm.merge | View / edit / merge | read: office roles; edit+merge: Executive, Manager, C-Area |
| tender.read / tender.edit | View / edit tenders | read: office roles; edit: Executive, Manager, Estimator |
| tender.estimate.edit | Estimates & bid prices | Executive, Estimator |
| tender.award | Mark Won & confirm handover | Executive |
| tender.reminders.manage | Reminder rules | Executive, Estimator |
| finance.read / finance.edit | View / record | Executive, Finance |
| finance.budget.approve | Approve budget revisions | Executive, Finance |
| finance.po.approve | Approve internal POs within personal limit | Executive, Finance, Manager |
| finance.period.close | Close/reopen periods | Executive, Finance |
| finance.closeout | Project financial closeout | Executive, Finance |
| finance.change_orders.transfer | Send approved scope changes to OPS | Executive, Finance |
| ops.materials.read | View material library and data sheets | All staff (granted by the CEO) |
| ops.materials.manage | Add/edit/archive materials, upload and revise data sheets, associate with projects | Executive, Manager |
| ops.paint_schedules.manage | Select sources, review, correct and approve paint schedules | Executive, Manager |
| ops.ai.paint_extraction | Request AI paint-schedule extraction | Executive, Manager |
| ops.drawdowns.manage | Prepare drawdown requests (PDF, email, tracking) | Executive, Manager |
| ops.drawdowns.send | Approve and send drawdown requests | Executive, Manager |
| ops.pdf_templates.manage | Upload and map supplier PDF templates | Executive, Manager |
| ops.suppliers.manage | Supplier representatives | Executive, Manager |
| safety.read | View Safety Hub (non-confidential) | All staff — granted by the CEO (no role default) |
| safety.library.manage | Categories; upload, revise, approve (not own uploads), archive safety documents | Executive, Manager |
| safety.forms.manage | Form templates; review completed forms | Executive, Manager |
| safety.training.manage | Courses, tests, assignments, grading written answers, retraining | Executive, Manager |
| safety.certifications.manage | Record and verify certifications (not own); required qualifications; reminder rules | Executive, Manager |
| safety.hazards.manage | Review hazards, corrective actions, verify (not as responsible person) and close | Executive, Manager |
| safety.projects.manage | Project safety workspaces, packages, tender safety documents | Executive, Manager |
| safety.confidential.read | Confidential incident, near-miss and health records | Executive, Manager |
| safety.external.send | Approve and send safety packages | Executive, Manager |
| safety.ai.use | Use the AI Safety Assistant (only while its switch is ON) | Executive, Manager |
Employees use the Safety Hub portal pages with `ops.field.use` only and see their own records, assigned courses and approved procedures. Safety permissions have no role defaults: the CEO grants them.

## Approval rules
- **Internal POs:** approver needs `finance.po.approve` **and** a CEO-configured approval limit ≥ PO total (per currency). Without configured limits only the CEO approves. Creator cannot approve their own PO.
- **Client report emails:** approval binds to a hash of subject, body, recipients and attachments; any change invalidates approval.
- **CRM contact from a tender:** needs `tender.edit` on the tender **and** the user's own `crm.edit`, with `integration.b_c.contact_create` ON; duplicates need a written reason.
- **Paint schedules:** approval binds to a fingerprint of the accepted entries and the source document versions used; any change, or a newer source revision, supersedes it.
- **Drawdown emails:** approval (`ops.drawdowns.send`) binds to the PDF's SHA-256, recipients, subject, body, date, instructions and colours; any change returns the request to Draft. Sending re-verifies the PDF bytes.
- **Switches:** CEO only, reason mandatory.
