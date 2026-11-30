# Audit forensique — vague P0-A : ce qui a été corrigé, et ce que le rapport disait de faux

**Date** : 30 novembre 2026 · **Branche** : `arena/f09dd6b1-patsygest` · **Base** : `04c3a43`
**Source du plan** : « RAPPORT COMPLET CONSOLIDÉ — MODE C + COPIE INTÉGRALE S01 → S20 » (29/11/2026), verdict NO-GO, 92 constats.

> Règle appliquée sans exception : **le code exécutable est la seule source de
> vérité**. Chaque constat a été relu dans le dépôt avant d'être corrigé. Ceux
> qui étaient déjà corrigés, partiels ou faux sont listés ci-dessous plutôt que
> « réparés » à l'aveugle.

---

## 1. Verdict par constat de la vague P0-A

### Confirmés et corrigés

| Réf. | Constat | Correction |
|---|---|---|
| S01-F001 | `returnToOwnerAccount()` supprimait le cookie d'emprunt sans redemander quoi que ce soit : depuis la tablette d'une boutique, « revenir au compte Propriétaire » rendait les droits complets. | `src/lib/actions-auth.ts` : l'action exige le mot de passe du propriétaire et le revérifie auprès de Supabase (`signInWithPassword`) avant de retirer le cookie. Nouveau composant `retour-proprietaire-form.tsx` (mot de passe masqué, erreur explicite), utilisé par le bandeau du layout et par `owner-account-switcher.tsx`. |
| S02-F001 | `actif`, `premiere_connexion_approuvee` et les horaires vivaient dans `localStorage` ; le garde **échouait ouvert** (`if (!matched) return children`). Vider la clé rouvrait un compte suspendu. | Migration 59 : table `acces_equipe` + RPC `patisgest_verifier_acces_equipe()` (verdict serveur) et `patisgest_enregistrer_acces_equipe(jsonb)` (écriture propriétaire). `src/lib/staff-access-server.ts` calcule le verdict ; `src/app/(app)/layout.tsx` ne rend **jamais** les enfants d'un accès refusé (refus fermé, y compris sur erreur de base). `staff-access-guard.tsx` n'a plus aucun pouvoir de décision. |
| S02-F001 (bis) | Mot de passe initial en clair (`passwordInitial`) saisi dans l'écran Équipe. | Champ supprimé du modèle (`staff-access.ts`) et du formulaire (`boutique-staff-manager.tsx`) ; l'écran ne gère plus que l'autorisation d'accès. |
| S03-F001 | Le vendeur lisait les coûts via des tables hors des 3 politiques restrictives. | Migration 59 : politiques `RESTRICTIVE` de SELECT pour `vendeur` sur `parametres_couts`, `historique_prix`, `bons_commande`, `recette_versions`, `clotures`, `z_imports`, `ventes`, `avoirs`. |
| S03-F002 / S06-F002 | Le trigger `patisgest_articles_labo_sans_prix` remettait `pv_ht`/`tva` à 0 à chaque UPDATE du labo : corriger une DLC effaçait le prix de vente. | Le trigger préserve `OLD.pv_ht`/`OLD.tva` en UPDATE (zéro seulement à l'INSERT). |
| S03-F003 | `labo_sans_finance` ne couvrait pas les tables récentes, et une politique RLS ne masque pas des colonnes : le labo lisait `recettes_libres.prix_vente_da`. | `avoirs` ajouté, **puis** §14 de la migration 59 : `REVOKE SELECT` sur `recettes_libres` (seule la colonne `id` reste accordée pour les `RETURNING id`), vue `recettes_libres_visibles` qui renvoie `frais_fixes_da`/`prix_vente_da` à `NULL` pour le labo et les vraies valeurs au propriétaire ; `actions-free-recipes.ts` lit la vue. Un labo qui interroge la table est refusé par PostgreSQL (`permission denied`), pas par l'interface. |
| S03-F004 | `enregistrer_avoir_article` ne vérifiait pas le site. | `patisgest_site_autorise(v_vente.site_id)` ajouté. |
| S03-F006 (bonus) | Un avoir pouvait remettre en stock un lot bloqué ou périmé. | Le verrou de lot exige `not l.bloque` et `dlc >= aujourd'hui (Alger)`. |
| S07-F002 | `vendre_panier` ne contrôlait que `sites.client_id` : un vendeur affecté à une boutique pouvait vendre sur une autre. | `patisgest_site_autorise(p_site_id)` ajouté. **Rattrapage obligatoire dans la même migration** : `equipe_sites` n'ayant jamais été alimenté, chaque membre sans affectation reçoit une fois tous les sites compatibles de son établissement (vendeur → boutiques seulement), sinon la caisse se fermait au premier déploiement. |
| S07-F001 (partiel → corrigé) | Le pré-contrôle d'idempotence existait déjà ; il manquait le cas concurrent et le rejeu incohérent. | `creer_of` : verrou consultatif par `(client, client_ref)`, comparaison stricte `version_id/site/qte/date` (sinon `P0001` explicite au lieu de renvoyer l'ancien OF), et contrôle de site **avant** l'idempotence pour ne pas divulguer un identifiant d'OF hors périmètre. |
| S08-F001 | `lots_reception_unique` était sensible à la casse et aux espaces, et surtout excluait les références `TR-%` : une réception dont le bon fournisseur s'appelle `TR-1A2B3C4D` échappait à l'unicité. | Index reconstruit sur `lower(btrim(numero))`, avec refus explicite de la migration si des doublons existent déjà ; le préfixe est remplacé par la colonne `miroir_transfert` (booléen, rattrapage des miroirs existants par regex sur `ref`), que seule la RPC `transferer_article` renseigne — re-signée depuis sa définition **effective**. |
| S12-F004 | `recettes_libres.photo_url` n'était borné qu'en longueur. | Contrainte : chemin livré `^/(recettes|apparence)/…` **ou** data-URL `jpeg|png|webp` bornée ; `data:image/svg+xml` et URL externes refusés. |
| S13-F001 | `PGRST301` (session expirée) et `PGRST116` étaient fusionnés avec « impossible de joindre la base » ; `408` sortait la vente de la file. | Messages distincts et `408` rejouable dans `erreurs-db.ts`. |
| S13-F002 | Aucun `global-error.tsx`, `error.digest` ignoré « une erreur est survenue » sans référence exploitable. | `src/app/global-error.tsx` créé ; `src/app/error.tsx` affiche la référence `digest` sans jamais exposer le message brut. |
| S17-F002 | La CSP ne contenait ni `default-src` ni `script-src` : aucune origine de script n'était restreinte. | CSP complète, d'abord statique dans `next.config.ts`. |
| S17-F003 | `script-src 'self' 'unsafe-inline'` bloquait les origines externes mais laissait passer **n'importe quel script inséré dans la page** : un XSS passait. | Nonce par réponse généré dans `proxy.ts` (`src/lib/csp.ts`), `'strict-dynamic'`, en-tête posé sur la requête (Next reporte le nonce sur ses scripts) et sur la réponse ; la CSP quitte `next.config.ts` — deux politiques s'intersecteraient. Vérifié sur un build de production : **14 scripts sur 14 portent le nonce, dont les 3 scripts d'amorçage RSC**. |
| S19-F002 | `notifications_patron_insert` acceptait n'importe quel `auteur_id` et un statut déjà traité ; `DELETE` était accordé. | Insertion limitée à `auteur_id = auth.uid()`, `traite_statut = 'en_attente'`, `traite_par/traite_at/prix_final_da IS NULL`, et `DELETE` révoqué. Les deux insertions de l'application fournissent déjà `auteur_id`. |
| S19-F003 (anonymisation) | Comparaison des téléphones au format brut : `0550…` et `+213550…` ne correspondaient pas, le crédit restait nominatif. | Comparaison sur les 9 derniers chiffres dans `anonymiser_client`. |
| S18-F001 | 6 tables métier absentes de la restauration et `client_id` facultatif sur les lignes importées. | `avoirs`, `credits_clients`, `recettes_libres`, `notifications_patron`, `demandes_donnees`, `connectivite_alertes` réintégrées ; `client_id` **obligatoire** sur toute table cloisonnée. `journal_audit` reste volontairement exclu (piste d'audit non restaurable) — commenté dans le SQL. |
| S16-F002 | Déduplication d'essai partagée par tous les établissements (une variable de module). | `trial-server.ts` : déduplication cadencée par le condensat du cookie de session ; `import "server-only"` ajouté à `trial-server`, `supabase/admin`, `ocr-server`, `courses-server`. |
| S11-F001/F002 | Seules deux clés `patisgest.*` étaient effacées à la déconnexion (files de vente, crédits, staff access, photos… survivaient). | `oublierDonneesLocalesDeSession()` balaie tout préfixe `patisgest` sauf `patisgest.lang` / `patisgest.theme` (préférences sans donnée personnelle). |
| S04-F001 | Les deux RPC de la vitrine étaient exécutables par `anon` : le plafond par source devenait facultatif. | Migration 59 : `execute` retiré à `public/anon/authenticated`, accordé à `service_role`. `commander/actions.ts` utilise `createAdminClient()` : le contrôle de source et la validation Next redeviennent obligatoires. |
| S04-F002 | `extractClientIpFromHeaders` lisait la **première** entrée de `x-forwarded-for` — valeur fournie par le client, donc falsifiable à chaque requête. | Priorité aux en-têtes de plateforme (`x-vercel-forwarded-for`, `cf-connecting-ip`, `x-real-ip`), puis **dernière** entrée de `x-forwarded-for` (celle ajoutée par le proxy), avec validation de forme IP. |

### Constats du rapport qui étaient **déjà corrigés** (ne pas recompiler, ne pas « re-corriger »)

| Réf. | Ce que disait le rapport | Réalité vérifiée |
|---|---|---|
| S17-F001 | `package-lock.json` absent → `npm ci` impossible. | Présent à `04c3a43` ; `npm ci` aboutit (416 paquets). |
| S19-F003 (export) | `exporter_donnees_personnelles()` limité à `commandes` + `comptes_utilisateurs`, `credits_clients` absent. | La migration 58 **exporte déjà** `credits_clients`. Restaient `connectivite_alertes` et `notifications_patron` (noms + téléphones) : ajoutés par la 59. |
| S07-F001 | `creer_of` sans idempotence. | Un pré-contrôle `client_ref` existait depuis la 16 ; seul le cas concurrent/rejeu incohérent manquait (cf. tableau). |

### Constats **partiels** ou **faux** dans leur formulation

- **S02-F001** : le rapport décrit un garde « purement décoratif ». C'est exact pour `actif` / première connexion / horaires, mais la révocation réelle d'un compte reste possible côté base (`utilisateurs`). Le défaut était donc « contrôle d'accès facultatif », pas « aucune authentification ».
- **S18-F003 (version de schéma)** : le rapport ne le relève pas, mais `VERSION_SCHEMA_REQUISE` valait encore **37** alors que la base allait à 58. Une base arrêtée à la 37 se croyait à jour. Portée à **59**.
- **§7 du rapport (porte de sortie)** : plusieurs critères ne sont pas atteignables par une seule migration (voir §3).

---

## 2. Ce que livre cette vague

### SQL

`supabase/59-correctifs-audit-forensique.sql` — additif, rejouable, version de schéma → 59 :

1. Politiques `RESTRICTIVE` vendeur (8 tables) et labo (`avoirs`).
2. Rattrapage `equipe_sites` (une fois, jamais au détriment d'une affectation existante).
3. Trigger articles qui préserve les prix ; alertes patron non usurpables.
4. Vitrine fermée à `anon` ; contrainte `photo_url` ; index de lot normalisé.
5. `vendre_panier`, `enregistrer_avoir_article`, `creer_of` re-signés **à partir de la définition effective** (`pg_get_functiondef` de la chaîne 01…58, et non du fichier d'origine : les migrations 39/55/58 patchent ces fonctions, une réécriture naïve aurait effacé leurs correctifs — c'est exactement ce que le test D7 a détecté en cours de route).
6. Restauration complétée + `client_id` obligatoire ; export Loi 18-07 étendu ; anonymisation normalisée.
7. Table `acces_equipe` + verdict serveur.

### Application

- `src/lib/staff-access-server.ts` (nouveau) : verdict d'accès serveur.
- `src/lib/actions-equipe-acces.ts` (nouveau) : persistance propriétaire.
- `src/components/retour-proprietaire-form.tsx` (nouveau) : re-authentification.
- `src/app/global-error.tsx` (nouveau).
- Modifiés : `layout.tsx`, `staff-access-guard.tsx`, `boutique-staff-manager.tsx`, `owner-account-switcher.tsx`, `actions-auth.ts`, `staff-access.ts`, `deconnexion-locale.ts`, `trial-server.ts`, `rate-limit.ts`, `erreurs-db.ts`, `schema-version.ts`, `supabase/admin.ts`, `ocr-server.ts`, `courses-server.ts`, `next.config.ts`, `commander/actions.ts`.

### Chaîne et vérifications

- `migrations/repetition.json` : `59-…` ajouté avec son SHA-256 ; `scripts/construire-chaine-sql.mjs` et artefacts `audit/sql/chain-01-58.*` régénérés (12 fragments).
- Version de schéma attendue par l'application : **59**.

### Tests

Nouveau fichier **`tests/correctifs-audit-59.test.mjs`** (9 cas, chacun échoue sur la base d'avant la 59) :

1. Le vendeur ne lit plus coûts/ventes.
2. Un UPDATE du labo ne remet pas les prix à zéro.
3. Un vendeur ne vend pas sur un site non affecté (et vend sur le sien).
4. Un avoir ne cible pas une vente d'un site non affecté.
5. Une alerte patron ne peut être forgée (ni auteur nul, ni usurpé), et `DELETE` est refusé.
6. `photo_url` refuse une URL externe et un SVG data-URL.
7. La restauration refuse une ligne sans `client_id`.
8. Aucune fonction n'est exécutable par `anon`.
9. Le verdict d'accès équipe bascule côté base, et un vendeur ne peut pas se réautoriser.

**Six fichiers de tests ont vu leur contrat mis à jour** — c'est un changement de vérité, pas un rafistolage :

| Fichier | Ancien contrat | Nouveau contrat |
|---|---|---|
| `droits-execution-db.test.mjs` | `anon` exécute 2 fonctions | **aucune** |
| `anti-abus-vitrine-db.test.mjs` | `anon` **peut** appeler la vérification de source | `anon` ne peut plus |
| `serie-main-vitrine-db.test.mjs` | idem | idem + refus métier vérifié côté `service_role` |
| `serie-main-vitrine-commande.test.mjs` | commande passée en `anon` | refus pour `anon`, succès en `service_role` |
| `commande-vitrine-anti-abus.test.mjs` | mock de `createClient` | mock de `createAdminClient` |
| `roadmap-vague4-db.test.mjs` | alerte insérée sans auteur | auteur = utilisateur connecté |
| `schema-version-db.test.mjs` | version requise = 37 | 59 |

`npm test` : **964 tests, 958 passés, 0 échec**. `typecheck` et `lint` propres.

---

## 3. Ce qui reste ouvert (honnêtement)

### Dans P0-A, non fait ici

| Réf. | Pourquoi | Suite |
|---|---|---|
| Deux modèles d'équipe (`acces_equipe` / `equipe_*`) | Coexistence assumée le temps de la fusion ; `acces_equipe` est la seule autorité de connexion. | P1 — consolidation. |
| Vitrine : `SUPABASE_SERVICE_ROLE_KEY` obligatoire | `commander`/le catalogue public passent désormais par `service_role` (les RPC ne sont plus exécutables par `anon`). La variable existe déjà en production sur Vercel. | Vérifier les environnements de prévisualisation. |

### Dette introduite ou révélée, à traiter en P1

1. **Deux modèles d'équipe coexistent, et c'est verrouillé.** `acces_equipe` est la seule autorité de connexion en production ; le module expérimental `equipe_*` n'est atteignable qu'en `NODE_ENV=development`, hors Vercel, avec `PATSYGEST_EQUIPE_EXPERIMENTAL=true` et une API Supabase **locale** (`http://127.0.0.1:54321`). `tests/equipe-experimental.test.mjs` éprouve chacune de ces quatre conditions : la production Vercel reste exclue même quand tout le reste est activé. La fusion des deux modèles reste un chantier de conception (P1), mais aucune des deux implémentations ne peut usurper l'autre en production.
2. **Le propriétaire garde un cache `localStorage`** de l'écran Équipe (confort d'affichage). Il n'accorde plus aucun droit, mais une divergence (hors-ligne) affiche un état périmé : l'écran signale désormais explicitement un échec d'enregistrement serveur.
3. **Horaires d'équipe — tranché.** Le défaut restreignant (08:00–19:00 actif) refusait un vendeur du soir sans que personne l'ait demandé. `DEFAULT_SCHEDULE.enabled` passe à `false` et le formulaire Équipe suit cette constante : la restriction devient facultative, à activer explicitement. La colonne `acces_equipe.horaire_actif` garde son défaut SQL `true`, mais toutes les écritures passent par `patisgest_enregistrer_acces_equipe`, qui reçoit la valeur du formulaire — l'aligner demanderait une migration 60, sans effet sur les données actuelles (0 ligne).
5. **La vitrine exige désormais `SUPABASE_SERVICE_ROLE_KEY`** en production. Son absence donne un message neutre au visiteur (« réessayez ») ; à vérifier dans la checklist de déploiement.

### Ordre de déploiement impératif

> **Constat du 2026-11-30 (projet Supabase de production `evepzygucfxarpdnflzv`)** :
> `app_schema_version` y vaut **57**, et `enregistrer_avoir_article` n'y existe pas.
> Ce sont donc **deux** migrations à appliquer, dans l'ordre : **58 puis 59**.
> Fusionner l'application avant ces deux étapes verrouille l'espace (le layout
> refuse de rendre le contenu dès que la base est plus ancienne que la version
> attendue — c'est le garde-fou F-19, pas une panne).

1. **Migration 58** (`supabase/58-durcissement-forensique-prod.sql`) : durcissement P0/P1 (avoir article 5 args, verrous, preuves).
2. **Migration 59** (`supabase/59-correctifs-audit-forensique.sql`) : politiques, grants, vues, version.
3. **Puis** l'application (sans la 59, les deux RPC vitrine répondraient toujours à `anon`, et `schema-version` bloquerait l'espace avec un message clair).
4. **Vérifier après migration** : `select version from public.app_schema_version;` → `59`, `select public.patisgest_verifier_acces_equipe()` pour un compte vendeur (attendu `non_configure`), et une vente de contrôle sur chaque boutique.
5. **Contrôles de non-régression ciblés** : en tant que labo, `select prix_vente_da from public.recettes_libres;` doit répondre `permission denied` ; en tant que vendeur, `select * from public.couts_articles;` doit renvoyer 0 ligne.

Les deux fichiers sont transactionnels et refusent de s'appliquer en cas de données incompatibles (doublons de lots, miroirs ambigus) : un échec laisse la base intacte.

---

## 4. Méthode — ce qui a failli passer

La réécriture initiale de `patisgest_restaurer_sauvegarde_interne` était partie du **fichier de la migration 33**. Or la migration 39 patche cette fonction par `pg_get_functiondef` + `replace` pour y brancher le prévol des références inter-tenant. La 59 « propre » avait donc silencieusement supprimé ce contrôle — révélé par le test D7 (`Missing expected rejection`).

Correction : toutes les fonctions re-signées ont été **extraites de la base après application de la chaîne 01…58** (`pg_get_functiondef`), puis patchées. C'est la seule méthode qui garantit qu'on ne réécrit pas par-dessus les correctifs des migrations 39, 55 et 58. Toute future migration qui redéfinit une fonction existante devrait suivre ce même chemin.
