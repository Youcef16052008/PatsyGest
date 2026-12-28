# Tranche 15 — Performance Base de Données & Scalabilité

## Périmètre assigné (fichiers exacts)
- `patisgest-app/supabase/*.sql` — index (49 `create index` détectés), requêtes des RPC, prédicats RLS
- `patisgest-app/supabase/{06,09,27,40,46,62}.sql` — volumétrie attendue élevée (ventes, journal, commandes)
- `patisgest-app/src/lib/supabase/{server,admin}.ts` — patterns de requêtes depuis l'app
- Goulots multi-tenant (RLS `patisgest_mon_client()` sur chaque requête)

## Exclusions (hors périmètre)
- Sécurité des politiques → **T03**. Types/contraintes → **T08**.

## Tests à auditer
- `patisgest-app/tests/roadmap-vague4-db.test.mjs` (volumétrie de test réaliste ?)
- `patisgest-app/tests/concurrence-transfert-reel.test.mjs`

## Hypothèses techniques (ancrées `fichier:ligne`)

**S15-F001 · Haute · [STATIQUE] · Performance/Index** — 49 index déclarés pour ~47+ tables et de nombreuses colonnes `client_id` : vérifier que **chaque** FK/colonne de filtrage fréquente (`client_id`, `auth_user_id`, `created_at`, `statut`) a un index, surtout dans les tables à forte croissance (`ventes`, `journal_audit` (10 ans de rétention !), `mouvements`, `offline_operations`). Sans index composé `(client_id, created_at desc)`, la liste journal dégrade tout le tenant.

**S15-F002 · Haute · [STATIQUE] · Performance/RLS** — Chaque requête paie les prédicats RLS : `patisgest_mon_client()` est une **sous-requête SQL STABLE** sur `utilisateurs` — exécutée par ligne si le planner ne la met pas en cache (le prédicat `client_id = public.patisgest_mon_client()` est normalement *InitPlan* une fois par requête, mais le kombiné avec `patisgest_mon_role() in ('proprietaire','labo')` sur les tables coûteux peut empêcher les index). *Vérifier* : `explain` sur une requête journal filtrée (statique : noter l'hypothèse, pas de DB disponible).

**S15-F003 · Moyenne · [STATIQUE] · Performance/N+1** — Les RPC qui bouclent (`creer_of` consommations, import Z, import historique) : vérifier que les boucles PL/pgSQL utilisent des inserts **ensemblistes** (`insert ... select`) et non ligne à ligne pour les volumes (import Z = des centaines de lignes par fichier).

**S15-F004 · Moyenne · [STATIQUE] · Performance/Retention** — `40-journal-audit.sql` : rétention 10 ans **sans partitionnement ni purge** visible : table d'audit qui grossit sans borne → tout index btree grossit, vacuum long, les exports journal ralentissent. *Correctif* : partitionnement par année ou archive froide à N années.

**S15-F005 · Moyenne · [STATIQUE] · Performance/Offline** — `62-suite-pro-dz.sql:84` `offline_operations` : PK `(client_id,id)`, aucune colonne `created_at` indexée — la purge des opérations vieilles (sync réussi) est-elle planifiée ? Table append-only sans purge = croissance infinie.

**S15-F006 · Moyenne · [STATIQUE] · Performance/Scalabilité** — Vérifier les colonnes `jsonb` (`payload`, `resultat`, snapshots SIG) : un `jsonb` indexé GIN absent rend tout filtrage dans le payload séquentiel — acceptable si jamais filtré, dangereux si l'app filtre `payload->>'articleId'`.

**S15-F007 · Basse · [STATIQUE] · Performance/Connexions** — `supabase/server.ts` crée un client par requête (cookie handlers) : pas de pooling explicitement configuré côté app (Supabase gère via Pooler). Vérifier l'usage du mode transaction (port pooler) dans les config runtime — sinon chaque Server Action ouvre une connexion directe (scaling > 100 users simultanés).

## Note de couverture tests
**[STATIQUE UNIQUEMENT]** — aucun `EXPLAIN` n'est exécutable ici (pas de DB réelle). Les tests DB du repo montent une Supabase jetable : un test de volume (10 000 ventes → journal < 200 ms) est ajoutable au harnais existant.
