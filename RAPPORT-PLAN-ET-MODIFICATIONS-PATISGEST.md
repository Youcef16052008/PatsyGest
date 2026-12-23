# PâtisGest — Plan d’action, architecture et journal des modifications

Date : 30 novembre 2026 · Branche : `arena/9d064db1-patsygest`

## 1. Bilan

Les points fonctionnels restants ont été implémentés dans le dépôt : liaison transactionnelle Supabase, gardes SQL, coûts des recettes libres au dashboard connecté, gestion des erreurs cloud, migration des anciennes données locales et tests navigateur reproductibles.

Les migrations **59 et 60 ont été appliquées au projet Supabase « PatsyGest Test »**, puis contrôlées via le connecteur. **La base de production et le déploiement Vercel n’ont pas été modifiés.** Vercel confirme une base de production distincte ; d’autres travaux portent aussi un numéro de migration 59 sur une autre branche. Leur intégration exige une réconciliation explicite, pas un déploiement aveugle de cette chaîne.

### Validation

| Contrôle | Résultat |
|---|---|
| Suite globale après migrations 59/60 | 955 tests : **949 réussis, 0 échec**, 3 ignorés, 3 TODO existants |
| Suite ciblée après les derniers ajustements | **35/35** |
| Tests navigateur ajoutés et exécutés | **2/2** |
| TypeScript | `npm run typecheck` réussi |
| ESLint | `npm run lint` réussi, sans erreur ni warning |
| Build | `npm run build` réussi ; avertissements OCR et racine multi-lockfile |
| Chromium desktop 1440×900 | Six écrans, 0 erreur console, 0 px de débordement horizontal |
| Chromium mobile 390×844 | Six écrans, 0 erreur console, 0 px de débordement horizontal |
| Supabase hébergé, sonde transactionnelle | Liaison, coût, prix, suppression et historique validés, données de sonde annulées par rollback |

La suite globale a précédé les derniers ajustements visuels et l’ajout du test de migration localStorage ; ceux-ci sont ensuite vérifiés par la suite ciblée, TypeScript, ESLint, le build et le navigateur. Les tests ignorés/TODO ne sont pas présentés comme réussis.

Preuves synthétiques : `audit/validation-dashboard-recettes-2026-11-30.json`.

## 2. Architecture : logique métier séparée du rendu

Trois modules TypeScript purs, sans DOM ni stockage navigateur :

- `dashboard-analytics.ts` : rentabilité produit, marges %, répartition du CA, paiements, santé du stock, agrégation exécutive ;
- `advisor-engine.ts` : cinq piliers pondérés, score /100, diagnostics et actions sur prix, ventes, production, DLC et trésorerie ;
- `recipe-linkage.ts` : règles communes production/caisse/inventaire, synchronisation et suppression des liens, coûts unitaires, réconciliation d’un ancien navigateur.

Les cinq piliers : Rentabilité & Prix 30 %, Dynamique Ventes 25 %, Production & Pertes 15 %, Santé Stock 15 %, Trésorerie & Crédits 15 %. Les conseils prix distinguent marge critique <40 %, vigilance jusqu’à 54 %, cible professionnelle ; les charges fixes sont réglables inline.

Les réglages et snapshots du dashboard utilisent `useSyncExternalStore` pour éviter une lecture localStorage pendant le rendu serveur. Les coûts inconnus restent inconnus : ils ne deviennent pas une marge saine fictive. Les projections sont des estimations, pas un bénéfice comptable certifié.

## 3. Tableau de bord exécutif

Ordre visuel :

1. En-tête compact et quatre actions : caisse, commande, achat/stock, clôture ;
2. six KPI : ventes du jour, CA 7/30 jours, marge, écoulement, commandes, stock ;
3. synthèse Conseils Pro compacte : score, point mort, potentiel, cinq piliers ;
4. graphiques CA et donut, accessibles sans ouvrir d’accordéon ;
5. diagnostics détaillés et réglage des charges ;
6. rentabilité, trésorerie, écoulement ;
7. opérations, planning, carnet de crédits, onboarding en pied.

La synthèse et les conseils détaillés sont tous deux rendus : il ne s’agit pas d’un accordéon cachant les données. L’en-tête historique occupait trop de place ; des styles dédiés le compactent. Le test desktop contrôle que le début des graphiques est dans les 900 premiers pixels. Sur mobile, le contenu reste naturellement défilant.

- CA : périodes 7/14/30 jours, barres/courbe, moyenne pointillée, variation vs période précédente, détail au survol ;
- donut : calcul immuable des segments, reliquat ajouté même avec moins de cinq produits détaillés ; légende interactive au pointeur, au clavier et au toucher ;
- rentabilité : coût et marge par produit ;
- trésorerie : trois colonnes pour espèces, virements et crédits ;
- stock : les alertes du KPI incluent DLC et lots bloqués, pas seulement les ruptures ;
- gains prix : volumes des sept derniers jours extrapolés sur trente jours, sans volume arbitraire pour un produit jamais vendu.

## 4. Liaison stricte en démo

### Maison

`FreeRecipe` possède `linkedArticleId` et `linkedRecipeId`. Une sauvegarde crée/met à jour l’article maison, son prix, sa photo et sa version de recette. Le catalogue de production est filtré par les liens actifs.

Le store refuse de produire un achat-revente ou un produit sans recette active. Supprimer la recette retire le produit de Production et de Caisse sans supprimer ses anciens lots, tickets ou dossiers. Les sous-recettes ne débloquent pas à elles seules la création d’un nouveau gâteau sur commande.

Un ancien navigateur contenant explicitement `[]` dans Mes recettes ne ressuscite plus les recettes de démonstration au rechargement : `reconcileFreeRecipeSnapshot` réconcilie la liste avec le store et garde les produits retirés marqués maison.

Les ingrédients saisis sans lien matière deviennent des charges dans la version. **Aucun stock fictif n’est créé** pour faire fonctionner la liaison.

### Achat-revente

La démo contient Baklawa royale boîte 20 kg : 20 kg en Boutique, achat 1 650 DA/kg, vente 2 400 DA/kg. Elle est disponible directement en caisse si son stock est éligible, jamais en Production.

Les produits prêts à vendre créés depuis Stocks sont explicitement marqués revente. Le formulaire le nomme « Achat-revente (produit reçu prêt à vendre) ». Les produits maison se créent depuis Recettes. L’inventaire propose le filtre Achat-revente.

### Suppressions

`window.confirm` est supprimé des deux composants demandés. Recettes et commandes utilisent une confirmation inline avec Confirmer/Annuler. Une suppression cloud refusée ne retire plus la fiche de l’interface comme si elle avait réussi.

## 5. Liaison Supabase atomique

### Migration 59 — `59-recettes-catalogue-liaison.sql`

- Ajoute `origine` aux articles et classe les produits historiques selon leurs liens existants ;
- ajoute les liens article/famille et le coût unitaire aux recettes libres ;
- synchronise fiche, article, famille et version par un trigger transactionnel ; une exception annule l’ensemble ;
- ignore les liens envoyés par le navigateur lors d’une création : les identifiants sont attribués côté base ;
- vérifie le tenant des ingrédients ;
- conserve le prix catalogue lorsqu’un laboratoire modifie une fiche ;
- migre les fiches libres existantes sans fabriquer de lots ;
- à la suppression, désactive les versions et détache le produit tout en conservant l’historique ;
- empêche de convertir implicitement un achat-revente en recette ;
- ajoute des gardes sur ventes, lots de production, nouveaux OF et affectations de version aux commandes ;
- expose `catalogue_liaison()` : identifiants et état actif uniquement, sans coût pour vendeur/laboratoire ;
- conserve les restrictions de modules et l’absence de prix dans la vue `labo_articles`.

Le choix d’un trigger plutôt qu’une suite d’appels PostgREST assure l’atomicité avec les actions de sauvegarde existantes. L’identité est issue de la session, pas d’un client_id libre fourni au moteur.

### Migration 60 — `60-recettes-couts-sans-stock.sql`

- Verrouille l’article avant la suppression d’une recette, en cohérence avec les verrous de vente ;
- permet les besoins matière vides uniquement pour une version active explicitement issue d’une recette libre : les coûts saisis restent des charges et aucun stock n’est inventé ;
- permet de choisir ces recettes dans Commandes & Gâteaux ;
- laisse les recettes techniques classiques vides refusées ;
- applique ses adaptations aux définitions effectives des fonctions, avec refus explicite si le corps attendu n’est pas trouvé.

Les contrôles SQL vérifient aussi les triggers avec un accès administrateur volontaire : un simple refus RLS ne suffit pas à prouver un garde-fou métier.

### Intégration application

- `workspace-read.ts` lit origine/photo et enrichit le catalogue avec l’état actif ;
- la caisse connectée masque les produits maison sans recette et refuse d’afficher un stock inconnu comme disponible ;
- Production ne réactive plus tous les produits quand aucune recette n’existe ; elle vérifie l’état actif côté catalogue, y compris pour le laboratoire ;
- les sélecteurs avancés ne proposent plus les versions désactivées ;
- Commandes affiche un état vide orienté Recettes quand les options sont vides ;
- le dashboard connecté reçoit les coûts des fiches libres et les coûts des lots d’achat-revente ; les recettes techniques sont valorisées par le moteur pur `connected-recipe-costs.ts` (lots FEFO groupés, conversions, parage, cuisson, main-d’œuvre, sous-recettes) ; une pénurie, une boucle, une conversion absente ou un taux horaire manquant donnent un coût inconnu plutôt qu’inventé ;
- les sauvegardes, suppressions et copies cloud ne sont plus présentées comme réussies avant la réponse serveur ; les erreurs conservent la saisie ;
- les chemins Recettes, Production, Caisse, Commandes, Stocks et Dashboard sont revalidés après écriture.

## 6. Démarrage et prévisualisation

Scripts racine `postinstall`, `predev`, `prebuild`, `prelint`, `pretypecheck` : installent les dépendances du sous-projet quand le paquet requis manque. Le cas `next: not found` après réinitialisation est traité.

Les origines `*.e2b.app`, localhost et 127.0.0.1 sont autorisées uniquement pour les ressources de développement. Le test Chromium avait d’abord rencontré un blocage HMR sur 127.0.0.1 ; l’autorisation explicite a permis de tester l’hydratation réelle, et non de prendre une capture du simple état Chargement.

Les protections d’iframe de production sont inchangées. Les binaires et captures temporaires du navigateur restent dans `.cache/`, ignoré par Git.

## 7. Journal des fichiers

### Modèles et moteurs

- `free-recipes.ts`, `patisgest-store.ts`, `workspace-data.ts` : discriminants et liens ;
- `demo-workspace.ts` : origines, photos et Baklawa ;
- nouveaux `dashboard-analytics.ts`, `advisor-engine.ts`, `recipe-linkage.ts` ;
- `workspace-read.ts`, `actions-free-recipes.ts`, `actions-stock.ts` : intégration connectée et revalidation.

Le calcul des coûts du store demeure dans `recipe-linkage.ts` pour éviter un réexport circulaire.

### Interfaces

- Nouveaux `dashboard-charts.tsx`, `advisor-engine-panel.tsx` ;
- refonte `pilot-dashboard.tsx`, `demo-dashboard.tsx`, `sales-chart.tsx`, `owner-day-overview.tsx` ;
- liaison dans `free-recipes-workspace.tsx`, `demo-module.tsx`, `demo-caisse.tsx`, `demo-workspace.tsx` ;
- garde-fous dans `production-workspace.tsx`, `daily-production-panel.tsx`, `sale-composer.tsx`, `cash-workspace.tsx`, `cake-operations.tsx`, `cake-forms.tsx` ;
- inventaire dans `stock-list.tsx`, `stock-workspace.tsx`, `stock-write-forms.tsx` ;
- action facultative de `EmptyState` dans `workspace-ui.tsx` ;
- page `/tableau-de-bord`, styles `workspace.css`, `next.config.ts`.

### SQL et preuves

- migrations 59/60 ; manifeste `migrations/repetition.json` et empreintes ;
- chaîne `audit/sql/chain-01-57.sql`, métadonnées et douze fragments régénérés ; le nom historique de l’artefact reste inchangé, son contenu va jusqu’à 60 ;
- compteurs de chaîne mis à jour dans les tests de certification, inventaire, benchmark et roadmap ;
- `dashboard-advisor-linkage.test.mjs` : tests purs et migration navigateur ;
- `connected-recipe-costs.test.mjs` : coûts connectés et refus des coûts partiels ;
- `recipe-linkage-db.test.mjs` : test d’intégration SQL sur la chaîne réelle PGlite ;
- `tests/e2e/recipe-dashboard-demo.spec.mjs` : deux scénarios Chromium reproductibles.

## 8. Reproduire les vérifications

```sh
npm install
npm run typecheck
npm run lint
npm run build
npm test
```

Pour les tests navigateur, démarrer la démo en développement avec un secret local d’au moins 32 caractères, puis :

```sh
PATISGEST_DEMO_E2E=true \
PATSYGEST_E2E_BASE=http://127.0.0.1:3000 \
node --test patisgest-app/tests/e2e/recipe-dashboard-demo.spec.mjs
```

Le harnais existant accepte `PATISGEST_CHROMIUM_PATH` et `PATISGEST_CHROMIUM_LIBS` si Chromium est installé séparément. Les tests démo restent ignorés sans activation explicite pour ne pas agir sur une installation réelle.

## 9. Périmètre certifié et passage en production

**Vérifié :** moteurs purs, chaîne SQL locale, RLS/rollback inter-tenant local, gardes SQL, migration et sonde sur Supabase Test, parcours UI démo desktop/mobile, build et analyses statiques.

**Non revendiqué :** parcours navigateur connecté avec de vrais comptes Auth/PostgREST, concurrence PostgreSQL multi-session, promotion Vercel ou application de migrations sur la base de production.

Avant une mise en production : réconcilier les migrations concurrentes de l’autre branche, valider la chaîne résultante sur une base isolée puis effectuer une recette connectée. Aucun secret Vercel n’a été demandé, déchiffré ou copié dans le dépôt. Aucun changement de branche, merge ou déploiement de production n’a été effectué.

## 10. Réconciliation avant merge

Les correctifs d'audit forensique de la PR #33 ont été intégrés depuis `main` sur cette branche. Leur migration 59 est conservée sans réécriture. Les nouvelles migrations de liaison deviennent **60-recettes-catalogue-liaison.sql** et **61-recettes-couts-sans-stock.sql**, soit 60 fichiers actifs et un schéma final 61. Les anciens numéros mentionnés plus haut décrivent l'application historique à la base Test ; ils ne sont plus les noms à déployer depuis cette branche.

La vue `recettes_libres_visibles` est enrichie avec les liens et un coût réservé au propriétaire, sans rétablir le SELECT direct révoqué par l'audit. Le test de liaison utilise cette vue. Les tests des correctifs d'audit et de la liaison passent ensemble. La chaîne d'audit est régénérée dans `audit/sql/chain-01-58.sql` (nom historique adopté par main).

Aucune migration de base hébergée supplémentaire n'a été exécutée pour cette réconciliation. Une base Test ayant reçu les anciennes migrations 59/60 doit être réconciliée selon son historique réel avant d'appliquer cette chaîne ; ne pas déduire son état du seul numéro de version.

Validation de la chaîne réconciliée : **970 tests, 964 réussis, 0 échec, 3 ignorés et 3 TODO**. Typecheck/lint/build réussis ; trois scénarios Chromium réussis après intégration. Le minimum de schéma exigé par l'application est désormais 61 pour refuser explicitement une base non migrée. Les répliques historiques Auth reçoivent uniquement le contrat catalogue nécessaire à leur rendu ; elles ne sont pas présentées comme un rejeu complet de 60/61.

## 11. Autorisation et migration production

L'utilisateur a explicitement choisi « Migrer puis merger ». Le connecteur Supabase a appliqué les migrations réconciliées 60/61 en une seule transaction, sous le nom hébergé `recettes_catalogue_et_couts_60_61`, sur la production `evepzygucfxarpdnflzv`.

Contrôle distant après application : schéma 61 ; RPC catalogue présente ; zéro recette libre sans lien ; verrou de suppression actif ; anon ne peut pas appeler la RPC ; SELECT global de recettes_libres toujours révoqué à authenticated ; vue labo sans prix. Ces résultats remplacent les mentions antérieures « production non migrée », qui décrivent l'état avant autorisation.

La première tentative de merge a été refusée car main avait entre-temps reçu la PR #35 (CSP à nonce et horaires facultatifs). Ces changements ont été intégrés sans conflit sur cette même branche, sans contournement des règles GitHub. Les contrôles obligatoires sont relancés sur la tête finale avant une nouvelle tentative de fusion.
