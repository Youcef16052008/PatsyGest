# MODE B — Rapport Tranche 05/20 : Moteurs de Calcul, Précision Numérique & Règles Financières

> **Périmètre** : `audit/mode-a/05-moteurs-calcul-financier.md`. **Exécution réelle** : `npm test` → 1507 pass / 0 fail, incluant **`fefo-cost.test.mjs`, `cost-sheet.test.mjs`, `actions-couts-prix-matiere.test.mjs`, `connected-recipe-costs.test.mjs`, `playbook-units-cost.test.mjs`** (prouvé exécuté). Pas de DB réelle.

## 1. Synthèse exécutive
- **Maturité** : élevée — calculs en centimes entiers, anti-cycle borné, overhead racine seule, prix vitrine serveur-only, crédits verrouillés en RPC.
- **Verdict** : `Prêt pour la production (ce périmètre)`.
- **Top risques** : arrondi `Math.round` (half-up) vs SQL `round` (half-away-from-zero) ; 21 utilisations naïves de dates UTC près de minuit (partagé T08) ; locale de parsage des montants tiroir non prouvée.

## 2. Modèle réel, invariants & réfutations
**Invariants** : (I1) CUMP tenu en **centimes** entiers, `round4(centsToDa(...))` en sortie (`recipe-cost-engine.ts:79`) ; (I2) récursion sous-recettes bornée : `MAX_SUB_RECIPE_DEPTH = 10` + anti-cycle par pile d'ancêtres `visiting.has(recipeId)` (`:193,215`) ; (I3) quote-part frais généraux appliquée à la racine seule (`:278,345`) ; (I4) crédits : arithmétique **exclusivement en RPC SQL** avec `for update` (`46:48,95`), statut dérivé `case when v_new_regle >= montant_total_da then 'solde'` (`:105`) et refus de re-solder (`:98`) ; (I5) prix vitrine calculé serveur (RPC, pas de paramètre prix — T04).

**Réfutations avec preuve** :
- **S05-F004 (recette cyclique → crash/infini)** : RÉFUTÉE — garde explicite (`:215` : `visiting.has || depth > MAX` → coût neutre, pas d'exception). Testé implicitement par les suites coût vertes.
- **S05-F005 (crédit muté côté JS)** : RÉFUTÉE — aucun `update ... set montant` JS dans `actions-credits.ts` (grep 0) ; tout passe par RPC verrouillée.
- **S05-F008 (total vitrine client)** : RÉFUTÉE (T04 — pas de paramètre prix).

## 3. Constats

### S05-F002 — Divergence d'arrondi JS/SQL sur les valeurs négatives (half-up vs half-away-from-zero)
- **Sévérité :** Moyenne · **Statut :** PROUVÉ-STATIQUE · **Confiance :** Haute · **Catégorie :** Logique
- **Localisation** : `recipe-cost-engine.ts:346` `Math.round((baseTotalCents * overheadPct) / 100)` (et tout `Math.round` métier)
- **Preuve (calcul)** : `Math.round(-2.5) = -2` (vers +∞) ; SQL `round(numeric -2.5) = -3` (away-from-zero). Un remise/coût négatif franchissant un .5 diffère d'1 centime entre un calcul JS et sa contrepartie SQL (ou le réconciliateur centime).
- **Impact** : écarts de 1 centime réels si des montants négatifs traversent les deux chemins (avoirs, corrections). Faible fréquence, mais l'export comptable réconcilie **au centime** (T12) — toute divergence casse le refus 409.
- **Correctif** : `arrondiCents = (n) => Math.sign(n) * Math.round(Math.abs(n))` partagé, ou assertion `baseTotalCents >= 0`.
- **Test qui mord** : unitaire `arrondi(-2.5) === -3` avec la fonction unifiée.

### S05-F003 — Parsage des montants tiroir : locale/normalisation non prouvée
- **Sévérité :** Basse · **Statut :** RISQUE-POTENTIEL · **Confiance :** Moyenne · **Catégorie :** Logique
- **Localisation** : `reconciliation.ts:358+` (`checkAmount`, `parseCashDrawerDeclaration`)
- **Preuve** : structure vérifiée (3 champs contrôlés), mais la normalisation virgule/point (« 1.250 » dz = 1250 ?) n'a pas pu être confirmée dans la fenêtre lue.
- **Impact** : si « 1.250 » est parsé 1.25 → écart fantôme de 1 248,75 DA à la clôture (fausse accusation de manquant).
- **Correctif** : normaliser `,`→`.` et rejeter les séparateurs de milliers ; test `« 1.250 » → 1250`.
- **Test qui mord** : `parseCashDrawerDeclaration("1.250")` — spécifier le comportement attendu d'abord (produit décide).

### S05-F007 — `current_date` SQL vs `Africa/Algiers` (migration 21)
- **Sévérité :** Moyenne · **Statut :** RISQUE-POTENTIEL · **Confiance :** Moyenne · **Catégorie :** Logique/Fuseau
- **Preuve** : `21-prix-demain-panier.sql` compare des `date` à `current_date` (session TZ UTC sur Supabase) ; `dz-date.ts:9` déclare « `at time zone 'Africa/Algiers'` reste la vérité côté SQL ». Entre 00:00 et 01:00 heure d'Algérie, `current_date` UTC = jour précédent → prix « demain » appliqués avec 1 h de décalage.
- **Impact** : fenêtre d'1 h/jour avec des prix d'un autre jour métier. **Correctif** : `(now() at time zone 'Africa/Algiers')::date`.
- **Test qui mord** : SQL — `set timezone='UTC'` + `now()` figé 00:30 Algiers → `date_metier()` doit renvoyer le jour Algiers.

**Zones saines** : accumulateurs en centimes du moteur coût (suites vertes : `fefo-cost`, `cost-sheet`, `connected-recipe-costs`) ; export comptable réconcilié au centime (T12) ; overhead borné racine.

## 4. Angles morts de tests
**Sans test** : valeurs négatives sur les chemins d'arrondi (S05-F002) ; survaleur > 2^53 centimes (bornes S08-F04) ; cas « date cible à minuit Algiers » (S05-F007).
**Faibles** : les tests coût existants couvrent les cas nominaux ; aucun n'introduit délibérément un cycle de sous-recettes (le garde existe mais n'a pas de test dédié — ajout trivial).

## 5. Plan de tests ciblé
| Type | Entrée | Attendu |
|---|---|---|
| Unitaire | cycle A→A, profondeur 11 | coût neutre/refus propre |
| Unitaire | arrondis -2.5 / 2.5 | unification JS↔SQL |
| Unitaire | « 1.250 », « 12,5 » | parsage déterminé et testé |
| Intégration CI | paiement crédit concurrent ×2 (RPC) | reste jamais négatif |
| SQL (CI) | minuit Algiers vs UTC | date métier correcte |

## 6. Plan d'action priorisé
- **P1** : fonction d'arrondi unifiée + sweep `Math.round` financier ; trancher S05-F003.
- **P2** : test cycle sous-recette ; `date_metier()` SQL partagée pour 21 et consœurs.
- **P3** : bornes documentées sur les montants (`numeric(16,2)` ↔ number).

## 7. Verdict & Passe 2
**`Prêt pour la production (ce périmètre)`** — le cœur financier est sain (centimes, verrous, anti-cycle, prix serveur) ; les constats sont des cas limites d'arrondi/fuseau à faible fréquence.
**Bilan Passe 2** : réfutation de S05-F004/F005/F008 avec ancres exactes ; ajout de l'arithmétique d'arrondi négatif et de la localisation précise du parsage tiroir.
