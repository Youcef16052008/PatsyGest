# Tranche 05 — Moteurs de Calcul, Précision Numérique & Règles Financières/Métier

## Périmètre assigné (fichiers exacts)
- `patisgest-app/src/lib/recipe-cost-engine.ts` — coût canonique CUMP + coût récursif recettes
- `patisgest-app/src/lib/reconciliation.ts` — réconciliation clôture caisse/ventes
- `patisgest-app/src/lib/export-comptable-lignes.ts` — lignes export comptable (4 casts)
- `patisgest-app/src/lib/vitrine-format.ts`, `patisgest-app/src/lib/format-dz.ts`
- `patisgest-app/src/lib/{panier,prix,remise}.ts` (si présents), logique de total panier vitrine
- `patisgest-app/supabase/21-prix-demain-panier.sql`, `46-credits-clients.sql` (partie montants), `15-parametres-couts.sql`
- Parité client↔serveur↔SQL des arrondis (partage avec T09/T10 pour le transport)

## Exclusions (hors périmètre)
- Workflow/état des entités → **T06**. Concurrence/verrous → **T07**. Types/contraintes SQL → **T08**. Export CSV (injection formules) → **T12**.

## Tests à auditer
- `patisgest-app/src/lib/recipe-cost-engine.test.ts` (vérifier cas limites : lot 0, pu 0, survaleur)
- `patisgest-app/src/lib/reconciliation.test.ts`
- `patisgest-app/tests/integration/*comptable*.mjs`, `tests/*cout*.mjs`

## Hypothèses techniques (ancrées `fichier:ligne`)

**S05-F001 · Moyenne · PROUVÉ-STATIQUE · Logique** — `recipe-cost-engine.ts:79` `unitCostDa: round4(centsToDa(Math.round(avgCents)))` : le CUMP est tenu en **centimes entiers** (sain), mais `round4` après conversion DA introduit une double représentation : l'agrégat coût recette (`computeRecursiveRecipeCost:200`) accumule-t-il en centimes ou en DA flottant ? *À vérifier ligne par ligne* : toute somme faite en `number` DA flottant sur des centimes convertis perd la propriété d'exactitude (ex. 0.1+0.2≠0.3). Le standard du dépôt (export/comptable réconcilie « au centime ») exige un accumulateur unique en centimes.

**S05-F002 · Moyenne · PROUVÉ-STATIQUE · Logique** — `recipe-cost-engine.ts:346` `overheadShareCents = Math.round((baseTotalCents * overheadPct) / 100)` : `Math.round` arrondit **vers +∞ sur .5** (half-up asymétrique) tandis que SQL `round(numeric)` arrondit **half-away-from-zero**. *Défaut* : pour tout coût négatif ou remise -x.xx, JS et SQL divergent d'un centime (ex. JS round(-2.5)=-2 ; SQL round(-2.5)=-3). *Calcul* : base=100 cents, overhead=2.5% → JS 3 (round 2.5→3 ? oui) ; base=-100 → JS -2 vs SQL -3. *Correctif* : unifier une fonction `arrondiCents` half-away-from-zero partagée, ou forcer baseTotalCents ≥ 0 avec assertion.

**S05-F003 · Moyenne · [STATIQUE] · Logique/Données** — `reconciliation.ts:204` `cashVarianceFromDeclaration(raw, salesCashDa)` : parsage tolérant de la déclaration tiroir (montants saisis en DA à la main). *Hypothèse* : si le parsage accepte virgule ET point décimal (« 12,5 » vs « 12.5 ») sans normalisation locale, une saisie « 1.250 » (format dz mille) devient 1.25 → écart de tiroir fantôme de 1 248,75 DA. *À vérifier* : `parseCashDrawerDeclaration:358` — locale fixée ?

**S05-F004 · Haute · [STATIQUE] · Logique** — Division par zéro / quantité nulle dans `computeCanonicalUnitCostMap:48` : le filtre « lots éligibles qte>0, pu>0 » protège la division, MAIS `computeRecursiveRecipeCost:200` sur une recette **cyclique** (recette A contient B contient A, possible si les sous-recettes sont libres via `45-recettes-libres.sql`) — y a-t-il un garde-fou de profondeur/memo ? *Reproduction* : recette auto-référente → RangeError: Maximum call stack (crash RSC) ou coût infini. *Test qui mord* : créer A→A et vérifier 422 propre.

**S05-F005 · Moyenne · [STATIQUE] · Sécurité financière** — Crédits clients (`46-credits-clients.sql`) : les montants `numeric(16,2)` sont-ils mutés uniquement par des fonctions SQL atomiques (paiement partiel + re-crédit) ou aussi par des Server Actions qui font `montant - paiement` côté JS ? *Hypothèse à tracer* : toute arithmétique de crédit faite côté JS puis UPDATE brut = perte de mise à jour concurrente (lien T07). Chercher `update ... set montant` dans les actions.

**S05-F006 · Basse · [STATIQUE] · Logique** — `export-comptable-lignes.ts` contient **4 casts `as unknown as`** (mappage lignes comptables) : vérifier que les champs montants ne passent pas par ces casts (un cast silencieux peut transformer `'12,50'` en 12.5 sans contrôle).

**S05-F007 · Moyenne · [STATIQUE] · Logique/Fuseau** — `21-prix-demain-panier.sql` : le prix « demain » bascule à minuit — minuit de quel fuseau ? Si la requête SQL compare `now()::date` (fuseau serveur UTC) contre des dates pensées `Africa/Algiers` (UTC+1), le panier change de prix **1 h avant/après** le basculement métier. Ancrage : `dz-date.ts:9` déclare « `at time zone 'Africa/Algiers'` reste la vérité côté SQL » — vérifier que 21 respecte ce contrat.

**S05-F008 · Basse · [STATIQUE] · Parité client↔serveur** — `vitrine-format.ts` : formatage DA affichage vs total validé serveur. Hypothèse : l'action `commander` (vitrine) **recalcule** le total côté serveur (sinon manipulation du total client). À prouver par trace (S09 relais).

## Note de couverture tests
Les tests du moteur coût existent mais vérifier les cas : lot périmé à la date pivot, deux lots même pu, recette cyclique, overhead décimal. « Aucun test » ≠ « test vert » : un test qui asserte seulement `> 0` est tautologique pour ce domaine.
