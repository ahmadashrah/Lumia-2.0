#!/usr/bin/env bash
# LUMIA encrypted backup: database (pg_dump custom format) + private file storage (local driver) + manifest,
# packed into one archive encrypted with AES-256 (OpenSSL, PBKDF2 key derivation) using a passphrase file.
#
# Usage:  npm run backup -- [--env-file .env] [--out ./backups]
# Requires: DATABASE_URL, LUMIA_BACKUP_PASSPHRASE_FILE (a file readable only by the backup user, holding the passphrase),
#           STORAGE_DRIVER / STORAGE_LOCAL_DIR. With STORAGE_DRIVER=s3 the bucket is NOT included: back it up with the
#           bucket's own versioning/replication (see README → Backups).
# The passphrase never appears on the command line or in logs. Keep a copy of it OUTSIDE the server: without it the
# backup cannot be restored.
set -euo pipefail
umask 077

ENV_FILE=""
OUT_DIR="./backups"
while [[ $# -gt 0 ]]; do
  case "$1" in
    --env-file) ENV_FILE="$2"; shift 2 ;;
    --out) OUT_DIR="$2"; shift 2 ;;
    *) echo "Unknown argument: $1" >&2; exit 2 ;;
  esac
done
if [[ -n "$ENV_FILE" ]]; then set -a; # shellcheck disable=SC1090
  source "$ENV_FILE"; set +a; fi

: "${DATABASE_URL:?DATABASE_URL is required}"
: "${LUMIA_BACKUP_PASSPHRASE_FILE:?LUMIA_BACKUP_PASSPHRASE_FILE is required (file containing the backup passphrase)}"
[[ -r "$LUMIA_BACKUP_PASSPHRASE_FILE" ]] || { echo "Passphrase file is not readable" >&2; exit 2; }
[[ $(wc -c < "$LUMIA_BACKUP_PASSPHRASE_FILE") -ge 16 ]] || { echo "Passphrase must be at least 16 characters" >&2; exit 2; }
STORAGE_DRIVER="${STORAGE_DRIVER:-local}"
STORAGE_LOCAL_DIR="${STORAGE_LOCAL_DIR:-./storage}"

DB_URL="${DATABASE_URL%%\?*}"   # libpq does not accept Prisma's ?schema= parameter
STAMP="$(date -u +%Y%m%dT%H%M%SZ)"
WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT
mkdir -p "$OUT_DIR"

echo "[backup] dumping database"
pg_dump --format=custom --no-owner --no-privileges --file="$WORK/database.dump" "$DB_URL"

if [[ "$STORAGE_DRIVER" == "local" ]]; then
  echo "[backup] archiving file storage ($STORAGE_LOCAL_DIR)"
  mkdir -p "$STORAGE_LOCAL_DIR"
  tar -C "$STORAGE_LOCAL_DIR" -cf "$WORK/storage.tar" .
  STORAGE_NOTE="included"
else
  STORAGE_NOTE="not included (STORAGE_DRIVER=$STORAGE_DRIVER: use the bucket's versioning/replication)"
fi

MIGRATIONS="$(psql "$DB_URL" -Atc "SELECT string_agg(migration_name, ',' ORDER BY migration_name) FROM _prisma_migrations WHERE finished_at IS NOT NULL AND rolled_back_at IS NULL")"
AUDIT_ROWS="$(psql "$DB_URL" -Atc "SELECT count(*) FROM plat_audit_log")"
( cd "$WORK" && sha256sum database.dump $( [[ -f storage.tar ]] && echo storage.tar ) > SHA256SUMS )
cat > "$WORK/manifest.txt" <<EOF
format=lumia-backup-1
created_utc=$STAMP
storage=$STORAGE_NOTE
migrations=$MIGRATIONS
audit_rows=$AUDIT_ROWS
EOF

OUT="$OUT_DIR/lumia-backup-$STAMP.tar.enc"
echo "[backup] encrypting → $OUT"
tar -C "$WORK" -cf - manifest.txt SHA256SUMS database.dump $( [[ -f "$WORK/storage.tar" ]] && echo storage.tar ) \
  | openssl enc -aes-256-cbc -pbkdf2 -iter 600000 -salt -pass "file:$LUMIA_BACKUP_PASSPHRASE_FILE" -out "$OUT"
chmod 600 "$OUT"
( cd "$OUT_DIR" && sha256sum "$(basename "$OUT")" > "$(basename "$OUT").sha256" )
echo "[backup] done: $(du -h "$OUT" | cut -f1), audit rows $AUDIT_ROWS, storage $STORAGE_NOTE"
echo "$OUT"
