# MODE B — Rapport Tranche 15/20 : Performance Base de Données & Scalabilité

> **Périmètre** : `audit/mode-a/15-performance-db-scalabilite.md`. **Limite déclarée** : Docker absent → **aucun `EXPLAIN` réel** ; tout est `[STATIQUE]` (DDL + requêtes lues).

## 1. Synthèse exécutive
- **Maturité** : correcte — index d'exploitation dédiés, purges de tables techniques implémentées, architecture PostgREST (HTTP) sans pool de connexions à gérer.
- **Verdict** : `Prêt pour la production (ce périmètre)` (statique).
- **Top risque** : `offline_operations` sans purge ni index `created_at` ; partitionnement du journal (croissance 10 ans) à planifier.

## 2. Modèle réel, invariants & réfutations
**Invariants** : (I1) l'app parle à PostgreSQL **via PostgREST/HTTPS** (supabase-js) — pas de connexions TCP PG par requête au runtime → pas de goulot de pooling applicatif ; (I2) purges implémentées : `patisgest_purger_tables_techniques` (migration 69) cible `rate_limits` + `assistant_idempotency` (`purge-technique.ts:40-55`, déclenchée par `health/stack`) ; (I3) journal d'audit : purge **interdite avant 10 ans par trigger** (RI-06, `40:92-100`) — design réglementaire, pas un oubli ; (I4) index métier dédiés présents (`24-index-exploitation.sql`, `62:88-89 demandes_reassort (client_id, date_cible, statut)`).

**Réfutations avec preuve** :
- **S15-F007 (pooling manquant)** : RÉFUTÉE — architecture PostgREST HTTP (I1) ; la dépendance `postgres` ne sert qu'aux scripts/tests.
- **S15-F004 (journal « sans purge » = défaut)** : RÉFUTÉE en tant que défaut — la non-purge est **imposée** par le trigger RI-06 (légal). Le résidu est le partitionnement (P2, confort opérationnel).

## 3. Constats

### S15-F005 — CONFIRMÉ : `offline_operations` sans purge ni index d'ancienneté
- **Sévérité :** Moyenne · **Statut :** PROUVÉ-STATIQUE · **Confiance :** Haute · **Catégorie :** Performance/Données
- **Preuve** : `purge-technique.ts` ne cible que `rate_limits`/`assistant_idempotency` ; `offline_operations` (62:84-92) n'a que sa PK `(client_id, id)` — pas d'index `created_at`, aucune purge.
- **Impact** : croissance linéaire avec le volume d'opérations hors-ligne ; les lectures RPC (`73:1782`) ralentissent à terme.
- **Correctif** : ajouter la table à `patisgest_purger_tables_techniques` (purge > 90 j) + index `(client_id, created_at)`.
- **Test qui mord** : SQL — 10 000 vieilles opérations → la RPC reste < 50 ms (après index).

### S15-F002 — Coût RLS : sous-requêtes par politique (hypothèse non tranchable statiquement)
- **Sévérité :** Basse · **Statut :** RISQUE-POTENTIEL · **Confiance :** Basse · **Catégorie :** Performance
- Les politiques `client_id in (select …)` et les helpers `patisgest_mon_client()` sont normalement transformés en InitPlan (une évaluation par requête) — **à confirmer par `EXPLAIN` en CI** (test de volume dans le harnais jetable). Aucune table volumétrique critique n'a de politique triviale-true (une seule `using(true)`, table de version).

**Zones saines** : N+1 applicatifs : 0 `.map(await)` détecté dans `src/lib` ; import Z en RPC avec `for update` ciblé (pas de boucle client→serveur) ; pagination par `.range()` partout (jamais offset infini).

## 4. Angles morts de tests
**Sans test** : tout volume (aucun test de charge DB dans la suite locale) ; `EXPLAIN` des politiques sur les tables chaudes (`ventes`, `journal_audit`).
**Faibles** : `roadmap-vague4-db.test.mjs` — vérifier en CI qu'il injecte un volume représentatif.

## 5. Plan de tests ciblé
| Type | Entrée | Attendu |
|---|---|---|
| Volume (CI jetable) | 10 000 ventes + journal | listes < 200 ms |
| EXPLAIN (CI) | requête journal filtrée RLS | InitPlan, pas de scan par ligne |
| SQL | purge offline_operations > 90 j | implémentée + indexée |

## 6. Plan d'action priorisé
- **P1** : purge + index `offline_operations` (S15-F005).
- **P2** : partitionnement du journal par année ; `EXPLAIN` en CI.
- **P3** : GIN jsonb si un jour filtré.

## 7. Verdict & Passe 2
**`Prêt pour la production (ce périmètre)`** — statique uniquement, mais les deux risques structurels trouvés sont bornés et corrigibles en une migration.
**Bilan Passe 2** : réfutation S15-F004 (purge réglementaire par design) et S15-F007 (PostgREST) ; confirmation S15-F005 avec la découverte de `purge-technique.ts` (le mécanisme existe, la table manque à l'appel).
