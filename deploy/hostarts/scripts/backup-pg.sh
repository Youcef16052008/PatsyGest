#!/usr/bin/env bash
# =============================================================================
# PâtisGest — Sauvegarde PostgreSQL chiffrée AES-256-GCM + empreinte SHA-256
# Conservation légale Algérie (6 à 10 ans, Code de commerce & CTCA Art. 51 bis)
# =============================================================================
set -euo pipefail
umask 077

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "${SCRIPT_DIR}/../../.." && pwd)"
COFFRE_SCRIPT="${REPO_ROOT}/patisgest-app/scripts/coffre-sauvegarde.mjs"
ENV_FILE="${SCRIPT_DIR}/../.env"
BACKUP_DIR="${BACKUP_DIR:-/var/backups/patisgest}"
RETENTION_DAYS="${RETENTION_DAYS:-90}"

if [[ ! -f "${ENV_FILE}" ]]; then
  echo "[backup] ERREUR : ${ENV_FILE} introuvable." >&2
  exit 1
fi
if [[ ! -f "${COFFRE_SCRIPT}" ]]; then
  echo "[backup] ERREUR : ${COFFRE_SCRIPT} introuvable." >&2
  exit 1
fi

set -a
# shellcheck disable=SC1090
source "${ENV_FILE}"
set +a

if [[ -z "${PATISGEST_BACKUP_PASSPHRASE:-}" || "${#PATISGEST_BACKUP_PASSPHRASE}" -lt 32 ]]; then
  echo "[backup] ERREUR : PATISGEST_BACKUP_PASSPHRASE requis (32 caractères minimum) pour chiffrer les archives en AES-256-GCM." >&2
  exit 1
fi

mkdir -p "${BACKUP_DIR}"
chmod 700 "${BACKUP_DIR}"

TMP_BASE="/dev/shm"
if [[ ! -d "${TMP_BASE}" || ! -w "${TMP_BASE}" ]]; then
  TMP_BASE="${TMPDIR:-/tmp}"
fi
TMP_PLAIN=""
TMP_VERIFY=""
trap 'rm -f "${TMP_PLAIN:-}" "${TMP_VERIFY:-}"' EXIT

STAMP="$(TZ=Africa/Algiers date +%Y%m%d-%H%M%S)"
OUT_FILE="${BACKUP_DIR}/patisgest-pg-${STAMP}.sql.gz.gcm"
SHA_FILE="${OUT_FILE}.sha256"

TMP_PLAIN="$(mktemp -p "${TMP_BASE}" patisgest-pg-plain.XXXXXX)"
docker exec -i patisgest-db pg_dump -U postgres -d postgres --no-owner --no-acl \
  | gzip -9 > "${TMP_PLAIN}"

PATSYGEST_BACKUP_PASSPHRASE="${PATISGEST_BACKUP_PASSPHRASE}" \
  node "${COFFRE_SCRIPT}" chiffrer "${TMP_PLAIN}" "${OUT_FILE}"
rm -f "${TMP_PLAIN}"
TMP_PLAIN=""

# Vérification authentifiée (étiquette GCM + intégrité gzip) avant publication
TMP_VERIFY="$(mktemp -p "${TMP_BASE}" patisgest-pg-verify.XXXXXX)"
PATSYGEST_BACKUP_PASSPHRASE="${PATISGEST_BACKUP_PASSPHRASE}" \
  node "${COFFRE_SCRIPT}" dechiffrer "${OUT_FILE}" "${TMP_VERIFY}"
gzip -t "${TMP_VERIFY}"
rm -f "${TMP_VERIFY}"
TMP_VERIFY=""

chmod 600 "${OUT_FILE}"
sha256sum "${OUT_FILE}" > "${SHA_FILE}"
chmod 600 "${SHA_FILE}"

# Nettoyage des sauvegardes locales quotidiennes expirées (conserve toujours le 1er de chaque mois)
find "${BACKUP_DIR}" -maxdepth 1 -type f \( -name 'patisgest-pg-*.sql.gz.gcm*' -o -name 'patisgest-pg-*.sql.gz.enc*' \) \
  ! -name 'patisgest-pg-??????01-*' \
  -mtime +"${RETENTION_DAYS}" -delete

# Copie hors-serveur optionnelle (autre serveur algérien via rclone ou rsync)
if [[ -n "${PATISGEST_OFFSITE_RSYNC:-}" ]]; then
  rsync -az "${OUT_FILE}" "${SHA_FILE}" "${PATISGEST_OFFSITE_RSYNC}/"
fi

echo "[backup] OK (AES-256-GCM vérifié) : ${OUT_FILE} ($(du -h "${OUT_FILE}" | cut -f1))"
