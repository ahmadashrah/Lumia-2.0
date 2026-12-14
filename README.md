# LUMIA — Ashrah Painting Ltd.

Internal construction management platform: **Operations (A)**, **CRM (B)**, **Tender & Estimating (C)**, **Finance (D)**, plus the CEO Command Centre.
Development rules: [CLAUDE.md](CLAUDE.md) · status: [PROGRESS.md](PROGRESS.md) · architecture: [ARCHITECTURE.md](ARCHITECTURE.md).

## Requirements
- Node.js ≥ 20.18 (tested on 22), npm
- PostgreSQL 16
- Optional: ClamAV daemon (malware scanning), S3-compatible private bucket

## Installation
```bash
npm ci
```
```bash
cp .env.example .env
```
Fill `.env`: `DATABASE_URL`, and generate both keys with `openssl rand -base64 32` for `LUMIA_MASTER_KEY` and `LUMIA_SESSION_SECRET`.
**Back up `LUMIA_MASTER_KEY` securely** — provider credentials and MFA secrets cannot be decrypted without it.

```bash
npx prisma migrate deploy
```
Create the CEO account (one time), then remove the password from your shell history/environment:
```bash
LUMIA_CEO_EMAIL=ceo@example.com LUMIA_CEO_NAME="Full Name" LUMIA_CEO_PASSWORD='a-strong-password' npm run db:seed
```

## Running
```bash
npm run build
```
```bash
npm start
```
Background worker (integration jobs, reminders, outbound messages) — run as a separate long-lived process:
```bash
npm run worker
```
Development server: `npm run dev`.

First sign-in: the CEO must enroll an authenticator app (TOTP). Then create accounts in **Users & permissions**. New accounts have no access until permissions are granted.

## Testing
```bash
bash scripts/create-test-db.sh
```
```bash
npm test
```
`npm run typecheck`, `npm run lint`, `npm run build`. Tests run against `lumia_test` (from `.env.test`) and never touch the development database.

## Configuration reference
| Variable | Purpose |
|---|---|
| DATABASE_URL | PostgreSQL connection |
| LUMIA_MASTER_KEY | 32-byte base64 key for AES-256-GCM secret encryption |
| LUMIA_SESSION_SECRET | 32-byte base64 key for session token hashing |
| APP_URL | Public base URL (used in notification links) |
| STORAGE_DRIVER | `local` (default) or `s3` |
| STORAGE_LOCAL_DIR | Private directory for `local` storage (outside the web root) |
| S3_BUCKET, S3_REGION, S3_ENDPOINT, S3_ACCESS_KEY_ID, S3_SECRET_ACCESS_KEY | Private S3-compatible storage |
| MALWARE_SCANNER | `none` or `clamav`; CLAMAV_HOST / CLAMAV_PORT |
| LUMIA_FORCE_SANDBOX_PROVIDERS | `true` in dev/test: email/SMS/AI never leave the server |
| TRUST_PROXY | `true` only behind a trusted reverse proxy (enables X-Forwarded-For) |

## Deployment (production checklist)
1. Serve behind TLS (reverse proxy such as nginx/Caddy). Set `TRUST_PROXY=true` only if the proxy overwrites `X-Forwarded-For`.
2. Run the app with a database role that is **not** the owner of the tables (see below).
3. Configure private storage (S3 with Block Public Access + SSE, or a local disk not served by the web server).
4. Deploy ClamAV and set `MALWARE_SCANNER=clamav`.
5. Run `npm run worker` under a process supervisor (systemd, pm2).
6. Schedule encrypted backups (below) and test restoration regularly.
7. Keep `LUMIA_FORCE_SANDBOX_PROVIDERS` unset/false only when real providers have been configured and approved by the CEO.

### Database roles
Migrations run as the owner role. The application should connect as a restricted role:
```sql
CREATE ROLE lumia_app LOGIN PASSWORD '...';
GRANT USAGE ON SCHEMA public TO lumia_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO lumia_app;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO lumia_app;
REVOKE UPDATE, DELETE, TRUNCATE ON plat_audit_log FROM lumia_app;
```
The audit triggers additionally block UPDATE/DELETE/TRUNCATE for every role, and the hash chain detects tampering by anyone who bypasses them.

### Backups & restoration
```bash
BACKUP_PASSPHRASE_FILE=/secure/backup.key npm run backup
```
Creates `backups/lumia-<timestamp>.dump.enc` (pg_dump custom format, AES-256 encrypted) and `storage-<timestamp>.tar.gz.enc`.
```bash
BACKUP_PASSPHRASE_FILE=/secure/backup.key npm run restore -- backups/lumia-<timestamp>.dump.enc <target-database-url>
```
Restore into an **empty** database; the script refuses to restore over a non-empty database.

## External blockers (require CEO / infrastructure)
- Production hosting, TLS certificates, domain.
- Zoho Mail / SMTP credentials, Twilio account, AI provider key — configured by the CEO in Admin → Providers after approval.
- ClamAV deployment; S3 bucket.
