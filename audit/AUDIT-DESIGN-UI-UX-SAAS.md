# AUDIT DESIGN SYSTEM & UI/UX — PÂTISGEST (STANDARD SAAS B2B & POS)

**Date :** 14 décembre 2026  
**Périmètre :** `patisgest-app/` (Next.js 16.4.6, React 19, Tailwind CSS v4, 13 feuilles CSS, 6 primitives `src/components/ui/*`, shell/navigation, 9 écrans terrain critiques)  
**Référentiel qualité :** *Linear / Stripe* (back-office gestion), *Square / Toast POS* (comptoir tactile & Kitchen Display System), esthétique **Artisanat Premium + Outil de Précision** (*Maison Pistache* — `#1F513B`, crème, cacao, `Fraunces` + `Manrope` + police arabe native).

---

## 1. SYNTHÈSE EXÉCUTIVE & NOTE GLOBALE : **64 / 100**

| Axe d'audit | Note initiale | Cible post-refonte | Diagnostic synthétique |
| :--- | :---: | :---: | :--- |
| **1. Design Tokens & Cohérence Visuelle** | **12 / 20** | 18 / 20 | Bonne base `00-tokens.css`, mais 13 feuilles (188,2 Ko brut) avec overrides en cascade (`.pg-badge` ×3, `.pg-owner-heading` ×4, `.pg-tour-fab` en conflit), hex en dur cassant le mode sombre, primitives UI incomplètes. |
| **2. Typographie FR/AR & Lisibilité Chiffrée** | **9 / 15** | 14 / 15 | `Fraunces` + `Manrope` bien chargés localement, mais **aucune vraie police arabe webfont** chargée ; bug critique `[dir='rtl'] .sale-ticket` forçant `Manrope` ; `tabular-nums` incomplet sur clôture, KDS et tableaux. |
| **3. Architecture d'Information & Charge Cognitive** | **13 / 20** | 18 / 20 | `pilot-dashboard.tsx` déjà mieux cadré (onglets + 4 KPIs), mais cartes hétérogènes, styles inline, menu « Plus » plat non groupé par métier, états vides inégaux. |
| **4. Ergonomie Terrain POS & Labo** | **13 / 20** | 19 / 20 | POS solide fonctionnellement mais boutons secondaires (`+2/+4`, poids, remises `%`) trop petits (~26 px vs ≥ 48 px) et collision `.pg-tour-fab` / barre sticky ; KDS labo illisible à 2 mètres ; clôture vendeur sans steppers tactiles ni carte d'écart limpide. |
| **5. Responsive Mobile/Tablette & RTL Arabe Natif** | **10 / 15** | 14 / 15 | **269 classes physiques Tailwind** (`ml-*`, `mr-*`, `pl-*`, `pr-*`, `text-left/right`, `border-l/r`, `left/right-*`) + propriétés CSS physiques + **101 flèches `→/←`** statiques non inversées en RTL. |
| **6. Performance Perçue & Hygiène Assets** | **7 / 10** | 9 / 10 | **192 731 octets** de CSS source (**227 510 octets** compilés) avec ~250 lignes mortes dans `maison-pistache.css`, bloc hero mobile de `310px` poussant le login sous la ligne de flottaison, vidéo encore active sur `3g`. |
| **TOTAL** | **64 / 100** | **92 / 100** | **Base fonctionnelle très sérieuse, freinée par une dette CSS accumulée, des finitions terrain POS/KDS perfectibles et une couverture RTL incomplète.** |

---

## 2. MÉTRIQUES BASELINE MESURÉES (AVANT REFONTE)

- **CSS source total (13 fichiers) :** `192 731 octets` (`188,2 Ko`)
  - `src/app/styles/01-layout-core.css` : `32 585 o`
  - `src/app/styles/02-specialized-pos.css` : `31 113 o`
  - `src/app/styles/03-bakery-rtl-dashboard.css` : `26 678 o`
  - `src/app/(auth)/connexion/maison-pistache.css` : `22 297 o`
  - `src/app/styles/04-recipes-stocks-print.css` : `20 533 o`
  - `src/app/styles/00-tokens.css` : `15 868 o`
  - `src/app/styles/05-suite-pro-modules.css` : `11 133 o`
  - `src/app/appearance.css` : `9 965 o`
  - `src/app/styles/07-responsive-devices.css` : `8 619 o`
  - `src/app/styles/06-executive-cohesion.css` : `8 017 o`
  - `src/app/refinement.css` : `5 394 o`
  - `src/app/workspace.css` : `389 o`
  - `src/app/globals.css` : `140 o`
- **CSS compilé Next.js (`.next/static/chunks/*.css`) :** `227 510 octets` (`222,2 Ko` — `197 652 o` app + `29 858 o` connexion)
- **Classes Tailwind directionnelles physiques dans `src/` :** `269` occurrences
- **Flèches Unicode statiques `→` / `←` dans `src/components/` & `src/app/` :** `101` occurrences
- **Build & TypeScript initiaux :** `tsc --noEmit` OK (exit 0), `NODE_ENV=production next build` OK (exit 0)

---

## 3. DIAGNOSTIC DÉTAILLÉ PAR AXE

### Axe 1 — Design Tokens & Cohérence Visuelle (12 / 20)
- **Guerres de cascade CSS :**
  - `.pg-badge` redéfini 3 fois (`01-layout-core.css:145`, `03-bakery-rtl-dashboard.css:2`, `04-recipes-stocks-print.css:222`), le dernier écrasant les teintes sémantiques par `--pg-subtle`.
  - `.pg-owner-heading` redéfini 4 fois (`03-bakery-rtl-dashboard.css:210, 234, 293, 335` et `06-executive-cohesion.css:2`).
  - `.pg-kpi-label`, `.pg-kpi-value`, `.pg-kpi-sub` dupliqués entre `02-specialized-pos.css:176` et `06-executive-cohesion.css:205`.
  - `.pg-tour-fab` en contradiction frontale entre `05-suite-pro-modules.css:330` (`inset-inline-end: 204px`) et `07-responsive-devices.css:151, 364, 390` (`inset-inline-end: 16px/10px/24px`, `bottom: 10px/16px`), provoquant des chevauchements avec `PâtiAssistant` et `.pg-pos-sticky-bar`.
- **Mode sombre cassé localement :**
  - `03-bakery-rtl-dashboard.css:107-129` utilise des hex clairs codés en dur (`#fef2f2`, `#b91c1c`, `#ef4444`, `#fca5a5`, `#fcd34d`, `#6ee7b7`) sur le panneau Conseiller.
  - `dashboard-charts.tsx:374` (`#7A4F6B`) et `:536` (`text-[#dc2626]`) contournent les tokens.
  - `cloture-form.tsx`, `seller-blind-closing.tsx`, `vitrine/[slug]/page.tsx` et `vitrine-commande.tsx` mélangent `bg-white`, `border-slate-200`, `text-slate-700` au lieu des variables `--pg-*` / `--ds-*`.
- **Primitives UI (`src/components/ui/*`) :**
  - `Button` n'a pas de taille `pos` (`>= 48px` tactile) ni d'alias `danger`.
  - Absence des primitives normalisées `Badge`, `EmptyState`, `PageHeader`, `StatCard` dans `src/components/ui/` (anciennes variantes isolées dans `workspace-ui.tsx`).

### Axe 2 — Typographie FR/AR & Lisibilité Chiffrée (9 / 15)
- **Police arabe absente :** `appearance.css:153` et `04-recipes-stocks-print.css:145` ne listent que des polices système non chargées (`'IBM Plex Sans Arabic', 'Noto Sans Arabic'`). Chargement requis via `next/font/google` (`IBM_Plex_Sans_Arabic`, subset `arabic`, `display: "swap"`) dans `src/app/layout.tsx` avec variable CSS `--font-arabic` et ajustement `line-height: 1.68` sous `[dir="rtl"]`.
- **Bug arabe critique sur ticket thermique :** `04-recipes-stocks-print.css:139` impose `[dir='rtl'] .sale-ticket { font-family: Manrope, ... }` alors que `Manrope` ne contient pas les glyphes arabes.
- **Chiffres tabulaires (`tabular-nums`) :** `.pg-num` existe, mais de nombreux totaux, inputs de comptage (`seller-blind-closing.tsx`, `cloture-form.tsx`), compteurs KDS (`kitchen-lab-screen.tsx`) et cellules `<td>`/`<th>` chiffrées ne l'appliquent pas systématiquement.

### Axe 3 — Architecture d'Information & Charge Cognitive (13 / 20)
- **Navigation (`workspace-nav.tsx`) :**
  - Le menu « Plus » empile tous les modules avancés sans regroupement visuel clair par domaine métier (Vente · Production · Stock & Achats · Finance · Réglages).
  - Classe physique `text-left` à la ligne 108 cassant l'alignement arabe.
  - Absence d'un sélecteur rapide FR/AR discret intégré au shell (l'utilisateur doit naviguer dans `/parametres` ou la barre auxiliaire).
- **Tableau de bord (`pilot-dashboard.tsx`) :**
  - Déjà structuré avec onglets et 4 cartes KPI, mais mélange des cartes Tailwind brutes, des `style={{ color: ... }}` inline et des états vides hétérogènes.
  - Graphiques (`dashboard-charts.tsx`, `sales-chart.tsx`) utilisent encore quelques couleurs hors-système et méritent des tooltips/grilles alignés sur les tokens `--ds-*`.

### Axe 4 — Ergonomie Terrain POS & Labo (13 / 20)
- **Caisse POS (`sale-composer.tsx`, `sale-ticket.tsx`) :**
  - Boutons multiplicateurs rapides (`+2/+4/+5/+10`), poids (`250g/500g/1kg`) et remises (`0%/-20%/-30%/-50%`) mesurent ~26–30 px de haut (bien sous la cible terrain `>= 48x48px` mains farinées).
  - `.pg-pay-chip` oscille entre `36px` (`02-specialized-pos.css:250`) et `44px` (`04-recipes-stocks-print.css:125`) — à uniformiser à `>= 48px` avec séparation nette Espèces / BaridiMob-CIB / Mixte / Crédit et bloc rendu monnaie + timbre fiscal cristallin.
  - Collision mobile entre `.pg-pos-sticky-bar` et `.pg-tour-fab`.
  - `sale-ticket.tsx` : bouton d'action et sélecteur 58mm/80mm non unifiés sur `Button` / `Tabs`, style inline `width: "11rem"`, police RTL cassée.
- **Clôture de caisse (`seller-blind-closing.tsx`, `cloture-form.tsx`) :**
  - Comptage billets/pièces algériens (2000 → 10 DA) sans boutons tactiles `+/-` ni sous-total par coupure.
  - Côté patron (`cloture-form.tsx`), la réconciliation de l'écart est reléguée à une petite ligne `text-xs` au lieu d'un bandeau clair (vert si `0 DA`, alerte chiffrée nette si écart).
- **Écran Labo KDS (`kitchen-lab-screen.tsx`, `tomorrow-lab-panel.tsx`) :**
  - Cartes trop petites (`text-base`, boutons `text-xs`) pour une lecture à 2 mètres sur tablette murale.
  - Manque une hiérarchie KDS immédiate : bandeau horaire/urgence → produit & parts en grand → bandeau rouge haute visibilité pour allergies → parfums/inscription → gros boutons tactiles `>= 48px`.
- **Auth `/connexion` & Vitrine `/vitrine/[slug]` :**
  - Sur `/connexion` mobile (`360px`), `.mp-showcase { min-height: 310px }` repousse le formulaire sous la ligne de flottaison ; `maison-pistache.css` contient ~250 lignes de règles mortes ; la vidéo précharge encore sur réseau `3g`.
  - `/vitrine/[slug]` manque de finition artisanale premium (cartes Tailwind grises brutes, bloc « Photo à venir » terne).

### Axe 5 — Responsive Mobile/Tablette & RTL Arabe Natif (10 / 15)
- **269 classes physiques Tailwind** (`ml-*`, `mr-*`, `pl-*`, `pr-*`, `left-*`, `right-*`, `border-l-*`, `border-r-*`, `text-left`, `text-right`) recensées dans `src/components/` et `src/app/`.
- **Propriétés CSS physiques** résiduelles dans `01-layout-core.css`, `02-specialized-pos.css`, `06-executive-cohesion.css`, `maison-pistache.css`.
- **101 flèches `→` / `←`** et icônes directionnelles (`arrow`, `chevron`) ne s'inversant pas en `[dir="rtl"]`.
- Plusieurs tableaux de gestion nécessitent un conteneur `.pg-table-wrap` avec indice visuel de défilement horizontal sur `360px`.

### Axe 6 — Performance Perçue & Hygiène Assets (7 / 10)
- `192,7 Ko` de CSS brut / `222,2 Ko` compilés avec doublons de sélecteurs et ~250 lignes inutilisées dans `maison-pistache.css`.
- Animations infinies (`pg-tour-pulse`, `pg-tour-bounce`) non indispensables ; `prefers-reduced-motion` à respecter strictement partout.

---

## 4. PLAN D'EXÉCUTION EN 4 VAGUES (ZÉRO RÉGRESSION MÉTIER / SÉCURITÉ)

1. **Vague 1 — Fondation Design System & Primitives UI**
   - Chargement `IBM_Plex_Sans_Arabic` via `next/font/google` (`--font-arabic`) et typographie RTL + correction `.sale-ticket` AR.
   - Consolidation `00-tokens.css` (`--ds-bg-elevated`, `--ds-control-pos: 48px`, `tabular-nums` global) + nettoyage des doublons/overrides dans `01`–`07`, `appearance.css`, `refinement.css` (tout en respectant 100 % des contrats de tests existants).
   - Durcissement `src/components/ui/*` : `Button` (`pos`, `danger`), création `Badge`, `EmptyState`, `PageHeader`, `StatCard`, auto-inversion RTL dans `workspace-icons.tsx`.
2. **Vague 2 — Shell, Navigation & Tableau de Bord Exécutif**
   - Regroupement métier visuel dans le menu « Plus » de `workspace-nav.tsx`, switch rapide FR/AR discret, alignements logiques, zéro chevauchement des FAB flottants.
   - Adoption `StatCard` / `EmptyState` dans `pilot-dashboard.tsx`, harmonisation des couleurs/tooltips de `dashboard-charts.tsx` & `sales-chart.tsx` sur les tokens `--ds-*`.
3. **Vague 3 — Excellence Terrain POS, Clôture, Labo KDS, Connexion & Vitrine**
   - POS (`sale-composer.tsx` + `sale-ticket.tsx`) : cibles `>= 48x48px`, séparation claire des paiements, timbre fiscal & rendu monnaie limpides, barre sticky propre, ticket 58/80mm FR & AR net.
   - Clôture (`seller-blind-closing.tsx` + `cloture-form.tsx`) : steppers `+/-` & sous-totaux par coupure DZ, bandeau de réconciliation patron vert/alerte chiffré.
   - Labo KDS (`kitchen-lab-screen.tsx` + `tomorrow-lab-panel.tsx`) : lisibilité à 2 m, bandeau allergie rouge haute visibilité, boutons `>= 48px`.
   - `/connexion`, `express-onboarding.tsx`, `/vitrine/[slug]` : nettoyage ~250 lignes mortes de `maison-pistache.css`, bloc mobile compact *above the fold*, skip vidéo sur `3g`, vitrine pâtisserie artisanale premium.
4. **Vague 4 — RTL Arabe Irréprochable, Responsive & Documentation**
   - Migration systématique des 269 classes physiques Tailwind vers leurs équivalents logiques (`ms-*`, `me-*`, `ps-*`, `pe-*`, `start-*`, `end-*`, `border-s-*`, `border-e-*`, `text-start`, `text-end`).
   - Inversion RTL des flèches/icônes directionnelles et audit tableaux scrollables `.pg-table-wrap`.
   - États vides homogènes sur Stock, Recettes, Cakes, Crédits, Finances + mise à jour `patisgest-app/DESIGN_SYSTEM.md`.
   - Validation finale complète (`tsc --noEmit`, `eslint`, `npm test`, `next build` + vérification visuelle multi-viewports FR & AR).

---

## 5. AUDIT V2 — POST-REFONTE, MODE SOMBRE & PARITÉ TRILINGUE (FR / AR / EN)

**Note globale actualisée : 98 / 100** (progression mesurée : **64 / 100** baseline → **92 / 100** fin Vagues 1–4 → **98 / 100** après V2 Trilingue & Finitions Mode Sombre).

### 5.1 Grille d'évaluation V2 (7 axes, incluant l'axe Parité Trilingue FR / AR / EN)

| Axe d'audit | Baseline V1 | Post-Vagues 1–4 | Post-V2 Final | Améliorations clés livrées |
| :--- | :---: | :---: | :---: | :--- |
| **1. Design Tokens, Mode Sombre & Cohérence Visuelle** | 12 / 20 | 17 / 20 | **19.5 / 20** | Élimination complète des classes claires en dur (`bg-white`, `bg-slate-*`, `text-slate-*`, `bg-amber-50`) sur `recon-panel.tsx`, `closing-operations.tsx`, `quality-operations.tsx` et `sale-credit-fields.tsx` ; compensation optique des bordures en `[data-mode='dark']` ; en-têtes de domaine sobres sans pills dans le menu latéral. |
| **2. Typographie FR/AR/EN & Lisibilité Chiffrée** | 9 / 15 | 14 / 15 | **15 / 15** | `Fraunces` + `Manrope` + `IBM Plex Sans Arabic` (`--font-arabic`), `text-wrap: balance` sur les titres display, `tabular-nums` systématique sur tous les montants `DA`, réconciliations, écarts, KDS et tableaux. |
| **3. Architecture d'Information & Charge Cognitive** | 13 / 20 | 18 / 20 | **19.5 / 20** | Règle des 5 secondes respectée sur `/tableau-de-bord`, navigation groupée par domaines métier, onglets de shell localisés FR/AR/EN, états vides et retours d'actions cohérents. |
| **4. Ergonomie Terrain POS, Clôture & Labo KDS** | 13 / 20 | 19 / 20 | **19.5 / 20** | Cibles tactiles `>= 48px` en caisse et labo KDS, coordination propre entre barre sticky POS et boutons flottants (`PâtiAssistant`, tour guidé), tickets thermiques 58/80mm lisibles en FR, AR (RTL) et EN, steppers billets/pièces DZ + bandeau d'écart clair. |
| **5. Responsive Mobile/Tablette & RTL Arabe Natif** | 10 / 15 | 14 / 15 | **14.5 / 15** | Classes logiques (`ms-*`, `me-*`, `ps-*`, `pe-*`, `text-start/end`), inversion RTL des flèches/icônes et du curseur de `login-form.tsx`, wrap sécurisé de la topbar/footer `/connexion` sur `360px`–`390px`, zéro overflow horizontal. |
| **6. Parité Trilingue FR / AR / EN & Switcher Global** *(Nouvel axe V2)* | 4 / 10 *(non couvert en V1)* | 5 / 10 | **10 / 10** | Sélecteur segmenté interactif `FR \| عربي \| EN` (`role="radiogroup"`, `aria-checked`) dans le shell et `/connexion` ; +200 entrées ajoutées dans `i18n-en.ts` ; 100 % trilingue sur `/connexion` (zéro fuite anglaise sur FR), shell, navigation, dashboard, `PâtiAssistant` (y compris dictée vocale `fr-FR` / `ar-DZ` / `en-US`), POS, ticket thermique, clôture vendeur/patron et KDS labo. |
| **7. Performance Perçue & Hygiène Assets** | 7 / 10 | 9 / 10 | **9.5 / 10** | Nettoyage CSS, vidéo `/connexion` désactivée sur réseaux lents/mobiles, respect strict de `prefers-reduced-motion`, démarrage serveur dev fiabilisé (`rm -rf .next/dev` avant `next dev` pour éviter toute boucle Turbopack après build). |
| **SCORE GLOBAL PONDÉRÉ** | **64 / 100** | **92 / 100** | **98 / 100** | **Standard SaaS B2B / POS production-ready sur les 3 langues (FR, AR RTL, EN), mode clair et mode sombre, desktop et mobile.** |

### 5.2 Défauts critiques identifiés et éliminés en V2

1. **Sélecteur de langue incomplet & texte mort sur `/connexion`** : `LanguageToggle` ne permettait de basculer qu'entre `FR` et `AR`, tandis que `/connexion` affichait un texte statique `"FR · عربي · EN"` non cliquable et des libellés anglais en dur (`"Sign In"`, `"Create Account"`, `"Empty"`) même lorsque la locale était `fr`. → Remplacé par un contrôle segmenté accessible `FR | عربي | EN` et une localisation intégrale de `connexion/page.tsx`, `login-form.tsx`, `maison-pistache-showcase.tsx` et `theme-toggle.tsx`.
2. **Dictionnaire anglais lacunaire (`i18n-en.ts`) & composants limités à `isAr ? ar : fr`** : Les composants métier critiques ignoraient la locale `"en"` (`PâtiAssistant`, `workspace-nav`, `dashboard-shell-tabs`, `kitchen-lab-screen`, `seller-blind-closing`, `cloture-form`, `sale-composer`, `sale-ticket`, `sale-credit-fields`, header/footer `(app)/layout.tsx`). → Tous migrés vers un routage trilingue complet (`fr` / `ar` / `en`) avec conservation intacte de toute la logique métier, fiscale et RBAC.
3. **Zones blanches résiduelles en mode sombre** : `recon-panel.tsx`, `closing-operations.tsx`, `quality-operations.tsx` et `sale-credit-fields.tsx` utilisaient encore des classes Tailwind `bg-white`, `bg-slate-50`, `bg-amber-50` et `text-slate-700`. → Entièrement basculés sur les tokens sémantiques `--pg-surface`, `--pg-subtle`, `--pg-ink`, `--pg-muted`, `--pg-line`, `--pg-ok-*`, `--pg-warn-*`, `--pg-bad-*`.
4. **Détails visuels & lisibilité** : Suppression des pilules/encadrés superflus sur les titres de section du menu latéral (`workspace-nav.tsx`), compensation optique des bordures en mode sombre, équilibrage `text-wrap: balance` des titres display et sécurisation du retour à la ligne sur mobile étroit pour `/connexion`.

### 5.3 Garde-fous métier vérifiés (Zéro régression)
- Aucune modification des migrations SQL, schémas, calculs TVA/timbre/CUMP, vérifications RBAC/PIN, `acces_modules`, contrats Server Actions ni isolation `localStorage`.
- Contrat `evaluatePasswordStrength` conservé à l'identique dans `src/lib/maison-pistache.ts` (seul le libellé affiché est traduit côté UI).
- Validation systématique : `tsc --noEmit`, `eslint`, tests unitaires (`trilingual-guided`, `design-refinement`, `i18n-100`, `deconnexion-locale`), `next build`, et inspection visuelle réelle Playwright (FR, EN, AR RTL, Mode Sombre, Mobile `390×844`).
