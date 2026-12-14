# Technical assumptions & unresolved business decisions

Format: **D-nn** decision — rationale — status. "CEO" = requires CEO approval.

## Technical decisions
- **D-01** Stack: Next.js 16.5 (App Router, server actions), React 19, TypeScript 5.9, Prisma 6.19, PostgreSQL 16, Tailwind 4, Vitest 5. Patched lines chosen over older majors because the older lines had open security advisories. — Done.
- **D-02** Modular monolith; module ownership expressed through table prefixes and enforced by an architecture test + ESLint import boundaries (instead of separate DB schemas), to keep one transactional database while preventing cross-module access. — Done.
- **D-03** Custom session authentication (server-side sessions, HMAC-hashed tokens, httpOnly cookie) instead of a third-party auth library, so that revocation and company-wide suspension are immediate (checked on every request). — Done.
- **D-04** MFA = TOTP (RFC 6238) with replay protection. Mandatory for CEO, Executive, Manager, Finance. — Done.
- **D-05** Audit log: append-only enforced by PostgreSQL triggers (UPDATE/DELETE/TRUNCATE blocked) plus SHA-256 hash chain verified from the UI. For production, run the app as a DB role without ownership of `plat_audit_log` (see README §Database roles) so even trigger removal requires the owner role. — Done.
- **D-06** Malware scanning: ClamAV (clamd) when `MALWARE_SCANNER=clamav`. Without a scanner, files are stored with status `UNSCANNED` and visibly flagged; scanner errors keep files quarantined. — Done (CEO: approve deploying ClamAV in production).
- **D-07** Tests use a dedicated `lumia_test` database with non-destructive `prisma migrate deploy`; tests generate unique data so no reset is needed. — Done.
- **D-08** Next.js experimental `useOffline` auto-retry is NOT used (it could silently re-submit actions). Field offline drafts use an explicit device queue with idempotency keys. — Done.
- **D-09** Integration interfaces (read-only lookups, award handover interface) default ON because they are explicitly authorized by the specification; every automation and AI switch defaults OFF. — Done.
- **D-10** Handover steps can be executed manually by an authorized user when the corresponding automation is OFF (the integration interface must still be ON). Automations only change *who triggers* the step, never what data is transferred.
- **D-11** Prisma CLI (dev tooling only) carries an upstream advisory in a transitive dependency (`effect` ReDoS in config parsing). Not part of the runtime. Re-evaluate when Prisma 7 migration is scheduled.
- **D-12** Field offline work: drafts are autosaved on the device and are never sent automatically. A report leaves the phone only when the employee presses Send (or "Try again" / "Send now"); background auto-sync would be an unapproved automation. Every queued submission carries a device-generated idempotency key, so retries after a lost response never duplicate. The UI distinguishes "Saved on this phone — NOT sent yet" from "Report received by the office" (shown only after the server confirms, with the server time). — Done.
- **D-13** Navigation shows only routes that exist in the current build (`IMPLEMENTED_ROUTES` in `src/lib/server/nav.ts`); each phase adds its routes. The header search box is hidden until the search page exists. — Done.
- **D-14** Field interface translations are manually maintained dictionaries (`src/i18n/field.ts`: English, Arabic RTL). No machine translation is used for UI text. Employee report text is stored verbatim in the language the employee chose. — Done.
- **D-15** Forms submitted through `ActionForm` keep the user's input when the server rejects them (React's automatic form reset is bypassed); successful forms reset only where `resetOnSuccess` is set. — Done.
- **D-16** Global search (`/search`) asks each module for matches and each module applies its own permission/scope rules; disabled modules contribute nothing. — Done.

## Restrictive defaults pending CEO decision
- **D-20** Session lifetime: privileged roles 12 h absolute / 2 h idle; others 14 days absolute / 3 days idle. Lockout: 5 failures → 15 minutes. — CEO may adjust.
- **D-21** Password policy: ≥ 12 chars, 3 of 4 character classes. — CEO may adjust.
- **D-22** Retention policies: not configured (no records are ever auto-deleted). The CEO must define retention periods; LUMIA does not invent legal requirements. — CEO.
- **D-23** Internal PO approval: CEO-only until the CEO configures delegated approval limits. — CEO.
- **D-24** Currency conversion: none. Amounts in different currencies are never combined; reports group by currency. — CEO to approve a conversion policy if ever needed.
- **D-25** Company timezone: `COMPANY_TIMEZONE` (IANA name) decides what "today" means for plans, reports and schedules; if unset, the server timezone is used. The CEO should set the company's official timezone in production. — CEO.
- **D-26** Daily plan revisions: a published plan can be edited, but employees keep seeing the last published version until a revision is published with a mandatory change note; every revision requires a fresh acknowledgement of that exact version. — Done (CEO may relax the mandatory change note).
- **D-27** A client PM/superintendent linked to an OPS project must currently work for the project's client company (when one is set); linking someone from another company (e.g. a consultant) requires a written reason, recorded in the audit log. — CEO may relax.
- **D-28** CRM merges are manual (`crm.merge` permission) with a written reason. The merged record is never deleted: it is kept as MERGED with a snapshot and a pointer to the survivor, so history and other modules' references remain valid. Merges are not reversible from the UI. — CEO may request an un-merge workflow.
- **D-29** Duplicate detection uses conventional matching only: normalized company names (case, punctuation, accents and legal suffixes ignored), phone digits, company email/web domains (common free mailbox domains ignored), person names (order-insensitive), emails and phones. Creating a record despite a warning requires a written reason. — CEO may adjust the rules.
- **D-30** CRM document uploads are labelled "Historical — not authoritative". An identical file uploaded again in CRM is linked to the existing document rather than stored twice. — Done.

