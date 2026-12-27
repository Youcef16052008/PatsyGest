# MODE B — Rapport Tranche 02/20 : Autorisation, Matrice des Rôles & Isolation Multi-Tenant

> **Périmètre** : `audit/mode-a/02-autorisation-rbac-tenant.md`. **Branche** : `arena/ba201e8f-patsygest`. **Date** : 2026-12-26.
> **Exécution réelle partagée** : `npm ci` ✅ · `npm test` → **1515 tests, 1507 pass, 0 fail, 8 skipped** (415 s) · Docker **absent** → tests d'intégration DB (`auth-postgrest.mjs`) non exécutables ici, audités **statiquement** (verts en CI, garde `PATSYGEST_DISPOSABLE` l.22).

## 1. Synthèse exécutive

- **Maturité réelle** : élevée. RBAC centralisé pur et fail-closed, garde serveur unique, verdict d'accès équipe calculé **par le serveur** (RPC), création de comptes staff derrière une validation schéma + `estProprietaireSeul` + RPC service_role, et l'isolation réellement garantie par RLS côté base.
- **Verdict** : `Prêt pour la production (ce périmètre)`.
- **Top risques** : (1) absence de test unitaire de la matrice `permissions.ts` (36 combinaisons rôle×module) ; (2) la couverture « chaque action privileged a un garde » vérifiée par balayage, pas exhaustivement action par action.
- **Actions immédiates** : ajouter le test unitaire de matrice ; balayage exhaustif P2.

## 2. Modèle réel, invariants & hypothèses réfutées

**Invariants (code seul)** : (I1) `canAccessModule` fail-closed — `Object.hasOwn` + défaut `false`, propriétaire passe-tout (`permissions.ts:50-55`) ; (I2) tout rôle ≠ propriétaire est refusé par `estProprietaireSeul` (remplace 16 tests inline dupliqués, `permissions.ts:103-110`) ; (I3) `requireAuthorizedContext` = session **ET** `canWrite` (`server-guard.ts:20-31`) ; (I4) le verdict d'accès équipe vient de `patisgest_verifier_acces_equipe` (serveur), erreur → `INDISPONIBLE` fail-closed (`staff-access-server.ts:16-23,44-56`) ; (I5) l'isolation tenant est **doublée** par RLS (`acces_equipe_patron` owner-only + `acces_equipe_lecture_propre` = sa propre ligne par e-mail, `59-correctifs-audit-forensique.sql:1128-1143`).

**Hypothèses réfutées avec preuve** :
- **S02-F001 (IDOR via repli `acces_equipe`)** : RÉFUTÉE — le `.from("acces_equipe").eq("client_id", clientId)` (`staff-access-server.ts:76-86`) est filtré par RLS côté base : un staff ne lit **que sa propre ligne** (policy `acces_equipe_lecture_propre`, `59:1134-1143`), un non-propriétaire non-visé ne lit rien via `acces_equipe_patron` (`for all`, `59:1128-1131`). Le paramètre `clientId` ne peut pas élargir la lecture.
- **S02-F003 (verdict client forgeable)** : RÉFUTÉE — `grep evaluateStaffAccess src` → 0 consommateur hors définition ; `tempAccessUntil` n'est jamais source d'autorité client ; le verdict serveur reste `INDISPONIBLE` sur panne.
- **S02-F004 (mass-assignment rôle/site à la création de compte)** : RÉFUTÉE — `creerCompteEquipe` : garde `estProprietaireSeul` (`actions-equipe-comptes.ts:62-67`), validation par module dédié `equipe-comptes-validation` (:74-81), écriture via **RPC service_role 69** avec `p_role` validé et détection `23514`/`role_utilisateur invalide` (:183-205) ; reset mot de passe et sites également owner-only (:249-309).

## 3. Constats

### S02-F002 — Couverture des gardes vérifiée par balayage, pas action par action
- **Sévérité :** Basse · **Statut :** PROUVÉ-STATIQUE (partiel) · **Confiance :** Moyenne · **Catégorie :** Sécurité
- **Preuve** : balayage des 34 `actions-*.ts` par grep des symboles de garde : 2 fichiers à 0 occurrence directe — `actions-locale.ts` utilise `requireAnyRoleContexte()` (garde via module commun, `journal-actions-communs`, vérifié l.12) ; `actions-rejoindre.ts` : `demanderRattachement` est **public par conception** (demande de rattachement), `repondreRattachement` passe par `clientVerifie()` + RPC `equipe_*` (décision serveur, erreur → message neutre).
- **Défaut** : le grep ne prouve pas l'absence de faille dans les 32 autres fichiers (une action peut contenir un garde faible). **Impact** : résiduel, faible — RLS limite la portée de toute omission applicative.
- **Correctif** : balayage exhaustif + test « toute action exportée appelle un garde » (lint maison).
- **Test qui mord** : générer l'AST des actions exportées sans garde → échoue aujourd'hui (au moins 0 attendu).

### S02-F009 — Matrice RBAC sans test unitaire dédié
- **Sévérité :** Moyenne · **Statut :** PROUVÉ-STATIQUE · **Confiance :** Haute · **Catégorie :** Tests
- **Preuve** : aucun `permissions.test.*` dans `tests/` ni `src/lib/` (grep) ; la matrice n'est exercée qu'indirectement (`auth-postgrest.mjs:241-246` en CI : labo ne lit pas les articles bruts, voit `labo_articles` sans `pv_ht`, isolation autre-propriétaire ; e2e `flow-role-privacy.spec.mjs`).
- **Impact** : une régression silencieuse de `MODULE_ROLES` passerait la suite locale.
- **Correctif** : test unitaire 3 rôles × 12 modules + `canWrite/canReadCosts/canManagePrices/estProprietaireSeul` (pure, sans mock).
- **Test qui mord** : inverser 2 entrées de la matrice → échoue.

**Zones saines (2 lignes)** : `owner-switch.ts` HMAC complet (T01) ; `permissions.ts` pur sans dépendance (testable) ; `acces_equipe` : écriture owner-only + lecture propre — modèle exemplaire ; `roleDisponible` borné par flag global constant.

## 4. Angles morts de couverture de tests

**Sans aucun test** : matrice RBAC unitaire (S02-F009) ; « chaque action privileged → garde » ; le repli `lireAccesEquipeServeur` (RPC absente) — jamais exercé sans migration 63.
**Faibles/découplés** : `auth-postgrest.mjs` ( excellent mais **CI-only**, pas dans `npm test`) ; e2e `flow-role-privacy` : vérifier en Passe 2 qu'il couvre vendeur→coûts et labo→caisse (les 2 interdits majeurs).

## 5. Plan de tests ciblé

| Type | Entrée | Attendu |
|---|---|---|
| Unitaire | Matrice 3×12 + fonctions `can*` | table attendue exacte |
| Unitaire | `evaluateStaffAccess` horaires/tempAccess (pur) | refus hors horaire, temp access honorée |
| Intégration CI | staff lit `acces_equipe` d'un autre client_id | 0 ligne (RLS) |
| Sécurité | vendeur appelle action export/sauvegarde | 403/refus uniforme |
| E2E | labo → `/caisse` | redirect tableau-de-bord |

## 6. Plan d'action priorisé
- **P1** : test unitaire matrice RBAC (S02-F009) ; balayage exhaustif gardes (S02-F002).
- **P2** : test du repli `lireAccesEquipeServeur` sans RPC ; intégrer `auth-postgrest.mjs` à un job PR rapide.
- **P3** : renommer les fallbacks `boutique-1`/`Boutique principale` en valeurs explicites `unknown`.

## 7. Verdict & Passe 2

**`Prêt pour la production (ce périmètre)`** — la défense est en profondeur : même une omission applicative est bornée par RLS owner/staff ; aucun IDOR ni escalade trouvé sur le périmètre.

**Bilan Passe 2** : ajout de S02-F009 (matrice sans test) ; réfutation **avec preuve** de S02-F001/S02-F003/S02-F004 (policies `59:1128-1143`, consommateurs `evaluateStaffAccess`, module de validation + RPC 69) ; précision que `actions-locale` est gardé via module commun (faux négatif du grep Passe 1).
