#!/usr/bin/env bash
set -euo pipefail
APP_ROOT="${1:-/opt/patisgest}"
echo "[1/5] Mise à jour système & fuseau horaire Africa/Algiers..."
timedatectl set-timezone Africa/Algiers || true
apt-get update -y
apt-get install -y ca-certificates curl gnupg ufw fail2ban openssl jq cron
echo "[2/5] Pare-feu UFW (uniquement SSH 22, HTTP 80, HTTPS 443)..."
ufw default deny incoming; ufw default allow outgoing; ufw allow OpenSSH; ufw allow 80/tcp; ufw allow 443/tcp; ufw --force enable
echo "[3/5] Activation Fail2ban SSH..."
systemctl enable --now fail2ban
echo "[4/5] Installation Docker Engine + Compose v2 (si absent)..."
if ! command -v docker >/dev/null 2>&1; then curl -fsSL https://get.docker.com | sh; systemctl enable --now docker; fi
echo "[5/5] Planification Cron : alertes connectivité (5 min) + sauvegarde chiffrée (02:30 Alger)..."
CRON_FILE="/etc/cron.d/patisgest-hostarts"
cat > "${CRON_FILE}" <<CRON
SHELL=/bin/bash
PATH=/usr/local/sbin:/usr/local/bin:/sbin:/bin:/usr/sbin:/usr/bin
TZ=Africa/Algiers
*/5 * * * * root set -a; source ${APP_ROOT}/deploy/hostarts/.env; set +a; curl -fsS -X POST -H "Authorization: Bearer \${CRON_SECRET}" "https://\${APP_DOMAIN}/api/cron/connectivite" >/dev/null 2>&1
30 2 * * * root ${APP_ROOT}/deploy/hostarts/scripts/backup-pg.sh >> /var/log/patisgest-backup.log 2>&1
CRON
chmod 644 "${CRON_FILE}"; chmod +x "${APP_ROOT}/deploy/hostarts/scripts/backup-pg.sh" || true
echo "Durcissement VPS terminé. Voir deploy/hostarts/README.md"
