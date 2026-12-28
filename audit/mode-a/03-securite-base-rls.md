# Tranche 03 — Sécurité Base de Données, Privilèges & Exécution Privilégiée

## Périmètre assigné (fichiers exacts)
- **Tous** `patisgest-app/supabase/*.sql` (**84 migrations, 01→84** — y compris le DDL dynamique des blocs `do $$`) + `audit/sql/chain-01-58.sql` (1,4 Mo, couvre 01→58 uniquement)
- `patisgest-app/src/lib/rls-probe.ts` — aide de test RLS
- `patisgest-app/src/lib/supabase/admin.ts` — usage `service_role`
- Fonctions `SECURITY DEFINER` : `simuler_recette` (17), `patisgest_mon_client/role` (05), `patisgest_journaliser`/`patisgest_audit_ligne`/`patisgest_journal_audit_immuable` (40), `creer_of` (07/16)
- `patisgest-app/supabase/{04-securite-lecture,05-ecritures,17-confidentialite-couts,19-confidentialite-familles,40-journal-audit,42-donnees-personnelles,43-unicite-lot,44-retrait-mode-carte}.sql`

## Exclusions
- Flux auth → **T01** ; RBAC applicatif → **T02** ; anti-abus → **T04** ; audit journal (exploitation) → **T19**.

## Tests à auditer
- `patisgest-app/tests/integration/auth-postgrest.mjs`
- `patisgest-app/tests/roadmap-vague4-db.test.mjs`, `tests/concurrence-transfert-reel.test.mjs`
- `patisgest-app/src/lib/rls-probe.ts` (et tests qui l'utilisent)

## Hypothèses techniques (ancrées `fichier:ligne`)

**S03-F001 · ~~CRITIQUE~~ → RÉFUTÉE AVEC PREUVE** — Hypothèse initiale : 9 tables `public` sans `enable row level security` (`alertes_vitrine, bons_transfert_signes, crm_clients, crm_ventes, dettes_fournisseurs, offline_operations, pointages_avances, sig_configurations, sig_snapshots`) détectées par diff statique des `enable row level security` littéraux. **RÉFUTATION** : `supabase/62-suite-pro-dz.sql:96-105` active RLS sur les 9 tables via **DDL dynamique** (`execute format('alter table public.%I enable row level security',t)` dans un bloc `do $$`) — invisible au grep de littéraux. La même boucle fait `revoke all ... from public,anon,authenticated` puis `grant select ... to authenticated`, suivie de politiques `suite_lecture` owner-only (`patisgest_mon_role()='proprietaire'`). `offline_operations` reçoit **aucune** policy → deny-all : lecture directe 0 ligne, écriture exclusivement via RPC résolvant `client_id` côté serveur (62:392, 73:1832, 76:2326). `sauvegarde.ts:104` exclut cette table de la sauvegarde avec la raison correcte. **Statut final : architecture saine — plus aucun constat.** *Leçon méthodologique pour T20* : toute conclusion « sans RLS » issue d'un grep doit être confrontée aux blocs `do $$ ... format(...)`.

**S03-F002 · Haute · [STATIQUE] · Sécurité/Dispo** — `supabase/04-securite-lecture.sql` crée **uniquement** des politiques `for select`. *Défaut possible* : si une table sensible (`ventes`, `clotures`, `mouvements`) n'a **aucune** politique d'écriture dans une migration ultérieure, RLS par défaut **refuse** l'INSERT/UPDATE/DELETE (fail-closed — sain pour la sécurité) **mais casse la caisse**. À vérifier qu'aucune politique d'écriture n'est *manquante* (bloque prod) ni *trop permissive* (pas de `client_id` dans `with check`).

**S03-F003 · Haute · [STATIQUE] · Sécurité** — `supabase/17-confidentialite-couts-rls.sql` `select_pc` : `client_id = public.patisgest_mon_client() and public.patisgest_mon_role() in ('proprietaire','labo')`. `patisgest_mon_client()` est **SECURITY INVOKER** (05) et exploite la RLS sur `utilisateurs`. *Condition* : sain **seulement si `utilisateurs` a RLS activée**. *Hypothèse* : vérifier `enable row level security` sur `utilisateurs` ; sinon `auth.uid()` filtre quand même par `auth_user_id`, donc toujours scopé — mais à confirmer.

**S03-F004 · Moyenne · [STATIQUE] · Sécurité/Escalation** — `supabase/05-ecritures-articles-lots.sql:18` `patisgest_mon_role()` : `select u.role from utilisateurs u where u.auth_user_id = auth.uid() limit 1`. *Défaut* : si un `auth_user_id` a **plusieurs** lignes `utilisateurs` (doublon non contraint), `limit 1` est arbitraire → un rôle élevé pourrait primer. *À confirmer* : unicité de `utilisateurs.auth_user_id` (contrainte UNIQUE ?).

**S03-F005 · Moyenne · [STATIQUE] · Sécurité** — `supabase/17` `simuler_recette` est `security definer set search_path=''` (sain) mais appelle `public.patisgest_besoins_de_version(v_client, …)` (`supabase/12`). *Hypothèse* : vérifier que `patisgest_besoins_de_version` est aussi `SECURITY DEFINER`/`set search_path=''` et non spoofable (sinon injection de schéma ou fuite de coûts).

**S03-F006 · Moyenne · [STATIQUE] · Fiabilité/Audit** — `supabase/40-journal-audit.sql` `patisgest_journaliser` : `exception when others then raise warning`. *Défaut* : l'écriture d'audit en échec est **non bloquante** (RG-01.1, « alerte jamais blocage »). *Impact* : sous stress DB, des événements d'audit sont perdus **silencieusement** (warning PostgreSQL seulement). Acceptable par conception mais à documenter en T19.

**S03-F007 · Moyenne · [STATIQUE] · Sécurité** — `admin.ts:24` `createAdminClient()` retourne **`null`** si `cleServiceTestAutorisee` échoue ou secret absent. *Défaut* : tout appelant qui utilise le résultat sans `if (!admin) …` (ex. `rate-limit-server.ts:60`, `sauvegarde`) risque un `TypeError` ou pire un fallback inattendu. *À confirmer* : tous les appelants gèrent `null`.

**S03-F008 · Moyenne · [STATIQUE] · Tests** — `rls-probe.ts` documente que les tests RLS doivent `set_config('role','authenticated')` (sinon le rôle `postgres` superuser contourne RLS). *Hypothèse* : vérifier que `tests/integration/auth-postgrest.mjs` applique bien ce préambule ; sinon les tests RLS sont **faux positifs** (ne testent rien).

**S03-F009 · Haute · [STATIQUE] · Sécurité** — `supabase/17` supprime la surcharge `creer_of(uuid,uuid,numeric,date)` (4 args) pour forcer l'idempotence `client_ref`. *Sain*. *Hypothèse* : vérifier qu'**aucune** autre fonction/RPC d'écriture sensible n'a de surcharge publique contournant une contrainte d'idempotence ou de scope. Lié T07.

**S03-F010 · Moyenne · [STATIQUE] · Sécurité** — `patisgest_mon_client()`/`mon_role()` sont `language sql stable` INVOKER ; si appelées avec `auth.uid()` NULL (anon) → NULL → politique `client_id = NULL` → 0 ligne. *Sain* (fail-closed).

**S03-F011 · Basse · [STATIQUE] · Sécurité** — `supabase/05:24` `lots_qte_positive check (qte_init>0 and qte_rest>=0)` empêche quantités négatives. *Sain*.

**S03-F012 · Info · [STATIQUE] · Sécurité** — `40` : immuabilité du journal par trigger + `set search_path=''` + révocation `anon`/`authenticated` sur les fonctions de trigger. *Sain* (modèle à suivre pour S03-F005).

## Note de couverture tests
La vérification S03-F001 est **obligatoire avant toute mise en production** : elle conditionne la sécurité inter-tenant de 9 tables. Le test `auth-postgrest.mjs` (matrice 4 personae) est le harnais idoine — ajouter un cas « tenant B lit les données du tenant A » pour chaque table listée.
