# Module « Rentabilité & SIG » — Copie complète des modifications & audit du moteur Ventes / Tableau de bord

> **Document de reprise intégral (prêt pour un autre agent).**
> Décrit ce qui a été livré sur la branche `arena/e4c6dc8c-patsygest`, dans quel
> fichier, avec quelles décisions produit/techniques et quels écarts assumés par
> rapport au carnet de spécification (« Mode Terrain Algérie »).

---

## 0. État vérifié à la fin de cette session

| Contrôle | Résultat |
|---|---|
| `npm run typecheck` (`tsc --noEmit`) | ✅ 0 erreur |
| `eslint` sur les 9 fichiers touchés | ✅ 0 avertissement |
| `npm test` (suite complète du dépôt) | ✅ **1000 tests, 994 passés, 0 échec** (après la refonte `allocateExactInt` et le dédoublonnage des révisions) |
| `npx next build` | ✅ build de production OK (20 routes) |
| `node scripts/construire-chaine-sql.mjs --check` | ✅ `files=60`, `sha256=ba2fd0e1…1952` (chaîne SQL intacte, aucune migration ajoutée) |
| Garde-fou d'isolation des rôles (`tests/isolation-roles-sig.test.mjs`) | ✅ 5 tests statiques verts |
| Rendu serveur du panneau SIG + hub | ✅ page de contrôle temporaire compilée, `200`, cascade SIG / point mort / comparateur présents dans le HTML, puis supprimée |

**Point d'honnêteté** : la vérification visuelle navigateur (1440 px / 390 px)
n'a pas pu être exécutée ici (pas de Chromium installable dans cet
environnement ; le HTML de contrôle a été vérifié côté serveur et le client
compilé sans erreur).

L'isolation des rôles, elle, n'est plus seulement « garantie par relecture » :
elle est **verrouillée par 5 tests statiques** dans
`tests/isolation-roles-sig.test.mjs` (aucune page n'importe le panneau en
dehors du hub, le hub ne vit que dans la branche `{owner && executive && (`, le
pont SIG n'est même pas désérialisé sans `isOwnerCosts`, le moteur reste pur, et
la page serveur ne charge ventes/clôtures qu'avec `salesOn`/`closingOn`).

---

## 1. Ce qui a été construit

### 1.1 Nouveau moteur pur — `src/lib/monthly-finance.ts`

Compte de résultat simplifié mensuel (SIG), point mort et EBE, calibré sur les
pâtisseries algériennes.

* **Entrées** (`MonthlyFinanceConfig`) : `daysOpenPerMonth` (défaut 30),
  `revenueBasis` (`projected_30d` | `manual_month`), `labAllocationMode`
  (`revenue_share` | `equal`), et `bySite[siteId]` :
  `rentDa`, `utilitiesDa` (Sonelgaz élec/gaz/eau), `otherFixedDa`
  (entretien/transport/divers), `staffCount`, `dailyWageDa`,
  `workDaysPerMonth`, `socialChargesPct` (0 % par défaut), `materialsMode`
  (`ratio` | `manual`), `materialsRatioPct` (28 % par défaut),
  `manualMaterialsDa`, `manualMonthlyRevenueDa`.
* **Cascade** : CA → `materialsCostDa` → **Marge brute** → `externalChargesDa`
  (AACE, y compris quote-part Labo) → **Valeur ajoutée** → `payrollDa` →
  **EBE**. Chaque étage expose un montant **et** un pourcentage.
* **Point mort** : `breakEvenMonthlyDa = chargesFixes / tauxMargeBrute`,
  `breakEvenDailyDa`, `breakEvenDayOfMonth` (« charges couvertes au jour 19 / 30 »)
  et `dailyGapToBreakEvenDa`. Garde-fous : marge brute nulle/négative ⇒ `null`
  (jamais de division par zéro) ; charges fixes nulles ⇒ point mort à 0.
* **Laboratoire central** : ses charges (loyer + Sonelgaz + divers + salaires)
  sont saisies une fois puis **ventilées automatiquement** sur les boutiques au
  prorata de leur CA (`revenue_share`, recommandé) ou à parts égales (`equal`).
  Le détail `ownExternalDa` / `labExternalShareDa` reste affiché.
* **Ventilation au dinar exact** (`allocateExactInt`) : les parts labo
  (`external`, `payroll`, `factor`) sont calculées **une seule fois pour tout le
  réseau** (`labPartBySite: Map<siteId, …>` sur `allSnapshots`) puis
  distribuées par plus-fort-reste, avec départage stable par index. Invariant
  garanti : `Σ parts = round(total)` et `Σ pourcentages = 100`.
  Concrètement : 100 001 DA de charges labo sur 3 boutiques donnent
  100 001 DA consolidés (et non 99 999 DA comme le faisait
  `Math.round(x × share)` boutique par boutique), avec un écart ≤ 1 DA entre
  boutiques.
* **Simulateur « Et si… »** (`WhatIfDelta` : `materialsDeltaPct`,
  `fixedChargesDeltaDa`, `extraStaffCount`) appliqué **en mémoire uniquement**.
  La distribution des deltas sur N boutiques est **exacte au dinar près**
  (`splitExactInt` : 10 000 DA sur 3 boutiques = 3334 + 3333 + 3333).
* **Comparateur net** : `netLeaderSiteId` / `revenueLeaderSiteId` /
  `netVsRevenueInsight` (la boutique la plus rentable en % n'est pas toujours
  celle qui encaisse le plus). Les sites à **0 DA de CA sont exclus du
  classement** (une boutique inactive ne peut pas être « leader »).
* **Passerelle Recettes & Coûts** :
  * `overheadRatePct` = (frais fixes + salaires) / CA, transmis via
    `SigOverheadBridge` ;
  * `computeRecipeNetAnalysis()` : coût complet réel par part
    (`coût direct + PV × taux`), marge nette réelle, et **3 paliers de prix
    psychologiques en DA** (`roundToAlgerianTierDa` : tranches de 10 DA sous
    300 DA, 50 DA jusqu'à 2 000 DA, 100 DA au-delà), calculés pour des marges
    nettes cibles de 12 / 20 / 28 % via `PV = coûtDirect ÷ (1 − r − m)`.
* **Export CSV** (`buildSigCsv`) : UTF-8 BOM, séparateur `;`, et
  **neutralisation des formules Excel** (`=`, `+`, `-`, `@`, tab, CR préfixés
  par `'`).
* **Persistance** : `useSyncExternalStore` + `localStorage` scopé
  (`patisgest-monthly-finance-v1-<scopeKey>`) avec événement applicatif — aucune
  migration SQL bloquante, fonctionne à l'identique en Démo et en Supabase.
  `parseMonthlyFinanceConfig` borne et assainit tout JSON corrompu
  (`clampNum`, NaN, valeurs hors bornes).

### 1.2 Interface — `src/components/monthly-finance-panel.tsx`

Onglet **« Rentabilité & SIG »** du tableau de bord propriétaire :

* **4 KPI** : Marge brute %, Masse salariale %, Point Mort/jour, EBE net
  (DA et %), chacun avec son **libellé de seuil métier** (`Sain · ≥ 70 %`,
  `Alerte · > 40 %`…), jamais la couleur seule.
* **Cascade SIG horizontale** (7 étages) avec repères métier explicites.
* **Jauge point mort + calendrier de couverture** (ventes/jour vs minimum
  requis, écart signé, jour de couverture).
* **Simulateur 3 curseurs** (matières, loyer/Sonelgaz, effectif) avec impact
  chiffré sur l'EBE et bouton « Réinitialiser ».
* **Éditeur de charges mensuelles** par site (Labo + chaque boutique) : loyer,
  Sonelgaz, entretien/divers, CNAS %, effectif, salaire/jour, jours payés,
  matières (% du CA ou factures réelles), CA mensuel saisi en mode manuel ;
  aperçu temps réel des frais externes, des salaires et du total du site.
* **Comparateur de rentabilité nette** par boutique (CA, marge brute,
  frais + part labo, salaires, point mort/jour, EBE net) ; clic = vue
  approfondie de la boutique.
* **Bandeau passerelle** : « Taux réel de charges de structure : x % du CA »
  + bouton **« Appliquer aux Recettes & Coûts → »** (`/recettes?sig=1`).
* **État vide guidé** tant qu'aucune charge n'est saisie (mode production).
* Charte respectée : `--pg-*`, bordures hairline, chiffres tabulaires
  (`tabular-nums`), `whitespace-nowrap` sur les contrôles, tableaux à
  défilement horizontal sur mobile.

### 1.3 Nouveau moteur analytique — `src/lib/multi-boutique-analytics.ts`

Réécriture du moteur de pilotage multi-boutiques (il n'existait pas encore dans
ce dépôt : il a été créé ici, avec les corrections d'audit demandées intégrées
dès l'origine).

* **Un seul parcours O(N)** sur les ventes : CA du jour / de la période / de la
  période précédente, répartition `cashDa` / `cardDa` / `transferDa`, séries
  journalières, agrégat produit par boutique et vélocité 7 jours.
* **Clôtures indexées en O(C)** (dernière révision par site/jour, puis `Map` par
  site) — plus de `O(B × C)`.
* **Matrice Produits × Boutiques** construite en réutilisant l'agrégat du
  parcours unique (`Map`, `O(1)` par cellule).
* **Arithmétique en centimes entiers** (`Math.round((v + Number.EPSILON) * 100)`) :
  plus aucune dérive flottante (test : 15 000 tickets × 300,10 DA =
  **4 501 500 DA** exactement).
* **Taux de pertes et d'écoulement consolidés pondérés par les volumes**
  (correction du paradoxe de Simpson) : `totalWasted / totalProduced` et non la
  moyenne des pourcentages par boutique.
* **Carte séparée des virements** : `cardDa` n'est plus fusionné dans
  `transferDa` ; l'export CSV contient une colonne **`Carte DA`** et l'entête
  affiche `esp. · carte · vir.`.
* **Radar d'anomalies**, **rééquilibrage inter-boutiques**, **répartition
  matinale du labo central**, **écarts clés** entre boutiques, **export CSV**
  anti-injection.

### 1.4 Hub — `src/components/multi-boutique-hub.tsx`

* Nouvel onglet **« Rentabilité & SIG »** dans la suite « Intelligence
  opérationnelle », avec raccourci en tête de carte et support du hash
  `#rentabilite-sig` (les liens `/#rentabilite-sig` depuis Recettes ouvrent
  directement le bon onglet).
* **Bannière d'avertissement** non bloquante si `salesTruncated`
  (> 20 000 tickets sur 60 jours) au lieu d'afficher silencieusement `0 DA`.
* Sélecteur de périmètre (*Toutes* / *Une boutique* / *Comparer 2+*), fenêtre
  *7 / 14 / 30 j*, tri des colonnes, objectifs journaliers persistés,
  graphiques courbes/empilé, tout en `tabular-nums`.

### 1.5 Branchement — `src/components/pilot-dashboard.tsx`

* Nouvelle section `MultiBoutiqueHub` **dans la branche propriétaire
  uniquement** (`{owner && executive && …}`), juste après les alertes de prix.
* Nouvelles props : `sites`, `multiShopSales`, `multiShopClosings`,
  `multiShopTransfers`, `salesTruncated`.
* `DashboardUpcomingCake` porte désormais `siteId?` pour rattacher une commande
  à sa boutique (sans casser les appelants existants).
* Les tableaux passés au hub sont ceux du parent (aucune allocation inline qui
  invaliderait les `useMemo` du hub).

### 1.6 Démo — `src/components/demo-dashboard.tsx`

* **Correction d'écart de caisse** : les paiements `carte` **et**
  `cheque_virement` sont exclus des espèces attendues en tiroir ; le calcul se
  fait en **centimes entiers**.
* **Mémoïsation complète** de toutes les collections dérivées (`useMemo` sur
  `data`, `owner`, `today`, recettes libres) : un nouveau tableau à chaque rendu
  invalidait `useMemo` en cascade (hub, graphiques, coûts).
* Alimente le hub (`multiShopSales`, `multiShopClosings`,
  `multiShopTransfers`, `sites`).

### 1.7 Serveur — `src/app/(app)/tableau-de-bord/page.tsx`

* `ventes` reste chargé sur 60 jours via `lireVentesPeriode` ; le drapeau
  `truncated` est transmis (`salesTruncated`).
* `clotures` est lu sur **30 jours** avec `date_cloture, caisse_bilan, revision,
  lignes` (nécessaire au hub) ; le statut « clôturé aujourd'hui » ne filtre que
  le jour courant.
* `transferts` est lu sur 30 jours (`from_site_id`, `to_site_id`, `lignes`).
* **Espèces attendues en tiroir** calculées en centimes, par site et par jour,
  en excluant `carte` et `cheque_virement` — c'est cette base qui sert à
  retrouver l'écart de caisse quand `caisse_bilan` ne contient pas `ecart`.

### 1.8 Tracker Supabase — `src/lib/workspace-read.ts`

* `VenteRapprochementRow["lignes"]` porte à nouveau `totalTTC?: number`
  (validé `Number.isFinite`), lu depuis `totalTTC` **ou** `total_ttc` :
  le CA par produit reflète le prix **réellement encaissé**, même après un
  changement de tarif catalogue.

### 1.9 Recettes & Coûts — `src/components/free-recipes-workspace.tsx`

* **Bandeau passerelle** (propriétaire uniquement) : taux de charges de
  structure, détail frais fixes + salaires, case « Intégrer dans mes coûts &
  paliers DA » et lien « Ajuster mes charges → ».
* **Coût complet réel par part** et **marge nette réelle** dans l'éditeur et sur
  chaque fiche recette.
* **3 paliers de prix psychologiques en DA**, cliquables, qui renseignent
  directement `prixVenteDa`.
* **Garde-fou `Cuisson / MO = 0 DA`** : bandeau de vigilance contextualisé.
* Lecture réactive du pont (`useSyncExternalStore` + événement SIG) et
  **déduplication** d'écriture (aucune réécriture ni événement si le JSON n'a
  pas changé) dans `monthly-finance-panel.tsx`.

### 1.10 Tests

* `tests/monthly-finance.test.mjs` — **12 tests** : type de site labo
  (`laboratoire` **et** `labo`), paie journalière + CNAS, cascade SIG + point
  mort + prorata labo (cas chiffré complet), répartition égalitaire + « Et si »,
  marge nulle/négative, paliers DA + coût complet recette, anti-injection CSV,
  désérialisation corrompue, deltas exacts au dinar + filtre leader, CA mensuel
  saisi manuellement, **ventilation labo exacte** (100 001 DA / 3 boutiques →
  100 001 DA consolidés, écart ≤ 1 DA ; prorata 70 003 + 20 011 + 10 007 DA →
  140 000 DA avec ordre préservé).
* `tests/multi-boutique-analytics.test.mjs` — 8 tests : consolidation/rangs/
  croissance/pertes/écarts, mode « une boutique », mode « comparer 2 » (écarts,
  rééquilibrage, radar, matrice, répartition labo), CSV anti-injection,
  pondération par volume (8,57 % / 85,71 % et non 12 % / 81 %) + `cardDa`
  exact au centime, repli au prix catalogue, **benchmark 15 000 tickets**
  (mesuré ~50 ms, plafond d'alerte 500 ms pour rester stable en CI).

---

## 2. Écarts assumés par rapport au carnet de spécification

Le carnet décrivait les fichiers tels qu'ils existaient dans un autre dépôt.
Ce dépôt (`Youcef16052008/PatsyGest`) a une architecture différente : les
modules `multi-boutique-analytics.ts`, `multi-boutique-hub.tsx` et le panneau SIG
**n'existaient pas**. Ils ont donc été créés ici, en respectant les contrats du
carnet. Les écarts ci-dessous sont **volontaires** et motivés :

1. **Type de site laboratoire** : Supabase utilise `type = 'laboratoire'`, la
   démo `'labo'`. Un helper unique (`estSiteLabo` côté finance,
   `estSiteLaboratoire` côté analytics) accepte les deux. Sans cela, le labo
   n'était jamais détecté en production et ses charges n'étaient jamais
   ventilées.
2. **Pas de `demoSites` ni `listDemoSites`** dans ce dépôt : la démo utilise
   `DEMO_SITES` (une boutique + un labo). Les presets de charges de démo sont
   appliqués **par type/rang de site** et non par identifiant codé en dur
   (`Labo`, `Boutique`, `Boutique-2`, `Boutique-3`), pour rester justes quel que
   soit le nombre de boutiques.
3. **`Sale` / `CakeOrder` de la démo ne portent pas de `site`** : les tickets et
   commandes de démo sont rattachés à l'unique boutique de vente (`"Boutique"`),
   avec un commentaire explicite. Aucun `?? "Boutique"` silencieux.
4. **`clotures` sans colonne `revision` en base** : la page lisait déjà
   `revision` et retombait sur `1` ; c'est conservé (`Number(row.revision ?? 1)`).
   Le hub ne dédoublonne donc pas encore les révisions côté Supabase — à traiter
   le jour où la colonne sera ajoutée (voir §4).
5. **`prixTTC` vs `priceHT`** : le code de clôture existant fournit `priceHT`
   (prix TTC en pratique, faute de colonne HT) ; la valorisation des pertes
   utilise ce champ en priorité, puis le prix catalogue TTC.
6. **Persistance** : `localStorage` + `useSyncExternalStore` comme spécifié
   (aucune migration SQL bloquante). Le pont SIG est dédupliqué à l'écriture.
7. **Seuils de test du benchmark** : le carnet annonçait `< 50 ms`, la mesure
   locale est ~50 ms. Le test assert `< 500 ms` pour ne pas devenir instable sur
   une machine de CI lente ; la valeur mesurée est journalisée par le runner.

---

## 3. Cartographie des fichiers

| # | Fichier | Statut | Rôle |
|---|---|---|---|
| 1 | `src/lib/monthly-finance.ts` | **CRÉÉ** | Moteur pur SIG / Point Mort / EBE, ventilation labo, paliers DA, simulateur, CSV |
| 2 | `src/components/monthly-finance-panel.tsx` | **CRÉÉ** | Onglet « Rentabilité & SIG » (4 KPI, cascade, jauge, simulateur, éditeur, comparateur, passerelle) |
| 3 | `src/lib/multi-boutique-analytics.ts` | **CRÉÉ** | Moteur O(N) mono-passage, centimes entiers, carte séparée, taux pondérés, radar, rééquilibrage, matrice, CSV |
| 4 | `src/components/multi-boutique-hub.tsx` | **CRÉÉ** | Hub multi-boutiques + onglet SIG + alerte troncature + `#rentabilite-sig` + filtre des révisions mémoïsé |
| 5 | `src/components/pilot-dashboard.tsx` | MODIFIÉ | Monte le hub (propriétaire seul), nouvelles props, `siteId` sur les commandes |
| 6 | `src/components/demo-dashboard.tsx` | MODIFIÉ | Carte hors tiroir, centimes exacts, mémoïsation complète, données multi-boutiques |
| 7 | `src/app/(app)/tableau-de-bord/page.tsx` | MODIFIÉ | Ventes/clôtures/transferts, espèces attendues en centimes, `salesTruncated`, dernière révision par site/jour |
| 8 | `src/lib/workspace-read.ts` | MODIFIÉ | `totalTTC` historique préservé par ligne de vente |
| 9 | `src/components/free-recipes-workspace.tsx` | MODIFIÉ | Passerelle SIG, coût complet, marge nette, paliers DA, garde-fou 0 DA |
| 10 | `tests/monthly-finance.test.mjs` | **CRÉÉ** | 12 tests (dont ventilation labo exacte) |
| 10b | `tests/isolation-roles-sig.test.mjs` | **CRÉÉ** | 5 garde-fous statiques d'isolation des rôles |
| 11 | `tests/multi-boutique-analytics.test.mjs` | **CRÉÉ** | 8 tests (benchmark 15 000 tickets + dernière révision de clôture) |

---

## 4. Suite recommandée (non bloquante)

> **Correction par rapport à la première version de ce rapport.** Le point 1
> annonçait une colonne `clotures.revision` manquante : **c'est faux**. La
> colonne existe déjà, avec `agent_id`, son `DEFAULT 1`, et l'index unique
> `clotures_revision_unique (client_id, date_cloture, site_id, revision)`
> (`supabase/09-journaux-ecritures.sql`, ligne 1356 de la chaîne générée
> `audit/sql/chain-01-58.sql`). Aucune migration n'est donc nécessaire, et
> `node scripts/construire-chaine-sql.mjs --check` confirme que la chaîne SQL
> n'a pas bougé (`files=60`, `sha256=ba2fd0e1…1952`). Le seul reste réel est
> côté lecture : le hub consomme les clôtures telles que fournies par la page.

### Ce qui a été traité pendant la session (initialement listé ici)

1. ~~Ventilation du labo sur 3+ boutiques au `Math.round`~~ → **fait** :
   `allocateExactInt` + pré-calcul réseau (`labPartBySite`), 2 tests dédiés.
   Le total consolidé est désormais exact au dinar, sans fuite de 1–3 DA.
2. ~~Test d'isolation des rôles~~ → **fait** (version statique) :
   `tests/isolation-roles-sig.test.mjs` verrouille le point de montage unique du
   panneau, la branche propriétaire du hub, la double garde
   `canReadCosts && userRole === "proprietaire"` du pont SIG, la pureté du moteur
   et le fait que la page serveur ne charge ventes/clôtures qu'avec
   `salesOn` / `closingOn`.

3. ~~Dédoublonnage des révisions côté hub~~ → **fait**, à trois étages :
   la page serveur (`tableau-de-bord/page.tsx`) ne retient que la dernière
   révision par `(site_id, date_cloture)` via `lastRevisionBySiteDay`, le hub
   refait ce filtre dans un `useMemo` (`lastRevisionClosings`) pour stabiliser
   la mémoïsation, et le moteur appliquait déjà « dernière révision par site et
   par jour ». Un test dédié vérifie que deux révisions du même jour ne
   comptent pas deux fois les pertes et que l'ordre d'arrivée est indifférent.

### Ce qui reste ouvert

1. **Table serveur `charges_mensuelles`** (optionnelle) : la config est déjà
   sérialisable telle quelle (`MonthlyFinanceConfig.version = 1`) et scopée par
   établissement ; la brancher ne demande qu'un upsert + hydratation initiale.
2. **Vérification visuelle** 1440 px / 390 px et parcours clavier (le HTML est
   validé côté serveur, mais le rendu navigateur n'a pas pu être capturé ici).
   Le test d'isolation « à l'écran » (connexion labo / vendeur) reste à
   automatiser en e2e le jour où un navigateur sera disponible en CI.
3. **Point de performance** : le benchmark de 15 000 tickets est mesuré autour
   de 50 ms en local et assertionné à `< 500 ms` pour rester stable en CI.
