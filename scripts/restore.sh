#!/usr/bin/env bash
# LUMIA restore: decrypts a backup made by backup.sh, verifies its checksums and restores it into an EMPTY database
# and an EMPTY storage directory, then verifies the result (row counts, migrations, audit hash chain).
#
# Usage:  npm run restore -- <backup.tar.enc> --target-db <postgresql-url> --target-storage <dir>
# Requires: LUMIA_BACKUP_PASSPHRASE_FILE.
#
# Safety: this script never overwrites data. It refuses a target database that already contains tables and a storage
# directory that is not empty. To recover production, create a NEW empty database and directory, restore into them,
# check the verification output, then point the application to them (README → Restore).
set -euo pipefail
umask 077

BACKUP="${1:-}"; shift || true
TARGET_DB=""; TARGET_STORAGE=""
while [[ $# -gt 0 ]]; do
  case "$1" in
    --target-db) TARGET_DB="$2"; shift 2 ;;
    --target-storage) TARGET_STORAGE="$2"; shift 2 ;;
    *) echo "Unknown argument: $1" >&2; exit 2 ;;
  esac
done
[[ -f "$BACKUP" ]] || { echo "Backup file not found" >&2; exit 2; }
[[ -n "$TARGET_DB" && -n "$TARGET_STORAGE" ]] || { echo "--target-db and --target-storage are required" >&2; exit 2; }
: "${LUMIA_BACKUP_PASSPHRASE_FILE:?LUMIA_BACKUP_PASSPHRASE_FILE is required}"
DB_URL="${TARGET_DB%%\?*}"

if [[ -f "$BACKUP.sha256" ]]; then
  [[ "$(sha256sum "$BACKUP" | cut -d' ' -f1)" == "$(cut -d' ' -f1 "$BACKUP.sha256")" ]] || { echo "[restore] REFUSED: the backup file does not match its .sha256 (damaged or altered)" >&2; exit 3; }
fi

TABLES="$(psql "$DB_URL" -Atc "SELECT count(*) FROM pg_tables WHERE schemaname='public'")"
[[ "$TABLES" == "0" ]] || { echo "[restore] REFUSED: the target database is not empty ($TABLES tables). Restore only into a new, empty database." >&2; exit 4; }
if [[ -d "$TARGET_STORAGE" ]] && [[ -n "$(ls -A "$TARGET_STORAGE")" ]]; then
  echo "[restore] REFUSED: the target storage directory is not empty." >&2; exit 4
fi

WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT
echo "[restore] decrypting"
if ! openssl enc -d -aes-256-cbc -pbkdf2 -iter 600000 -pass "file:$LUMIA_BACKUP_PASSPHRASE_FILE" -in "$BACKUP" 2>/dev/null | tar -C "$WORK" -xf - 2>/dev/null; then
  echo "[restore] REFUSED: the backup could not be decrypted (wrong passphrase or damaged file)" >&2; exit 3
fi
grep -q '^format=lumia-backup-1$' "$WORK/manifest.txt" 2>/dev/null || { echo "[restore] REFUSED: not a LUMIA backup" >&2; exit 3; }
( cd "$WORK" && sha256sum -c --quiet SHA256SUMS ) || { echo "[restore] REFUSED: checksum mismatch inside the backup" >&2; exit 3; }
cat "$WORK/manifest.txt"

echo "[restore] restoring database"
pg_restore --no-owner --no-privileges --exit-on-error --single-transaction -d "$DB_URL" "$WORK/database.dump"

mkdir -p "$TARGET_STORAGE"
if [[ -f "$WORK/storage.tar" ]]; then
  echo "[restore] restoring file storage → $TARGET_STORAGE"
  tar -C "$TARGET_STORAGE" -xf "$WORK/storage.tar"
fi

echo "[restore] verifying"
EXPECTED_AUDIT="$(grep '^audit_rows=' "$WORK/manifest.txt" | cut -d= -f2)"
EXPECTED_MIGRATIONS="$(grep '^migrations=' "$WORK/manifest.txt" | cut -d= -f2)"
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
DATABASE_URL="$TARGET_DB" STORAGE_LOCAL_DIR="$TARGET_STORAGE" EXPECTED_AUDIT_ROWS="$EXPECTED_AUDIT" EXPECTED_MIGRATIONS="$EXPECTED_MIGRATIONS" \
  npx tsx "$SCRIPT_DIR/verify-restore.ts"
