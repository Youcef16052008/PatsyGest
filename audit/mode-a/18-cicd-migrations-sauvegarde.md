# Tranche 18 — CI/CD, Migrations, Sauvegarde, Restauration & Rollback

## Périmètre assigné (fichiers exacts)
- `patisgest-app/.github/workflows/ci.yml` — pipeline complet (SHA-pinné, Supabase jetables, Playwright, b2-mesures)
- `patisgest-app/scripts/construire-chaine-sql.mjs` + `audit/sql/chain-01-58.{sql,meta.json}` + `chunks/`
- `patisgest-app/supabase/` — **84 migrations** (01→84) + sous-dossiers `brouillons/`, `assistant/`, `verifications/`
- `patisgest-app/src/app/api/sauvegarde/route.ts`, `sauvegarde/restaurer/route.ts`, `src/lib/sauvegarde*.ts`
- `patisgest-app/supabase/62-suite-pro-dz.sql`, `63-cohesion-sauvegarde-et-liaisons.sql` (cohérence sauvegarde)

## Exclusions (hors périmètre)
- Secrets/vars → **T17**. Intégrité contenu sauvegarde → **T12**.

## Tests à auditer
- `patisgest-app/tests/smoke-http.mjs`, `preview-http.mjs` (stages CI)
- `scripts/audit-b2-reel.mjs` (audit prod opt-in)

## Hypothèses techniques (ancrées `fichier:ligne`)

**S18-F001 · Haute · PROUVÉ-STATIQUE · CI/Intégrité** — `scripts/construire-chaine-sql.mjs:3` : « chaîne SQL **01→58** appliquée au pilote » alors que `supabase/` contient **84 migrations**. Les migrations **59→84** (26 fichiers, dont 62/63/64/66/69/76/82/83/84 — modules pro, sauvegarde, zero-papier, pilotage) sont **hors enveloppe d'intégrité** : aucun checksum ne lie leur contenu au déploiement. *DRIFT* : la CI `build:chain -- --check` donne un faux sentiment d'intégrité totale. *Correctif* : régénérer la chaîne sur 01→84 ou documenter explicitement le périmètre.

**S18-F002 · Moyenne · [STATIQUE] · CI/Rollback** — `ci.yml` : jobs de déploiement vérifiés (SHA-pinné, npm audit) ; **aucune stratégie de rollback à chaud** visible (Vercel rollback manuel ?). La restauration de sauvegarde est le seul chemin de retour arrière données — et elle est destructive (écrase le tenant). Vérifier qu'une procédure documentée existe côté runbook (sinon : P2).

**S18-F003 · Moyenne · [STATIQUE] · CI/Migrations** — Les migrations 01→58 sont **idempotentes partiellement** (`if not exists`, `or replace`) ; vérifier un échantillon de 59→84 pour les mêmes garanties, plus : toute migration **destructive** (`drop column/table`) est-elle marquée/gardée en `brouillons/` ? Un `drop` accidentel appliqué au pilote = perte de données prod.

**S18-F004 · Moyenne · [STATIQUE] · CI/Parité** — `ci.yml` monte des Supabase jetables (isolated-integration matrix + parcours-e2e) : vérifier que la version Supabase locale == version prod (variable d'image figée), sinon les tests valident un moteur différent (divergence de comportement RLS/planner).

**S18-F005 · Moyenne · PROUVÉ-STATIQUE · Fiabilité/Sauvegarde** — `sauvegarde.ts` : empreinte **FNV-1a 32 bits** (non cryptographique) + `signature_hmac?` optionnel (produit par `sauvegarde-hmac.ts` si `BACKUP_HMAC_SECRET` défini). *DRIFT* : les sauvegardes créées avant l'introduction du HMAC (ou sans secret) circulent avec `signature_hmac` absent — la restauration accepte-t-elle ces records sans signature ? (cœur S12-F001). *Impact* : l'« intégrité de sauvegarde » n'est prouvée que pour les sauvegardes post-HMAC.

**S18-F006 · Moyenne · [STATIQUE] · Fiabilité/Restauration** — Aucun test d'intégration visible qui **restaure une sauvegarde réelle** sur la Supabase jetable et compare les données. Sans ce test, la procédure de restauration est **improuvée** (règle : une sauvegarde non restaurée en test n'est pas une sauvegarde). *Correctif* : job CI mensuel `restore-drill` (sauvegarde → restauration → diff).

**S18-F007 · Basse · [STATIQUE] · CI/Couverture** — `b2-mesures` (mesures prod opt-in, `workflow_dispatch`) et `scripts/audit-b2-reel.mjs` : vérifier que l'audit prod ne **projette** aucun secret dans les logs (redaction), et qu'il est bien opt-in (pas de déclenchement auto).

**S18-F008 · Basse · [STATIQUE] · CI/Migrations transaction** — Vérifier que les migrations multi-énoncés critiques (62 : 9 tables + DDL dynamique) sont encapsulées (`begin/exception`) ou assumées réexécutables — un échec à mi-parcours de 62 laisse le schéma à moitié migré (9 tables sans politique complète).

## Note de couverture tests
La CI est **au-dessus de la moyenne** (SHA-pin, audit, e2e réel, SQL check) mais son périmètre d'intégrité SQL s'arrête à la migration 58 et la restauration de sauvegarde n'est jamais exercée : les deux priorités de cette tranche.
