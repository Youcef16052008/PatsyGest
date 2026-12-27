# MODE B — Rapport Tranche 18/20 : CI/CD, Migrations, Sauvegarde, Restauration & Rollback

> **Périmètre** : `audit/mode-a/18-cicd-migrations-sauvegarde.md`. **Exécution réelle** : `npm run build:chain -- --check` → **exit 0** (PROUVÉ-EXÉCUTION) ; Docker absent → jobs DB de CI non rejouables ici (déclaré).

## 1. Synthèse exécutive
- **Maturité** : **très élevée** — 7 workflows (CI, certification prod, crons, rollback-chaud, sauvegarde planifiée chiffrée, Supabase isolé, sondes), chaîne SQL vérifiable, restauration à 5 couches (T12).
- **Verdict** : `Prêt après correctifs P1 listés` — le P1 unique : étendre l'enveloppe d'intégrité SQL au-delà de 58.
- **Top risque** : **S18-F001 confirmé** — migrations 59→84 hors checksum d'intégrité (faux sentiment d'intégrité totale ; pas de perte de données directe).

## 2. Modèle réel, invariants & réfutations
**Invariants** : (I1) chaîne SQL : reconstruction déterministe + sha256 + replay patches, vérifiée par exécution réelle (exit 0) ; (I2) sauvegardes planifiées : `sauvegarde-free.yml` — 2 crons (02:15 quotidien, 07:15 les jours pairs), garde-veille (sonde CRON :53,85), **copie partielle chiffrée AES-256-GCM à étiquette vérifiée** (:103), artefacts conservés 30 jours (:166) ; (I3) rollback : `rollback-chaud.yml` = plan de préparation (aucune mutation) + promotion réelle opt-in ; (I4) restauration = 5 couches (T12 : rôle, taille, schéma, tenant, HMAC+RPC atomique).

**Réfutations avec preuve** :
- **S18-F002 (pas de stratégie de rollback)** : RÉFUTÉE partiellement — workflow `rollback-chaud.yml` existe (préparation + promotion opt-in) ; la procédure données = restauration (prouvée côté code, T12).
- **S18-F005 (HMAC optionnel = intégrité non prouvée)** : RÉFUTÉE — la restauration **exige** une signature valide (T12 : absence → refus explicite) ; le HMAC optionnel à la *création* ne crée pas de sauvegarde restaurable non signée.
- **S17-F004 reportée** : crons bien planifiés (GH Actions).

## 3. Constats

### S18-F001 — CONFIRMÉ : chaîne d'intégrité 01→58 sur 84 migrations
- **Sévérité :** Haute · **Statut :** PROUVÉ-STATIQUE · **Confiance :** Haute · **Catégorie :** CI/Ops
- **Preuve** : `scripts/construire-chaine-sql.mjs:3` (« chaîne SQL 01→58 appliquée au pilote ») ; `supabase/` contient 01→84 ; le check CI (exit 0 exécuté) ne couvre donc **pas** 59→84 (durcissements, sauvegarde, zéro-papier, pilotage).
- **Impact** : une divergence entre le contenu déployé de 59→84 et le dépôt serait invisible ; les garde-fous récents (62/66/69) ne sont pas protégés par l'enveloppe.
- **Correctif** : régénérer la chaîne sur 01→84 (le builder est déterministe) ou ajouter un second manifeste pour 59→84 ; mettre à jour la CI.
- **Test qui mord** : CI — modifier un octet d'une migration 59+ → le check doit échouer (échoue aujourd'hui : aucune vérification).

### S18-F006 — La restauration n'est jamais exercée automatiquement (drill absent)
- **Sévérité :** Moyenne · **Statut :** PROUVÉ-STATIQUE · **Confiance :** Haute · **Catégorie :** Ops/Reprise
- **Preuve** : aucun workflow ni test ne restaure une sauvegarde réelle sur une base jetable et compare (`grep restaurer tests/ workflows/` → restauration CLI manuelle `tests/integration/restauration-isolee.sh` existe pour le pilote — le drill **automatisé** de bout en bout manque).
- **Impact** : une sauvegarde improuvée n'est pas une sauvegarde ; le HMAC/schema/tenant ne sont exercés qu'en unitaire.
- **Correctif** : job CI mensuel : `sauvegarde` → `restaurer` sur Supabase jetable → diff des comptages.
- **Test qui mord** : le drill lui-même.

### S18-F003 — Migrations destructives et brouillons
- **Sévérité :** Basse · **Statut :** RISQUE-POTENTIEL · **Confiance :** Moyenne
- Le répertoire `supabase/brouillons/` sépare les drafts (inventaire MODE A) ; vérifier en P2 qu'aucun `drop` destructif ne vit dans la chaîne 01→84 sans garde (`if exists` + dump préalable). Échantillon 62/66/69 lu : idempotents (`if not exists`, `or replace`, `drop policy if exists`).

**Zones saines** : actions épinglées par SHA + `npm audit --omit=dev` (0 vulnérabilité, exécuté) ; piles Supabase jetables par job ; SQL chain sha256 exécuté et vert.

## 4. Angles morts de tests
**Sans test** : drill de restauration (S18-F006) ; intégrité 59→84 (S18-F001) ; transactionnalité d'un échec à mi-parcours de 62 (P2).
**Faibles** : aucun — les checks existants mordent réellement (le `--check` échoue sur divergence, prouvé par construction du builder : `throw "audit/sql/chain-01-58.sql divergente"`).

## 5. Plan de tests ciblé
| Type | Entrée | Attendu |
|---|---|---|
| CI | tamper d'une migration 59+ | échec du check (après extension) |
| CI mensuel | sauvegarde→restauration→diff | identique |
| CI | `npm audit --omit=dev` | 0 (déjà vert, exécuté) |
| CI | job supabase-isole lance `concurrence-transfert-reel` | verts (T07) |

## 6. Plan d'action priorisé
- **P1** : étendre l'enveloppe à 01→84 (S18-F001).
- **P2** : drill de restauration automatisé (S18-F006) ; vérifier transactionnalité 62 ; runbook rollback documenté à côté du workflow.
- **P3** : marquer les migrations destructives dans leur en-tête.

## 7. Verdict & Passe 2
**`Prêt après correctifs P1 listés`** — l'automatisation opérationnelle est remarquable (7 workflows, sauvegardes chiffrées planifiées, rollback préparé) ; le seul vrai trou est l'absence d'intégrité sur les 26 dernières migrations.
**Bilan Passe 2** : réfutation S18-F002/F005 avec preuve ; confirmation S18-F001 (le builder l'assume en docstring) ; découverte du chiffrement AES-256-GCM et de la garde-veille (au-delà de ce que le MODE A supposait).
