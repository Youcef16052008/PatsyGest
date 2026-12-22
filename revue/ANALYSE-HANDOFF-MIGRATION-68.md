# Analyse du handoff « Migration 68 — Solidification Intégrité Complète »

> Analyse demandée : « analyse and applicate ». Ce document conclut qu'une
> **application verbatim est impossible sans régression**, identifie ce qui est
> réellement utile à porter, et propose un plan adapté.
>
> Références : dépôt `Youcef16052008/PatsyGest`, branche `arena/7a8d5951-patsygest`,
> commit de base `1a0f20c`. Preuves = `fichier:ligne` du dépôt.
>
> Ligne de base mesurée avant toute modification :
> **1157 tests, 1150 réussis, 0 échec, 7 ignorés** ; chaîne SQL
> `CHECK OK files=67 bytes=779465`.

---

## 1. Verdict

Le handoff décrit une **lignée différente** du dépôt. Il a été rédigé contre une
base où « Migration 67 » était le dernier état et où `68-solidification-integrite-complete.sql`
n'existait pas. **Dans ce dépôt, la migration 68 existe déjà** — sous un autre
nom, avec un autre contenu, et elle est déjà en production logique :

| Élément attendu par le handoff | État réel du dépôt |
|---|---|
| `supabase/68-solidification-integrite-complete.sql` (2257 l., SHA `e0a458d4…`) | **absent** |
| Migration 68 = dernier fichier | **`68-solidification-backend-et-bases.sql`** (1834 l.) est le 68 |
| `migrations/repetition.json` : 67 entrées, 68 = « solidification-backend » | **déjà le cas** |
| `schema-version.ts` → `VERSION_SCHEMA_REQUISE = 68` | **déjà à 68** (`src/lib/schema-version.ts:14,16`) |
| Chaîne audit `files=67`, version 68 | **déjà `files=67`, `version=68`** |
| `tests/chaine-rejouable.test.mjs` nommé « 01→67 » | **déjà ainsi** |
| `tests/solidification-68-db.test.mjs` | **existe déjà** (668 l.) et teste *l'autre* 68 |
| `tests/inventaire-surface.json` (226 l., sans `restaurer/route.ts`) | **226 l. mais avec d'autres actions** (43 lignes différentes) |
| Suite de référence « 1071/1072 » | **1157 tests** dans le dépôt |

Conséquence : **les étapes 1.1, 1.2, 5.1, 5.2 à 5.14 ne sont pas applicables
telles quelles**. Elles écraseraient des fichiers qui portent déjà l'état « 68 »
du dépôt, refermeraient des gardes (`canWrite`), et remplaceraient des tests
par des versions plus faibles.

---

## 2. Conflits bloquants (preuves)

### C1 — Numéro 68 déjà pris → collision de numéros SQL
`tests/migrations-repetition.test.mjs` interdit tout numéro dupliqué et figé la
séquence. Créer `68-solidification-integrite-complete.sql` à côté de
`68-solidification-backend-et-bases.sql` fait échouer :
- `migrations-repetition.test.mjs` (`Numéro SQL dupliqué`),
- `schema-complet.test.mjs`, `vague4-inventaire.test.mjs`,
  `pglite-benchmark.test.mjs`, `roadmap-vague4-db.test.mjs`
  (`fichiers.at(-1) === '68-solidification-backend-et-bases.sql'`, `files=67`),
- la reconstruction `audit/sql/chain-01-58.sql` (le handoff attend
  `bytes=851796`, la chaîne réelle en fait `779465`).

→ **La nouvelle migration doit être numérotée 69**.

### C2 — Le handoff réintroduit une vente non atomique (contradiction interne)
- Étape 0 promet : « POS fallback preservation … keep `vendre_panier` →
  `vendre_article` fallback for plain single-item cash sales so
  `tests/vague2-actions.test.mjs` (H07-04) passes ».
- Mais `tests/vague2-actions.test.mjs:41-57` (H07-04) exige l'**inverse** :
  quand `vendre_panier_complet` est absente (`PGRST202`), `sellCart` doit
  renvoyer `Migration SQL 68 requise` et avoir émis **exactement 1 RPC** —
  pour `cheque_virement` **et** pour `especes`.
- Le `actions-caisse.ts` fourni (étape 4.2) bascule sur `vendre_panier` puis
  `vendre_article` en espèces 1 article → **H07-04 échoue**.

Le commentaire de H07-04 est explicite : « aucune vente non atomique si la
migration 68 est absente ». Le handoff affaiblit donc une garantie atomique
existante. État actuel conforme : `src/lib/actions-caisse.ts:33` appelle
`vendre_panier_complet` en premier.

### C3 — Owner-Switch : le handoff omet 2 fichiers de tests
Les étapes 5.2–5.14 ne remplacent pas `tests/schema-complet.test.mjs` ni
`tests/matrice-app-schema.test.mjs` (absents du handoff : il n'en cite que 13).
Ces deux tests figent la liste exacte des vues :
- `tests/schema-complet.test.mjs:42` → exactement **9** vues (sans `vendeur_ventes`) ;
- `tests/matrice-app-schema.test.mjs:158,167` → liste incluant `vendeur_ventes`.

Les deux ne peuvent pas être satisfaits simultanément aujourd'hui ;
`vendeur_ventes` a été ajoutée par le 68 du dépôt. Toucher aux 10 vues de rôles
exige de mettre ces 2 fichiers + `tests/confidentialite-roles-db.test.mjs` à jour
**en même temps**.

### C4 — Réécrire `vendre_panier_complet` sans surveiller la signature
Le handoff fournit une version à 10 arguments dont `p_emballage_libelle`, et
`actions-caisse.ts` envoie déjà `p_emballage_libelle`
(`src/lib/actions-caisse.ts:40-52`). La 68 du dépôt (`supabase/68-…:824`) doit
être relue avant tout `create or replace`, sinon `PGRST202` = caisse cassée.

### C5 — Messages d'erreur et clés de retour divergents
Le handoff impose ailleurs des chaînes accentuées
(`'Référence étrangère inter-tenant détectée dans %.% : restauration refusée.'`)
alors que le dépôt, déjà migré, utilise les variantes non accentuées
(`supabase/66-…:1024` : `'Reference etrangere inter-tenant detectee dans %.% : restauration refusee.'`).
Le handoff lui-même interdit ces variantes dans ses tests (`/inter-tenant|autre etablissement/i`).
Même divergence sur les clés : `patisgest_sorties_tiroir_jour` renvoie
`especes_attendues` (`supabase/68-…:478`) ; `produire_lot_du_jour` renvoie
`of_id/lot_id/numero`, pas `via_of/duplicate` — or l'action fournie lit
`res?.via_of` et `res?.duplicate` (étape 4.17) → message de succès faux.

### C6 — Écrasement de gardes de rôle
Les étapes 3.4 / 4.x suppriment plusieurs contrôles présents :
`ctx.mode !== "supabase"` (chemin démo) et surtout
`if (!ctx || !canWrite(ctx.role))` dans `createArticle`
(`src/lib/actions-stock.ts:27`), remplacé par un simple `ctx.mode`. Le modèle
suivi dans le dépôt est « refus de rôle **avant** tout appel base »
(`canWrite` / `canReadCosts`), pas seulement `mode === "supabase"`.

---

## 3. Ce qui manque VRAIMENT dans le dépôt (à porter)

Le handoff a du contenu utile que ce dépôt n'a pas. Par ordre de valeur /
risque :

| # | Apport | État dépôt | Valeur |
|---|---|---|---|
| 1 | `patisgest_en_restauration()` + suppression du flood d'audit pendant restauration + **1 seule** ligne `restauration_sauvegarde` | `patisgest_en_restauration` **absent** ; `patisgest_restaurer_sauvegarde_interne` (`supabase/66-…:1033`) ne journalise rien et aucun trigger n'est neutralisé | ⭐⭐⭐ (invariant Loi 18-07) |
| 2 | Plafond des avoirs espèces = espèces réellement encaissées | absent ; `supabase/68-…:451-471` somme `avoirs.total_ttc` sans plafond | ⭐⭐⭐ (bug caisse réel) |
| 3 | Règlements de crédits **espèces** dans le tiroir (`patisgest_reglements_credits_especes_jour` + `enregistrer_reglement_credit` à 5 args `mode`/`site_id`) | `enregistrer_reglement_credit` a **3** args (`supabase/46-…:66-70`) ; le tiroir ignore les règlements | ⭐⭐⭐ |
| 4 | Prorata TVA **exact par taux** sur remise | **taux synthétique blendé** (`supabase/68-…:1154-1155`) | ⭐⭐⭐ (compta) |
| 5 | Gardes restauration sur triggers (`lier_recette_catalogue`, `suite_cloture_avances`) | absentes → la restauration re-déclenche la logique métier | ⭐⭐ |
| 6 | Owner-Switch : `proprietaire` sur les 10 vues de rôles | **cassé** : `50-roles-permissions-vues.sql:259,279` = `'vendeur'` seulement, `63-…:52` = `'labo'` seulement | ⭐⭐⭐ (fonctionnalité annoncée) |
| 7 | `POST /api/sauvegarde/restaurer` (16 Mio, propriétaire, rate-limit) + câblage panneau | absent : le panneau utilise encore les Server Actions | ⭐⭐ (limite 4.25 Mo) |
| 8 | `creer_article_catalogue` / `creer_charge_facture` (RPC labo-safe) | absents (le labo écrit en direct + `.select()`), risque `labo_sans_finance` | ⭐⭐ |
| 9 | `modifier_total_credit_client` / `annuler_credit_client` atomiques | absents | ⭐⭐ |
| 10 | `enregistrer_dette_grossiste` préservant `montant_regle_da` | absent (upsert client) | ⭐ |
| 11 | Purge `patisgest_rate_limits` / `assistant_idempotency` | absent | ⭐ |
| 12 | `patisgest_purger_tables_techniques` service_role, `equipe_provisionner_membre_admin` | absents | ⭐ |

> Note : `offline_operations(client_id, id, auth_user_id, kind, payload, resultat)`
> (`supabase/62-…:84-93`) est compatible avec les RPC idempotentes proposées.
> `enregistrer_ajustement_inventaire(..., p_dlc)` existe déjà en 6 args
> (`supabase/68-…:1257`) : utile pour `appliquer_inventaire_physique_lot`.
> `produire_fournee_rapide` (`supabase/68-…:1736`) existe déjà et rend
> `produire_lot_du_jour` en grande partie redondant.

---

## 4. Risques mesurables si on applique verbatim

1. **Caisse** : perte du repli atomique (C2) → régression de sûreté.
2. **Tests** : ~10 fichiers hors handoff cassés (C1, C3) ; le handoff réécrit
   13 tests alors que le dépôt en compte 196.
3. **Chaîne audit** : les `sha256`/`bytes` figés du handoff ne correspondront
   jamais (`audit/sql/chain-01-58.meta.json`), et `certification-contrats.test.mjs`
   vérifie `meta.fichiers === 67` et `meta.marqueurs === 67`.
4. **Inventaire RPC** : `schema-complet.test.mjs:31` compare **exactement** les
   fonctions `SECURITY DEFINER` exécutables à `tests/inventaire-rpc.json` ;
   chaque nouvelle RPC `grant execute` doit y être classée, sinon échec.
5. **Doublons fonctionnels** : `produire_lot_du_jour` & `valider_ligne_demain_labo`
   dupliquent `produire_fournee_rapide` et `creer_of` + `traiter_demandes_reassort`
   déjà utilisés par les actions.

---

## 5. Plan adapté proposé (migration **69**)

**Étape A — Migration 69 « solidification-integrity-complete »** (additive)
1. `patisgest_en_restauration(uuid)` + neutralisation audit dans
   `patisgest_audit_ligne()` et `patisgest_audit_terrain_dz()`.
2. `patisgest_restaurer_sauvegarde_interne` : verrou (déjà là), gardes triggers,
   **+1 ligne** `restauration_sauvegarde`, ordre `recettes_libres` résilient.
3. `patisgest_avoirs_especes_jour` (plafonné au cash) et
   `patisgest_reglements_credits_especes_jour` ; câblage dans
   `valider_tiroir_jour` et `suite_cloture_avances` en **conservant**
   `remboursements_especes_da` (asserté par `solidification-68-db.test.mjs`).
4. `enregistrer_reglement_credit(uuid,numeric,text,text,uuid)` : `drop function`
   de la version 3 args puis recréation (comme le fait déjà le 68 du dépôt).
5. `vendre_panier_complet` : prorata TVA par taux (remplace le taux blendé),
   signature 10 args **relue depuis le 68 réel**.
6. `creer_article_catalogue`, `creer_charge_facture`, `modifier_total_credit_client`,
   `annuler_credit_client`, `enregistrer_dette_grossiste`,
   `equipe_provisionner_membre_admin`, `patisgest_purger_tables_techniques`.
7. Les 10 vues de rôles : `proprietaire` ajouté, rédaction financière inchangée.
8. `app.version → 69`.

**Étape B — Application**
9. `src/lib/actions-credits.ts` : `payCreditCloud(…, mode, siteId)` + 2 RPC admin
   (en **ajoutant** `mode`/`siteId` optionnels, sans casser les appels existants).
10. `src/lib/actions-stock.ts` : `createArticle` → RPC, **en gardant** `canWrite`.
11. `src/lib/actions-charges.ts` : `createExpenseBillAction` → RPC.
12. `src/lib/actions-dz-terrain.ts` : `upsertWholesalerDebtCloudAction` → RPC.
13. `src/lib/actions-caisse.ts` : **inchangé** sur l'ordre des RPC (C2).

**Étape C — Route de restauration 16 Mio**
14. `src/app/api/sauvegarde/restaurer/route.ts` + panneau + `inventaire-surface.json`
    (regénérable via `node tests/inventaire-surface.mjs --update`).

**Étape D — Manifeste et chaîne**
15. `migrations/repetition.json` (+69), `audit/sql/**` régénéré par
    `node scripts/construire-chaine-sql.mjs`,
    `VERSION_SCHEMA_REQUISE/MINIMALE = 69`,
    `tests/inventaire-rpc.json`, et les assertions `files=67` → `68`
    (`chaine-rejouable`, `vague4-inventaire`, `pglite-benchmark`,
    `roadmap-vague4-db`, `schema-complet`, `matrice-app-schema`).

**Étape E — Preuves**
16. `tests/solidification-69-db.test.mjs` : réécrit **pour cette lignée**
    (pas le fichier du handoff), couvrant : audit silencieux + 1 ligne,
    plafond avoirs, règlements crédits espèces dans le tiroir, prorata TVA,
    Owner-Switch 10 vues, RPC labo-safe, idempotence `offline_operations`.
17. `npm run typecheck && npm run lint && npm run test` → 0 échec,
    puis `npm run build`.

---

## 6. Décisions à valider avant d'écrire du SQL

1. **Numérotation** : 69 (recommandé, seul compatible avec les 196 tests) —
   ou renommer l'actuel 68, ce qui invalide les `sha256` figés et l'historique.
2. **C2** : conserver H07-04 (repli refusé, atomique) — recommandé — ou
   réintroduire le repli non atomique du handoff.
3. **Périmètre** : A+B+C (12 ports, ~1 migration + 6 fichiers + 1 route + 1 suite)
   ou A seulement (SQL), ou A+B (sans la route 16 Mio).

---

## 7. Livré (état final vérifié)

Décisions appliquées : **migration 69**, **atomicité conservée** (`sellCart` intact),
**périmètre complet** (SQL + Server Actions + route 16 Mio + panneau + chaîne + tests).
Aucune migration `01..68` n'a été modifiée ; tout est additif dans
`supabase/69-solidification-integrite-complete.sql`.

**Lignée régénérée** : `migrations/repetition.json` (+69, sha256 réel),
`audit/sql/**` reconstruit (`node scripts/construire-chaine-sql.mjs --check` →
`files=68 bytes=865805 sha256=e9ce619c…`), `VERSION_SCHEMA_REQUISE/MINIMALE = 69`,
et toutes les assertions de version/fichiers alignées (`chaine-rejouable`,
`vague4-inventaire`, `pglite-benchmark`, `roadmap-vague4[-db]`,
`certification-contrats`, `schema-version-db`, `solidification-68-db`,
`retrait-mode-carte-db`, `audit-correctifs-64`, `durcissement-forensique-58`,
`integration/auth-caisse-68`).

**Preuves** :
- `npm test` → **1174 tests, 1167 pass, 0 échec, 7 skipped** (baseline : 1150 pass).
- `npx tsc --noEmit` → 0 ; `npm run lint` → 0 ; `npm run build` → 0
  (route `ƒ /api/sauvegarde/restaurer` bien enregistrée).
- La chaîne complète (y compris les brouillons 101–128) rejoue sans erreur sur PGlite.

**Deux défauts réels trouvés par les tests pendant l'intégration** (corrigés dans la 69) :
1. `patisgest_guard_sorties_tiroir` rendait la main au propriétaire **avant** le
   contrôle « jour clôturé » : un propriétaire pouvait modifier une caisse déjà
   clôturée. Le verrou vaut désormais pour tous les rôles ; seules les
   restrictions de catégorie/date restent propres au vendeur.
2. `creer_charge_facture` acceptait `p_site_id = null` (`p_site_id is not null and
   not exists …`), donc une facture de charge sans caisse. Le site est maintenant
   obligatoire **et** soumis à `patisgest_site_autorise`.

**Écart assumé sur la numérotation interne** : `tests/inventaire-rpc.json` n'a pas
été touché. `schema-complet.test.mjs` ne rejoue que `historique + brouillons`
(01–23 puis 24–57 + 101–128) : les RPC de la 69 n'y apparaissent pas, et la
surface `SECURITY DEFINER` de la 69 est vérifiée par `solidification-69-db.test.mjs`
(aucun `anon`, une seule signature par nom, deux fonctions réservées au
`service_role`).

---

## 8. Compléments de la seconde passe (100 %)

Trois RPC créées par la 69 n'avaient **aucun appelant** : c'est exactement la
surface `SECURITY DEFINER` morte que le dépôt s'interdit. Elles sont désormais
câblées, et les tests qui suivaient l'ancien comportement ont été mis à jour.

| RPC | Appelant | Effet |
|---|---|---|
| `maj_prix_achat_matiere` | `updateRawMaterialPurchasePriceAction` | lots actifs + historique dans **une** transaction (l'ancien code faisait deux écritures et pouvait laisser des lots au nouveau coût sans historique) |
| `equipe_provisionner_membre_admin` | `creerCompteEquipe` | profil + affectations atomiques, sites filtrés par type de rôle ; le rollback applicatif et son cas « profil sans accès » disparaissent |
| `patisgest_purger_tables_techniques` | `src/lib/purge-technique.ts` → cron connectivité + sonde `/api/health/stack` | élagage des tables techniques à croissance non bornée, sans jamais faire échouer le cron |

Deux points d'honnêteté sur le reste :

- **`--parent` (plan §4 de cette note)** : cet item venait du handoff et suppose
  une chaîne de filiation absente de cette lignée. `app_schema_version` n'a que
  `id`, `version`, `applique_le` ; aucun test ni script ne le référence. Rien
  n'a été inventé.
- **`tests/inventaire-rpc.json`** reste inchangé : `schema-complet.test.mjs` ne
  rejoue que `historique + brouillons`, où les RPC de la 69 n'apparaissent pas.
  Leur surface ACL est vérifiée par `solidification-69-db.test.mjs`.

**Nouvelles preuves** : `npm test` → **1192 tests, 1185 pass, 0 échec** ;
`typecheck`, `lint` et `build` propres. Nouveaux tests :
`tests/solidification-69-db.test.mjs` (purge + provisionnement),
`tests/purge-technique.test.mjs` (contrat défensif et effet de bord du cron),
`tests/actions-couts-prix-matiere.test.mjs` (RPC unique, aucune écriture directe).
Note de déploiement : `patisgest-app/migrations/DEPLOIEMENT-69.md`.

## 9. Clôture — CI verte et fusion de la PR #52

La première CI de la PR #52 était rouge sur deux jobs pour **une seule et même
cause** : en réécrivant `vendre_panier_complet` pour le prorata de TVA par taux,
la 69 avait perdu deux invariants de la 68.

1. **Verrou de ticket** — `pg_advisory_xact_lock(hashtextextended(client||':'||ticket))`
   était pris *après* la lecture d'idempotence, et n'était donc pas posé du tout
   quand le ticket était libre. Deux ventes simultanées du même ticket lisaient
   toutes deux « pas encore enregistré » : la seconde mourait sur l'unicité
   (`Conflit de ticket…`) au lieu de renvoyer `duplicate: true`. Symptôme exact
   dans les annotations des deux jobs (`active-68` via la caisse HTTP, et
   `concurrence-transfert-reel` côté Application).
2. **Rejeu incomplet** — les comparaisons `emballage_libelle` et `paiements_detail`
   avaient disparu : un rejeu avec une répartition espèces/carte différente
   passait pour identique.

Correctif : la 69 reprend l'ordre de la 68 (verrou → lecture → comparaison
complète des six critères), message de collision réaligné, et un **test statique**
dans `tests/solidification-69-db.test.mjs` verrouille la position du verrou et la
liste des critères de rejeu — ces deux régressions ne peuvent plus passer
inaperçues même si la base réelle n'est pas disponible localement.

**CI finale** (`223f9df`) : tous les jobs requis verts — *Application*, *Suite Pro
DZ*, *Auth et PostgREST isolés* (historique, vitrine, active-68) ; les deux jobs
Playwright/B.2 restent ignorés par configuration sur cette branche.
**Local** : 1193 tests, 1186 pass, 0 échec, 7 ignorés ; `typecheck`, `lint` et
`build` propres.
**Fusion** : PR #52 fusionnée dans `main` le 2026-12-08 (`c5e369c`). Aucun
déploiement n'a été exécuté : voir `patisgest-app/migrations/DEPLOIEMENT-69.md`.
