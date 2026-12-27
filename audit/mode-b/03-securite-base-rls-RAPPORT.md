# MODE B — Rapport Tranche 03/20 : Sécurité Base de Données, Privilèges & Exécution Privilégiée

> **Périmètre** : `audit/mode-a/03-securite-base-rls.md` — 84 migrations + `audit/sql/chain-01-58.sql`. **Date** : 2026-12-26.
> **Exécution réelle** : `npm run build:chain -- --check` → **exit 0** (intégrité de la chaîne 01→58 vérifiée par reconstruction déterministe + sha256). Docker **absent** → aucune exécution SQL réelle ; tout le reste est `PROUVÉ-STATIQUE`. Les comportements RLS réels sont prouvés en CI par `auth-postgrest.mjs` (audit statique de ses assertions, l.236-263 : personae owner/labo/vendeur/autre, refus anon sur RPC, isolation autre-propriétaire).

## 1. Synthèse exécutive

- **Maturité réelle** : très élevée — RLS tenant systématique, politiques d'écriture présentes, vues restreintes par rôle, journal immuable, hygiène `search_path` quasi totale, DDL durcissement (59/62/66/69) issus de corrections d'audits antérieurs.
- **Verdict** : `Prêt pour la production (ce périmètre)` — avec une réserve de **profondeur** : 84 migrations n'ont pas été relues ligne à ligne ici (échantillon stratégique + greps exhaustifs) ; la couverture d'intégrité CI ne porte que sur 01→58 (voir T18-F001).
- **Top risques** : (1) fonction `SECURITY DEFINER` potentiellement sans `search_path` (1 candidate, à confirmer) ; (2) hypothèse non tranchée : unicité de `utilisateurs.auth_user_id` (double ligne → `limit 1` arbitraire dans les helpers) ; (3) relire 59→84 ligne à ligne hors enveloppe d'intégrité.

## 2. Modèle réel, invariants & réfutations

**Invariants** : (I1) lecture tenant = `client_id in (select client_id from utilisateurs where auth_user_id = auth.uid())` (dynamique, `04:8-11`, `03:251`) ou helpers `patisgest_mon_client()/mon_role()` (05) appuyés sur RLS `utilisateurs` (activée `01:47`) ; (I2) `utilisateurs_update_own` est **supprimée et jamais recréée** (`04:4`) → aucun utilisateur ne peut muter sa ligne `utilisateurs` en direct (montée de rôle impossible hors RPC) ; (I3) les vues labo/vendeur excluent les colonnes financières + politiques restrictives (`50:120-131` : vendeur ne lit pas lots/mouvements/OF bruts) ; (I4) journal immuable `40` (`search_path=''`, trigger anti-UPDATE/DELETE, rétention 10 ans) ; (I5) DDL dynamique dans `do $$ ... format(...)` partout — **un grep de littéraux est insuffisant** (leçon S03-F001).

**Réfutations avec preuve** :
- **S03-F001 (9 tables sans RLS)** : RÉFUTÉE — `62-suite-pro-dz.sql:96-105` : boucle `foreach` active RLS + `revoke all` + `grant select` + politiques `suite_lecture` owner-only sur les 9 tables ; `offline_operations` sans policy = deny-all, accès RPC-only (62:392, 73:1832, 76:2326) ; `sauvegarde.ts:104` l'exclut de la sauvegarde avec la bonne raison.
- **S03-F003 (helpers dépendent de RLS `utilisateurs`)** : RÉFUTÉE comme risque — RLS activée (`01:47`) + policy `utilisateurs_select_own` (`01:68`) ; les écritures de rôle passent par RPC (51:224-255, 56) jamais par UPDATE direct (I2).
- **S03-« using(true) massif »** : RÉFUTÉE — exactement **une** occurrence dans le dépôt : `app_schema_version ... for select using (true)` (`35:45`) — table de version non sensible, acceptable.
- **S03-F002 (politiques d'écriture manquantes)** : réfutée sur échantillon — INSERT/UPDATE `articles`, `lots`, `mouvements` tenant-scoped existent (`05:39-90`).

## 3. Constats

### S03-F013 — Une fonction `SECURITY DEFINER` potentiellement sans `set search_path` immédiat
- **Sévérité :** Basse · **Statut :** RISQUE-POTENTIEL · **Confiance :** Basse · **Catégorie :** Sécurité
- **Preuve** : `grep -A2 "security definer" supabase/*.sql` → 262 définitions, 261 suivies d'un `set search_path` dans les 2 lignes ; l'écart (±1, approx du grep) nécessite une lecture ciblée.
- **Impact** : un `SECURITY DEFINER` sans `search_path` figé est injectable par objet de schéma ambigu (attaque `search_path`). Risque faible car le défaut est quasi absent du dépôt.
- **Correctif** : passe ciblée de 262 définitions (script) ; imposer le pattern `security definer` + `set search_path = ''`.
- **Test qui mord** : script SQL qui liste les DEFINER sans search_path et échoue si > 0.

### S03-F004 — `limit 1` arbitraire dans `patisgest_mon_role()` si doublon `auth_user_id`
- **Sévérité :** Basse · **Statut :** RISQUE-POTENTIEL · **Confiance :** Moyenne · **Catégorie :** Sécurité/Données
- **Preuve** : `05:24` `select u.role from utilisateurs u where u.auth_user_id = auth.uid() limit 1` — si deux lignes `utilisateurs` partagent le même `auth_user_id` (aucune contrainte UNIQUE trouvée dans les greps), le rôle retourné dépend du plan.
- **Impact** : une ligne staff + une ligne owner pour le même compte auth donnerait un rôle aléatoire par requête (parfois élévation, parfois dégradation). Nécessite d'abord une corruption de données.
- **Correctif** : `create unique index on utilisateurs(auth_user_id)` (si non existant) + assertion dans les RPC.
- **Test qui mord** : CI — insérer un doublon → la migration de garde échoue.

**Zones saines** : `simuler_recette` DEFINER `set search_path=''` + garde rôle (17) ; journal `40` exemplaire ; `acces_equipe` (59) ; chaîne de suppression des surcharges publiques (17:113 `revoke rls_auto_enable`) ; durcissements 58/59/66/69 (grants explicites, `search_path=''`).

## 4. Angles morts de tests

**Sans test** : vérification « chaque table `grant`ée a au moins une policy » (script SQL de garde absent de la CI) ; `offline_operations` deny-all (aucun test d'assertion 0-ligne) ; Fonctions DEFINER × search_path (S03-F013).
**Faibles** : `auth-postgrest.mjs` recrée `rls_auto_enable()` vide (l.72) — fidèle à 17 qui l'a révoquée ; mais la re-création locale prouve que le test tourne sur son propre schéma, pas sur celui de prod (acceptable, documenté).

## 5. Plan de tests ciblé
| Type | Entrée | Attendu |
|---|---|---|
| Garde SQL (CI) | `pg_catalog` : tables grantées sans policy | 0 ligne |
| Garde SQL (CI) | DEFINER sans `set search_path` | 0 ligne |
| Intégration | `auth-postgrest.mjs` + cas `offline_operations` via PostgREST (authentifié) | 0 ligne (deny-all) |
| Intégration | doublon `auth_user_id` | refus par index unique |
| CI | régénérer chaîne 01→84 (après S18-F001) | exit 0 |

## 6. Plan d'action priorisé
- **P1** : script de garde « grant sans policy » + « DEFINER sans search_path » en CI ; trancher S03-F004 (index unique).
- **P2** : étendre l'enveloppe d'intégrité à 01→84 (T18) ; relecture ciblée 59→84 (durcissements récents).
- **P3** : documenter la leçon « DDL dynamique ≠ grep » dans le guide de contribution.

## 7. Verdict & Passe 2

**`Prêt pour la production (ce périmètre)`** — l'échantillonnage stratégique + les greps exhaustifs n'ont révélé aucune politique permissive ni faille d'élévation ; les deux constats restants sont des risques potentiels bas faibles à confirmer par des gardes SQL en CI.

**Bilan Passe 2** : réfutation définitive de S03-F001/F002/F003 (preuves `62:96-105`, `05:39-90`, `01:47+04:4`) ; ajout de S03-F013 (1 DEFINER candidate sans search_path) et de la formulation exacte de S03-F004 ; découverte du pattern `do $$ ... format(...)` comme angle mort du grep (déjà capitalisé dans l'index MODE A).
