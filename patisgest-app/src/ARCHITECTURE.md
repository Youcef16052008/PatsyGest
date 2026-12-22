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
