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
