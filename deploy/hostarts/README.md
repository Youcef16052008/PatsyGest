# PâtisGest — Guide de déploiement souverain sur Hostarts (Datacenter Alger)

Cette pile déploie **PâtisGest** en conformité **Loi 18-07 / Loi 25-11 (ANPDP)**, **Loi 18-05** et **CTCA Art. 51 bis (2027)** à 100 % sur le territoire algérien, dans une architecture légère à **5 services (~1,3 Go de RAM)**.

## 1. Prérequis serveur Hostarts
- **VPS recommandé :** Hostarts Alger **4 Go RAM / 2 vCPU minimum** (6–8 Go recommandé au-delà de 10 boutiques), Ubuntu 24.04 LTS.
- **DNS (`.com.dz` requis par la Loi 18-05 pour la vitrine) :**
  - `A` `patisgest.com.dz` → IP de votre VPS Hostarts
  - `A` `*.patisgest.com.dz` → IP de votre VPS Hostarts (vitrines boutiques)
  - `A` `api.patisgest.com.dz` → IP de votre VPS Hostarts (Auth + PostgREST)

## 2. Installation en 6 commandes
```bash
git clone <votre-depot> /opt/patisgest
cd /opt/patisgest
sudo bash deploy/hostarts/scripts/setup-vps.sh /opt/patisgest
cd /opt/patisgest/deploy/hostarts
cp .env.hostarts.example .env
chmod 600 .env
node scripts/generate-secrets.mjs
# -> Collez les secrets générés dans .env et remplissez NEXT_PUBLIC_EDITEUR_* (RC/ANAE, NIF, NIS, adresse)
docker compose up -d --build
docker exec -i patisgest-db psql -U postgres -d postgres -v ON_ERROR_STOP=1 < ../../audit/sql/chain-01-58.sql
docker compose restart rest
source .env
curl -fsS -H "Authorization: Bearer ${CRON_SECRET}" "https://${APP_DOMAIN}/api/health/stack" | jq .
```

> Note : `audit/sql/chain-01-58.sql` contient la chaîne complète du dépôt — 01 → dernière migration (85 à date) ; le nom de fichier est historique, la couverture est vérifiée par `meta.dernier_fichier`.

## 3. Restauration d'une sauvegarde chiffrée (test recommandé chaque mois)
```bash
source /opt/patisgest/deploy/hostarts/.env
sha256sum -c /var/backups/patisgest/patisgest-pg-YYYYMMDD-HHMMSS.sql.gz.gcm.sha256
PATSYGEST_BACKUP_PASSPHRASE="$PATISGEST_BACKUP_PASSPHRASE" node /opt/patisgest/patisgest-app/scripts/coffre-sauvegarde.mjs dechiffrer /var/backups/patisgest/patisgest-pg-YYYYMMDD-HHMMSS.sql.gz.gcm /tmp/restore-check.sql.gz
gzip -t /tmp/restore-check.sql.gz && gunzip -c /tmp/restore-check.sql.gz > /tmp/restore-check.sql
# Anciennes copies (.enc, AES-CBC) : openssl enc -d -aes-256-cbc -pbkdf2 -iter 200000 -pass env:PATISGEST_BACKUP_PASSPHRASE -in <fichier>.enc | gunzip > /tmp/restore-check.sql
```

## 4. Checklist légale Algérie avant facturation commerciale
1. Renseigner `NEXT_PUBLIC_EDITEUR_*` (RC ou Carte Auto-Entrepreneur ANAE, NIF, NIS, adresse) et vérifier `/mentions-legales`.
2. Déposer votre déclaration préalable sur le portail **ANPDP** et renseigner `NEXT_PUBLIC_ANPDP_REF`.
3. Ne pas activer de clés cloud hors Algérie (`GEMINI_API_KEY`, `TWILIO_*`) avec des données personnelles clients : l'OCR local `fra+ara+eng` tourne 100 % sur votre VPS Hostarts.
4. Tester l'export d'archive fiscale signée `/api/export/dgi` depuis *Paramètres → Avancé*.
