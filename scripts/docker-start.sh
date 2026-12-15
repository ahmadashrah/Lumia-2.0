#!/bin/sh
# Container entrypoint for the Docker quick trial. Generates keys once (kept in the /data volume),
# applies migrations (non-destructive `migrate deploy`), creates the first CEO account, then starts.
set -eu
SECRETS=/data/secrets.env
mkdir -p /data/storage
if [ ! -f "$SECRETS" ]; then
  umask 077
  node -e 'const c=require("crypto");console.log("LUMIA_MASTER_KEY="+c.randomBytes(32).toString("base64"));console.log("LUMIA_SESSION_SECRET="+c.randomBytes(32).toString("base64"))' > "$SECRETS.tmp"
  mv "$SECRETS.tmp" "$SECRETS"
  echo "[lumia] Generated encryption keys in the app-data volume. Keep that volume: without its keys, saved credentials and MFA cannot be decrypted."
fi
set -a
. "$SECRETS"
set +a

case "${1:-web}" in
  web)
    npx prisma migrate deploy
    LUMIA_CEO_BOOTSTRAP_FILE=/data/first-login.txt npx tsx prisma/seed.ts
    exec npx next start -H 0.0.0.0 -p 3000
    ;;
  worker)
    exec npx tsx scripts/worker.ts
    ;;
  *)
    exec "$@"
    ;;
esac
