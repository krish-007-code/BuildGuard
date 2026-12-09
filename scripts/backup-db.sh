#!/usr/bin/env bash
set -euo pipefail

# BuildGuard AI — Automated PostgreSQL Logical Backup Script
# Usage: DATABASE_URL="postgresql://..." ./scripts/backup-db.sh ./backups

OUT_DIR="${1:-./backups}"
mkdir -p "$OUT_DIR"
STAMP="$(date -u +%Y%m%dT%H%M%SZ)"

if [[ -z "${DATABASE_URL:-}" ]]; then
  echo "ERROR: DATABASE_URL environment variable is required." >&2
  exit 1
fi

PG_URI="${DATABASE_URL/postgresql+psycopg:\/\//postgresql://}"
PG_URI="${PG_URI/postgresql+psycopg2:\/\//postgresql://}"
OUT_FILE="$OUT_DIR/buildguard_${STAMP}.sql.gz"

echo "Creating compressed PostgreSQL backup at $OUT_FILE ..."
pg_dump "$PG_URI" --no-owner --no-privileges | gzip -c > "$OUT_FILE"
echo "Backup complete ($(wc -c < "$OUT_FILE") bytes)."

# Retain latest 14 daily backups locally
ls -1t "$OUT_DIR"/buildguard_*.sql.gz 2>/dev/null | tail -n +15 | xargs -r rm -f
