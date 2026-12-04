# Journal complet des modifications de la session — PâtisGest

**Date :** 28 novembre 2026
**Portée :** Ensemble des correctifs de sécurité/production issus de l’audit forensique (Migration 58) et des 5 simplifications UX/UI conçues pour les pâtisseries algériennes.
**Sécurité :** Ce document ne contient aucun secret, clé API ou jeton.

---

## Vue d’ensemble

1. **Audit forensique & durcissement production (Migration 58)** — `patisgest-app/supabase/58-durcissement-forensique-prod.sql`, `patisgest-app/src/lib/rate-limit.ts`, durcissement `actions-licence.ts`, `actions-caisse.ts`, `ocr-server.ts`, `invoice-ocr/route.ts`, `trial-crypto.ts`, `next.config.ts`, `sw.js`, tests `durcissement-forensique-58.test.mjs`.
2. **Les 5 simplifications UX/UI (pâtisseries algériennes)** :
   - **Navigation allégée** (`workspace-nav.ts`, `workspace-nav.test.mjs`) : 4 boutons essentiels en mode boutique (`Accueil`, `Caisse`, `Commandes`, `Stocks & Achats`), `Recettes & Coûts` et `Réglages` dans `Plus`.
   - **Accueil patron calme et actionnable** (`owner-day-overview.tsx`, `pilot-dashboard.tsx`) : 3 cartes chiffres clés, 4 boutons d’action rapide dont `#cloture-du-soir`, traduction `<Tr>` FR/AR, regroupement des statistiques avancées dans un tiroir pliable.
   - **Caisse comptoir en DA** (`dz-simplify.ts`, `dz-simplify.test.mjs`, `sale-composer.tsx`, `sale-credit-fields.tsx`, `demo-caisse.tsx`) : onglets par famille FR/AR, coupures `200`, `500`, `1 000`, `2 000` DA et calcul instantané du rendu de monnaie, sélection en 1 clic des clients habituels à crédit.
   - **Stocks & Achats en prix direct DA** (`stock-write-forms.tsx`, `demo-module.tsx`) : achat rapide en 3 champs (article, quantité, prix total ou unitaire DA) et ajout produit en 2 champs (nom, prix de vente DA, régime IFU 0 % et code auto par défaut), champs avancés dans `<details>`.
   - **Vocabulaire naturel algérien FR/AR (RTL)** (`i18n.ts`) : termes comptoir (`الرئيسية`, `الصندوق`, `الطلبيات`, `المخزون والمشتريات`, `العربون`, `الكريدي`, `حساب اليوم`, `الباقي للزبون`, `مصروف سريع`, `إغلاق صندوق المساء`).

---

## Session « Pilotage Financier Mensuel — Rentabilité & SIG » (1ᵉʳ décembre 2026)

**Portée :** deux chantiers livrés ensemble — (A) un module de pilotage financier mensuel
(SIG, point mort, EBE) en mode terrain algérien, et (B) une passe d'audit/optimisation
du moteur Ventes & Tableau de bord. Rapport détaillé : `RAPPORT-RENTABILITE-SIG-ET-AUDIT-VENTES.md`.

### A. Module « Rentabilité & SIG »

| Fichier | Nature | Rôle |
|---|---|---|
| `src/lib/monthly-finance.ts` | **créé** | Moteur pur : charges mensuelles par site, matières (ratio ou factures), base de CA (`projected_30d` / `manual_month`), ventilation labo (`revenue_share` / `equal`) **au dinar exact** (`allocateExactInt`), cascade CA → Marge Brute → Valeur Ajoutée → EBE, point mort mensuel/journalier/jour-du-mois, indicateurs de santé, paliers de prix 10/50/100 DA, export CSV anti-injection, pont de frais généraux. |
| `src/components/monthly-finance-panel.tsx` | **créé** | Onglet « Rentabilité & SIG » : 4 KPI, cascade en cascade d'eau, jauge de point mort, simulateur « Et si… », éditeur de charges par site, comparateur multi-boutiques, export CSV, lien vers Recettes & Coûts. |
| `src/components/multi-boutique-hub.tsx` | **créé** | Hub multi-boutiques (modes tout / une boutique / comparer 2), onglet SIG, alerte de troncature des ventes, support du hash `#rentabilite-sig`, **dédoublonnage des révisions de clôture avant le moteur**. |
| `src/lib/multi-boutique-analytics.ts` | **créé** | Moteur mono-passage O(N) en centimes entiers, `cardDa` séparé du `transferDa`, taux de pertes et de sell-through pondérés par volume (pas de paradoxe de Simpson), radar, rééquilibrage, matrice produits, CSV. |
| `src/components/pilot-dashboard.tsx` | modifié | Monte le hub **uniquement dans la branche propriétaire**, `upcomingCakes` passé directement (stabilité de mémoïsation). |
| `src/components/demo-dashboard.tsx` | modifié | Carte bancaire exclue du tiroir, arithmétique en centimes, `derived` entièrement mémoïsé, données multi-boutiques. |
| `src/app/(app)/tableau-de-bord/page.tsx` | modifié | Charge ventes/clôtures/transferts côté propriétaire, espèces attendues en centimes, `salesTruncated`, **dernière révision par site et par jour uniquement**. |
| `src/lib/workspace-read.ts` | modifié | `totalTTC` historique conservé par ligne de vente (plus de revalorisation rétroactive par le prix catalogue). |
| `src/components/free-recipes-workspace.tsx` | modifié | Consomme le pont SIG (propriétaire + `canReadCosts` seulement) : coût complet réel, marge nette, 3 paliers DA cliquables, garde-fou « Cuisson / MO = 0 DA ». |

### B. Tests ajoutés

| Fichier | Tests | Contenu |
|---|---|---|
| `tests/monthly-finance.test.mjs` | **12** | cascade SIG / point mort / prorata labo, paie + CNAS, « Et si » exact au dinar, marge nulle ou négative, paliers DA, anti-injection CSV, désérialisation corrompue, ventilation labo exacte (100 001 DA / 3 boutiques → 100 001 DA consolidés). |
| `tests/multi-boutique-analytics.test.mjs` | **8** | consolidation, rangs, SSSG, pertes, modes une/compare, CSV anti-injection, pondération par volume, benchmark 15 000 tickets, **dernière révision de clôture par site/jour**. |
| `tests/isolation-roles-sig.test.mjs` | **5** | garde-fous statiques : panneau SIG monté uniquement par le hub, hub uniquement dans la branche propriétaire, pont SIG inatteignable sans `isOwnerCosts`, moteur sans dépendance client, page serveur gardée par `salesOn` / `closingOn`. |

### Vérifications

- `npx tsc --noEmit` → 0 erreur.
- `npx eslint` sur les fichiers touchés → 0 avertissement.
- `npm test` (suite complète) → **1000 tests, 994 passés, 0 échec**, 3 skipped / 3 todo préexistants (≈ 5 min).
- `npx next build` → build de production OK.
- `node scripts/construire-chaine-sql.mjs --check` → `CHECK OK files=60` (aucune migration ajoutée ; `clotures.revision` existait déjà, cf. `supabase/09-journaux-ecritures.sql`).
- Rendu serveur du panneau SIG et du hub validé via une page de contrôle temporaire (supprimée ensuite) : cascade, point mort et comparateur présents dans le HTML.

### Limite connue

La vérification visuelle navigateur (1440 px / 390 px) n'a pas pu être exécutée dans cet
environnement (Chromium non installable). L'isolation des rôles est en revanche verrouillée
par `tests/isolation-roles-sig.test.mjs`.
