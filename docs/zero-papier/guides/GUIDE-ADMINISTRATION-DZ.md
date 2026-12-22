# Guide d'administration — migrations, sauvegarde, santé

**Cible : schéma 66** · ce guide s'adresse au technicien qui installe ou dépanne une instance
PâtisGest. Il décrit les procédures réellement exécutées, pas une théorie.

---

## 1. Ordre des migrations — ne jamais improviser

L'ordre est **numérique** (`01`, `02`, … `66`, `67`), et c'est le seul ordre valable. Le
constructeur de chaîne trie explicitement sur le préfixe numérique, jamais sur le nom complet :

```bash
cd patisgest-app
node scripts/construire-chaine-sql.mjs --check   # écrit rien, vérifie la chaîne déjà publiée
```

Il produit `audit/sql/chain-01-58.sql` (nom historique, la chaîne va bien au-delà de 58) et ses
12 fragments, en retirant les `begin;`/`commit;` isolés et en qualifiant `pgcrypto` dans
`extensions`. Une empreinte SHA-256 par fichier est écrite dans `audit/sql/chain-01-58.meta.json`
et **revérifiée** : une migration modifiée après livraison casse le `--check`. C'est voulu.

> **Attention au piège :** `patisgest-app/migrations/repetition.json` porte la mention
> « REPETITION UNIQUEMENT — noms des brouillons uniques, **pas un ordre de déploiement** ». Il ne
> faut donc pas s'en servir pour décider quoi jouer, seulement pour retrouver le draft qui a
> produit un nom de migration. L'ordre, lui, est dans le préfixe numérique.

- Une migration livrée est **append-only** : un correctif est une **nouvelle** migration, jamais
  une réécriture.

### Le piège de la production (à retenir)

La production `evepzygucfxarpdnflzv` était en **version 65 alors que la 64 n'avait jamais été
jouée**. Son historique de migrations saute de la 63 à la 65. Conséquence : la table
`charges_factures` n'existait pas, et la migration 66 **échouait en bloc**.

Deux mesures ont été prises :

1. La 66 ne fait plus confiance à une liste de tables figée : sa fonction de restauration
   filtre sur `to_regclass` (`v_presentes`).
2. La migration **67** (`67-charges-factures-rattrapage.sql`) recrée la table manquante de façon
   idempotente.

> **Règle :** après une migration appliquée « à la main » hors historique, vérifier l'état réel
> de la base avant de se fier à `app_schema_version`.

## 2. Appliquer une migration en production

Procédure employée et vérifiée pour la 66 :

1. **Pousser la branche** : le fichier doit être lisible à une révision SHA précise sur GitHub.
2. **Vérifier l'empreinte avant d'exécuter.** Le fichier est chargé par `http_get`, son SHA-256
   comparé à celui du manifeste ; tout écart lève et **n'écrit rien**.
3. **Retirer les `begin;` / `commit;` du fichier** si l'outil exécute déjà dans une transaction :
   sinon `0A000` (*EXECUTE of transaction commands*). Le fichier reste, lui, inchangé.
4. **Contrôler après coup**, jamais avant :

   ```sql
   select max(version) from public.app_schema_version;                     -- attendu : 66
   select count(*) from information_schema.columns
    where table_schema='public' and table_name='clotures'
      and column_name='shift_label';                                       -- attendu : 1
   select count(*) from information_schema.columns
    where table_schema='public' and table_name='ventes'
      and column_name in ('remise_da','emballage_da','emballage_libelle','paiements_detail'); -- 4
   ```

5. **Vérifier que les données n'ont pas bougé** (comptages avant/après). La 66 est additive :
   aucun comptage métier ne doit changer.

### Cas particulier : base dont l'historique ne correspond pas au schéma

C'est l'état du projet **pilote** (« PatsyGest Test »). Deux voies :

- **Voie douce** — `apply_migration` fichier par fichier, dans l'ordre du manifeste. Ne marche
  que si le socle est complet (elle a échoué à partir de la 62, faute de tables `sig_*`,
  `pointages_avances`, `crm_*`, `alertes_vitrine`, `bons_transfert_signes`, `offline_operations`).
- **Voie rejeu** — reconstruction complète du schéma `public` à partir de la chaîne assemblée.
  Script versionné : `patisgest-app/scripts/rejouer-chaine-pilote.sql`.

> **Le rejeu détruit le schéma `public`.** Il n'est acceptable que sur un projet **vide** ou
> sauvegardé. Il exige trois garde-fous, tous présents dans le script : révision SHA explicite
> (jamais une branche), **empreinte MD5 vérifiée avant le `drop`**, et sauvegarde/restauration de
> `public.rls_auto_enable()` — que le `drop` détruit et que la chaîne ne recrée pas.

## 3. Sauvegarde et restauration

- **Sauvegarde applicative** : `/api/sauvegarde` exporte les tables métier listées dans
  `src/lib/sauvegarde.ts` (`ORDRE_RESTAURATION`). La liste compte **44 entrées**, `clients` compris : `charges_factures` y figure depuis la 64, le reste vient de la 65 et de la 66.
- **La restauration est refusée hors propriétaire** et vérifie l'appartenance inter-tenant
  (`patisgest_verifier_references_tenant_dump`). Une sauvegarde d'un établissement ne peut pas
  être restaurée dans un autre.
- **La restauration ignore ce qui existe déjà** (`on conflict do nothing`) : elle complète, elle
  n'écrase pas.

> **Limite :** aucun `pg_dump` automatique n'est réalisé par l'application. Un point de retour
> complet se prend côté Supabase (sauvegarde managée) — c'est un geste d'hébergeur, pas de
> l'interface. Le snapshot de référence du pilote est
> `patisgest-app/migrations/snapshots/pilote-v38-2026-11-23.md` (comptages d'avant, à comparer).

## 4. Sonde de santé protégée

`GET /api/health/stack` — **non publique**, exige `CRON_SECRET` (en-tête `Authorization: Bearer`
ou `x-cron-secret`). Elle renvoie des statuts et des booléens, jamais de secret ni de corps de
réponse Supabase.

Ce qu'elle vérifie :

| Contrôle | Attendu |
|---|---|
| `application` | 200 |
| `auth` | 200 |
| `postgrest` | 200 **et** version de schéma ≥ `VERSION_SCHEMA_MINIMALE` (61) |
| `role_views` | les 9 vues `labo_*` / `vendeur_*` répondent en 200 (`labo_articles`, `labo_lots`, `labo_recette_versions`, `labo_ordres_fabrication`, `labo_cakes`, `labo_bons_commande`, `labo_ventes_quantites`, `vendeur_lots`, `vendeur_ordres_fabrication`) |
| `storage` | bucket `patsygest-ocr` accessible **et privé** (`public === false`) |

> **À comprendre :** la sonde compare à la version **minimale** (61), pas à la version attendue
> (66). Une base en 65 passerait donc la sonde. C'est délibéré — les migrations 62 à 66 sont
> additives — mais cela signifie qu'**un vert de la sonde ne prouve pas que la base est en 66**.

## 5. Ce que l'application exige au démarrage

`src/lib/schema-version.ts` :

```ts
export const VERSION_SCHEMA_REQUISE = 66;    // version attendue par ce build
export const VERSION_SCHEMA_MINIMALE = 61;   // en dessous : refus d'afficher l'app
```

Le layout applicatif appelle `verifierVersionSchema(…, VERSION_SCHEMA_MINIMALE)` : une base plus
ancienne que 61 affiche un message explicite au lieu d'écrans vides.

## 6. Retour arrière

Il n'existe **pas de migration inverse**. Trois niveaux, du moins cher au plus lourd :

| Niveau | Geste | Ce qu'on récupère |
|---|---|---|
| 1 | Redéployer le déploiement Vercel précédent | l'interface d'avant, la base reste en 66 (additive) |
| 2 | Restaurer un dump pris avant migration | l'état complet, au prix des données saisies depuis |
| 3 | Corriger par une migration suivante | le cas normal : on n'annule pas une migration, on la corrige |

Procédure détaillée : `audit/RUNBOOK-ROLLBACK.md`.

> **Attention :** ce runbook cite des identifiants de déploiement Vercel (`dpl_…`) qui ne sont
> plus ceux d'aujourd'hui. Ne pas les recopier : relire la liste des déploiements avant toute
> promotion (voir §8).

> **Ne jamais** tenter un `drop` d'une colonne ajoutée par la 66 en production : l'application
> déployée peut la lire, et `patisgest_restaurer_sauvegarde_interne` la référence.

## 7. Incidents fréquents

| Symptôme | Cause probable | Geste |
|---|---|---|
| `3F000 no schema has been selected to create in` | `execute` hérite d'un `search_path` vide | `perform set_config('search_path','public, extensions',true)` avant l'`execute` |
| `0A000 EXECUTE of transaction commands` | fichier contenant `begin;`/`commit;` exécuté dans une transaction | retirer ces lignes, pas réécrire le fichier |
| `22P02 invalid input syntax for type bytea` | `md5(texte::bytea)` : PostgreSQL applique la syntaxe d'entrée `bytea` | utiliser `md5(texte)` (base en UTF-8) |
| `42883 function public.rls_auto_enable(…) does not exist` | `drop schema public cascade` a détruit l'utilitaire Supabase | restaurer la fonction avant tout rejeu |
| Migration 66 refusée : « Corps saisir_cloture inattendu » | le corps installé a été modifié hors manifeste | réconcilier à la main, ne pas forcer |
| Écran *Charges* en notice « sera active dès que la migration 64… » | table `charges_factures` absente | appliquer la 67 |

Le journal complet de ces incidents (reproduits puis corrigés) est dans
`audit/RAPPORT-PILOTE-66.md` §2 et §6.

## 8. Déploiement de l'interface (Vercel)

Le code et la base sont deux choses distinctes, et cette distinction a déjà coûté une
incompréhension : au 2026-12-05, la base était en **66** alors que le déploiement de production
tournait encore le commit `main` `4223672`. Le décalage a été résorbé le **2026-12-06** par la
fusion de la PR #48 (voir le tableau ci-dessous).

| Élément | Valeur (2026-12-06) |
|---|---|
| Projet Vercel | `patsy-gest` (`prj_UpFyCGQfqxP4BsO5JPAmWboeBp1z`) |
| Équipe | `team_Zs0MWAYqYN2fjolkybUsUqbK` |
| Déploiement de production | `dpl_EXTW2u9EoWdZnQQaNfPCabVRpAQc` = `main@1bc9a83` (READY/PROMOTED, alias `patsy-gest.vercel.app`) |
| Déploiement précédent (retour arrière) | `dpl_9u9w1woEbeyWRLzAh87TbGP4n7fy` = `main@4223672`, `isRollbackCandidate: true` |
| Variable d'environnement production | projet Supabase `evepzygucfxarpdnflzv` |

**Ce qu'il faut retenir**

- Un déploiement de branche **ne sert pas** le domaine de production. Les correctifs d'écran
  de la branche sont visibles sur l'alias de préversion, pas sur `patsy-gest.vercel.app`.
- La production ne change qu'après une **fusion dans `main`** (le dépôt utilise des merge
  commits « Merge pull request #N »), ce qui déclenche un nouveau déploiement.
- Avant de promouvoir un déploiement vers la production, vérifier qu'il est **READY** et qu'il a
  été construit sur le commit attendu — pas sur un commit `main` antérieur.
- Après promotion, contrôler `GET /api/health/stack` (avec `CRON_SECRET`) : un 200 sur
  `postgrest` signifie que l'application atteint la base, pas qu'elle est en 66.

> **Ne pas** redéployer depuis un environnement local : le build dépend des variables Vercel.
