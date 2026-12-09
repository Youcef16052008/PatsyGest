#!/usr/bin/env bash
set -euo pipefail
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ENV_FILE="${SCRIPT_DIR}/../.env"
BACKUP_DIR="${BACKUP_DIR:-/var/backups/patisgest}"
RETENTION_DAYS="${RETENTION_DAYS:-90}"
if [[ ! -f "${ENV_FILE}" ]]; then echo "[backup] ERREUR : ${ENV_FILE} introuvable." >&2; exit 1; fi
set -a; source "${ENV_FILE}"; set +a
if [[ -z "${PATISGEST_BACKUP_PASSPHRASE:-}" ]]; then echo "[backup] ERREUR : PATISGEST_BACKUP_PASSPHRASE requis." >&2; exit 1; fi
mkdir -p "${BACKUP_DIR}"; chmod 700 "${BACKUP_DIR}"
STAMP="$(TZ=Africa/Algiers date +%Y%m%d-%H%M%S)"
OUT_FILE="${BACKUP_DIR}/patisgest-pg-${STAMP}.sql.gz.enc"
SHA_FILE="${OUT_FILE}.sha256"
docker exec -i patisgest-db pg_dump -U postgres -d postgres --no-owner --no-acl | gzip -9 | openssl enc -aes-256-cbc -pbkdf2 -iter 200000 -salt -pass env:PATISGEST_BACKUP_PASSPHRASE > "${OUT_FILE}"
chmod 600 "${OUT_FILE}"; sha256sum "${OUT_FILE}" > "${SHA_FILE}"; chmod 600 "${SHA_FILE}"
find "${BACKUP_DIR}" -maxdepth 1 -type f -name 'patisgest-pg-*.sql.gz.enc*' ! -name 'patisgest-pg-??????01-*' -mtime +"${RETENTION_DAYS}" -delete
if [[ -n "${PATISGEST_OFFSITE_RSYNC:-}" ]]; then rsync -az "${OUT_FILE}" "${SHA_FILE}" "${PATISGEST_OFFSITE_RSYNC}/"; fi
echo "[backup] OK : ${OUT_FILE} ($(du -h "${OUT_FILE}" | cut -f1))"
