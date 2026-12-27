# Architecture des Composants PâtisGest

Cette documentation cartographie les domaines métier et les points d'entrée des composants UI dans `patisgest-app/src/components/`.

## Domaines métier & Barrels

| Domaine | Barrel | Description |
|---|---|---|
| **Demo** | `@/components/demo` | Mode démo hors ligne, isolation du panier et mocks d'atelier |
| **Finance** | `@/components/finance` | SIG, pilotage mensuel, multi-boutiques, Calcul & Prix |
| **Lab** | `@/components/lab` | Écran cuisine, fournées du jour, alertes qualité et rappels |
| **POS / Caisse** | `@/components/pos` | Caisse rapide, tickets, avoirs, clôtures et crédits clients |
| **Recipes** | `@/components/recipes` | Fiches techniques, estimateur de moules, planificateur fêtes |
| **Stock** | `@/components/stock` | Entrées/sorties, transferts, courses, scanner OCR local |

## Organisation des sous-composants

Pour préserver la maintenabilité sans casser les contrats de tests existants :
- Les fichiers composants racines (`cash-workspace.tsx`, `pricing-hub-workspace.tsx`, etc.) restent les façades officielles.
- Les sous-modules purs, types et sous-composants réutilisables sont découpés dans leurs dossiers respectifs :
  - `pricing/` (`pricing-helpers.ts`, `product-pricing-row.tsx`, `material-cost-row.tsx`, `pricing-tarifs-tab.tsx`, `pricing-charges-tab.tsx`, `pricing-equipe-tab.tsx`, `pricing-matieres-tab.tsx`)
  - `multi-boutique/` (`multi-boutique-helpers.ts`, `multi-series-chart.tsx`)
  - `finance/` (`finance-helpers.ts`)
  - `estimator/` (`mold-helpers.ts`)
  - `recipes/` (`recipe-helpers.ts`, `recipe-editor-panel.tsx`, `recipe-card.tsx`)
  - `ocr/` (`ocr-types.ts`)

---

## Architecture logicielle par couches (`patisgest-app/src`)

Porté du snapshot Drive — complète la cartographie des composants ci-dessus en
décrivant la séparation des responsabilités.

- **`src/app/`** — Routes Next.js App Router, layouts, endpoints API
  (`/api/health/stack`, `/api/invoice-ocr`, `/api/export/*`) et feuille de
  styles modulaire (`workspace.css` → `src/app/styles/01..06-*.css`).
- **`src/components/`** — Composants UI organisés par domaines fonctionnels avec
  modules extraits :
  - `pricing/` — Sous-composants et pont de synchronisation du Hub Calcul & Prix
    (`product-pricing-row.tsx`, `material-cost-row.tsx`, `pricing-helpers.ts`).
  - `multi-boutique/` — Graphiques comparatifs SVG et helpers multi-sites
    (`multi-series-chart.tsx`, `multi-boutique-helpers.ts`).
  - `finance/` — SIG mensuel, seuils de rentabilité et ponts de charges
    (`finance-helpers.ts`, `index.ts`).
  - `estimator/` — Géométrie de moules et brouillons de l'estimateur
    (`mold-helpers.ts`).
  - `recipes/` — Recettes libres, fiches coût et calendrier fêtes DZ
    (`recipe-helpers.ts`, `index.ts`).
  - `ocr/` — Contrats et préréglages OCR factures (`ocr-types.ts`).
  - `pos/`, `stock/`, `lab/` — Points d'entrée métier (Caisse, Stocks/FEFO,
    Laboratoire/HACCP).
  - `demo/` — Surface de démonstration isolée (`demo-workspace`,
    `demo-dashboard`, `demo-caisse`, `demo-module`), strictement découplée des
    flux Supabase.
- **`src/lib/`** — Logique métier pure, calculs financiers, moteur hors-ligne,
  Server Actions et accès Supabase :
  - **i18n en chargement différé** : `i18n-dict.ts` (dictionnaire cœur léger) +
    `i18n-client.ts` (charge dynamiquement les 237 Ko de `ui-text-ar-complet.ts`
    uniquement lorsque la locale `ar` est sélectionnée).
  - **Version de schéma** : `schema-version.ts` (`VERSION_SCHEMA_REQUISE = 84`),
    validée au démarrage et via `/api/health/stack` (incluant la sonde des 9
    vues `security_barrier` par rôle).
  - **Assistant déterministe** : `engine.ts` est un fin orchestrateur ; la
    composition du cockpit vit dans `cockpit.ts` et les helpers purs de lecture
    dans `analytics.ts` (`getStockAlerts`, `computeSalesForRange`,
    `getReconciliationSummary`, `computeSupplierShoppingList`…).
