#!/usr/bin/env bash
# Creates the dedicated test database (idempotent). Requires local superuser access to PostgreSQL.
set -euo pipefail
sudo -u postgres psql -tc "SELECT 1 FROM pg_roles WHERE rolname='lumia'" | grep -q 1 || sudo -u postgres psql -c "CREATE USER lumia WITH PASSWORD 'lumia_dev' CREATEDB;"
sudo -u postgres psql -tc "SELECT 1 FROM pg_database WHERE datname='lumia_test'" | grep -q 1 || sudo -u postgres psql -c "CREATE DATABASE lumia_test OWNER lumia;"
echo "lumia_test ready"
