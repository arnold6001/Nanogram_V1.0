#!/usr/bin/env bash
# Off-site PostgreSQL backup script for Nanogram.
# Usage:
#   export DATABASE_URL="postgres://user:pass@host:5432/nanogram?sslmode=require"
#   export BACKUP_DIR="./pg-backups"
#   export RETENTION_DAYS=30
#   bash scripts/backup-postgres.sh
#
# Never hardcode DATABASE_URL or credentials in this script.
# Store snapshots off-site (e.g. encrypted S3/R2 bucket, Backblaze B2, or encrypted local drive).

set -euo pipefail

if [[ -z "${DATABASE_URL:-}" ]]; then
  echo "Error: DATABASE_URL environment variable is required." >&2
  exit 1
fi

if ! command -v pg_dump >/dev/null 2>&1; then
  echo "Error: pg_dump is not installed. Install postgresql-client first." >&2
  exit 1
fi

BACKUP_DIR="${BACKUP_DIR:-./pg-backups}"
RETENTION_DAYS="${RETENTION_DAYS:-30}"
TIMESTAMP="$(date -u +"%Y%m%dT%H%M%SZ")"
OUT_FILE="${BACKUP_DIR}/nanogram-${TIMESTAMP}.sql.gz"
TMP_FILE="${OUT_FILE}.tmp"

mkdir -p "${BACKUP_DIR}"
chmod 700 "${BACKUP_DIR}"

echo "[backup] Dumping PostgreSQL database to ${OUT_FILE}..."
# Custom flags avoid ownership/ACL mismatches when restoring into a fresh managed database.
pg_dump "${DATABASE_URL}" \
  --no-owner \
  --no-acl \
  --clean \
  --if-exists \
  --format=plain \
  | gzip -9 > "${TMP_FILE}"

# Verify gzip stream integrity before replacing/finalizing
gzip -t "${TMP_FILE}"
mv "${TMP_FILE}" "${OUT_FILE}"
chmod 600 "${OUT_FILE}"

SIZE="$(du -h "${OUT_FILE}" | cut -f1)"
echo "[backup] Verified snapshot created: ${OUT_FILE} (${SIZE})"

# Optional off-site upload examples (uncomment and configure your own destination):
# aws s3 cp "${OUT_FILE}" "s3://YOUR_PRIVATE_BACKUP_BUCKET/nanogram/$(basename "${OUT_FILE}")" --sse AES256
# rclone copy "${OUT_FILE}" "remote:nanogram-backups/"

# Prune local snapshots older than RETENTION_DAYS
find "${BACKUP_DIR}" -maxdepth 1 -type f -name 'nanogram-*.sql.gz' -mtime "+${RETENTION_DAYS}" -delete
echo "[backup] Complete. Retention policy: ${RETENTION_DAYS} days."
echo "[backup] Restore with: gunzip -c \"${OUT_FILE}\" | psql \"\$DATABASE_URL\""
