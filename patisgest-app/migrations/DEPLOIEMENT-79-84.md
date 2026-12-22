# Déploiement des migrations 79–84 (rattrapage du pilote resté en 78)

**Date :** 2026-12-22
**Projet :** production `evepzygucfxarpdnflzv` (`eu-west-1`, PostgreSQL 17), celui que
`NEXT_PUBLIC_SUPABASE_URL` désigne sur Vercel en production.
**État avant :** version applicative **78** (`app_schema_version`, estampillée le
2026-12-19). L'historique Supabase (`list_migrations`) s'arrêtait à
`migration_78_onboarding_oauth_et_profil_shop` : les migrations 79 à 84, présentes
dans le dépôt, n'avaient jamais été appliquées à cette base.

## Symptôme

Après déploiement de l'application attendant le schéma 84
(`VERSION_SCHEMA_REQUISE` / `VERSION_SCHEMA_MINIMALE` = 84 dans
`src/lib/schema-version.ts`), chaque page de l'espace connecté affichait :

> Base en version 78, application attend 84 : appliquer les migrations manquantes avant usage.

C'est le garde-fou F-19 de `src/app/(app)/layout.tsx` : il refuse de servir des
écrans adossés à des objets (RPC, colonnes, vues) absents d'une base ancienne.
Le message était donc exact — la panne était un **défaut d'application des
migrations**, pas un défaut du code.

## Exécution

Les migrations ont été appliquées **dans l'ordre**, chacune dans sa transaction
(échec = retour arrière complet de la migration concernée, sans toucher aux
précédentes), avec un garde-fou de version `N-1 → N` vérifié avant et après :

1. `79-phase1-m1-m2-m3-unification.sql` — SHA-256 `aebd5db6…e4e76`
2. `80-phase2-m4-m5-m6-m7-unification.sql` — SHA-256 `9f638c05…e1077`
3. `81-phase3-m8-m9-m11-m14-m15-unification.sql` — SHA-256 `e85504b2…101f16f`
4. `82-phase4-m10-m12-m13-unification.sql` — SHA-256 `f42f576e…9032a`
5. `83-phase5-m16-qodra-flow-unification.sql` — SHA-256 `9a053a3e…4ebcc`
6. `84-verrouillage-pilote-pin-flow-export.sql` — SHA-256 `64b09ae6…6588c65d1b`

Chaque fichier a été récupéré depuis le commit épinglé
`96cadd4b44e1059c0f95021edcf2cff468a355aa` (GitHub brut, extension `http` de la
base), son empreinte SHA-256 a été confrontée à `migrations/repetition.json`
avant toute exécution, puis seuls les `begin;`/`commit;` de tête et de queue ont
été retirés — même traitement que `scripts/construire-chaine-sql.mjs`.
Les fichiers SQL versionnés n'ont pas été modifiés.

> Remarque : les en-têtes des fichiers 80 à 83 annoncent encore le numéro de la
> migration précédente (« Migration 79 » dans le fichier 80, etc.). C'est un
> défaut de commentaire sans effet : les valeurs écrites dans
> `app_schema_version` sont les bonnes (80, 81, 82, 83).

## Contrôles après migration

- `public.app_schema_version.version` : **84**, lisible aussi avec le rôle
  `authenticated` — exactement la lecture que fait le layout à chaque page.
- Données intactes : 4 clients, 6 utilisateurs, 9 sites (comptages identiques
  avant/après) ; les migrations sont additives et rejouables.
- 79 : `vendre_panier(uuid,jsonb,text,text)` délègue bien à
  `vendre_panier_complet`.
- 82 : `credits_clients.site_id` présent, RPC
  `patisgest_assistant_cockpit_snapshot(uuid)` présente.
- 83 : `flow_decision_audit.decision_key` présent, RPC
  `patisgest_flow_context_snapshot(uuid)` présente.
- 84 : table `public.caisse_secrets` présente avec RLS activée, aucun `SELECT`
  pour `anon`/`authenticated`, RPC `patisgest_pin_patron_configure()` et
  `patisgest_verifier_pin_patron(uuid,text)` présentes ; aucun
  `clients.pin_patron_hash` ne subsiste (les empreintes ont été déplacées).
- Le site de production répond (`/api/health` : `ok:true`, page de connexion
  servie) et ne déploie aucun nouvel artefact : le correctif est uniquement
  côté base, le code déployé attendait déjà la 84.

## Suite du runbook — historique complété et contrôles (étape 6)

Le même jour, les six migrations ont aussi été **enregistrées dans
l'historique Supabase** (`migration_79_phase1_m1_m2_m3_unification` →
`migration_84_verrouillage_pilote_pin_flow_export`, versions horodatées
`20261222112302` → `20261222112323`), par rejeu idempotent des fichiers
exactement livrés via l'outil de migration du projet. Le rejeu a d'abord été
prouvé sans effet en local (chaîne PGlite portée à 84, puis 79→84 rejouées :
version et comptages inchangés), puis exécuté en production avec les mêmes
garde-fous (empreinte SHA-256, version jamais abaissée). Comptages avant et
après rejeu, identiques : 4 clients, 6 utilisateurs, 9 sites, 50 articles,
26 lots, 15 ventes, 38 mouvements, 4 cakes, 0 ligne `caisse_secrets`.

Contrôles complémentaires de l'étape 6 du runbook
(`docs/zero-papier/guides/DEPLOIEMENT-SCHEMA-84.md`) :

- Historique Supabase complet jusqu'à 84 (voir ci-dessus).
- `caisse_secrets` : RLS activée, aucune politique, `SELECT` réservé à
  `service_role` ; RPC PIN exécutables par `authenticated`, pas par `anon`.
- 15 RPC clés des migrations 79–84 présentes (vente, avoirs, synthèse de
  caisse, cockpit, Flow, transferts signés, PIN, conversion d'unités…).
- Les 9 vues de rôles `labo_*`/`vendeur_*` sondées par `/api/health/stack`
  sont présentes (9/9).
- Bucket Storage `patsygest-ocr` privé ; services Supabase
  (`auth`, `db`, `pooler`, `rest`, `storage`, `pg_bouncer`) `ACTIVE_HEALTHY`.
- Vercel production : déploiement `READY`/`PROMOTED` du SHA `96cadd4`
  (fusion PR #67), soit exactement le code qui attend le schéma 84.

Reste à la charge de l'exploitant (étape 7 du runbook) : la **recette
connectée** avec le compte propriétaire du pilote — connexion, vente caisse,
export, sauvegarde, mode hors-ligne. Elle exige des identifiants que
l'intervention automatisée ne détient pas ; aucun compte n'a été créé sur la
production pour la réaliser. Le projet « PatsyGest Test »
(`gmmjrzyhvihxvaqvuoxy`, schéma 69) a volontairement été laissé tel quel :
le runbook précise qu'il n'est ni un miroir de production ni un staging v78,
et qu'on ne contourne pas l'absence de branchement en y appliquant les
migrations de production.

## Prévention

La séquence correcte reste celle de la checklist : **appliquer les migrations
avant** de déployer le code qui les exige, puis contrôler
`select version from public.app_schema_version where id = 1;` et la sonde
`/api/health/stack` (champ `postgrest.detail` au format `<version>/84`).
Ne jamais « corriger » l'écart en abaissant `VERSION_SCHEMA_MINIMALE` ni en
écrivant 84 à la main dans `app_schema_version` : le marqueur doit être écrit
par les migrations elles-mêmes. Ces six migrations figurent désormais dans
l'historique `supabase_migrations` (voir « Suite du runbook » ci-dessus) ;
`app_schema_version` reste le marqueur lu par l'application au démarrage.
