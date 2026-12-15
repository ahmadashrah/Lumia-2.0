# LUMIA — Ashrah Painting Ltd.

Internal construction management platform: **Operations (A)**, **CRM (B)**, **Tender & Estimating (C)**, **Finance (D)**, plus the CEO Command Centre.
Development rules: [CLAUDE.md](CLAUDE.md) · status: [PROGRESS.md](PROGRESS.md) · architecture: [ARCHITECTURE.md](ARCHITECTURE.md).

## Quick trial with Docker (local computer)
For trying LUMIA on one computer. It is not a production deployment (no HTTPS, sandbox providers only).
1. Install and open Docker Desktop.
2. In this folder run `docker compose up -d --build`. The first build takes several minutes.
3. Read the one-time CEO password with `docker compose exec web cat /data/first-login.txt`.
4. Open http://localhost:3000 in Chrome or Edge.
   - Sign in as `ceo@lumia.local` (to use another email, set `LUMIA_CEO_EMAIL` before the first start).
   - Set up an authenticator app.
   - Choose a new password.
5. Stop it with `docker compose down`; data is kept. `docker compose down -v` deletes all trial data and keys.

The app is reachable from this computer only (bound to 127.0.0.1). The encryption keys are generated on first start and stored in the `app-data` volume; email, SMS and AI stay in sandbox mode.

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
`npm run typecheck`, `npm run lint`, `npm run build`. Tests run against `lumia_test` (from `.env.test`) and never touch the development database; the backup test restores into a temporary database it creates and drops.

Browser smoke tests (Playwright, against a running server and the local dev database) live in `e2e/`: each `fixture-*.ts` creates clearly-labelled sample data, and each `smoke-*.mjs` documents its arguments in its header.
The employee portal has its own smoke test (`e2e/smoke-portal.mjs`: English and Arabic on a phone, including offline sending) and an accessibility check (`e2e/a11y-portal.mjs`, which needs a copy of `axe-core` passed as an argument).

## Employee portal
Field employees sign in at the same address and land in the portal (`/field`). It is mobile-first, in English or Arabic (chosen at first sign-in, changeable in Profile). Managers answer employee messages in Operations → Employee messages. The CEO grants `ops.messages.manage` and `ops.announcements.manage` and approves company contacts in Operations → Portal contacts. Staff choose whether field employees see their phone number in My account (off by default). To add a portal language, see `src/i18n/field.ts`.

## Configuration reference
| Variable | Purpose |
|---|---|
| DATABASE_URL | PostgreSQL connection |
| LUMIA_MASTER_KEY | 32-byte base64 key for AES-256-GCM secret encryption |
| LUMIA_SESSION_SECRET | Random secret (≥ 32 characters; e.g. 32 bytes base64) for session token hashing — different from the master key |
| APP_URL | Public base URL (used in notification links) |
| STORAGE_DRIVER | `local` (default) or `s3` |
| STORAGE_LOCAL_DIR | Private directory for `local` storage (outside the web root) |
| S3_BUCKET, S3_REGION, S3_ENDPOINT, S3_ACCESS_KEY_ID, S3_SECRET_ACCESS_KEY | Private S3-compatible storage |
| MALWARE_SCANNER | `none` or `clamav`; CLAMAV_HOST / CLAMAV_PORT |
| LUMIA_FORCE_SANDBOX_PROVIDERS | `true` in dev/test: email/SMS/AI never leave the server |
| TRUST_PROXY | `true` only behind a trusted reverse proxy (enables X-Forwarded-For) |
| LUMIA_WORKER_INTERVAL_SECONDS | Worker cycle interval (default 30) |
| LUMIA_BACKUP_PASSPHRASE_FILE | Backup/restore only: path to the passphrase file |

## Deployment (production checklist)
1. Serve behind TLS (reverse proxy such as nginx/Caddy). Set `TRUST_PROXY=true` only if the proxy overwrites `X-Forwarded-For`.
2. Run the app with a database role that is **not** the owner of the tables (see below).
3. Configure private storage (S3 with Block Public Access + SSE, or a local disk not served by the web server).
4. Deploy ClamAV and set `MALWARE_SCANNER=clamav`.
5. Run `npm run worker` under a process supervisor (systemd, pm2).
6. Schedule encrypted backups (below), copy them off-site and test restoration regularly.
7. Point the monitor or load balancer at `GET /api/health`.
8. Set `NODE_ENV=production` and `APP_URL=https://…`; generate fresh keys (never reuse `.env.test` / development values).
9. Keep `LUMIA_FORCE_SANDBOX_PROVIDERS=true` until real providers have been configured and approved by the CEO; then set it to `false`.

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
Backups are one encrypted file holding the database (`pg_dump` custom format), the private file storage (`local` driver) and a manifest with checksums, encrypted with AES-256 (OpenSSL, PBKDF2 with 600,000 iterations). Requires `pg_dump`, `pg_restore`, `psql` and `openssl` on the backup host.

1. Create the passphrase file once, readable only by the backup user, and keep a copy **off the server** (password manager / safe). Without it a backup cannot be restored.
```bash
umask 077 && openssl rand -base64 48 > /secure/lumia-backup.key
```
2. Back up (schedule it, e.g. nightly with cron or a systemd timer, and copy the files off-site):
```bash
LUMIA_BACKUP_PASSPHRASE_FILE=/secure/lumia-backup.key npm run backup -- --env-file .env --out /var/backups/lumia
```
This writes `lumia-backup-<UTC timestamp>.tar.enc` and its `.sha256`. With `STORAGE_DRIVER=s3` the bucket is not included: enable bucket versioning/replication instead.

3. Restore — always into a **new, empty** database and an **empty** storage directory. The script refuses anything else, refuses a wrong passphrase or an altered file, and verifies the result (migrations, audit row count, audit hash chain, append-only protections, every stored file's SHA-256):
```bash
createdb lumia_restored
```
```bash
LUMIA_BACKUP_PASSPHRASE_FILE=/secure/lumia-backup.key npm run restore -- /var/backups/lumia/lumia-backup-<ts>.tar.enc --target-db "postgresql://lumia:...@localhost:5432/lumia_restored" --target-storage /srv/lumia/storage-restored
```
Only when it prints `"result": "VERIFIED"`: stop the app and worker, point `DATABASE_URL` / `STORAGE_LOCAL_DIR` at the restored copy, run `npm run db:migrate` if the output lists pending migrations, start again. The old database is left untouched for comparison; deleting it is a separate, deliberate decision.

**Test restoration regularly** (e.g. monthly) into a scratch database. The automated suite does this on every run (`tests/backup-restart.test.ts`).

### Operating the service
- **Processes:** the web app (`npm start`) and the worker (`npm run worker`) under a supervisor that restarts them. Example systemd unit for the worker:
```ini
[Service]
WorkingDirectory=/srv/lumia
EnvironmentFile=/srv/lumia/.env
ExecStart=/usr/bin/npm run worker
Restart=always
User=lumia
```
- **Startup checks:** in production both processes refuse to start with missing, weak, reused or development keys, an example database password or an incomplete S3 setting, and log warnings for sandbox mode, non-https `APP_URL` and a missing malware scanner. Values are never logged.
- **Health probe:** `GET /api/health` → `200 {"status":"ok"}` or `503` when the database is unreachable. It reveals nothing else.
- **Restarts are safe:** jobs interrupted mid-run are re-queued after 10 minutes (receivers are idempotent); messages interrupted mid-send become *Uncertain* and are never resent until someone reconciles them in Admin → Outbound messages.
- **Rate limits** (per user; DECISIONS D-58): sign-in and MFA attempts; 300 actions / 5 min; 120 photo uploads / 10 min; 600 file downloads / 10 min; 10 audit exports / 10 min; 20 AI drafts per hour per user and 100 company-wide.
- **Upgrades:** take a backup, `git pull`, `npm ci`, `npm run db:migrate` (non-destructive `migrate deploy`), `npm run build`, restart the app and the worker.
- **Emergency:** the CEO's *Emergency stop* (Command Centre or Switches) halts every new automated action immediately; *Company lockdown* suspends every non-CEO account.
- **Retention:** nothing is deleted automatically. Retention periods are a CEO decision (DECISIONS D-22); none is invented here.
- **Keys:** `LUMIA_MASTER_KEY` encrypts provider credentials and MFA secrets — keep it in the backup safe as well. Changing it makes stored credentials unreadable (re-enter them in Admin → Providers; users re-enroll MFA). Changing `LUMIA_SESSION_SECRET` signs everyone out.

## External blockers (require CEO / infrastructure)
- Production hosting, TLS certificates, domain.
- Zoho Mail / SMTP credentials, Twilio account, Anthropic API key — configured by the CEO in Admin → Providers after approval.
- Off-site backup storage and the backup passphrase safe-keeping.
- ClamAV deployment; S3 bucket.
