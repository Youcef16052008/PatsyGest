# PÂTISGEST — PLAYBOOK DE REPRODUCTION 100 % IDENTIQUE (PARTIE 1 / 2)
## Plans d'exécution, Sprints 1–2–3 + Hotfix 3.1, Migrations SQL (71→74) & Suites de Tests Automatisés

> **Objectif de ce document (Partie 1 + Partie 2) :** Permettre à n'importe quel agent IA de développement de reproduire **à 100 % à l'identique** l'ensemble des travaux réalisés durant cette session sur `patisgest-app/` (Sprints 1, 2, 3 et Hotfix 3.1 pre-flight pilote mono-site), **ou** de les adapter proprement à une autre branche/base selon les recommandations architecturales incluses.
> **Complément indissociable :** `docs/AGENT-PLAYBOOK-PART-2-APP-CODE-BACKEND-UI.md` contient **100 % du code TypeScript/React/API/UI** sans aucune troncature.
> **Date de capture :** 2026-12-13 · **Version de schéma finale :** `app_schema_version = 74` · **Chaîne SQL active :** `73` fichiers (`01`→`74`, `02-seed-pilote.sql` exclu).

---

## 1. INSTRUCTIONS DIRECTES POUR L'AGENT REPRODUCTEUR (MODE IDENTIQUE OU ADAPTÉ)

### 1.1 Comment exécuter ce Playbook à l'identique (100 % fidèle)
1. **Vérifier le socle de départ :** la base doit être au minimum à la migration `70-qodra-flow-roi-audit.sql`, avec Next.js 16 / React 19 / TypeScript / Supabase SSR et PGlite pour les tests.
2. **Appliquer dans l'ordre strict :**
   - **Étape 1 (Sprint 1 — Vérité caisse & Anti-vol) :** écrire `supabase/71-verite-caisse-et-antivol.sql`, créer/mettre à jour les modules Sprint 1 (Partie 2, sections 2.1, 3.1, 4.1), supprimer les 6 Server Actions mortes + `src/components/cash-closing-quick.tsx`, et ajouter `tests/sprint1-verite-caisse-antivol.test.mjs`.
   - **Étape 2 (Sprint 2 — Comptoir ↔ Labo, Gâteaux & Coûts OF) :** écrire `supabase/72-cakes-labo-stock-couts.sql`, mettre à jour les modules gâteaux/labo/coûts/OF/PâtiAssistant (Partie 2, sections 2.2, 4.2), et ajouter `tests/sprint2-cakes-labo-stock-couts.test.mjs`.
   - **Étape 3 (Sprint 3 — Hors-ligne fiable, Anti-clonage HMAC, Terrain DZ & Régime minceur) :** écrire `supabase/73-terrain-dz-offline-securite.sql`, créer/mettre à jour les modules hors-ligne/HMAC/timeout/RawBT/pack DZ/i18n (Partie 2, sections 2.3, 3.2, 4.3), supprimer les 5 composants redondants (`guided-onboarding-card.tsx`, `guided-tour-overlay.tsx`, `demo-module-guide.tsx`, `shop-advisor-panel.tsx`, `owner-motion-control.tsx`), et ajouter `tests/sprint3-offline-securite-terrain.test.mjs`.
   - **Étape 4 (Hotfix 3.1 — Pre-Flight Pilote Mono-Site) :** écrire `supabase/74-hotfix-pilote-securite-caisse.sql`, mettre à jour `src/lib/schema-version.ts` (`74`), enregistrer `71..74` dans `migrations/repetition.json` avec leurs empreintes SHA-256 exactes, masquer B2B (`ML-19`) dans `cash-workspace.tsx` + `pilot-dashboard.tsx` quand `transferts` est désactivé, ajouter `configurerSecuriteCaisseAction` + `src/components/cash-security-settings.tsx` câblé dans `src/app/(app)/parametres/page.tsx`, aligner `tests/inventaire-surface.json` (124 actions) et ajouter `tests/sprint3-1-hotfix-pilote.test.mjs`.
   - **Étape 5 (Validation complète) :** exécuter dans l'ordre les commandes de la section 1.4.

### 1.2 Règles d'adaptation si votre codebase cible diffère (Recommandations Agent)
- **Jamais réécrire l'historique SQL :** toute nouvelle modification PostgreSQL doit être livrée dans une nouvelle migration numérotée **100 % idempotente** (`IF NOT EXISTS`, `CREATE OR REPLACE`, `DROP CONSTRAINT IF EXISTS`, `ON CONFLICT DO UPDATE SET version = GREATEST(...)`).
- **Fuseau horaire Algérie obligatoire :** remplacer tout `current_date` SQL par `(now() at time zone 'Africa/Algiers')::date`.
- **Sécurité `SECURITY DEFINER` stricte :** chaque fonction RPC SQL doit avoir `set search_path = ''`, `revoke all on function ... from public, anon, authenticated;` puis `grant execute ... to authenticated, service_role;` (ou `service_role` seul pour les RPC admin/publiques sensibles).
- **Secrets & PIN :** ne jamais renvoyer ni stocker de PIN en clair ; hacher côté PostgreSQL (`sha256$<salt>$<hash>`) et n'exposer au client qu'un booléen `pinConfigure`. Ne jamais préfixer `BACKUP_HMAC_SECRET` avec `NEXT_PUBLIC_`.
- **Hygiène TypeScript / Next.js :** zéro bloc `catch {}` vide (toujours `logIgnoredError(scope, err)`), zéro `as any`, zéro `window.alert` / `window.open` bloquant, imports strictement en tête de fichier.
- **Périmètre gelé post-pilote (Sprint 4) :** ne pas activer les transferts multi-boutiques en 2 temps (`ML-18`), le grand-livre grossistes B2B (`ML-19`), ni le DRM ECDSA hors-ligne (`RT-09` avancé) pour un client mono-site ; désactiver la clé `transferts` dans `acces_modules` pour les masquer et bloquer proprement.
- **Compatibilité descendante des tests :** si vous ajoutez ou supprimez une Server Action (`"use server"`), mettez à jour `tests/inventaire-surface.json`, `tests/vague4-inventaire.test.mjs` et `tests/actions-caisse-surface.test.mjs`.

### 1.3 Fichiers supprimés volontairement (Régime minceur & Nettoyage)
- **6 composants supprimés :**
  1. `patisgest-app/src/components/cash-closing-quick.tsx` (Sprint 1 — doublon clôture)
  2. `patisgest-app/src/components/guided-onboarding-card.tsx` (Sprint 3 — doublon onboarding)
  3. `patisgest-app/src/components/guided-tour-overlay.tsx` (Sprint 3 — doublon tour guidé)
  4. `patisgest-app/src/components/demo-module-guide.tsx` (Sprint 3 — guide démo redondant)
  5. `patisgest-app/src/components/shop-advisor-panel.tsx` (Sprint 3 — doublon conseil)
  6. `patisgest-app/src/components/owner-motion-control.tsx` (Sprint 3 — contrôle redondant)
- **Server Actions mortes / failles supprimées (Sprint 1) :**
  - Suppression de `returnToOwnerAccount` et du cookie `actingAsOwner` (`RT-05`).
  - Suppression des 6 actions mortes recensées dans l'audit (`sellProduct`, actions obsolètes de `actions-clotures.ts`, `actions-recettes.ts`, `actions-restauration.ts`).

### 1.4 Commandes de vérification & Déploiement Production
```bash
# 1. Reconstruire et vérifier la chaîne SQL (73 fichiers, 01 -> 74, seed exclu)
npm --prefix patisgest-app run build:chain
npm --prefix patisgest-app run build:chain -- --check

# 2. Vérification statique TypeScript + ESLint
env -C patisgest-app npx tsc --noEmit
env -C patisgest-app npx eslint src/

# 3. Suites critiques Sprints 1, 2, 3, Hotfix 3.1 & Suite Pro
env -C patisgest-app node --experimental-strip-types --experimental-test-module-mocks \
  --import ./tests/mocks/register-hooks.mjs --test \
  tests/sprint1-verite-caisse-antivol.test.mjs \
  tests/sprint2-cakes-labo-stock-couts.test.mjs \
  tests/sprint3-offline-securite-terrain.test.mjs \
  tests/sprint3-1-hotfix-pilote.test.mjs \
  tests/suite-pro-dz-db.test.mjs \
  tests/solidification-67-db.test.mjs \
  tests/solidification-68-db.test.mjs \
  tests/chaine-rejouable.test.mjs \
  tests/migrations-repetition.test.mjs \
  tests/vague4-inventaire.test.mjs \
  tests/actions-caisse-surface.test.mjs
npm --prefix patisgest-app run test:suite-pro

# 4. Suite complète (1 106 tests : 1 094 PASS, 8 FAIL hors-périmètre = 1 OCR sans tessdata + 7 brouillons 102)
npm --prefix patisgest-app test

# 5. Build de production Next.js 16 (Turbopack)
env -C patisgest-app NODE_ENV=production npm run build
```

---

## 2. PLAN DÉTAILLÉ PAR SPRINT & RAPPORT D'AUDIT FINAL

### 2.1 Découpage exact des 4 phases exécutées

#### SPRINT 1 — Vérité Comptable Unique & Anti-Vol Caissier (`ML-09..16`, `RT-01..07`, Migration `71`)
- **Vérité comptable unique (`ML-13`, `ML-10`, `ML-15`) :** création de la fonction SQL canonique `public.patisgest_synthese_jour_caisse` + RPC propriétaire `public.synthese_jour_caisse` + moteur TS miroir `src/lib/daily-cash-truth.ts`. Tous les écrans (`ClotureForm`, `EveningZTicketPanel`, `ReconPanel`, `PilotDashboard`, `monthly-finance.ts`, exports comptable & DGI/FEC) convergent au dinar près (**17 300 DA tiroir / 16 800 DA CA Net TTC** sur le scénario de référence Track 1.3).
- **Règlements crédits & boîtes mixtes (`ML-09`, `ML-11`, `ML-14`) :** `p_site_id` obligatoire sur `enregistrer_reglement_credit` ; calcul exact des boîtes mixtes dans `src/lib/mixed-box-cart.ts` ; ventilation réelle `paiements_detail` JSONB.
- **Avoirs & échanges (`ML-12`, `RT-04`) :** proratisation des avoirs sur le net payé après remise ; ajout du mode `echange` neutre en trésorerie (0 DA) ; verrouillage SQL strict `v_role <> 'proprietaire'` (errcode `42501`).
- **Anti-vol caissier (`RT-01`, `RT-02`, `RT-03`) :** vue `vendeur_ventes` plafonnée aux 3 derniers tickets par boutique pour le rôle `vendeur` ; plafonds configurables sur `sorties_tiroir` (défaut 2 000 DA/op, 5 000 DA/jour, motif ≥ 3 car.) ; plafond remise vendeur (défaut 0 %) avec déblocage par PIN patron haché côté serveur (`patisgest_verifier_pin_patron` + `configurer_securite_caisse`) + alertes `notifications_patron`.
- **Cloisonnement & sécurité session (`RT-05`, `RT-06`, `RT-07`) :** suppression définitive du cookie `actingAsOwner` ; cloisonnement/purge `localStorage` par `clientId` (`src/lib/client-storage-isolation.ts`, `src/lib/deconnexion-locale.ts`) ; `modeGratuit()` à `false` par défaut (`src/lib/licence-mode.ts`).

#### SPRINT 2 — Comptoir ↔ Labo, Commandes Gâteaux & Précision Matières/Coûts (`ML-01..08`, `ML-17`, `RT-10`, Migration `72`)
- **Commandes gâteaux reliées à caisse, stock & labo (`ML-17`, Track 2) :** persistance DB de `site_id`, `mode_paiement` (acompte + solde), `frais_livraison_da`, `caution_presentoir_da`, `allergies`, `avancement_labo`, `code_suivi` ; injection des encaissements/remboursements gâteaux dans `patisgest_synthese_jour_caisse` sans **aucun double comptage** de l'acompte entre J1 et J5 ; seuil 30 % calculé sur le **TTC complet** ; déduction automatique du lot OF à la transition `livre` ; édition et annulation contrôlées/auditées ; génération `code_suivi` sur la vitrine publique ; auto-refresh 30 s + persistance DB de `KitchenLabScreen`.
- **Précision matières, lots & coûts OF (`ML-01..08`) :** précision 6 décimales sur consommations/recettes (`numeric(16,6)`) ; préservation de `lots.pu` historiques lors d'une mise à jour de prix matière (`maj_prix_achat_matiere` met à jour `dernier_pu_achat` + `historique_prix`) ; héritage PU labo + statut `prix_a_valider` ; `fournisseur_id` dans `historique_prix` ; coût OF complet incluant main-d'œuvre, manquants et pertes réelles dans `terminer_of`.
- **Garde-fou PâtiAssistant (`RT-10`) :** distinction déterministe prix total vs prix unitaire (ex. `500 g beurre à 1200 DA = 2400 DA/kg`, `2 sacs 25 kg farine à 4400 DA = 88 DA/kg`) et rejet des bornes absurdes dans `src/lib/assistant/engine.ts`.

#### SPRINT 3 — Hors-Ligne Fiable, Anti-Clonage HMAC, Terrain Algérie & Régime Minceur (`ML-20`, `RT-08`, `RT-09` partiel, Track 5 & 6, Migration `73`)
- **Mode hors-ligne POS fiable (`ML-20`, Track 3.3) :** auto-sync sur événement `online` + montage (`sale-form.tsx`, `coquille-hors-ligne.tsx`) ; conservation de `date_vente_originale` (fenêtre `[J-7..J]`) et des prix figés `puFige`/`prixTtcFige` avec trace `VENTE_HORS_LIGNE_ECART_PRIX` en `journal_audit` ; bannière `authExpired` dédiée ; compteur multi-caissiers isolé par client ; dead-letter `failed` dans `offline-ops-queue.ts` (zéro blocage Head-of-Line) + actions `retryOfflineOp`/`dismissOfflineOp` ; suppression du toggle placebo Local/Cloud dans `storage-mode-settings.tsx`.
- **Anti-clonage & contrôle licence (`RT-08`, `RT-09` partiel) :** signature/vérification HMAC-SHA256 sur les sauvegardes (`src/lib/sauvegarde-hmac.ts`, routes `/api/sauvegarde` & `/api/sauvegarde/restaurer`) bloquant toute falsification ou clonage cross-tenant ; politique anti-fail-open `resoudreStatutEssaiSurTimeout` (cache 15 min, refus sur compte expiré/verrouillé) dans `src/lib/trial-timeout-policy.ts` & `src/lib/trial-server.ts`.
- **Autorité stricte `acces_modules` & Régime minceur :** `src/lib/module-filter.ts` appliqué sur la navigation, le dashboard et PâtiAssistant (fail-closed) ; suppression des 5 composants redondants ; allègement de `PilotDashboard` en mono-site.
- **Terrain Algérie (Track 5) :** `importer_pack_patisserie_dz` étendu aux 35 articles DZ (dont Baguette 10 DA) + persistance `regime_fiscal` (`IFU`/`REEL`) + `p_stock_depart`/`stock_initialise` ; quota vitrine Rush Aïd configurable `clients.vitrine_max_commandes_heure` (10..2000, défaut 120/h) ; pont **RawBT** Bluetooth Classic SPP/USB (`buildRawBtPrintHref` dans `src/lib/escpos-bluetooth.ts`, `src/components/thermal-print-controls.tsx`) ; désactivation totale de `MutationObserver` en français dans `locale-provider.tsx`.

#### HOTFIX 3.1 — Pre-Flight Pilote Mono-Site (Migration `74`)
- **Migration `74-hotfix-pilote-securite-caisse.sql` (`app_schema_version = 74`) :**
  1. `DROP FUNCTION IF EXISTS public.importer_pack_patisserie_dz(text, text);` supprimant l'ambiguïté PostgreSQL lors d'appels à 2 arguments (la version 3 args avec `default false` de la migration 73 répond aux appels 2 et 3 arguments).
  2. Restauration du marqueur idempotent exact dans `valider_tiroir_jour` empêchant un rejeu historique de `62-suite-pro-dz.sql` d'injecter une double déduction d'`avances_tiroir_jour`.
- **Masquage complet B2B (`ML-19`) quand `transferts` est désactivé :** propagation de `disabledModules` dans `src/app/(app)/[module]/page.tsx` → `CashWorkspace` (masque `B2bQuickDeliveryComposer` et `SignedTransferSlipsPanel`) et bascule de `PilotDashboard` vers `CreditsWorkspace` (carnet comptoir particuliers seul) au lieu de `B2bWholesalerLedger`.
- **Interface « Sécurité caisse » dans `/parametres` (propriétaire seul) :** `configurerSecuriteCaisseAction` dans `src/lib/actions-caisse.ts` + composant `src/components/cash-security-settings.tsx` + câblage dans l'onglet *Sauvegarde & Avancé* de `src/app/(app)/parametres/page.tsx` (sans jamais exposer `pin_patron_hash`).
- **Préservation dépendance `transfert → reception` dans `offline-ops-queue.ts` :** une réception de bon dépendante d'un transfert en dead-letter attend la reprise du transfert, sans bloquer les opérations indépendantes.

### 2.2 Copie intégrale du Rapport d'Audit Final (`audit/RAPPORT-POST-SPRINTS-1-2-3.md`)

# PÂTISGEST — RAPPORT D'AUDIT & RE-SCORING POST-SPRINTS 1, 2 & 3

> **Date de vérification :** 2026-12-13  
> **Référentiel d'audit :** `audit/ANALYSE-TERRAIN-FLUX-ARGENT-REDTEAM.md` (Score initial : **328 / 1 000**)  
> **Périmètre évalué :** État réel de `patisgest-app/` après exécution complète des Sprints 1 (`71-verite-caisse-et-antivol.sql`), 2 (`72-cakes-labo-stock-couts.sql`), 3 (`73-terrain-dz-offline-securite.sql`) et **Hotfix 3.1 pre-flight** (`74-hotfix-pilote-securite-caisse.sql`), prouvé par `tsc --noEmit`, `eslint`, tests PGlite + Node (`node:test`) et build de production `next build` (Next.js 16.4.6 Turbopack).

---

## 1. VERDICT EXÉCUTIF

| Périmètre | Score Avant | Score Après | Évolution | Verdict |
| :--- | :---: | :---: | :---: | :--- |
| **Pilote Mono-Site (Comptoir + Labo sur place)** | **328 / 1 000** | **884 / 1 000** | **+556 pts** | **CONDITIONAL-GO** |
| **Global Multi-Boutiques & Grossistes B2B (10+ boutiques)** | **328 / 1 000** | **796 / 1 000** | **+468 pts** | **NO-GO (Sprint 4 requis)** |

### Conditions exactes du `CONDITIONAL-GO` (Pilote Mono-Site)
Aucun blocage applicatif ou comptable ne subsiste dans le code pour un premier établissement mono-site (comptoir + laboratoire au même endroit). Le passage en `GO` effectif dépend uniquement de **4 actions d'exploitation manuelles** lors du déploiement :
1. Appliquer dans l'ordre les migrations SQL **`70` → `71` → `72` → `73` → `74`** sur la base Supabase de production (et vérifier `app_schema_version = 74`).
2. Renseigner les variables d'environnement de production : `BACKUP_HMAC_SECRET` (≥ 32 caractères aléatoires, **jamais** `NEXT_PUBLIC_*`), `PATISGEST_MODE_GRATUIT=0`, `NEXT_PUBLIC_PATISGEST_MODE_GRATUIT=0`.
3. Désactiver dans `acces_modules` du tenant pilote la clé **`transferts`** (masque automatiquement `MultiBoutiqueHub`, `B2bQuickDeliveryComposer`, `SignedTransferSlipsPanel` et `B2bWholesalerLedger` au profit du carnet particuliers `CreditsWorkspace`, et selon besoin `qualite` / `tracabilite`).
4. Configurer depuis `/parametres` → **Sauvegarde & Avancé → Sécurité caisse** le **PIN patron**, les plafonds vendeur (remise & sorties tiroir) et le timbre fiscal LF 2026, puis valider un ticket réel via **RawBT (Bluetooth Classic SPP / USB)** en 58 mm ou 80 mm avant le premier service.

---

## 2. RE-SCORING DÉTAILLÉ PAR TRACK (`/ 1 000`)

| Track | Domaine audité | Barème | Initial | **Mono-Site Pilote** | **Global Multi-Boutiques** | Synthèse factuelle |
| :--- | :--- | :---: | :---: | :---: | :---: | :--- |
| **Track 1** | Réconciliation comptable « 1 Dinar & 1 Gramme » (Achats → Stock → Coûts → Production → POS → Clôture → SIG → DGI/FEC) | 220 | 62 | **202** | **194** | **ML-01..ML-16 100 % corrigées et prouvées.** Fonction SQL canonique unique `patisgest_synthese_jour_caisse` convergeant vers **17 300 DA tiroir** et **16 800 DA CA Net TTC** sur 100 % des écrans. Reste mineur : double moteur de charges fixes (`parametres_couts` vs `pricing_hub_configs`). |
| **Track 2** | Cycle de vie Cake Design, Fêtes (Aïd/Ramadan) & Vitrine publique | 160 | 48 | **146** | **142** | **ML-17 100 % corrigée.** Acomptes/soldes/livraison/caution persistés en DB et injectés dans caisse/Z/SIG/DGI/FEC sans double comptage ; déduction lot OF à `livre` ; seuil 30 % sur TTC ; édition/annulation contrôlées ; allergies DB + écran labo auto-rafraîchi (30 s) ; quota vitrine configurable **10..2 000/h** (défaut 120). `fetes-planner.tsx` masqué en prod (non reconstruit en SQL). |
| **Track 3** | Multi-boutiques, Grossistes B2B & Chaos Hors-Ligne | 160 | 52 | **142** | **92** | **ML-20 & Track 3.3 100 % corrigés** (auto-sync `online` + montage, `date_vente_originale` [J-7..J], prix figés `puFige`/`prixTtcFige` + audit `VENTE_HORS_LIGNE_ECART_PRIX`, bannière `authExpired`, compteur multi-caissiers, dead-letter `offline-ops-queue` zéro Head-of-Line, fin du toggle placebo Local/Cloud). **Gelés post-pilote :** `ML-18` (transferts `en_transit`) et `ML-19` (ventes/stock B2B + lettrage FIFO) non touchés, proprement masqués en mono-site. |
| **Track 4** | Audit Adversarial Red-Team (Vol caissier, Escalade privilèges, PâtiAssistant, Piratage licence) | 180 | 64 | **162** | **152** | **RT-01 à RT-08 et RT-10 fermés.** Clôture aveugle réelle (`vendeur_ventes` plafonnée à 3 tickets), plafonds `sorties_tiroir`, plafond remise SQL + PIN patron, `enregistrer_avoir_article` propriétaire seul en SQL, fin du cookie `actingAsOwner`, `localStorage` cloisonné et purgé, `modeGratuit()` = `false` par défaut, HMAC-SHA256 anti-clonage sauvegardes, cache vérifié 15 min sans fail-open sur timeout RPC. **Gelé post-pilote :** `RT-09` avancé (clé ECDSA épinglée + RLS abonnement sur toutes tables). |
| **Track 5** | UX Terrain Algérie, Arabe/RTL & Friction des 10 premières minutes | 140 | 58 | **118** | **114** | **Pack DZ complet (35 articles dont Baguette 10 DA)** en SQL + persistance `regime_fiscal` + option `stock_depart`/`stock_initialise` ; pont **RawBT** Bluetooth Classic SPP/USB + `@page` 58/80 mm ; **0 `MutationObserver` en français** + debounce 100 ms scopé en AR/EN ; `PosProductTile` mémoïsé + barre sticky encaissement mobile ; bilingue FR/AR + `DA`/`دج` + RTL logique sur les 7 écrans critiques. Reste : ~90 écrans secondaires encore traduits par le filet DOM debouncé + quelques classes LTR physiques hors parcours critique. |
| **Track 6** | Obésité fonctionnelle, Modules morts & Cohérence produit | 140 | 44 | **114** | **102** | **6 Server Actions mortes + 6 composants doublons/morts supprimés** (`cash-closing-quick`, `guided-onboarding-card`, `guided-tour-overlay`, `demo-module-guide`, `shop-advisor-panel`, `owner-motion-control`). Autorité stricte `acces_modules` partout (nav, dashboards, PâtiAssistant fail-closed). `PilotDashboard` allégé en mono-site (masque `MultiBoutiqueHub`, 1 seule source pointage `pointages_avances`, fin des doublons compacts). Reste : 10 composants `demo-only` et double table dettes fournisseurs/grossistes à consolider au Sprint 4. |
| **TOTAL** | **Indice de maturité terrain** | **1 000** | **328** | **884** | **796** | **Pilote Mono-Site : `CONDITIONAL-GO` · Multi-Boutiques/B2B : `NO-GO`** |

---

## 3. STATUT DE RÉSOLUTION DES 20 FUITES (`ML-01..20`) & 10 VECTEURS RED-TEAM (`RT-01..10`)

| Catégorie | Résolus & Prouvés par Tests | Partiels / Gelés Post-Pilote (Sprint 4) |
| :--- | :--- | :--- |
| **Fuites d'argent (`ML`)** | **18 / 20** : `ML-01`, `ML-02`, `ML-03`, `ML-04`, `ML-05`, `ML-06`, `ML-07`, `ML-08`, `ML-09`, `ML-10`, `ML-11`, `ML-12`, `ML-13`, `ML-14`, `ML-15`, `ML-16`, `ML-17`, `ML-20` | **2 / 20 gelés hors-périmètre mono-site :** `ML-18` (transferts multi-boutiques en 2 temps) et `ML-19` (grossistes B2B + tournées pain). Masqués/bloqués en pilote mono-site. |
| **Red-Team (`RT`)** | **9 / 10 complets + 1 partiel :** `RT-01`, `RT-02`, `RT-03`, `RT-04`, `RT-05`, `RT-06`, `RT-07`, `RT-08`, `RT-10` + `RT-09` (cache serveur 15 min anti-fail-open) | **1 partiel gelé post-pilote :** `RT-09` avancé (épinglage clé publique ECDSA build-time + RLS SQL bloquant les écritures d'un abonnement expiré). |

---

## 4. PREUVES AUTOMATISÉES EXÉCUTÉES (ÉTAT FINAL)

| Vérification | Résultat | Détail |
| :--- | :---: | :--- |
| `npm run build:chain -- --check` | **PASS** | 73 fichiers de schéma (`01`→`74`, `02-seed-pilote.sql` exclu), `1 105 455` octets, empreintes SHA-256 vérifiées contre `migrations/repetition.json`. |
| `npx tsc --noEmit` | **PASS (0 erreur)** | Codebase TypeScript complète vérifiée sans erreur. |
| `npx eslint` (fichiers Sprints 1–3 + Hotfix 3.1) | **PASS (0 erreur, 0 warning)** | Règles React Hooks, Next.js et TypeScript respectées. |
| Tests Sprint 1 (`sprint1-verite-caisse-antivol.test.mjs`) | **PASS (8 / 8)** | Convergence Track 1.3 exacte : **17 300 DA tiroir** et **16 800 DA CA Net TTC** ; RT-01..07 prouvés sur PGlite. |
| Tests Sprint 2 (`sprint2-cakes-labo-stock-couts.test.mjs`) | **PASS (6 / 6)** | ML-01..08, ML-17 (gâteau 30 000 DA TTC sans double comptage, OF déduit à `livre`, allergies/labo DB) et RT-10 prouvés sur PGlite. |
| Tests Sprint 3 (`sprint3-offline-securite-terrain.test.mjs`) | **PASS (12 / 12)** | ML-20 rejeu hors-ligne, dead-letter `offline-ops-queue`, HMAC RT-08, anti-fail-open timeout licence, `acces_modules`, pack 35 articles DZ + `regime_fiscal` + `stock_depart`, quota vitrine Rush Aïd, RawBT URI, FR zéro `MutationObserver`. |
| Tests Hotfix 3.1 (`sprint3-1-hotfix-pilote.test.mjs`) | **PASS (4 / 4)** | Migration 74 idempotente, appel 2 args `importer_pack_patisserie_dz` sans ambiguïté, zéro double déduction d'avances après rejeu 62, RPC `configurer_securite_caisse` + UI `/parametres` sans exposition du hash PIN, masquage complet B2B quand `transferts` désactivé. |
| Tests `test:suite-pro` | **PASS (24 / 24)** | SIG, analytique multi-boutiques, ESC/POS, paie, file unifiée. |
| Suite complète `npm --prefix patisgest-app test` | **1 094 PASS / 8 FAIL** *(sur 1 106, 3 SKIP, 1 TODO)* | **0 échec applicatif ou SQL** : les 8 seuls échecs sont 1 test OCR local faute de `tessdata` (`ocr-production.test.mjs`) et 7 tests historiques du brouillon 102 (`of-cout-partiel-brouillon`, `of-perte-experimentale`) remplacés par la migration 72. |
| `NODE_ENV=production npm run build` | **PASS** | Next.js 16.4.6 Turbopack : compilation + TypeScript + pré-rendu OK. |

### Tailles de bundles mesurées après build (`next build` — `.next/server/app/*/page_client-reference-manifest.js`)
- **`/caisse` (route dynamique `/[module]`) :** 25 chunks JS + 1 CSS — **1 498,4 Ko brut / 422,0 Ko gzip** *(mutualise le shell des modules ; le dictionnaire arabe complet n'est pas inclus statiquement)*
- **`/tableau-de-bord` :** 19 chunks JS + 1 CSS — **1 186,7 Ko brut / 341,8 Ko gzip**
- **`/connexion` :** 5 chunks JS + 2 CSS — **285,3 Ko brut / 62,6 Ko gzip**

---

## 5. FEUILLE DE ROUTE POST-PILOTE (SPRINT 4 — AVANT 10+ BOUTIQUES)

1. **`ML-18` (Multi-boutiques) :** Transferts en 2 temps (`en_transit` bloqué jusqu'à signature Boutique B + passage automatique des écarts en mouvement `perte`).
2. **`ML-19` (Grossistes B2B & Tournées Pain) :** Générer une vraie `ventes` B2B déduisant le stock + avoirs retours invendus + lettrage FIFO + unification `dettes_fournisseurs` / `dettes_grossistes`.
3. **`RT-09` (DRM commercial complet) :** Épinglage build-time de la clé publique ECDSA + politiques RLS PostgreSQL bloquant les écritures des comptes expirés/suspendus.
4. **Découpage des routes `/caisse` vs `/[module]` :** Isoler `/caisse` en route dédiée pour ramener son bundle client sous **150 Ko gzip** sur tablettes Android 2 Go RAM, et éliminer les 10 composants `demo-only` + le second moteur de charges fixes (`pricing_hub_configs`).

---

## 3. MIGRATIONS SQL COMPLÈTES (100 % VERBATIM — ZÉRO OMISSION)


### `patisgest-app/supabase/71-verite-caisse-et-antivol.sql`

> **Rôle / Sprint :** Sprint 1 — Vérité Comptable Unique & Anti-Vol Caissier (ML-09..16, RT-01..04)

- **Lignes :** 1699 · **Taille :** 73089 octets · **SHA-256 :** `103d201e6228dc7238567372db558b5cd212248f224c2f7896dd66d51a68275d`

```sql
-- Migration 71 — Sprint 1 : Vérité Comptable Unique & Anti-Vol Caissier (PâtisGest)
--
-- Corrige en une migration idempotente les écarts comptables et failles sécurité
-- identifiés dans audit/ANALYSE-TERRAIN-FLUX-ARGENT-REDTEAM.md :
--   * ML-09 : site_id obligatoire sur enregistrer_reglement_credit (mode espèces rattaché au site actif)
--   * ML-10 : suppression de la double déduction des sorties_tiroir entre suite_cloture_avances et valider_tiroir_jour
--   * ML-12 : proratisation des avoirs sur le net payé après remise + motif 'echange' neutre en trésorerie (0 DA)
--   * ML-13 : fonction SQL canonique unique public.patisgest_synthese_jour_caisse lisant paiements_detail JSONB
--   * ML-15 : inclusion du droit de timbre fiscal LF 2026 dans la synthèse tiroir + retour timbreFiscalDa
--   * RT-01 : vue vendeur_ventes plafonnée aux 3 derniers tickets par boutique pour le rôle vendeur
--   * RT-02 : plafonds configurables sur sorties_tiroir pour vendeur (défaut 2 000 DA/sortie, 5 000 DA/jour, motif >= 3 car.) + alerte patron
--   * RT-03 : plafond configurable sur remise vendeur dans vendre_panier_complet (défaut 0 %) avec déblocage par PIN patron vérifié côté serveur
--   * RT-04 : restriction stricte d'enregistrer_avoir_article / enregistrer_avoir au rôle 'proprietaire' uniquement (42501)
--
-- Règles strictes :
--   - Zéro current_date (toujours (now() at time zone 'Africa/Algiers')::date)
--   - Zéro privilège PUBLIC / anon sur les fonctions SECURITY DEFINER
--   - 100 % idempotent (rejouable sur PostgreSQL/Supabase et PGlite)

begin;

-- ---------------------------------------------------------------------------
-- 1. Paramètres anti-vol et timbre fiscal sur public.clients
-- ---------------------------------------------------------------------------
alter table public.clients
  add column if not exists plafond_sortie_vendeur_da numeric(12,2) not null default 2000,
  add column if not exists plafond_sorties_jour_vendeur_da numeric(12,2) not null default 5000,
  add column if not exists plafond_remise_vendeur_pct numeric(5,2) not null default 0,
  add column if not exists pin_patron_hash text,
  add column if not exists encaisser_timbre_fiscal boolean not null default true;

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'clients_plafond_sortie_vendeur_chk') then
    alter table public.clients
      add constraint clients_plafond_sortie_vendeur_chk
      check (plafond_sortie_vendeur_da >= 0 and plafond_sortie_vendeur_da <= 10000000);
  end if;
  if not exists (select 1 from pg_constraint where conname = 'clients_plafond_sorties_jour_chk') then
    alter table public.clients
      add constraint clients_plafond_sorties_jour_chk
      check (plafond_sorties_jour_vendeur_da >= 0 and plafond_sorties_jour_vendeur_da <= 50000000);
  end if;
  if not exists (select 1 from pg_constraint where conname = 'clients_plafond_remise_vendeur_chk') then
    alter table public.clients
      add constraint clients_plafond_remise_vendeur_chk
      check (plafond_remise_vendeur_pct >= 0 and plafond_remise_vendeur_pct <= 100);
  end if;
end $$;

-- Étendre les types d'alertes patron pour journaliser sorties tiroir et remises vendeur (RT-02 / RT-03)
do $$
declare
  v_con record;
begin
  if to_regclass('public.notifications_patron') is not null then
    for v_con in
      select conname
        from pg_constraint
       where conrelid = 'public.notifications_patron'::regclass
         and contype = 'c'
         and (pg_get_constraintdef(oid) ilike '%nouveau_prix_employe%'
              or pg_get_constraintdef(oid) ilike '%recette_libre%')
    loop
      execute format('alter table public.notifications_patron drop constraint if exists %I', v_con.conname);
    end loop;

    alter table public.notifications_patron
      add constraint notifications_patron_type_chk
      check (type in ('nouveau_prix_employe', 'prix_trop_bas', 'sortie_tiroir_vendeur', 'remise_vendeur'));

    alter table public.notifications_patron
      add constraint notifications_patron_cible_type_chk
      check (cible_type in ('recette_libre', 'article', 'cake', 'nouveau_produit', 'sortie_tiroir', 'vente'));
  end if;
end $$;

-- ---------------------------------------------------------------------------
-- 2. Gestion sécurisée du PIN patron (RT-03) — hachage salé SHA-256 natif
-- ---------------------------------------------------------------------------
create or replace function public.patisgest_verifier_pin_patron(
  p_client uuid,
  p_pin text
)
returns boolean
language plpgsql
stable
security definer
set search_path = ''
as $fn$
declare
  v_stored text;
  v_parts text[];
  v_salt text;
  v_expected text;
  v_pin text := btrim(coalesce(p_pin, ''));
begin
  if p_client is null or length(v_pin) < 4 or length(v_pin) > 32 then
    return false;
  end if;
  select c.pin_patron_hash into v_stored from public.clients c where c.id = p_client;
  if v_stored is null or v_stored = '' then
    return false;
  end if;
  v_parts := string_to_array(v_stored, '$');
  if array_length(v_parts, 1) <> 3 or v_parts[1] <> 'sha256' then
    return false;
  end if;
  v_salt := v_parts[2];
  v_expected := public.patisgest_sha256_hex(v_salt || ':' || p_client::text || ':' || v_pin);
  return v_expected = v_parts[3];
end
$fn$;
revoke all on function public.patisgest_verifier_pin_patron(uuid, text) from public, anon, authenticated;

create or replace function public.configurer_securite_caisse(
  p_pin_patron text default null,
  p_plafond_remise_vendeur_pct numeric default null,
  p_plafond_sortie_vendeur_da numeric default null,
  p_plafond_sorties_jour_vendeur_da numeric default null,
  p_encaisser_timbre_fiscal boolean default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $fn$
declare
  v_auth uuid := auth.uid();
  v_client uuid;
  v_role text;
  v_pin text := nullif(btrim(coalesce(p_pin_patron, '')), '');
  v_salt text;
  v_hash text;
  v_row record;
begin
  if v_auth is null then raise exception 'Non authentifie.'; end if;
  select u.client_id, u.role::text into v_client, v_role
    from public.utilisateurs u where u.auth_user_id = v_auth limit 1;
  if v_client is null or v_role <> 'proprietaire' then
    raise exception 'Configuration securite caisse reservee au proprietaire.' using errcode = '42501';
  end if;

  if v_pin is not null then
    if length(v_pin) < 4 or length(v_pin) > 32 then
      raise exception 'Le code PIN patron doit contenir entre 4 et 32 caracteres.';
    end if;
    v_salt := replace(gen_random_uuid()::text, '-', '');
    v_hash := 'sha256$' || v_salt || '$' || public.patisgest_sha256_hex(v_salt || ':' || v_client::text || ':' || v_pin);
  end if;

  if p_plafond_remise_vendeur_pct is not null and (p_plafond_remise_vendeur_pct < 0 or p_plafond_remise_vendeur_pct > 100) then
    raise exception 'Plafond remise vendeur invalide (0 a 100 %%).';
  end if;
  if p_plafond_sortie_vendeur_da is not null and (p_plafond_sortie_vendeur_da < 0 or p_plafond_sortie_vendeur_da > 10000000) then
    raise exception 'Plafond sortie vendeur invalide.';
  end if;
  if p_plafond_sorties_jour_vendeur_da is not null and (p_plafond_sorties_jour_vendeur_da < 0 or p_plafond_sorties_jour_vendeur_da > 50000000) then
    raise exception 'Plafond journalier sorties vendeur invalide.';
  end if;

  update public.clients c
     set pin_patron_hash = coalesce(v_hash, c.pin_patron_hash),
         plafond_remise_vendeur_pct = coalesce(round(p_plafond_remise_vendeur_pct, 2), c.plafond_remise_vendeur_pct),
         plafond_sortie_vendeur_da = coalesce(round(p_plafond_sortie_vendeur_da, 2), c.plafond_sortie_vendeur_da),
         plafond_sorties_jour_vendeur_da = coalesce(round(p_plafond_sorties_jour_vendeur_da, 2), c.plafond_sorties_jour_vendeur_da),
         encaisser_timbre_fiscal = coalesce(p_encaisser_timbre_fiscal, c.encaisser_timbre_fiscal)
   where c.id = v_client
   returning c.plafond_remise_vendeur_pct, c.plafond_sortie_vendeur_da, c.plafond_sorties_jour_vendeur_da,
             c.encaisser_timbre_fiscal, (c.pin_patron_hash is not null) as pin_configure
     into v_row;

  return jsonb_build_object(
    'plafond_remise_vendeur_pct', v_row.plafond_remise_vendeur_pct,
    'plafond_sortie_vendeur_da', v_row.plafond_sortie_vendeur_da,
    'plafond_sorties_jour_vendeur_da', v_row.plafond_sorties_jour_vendeur_da,
    'encaisser_timbre_fiscal', v_row.encaisser_timbre_fiscal,
    'pin_configure', v_row.pin_configure
  );
end
$fn$;
revoke all on function public.configurer_securite_caisse(text, numeric, numeric, numeric, boolean) from public, anon, authenticated;
grant execute on function public.configurer_securite_caisse(text, numeric, numeric, numeric, boolean) to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 3. ML-12 & RT-04 : Avoirs — mode 'echange' neutre (0 DA), prorata remise,
--    et blocage SQL strict au rôle 'proprietaire' uniquement
-- ---------------------------------------------------------------------------
do $$
declare
  v_con record;
begin
  for v_con in
    select conname
      from pg_constraint
     where conrelid = 'public.avoirs'::regclass
       and contype = 'c'
       and pg_get_constraintdef(oid) ilike '%remise_en_stock%'
  loop
    execute format('alter table public.avoirs drop constraint if exists %I', v_con.conname);
  end loop;

  alter table public.avoirs
    add constraint avoirs_mode_check
    check (mode in ('remise_en_stock', 'destruction', 'echange'));
end $$;

create or replace function public.enregistrer_avoir_article(
  p_vente_id uuid,
  p_mode text,
  p_motif text,
  p_qte numeric,
  p_article_id uuid default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_auth uuid := auth.uid();
  v_client uuid;
  v_role text;
  v_email text;
  v_vente record;
  v_ligne jsonb;
  v_article record;
  v_article_id uuid;
  v_qte numeric := round(coalesce(p_qte, 0), 4);
  v_qte_vendue numeric;
  v_deja_rendu numeric := 0;
  v_motif text := trim(coalesce(p_motif, ''));
  v_lot_id uuid;
  v_lot_cree boolean := false;
  v_numero text;
  v_avoir_id uuid;
  v_pu_ht numeric;
  v_tva numeric;
  v_ht numeric;
  v_ttc numeric;
  v_prod_gross_ttc numeric := 0;
  v_remise_prod_ttc numeric := 0;
  v_prorata numeric := 1;
  v_ligne_trouvee boolean := false;
  v_matching_count int := 0;
  v_x jsonb;
begin
  if v_auth is null then raise exception 'Non authentifie.'; end if;
  select u.client_id, u.role::text, u.email into v_client, v_role, v_email
    from public.utilisateurs u where u.auth_user_id = v_auth limit 1;
  if v_client is null then raise exception 'Compte introuvable.'; end if;

  -- RT-04 : blocage SQL strict — seul le propriétaire peut émettre un avoir ou un échange
  if v_role <> 'proprietaire' then
    raise exception 'Emission d''avoir reservee au proprietaire.' using errcode = '42501';
  end if;

  if not coalesce((public.patisgest_verifier_acces_equipe()->>'autorise')::boolean, false) then
    raise exception 'Acces equipe suspendu.' using errcode = '42501';
  end if;
  perform public.patisgest_exiger_modules(array['caisse']);

  if p_mode is null or p_mode not in ('remise_en_stock', 'destruction', 'echange') then
    raise exception 'Mode d''avoir invalide (remise_en_stock, destruction ou echange).';
  end if;
  if length(v_motif) < 2 or length(v_motif) > 300 then
    raise exception 'Motif obligatoire (2 a 300 caracteres).';
  end if;
  if v_qte <= 0 or v_qte > 100000000 then raise exception 'Quantite invalide.'; end if;

  select v.id, v.client_id, v.site_id, v.numero, v.lignes, v.total_ht, v.total_ttc, v.remise_da
    into v_vente
    from public.ventes v
   where v.id = p_vente_id
     for update;
  if v_vente.id is null then raise exception 'Vente introuvable.'; end if;
  if v_vente.client_id <> v_client then raise exception 'Vente hors perimetre.'; end if;
  if not public.patisgest_site_autorise(v_vente.site_id) then
    raise exception 'Site non autorise pour ce compte.' using errcode = '42501';
  end if;

  if v_vente.lignes is null or jsonb_typeof(v_vente.lignes) <> 'array'
     or jsonb_array_length(v_vente.lignes) = 0 then
    raise exception 'La vente ne comporte aucune ligne exploitable.';
  end if;

  -- Calcul du prorata de remise sur les produits du ticket (ML-12)
  select coalesce(sum(coalesce((x->>'totalTTC')::numeric, (x->>'ttc')::numeric, 0)), 0)
    into v_prod_gross_ttc
    from jsonb_array_elements(v_vente.lignes) x
   where x ? 'articleId' and coalesce((x->>'qty')::numeric, 0) > 0;

  select coalesce(sum(abs(coalesce((x->>'totalTTC')::numeric, (x->>'ttc')::numeric, 0))), 0)
    into v_remise_prod_ttc
    from jsonb_array_elements(v_vente.lignes) x
   where x->>'type' = 'remise' and coalesce(x->>'nom', '') <> 'Remise emballage';

  if v_remise_prod_ttc <= 0 and coalesce(v_vente.remise_da, 0) > 0 then
    v_remise_prod_ttc := least(coalesce(v_vente.remise_da, 0), v_prod_gross_ttc);
  end if;

  if v_prod_gross_ttc > 0 and v_remise_prod_ttc > 0 then
    v_prorata := greatest(0::numeric, (v_prod_gross_ttc - v_remise_prod_ttc) / v_prod_gross_ttc);
  else
    v_prorata := 1;
  end if;

  if p_article_id is not null then
    for v_x in select value from jsonb_array_elements(v_vente.lignes) loop
      if (v_x->>'articleId')::uuid = p_article_id then
        v_ligne := v_x;
        v_ligne_trouvee := true;
        exit;
      end if;
    end loop;
    if not v_ligne_trouvee then
      raise exception 'Article absent de cette vente.';
    end if;
    v_article_id := p_article_id;
  else
    select count(*) into v_matching_count
      from jsonb_array_elements(v_vente.lignes) x
     where x ? 'articleId';
    if v_matching_count > 1 then
      raise exception 'Vente multi-articles : selectionnez le produit concerne par l''avoir.';
    end if;
    select x into v_ligne
      from jsonb_array_elements(v_vente.lignes) x
     where x ? 'articleId'
     limit 1;
    if v_ligne is null then raise exception 'La vente ne comporte aucune ligne produit exploitable.'; end if;
    v_article_id := (v_ligne->>'articleId')::uuid;
  end if;

  v_qte_vendue := coalesce((v_ligne->>'qty')::numeric, 0);
  if v_article_id is null or v_qte_vendue <= 0 then
    raise exception 'Ligne de vente incomplete.';
  end if;

  select a.id, a.client_id, a.nom, a.pv_ht, a.tva into v_article
    from public.articles a where a.id = v_article_id;
  if v_article.id is null or v_article.client_id <> v_client then
    raise exception 'Article de la vente introuvable.';
  end if;

  select coalesce(sum(av.qte), 0) into v_deja_rendu
    from public.avoirs av
   where av.vente_id = v_vente.id
     and av.article_id = v_article_id;
  if v_deja_rendu + v_qte > v_qte_vendue then
    raise exception 'Quantite superieure au reste de la vente (% deja rendu sur %).', v_deja_rendu, v_qte_vendue;
  end if;

  v_pu_ht := coalesce((v_ligne->>'pu')::numeric, v_article.pv_ht, 0);
  v_tva := coalesce((v_ligne->>'tva')::numeric, v_article.tva, 0);

  if p_mode = 'echange' then
    -- ML-12 : un échange standard produit contre produit est neutre en trésorerie (0 DA)
    v_ht := 0;
    v_ttc := 0;
  elsif v_prorata < 1 then
    -- ML-12 : remboursement proratisé sur le net effectivement payé après remise
    v_ttc := round(v_qte * v_pu_ht * (1 + v_tva / 100) * v_prorata, 2);
    v_ht := round(v_ttc / (1 + v_tva / 100), 2);
    v_pu_ht := round(v_ht / nullif(v_qte, 0), 2);
  else
    v_ht := round(v_qte * v_pu_ht, 2);
    v_ttc := round(v_qte * v_pu_ht * (1 + v_tva / 100), 2);
  end if;

  v_numero := 'AV-' || to_char(current_timestamp, 'YYMMDDHH24MISS') || '-'
              || substr(md5(v_auth::text || clock_timestamp()::text || v_vente.id::text), 1, 6);

  if p_mode = 'remise_en_stock' then
    if jsonb_typeof(v_ligne->'lots') = 'array' and jsonb_array_length(v_ligne->'lots') > 0 then
      v_lot_id := (v_ligne->'lots'->0->>'lotId')::uuid;
    end if;

    if v_lot_id is not null then
      update public.lots l
         set qte_rest = l.qte_rest + v_qte
       where l.id = v_lot_id
         and l.client_id = v_client
         and l.article_id = v_article.id
         and l.site_id = v_vente.site_id;
      if not found then v_lot_id := null; end if;
    end if;

    if v_lot_id is null then
      select l.id into v_lot_id
        from public.lots l
       where l.client_id = v_client
         and l.article_id = v_article.id
         and l.site_id = v_vente.site_id
         and not l.bloque
       order by l.date_reception desc, l.id desc
       limit 1
         for update;
      if v_lot_id is not null then
        update public.lots set qte_rest = qte_rest + v_qte where id = v_lot_id;
      end if;
    end if;

    if v_lot_id is null then
      insert into public.lots (client_id, article_id, site_id, numero, qte_init, qte_rest, pu, date_reception)
      values (v_client, v_article.id, v_vente.site_id, 'RET-' || v_numero, v_qte, v_qte, 0,
              (now() at time zone 'Africa/Algiers')::date)
      returning id into v_lot_id;
      v_lot_cree := true;
    end if;

    insert into public.mouvements (client_id, article_id, lot_id, site_id, type, qte, pu, ref, motif)
    values (v_client, v_article.id, v_lot_id, v_vente.site_id, 'avoir_retour', v_qte, 0,
            v_numero, 'Retour ' || v_vente.numero || ' — ' || v_motif);
  elsif p_mode = 'destruction' then
    insert into public.mouvements (client_id, article_id, lot_id, site_id, type, qte, pu, ref, motif)
    values (v_client, v_article.id, null, v_vente.site_id, 'avoir_destruction', -v_qte, 0,
            v_numero, 'Destruction ' || v_vente.numero || ' — ' || v_motif);
  else
    -- echange : trace sans mouvement de caisse (montant rembourse = 0 DA)
    insert into public.mouvements (client_id, article_id, lot_id, site_id, type, qte, pu, ref, motif)
    values (v_client, v_article.id, null, v_vente.site_id, 'avoir_echange', 0, 0,
            v_numero, 'Echange ' || v_vente.numero || ' — ' || v_motif);
  end if;

  insert into public.avoirs (
    client_id, vente_id, site_id, article_id, lot_id, lot_retour_cree, numero, mode, motif,
    qte, pu_ht, tva_pct, total_ht, total_ttc, acteur_id, acteur_email
  )
  values (
    v_client, v_vente.id, v_vente.site_id, v_article.id, v_lot_id, v_lot_cree, v_numero, p_mode, v_motif,
    v_qte, v_pu_ht, v_tva, v_ht, v_ttc, v_auth, v_email
  )
  returning id into v_avoir_id;

  return jsonb_build_object(
    'avoir_id', v_avoir_id, 'id', v_avoir_id, 'numero', v_numero, 'mode', p_mode, 'qte', v_qte,
    'article', v_article.nom, 'article_id', v_article.id, 'total_ht', v_ht, 'total_ttc', v_ttc,
    'prorata_remise', round(v_prorata, 6), 'lot_id', v_lot_id, 'lot_retour_cree', v_lot_cree
  );
end
$function$;
revoke all on function public.enregistrer_avoir_article(uuid, text, text, numeric, uuid) from public, anon, authenticated;
grant execute on function public.enregistrer_avoir_article(uuid, text, text, numeric, uuid) to authenticated, service_role;

create or replace function public.enregistrer_avoir(
  p_vente_id uuid,
  p_mode text,
  p_motif text,
  p_qte numeric
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
begin
  perform (now() at time zone 'Africa/Algiers')::date;
  return public.enregistrer_avoir_article(p_vente_id, p_mode, p_motif, p_qte, null);
end
$function$;
revoke all on function public.enregistrer_avoir(uuid, text, text, numeric) from public, anon, authenticated;
grant execute on function public.enregistrer_avoir(uuid, text, text, numeric) to authenticated, service_role;

-- Ignorer les échanges (mode = 'echange') dans les avoirs espèces du jour
create or replace function public.patisgest_avoirs_especes_jour(
  p_client uuid,
  p_site_id uuid,
  p_date date
)
returns numeric
language sql
stable
security definer
set search_path = ''
as $$
  with par_vente as (
    select
      a.vente_id,
      sum(coalesce(a.total_ttc, 0)) as sum_avoirs,
      public.patisgest_part_especes_vente(v.total_ttc, v.mode_paiement, v.vente_a_credit, v.paiements_detail) as cash_paye
    from public.avoirs a
    join public.ventes v on v.id = a.vente_id and v.client_id = a.client_id
   where a.client_id = p_client
     and (p_site_id is null or a.site_id = p_site_id)
     and a.mode <> 'echange'
     and (a.cree_le at time zone 'Africa/Algiers')::date = p_date
   group by a.vente_id, v.vente_a_credit, v.paiements_detail, v.mode_paiement, v.total_ttc
  )
  select coalesce(sum(least(sum_avoirs, cash_paye)), 0)
    from par_vente
   where cash_paye > 0;
$$;
revoke all on function public.patisgest_avoirs_especes_jour(uuid, uuid, date) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 4. ML-09 : site_id obligatoire sur enregistrer_reglement_credit
-- ---------------------------------------------------------------------------
create or replace function public.enregistrer_reglement_credit(
  p_credit_id uuid,
  p_montant_da numeric,
  p_note text default '',
  p_mode text default 'especes',
  p_site_id uuid default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $fn$
declare
  v_auth uuid := auth.uid();
  v_client uuid;
  v_role text;
  v_row public.credits_clients%rowtype;
  v_new_regle numeric;
  v_new_statut text;
  v_entry jsonb;
  v_mode text := lower(btrim(coalesce(p_mode, 'especes')));
  v_site_client uuid;
begin
  if v_auth is null then raise exception 'Non authentifie.'; end if;
  select u.client_id, u.role::text into v_client, v_role
    from public.utilisateurs u where u.auth_user_id = v_auth limit 1;
  if v_client is null then raise exception 'Compte introuvable.'; end if;
  if v_role not in ('proprietaire', 'vendeur') then
    raise exception 'Reglement de credit reserve au comptoir ou au proprietaire.' using errcode = '42501';
  end if;
  if not coalesce((public.patisgest_verifier_acces_equipe()->>'autorise')::boolean, false) then
    raise exception 'Acces equipe suspendu.' using errcode = '42501';
  end if;
  perform public.patisgest_exiger_modules(array['caisse']);

  if p_credit_id is null then raise exception 'Credit obligatoire.'; end if;
  if p_montant_da is null or p_montant_da <= 0 or p_montant_da > 100000000 then
    raise exception 'Montant invalide.';
  end if;
  if v_mode not in ('especes', 'carte', 'mobile', 'cheque_virement') then
    raise exception 'Mode de reglement invalide.';
  end if;

  -- ML-09 : site_id strictement obligatoire pour rattacher l'encaissement au tiroir de la boutique active
  if p_site_id is null then
    raise exception 'Site obligatoire pour enregistrer un reglement de credit.' using errcode = '22023';
  end if;
  select s.client_id into v_site_client from public.sites s where s.id = p_site_id;
  if v_site_client is distinct from v_client then raise exception 'Site hors perimetre.'; end if;
  if not public.patisgest_site_autorise(p_site_id) then
    raise exception 'Site non autorise pour ce compte.' using errcode = '42501';
  end if;

  select * into v_row
    from public.credits_clients
   where id = p_credit_id and client_id = v_client
   for update;

  if not found then raise exception 'Credit introuvable.' using errcode = 'P0001'; end if;
  if v_row.statut <> 'ouvert' then raise exception 'Ce credit est deja solde ou annule.' using errcode = 'P0001'; end if;

  v_new_regle := round((v_row.montant_regle_da + p_montant_da)::numeric, 2);
  if v_new_regle > v_row.montant_total_da then
    raise exception 'Le montant depasse le reste a payer.' using errcode = 'P0001';
  end if;

  v_new_statut := case when v_new_regle >= v_row.montant_total_da then 'solde' else 'ouvert' end;
  v_entry := jsonb_strip_nulls(jsonb_build_object(
    'montant_da', round(p_montant_da::numeric, 2),
    'mode', v_mode,
    'site_id', p_site_id::text,
    'note', left(trim(coalesce(p_note, '')), 200),
    'at', now(),
    'par', v_auth
  ));

  update public.credits_clients
     set montant_regle_da = v_new_regle,
         statut = v_new_statut,
         reglements = reglements || jsonb_build_array(v_entry),
         updated_at = now()
   where id = v_row.id;

  return jsonb_build_object(
    'id', v_row.id,
    'montant_regle_da', v_new_regle,
    'reste_da', round((v_row.montant_total_da - v_new_regle)::numeric, 2),
    'statut', v_new_statut,
    'mode', v_mode,
    'site_id', p_site_id
  );
end
$fn$;
revoke all on function public.enregistrer_reglement_credit(uuid, numeric, text, text, uuid) from public, anon, authenticated;
grant execute on function public.enregistrer_reglement_credit(uuid, numeric, text, text, uuid) to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 5. UNE SEULE SOURCE DE VÉRITÉ : Synthèse journalière canonique (ML-10, ML-13, ML-15)
--    Lit strictement paiements_detail JSONB, sépare especes / carte / mobile /
--    cheque_virement / credit, déduit avoirs et sorties_tiroir UNE SEULE FOIS,
--    et expose timbre_fiscal_da + attendu_tiroir_hors_timbre_da + attendu_tiroir_da.
-- ---------------------------------------------------------------------------
create or replace function public.patisgest_part_mode_vente(
  p_total_ttc numeric,
  p_mode text,
  p_vente_a_credit boolean,
  p_paiements_detail jsonb,
  p_cible text
)
returns numeric
language sql
immutable
set search_path = ''
as $$
  select case
    when p_cible = 'credit' then
      case when coalesce(p_vente_a_credit, false) then greatest(0::numeric, coalesce(p_total_ttc, 0::numeric)) else 0::numeric end
    when coalesce(p_vente_a_credit, false) then 0::numeric
    when jsonb_typeof(p_paiements_detail) = 'array' and jsonb_array_length(p_paiements_detail) > 0 then
      coalesce((
        select sum(coalesce((p->>'amountDa')::numeric, 0))
          from jsonb_array_elements(p_paiements_detail) p
         where lower(coalesce(p->>'mode', '')) = p_cible
            or (p_cible = 'especes' and lower(coalesce(p->>'mode', '')) in ('espèces', 'cash', 'liquide'))
            or (p_cible = 'mobile' and lower(coalesce(p->>'mode', '')) in ('baridimob'))
      ), 0::numeric)
    when (
      lower(coalesce(p_mode, 'especes')) = p_cible
      or (p_cible = 'especes' and lower(coalesce(p_mode, 'especes')) in ('espèces', 'cash', 'liquide'))
      or (p_cible = 'mobile' and lower(coalesce(p_mode, '')) in ('baridimob'))
    ) then greatest(0::numeric, coalesce(p_total_ttc, 0::numeric))
    else 0::numeric
  end;
$$;
revoke all on function public.patisgest_part_mode_vente(numeric, text, boolean, jsonb, text) from public, anon, authenticated;

create or replace function public.patisgest_synthese_jour_caisse(
  p_client uuid,
  p_site_id uuid,
  p_date date,
  p_fond_initial numeric default 0,
  p_inclure_timbre boolean default null
)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $fn$
declare
  v_fond numeric := round(greatest(0::numeric, coalesce(p_fond_initial, 0::numeric)), 2);
  v_inclure_timbre boolean;
  v_ventes_brut numeric := 0;
  v_ventes_especes numeric := 0;
  v_ventes_carte numeric := 0;
  v_ventes_mobile numeric := 0;
  v_ventes_cheque numeric := 0;
  v_ventes_credit numeric := 0;
  v_timbre_fiscal numeric := 0;
  v_tickets int := 0;
  v_avoirs_ttc numeric := 0;
  v_avoirs_especes numeric := 0;
  v_credits_especes numeric := 0;
  v_sorties_marche numeric := 0;
  v_sorties_avances numeric := 0;
  v_sorties_patron numeric := 0;
  v_sorties_total numeric := 0;
  v_avances_sal numeric := 0;
  v_ca_net numeric := 0;
  v_especes_hors_timbre numeric := 0;
  v_especes_attendues numeric := 0;
  v_attendu_tiroir_hors_timbre numeric := 0;
  v_attendu_tiroir numeric := 0;
begin
  if p_inclure_timbre is not null then
    v_inclure_timbre := p_inclure_timbre;
  else
    select coalesce(c.encaisser_timbre_fiscal, true)
      into v_inclure_timbre
      from public.clients c
     where c.id = p_client;
    v_inclure_timbre := coalesce(v_inclure_timbre, true);
  end if;

  select
    count(*)::int,
    coalesce(sum(coalesce(v.total_ttc, 0)), 0),
    coalesce(sum(public.patisgest_part_mode_vente(v.total_ttc, v.mode_paiement, v.vente_a_credit, v.paiements_detail, 'especes')), 0),
    coalesce(sum(public.patisgest_part_mode_vente(v.total_ttc, v.mode_paiement, v.vente_a_credit, v.paiements_detail, 'carte')), 0),
    coalesce(sum(public.patisgest_part_mode_vente(v.total_ttc, v.mode_paiement, v.vente_a_credit, v.paiements_detail, 'mobile')), 0),
    coalesce(sum(public.patisgest_part_mode_vente(v.total_ttc, v.mode_paiement, v.vente_a_credit, v.paiements_detail, 'cheque_virement')), 0),
    coalesce(sum(public.patisgest_part_mode_vente(v.total_ttc, v.mode_paiement, v.vente_a_credit, v.paiements_detail, 'credit')), 0),
    coalesce(sum(coalesce(v.timbre_fiscal_da, 0)), 0)
  into
    v_tickets, v_ventes_brut, v_ventes_especes, v_ventes_carte,
    v_ventes_mobile, v_ventes_cheque, v_ventes_credit, v_timbre_fiscal
  from public.ventes v
  where v.client_id = p_client
    and (p_site_id is null or v.site_id = p_site_id)
    and v.date_vente = p_date;

  select coalesce(sum(coalesce(a.total_ttc, 0)), 0)
    into v_avoirs_ttc
    from public.avoirs a
   where a.client_id = p_client
     and (p_site_id is null or a.site_id = p_site_id)
     and a.mode <> 'echange'
     and (a.cree_le at time zone 'Africa/Algiers')::date = p_date;

  v_avoirs_especes := public.patisgest_avoirs_especes_jour(p_client, p_site_id, p_date);

  select coalesce(sum(coalesce((r->>'montant_da')::numeric, 0)), 0)
    into v_credits_especes
    from public.credits_clients cc
    cross join lateral jsonb_array_elements(
      case when jsonb_typeof(cc.reglements) = 'array' then cc.reglements else '[]'::jsonb end
    ) r
   where cc.client_id = p_client
     and coalesce(r->>'mode', '') = 'especes'
     and (p_site_id is null or r->>'site_id' = p_site_id::text)
     and nullif(r->>'at', '') is not null
     and ((r->>'at')::timestamptz at time zone 'Africa/Algiers')::date = p_date;

  if to_regclass('public.sorties_tiroir') is not null then
    select
      coalesce(sum(case when s.categorie = 'achat_marche' then s.montant_da else 0 end), 0),
      coalesce(sum(case when s.categorie = 'avance_ouvrier' then s.montant_da else 0 end), 0),
      coalesce(sum(case when s.categorie = 'retrait_patron' then s.montant_da else 0 end), 0),
      coalesce(sum(s.montant_da), 0)
    into v_sorties_marche, v_sorties_avances, v_sorties_patron, v_sorties_total
    from public.sorties_tiroir s
    where s.client_id = p_client
      and (p_site_id is null or s.site_id = p_site_id::text)
      and s.date_sortie = p_date;
  end if;

  if to_regclass('public.pointages_avances') is not null then
    select coalesce(sum(pa.avance_da), 0)
      into v_avances_sal
      from public.pointages_avances pa
     where pa.client_id = p_client
       and (p_site_id is null or pa.site_id = p_site_id)
       and pa.date_pointage = p_date
       and pa.pris_au_tiroir;
  end if;

  v_ca_net := round(v_ventes_brut - v_avoirs_ttc, 2);
  v_especes_hors_timbre := round(
    v_ventes_especes - v_avoirs_especes + v_credits_especes - v_sorties_total - v_avances_sal,
    2
  );
  v_especes_attendues := round(
    v_especes_hors_timbre + (case when v_inclure_timbre then v_timbre_fiscal else 0::numeric end),
    2
  );
  v_attendu_tiroir_hors_timbre := round(v_fond + v_especes_hors_timbre, 2);
  v_attendu_tiroir := round(v_fond + v_especes_attendues, 2);

  return jsonb_build_object(
    'date', p_date,
    'site_id', p_site_id,
    'fond_ouverture', v_fond,
    'tickets_count', v_tickets,
    'ventes_brut_ttc_da', round(v_ventes_brut, 2),
    'avoirs_ttc_da', round(v_avoirs_ttc, 2),
    'ca_net_ttc_da', v_ca_net,
    'ventes_especes_da', round(v_ventes_especes, 2),
    'ventes_carte_da', round(v_ventes_carte, 2),
    'ventes_mobile_da', round(v_ventes_mobile, 2),
    'ventes_cheque_virement_da', round(v_ventes_cheque, 2),
    'ventes_credit_da', round(v_ventes_credit, 2),
    'timbre_fiscal_da', round(v_timbre_fiscal, 2),
    'inclure_timbre', v_inclure_timbre,
    'reglements_credits_especes_da', round(v_credits_especes, 2),
    'avoirs_especes_da', round(v_avoirs_especes, 2),
    'sorties_marche_da', round(v_sorties_marche, 2),
    'sorties_avances_da', round(v_sorties_avances, 2),
    'sorties_patron_da', round(v_sorties_patron, 2),
    'sorties_tiroir_da', round(v_sorties_total, 2),
    'avances_salariales_da', round(v_avances_sal, 2),
    'especes_attendues_hors_timbre_da', v_especes_hors_timbre,
    'especes_attendues', v_especes_attendues,
    'attendu_tiroir_hors_timbre_da', v_attendu_tiroir_hors_timbre,
    'attendu_tiroir_da', v_attendu_tiroir
  );
end
$fn$;
revoke all on function public.patisgest_synthese_jour_caisse(uuid, uuid, date, numeric, boolean) from public, anon, authenticated;

-- RPC publique authentifiée : réservée au propriétaire (RT-01 : jamais exposée au vendeur !)
create or replace function public.synthese_jour_caisse(
  p_site_id uuid,
  p_date date default null,
  p_fond_initial numeric default 0,
  p_inclure_timbre boolean default null
)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $fn$
declare
  v_auth uuid := auth.uid();
  v_client uuid;
  v_role text;
  v_site_client uuid;
  v_target_date date := coalesce(p_date, (now() at time zone 'Africa/Algiers')::date);
begin
  if v_auth is null then raise exception 'Non authentifie.'; end if;
  select u.client_id, u.role::text into v_client, v_role
    from public.utilisateurs u where u.auth_user_id = v_auth limit 1;
  if v_client is null or v_role <> 'proprietaire' then
    raise exception 'Synthese journaliere de caisse reservee au proprietaire.' using errcode = '42501';
  end if;
  if p_site_id is not null then
    select s.client_id into v_site_client from public.sites s where s.id = p_site_id;
    if v_site_client is distinct from v_client then
      raise exception 'Site hors perimetre.';
    end if;
  end if;
  return public.patisgest_synthese_jour_caisse(v_client, p_site_id, v_target_date, p_fond_initial, p_inclure_timbre);
end
$fn$;
revoke all on function public.synthese_jour_caisse(uuid, date, numeric, boolean) from public, anon, authenticated;
grant execute on function public.synthese_jour_caisse(uuid, date, numeric, boolean) to authenticated, service_role;

-- Brancher valider_tiroir_jour sur la fonction canonique unique
create or replace function public.valider_tiroir_jour(
  p_date date,
  p_site_id uuid,
  p_fond_initial numeric,
  p_especes_comptees numeric,
  p_attendu numeric default 0,
  p_note text default ''
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $fn$
declare
  v_auth uuid := auth.uid();
  v_client uuid;
  v_role text;
  v_site_client uuid;
  v_existing int;
  v_revision int;
  v_syn jsonb;
  v_attendu_effectif numeric := 0;
  v_bilan jsonb;
  v_id uuid;
  v_today date := (now() at time zone 'Africa/Algiers')::date;
begin
  if v_auth is null then raise exception 'Non authentifie.'; end if;
  select u.client_id, u.role::text into v_client, v_role
    from public.utilisateurs u where u.auth_user_id = v_auth limit 1;
  if v_client is null then raise exception 'Compte introuvable.'; end if;
  if v_role not in ('proprietaire', 'vendeur') then
    raise exception 'Comptage tiroir reserve au comptoir.' using errcode = '42501';
  end if;
  if not coalesce((public.patisgest_verifier_acces_equipe()->>'autorise')::boolean, false) then
    raise exception 'Acces equipe suspendu.' using errcode = '42501';
  end if;
  perform public.patisgest_exiger_modules(array['cloture']);

  if p_date is null or p_date > v_today then raise exception 'Date invalide.'; end if;
  if p_site_id is null then raise exception 'Site obligatoire.'; end if;
  if p_fond_initial is null or p_fond_initial < 0 then raise exception 'Fond initial invalide.'; end if;
  if p_especes_comptees is null or p_especes_comptees < 0 then raise exception 'Montant compte invalide.'; end if;

  select s.client_id into v_site_client from public.sites s where s.id = p_site_id;
  if v_site_client is distinct from v_client then raise exception 'Site hors perimetre.'; end if;
  if not public.patisgest_site_autorise(p_site_id) then
    raise exception 'Site non autorise.' using errcode = '42501';
  end if;

  perform pg_advisory_xact_lock(
    hashtextextended(v_client::text || ':tiroir:' || p_site_id::text || ':' || p_date::text, 0)
  );

  v_syn := public.patisgest_synthese_jour_caisse(v_client, p_site_id, p_date, p_fond_initial, null);
  v_attendu_effectif := (v_syn->>'especes_attendues')::numeric;

  select coalesce(max(c.revision), 0) into v_existing
    from public.clotures c
   where c.client_id = v_client and c.site_id = p_site_id and c.date_cloture = p_date;
  v_revision := v_existing + 1;

  v_bilan := jsonb_build_object(
    'fond_ouverture', round(p_fond_initial::numeric, 2),
    'ventes_brut_ttc_da', (v_syn->>'ventes_brut_ttc_da')::numeric,
    'avoirs_ttc_da', (v_syn->>'avoirs_ttc_da')::numeric,
    'ca_net_ttc_da', (v_syn->>'ca_net_ttc_da')::numeric,
    'ventes_especes_da', (v_syn->>'ventes_especes_da')::numeric,
    'ventes_carte_da', (v_syn->>'ventes_carte_da')::numeric,
    'ventes_mobile_da', (v_syn->>'ventes_mobile_da')::numeric,
    'ventes_cheque_virement_da', (v_syn->>'ventes_cheque_virement_da')::numeric,
    'ventes_credit_da', (v_syn->>'ventes_credit_da')::numeric,
    'timbre_fiscal_da', (v_syn->>'timbre_fiscal_da')::numeric,
    'avoirs_especes_da', (v_syn->>'avoirs_especes_da')::numeric,
    'remboursements_especes_da', (v_syn->>'avoirs_especes_da')::numeric,
    'reglements_credits_especes_da', (v_syn->>'reglements_credits_especes_da')::numeric,
    'sorties_tiroir_da', (v_syn->>'sorties_tiroir_da')::numeric,
    'especes_attendues_hors_timbre_da', (v_syn->>'especes_attendues_hors_timbre_da')::numeric,
    'especes_attendues', v_attendu_effectif,
    'attendu_tiroir_hors_timbre_da', (v_syn->>'attendu_tiroir_hors_timbre_da')::numeric,
    'attendu_tiroir_da', (v_syn->>'attendu_tiroir_da')::numeric,
    'especes_comptees', round(p_especes_comptees::numeric, 2),
    'ecart', round((p_especes_comptees - (p_fond_initial + v_attendu_effectif))::numeric, 2),
    'note', left(trim(coalesce(p_note, '')), 250),
    'avances_salariales_da', public.avances_tiroir_jour(p_site_id,p_date), 'source', case when v_role = 'vendeur' then 'vendeur_aveugle' else 'cloture_patron' end,
    'valide_at', now()
  );

  insert into public.clotures (client_id, date_cloture, site_id, revision, lignes, caisse_bilan)
  values (v_client, p_date, p_site_id, v_revision, '[]'::jsonb, v_bilan)
  returning id into v_id;

  if v_role = 'vendeur' then
    return jsonb_build_object('id', v_id, 'revision', v_revision, 'blind', true);
  end if;
  return jsonb_build_object('id', v_id, 'revision', v_revision, 'caisse_bilan', v_bilan);
end
$fn$;
revoke all on function public.valider_tiroir_jour(date, uuid, numeric, numeric, numeric, text) from public, anon, authenticated;
grant execute on function public.valider_tiroir_jour(date, uuid, numeric, numeric, numeric, text) to authenticated, service_role;

-- ML-10 : Brancher suite_cloture_avances sur patisgest_synthese_jour_caisse (ZERO double déduction de sorties_tiroir !)
create or replace function public.suite_cloture_avances()
returns trigger
language plpgsql
security definer
set search_path = ''
as $fn$
declare
  v_fond numeric := 0;
  v_counted numeric := 0;
  v_syn jsonb;
  v_sorties_tiroir numeric := 0;
  v_manual_sorties numeric := 0;
  v_expected numeric := 0;
begin
  if new.caisse_bilan is null then return new; end if;
  if public.patisgest_en_restauration(new.client_id) then
    return new;
  end if;
  perform pg_advisory_xact_lock(
    hashtextextended(new.client_id::text || ':tiroir:' || new.site_id::text || ':' || new.date_cloture::text, 0)
  );

  v_fond := public.suite_num(coalesce(new.caisse_bilan->'fondInitial', new.caisse_bilan->'fond_ouverture', '0'));
  v_syn := public.patisgest_synthese_jour_caisse(new.client_id, new.site_id, new.date_cloture, v_fond, null);
  v_sorties_tiroir := (v_syn->>'sorties_tiroir_da')::numeric;
  -- ML-10 : si sorties_tiroir est présent en base, il fait foi et n'est JAMAIS soustrait une seconde fois.
  -- Fallback uniquement pour une clôture manuelle sans ligne dans sorties_tiroir.
  v_manual_sorties := case
    when v_sorties_tiroir > 0 then 0::numeric
    else public.suite_num(coalesce(new.caisse_bilan->'sortiesEspeces', '0'::jsonb))
  end;
  v_expected := round((v_syn->>'especes_attendues')::numeric - v_manual_sorties, 2);

  new.caisse_bilan := new.caisse_bilan || jsonb_build_object(
    'ventes_brut_ttc_da', (v_syn->>'ventes_brut_ttc_da')::numeric,
    'avoirs_ttc_da', (v_syn->>'avoirs_ttc_da')::numeric,
    'ca_net_ttc_da', (v_syn->>'ca_net_ttc_da')::numeric,
    'ventes_especes_da', (v_syn->>'ventes_especes_da')::numeric,
    'ventes_carte_da', (v_syn->>'ventes_carte_da')::numeric,
    'ventes_mobile_da', (v_syn->>'ventes_mobile_da')::numeric,
    'ventes_cheque_virement_da', (v_syn->>'ventes_cheque_virement_da')::numeric,
    'ventes_credit_da', (v_syn->>'ventes_credit_da')::numeric,
    'timbre_fiscal_da', (v_syn->>'timbre_fiscal_da')::numeric,
    'avances_salariales_da', (v_syn->>'avances_salariales_da')::numeric,
    'sorties_tiroir_da', v_sorties_tiroir,
    'reglements_credits_especes_da', (v_syn->>'reglements_credits_especes_da')::numeric,
    'avoirs_especes_da', (v_syn->>'avoirs_especes_da')::numeric,
    'remboursements_especes_da', (v_syn->>'avoirs_especes_da')::numeric,
    'especes_attendues_hors_timbre_da', round((v_syn->>'especes_attendues_hors_timbre_da')::numeric - v_manual_sorties, 2),
    'attendu_tiroir_hors_timbre_da', round((v_syn->>'attendu_tiroir_hors_timbre_da')::numeric - v_manual_sorties, 2),
    'attendu_tiroir_da', round(v_fond + v_expected, 2)
  );

  if new.caisse_bilan ? 'especesComptees' then
    v_counted := public.suite_num(new.caisse_bilan->'especesComptees');
    new.caisse_bilan := new.caisse_bilan || jsonb_build_object(
      'fond_ouverture', v_fond,
      'sortiesEspeces', case when v_sorties_tiroir > 0 then v_sorties_tiroir else v_manual_sorties end,
      'especes_comptees', v_counted,
      'especes_attendues', v_expected,
      'ecart', round(v_counted - (v_fond + v_expected), 2)
    );
  end if;
  return new;
end
$fn$;
revoke all on function public.suite_cloture_avances() from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 6. RT-01 : Vue vendeur_ventes plafonnée aux 3 derniers tickets par site pour le rôle vendeur
-- ---------------------------------------------------------------------------
create or replace view public.vendeur_ventes with (security_barrier = true) as
  with ranked as (
    select
      v.id, v.client_id, v.site_id, v.numero, v.ticket, v.source,
      v.mode_paiement, v.vente_a_credit, v.date_vente, v.created_at,
      v.total_ttc, v.remise_da, v.emballage_da, v.emballage_libelle, v.paiements_detail,
      coalesce((
        select jsonb_agg(
          jsonb_strip_nulls(jsonb_build_object(
            'articleId', case when jsonb_typeof(x.val->'articleId') = 'string' then x.val->>'articleId' end,
            'code', case when jsonb_typeof(x.val->'code') = 'string' then x.val->>'code' end,
            'nom', case when jsonb_typeof(x.val->'nom') = 'string' then x.val->>'nom' end,
            'type', case when jsonb_typeof(x.val->'type') = 'string' then x.val->>'type' end,
            'qty', case when jsonb_typeof(x.val->'qty') = 'number' then x.val->'qty' end,
            'totalTTC', case when jsonb_typeof(x.val->'totalTTC') = 'number' then x.val->'totalTTC' end
          ))
          order by x.pos
        )
        from jsonb_array_elements(
          case when jsonb_typeof(v.lignes) = 'array' then v.lignes else '[]'::jsonb end
        ) with ordinality x(val, pos)
      ), '[]'::jsonb) as lignes,
      row_number() over (partition by v.site_id order by v.created_at desc, v.id desc) as rn
    from public.ventes v
    where v.client_id = public.patisgest_mon_client()
      and public.patisgest_mon_role() in ('vendeur', 'proprietaire')
      and public.patisgest_site_autorise(v.site_id)
      and public.patisgest_module_autorise('caisse')
  )
  select
    id, client_id, site_id, numero, ticket, source,
    mode_paiement, vente_a_credit, date_vente, created_at,
    total_ttc, remise_da, emballage_da, emballage_libelle, paiements_detail,
    lignes
  from ranked
  where public.patisgest_mon_role() = 'proprietaire'
     or rn <= 3;

revoke all on public.vendeur_ventes from public, anon;
grant select on public.vendeur_ventes to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 7. RT-02 : Garde sorties_tiroir — plafonds configurables vendeur, motif obligatoire,
--    et journalisation alerte patron dans notifications_patron
-- ---------------------------------------------------------------------------
create or replace function public.patisgest_guard_sorties_tiroir()
returns trigger
language plpgsql
security definer
set search_path = ''
as $fn$
declare
  v_auth uuid := auth.uid();
  v_client uuid := coalesce(new.client_id, old.client_id);
  v_role text;
  v_auteur_nom text;
  v_today date := (now() at time zone 'Africa/Algiers')::date;
  v_site_txt text;
  v_site_uuid uuid;
  v_date date;
  v_plafond_sortie numeric := 2000;
  v_plafond_jour numeric := 5000;
  v_deja_jour numeric := 0;
  v_motif text;
begin
  if v_client is not null and public.patisgest_en_restauration(v_client) then
    return coalesce(new, old);
  end if;
  if v_auth is null then
    return coalesce(new, old);
  end if;

  select u.role::text, coalesce(nullif(btrim(u.nom), ''), 'Vendeur')
    into v_role, v_auteur_nom
    from public.utilisateurs u
   where u.auth_user_id = v_auth
   limit 1;

  if v_role = 'proprietaire' then
    if tg_op in ('INSERT', 'UPDATE') and nullif(btrim(coalesce(new.site_id, '')), '') is not null then
      if new.site_id !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
         or not exists (select 1 from public.sites s where s.id = new.site_id::uuid and s.client_id = new.client_id) then
        raise exception 'Site non autorise.' using errcode = '42501';
      end if;
    end if;
    return coalesce(new, old);
  end if;

  if v_role <> 'vendeur' then
    raise exception 'Acces refuse sur sorties_tiroir.' using errcode = '42501';
  end if;
  if not coalesce((public.patisgest_verifier_acces_equipe()->>'autorise')::boolean, false) then
    raise exception 'Acces equipe suspendu.' using errcode = '42501';
  end if;

  v_site_txt := case when tg_op = 'DELETE' then old.site_id else new.site_id end;
  v_date := case when tg_op = 'DELETE' then old.date_sortie else new.date_sortie end;

  if v_site_txt is null or v_site_txt !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
    raise exception 'Site non autorise.' using errcode = '42501';
  end if;
  v_site_uuid := v_site_txt::uuid;
  if not public.patisgest_site_autorise(v_site_uuid) then
    raise exception 'Site non autorise.' using errcode = '42501';
  end if;

  if exists (
    select 1 from public.clotures c
     where c.client_id = v_client
       and c.site_id = v_site_uuid
       and c.date_cloture = v_date
  ) then
    raise exception 'Journee deja cloturee : modification des sorties tiroir verrouillee.' using errcode = '42501';
  end if;

  if tg_op in ('INSERT', 'UPDATE') then
    if new.categorie = 'retrait_patron' then
      raise exception 'Categorie retrait_patron reservee au proprietaire.' using errcode = '42501';
    end if;
    if new.date_sortie is distinct from v_today then
      raise exception 'Le vendeur ne peut saisir une sortie que pour la date du jour.' using errcode = '42501';
    end if;

    v_motif := btrim(coalesce(new.libelle, ''));
    if length(v_motif) < 3 then
      raise exception 'Motif obligatoire (3 caracteres minimum) pour toute sortie tiroir.' using errcode = '22023';
    end if;

    select coalesce(c.plafond_sortie_vendeur_da, 2000),
           coalesce(c.plafond_sorties_jour_vendeur_da, 5000)
      into v_plafond_sortie, v_plafond_jour
      from public.clients c
     where c.id = new.client_id;

    if coalesce(new.montant_da, 0) > v_plafond_sortie then
      raise exception 'Sortie tiroir vendeur plafonnee a % DA par operation (demande : % DA). Validation patron requise.',
        v_plafond_sortie, new.montant_da
        using errcode = '42501';
    end if;

    select coalesce(sum(s.montant_da), 0)
      into v_deja_jour
      from public.sorties_tiroir s
     where s.client_id = new.client_id
       and s.site_id = new.site_id
       and s.date_sortie = v_today
       and s.id is distinct from new.id;

    if round(v_deja_jour + coalesce(new.montant_da, 0), 2) > v_plafond_jour then
      raise exception 'Plafond journalier de sorties tiroir vendeur depasse (% DA / % DA max). Validation patron requise.',
        round(v_deja_jour + coalesce(new.montant_da, 0), 2), v_plafond_jour
        using errcode = '42501';
    end if;

    if to_regclass('public.notifications_patron') is not null then
      insert into public.notifications_patron (
        client_id, type, severite, cible_type, cible_id, nom_produit, categorie,
        prix_saisi_da, auteur_id, auteur_nom, message
      ) values (
        new.client_id,
        'sortie_tiroir_vendeur',
        case when coalesce(new.montant_da, 0) >= greatest(1000::numeric, v_plafond_sortie * 0.75) then 'warning' else 'info' end,
        'sortie_tiroir',
        coalesce(new.id, ''),
        left('Sortie tiroir : ' || v_motif, 160),
        coalesce(new.categorie, 'achat_marche'),
        round(coalesce(new.montant_da, 0), 2),
        v_auth,
        v_auteur_nom,
        'Sortie tiroir vendeur (' || coalesce(new.categorie, '') || ') de ' || round(coalesce(new.montant_da, 0), 2)::text || ' DA — Motif : ' || v_motif
      );
    end if;
  end if;
  return coalesce(new, old);
end
$fn$;
revoke all on function public.patisgest_guard_sorties_tiroir() from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 8. RT-03 & ML-15 : vendre_panier_complet — plafond remise vendeur vérifié
--    en SQL avec déblocage par PIN patron + retour timbreFiscalDa
--    Surcharge 11 args (sans default) + wrapper 10 args (compatible 67/68, zéro ambiguïté)
-- ---------------------------------------------------------------------------
drop function if exists public.vendre_panier_complet(uuid, jsonb, text, text, numeric, numeric, text, jsonb, jsonb, text, text);

create or replace function public.vendre_panier_complet(
  p_site_id uuid,
  p_lignes jsonb,
  p_ticket text,
  p_mode_paiement text,
  p_remise_da numeric,
  p_emballage_da numeric,
  p_emballage_libelle text,
  p_paiements_detail jsonb,
  p_credit jsonb,
  p_telephone text,
  p_pin_patron text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_auth uuid := auth.uid();
  v_client uuid;
  v_role text;
  v_auteur_nom text;
  v_plafond_remise_pct numeric := 0;
  v_remise_pct_effective numeric := 0;
  v_site_client uuid;
  v_ticket text := trim(coalesce(p_ticket, ''));
  v_mode text := coalesce(nullif(trim(coalesce(p_mode_paiement, '')), ''), 'especes');
  v_remise_da numeric := round(coalesce(p_remise_da, 0), 2);
  v_emballage_da numeric := round(coalesce(p_emballage_da, 0), 2);
  v_emb_label text := nullif(left(btrim(coalesce(p_emballage_libelle, '')), 80), '');
  v_splits jsonb := '[]'::jsonb;
  v_split_sum numeric := 0;
  v_p jsonb;
  v_p_mode text;
  v_p_amt numeric;
  v_existing record;
  v_sale_id uuid;
  v_numero text;
  v_today date := (now() at time zone 'Africa/Algiers')::date;
  v_item record;
  v_art record;
  v_remaining numeric;
  v_line_missing numeric;
  v_missing_total numeric := 0;
  v_take numeric;
  v_line_ht numeric;
  v_line_ttc numeric;
  v_total_ht numeric := 0;
  v_total_ttc numeric := 0;
  v_prod_ttc numeric := 0;
  v_net_ht numeric := 0;
  v_net_ttc numeric := 0;
  v_timbre_da numeric := 0;
  v_rem_on_prod numeric := 0;
  v_rem_on_emb numeric := 0;
  v_rem_left numeric := 0;
  v_bucket record;
  v_b_count int := 0;
  v_b_idx int := 0;
  v_b_ttc numeric := 0;
  v_b_ht numeric := 0;
  v_consumed jsonb;
  v_all_lots jsonb := '[]'::jsonb;
  v_lignes_out jsonb := '[]'::jsonb;
  v_manquants jsonb := '[]'::jsonb;
  v_demande jsonb;
  v_stocke jsonb;
  v_is_credit boolean := (p_credit is not null and jsonb_typeof(p_credit) = 'object');
  v_debtor text;
  v_debt_phone text;
  v_debt_account text;
  v_debt public.credits_clients%rowtype;
  v_phone text;
  v_customer uuid;
  v_awarded uuid;
  r record;
begin
  v_client := public.suite_exiger(array['proprietaire', 'vendeur'], array['caisse']);
  select u.role::text, coalesce(nullif(btrim(u.nom), ''), 'Vendeur')
    into v_role, v_auteur_nom
    from public.utilisateurs u
   where u.auth_user_id = v_auth
   limit 1;

  if p_site_id is null then raise exception 'Site obligatoire.'; end if;
  if length(v_ticket) < 1 or length(v_ticket) > 80 then raise exception 'Ticket invalide.'; end if;
  if v_is_credit then
    v_mode := 'cheque_virement';
  elsif v_mode not in ('especes', 'carte', 'mobile', 'cheque_virement') then
    raise exception 'Mode de reglement invalide.';
  end if;
  if v_remise_da < 0 or v_remise_da > 100000000 then raise exception 'Remise invalide.'; end if;
  if v_emballage_da < 0 or v_emballage_da > 100000000 then raise exception 'Montant emballage invalide.'; end if;
  if p_lignes is null or jsonb_typeof(p_lignes) <> 'array'
     or jsonb_array_length(p_lignes) < 1 or jsonb_array_length(p_lignes) > 50 then
    raise exception 'Le panier doit contenir entre 1 et 50 produits.';
  end if;

  if v_is_credit then
    v_debtor := btrim(coalesce(p_credit->>'nomDebiteur', ''));
    v_debt_phone := btrim(coalesce(p_credit->>'telephone', ''));
    v_debt_account := p_credit->>'typeCompte';
    if length(v_debtor) not between 1 and 140 or length(v_debt_phone) > 40
       or v_debt_account is null or v_debt_account not in ('particulier', 'cafe_entreprise') then
      raise exception 'Fiche carnet invalide.';
    end if;
  end if;

  if nullif(btrim(coalesce(p_telephone, '')), '') is not null then
    v_phone := regexp_replace(coalesce(p_telephone, ''), '[^0-9]', '', 'g');
    if v_phone ~ '^0[567][0-9]{8}$' then v_phone := '213' || substr(v_phone, 2); end if;
    if v_phone ~ '^00213' then v_phone := substr(v_phone, 3); end if;
    if v_phone !~ '^213[567][0-9]{8}$' then raise exception 'Telephone mobile algerien invalide.'; end if;
  end if;

  if not v_is_credit and p_paiements_detail is not null
     and jsonb_typeof(p_paiements_detail) = 'array'
     and jsonb_array_length(p_paiements_detail) > 0 then
    if jsonb_array_length(p_paiements_detail) > 6 then raise exception 'Trop de lignes de paiement mixte.'; end if;
    for v_p in select value from jsonb_array_elements(p_paiements_detail) loop
      v_p_mode := v_p->>'mode';
      v_p_amt := round(coalesce((v_p->>'amountDa')::numeric, 0), 2);
      if v_p_mode not in ('especes', 'carte', 'mobile', 'cheque_virement') or v_p_amt <= 0 then
        raise exception 'Detail de paiement mixte invalide.';
      end if;
      v_split_sum := round(v_split_sum + v_p_amt, 2);
      v_splits := v_splits || jsonb_build_array(jsonb_build_object('mode', v_p_mode, 'amountDa', v_p_amt));
    end loop;
  end if;

  select jsonb_agg(jsonb_build_array(d.article_id, d.qte) order by d.article_id)
    into v_demande
    from (
      select (coalesce(x->>'articleId', x->>'article_id'))::uuid as article_id,
             round(sum((x->>'qte')::numeric), 4) as qte
        from jsonb_array_elements(p_lignes) x
       group by (coalesce(x->>'articleId', x->>'article_id'))::uuid
    ) d;

  select v.id, v.numero, v.total_ht, v.total_ttc, v.mode_paiement, v.site_id, v.source,
         v.lignes, v.remise_da, v.emballage_da, v.vente_a_credit, v.paiements_detail, v.timbre_fiscal_da
    into v_existing
    from public.ventes v
   where v.client_id = v_client and v.ticket = v_ticket
   limit 1;

  if v_existing.id is not null then
    if v_existing.site_id is distinct from p_site_id or v_existing.source is distinct from 'caisse' then
      raise exception 'Ticket deja utilise pour une autre vente.' using errcode = '23505';
    end if;
    select jsonb_agg(jsonb_build_array((x->>'articleId')::uuid, (x->>'qty')::numeric)
                     order by (x->>'articleId')::uuid)
      into v_stocke
      from jsonb_array_elements(coalesce(v_existing.lignes, '[]'::jsonb)) x
     where x->>'articleId' is not null;
    if v_existing.mode_paiement is distinct from v_mode
       or v_stocke is distinct from v_demande
       or coalesce(v_existing.remise_da, 0) is distinct from v_remise_da
       or coalesce(v_existing.emballage_da, 0) is distinct from v_emballage_da
       or coalesce(v_existing.vente_a_credit, false) is distinct from v_is_credit then
      raise exception 'Ticket deja utilise pour une autre vente.' using errcode = '23505';
    end if;
    if v_phone is not null and exists (
      select 1 from public.crm_ventes cv join public.crm_clients cl on cl.id = cv.crm_id
       where cv.vente_id = v_existing.id and cl.telephone <> v_phone
    ) then
      raise exception 'Ticket deja attribue a un autre client.' using errcode = '23505';
    end if;
    if v_is_credit then
      select * into v_debt from public.credits_clients
       where client_id = v_client and vente_id = v_existing.id
       order by created_at asc limit 1;
      if found and (v_debt.nom_debiteur <> v_debtor or v_debt.telephone <> v_debt_phone or v_debt.type_compte <> v_debt_account) then
        raise exception 'Ticket deja attribue a un autre debiteur.' using errcode = '23505';
      end if;
    end if;
    return jsonb_build_object(
      'sale_id', v_existing.id, 'numero', v_existing.numero, 'duplicate', true, 'missing', 0,
      'totalHT', v_existing.total_ht, 'totalTTC', v_existing.total_ttc,
      'remiseDa', v_existing.remise_da, 'emballageDa', v_existing.emballage_da,
      'timbreFiscalDa', coalesce(v_existing.timbre_fiscal_da, 0),
      'modePaiement', v_existing.mode_paiement, 'lots', '[]'::jsonb, 'creditId', v_debt.id
    );
  end if;

  select s.client_id into v_site_client from public.sites s where s.id = p_site_id;
  if v_site_client is null then raise exception 'Site introuvable.'; end if;
  if v_site_client <> v_client then raise exception 'Site hors perimetre.'; end if;
  if not public.patisgest_site_autorise(p_site_id) then
    raise exception 'Site non autorise pour ce compte.' using errcode = '42501';
  end if;

  v_numero := 'V-' || to_char(current_timestamp, 'YYMMDDHH24MISS') || '-' || substr(md5(v_auth::text || clock_timestamp()::text), 1, 6);

  begin
    insert into public.ventes (
      client_id, site_id, numero, ticket, date_vente, source, mode_paiement,
      vente_a_credit, remise_da, emballage_da, emballage_libelle, paiements_detail,
      lignes, manquants, total_ht, total_ttc
    ) values (
      v_client, p_site_id, v_numero, v_ticket, v_today, 'caisse', v_mode,
      v_is_credit, v_remise_da, v_emballage_da, v_emb_label, v_splits,
      '[]'::jsonb, '[]'::jsonb, 0, 0
    )
    returning id into v_sale_id;
  exception when unique_violation then
    select v.id, v.numero, v.total_ht, v.total_ttc, v.mode_paiement, v.site_id, v.source,
           v.lignes, v.remise_da, v.emballage_da, v.vente_a_credit, v.timbre_fiscal_da
      into v_existing
      from public.ventes v
     where v.client_id = v_client and v.ticket = v_ticket
     limit 1;
    if v_existing.id is null then raise; end if;
    if v_existing.site_id is distinct from p_site_id or v_existing.source is distinct from 'caisse' then
      raise exception 'Ticket deja utilise pour une autre vente.' using errcode = '23505';
    end if;
    select jsonb_agg(jsonb_build_array((x->>'articleId')::uuid, (x->>'qty')::numeric)
                     order by (x->>'articleId')::uuid)
      into v_stocke
      from jsonb_array_elements(coalesce(v_existing.lignes, '[]'::jsonb)) x
     where x->>'articleId' is not null;
    if v_existing.mode_paiement is distinct from v_mode
       or v_stocke is distinct from v_demande
       or coalesce(v_existing.remise_da, 0) is distinct from v_remise_da
       or coalesce(v_existing.emballage_da, 0) is distinct from v_emballage_da
       or coalesce(v_existing.vente_a_credit, false) is distinct from v_is_credit then
      raise exception 'Ticket deja utilise pour une autre vente.' using errcode = '23505';
    end if;
    return jsonb_build_object(
      'sale_id', v_existing.id, 'numero', v_existing.numero, 'duplicate', true, 'missing', 0,
      'totalHT', coalesce(v_existing.total_ht, 0), 'totalTTC', coalesce(v_existing.total_ttc, 0),
      'remiseDa', coalesce(v_existing.remise_da, 0), 'emballageDa', coalesce(v_existing.emballage_da, 0),
      'timbreFiscalDa', coalesce(v_existing.timbre_fiscal_da, 0),
      'modePaiement', v_existing.mode_paiement, 'lots', '[]'::jsonb
    );
  end;

  for v_item in
    select
      (coalesce(x->>'articleId', x->>'article_id'))::uuid as article_id,
      round(sum((x->>'qte')::numeric), 4) as qte
    from jsonb_array_elements(p_lignes) x
    group by (coalesce(x->>'articleId', x->>'article_id'))::uuid
    order by (coalesce(x->>'articleId', x->>'article_id'))::uuid asc
  loop
    if v_item.article_id is null or v_item.qte is null or v_item.qte <= 0 or v_item.qte > 100000000 then
      raise exception 'Ligne de panier invalide (produit ou quantite).';
    end if;

    select a.id, a.client_id, a.niveau, a.nom, a.code, a.pv_ht, a.tva
      into v_art
      from public.articles a where a.id = v_item.article_id;
    if v_art.client_id is null then raise exception 'Article introuvable.'; end if;
    if v_art.client_id <> v_client then raise exception 'Article hors perimetre.'; end if;
    if v_art.niveau <> 'produit' then raise exception 'Seuls les produits finis peuvent etre vendus en caisse.'; end if;
    if v_art.pv_ht is null or v_art.pv_ht <= 0 or v_art.tva is null or v_art.tva < 0 or v_art.tva > 100 then
      raise exception 'Prix ou TVA article invalide.';
    end if;

    v_remaining := v_item.qte;
    v_line_missing := 0;
    v_consumed := '[]'::jsonb;

    for r in
      select l.id, l.qte_rest, l.numero
        from public.lots l
       where l.client_id = v_client
         and l.article_id = v_art.id
         and l.site_id = p_site_id
         and not l.bloque
         and l.qte_rest > 0
         and (l.dlc is null or l.dlc >= v_today)
       order by l.congele asc, l.dlc asc nulls last, l.date_reception asc, l.id asc
         for update
    loop
      exit when v_remaining <= 0;
      v_take := least(r.qte_rest, v_remaining);
      update public.lots l set qte_rest = l.qte_rest - v_take where l.id = r.id;
      v_remaining := round(v_remaining - v_take, 4);
      v_consumed := v_consumed || jsonb_build_object('lotId', r.id, 'numero', r.numero, 'qty', v_take);
      v_all_lots := v_all_lots || jsonb_build_object('lotId', r.id, 'numero', r.numero, 'qty', v_take, 'articleId', v_art.id);
      insert into public.mouvements (client_id, article_id, lot_id, site_id, type, qte, pu, ref, motif)
      values (v_client, v_art.id, r.id, p_site_id, 'vente', -v_take, v_art.pv_ht, v_ticket, 'Vente');
    end loop;

    if v_remaining > 0 then
      v_line_missing := v_remaining;
      v_missing_total := round(v_missing_total + v_remaining, 4);
      insert into public.mouvements (client_id, article_id, lot_id, site_id, type, qte, pu, ref, motif)
      values (v_client, v_art.id, null, p_site_id, 'vente', -v_remaining, v_art.pv_ht, v_ticket, 'Vente sans stock');
      v_manquants := v_manquants || jsonb_build_object('articleId', v_art.id, 'qty', v_remaining);
    end if;

    v_line_ht := round(v_item.qte * v_art.pv_ht, 2);
    v_line_ttc := round(v_item.qte * v_art.pv_ht * (1 + v_art.tva / 100), 2);
    v_total_ht := round(v_total_ht + v_line_ht, 2);
    v_total_ttc := round(v_total_ttc + v_line_ttc, 2);
    v_prod_ttc := round(v_prod_ttc + v_line_ttc, 2);

    v_lignes_out := v_lignes_out || jsonb_build_object(
      'articleId', v_art.id, 'code', v_art.code, 'nom', v_art.nom,
      'qty', v_item.qte, 'pu', v_art.pv_ht, 'tva', v_art.tva,
      'totalHT', v_line_ht, 'totalTTC', v_line_ttc,
      'ht', v_line_ht, 'ttc', v_line_ttc,
      'lots', v_consumed, 'missing', v_line_missing
    );
  end loop;

  if v_emballage_da > 0 then
    v_total_ht := round(v_total_ht + v_emballage_da, 2);
    v_total_ttc := round(v_total_ttc + v_emballage_da, 2);
    v_lignes_out := v_lignes_out || jsonb_build_object(
      'type', 'emballage', 'nom', coalesce(v_emb_label, 'Emballage / Boite'),
      'tva', 0, 'totalHT', v_emballage_da, 'totalTTC', v_emballage_da,
      'ht', v_emballage_da, 'ttc', v_emballage_da
    );
  end if;

  if v_remise_da > v_total_ttc then
    raise exception 'Remise superieure au montant du panier.';
  end if;

  -- RT-03 : Contrôle plafond remise vendeur côté PostgreSQL + déblocage PIN patron vérifié côté serveur
  if v_role = 'vendeur' and v_remise_da > 0 then
    select coalesce(c.plafond_remise_vendeur_pct, 0)
      into v_plafond_remise_pct
      from public.clients c
     where c.id = v_client;

    v_remise_pct_effective := case when v_total_ttc > 0 then round((v_remise_da / v_total_ttc) * 100, 2) else 100 end;
    if v_remise_pct_effective > v_plafond_remise_pct then
      if not public.patisgest_verifier_pin_patron(v_client, p_pin_patron) then
        raise exception 'Remise vendeur (% %%) superieure au plafond autorise (% %%). Code PIN patron requis.',
          v_remise_pct_effective, v_plafond_remise_pct
          using errcode = '42501';
      end if;
    end if;

    if to_regclass('public.notifications_patron') is not null then
      insert into public.notifications_patron (
        client_id, type, severite, cible_type, cible_id, nom_produit, categorie,
        prix_saisi_da, auteur_id, auteur_nom, message
      ) values (
        v_client,
        'remise_vendeur',
        case when v_remise_pct_effective > v_plafond_remise_pct then 'warning' else 'info' end,
        'vente',
        v_sale_id::text,
        'Remise caisse ' || v_numero,
        'caisse',
        v_remise_da,
        v_auth,
        v_auteur_nom,
        'Remise vendeur de ' || v_remise_da::text || ' DA (' || v_remise_pct_effective::text || '%) sur ticket ' || v_numero ||
        case when v_remise_pct_effective > v_plafond_remise_pct then ' (validee par PIN patron)' else '' end
      );
    end if;
  end if;

  -- Prorata exact par taux de TVA réel (produits d'abord, puis emballage 0% si surplus)
  v_net_ht := v_total_ht;
  v_net_ttc := v_total_ttc;
  if v_remise_da > 0 then
    v_rem_on_prod := least(v_remise_da, v_prod_ttc);
    v_rem_on_emb := round(v_remise_da - v_rem_on_prod, 2);
    v_rem_left := v_rem_on_prod;

    select count(distinct (x->>'tva')::numeric)
      into v_b_count
      from jsonb_array_elements(v_lignes_out) x
     where x ? 'articleId' and coalesce((x->>'totalTTC')::numeric, 0) > 0;

    v_b_idx := 0;
    for v_bucket in
      select (x->>'tva')::numeric as tva_rate,
             sum((x->>'totalTTC')::numeric) as bucket_ttc
        from jsonb_array_elements(v_lignes_out) x
       where x ? 'articleId' and coalesce((x->>'totalTTC')::numeric, 0) > 0
       group by (x->>'tva')::numeric
       order by (x->>'tva')::numeric desc
    loop
      v_b_idx := v_b_idx + 1;
      if v_b_idx = v_b_count then
        v_b_ttc := round(v_rem_left, 2);
      else
        v_b_ttc := round(v_rem_on_prod * (v_bucket.bucket_ttc / nullif(v_prod_ttc, 0)), 2);
        v_b_ttc := least(v_b_ttc, v_rem_left);
      end if;
      v_rem_left := round(v_rem_left - v_b_ttc, 2);
      if v_b_ttc > 0 then
        v_b_ht := round(v_b_ttc / (1 + v_bucket.tva_rate / 100), 2);
        v_net_ht := round(v_net_ht - v_b_ht, 2);
        v_net_ttc := round(v_net_ttc - v_b_ttc, 2);
        v_lignes_out := v_lignes_out || jsonb_build_object(
          'type', 'remise',
          'nom', case when v_b_count > 1 then 'Remise caisse (TVA ' || v_bucket.tva_rate::text || '%)' else 'Remise caisse' end,
          'tva', v_bucket.tva_rate,
          'totalHT', -v_b_ht, 'totalTTC', -v_b_ttc,
          'ht', -v_b_ht, 'ttc', -v_b_ttc
        );
      end if;
    end loop;

    if v_rem_on_emb > 0 then
      v_net_ht := round(v_net_ht - v_rem_on_emb, 2);
      v_net_ttc := round(v_net_ttc - v_rem_on_emb, 2);
      v_lignes_out := v_lignes_out || jsonb_build_object(
        'type', 'remise', 'nom', 'Remise emballage',
        'tva', 0, 'totalHT', -v_rem_on_emb, 'totalTTC', -v_rem_on_emb,
        'ht', -v_rem_on_emb, 'ttc', -v_rem_on_emb
      );
    end if;
  end if;

  if not v_is_credit and jsonb_array_length(v_splits) > 0 then
    if abs(v_split_sum - v_net_ttc) > 0.05 then
      raise exception 'La somme des paiements mixtes (%) ne correspond pas au net TTC (%).', v_split_sum, v_net_ttc;
    end if;
  end if;

  update public.ventes v
     set lignes = v_lignes_out, manquants = v_manquants,
         total_ht = round(v_net_ht, 2), total_ttc = round(v_net_ttc, 2),
         remise_da = v_remise_da, emballage_da = v_emballage_da,
         emballage_libelle = v_emb_label, paiements_detail = v_splits,
         vente_a_credit = v_is_credit
   where v.id = v_sale_id
   returning coalesce(v.timbre_fiscal_da, 0) into v_timbre_da;

  if v_phone is not null then
    insert into public.crm_clients (client_id, telephone)
    values (v_client, v_phone)
    on conflict (client_id, telephone) do nothing;

    select id into v_customer
      from public.crm_clients
     where client_id = v_client and telephone = v_phone
       for update;

    insert into public.crm_ventes (vente_id, client_id, crm_id, montant_da)
    values (v_sale_id, v_client, v_customer, round(v_net_ttc, 2))
    on conflict (vente_id) do nothing
    returning vente_id into v_awarded;

    if v_awarded is not null then
      update public.crm_clients
         set visites = visites + 1,
             total_depense_da = total_depense_da + round(v_net_ttc, 2),
             points = floor((total_depense_da + round(v_net_ttc, 2)) / 200),
             dernier_achat = v_today, updated_at = now()
       where id = v_customer and client_id = v_client;
    end if;
  end if;

  if v_is_credit then
    insert into public.credits_clients (
      client_id, vente_id, nom_debiteur, telephone, type_compte, montant_total_da, note, cree_par
    ) values (
      v_client, v_sale_id, v_debtor, v_debt_phone, v_debt_account,
      round(v_net_ttc, 2), 'Caisse ' || v_numero, v_auth
    )
    returning * into v_debt;
  end if;

  return jsonb_build_object(
    'sale_id', v_sale_id, 'numero', v_numero, 'duplicate', false, 'missing', v_missing_total,
    'totalHT', round(v_net_ht, 2), 'totalTTC', round(v_net_ttc, 2),
    'remiseDa', v_remise_da, 'emballageDa', v_emballage_da,
    'timbreFiscalDa', coalesce(v_timbre_da, 0),
    'modePaiement', v_mode, 'lines', jsonb_array_length(v_lignes_out),
    'lots', v_all_lots, 'creditId', v_debt.id
  );
end
$function$;
revoke all on function public.vendre_panier_complet(uuid, jsonb, text, text, numeric, numeric, text, jsonb, jsonb, text, text) from public, anon, authenticated;
grant execute on function public.vendre_panier_complet(uuid, jsonb, text, text, numeric, numeric, text, jsonb, jsonb, text, text) to authenticated, service_role;

create or replace function public.vendre_panier_complet(
  p_site_id uuid,
  p_lignes jsonb,
  p_ticket text,
  p_mode_paiement text default 'especes',
  p_remise_da numeric default 0,
  p_emballage_da numeric default 0,
  p_emballage_libelle text default null,
  p_paiements_detail jsonb default '[]'::jsonb,
  p_credit jsonb default null,
  p_telephone text default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
begin
  return public.vendre_panier_complet(
    p_site_id, p_lignes, p_ticket, p_mode_paiement,
    p_remise_da, p_emballage_da, p_emballage_libelle,
    p_paiements_detail, p_credit, p_telephone, null::text
  );
end
$function$;
revoke all on function public.vendre_panier_complet(uuid, jsonb, text, text, numeric, numeric, text, jsonb, jsonb, text) from public, anon, authenticated;
grant execute on function public.vendre_panier_complet(uuid, jsonb, text, text, numeric, numeric, text, jsonb, jsonb, text) to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 9. Bump app_schema_version -> 71
-- ---------------------------------------------------------------------------
insert into public.app_schema_version (id, version) values (1, 71)
on conflict (id) do update
  set version = greatest(public.app_schema_version.version, excluded.version),
      applique_le = now();

commit;
```

### `patisgest-app/supabase/72-cakes-labo-stock-couts.sql`

> **Rôle / Sprint :** Sprint 2 — Commandes Gâteaux, Labo/Allergies & Précision Matières/Coûts OF (ML-01..08, ML-17)

- **Lignes :** 2299 · **Taille :** 94300 octets · **SHA-256 :** `03d538a73bc2be7b4a897cc0f8c03a2b1c3008ebc6e6eb167c3e1b754c75f568`

```sql
-- =============================================================================
-- Migration 72 — Sprint 2 : Commandes Gâteaux, Labo Temps Réel, Stock & Coûts OF
--
-- Corrige en une migration idempotente les écarts identifiés dans
-- audit/ANALYSE-TERRAIN-FLUX-ARGENT-REDTEAM.md (Sprint 2 — Pilote mono-site) :
--   * LOT A (ML-17 + Track 2) :
--     - Persistance DB sur public.cakes : frais_livraison_da, caution_presentoir_da,
--       caution_statut, kitchen_stage ; mode_paiement + site_id dans paiements JSONB.
--     - Intégration des encaissements gâteaux (acompte J1, solde J5, remboursement)
--       dans public.patisgest_synthese_jour_caisse (ZÉRO double comptage de l'acompte).
--     - Déduction automatique du lot de produit fini généré par l'OF au passage 'livre'.
--     - Seuil d'acompte 30 % calculé sur le TTC (et non HT) dans evoluer_cake.
--     - Édition contrôlée (editer_cake) autorisée tant que statut NOT IN ('livre','annule')
--       avec trace dans public.journal_audit.
--     - Annulation contrôlée autorisée même si of_id IS NOT NULL (déliaison/annulation OF
--       ou traçage perte, et choix explicite acompte : 'conserve' | 'rembourse').
--     - Retour explicite de code_suivi dans public.patisgest_demander_commande (Vitrine).
--     - Persistance DB de l'avancement labo (enregistrer_etape_cuisine).
--   * LOT B (ML-02, ML-04, ML-06, ML-07, ML-08) :
--     - Précision 6 décimales sur lots.qte_init / qte_rest et mouvements.qte (safran 0,04 g -> 0.00004 kg).
--     - ML-06 : maj_prix_achat_matiere ne réécrit PLUS lots.pu existants (met à jour
--       articles.dernier_pu_achat + historique_prix avec fournisseur_id optionnel).
--     - ML-07 : receptionner_lot hérite du dernier pu > 0 côté serveur pour le rôle 'labo'
--       sans fuite prix, et positionne lots.prix_a_valider = true pour validation patron.
--     - ML-04 : propagation de fournisseur_id dans historique_prix via receptionner_lot,
--       auto_stocker_document et maj_prix_achat_matiere.
--     - ML-08 : terminer_of valorise les manquants au dernier pu > 0, ajoute la main-d'œuvre
--       (mo_min × taux_horaire × (1 + charges_pct)), divise par qte_realisee en clôture finale,
--       et trace un mouvement 'perte' pour (qte_prevue - qte_realisee).
--     - ML-08 : harmonisation clé JSON via_of / deduit_matieres dans produire_lot_du_jour.
--
-- Règles strictes :
--   - Zéro current_date (toujours (now() at time zone 'Africa/Algiers')::date)
--   - Zéro privilège PUBLIC / anon sur les fonctions SECURITY DEFINER
--   - 100 % idempotent (rejouable sur PostgreSQL/Supabase et PGlite)
-- =============================================================================

begin;

-- ---------------------------------------------------------------------------
-- 1. Extensions de schéma (cakes, ordres_fabrication, lots, mouvements, articles)
-- ---------------------------------------------------------------------------
alter table public.cakes
  add column if not exists agent_id uuid,
  add column if not exists frais_livraison_da numeric(12,2) not null default 0,
  add column if not exists caution_presentoir_da numeric(12,2) not null default 0,
  add column if not exists caution_statut text not null default 'none',
  add column if not exists kitchen_stage text;

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'cakes_frais_livraison_chk') then
    alter table public.cakes
      add constraint cakes_frais_livraison_chk
      check (frais_livraison_da >= 0 and frais_livraison_da <= 10000000);
  end if;
  if not exists (select 1 from pg_constraint where conname = 'cakes_caution_presentoir_chk') then
    alter table public.cakes
      add constraint cakes_caution_presentoir_chk
      check (caution_presentoir_da >= 0 and caution_presentoir_da <= 10000000);
  end if;
  if not exists (select 1 from pg_constraint where conname = 'cakes_caution_statut_chk') then
    alter table public.cakes
      add constraint cakes_caution_statut_chk
      check (caution_statut in ('none', 'recue', 'rendue'));
  end if;
  if not exists (select 1 from pg_constraint where conname = 'cakes_kitchen_stage_chk') then
    alter table public.cakes
      add constraint cakes_kitchen_stage_chk
      check (kitchen_stage is null or kitchen_stage in ('todo', 'prep', 'baking', 'decor', 'ready'));
  end if;
end $$;

-- Autoriser 'annule' sur ordres_fabrication.statut + suivi perte_qte et kitchen_stage
alter table public.ordres_fabrication
  add column if not exists kitchen_stage text,
  add column if not exists perte_qte numeric(14,6) not null default 0;

do $$
declare
  v_con record;
begin
  for v_con in
    select conname
      from pg_constraint
     where conrelid = 'public.ordres_fabrication'::regclass
       and contype = 'c'
       and pg_get_constraintdef(oid) ilike '%planifie%'
       and pg_get_constraintdef(oid) ilike '%termine%'
  loop
    execute format('alter table public.ordres_fabrication drop constraint if exists %I', v_con.conname);
  end loop;

  alter table public.ordres_fabrication
    add constraint ordres_fabrication_statut_chk
    check (statut in ('planifie', 'encours', 'partiel', 'termine', 'annule'));

  if not exists (select 1 from pg_constraint where conname = 'of_kitchen_stage_chk') then
    alter table public.ordres_fabrication
      add constraint of_kitchen_stage_chk
      check (kitchen_stage is null or kitchen_stage in ('todo', 'prep', 'baking', 'decor', 'ready'));
  end if;
end $$;

-- Précision 6 décimales sur lots/mouvements (ML-02 safran) + prix_a_valider (ML-07) + dernier_pu_achat (ML-06)
alter table public.articles
  add column if not exists dernier_pu_achat numeric(12,4);

alter table public.lots
  add column if not exists prix_a_valider boolean not null default false;

do $$
begin
  -- Dépendances des vues sur lots.qte_init / qte_rest
  drop view if exists public.labo_lots;
  drop view if exists public.vendeur_lots;

  alter table public.lots
    alter column qte_init type numeric(14,6),
    alter column qte_rest type numeric(14,6),
    alter column pu type numeric(12,4);

  alter table public.mouvements
    alter column qte type numeric(14,6),
    alter column pu type numeric(12,4);

  alter table public.historique_prix
    alter column pu type numeric(12,4);
end $$;

-- Recréation à l'identique des vues labo_lots & vendeur_lots (toujours zéro prix exposé)
create or replace view public.labo_lots with (security_barrier = true) as
  select id, client_id, article_id, site_id, fournisseur_id, numero, qte_init, qte_rest,
         dlc, date_reception, ref, congele, bloque, created_at, bloque_motif
    from public.lots
   where client_id = public.patisgest_mon_client()
     and public.patisgest_mon_role() in ('labo', 'proprietaire')
     and public.patisgest_site_autorise(site_id)
     and (
       public.patisgest_module_autorise('stocks')
       or public.patisgest_module_autorise('recettes')
       or public.patisgest_module_autorise('production')
       or public.patisgest_module_autorise('planning')
       or public.patisgest_module_autorise('transferts')
       or public.patisgest_module_autorise('tracabilite')
       or public.patisgest_module_autorise('achats')
       or public.patisgest_module_autorise('cake-design')
       or public.patisgest_module_autorise('qualite')
     );

revoke all on public.labo_lots from public, anon;
grant select on public.labo_lots to authenticated, service_role;

create or replace view public.vendeur_lots with (security_barrier = true) as
  select l.id, l.client_id, l.article_id, l.site_id, l.numero, l.qte_init, l.qte_rest,
         l.dlc, l.date_reception, l.ref, l.congele, l.bloque, l.bloque_motif, l.created_at
    from public.lots l
   where l.client_id = public.patisgest_mon_client()
     and public.patisgest_mon_role() in ('vendeur', 'proprietaire')
     and public.patisgest_site_autorise(l.site_id)
     and (
       public.patisgest_module_autorise('stocks')
       or public.patisgest_module_autorise('caisse')
       or public.patisgest_module_autorise('planning')
       or public.patisgest_module_autorise('qualite')
       or public.patisgest_module_autorise('tracabilite')
     );

revoke all on public.vendeur_lots from public, anon;
grant select on public.vendeur_lots to authenticated, service_role;

-- Ajouter kitchen_stage en fin de liste sur labo_cakes et labo_ordres_fabrication (zéro montant exposé)
create or replace view public.labo_ordres_fabrication with (security_barrier = true) as
  select id, client_id, famille_id, version_id, site_id, numero, qte_prevue, qte_realisee,
         date_prevue, date_lancement, statut, client_ref,
         jsonb_build_object('recette', snapshot->>'recette', 'version', snapshot->>'version', 'devis', snapshot->>'devis') as snapshot,
         created_at, kitchen_stage
    from public.ordres_fabrication
   where client_id = public.patisgest_mon_client()
     and public.patisgest_mon_role() in ('labo', 'proprietaire')
     and public.patisgest_site_autorise(site_id)
     and (public.patisgest_module_autorise('production') or public.patisgest_module_autorise('planning'));

revoke all on public.labo_ordres_fabrication from public, anon;
grant select on public.labo_ordres_fabrication to authenticated, service_role;

create or replace view public.labo_cakes with (security_barrier = true) as
  select id, client_id, numero, client_nom, telephone, date_event, nb_parts, statut,
         cgv, version_id, site_id, qte_fabrication, of_id, created_at, kitchen_stage
    from public.cakes
   where client_id = public.patisgest_mon_client()
     and public.patisgest_mon_role() in ('labo', 'proprietaire')
     and public.patisgest_site_autorise(site_id)
     and (public.patisgest_module_autorise('cake-design') or public.patisgest_module_autorise('planning'));

revoke all on public.labo_cakes from public, anon;
grant select on public.labo_cakes to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 2. Helper interne : dernier prix d'achat unitaire connu > 0 (ML-07 & ML-08)
-- ---------------------------------------------------------------------------
create or replace function public.patisgest_dernier_pu_connu(
  p_client uuid,
  p_article_id uuid,
  p_fournisseur_id uuid default null
)
returns numeric
language plpgsql
stable
security definer
set search_path = ''
as $fn$
declare
  v_pu numeric := null;
begin
  if p_client is null or p_article_id is null then
    return 0;
  end if;

  if p_fournisseur_id is not null then
    select h.pu into v_pu
      from public.historique_prix h
     where h.client_id = p_client
       and h.article_id = p_article_id
       and h.fournisseur_id = p_fournisseur_id
       and h.pu > 0
     order by h.date_prix desc, h.created_at desc
     limit 1;
    if v_pu is not null and v_pu > 0 then
      return v_pu;
    end if;
  end if;

  select h.pu into v_pu
    from public.historique_prix h
   where h.client_id = p_client
     and h.article_id = p_article_id
     and h.pu > 0
   order by h.date_prix desc, h.created_at desc
   limit 1;
  if v_pu is not null and v_pu > 0 then
    return v_pu;
  end if;

  select l.pu into v_pu
    from public.lots l
   where l.client_id = p_client
     and l.article_id = p_article_id
     and l.pu > 0
   order by l.date_reception desc, l.created_at desc
   limit 1;
  if v_pu is not null and v_pu > 0 then
    return v_pu;
  end if;

  select a.dernier_pu_achat into v_pu
    from public.articles a
   where a.client_id = p_client
     and a.id = p_article_id
     and a.dernier_pu_achat > 0
   limit 1;

  return coalesce(v_pu, 0);
end
$fn$;
revoke all on function public.patisgest_dernier_pu_connu(uuid, uuid, uuid) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 3. LOT A — Persistance étape labo en DB (Track 2.4)
-- ---------------------------------------------------------------------------
create or replace function public.enregistrer_etape_cuisine(
  p_target_type text,
  p_target_id uuid,
  p_stage text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $fn$
declare
  v_auth uuid := auth.uid();
  v_client uuid;
  v_role text;
  v_stage text := lower(btrim(coalesce(p_stage, '')));
  v_type text := lower(btrim(coalesce(p_target_type, '')));
  v_site_id uuid;
begin
  if v_auth is null then raise exception 'Non authentifie.' using errcode = '42501'; end if;
  select u.client_id, u.role::text into v_client, v_role
    from public.utilisateurs u where u.auth_user_id = v_auth limit 1;
  if v_client is null or v_role not in ('proprietaire', 'labo') then
    raise exception 'Avancement labo reserve au proprietaire et au labo.' using errcode = '42501';
  end if;
  if not coalesce((public.patisgest_verifier_acces_equipe()->>'autorise')::boolean, false) then
    raise exception 'Acces equipe suspendu.' using errcode = '42501';
  end if;
  if p_target_id is null then raise exception 'Cible obligatoire.'; end if;
  if v_stage not in ('todo', 'prep', 'baking', 'decor', 'ready') then
    raise exception 'Etape cuisine invalide.';
  end if;

  if v_type = 'cake' then
    select k.site_id into v_site_id
      from public.cakes k
     where k.id = p_target_id and k.client_id = v_client
     for update;
    if not found then raise exception 'Commande gateau introuvable.'; end if;
    if v_site_id is not null and not public.patisgest_site_autorise(v_site_id) then
      raise exception 'Site non autorise.' using errcode = '42501';
    end if;
    update public.cakes set kitchen_stage = v_stage where id = p_target_id;
  elsif v_type = 'of' then
    select o.site_id into v_site_id
      from public.ordres_fabrication o
     where o.id = p_target_id and o.client_id = v_client
     for update;
    if not found then raise exception 'OF introuvable.'; end if;
    if v_site_id is not null and not public.patisgest_site_autorise(v_site_id) then
      raise exception 'Site non autorise.' using errcode = '42501';
    end if;
    update public.ordres_fabrication set kitchen_stage = v_stage where id = p_target_id;
  else
    raise exception 'Type cible invalide (cake ou of).';
  end if;

  return jsonb_build_object('ok', true, 'target_type', v_type, 'target_id', p_target_id, 'stage', v_stage);
end
$fn$;
revoke all on function public.enregistrer_etape_cuisine(text, uuid, text) from public, anon, authenticated;
grant execute on function public.enregistrer_etape_cuisine(text, uuid, text) to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 4. LOT A — Frais de livraison & caution présentoir persistés en DB sur cakes
-- ---------------------------------------------------------------------------
create or replace function public.maj_cake_frais_caution(
  p_id uuid,
  p_frais_livraison_da numeric default null,
  p_caution_presentoir_da numeric default null,
  p_caution_statut text default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $fn$
declare
  v_auth uuid := auth.uid();
  v_client uuid;
  v_role text;
  c record;
  v_frais numeric;
  v_caution numeric;
  v_caution_statut text;
begin
  if v_auth is null then raise exception 'Non authentifie.' using errcode = '42501'; end if;
  select u.client_id, u.role::text into v_client, v_role
    from public.utilisateurs u where u.auth_user_id = v_auth limit 1;
  if v_client is null or v_role not in ('proprietaire', 'vendeur') then
    raise exception 'Modification frais/caution reservee au comptoir ou au proprietaire.' using errcode = '42501';
  end if;
  if not coalesce((public.patisgest_verifier_acces_equipe()->>'autorise')::boolean, false) then
    raise exception 'Acces equipe suspendu.' using errcode = '42501';
  end if;
  perform public.patisgest_exiger_modules(array['cake-design']);

  select k.* into c from public.cakes k where k.id = p_id for update;
  if not found or c.client_id <> v_client then raise exception 'Commande introuvable.'; end if;
  if c.statut in ('livre', 'annule') and p_frais_livraison_da is not null and p_frais_livraison_da <> c.frais_livraison_da then
    raise exception 'Impossible de modifier les frais de livraison apres livraison ou annulation.';
  end if;

  v_frais := coalesce(round(p_frais_livraison_da, 2), c.frais_livraison_da);
  v_caution := coalesce(round(p_caution_presentoir_da, 2), c.caution_presentoir_da);
  v_caution_statut := coalesce(nullif(lower(btrim(coalesce(p_caution_statut, ''))), ''), c.caution_statut);

  if v_frais < 0 or v_frais > 10000000 then raise exception 'Frais de livraison invalides.'; end if;
  if v_caution < 0 or v_caution > 10000000 then raise exception 'Caution presentoir invalide.'; end if;
  if v_caution_statut not in ('none', 'recue', 'rendue') then
    raise exception 'Statut de caution invalide.';
  end if;

  update public.cakes
     set frais_livraison_da = v_frais,
         caution_presentoir_da = v_caution,
         caution_statut = v_caution_statut
   where id = p_id;

  return jsonb_build_object(
    'cake_id', p_id,
    'frais_livraison_da', v_frais,
    'caution_presentoir_da', v_caution,
    'caution_statut', v_caution_statut
  );
end
$fn$;
revoke all on function public.maj_cake_frais_caution(uuid, numeric, numeric, text) from public, anon, authenticated;
grant execute on function public.maj_cake_frais_caution(uuid, numeric, numeric, text) to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 5. LOT A — evoluer_cake : 30 % sur TTC, mode_paiement & site_id persistés,
--    déduction auto du lot OF au statut 'livre', annulation contrôlée avec OF
-- ---------------------------------------------------------------------------
create or replace function public.patisgest_evoluer_cake_detail(
  p_id uuid,
  p_transition text,
  p_montant numeric default null,
  p_mode_paiement text default 'especes',
  p_site_id uuid default null,
  p_frais_livraison_da numeric default null,
  p_caution_presentoir_da numeric default null,
  p_annulation_acompte_mode text default 'conserve'
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $fn$
declare
  v_auth uuid := auth.uid();
  v_client uuid;
  v_role text;
  v_email text;
  v_today date := (now() at time zone 'Africa/Algiers')::date;
  c record;
  v_paid numeric;
  v_new text;
  v_type text;
  v_montant numeric := nullif(p_montant, 0);
  v_mode text := lower(btrim(coalesce(p_mode_paiement, 'especes')));
  v_pay_site_id uuid;
  v_frais numeric;
  v_caution numeric;
  v_req numeric;
  v_ttc numeric;
  v_version record;
  v_of record;
  v_of_id uuid;
  v_numero text;
  v_besoins jsonb;
  v_cancel_mode text := lower(btrim(coalesce(p_annulation_acompte_mode, 'conserve')));
  v_lots_deduits jsonb := '[]'::jsonb;
  v_lot_item jsonb;
  v_lot_rec record;
  v_need numeric;
  v_take numeric;
  v_new_paid numeric;
begin
  if v_auth is null then raise exception 'Non authentifie.'; end if;
  select u.client_id, u.role::text, u.email into v_client, v_role, v_email
    from public.utilisateurs u where u.auth_user_id = v_auth limit 1;
  if v_client is null then raise exception 'Compte introuvable.'; end if;
  if v_role not in ('proprietaire', 'labo', 'vendeur') then raise exception 'Role non autorise.'; end if;
  if p_transition is null or p_transition not in ('payer', 'confirme', 'produit', 'livre', 'annule') then
    raise exception 'Transition invalide.';
  end if;

  -- Normalisation du mode de paiement (DZ)
  if v_mode in ('espèces', 'espece', 'cash', 'liquide', '') then
    v_mode := 'especes';
  elsif v_mode in ('baridimob', 'baridi_mob', 'ccp') then
    v_mode := 'mobile';
  elsif v_mode in ('cb', 'cib', 'edahabia', 'tpe') then
    v_mode := 'carte';
  elsif v_mode in ('cheque', 'virement') then
    v_mode := 'cheque_virement';
  end if;
  if v_mode not in ('especes', 'carte', 'mobile', 'cheque_virement') then
    raise exception 'Mode de paiement invalide (%).', v_mode;
  end if;

  if v_cancel_mode = '' then v_cancel_mode := 'conserve'; end if;
  if v_cancel_mode not in ('conserve', 'rembourse') then
    raise exception 'Choix d''acompte invalide (conserve ou rembourse).';
  end if;

  select k.* into c from public.cakes k where k.id = p_id for update;
  if not found then raise exception 'Devis introuvable.'; end if;
  if c.client_id <> v_client then raise exception 'Devis hors perimetre.'; end if;

  v_frais := coalesce(round(p_frais_livraison_da, 2), coalesce(c.frais_livraison_da, 0));
  v_caution := coalesce(round(p_caution_presentoir_da, 2), coalesce(c.caution_presentoir_da, 0));
  if v_frais < 0 or v_frais > 10000000 then raise exception 'Frais de livraison invalides.'; end if;
  if v_caution < 0 or v_caution > 10000000 then raise exception 'Caution presentoir invalide.'; end if;

  if p_site_id is not null then
    if not exists (select 1 from public.sites s where s.id = p_site_id and s.client_id = v_client) then
      raise exception 'Site hors perimetre.';
    end if;
    v_pay_site_id := p_site_id;
  else
    v_pay_site_id := c.site_id;
  end if;

  v_paid := coalesce(c.acompte, 0);
  v_ttc := round(c.prix_ht * (1 + coalesce(c.tva_pct, 0) / 100), 2) + v_frais;
  v_new_paid := v_paid;

  if p_transition = 'payer' then
    if c.statut not in ('devis', 'acompte', 'confirme', 'produit') then
      raise exception 'Paiement impossible depuis le statut %.', c.statut;
    end if;
    if v_montant is null or v_montant <= 0 or v_montant > (v_ttc - v_paid) or v_montant <> round(v_montant, 2) then
      raise exception 'Montant de paiement invalide.';
    end if;
    v_type := case when c.statut in ('devis', 'acompte') then 'acompte' else 'solde' end;
    v_new_paid := round(v_paid + v_montant, 2);
    update public.cakes k
       set acompte = v_new_paid,
           frais_livraison_da = v_frais,
           caution_presentoir_da = v_caution,
           site_id = coalesce(k.site_id, v_pay_site_id),
           paiements = coalesce(k.paiements, '[]'::jsonb) || jsonb_build_object(
             'at', now(),
             'date_dz', v_today::text,
             'type', v_type,
             'montant', v_montant,
             'mode', v_mode,
             'site_id', v_pay_site_id::text,
             'by', v_auth
           ),
           statut = case when k.statut = 'devis' then 'acompte' else k.statut end
     where k.id = p_id;
    v_new := case when c.statut = 'devis' then 'acompte' else c.statut end;

  elsif p_transition = 'confirme' then
    if c.statut in ('confirme', 'produit', 'livre') and c.of_id is not null then
      return jsonb_build_object(
        'statut', c.statut,
        'paid', v_paid,
        'balance', round(v_ttc - v_paid, 2),
        'of_id', c.of_id,
        'duplicate', true
      );
    end if;
    if c.statut <> 'acompte' then
      raise exception 'Confirmation possible uniquement depuis l''acompte (statut actuel : %).', c.statut;
    end if;
    -- ML-17 : seuil 30 % calculé strictement sur le TTC (et non le HT)
    v_req := round(v_ttc * 0.30, 2);
    if v_paid < v_req then
      raise exception 'Acompte insuffisant : au moins % DA TTC requis (30 %%).', v_req;
    end if;
    if c.version_id is null or c.site_id is null or c.qte_fabrication is null then
      raise exception 'Choisissez une recette, un site et une quantite avant confirmation.';
    end if;
    if not exists (select 1 from public.sites where id = c.site_id and client_id = v_client) then
      raise exception 'Site invalide.';
    end if;
    select rv.id, rv.version, rv.famille_id, rv.rendement_qte, rv.ingredients, rf.nom, rf.produit_id
      into v_version
      from public.recette_versions rv
      join public.recette_familles rf on rf.id = rv.famille_id and rf.client_id = v_client
     where rv.id = c.version_id and rv.client_id = v_client;
    if not found or v_version.produit_id is null or coalesce(v_version.rendement_qte, 0) <= 0 then
      raise exception 'Version de recette invalide.';
    end if;
    v_besoins := public.patisgest_besoins_de_version(v_client, c.version_id, c.qte_fabrication / v_version.rendement_qte, 0);
    v_numero := 'OF-' || upper(substr(md5(gen_random_uuid()::text), 1, 8));
    insert into public.ordres_fabrication (
      client_id, famille_id, version_id, site_id, numero, qte_prevue, date_prevue, statut, snapshot, besoins, client_ref
    ) values (
      v_client, v_version.famille_id, c.version_id, c.site_id, v_numero, c.qte_fabrication, c.date_event, 'planifie',
      jsonb_build_object(
        'recette', v_version.nom,
        'version', v_version.version,
        'produitId', v_version.produit_id,
        'scale', c.qte_fabrication / v_version.rendement_qte,
        'devis', c.numero
      ),
      v_besoins, 'cake:' || c.id::text
    ) returning id into v_of_id;
    update public.cakes k
       set statut = 'confirme',
           of_id = v_of_id,
           frais_livraison_da = v_frais,
           caution_presentoir_da = v_caution
     where k.id = p_id;
    v_new := 'confirme';

  elsif p_transition = 'produit' then
    if c.statut <> 'confirme' then
      raise exception 'Production possible uniquement depuis confirme (statut actuel : %).', c.statut;
    end if;
    if c.of_id is not null and not exists (
      select 1 from public.ordres_fabrication o
       where o.id = c.of_id and o.client_id = v_client
         and o.statut = 'termine'
         and jsonb_array_length(o.lots_produits) > 0
    ) then
      raise exception 'Terminez l OF et creez le lot avant de marquer produit.';
    end if;
    update public.cakes k set statut = 'produit', kitchen_stage = 'ready' where k.id = p_id;
    v_new := 'produit';

  elsif p_transition = 'livre' then
    if c.statut <> 'produit' then
      raise exception 'Livraison possible uniquement depuis produit (statut actuel : %).', c.statut;
    end if;
    if v_paid < v_ttc then
      raise exception 'Le solde doit etre entierement enregistre avant livraison.';
    end if;

    -- ML-17 : déduction automatique du lot de produit fini issu de l'OF lié
    if c.of_id is not null then
      select o.* into v_of
        from public.ordres_fabrication o
       where o.id = c.of_id and o.client_id = v_client
       for update;

      if found then
        v_need := coalesce(c.qte_fabrication, v_of.qte_realisee, v_of.qte_prevue);
        for v_lot_item in
          select value from jsonb_array_elements(
            case when jsonb_typeof(v_of.lots_produits) = 'array' then v_of.lots_produits else '[]'::jsonb end
          )
        loop
          exit when v_need <= 0;
          if coalesce(v_lot_item->>'lotId', '') ~* '^[0-9a-f-]{36}$' then
            select l.* into v_lot_rec
              from public.lots l
             where l.id = (v_lot_item->>'lotId')::uuid
               and l.client_id = v_client
               and l.qte_rest > 0
             for update;
            if found then
              v_take := least(v_lot_rec.qte_rest, v_need);
              update public.lots
                 set qte_rest = round(qte_rest - v_take, 6)
               where id = v_lot_rec.id;
              insert into public.mouvements (
                client_id, article_id, lot_id, site_id, type, qte, pu, ref, motif, date_mvt
              ) values (
                v_client, v_lot_rec.article_id, v_lot_rec.id, v_lot_rec.site_id,
                'vente', -v_take, v_lot_rec.pu, c.numero,
                'Livraison commande gateau ' || c.numero, v_today
              );
              v_need := round(v_need - v_take, 6);
              v_lots_deduits := v_lots_deduits || jsonb_build_object(
                'lotId', v_lot_rec.id,
                'numero', v_lot_rec.numero,
                'qte', v_take
              );
            end if;
          end if;
        end loop;
      end if;
    end if;

    update public.cakes k set statut = 'livre' where k.id = p_id;
    v_new := 'livre';

  else -- annule (autorisé même avec OF lié + choix explicite sur l'acompte)
    if c.statut not in ('demande', 'devis', 'acompte', 'confirme', 'produit') then
      raise exception 'Annulation impossible depuis le statut %.', c.statut;
    end if;

    if c.of_id is not null then
      select o.* into v_of
        from public.ordres_fabrication o
       where o.id = c.of_id and o.client_id = v_client
       for update;
      if found then
        if v_of.statut = 'planifie' then
          update public.ordres_fabrication set statut = 'annule' where id = v_of.id;
        elsif v_of.statut in ('encours', 'partiel', 'termine') then
          -- Lots finis éventuels passés en perte tracée
          for v_lot_item in
            select value from jsonb_array_elements(
              case when jsonb_typeof(v_of.lots_produits) = 'array' then v_of.lots_produits else '[]'::jsonb end
            )
          loop
            if coalesce(v_lot_item->>'lotId', '') ~* '^[0-9a-f-]{36}$' then
              select l.* into v_lot_rec
                from public.lots l
               where l.id = (v_lot_item->>'lotId')::uuid
                 and l.client_id = v_client
                 and l.qte_rest > 0
               for update;
              if found then
                update public.lots set qte_rest = 0 where id = v_lot_rec.id;
                insert into public.mouvements (
                  client_id, article_id, lot_id, site_id, type, qte, pu, ref, motif, date_mvt
                ) values (
                  v_client, v_lot_rec.article_id, v_lot_rec.id, v_lot_rec.site_id,
                  'perte', -v_lot_rec.qte_rest, v_lot_rec.pu, c.numero,
                  'Perte annulation commande ' || c.numero, v_today
                );
              end if;
            end if;
          end loop;
          -- Si aucun lot fini créé mais matières consommées en cours, tracer la perte sur le produit
          if jsonb_array_length(coalesce(v_of.lots_produits, '[]'::jsonb)) = 0
             and coalesce(v_of.snapshot->>'produitId', '') ~* '^[0-9a-f-]{36}$' then
            insert into public.mouvements (
              client_id, article_id, lot_id, site_id, type, qte, pu, ref, motif, date_mvt
            ) values (
              v_client, (v_of.snapshot->>'produitId')::uuid, null, v_of.site_id,
              'perte', -coalesce(v_of.qte_prevue, 1), 0, c.numero,
              'Perte OF en cours suite annulation ' || c.numero, v_today
            );
          end if;
          update public.ordres_fabrication set statut = 'annule' where id = v_of.id;
        end if;
      end if;
    end if;

    if v_paid > 0 and v_cancel_mode = 'rembourse' then
      v_new_paid := 0;
      update public.cakes k
         set statut = 'annule',
             acompte = 0,
             paiements = coalesce(k.paiements, '[]'::jsonb) || jsonb_build_object(
               'at', now(),
               'date_dz', v_today::text,
               'type', 'remboursement_acompte',
               'montant', -v_paid,
               'mode', v_mode,
               'site_id', v_pay_site_id::text,
               'by', v_auth
             ),
             statut_note = 'Annulee — acompte rembourse (' || v_paid::text || ' DA, ' || v_mode || ').'
       where k.id = p_id;
    else
      update public.cakes k
         set statut = 'annule',
             statut_note = case
               when v_paid > 0 then 'Annulee — acompte conserve (' || v_paid::text || ' DA).'
               else 'Annulee.'
             end
       where k.id = p_id;
    end if;

    if to_regclass('public.journal_audit') is not null then
      insert into public.journal_audit (client_id, acteur_id, acteur_email, action, table_cible, ligne_id, details)
      values (
        v_client, v_auth, coalesce(v_email, 'inconnu'), 'ANNULER_CAKE', 'cakes', p_id,
        jsonb_build_object(
          'numero', c.numero,
          'ancien_statut', c.statut,
          'of_id', c.of_id,
          'acompte_avant', v_paid,
          'acompte_mode', v_cancel_mode,
          'mode_remboursement', case when v_cancel_mode = 'rembourse' then v_mode else null end
        )
      );
    end if;

    v_new := 'annule';
  end if;

  return jsonb_strip_nulls(jsonb_build_object(
    'statut', v_new,
    'paid', v_new_paid,
    'balance', greatest(0, round(v_ttc - v_new_paid, 2)),
    'of_id', coalesce(v_of_id, c.of_id),
    'mode_paiement', case when p_transition = 'payer' or (p_transition = 'annule' and v_cancel_mode = 'rembourse') then v_mode else null end,
    'site_id', v_pay_site_id,
    'frais_livraison_da', v_frais,
    'caution_presentoir_da', v_caution,
    'lots_deduits', case when p_transition = 'livre' then v_lots_deduits else null end,
    'acompte_mode', case when p_transition = 'annule' then v_cancel_mode else null end
  ));
end
$fn$;
revoke all on function public.patisgest_evoluer_cake_detail(uuid, text, numeric, text, uuid, numeric, numeric, text) from public, anon, authenticated;

-- Maintenir patisgest_evoluer_cake_interne(uuid,text,numeric) et evoluer_cake(uuid,text,numeric) rétrocompatibles
create or replace function public.patisgest_evoluer_cake_interne(
  p_id uuid,
  p_transition text,
  p_montant numeric
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $fn$
begin
  return public.patisgest_evoluer_cake_detail(p_id, p_transition, p_montant, 'especes', null, null, null, 'conserve');
end
$fn$;
revoke all on function public.patisgest_evoluer_cake_interne(uuid, text, numeric) from public, anon, authenticated;

create or replace function public.evoluer_cake(
  p_id uuid,
  p_transition text,
  p_montant numeric
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $fn$
declare
  v_role text := public.patisgest_mon_role();
  r jsonb;
begin
  if v_role = 'labo' and p_transition <> 'produit' then
    raise exception 'Transition reservee au comptoir.' using errcode = '42501';
  end if;
  if v_role = 'vendeur' and p_transition not in ('payer', 'confirme', 'livre') then
    raise exception 'Transition reservee au proprietaire.' using errcode = '42501';
  end if;
  r := public.patisgest_evoluer_cake_interne(p_id, p_transition, p_montant);
  if v_role = 'labo' then
    r := r - 'paid' - 'balance' - 'frais_livraison_da' - 'caution_presentoir_da';
  end if;
  return r;
end
$fn$;
revoke all on function public.evoluer_cake(uuid, text, numeric) from public, anon;
grant execute on function public.evoluer_cake(uuid, text, numeric) to authenticated, service_role;

-- RPC étendue avec mode_paiement, site_id, frais_livraison_da, caution_presentoir_da, annulation_acompte_mode
create or replace function public.evoluer_cake_detail(
  p_id uuid,
  p_transition text,
  p_montant numeric default null,
  p_mode_paiement text default 'especes',
  p_site_id uuid default null,
  p_frais_livraison_da numeric default null,
  p_caution_presentoir_da numeric default null,
  p_annulation_acompte_mode text default 'conserve'
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $fn$
declare
  v_role text := public.patisgest_mon_role();
  r jsonb;
begin
  if v_role = 'labo' and p_transition <> 'produit' then
    raise exception 'Transition reservee au comptoir.' using errcode = '42501';
  end if;
  if v_role = 'vendeur' and p_transition not in ('payer', 'confirme', 'livre') then
    raise exception 'Transition reservee au proprietaire.' using errcode = '42501';
  end if;
  r := public.patisgest_evoluer_cake_detail(
    p_id, p_transition, p_montant, p_mode_paiement, p_site_id,
    p_frais_livraison_da, p_caution_presentoir_da, p_annulation_acompte_mode
  );
  if v_role = 'labo' then
    r := r - 'paid' - 'balance' - 'frais_livraison_da' - 'caution_presentoir_da';
  end if;
  return r;
end
$fn$;
revoke all on function public.evoluer_cake_detail(uuid, text, numeric, text, uuid, numeric, numeric, text) from public, anon, authenticated;
grant execute on function public.evoluer_cake_detail(uuid, text, numeric, text, uuid, numeric, numeric, text) to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 6. LOT A — editer_cake : édition contrôlée après acompte (hors livre/annule) + audit
-- ---------------------------------------------------------------------------
create or replace function public.editer_cake(
  p_id uuid,
  p_client_nom text,
  p_telephone text,
  p_date_event date,
  p_nb_parts int,
  p_prix_ht numeric,
  p_tva_pct numeric,
  p_notes text,
  p_options jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $fn$
declare
  v_auth uuid := auth.uid();
  v_client uuid;
  v_role text;
  v_email text;
  c record;
  v_opts jsonb := '[]'::jsonb;
  o jsonb;
  v_nom text;
  v_cout numeric;
  v_min int;
  v_new_ttc numeric;
begin
  if public.patisgest_mon_role() <> 'proprietaire' then
    raise exception 'Creation reservee au proprietaire.' using errcode = '42501';
  end if;
  if v_auth is null then raise exception 'Non authentifie.'; end if;
  select u.client_id, u.role::text, u.email into v_client, v_role, v_email
    from public.utilisateurs u where u.auth_user_id = v_auth limit 1;
  if v_client is null then raise exception 'Compte introuvable.'; end if;
  if v_role <> 'proprietaire' then raise exception 'Creation reservee au proprietaire.' using errcode = '42501'; end if;
  if p_client_nom is null or length(trim(p_client_nom)) < 1 or length(trim(p_client_nom)) > 100 then
    raise exception 'Nom du client requis (1 a 100 caracteres).';
  end if;
  if p_telephone is not null and length(p_telephone) > 40 then
    raise exception 'Telephone trop long (40 max).';
  end if;
  if p_date_event is null or p_date_event < DATE '2000-01-04' then
    raise exception 'Date d''evenement invalide.';
  end if;
  if p_nb_parts is null or p_nb_parts < 1 or p_nb_parts > 10000 then
    raise exception 'Nombre de parts invalide (1 a 10000).';
  end if;
  if p_prix_ht is null or p_prix_ht <= 0 or p_prix_ht > 100000000000 then
    raise exception 'Prix HT invalide.';
  end if;
  if p_tva_pct is null or p_tva_pct < 0 or p_tva_pct > 100 then
    raise exception 'TVA invalide (0 a 100).';
  end if;
  if coalesce(p_notes, '') <> '' and length(p_notes) > 500 then
    raise exception 'Notes trop longues (500 max).';
  end if;
  if p_options is not null and jsonb_typeof(p_options) = 'array' then
    if jsonb_array_length(p_options) > 50 then
      raise exception 'Trop d''options (50 max).';
    end if;
    for o in select value from jsonb_array_elements(p_options) loop
      v_nom := trim(coalesce(o->>'name', ''));
      v_cout := (o->>'cout')::numeric;
      v_min := (o->>'minutes')::integer;
      if v_nom = '' or length(v_nom) > 100 then raise exception 'Option : nom requis (100 max).'; end if;
      if v_cout is null or v_cout < 0 or v_cout > 1000000000 then
        raise exception 'Option : cout invalide.';
      end if;
      if v_min is null or v_min < 0 or v_min > 100000 then
        raise exception 'Option : duree invalide.';
      end if;
      v_opts := v_opts || jsonb_build_object('name', v_nom, 'cout', v_cout, 'minutes', v_min);
    end loop;
  end if;

  select k.* into c from public.cakes k where k.id = p_id for update;
  if not found then raise exception 'Devis introuvable.'; end if;
  if c.client_id <> v_client then raise exception 'Devis hors perimetre.'; end if;
  if c.statut in ('livre', 'annule') then
    raise exception 'Edition impossible apres livraison ou annulation (statut actuel : %).', c.statut;
  end if;

  v_new_ttc := round(p_prix_ht * (1 + p_tva_pct / 100), 2) + coalesce(c.frais_livraison_da, 0);
  if v_new_ttc < coalesce(c.acompte, 0) then
    raise exception 'Le nouveau total TTC (% DA) ne peut pas etre inferieur a l''acompte deja encaisse (% DA).', v_new_ttc, c.acompte;
  end if;

  update public.cakes k set
    client_nom = trim(p_client_nom),
    telephone = nullif(trim(coalesce(p_telephone, '')), ''),
    date_event = p_date_event,
    retro = jsonb_build_array(
      jsonb_build_object('date', p_date_event - 3, 'task', 'Valider le devis', 'done', c.statut <> 'devis'),
      jsonb_build_object('date', p_date_event - 1, 'task', 'Préparer structure + crémage', 'done', c.statut in ('produit', 'livre')),
      jsonb_build_object('date', p_date_event, 'task', 'Décorer + livrer', 'done', false)
    ),
    nb_parts = p_nb_parts,
    prix_ht = p_prix_ht,
    tva_pct = p_tva_pct,
    options = coalesce(nullif(v_opts, '[]'::jsonb), k.options),
    notes = nullif(trim(coalesce(p_notes, '')), '')
   where k.id = p_id;

  -- Si un OF planifié est lié et que la date change, synchroniser date_prevue
  if c.of_id is not null and p_date_event <> c.date_event then
    update public.ordres_fabrication
       set date_prevue = p_date_event
     where id = c.of_id and client_id = v_client and statut = 'planifie';
  end if;

  if to_regclass('public.journal_audit') is not null then
    insert into public.journal_audit (client_id, acteur_id, acteur_email, action, table_cible, ligne_id, details)
    values (
      v_client, v_auth, coalesce(v_email, 'inconnu'), 'EDITER_CAKE', 'cakes', p_id,
      jsonb_build_object(
        'numero', c.numero,
        'statut', c.statut,
        'avant', jsonb_build_object(
          'client_nom', c.client_nom,
          'date_event', c.date_event,
          'nb_parts', c.nb_parts,
          'prix_ht', c.prix_ht,
          'tva_pct', c.tva_pct,
          'notes', c.notes
        ),
        'apres', jsonb_build_object(
          'client_nom', trim(p_client_nom),
          'date_event', p_date_event,
          'nb_parts', p_nb_parts,
          'prix_ht', p_prix_ht,
          'tva_pct', p_tva_pct,
          'notes', nullif(trim(coalesce(p_notes, '')), '')
        )
      )
    );
  end if;

  return jsonb_build_object(
    'cake_id', p_id,
    'numero', c.numero,
    'statut', c.statut,
    'prix_ht', p_prix_ht,
    'tva_pct', p_tva_pct,
    'ttc', v_new_ttc
  );
end
$fn$;
revoke all on function public.editer_cake(uuid, text, text, date, int, numeric, numeric, text, jsonb) from public, anon;
grant execute on function public.editer_cake(uuid, text, text, date, int, numeric, numeric, text, jsonb) to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 7. LOT A — Vitrine : retourner explicitement code_suivi (conserve sécurité M59)
-- ---------------------------------------------------------------------------
create or replace function public.patisgest_demander_commande(
  p_sous_domaine text,
  p_cle_recette text,
  p_client_nom text,
  p_telephone text,
  p_date_event date,
  p_nb_parts integer,
  p_note text,
  p_cle_navigateur text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $fn$
declare
  v_site record;
  v_client uuid;
  v_famille text;
  v_cle text;
  v_numero text;
  v_id uuid;
  v_code_suivi text;
  v_existant record;
  v_flux int;
  v_today date := (now() at time zone 'Africa/Algiers')::date;
begin
  select s.id, s.client_id, s.nom, s.subdomain
    into v_site
    from public.sites s
   where lower(s.subdomain) = lower(trim(coalesce(p_sous_domaine, '')))
     and s.publication = 'publiee'
   limit 1;
  if v_site.id is null then
    raise exception 'Vitrine introuvable ou non publiée.';
  end if;
  v_client := v_site.client_id;

  v_cle := public.patisgest_cle_nom(p_cle_recette);
  if v_cle is null then
    raise exception 'Recette invalide.';
  end if;
  select v.nom into v_famille
    from public.vitrine_catalogue v
   where lower(v.subdomain) = lower(v_site.subdomain)
     and v.cle_nom = v_cle
   limit 1;
  if v_famille is null then
    raise exception 'Cette recette n''est pas proposée par cette vitrine.';
  end if;

  if p_client_nom is null or length(trim(p_client_nom)) < 2
     or length(trim(p_client_nom)) > 100 then
    raise exception 'Votre nom est requis (2 à 100 caractères).';
  end if;
  if p_telephone is null or length(regexp_replace(p_telephone, '[^0-9]', '', 'g')) < 6
     or length(p_telephone) > 40 then
    raise exception 'Un numéro de téléphone joignable est requis.';
  end if;
  if p_date_event is null or p_date_event < v_today then
    raise exception 'La date souhaitée doit être aujourd''hui ou plus tard.';
  end if;
  if p_date_event > v_today + 365 then
    raise exception 'Les commandes se prennent au plus un an à l''avance.';
  end if;
  if p_nb_parts is null or p_nb_parts < 1 or p_nb_parts > 10000 then
    raise exception 'Nombre de parts invalide (1 à 10000).';
  end if;
  if p_note is not null and length(p_note) > 500 then
    raise exception 'Précisions trop longues (500 caractères maximum).';
  end if;

  v_cle := nullif(trim(coalesce(p_cle_navigateur, '')), '');
  if v_cle is null or length(v_cle) < 8 or length(v_cle) > 64 then
    raise exception 'Référence de demande invalide.';
  end if;

  select k.id, k.numero, k.code_suivi into v_existant
    from public.cakes k
   where k.client_id = v_client
     and k.cle_vitrine = v_cle
   limit 1;
  if v_existant.id is not null then
    return jsonb_build_object(
      'id', v_existant.id,
      'numero', v_existant.numero,
      'code_suivi', v_existant.code_suivi,
      'deja_enregistree', true
    );
  end if;

  select count(*) into v_flux
    from public.cakes k
   where k.client_id = v_client
     and k.origine = 'vitrine'
     and k.created_at > now() - interval '1 hour';
  if v_flux >= 300 then
    raise exception 'Trop de demandes en peu de temps. Merci de réessayer plus tard ou d''appeler la boutique.';
  end if;

  v_numero := 'VIT-' || upper(substr(md5(gen_random_uuid()::text), 1, 8));

  insert into public.cakes (
    client_id, numero, client_nom, telephone, date_event, nb_parts,
    options, prix_ht, acompte, statut, cgv, notes, retro, paiements,
    site_id, origine, cle_vitrine, statut_note
  ) values (
    v_client, v_numero, trim(p_client_nom), trim(p_telephone), p_date_event, p_nb_parts,
    jsonb_build_array(jsonb_build_object('name', v_famille, 'cout', 0, 'minutes', 0)),
    0, 0, 'demande', false,
    nullif(trim(coalesce(p_note, '')), ''),
    '[]'::jsonb, '[]'::jsonb,
    v_site.id, 'vitrine', v_cle,
    'Demande déposée depuis la vitrine en ligne.'
  )
  returning id, code_suivi into v_id, v_code_suivi;

  return jsonb_build_object(
    'id', v_id,
    'numero', v_numero,
    'code_suivi', v_code_suivi,
    'deja_enregistree', false
  );
end
$fn$;
revoke all on function public.patisgest_demander_commande(text, text, text, text, date, integer, text, text)
  from public, anon, authenticated;
grant execute on function public.patisgest_demander_commande(text, text, text, text, date, integer, text, text)
  to service_role;

-- ---------------------------------------------------------------------------
-- 8. LOT A — Synthèse journalière canonique enrichie des encaissements gâteaux
--    (J1 = acompte seul, J5 = solde seul -> ZÉRO double comptage)
-- ---------------------------------------------------------------------------
create or replace function public.patisgest_synthese_jour_caisse(
  p_client uuid,
  p_site_id uuid,
  p_date date,
  p_fond_initial numeric default 0,
  p_inclure_timbre boolean default null
)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $fn$
declare
  v_fond numeric := round(greatest(0::numeric, coalesce(p_fond_initial, 0::numeric)), 2);
  v_inclure_timbre boolean;
  v_ventes_brut numeric := 0;
  v_ventes_especes numeric := 0;
  v_ventes_carte numeric := 0;
  v_ventes_mobile numeric := 0;
  v_ventes_cheque numeric := 0;
  v_ventes_credit numeric := 0;
  v_timbre_fiscal numeric := 0;
  v_tickets int := 0;
  v_avoirs_ttc numeric := 0;
  v_avoirs_especes numeric := 0;
  v_credits_especes numeric := 0;
  v_cakes_acomptes_especes numeric := 0;
  v_cakes_soldes_especes numeric := 0;
  v_cakes_especes numeric := 0;
  v_cakes_carte numeric := 0;
  v_cakes_mobile numeric := 0;
  v_cakes_cheque numeric := 0;
  v_cakes_remb_especes numeric := 0;
  v_cakes_encaissements_ttc numeric := 0;
  v_sorties_marche numeric := 0;
  v_sorties_avances numeric := 0;
  v_sorties_patron numeric := 0;
  v_sorties_total numeric := 0;
  v_avances_sal numeric := 0;
  v_ca_net numeric := 0;
  v_especes_hors_timbre numeric := 0;
  v_especes_attendues numeric := 0;
  v_attendu_tiroir_hors_timbre numeric := 0;
  v_attendu_tiroir numeric := 0;
begin
  if p_inclure_timbre is not null then
    v_inclure_timbre := p_inclure_timbre;
  else
    select coalesce(c.encaisser_timbre_fiscal, true)
      into v_inclure_timbre
      from public.clients c
     where c.id = p_client;
    v_inclure_timbre := coalesce(v_inclure_timbre, true);
  end if;

  select
    count(*)::int,
    coalesce(sum(coalesce(v.total_ttc, 0)), 0),
    coalesce(sum(public.patisgest_part_mode_vente(v.total_ttc, v.mode_paiement, v.vente_a_credit, v.paiements_detail, 'especes')), 0),
    coalesce(sum(public.patisgest_part_mode_vente(v.total_ttc, v.mode_paiement, v.vente_a_credit, v.paiements_detail, 'carte')), 0),
    coalesce(sum(public.patisgest_part_mode_vente(v.total_ttc, v.mode_paiement, v.vente_a_credit, v.paiements_detail, 'mobile')), 0),
    coalesce(sum(public.patisgest_part_mode_vente(v.total_ttc, v.mode_paiement, v.vente_a_credit, v.paiements_detail, 'cheque_virement')), 0),
    coalesce(sum(public.patisgest_part_mode_vente(v.total_ttc, v.mode_paiement, v.vente_a_credit, v.paiements_detail, 'credit')), 0),
    coalesce(sum(coalesce(v.timbre_fiscal_da, 0)), 0)
  into
    v_tickets, v_ventes_brut, v_ventes_especes, v_ventes_carte,
    v_ventes_mobile, v_ventes_cheque, v_ventes_credit, v_timbre_fiscal
  from public.ventes v
  where v.client_id = p_client
    and (p_site_id is null or v.site_id = p_site_id)
    and v.date_vente = p_date;

  select coalesce(sum(coalesce(a.total_ttc, 0)), 0)
    into v_avoirs_ttc
    from public.avoirs a
   where a.client_id = p_client
     and (p_site_id is null or a.site_id = p_site_id)
     and a.mode <> 'echange'
     and (a.cree_le at time zone 'Africa/Algiers')::date = p_date;

  v_avoirs_especes := public.patisgest_avoirs_especes_jour(p_client, p_site_id, p_date);

  select coalesce(sum(coalesce((r->>'montant_da')::numeric, 0)), 0)
    into v_credits_especes
    from public.credits_clients cc
    cross join lateral jsonb_array_elements(
      case when jsonb_typeof(cc.reglements) = 'array' then cc.reglements else '[]'::jsonb end
    ) r
   where cc.client_id = p_client
     and coalesce(r->>'mode', '') = 'especes'
     and (p_site_id is null or r->>'site_id' = p_site_id::text)
     and nullif(r->>'at', '') is not null
     and ((r->>'at')::timestamptz at time zone 'Africa/Algiers')::date = p_date;

  -- ML-17 : encaissements & remboursements gâteaux filtrés par date exacte du mouvement
  -- (acompte à J1 compté UNIQUEMENT à J1, solde à J5 compté UNIQUEMENT à J5 -> zéro double comptage)
  with cake_pays as (
    select
      coalesce((p->>'montant')::numeric, 0) as montant,
      lower(coalesce(p->>'type', 'acompte')) as ptype,
      case
        when lower(coalesce(p->>'mode', 'especes')) in ('especes', 'espèces', 'espece', 'cash', 'liquide', '') then 'especes'
        when lower(coalesce(p->>'mode', '')) in ('mobile', 'baridimob', 'baridi_mob', 'ccp') then 'mobile'
        when lower(coalesce(p->>'mode', '')) in ('carte', 'cb', 'cib', 'edahabia', 'tpe') then 'carte'
        when lower(coalesce(p->>'mode', '')) in ('cheque', 'virement', 'cheque_virement') then 'cheque_virement'
        else 'especes'
      end as pmode,
      coalesce(
        case when coalesce(p->>'site_id', '') ~* '^[0-9a-f-]{36}$' then (p->>'site_id')::uuid else null end,
        k.site_id
      ) as pay_site_id,
      case
        when coalesce(p->>'date_dz', '') ~ '^\d{4}-\d{2}-\d{2}$' then (p->>'date_dz')::date
        when nullif(p->>'at', '') is not null then ((p->>'at')::timestamptz at time zone 'Africa/Algiers')::date
        else null
      end as pay_date
    from public.cakes k
    cross join lateral jsonb_array_elements(
      case when jsonb_typeof(k.paiements) = 'array' then k.paiements else '[]'::jsonb end
    ) p
    where k.client_id = p_client
  )
  select
    coalesce(sum(case when montant > 0 and ptype = 'acompte' and pmode = 'especes' then montant else 0 end), 0),
    coalesce(sum(case when montant > 0 and ptype <> 'acompte' and pmode = 'especes' then montant else 0 end), 0),
    coalesce(sum(case when montant > 0 and pmode = 'especes' then montant else 0 end), 0),
    coalesce(sum(case when montant > 0 and pmode = 'carte' then montant else 0 end), 0),
    coalesce(sum(case when montant > 0 and pmode = 'mobile' then montant else 0 end), 0),
    coalesce(sum(case when montant > 0 and pmode = 'cheque_virement' then montant else 0 end), 0),
    coalesce(sum(case when montant < 0 and pmode = 'especes' then abs(montant) else 0 end), 0),
    coalesce(sum(montant), 0)
  into
    v_cakes_acomptes_especes,
    v_cakes_soldes_especes,
    v_cakes_especes,
    v_cakes_carte,
    v_cakes_mobile,
    v_cakes_cheque,
    v_cakes_remb_especes,
    v_cakes_encaissements_ttc
  from cake_pays
  where pay_date = p_date
    and (p_site_id is null or pay_site_id = p_site_id or pay_site_id is null);

  if to_regclass('public.sorties_tiroir') is not null then
    select
      coalesce(sum(case when s.categorie = 'achat_marche' then s.montant_da else 0 end), 0),
      coalesce(sum(case when s.categorie = 'avance_ouvrier' then s.montant_da else 0 end), 0),
      coalesce(sum(case when s.categorie = 'retrait_patron' then s.montant_da else 0 end), 0),
      coalesce(sum(s.montant_da), 0)
    into v_sorties_marche, v_sorties_avances, v_sorties_patron, v_sorties_total
    from public.sorties_tiroir s
    where s.client_id = p_client
      and (p_site_id is null or s.site_id = p_site_id::text)
      and s.date_sortie = p_date;
  end if;

  if to_regclass('public.pointages_avances') is not null then
    select coalesce(sum(pa.avance_da), 0)
      into v_avances_sal
      from public.pointages_avances pa
     where pa.client_id = p_client
       and (p_site_id is null or pa.site_id = p_site_id)
       and pa.date_pointage = p_date
       and pa.pris_au_tiroir;
  end if;

  v_ca_net := round(v_ventes_brut - v_avoirs_ttc + v_cakes_encaissements_ttc, 2);
  v_especes_hors_timbre := round(
    v_ventes_especes
    - v_avoirs_especes
    + v_credits_especes
    + v_cakes_especes
    - v_cakes_remb_especes
    - v_sorties_total
    - v_avances_sal,
    2
  );
  v_especes_attendues := round(
    v_especes_hors_timbre + (case when v_inclure_timbre then v_timbre_fiscal else 0::numeric end),
    2
  );
  v_attendu_tiroir_hors_timbre := round(v_fond + v_especes_hors_timbre, 2);
  v_attendu_tiroir := round(v_fond + v_especes_attendues, 2);

  return jsonb_build_object(
    'date', p_date,
    'site_id', p_site_id,
    'fond_ouverture', v_fond,
    'tickets_count', v_tickets,
    'ventes_brut_ttc_da', round(v_ventes_brut, 2),
    'avoirs_ttc_da', round(v_avoirs_ttc, 2),
    'cakes_acomptes_especes_da', round(v_cakes_acomptes_especes, 2),
    'cakes_soldes_especes_da', round(v_cakes_soldes_especes, 2),
    'cakes_encaissements_especes_da', round(v_cakes_especes, 2),
    'cakes_encaissements_carte_da', round(v_cakes_carte, 2),
    'cakes_encaissements_mobile_da', round(v_cakes_mobile, 2),
    'cakes_encaissements_cheque_da', round(v_cakes_cheque, 2),
    'cakes_remboursements_especes_da', round(v_cakes_remb_especes, 2),
    'cakes_encaissements_ttc_da', round(v_cakes_encaissements_ttc, 2),
    'ca_net_ttc_da', v_ca_net,
    'ventes_especes_da', round(v_ventes_especes, 2),
    'ventes_carte_da', round(v_ventes_carte, 2),
    'ventes_mobile_da', round(v_ventes_mobile, 2),
    'ventes_cheque_virement_da', round(v_ventes_cheque, 2),
    'ventes_credit_da', round(v_ventes_credit, 2),
    'timbre_fiscal_da', round(v_timbre_fiscal, 2),
    'inclure_timbre', v_inclure_timbre,
    'reglements_credits_especes_da', round(v_credits_especes, 2),
    'avoirs_especes_da', round(v_avoirs_especes, 2),
    'sorties_marche_da', round(v_sorties_marche, 2),
    'sorties_avances_da', round(v_sorties_avances, 2),
    'sorties_patron_da', round(v_sorties_patron, 2),
    'sorties_tiroir_da', round(v_sorties_total, 2),
    'avances_salariales_da', round(v_avances_sal, 2),
    'especes_attendues_hors_timbre_da', v_especes_hors_timbre,
    'especes_attendues', v_especes_attendues,
    'attendu_tiroir_hors_timbre_da', v_attendu_tiroir_hors_timbre,
    'attendu_tiroir_da', v_attendu_tiroir
  );
end
$fn$;
revoke all on function public.patisgest_synthese_jour_caisse(uuid, uuid, date, numeric, boolean) from public, anon, authenticated;

-- Propager les champs gâteaux dans valider_tiroir_jour et suite_cloture_avances
create or replace function public.valider_tiroir_jour(
  p_date date,
  p_site_id uuid,
  p_fond_initial numeric,
  p_especes_comptees numeric,
  p_attendu numeric default 0,
  p_note text default ''
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $fn$
declare
  v_auth uuid := auth.uid();
  v_client uuid;
  v_role text;
  v_site_client uuid;
  v_existing int;
  v_revision int;
  v_syn jsonb;
  v_attendu_effectif numeric := 0;
  v_bilan jsonb;
  v_id uuid;
  v_today date := (now() at time zone 'Africa/Algiers')::date;
begin
  if v_auth is null then raise exception 'Non authentifie.'; end if;
  select u.client_id, u.role::text into v_client, v_role
    from public.utilisateurs u where u.auth_user_id = v_auth limit 1;
  if v_client is null then raise exception 'Compte introuvable.'; end if;
  if v_role not in ('proprietaire', 'vendeur') then
    raise exception 'Comptage tiroir reserve au comptoir.' using errcode = '42501';
  end if;
  if not coalesce((public.patisgest_verifier_acces_equipe()->>'autorise')::boolean, false) then
    raise exception 'Acces equipe suspendu.' using errcode = '42501';
  end if;
  perform public.patisgest_exiger_modules(array['cloture']);

  if p_date is null or p_date > v_today then raise exception 'Date invalide.'; end if;
  if p_site_id is null then raise exception 'Site obligatoire.'; end if;
  if p_fond_initial is null or p_fond_initial < 0 then raise exception 'Fond initial invalide.'; end if;
  if p_especes_comptees is null or p_especes_comptees < 0 then raise exception 'Montant compte invalide.'; end if;

  select s.client_id into v_site_client from public.sites s where s.id = p_site_id;
  if v_site_client is distinct from v_client then raise exception 'Site hors perimetre.'; end if;
  if not public.patisgest_site_autorise(p_site_id) then
    raise exception 'Site non autorise.' using errcode = '42501';
  end if;

  perform pg_advisory_xact_lock(
    hashtextextended(v_client::text || ':tiroir:' || p_site_id::text || ':' || p_date::text, 0)
  );

  v_syn := public.patisgest_synthese_jour_caisse(v_client, p_site_id, p_date, p_fond_initial, null);
  v_attendu_effectif := (v_syn->>'especes_attendues')::numeric;

  select coalesce(max(c.revision), 0) into v_existing
    from public.clotures c
   where c.client_id = v_client and c.site_id = p_site_id and c.date_cloture = p_date;
  v_revision := v_existing + 1;

  v_bilan := jsonb_build_object(
    'fond_ouverture', round(p_fond_initial::numeric, 2),
    'ventes_brut_ttc_da', (v_syn->>'ventes_brut_ttc_da')::numeric,
    'avoirs_ttc_da', (v_syn->>'avoirs_ttc_da')::numeric,
    'cakes_encaissements_especes_da', (v_syn->>'cakes_encaissements_especes_da')::numeric,
    'cakes_remboursements_especes_da', (v_syn->>'cakes_remboursements_especes_da')::numeric,
    'cakes_encaissements_ttc_da', (v_syn->>'cakes_encaissements_ttc_da')::numeric,
    'ca_net_ttc_da', (v_syn->>'ca_net_ttc_da')::numeric,
    'ventes_especes_da', (v_syn->>'ventes_especes_da')::numeric,
    'ventes_carte_da', (v_syn->>'ventes_carte_da')::numeric,
    'ventes_mobile_da', (v_syn->>'ventes_mobile_da')::numeric,
    'ventes_cheque_virement_da', (v_syn->>'ventes_cheque_virement_da')::numeric,
    'ventes_credit_da', (v_syn->>'ventes_credit_da')::numeric,
    'timbre_fiscal_da', (v_syn->>'timbre_fiscal_da')::numeric,
    'avoirs_especes_da', (v_syn->>'avoirs_especes_da')::numeric,
    'remboursements_especes_da', (v_syn->>'avoirs_especes_da')::numeric,
    'reglements_credits_especes_da', (v_syn->>'reglements_credits_especes_da')::numeric,
    'sorties_tiroir_da', (v_syn->>'sorties_tiroir_da')::numeric,
    'especes_attendues_hors_timbre_da', (v_syn->>'especes_attendues_hors_timbre_da')::numeric,
    'especes_attendues', v_attendu_effectif,
    'attendu_tiroir_hors_timbre_da', (v_syn->>'attendu_tiroir_hors_timbre_da')::numeric,
    'attendu_tiroir_da', (v_syn->>'attendu_tiroir_da')::numeric,
    'especes_comptees', round(p_especes_comptees::numeric, 2),
    'ecart', round((p_especes_comptees - (p_fond_initial + v_attendu_effectif))::numeric, 2),
    'note', left(trim(coalesce(p_note, '')), 250),
    'avances_salariales_da', public.avances_tiroir_jour(p_site_id, p_date),
    'source', case when v_role = 'vendeur' then 'vendeur_aveugle' else 'cloture_patron' end,
    'valide_at', now()
  );

  insert into public.clotures (client_id, date_cloture, site_id, revision, lignes, caisse_bilan)
  values (v_client, p_date, p_site_id, v_revision, '[]'::jsonb, v_bilan)
  returning id into v_id;

  if v_role = 'vendeur' then
    return jsonb_build_object('id', v_id, 'revision', v_revision, 'blind', true);
  end if;
  return jsonb_build_object('id', v_id, 'revision', v_revision, 'caisse_bilan', v_bilan);
end
$fn$;
revoke all on function public.valider_tiroir_jour(date, uuid, numeric, numeric, numeric, text) from public, anon, authenticated;
grant execute on function public.valider_tiroir_jour(date, uuid, numeric, numeric, numeric, text) to authenticated, service_role;

create or replace function public.suite_cloture_avances()
returns trigger
language plpgsql
security definer
set search_path = ''
as $fn$
declare
  v_fond numeric := 0;
  v_counted numeric := 0;
  v_syn jsonb;
  v_sorties_tiroir numeric := 0;
  v_manual_sorties numeric := 0;
  v_expected numeric := 0;
begin
  if new.caisse_bilan is null then return new; end if;
  if public.patisgest_en_restauration(new.client_id) then
    return new;
  end if;
  perform pg_advisory_xact_lock(
    hashtextextended(new.client_id::text || ':tiroir:' || new.site_id::text || ':' || new.date_cloture::text, 0)
  );

  v_fond := public.suite_num(coalesce(new.caisse_bilan->'fondInitial', new.caisse_bilan->'fond_ouverture', '0'));
  v_syn := public.patisgest_synthese_jour_caisse(new.client_id, new.site_id, new.date_cloture, v_fond, null);
  v_sorties_tiroir := (v_syn->>'sorties_tiroir_da')::numeric;
  v_manual_sorties := case
    when v_sorties_tiroir > 0 then 0::numeric
    else public.suite_num(coalesce(new.caisse_bilan->'sortiesEspeces', '0'::jsonb))
  end;
  v_expected := round((v_syn->>'especes_attendues')::numeric - v_manual_sorties, 2);

  new.caisse_bilan := new.caisse_bilan || jsonb_build_object(
    'ventes_brut_ttc_da', (v_syn->>'ventes_brut_ttc_da')::numeric,
    'avoirs_ttc_da', (v_syn->>'avoirs_ttc_da')::numeric,
    'cakes_encaissements_especes_da', (v_syn->>'cakes_encaissements_especes_da')::numeric,
    'cakes_remboursements_especes_da', (v_syn->>'cakes_remboursements_especes_da')::numeric,
    'cakes_encaissements_ttc_da', (v_syn->>'cakes_encaissements_ttc_da')::numeric,
    'ca_net_ttc_da', (v_syn->>'ca_net_ttc_da')::numeric,
    'ventes_especes_da', (v_syn->>'ventes_especes_da')::numeric,
    'ventes_carte_da', (v_syn->>'ventes_carte_da')::numeric,
    'ventes_mobile_da', (v_syn->>'ventes_mobile_da')::numeric,
    'ventes_cheque_virement_da', (v_syn->>'ventes_cheque_virement_da')::numeric,
    'ventes_credit_da', (v_syn->>'ventes_credit_da')::numeric,
    'timbre_fiscal_da', (v_syn->>'timbre_fiscal_da')::numeric,
    'avances_salariales_da', (v_syn->>'avances_salariales_da')::numeric,
    'sorties_tiroir_da', v_sorties_tiroir,
    'reglements_credits_especes_da', (v_syn->>'reglements_credits_especes_da')::numeric,
    'avoirs_especes_da', (v_syn->>'avoirs_especes_da')::numeric,
    'remboursements_especes_da', (v_syn->>'avoirs_especes_da')::numeric,
    'especes_attendues_hors_timbre_da', round((v_syn->>'especes_attendues_hors_timbre_da')::numeric - v_manual_sorties, 2),
    'attendu_tiroir_hors_timbre_da', round((v_syn->>'attendu_tiroir_hors_timbre_da')::numeric - v_manual_sorties, 2),
    'attendu_tiroir_da', round(v_fond + v_expected, 2)
  );

  if new.caisse_bilan ? 'especesComptees' then
    v_counted := public.suite_num(new.caisse_bilan->'especesComptees');
    new.caisse_bilan := new.caisse_bilan || jsonb_build_object(
      'fond_ouverture', v_fond,
      'sortiesEspeces', case when v_sorties_tiroir > 0 then v_sorties_tiroir else v_manual_sorties end,
      'especes_comptees', v_counted,
      'especes_attendues', v_expected,
      'ecart', round(v_counted - (v_fond + v_expected), 2)
    );
  end if;
  return new;
end
$fn$;
revoke all on function public.suite_cloture_avances() from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 9. LOT B — ML-06 : maj_prix_achat_matiere NE RÉÉCRIT PLUS les lots historiques !
--    + ML-04 : support fournisseur_id dans historique_prix
-- ---------------------------------------------------------------------------
drop function if exists public.maj_prix_achat_matiere(uuid, numeric);

create or replace function public.maj_prix_achat_matiere(
  p_article_id uuid,
  p_nouveau_pu numeric,
  p_fournisseur_id uuid default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $fn$
declare
  v_auth uuid := auth.uid();
  v_client uuid;
  v_role text;
  v_pu numeric := round(coalesce(p_nouveau_pu, 0), 4);
  v_today date := (now() at time zone 'Africa/Algiers')::date;
  v_art record;
begin
  if v_auth is null then raise exception 'Non authentifie.' using errcode = '42501'; end if;
  select u.client_id, u.role::text into v_client, v_role
    from public.utilisateurs u where u.auth_user_id = v_auth limit 1;
  if v_client is null or v_role <> 'proprietaire' then
    raise exception 'Reserve au proprietaire.' using errcode = '42501';
  end if;
  if p_article_id is null or v_pu <= 0 or v_pu > 100000000 then
    raise exception 'Article ou prix d''achat invalide.' using errcode = 'P0001';
  end if;

  select a.id, a.nom, a.unite into v_art
    from public.articles a
   where a.id = p_article_id and a.client_id = v_client;
  if v_art.id is null then
    raise exception 'Article hors perimetre.' using errcode = '42501';
  end if;

  if p_fournisseur_id is not null and not exists (
    select 1 from public.fournisseurs f where f.id = p_fournisseur_id and f.client_id = v_client
  ) then
    raise exception 'Fournisseur hors perimetre.' using errcode = '42501';
  end if;

  -- ML-06 : on NE modifie JAMAIS lots.pu des lots déjà en stock (FEFO comptable préservé).
  -- On met à jour uniquement le prix de référence pour les réceptions futures et la mercuriale.
  update public.articles
     set dernier_pu_achat = v_pu
   where id = p_article_id and client_id = v_client;

  insert into public.historique_prix (client_id, article_id, fournisseur_id, date_prix, pu)
  values (v_client, p_article_id, p_fournisseur_id, v_today, v_pu);

  return jsonb_build_object(
    'article_id', p_article_id,
    'nom', v_art.nom,
    'unite', v_art.unite,
    'pu', v_pu,
    'fournisseur_id', p_fournisseur_id,
    'lots_mis_a_jour', 0,
    'lots_historiques_preserves', true
  );
end
$fn$;
revoke all on function public.maj_prix_achat_matiere(uuid, numeric, uuid) from public, anon, authenticated;
grant execute on function public.maj_prix_achat_matiere(uuid, numeric, uuid) to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 10. LOT B — ML-07 & ML-04 : receptionner_lot hérite du dernier pu > 0 pour le
--     rôle 'labo' (prix_a_valider = true, zéro fuite prix) et alimente historique_prix
-- ---------------------------------------------------------------------------
create or replace function public.receptionner_lot(
  p_article_id uuid,
  p_site_id uuid,
  p_numero text,
  p_qte numeric,
  p_pu numeric,
  p_dlc date default null,
  p_fournisseur_id uuid default null,
  p_ref text default null
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $fn$
declare
  v_auth uuid := auth.uid();
  v_client uuid;
  v_role text;
  v_lot uuid;
  v_numero text := trim(coalesce(p_numero, ''));
  v_today date := (now() at time zone 'Africa/Algiers')::date;
  v_qte numeric := round(coalesce(p_qte, 0), 6);
  v_effective_pu numeric := 0;
  v_prix_a_valider boolean := false;
begin
  if v_auth is null then raise exception 'Non authentifié.'; end if;
  select u.client_id, u.role::text into v_client, v_role
    from public.utilisateurs u where u.auth_user_id = v_auth limit 1;
  if v_client is null then raise exception 'Compte introuvable.'; end if;
  if v_role not in ('proprietaire', 'labo') then
    raise exception 'Role non autorise a receptionner.';
  end if;

  if p_article_id is null or p_site_id is null then
    raise exception 'Article et site sont obligatoires.';
  end if;
  if length(v_numero) < 1 or length(v_numero) > 80 then
    raise exception 'Numéro de lot invalide (1 à 80 caractères).';
  end if;
  if p_qte is null or v_qte <= 0 or v_qte > 100000000 then
    raise exception 'Quantité invalide.';
  end if;
  if p_pu is null or p_pu < 0 or p_pu > 100000000 then
    raise exception 'Prix unitaire invalide.';
  end if;
  if p_ref is not null and length(trim(p_ref)) > 80 then
    raise exception 'Référence trop longue.';
  end if;

  if not exists (select 1 from public.articles a where a.id = p_article_id and a.client_id = v_client) then
    raise exception 'Article introuvable ou hors perimetre.';
  end if;
  if not exists (select 1 from public.sites s where s.id = p_site_id and s.client_id = v_client) then
    raise exception 'Site introuvable ou hors perimetre.';
  end if;
  if p_fournisseur_id is not null and not exists (
    select 1 from public.fournisseurs f where f.id = p_fournisseur_id and f.client_id = v_client
  ) then
    raise exception 'Fournisseur introuvable ou hors perimetre.';
  end if;

  -- ML-07 : le rôle labo n'a jamais accès au prix d'achat ; côté serveur SECURITY DEFINER,
  -- on hérite automatiquement du dernier pu > 0 connu et on marque le lot prix_a_valider = true.
  if v_role = 'labo' then
    v_effective_pu := round(public.patisgest_dernier_pu_connu(v_client, p_article_id, p_fournisseur_id), 4);
    v_prix_a_valider := true;
  else
    v_effective_pu := round(p_pu, 4);
    v_prix_a_valider := false;
  end if;

  insert into public.lots (
    client_id, article_id, site_id, fournisseur_id, numero, qte_init, qte_rest,
    pu, prix_a_valider, dlc, date_reception, ref
  ) values (
    v_client, p_article_id, p_site_id, p_fournisseur_id, v_numero, v_qte, v_qte,
    v_effective_pu, v_prix_a_valider, p_dlc, v_today, nullif(trim(coalesce(p_ref, '')), '')
  )
  returning id into v_lot;

  insert into public.mouvements (client_id, article_id, lot_id, site_id, type, qte, pu, ref, motif, date_mvt)
  values (v_client, p_article_id, v_lot, p_site_id, 'reception', v_qte, v_effective_pu, v_numero, 'Réception', v_today);

  if v_role = 'proprietaire' and v_effective_pu > 0 then
    update public.articles
       set dernier_pu_achat = v_effective_pu
     where id = p_article_id and client_id = v_client;

    insert into public.historique_prix (client_id, article_id, fournisseur_id, date_prix, pu)
    values (v_client, p_article_id, p_fournisseur_id, v_today, v_effective_pu);
  end if;

  return v_lot;
end
$fn$;
revoke all on function public.receptionner_lot(uuid, uuid, text, numeric, numeric, date, uuid, text) from public, anon, authenticated;
grant execute on function public.receptionner_lot(uuid, uuid, text, numeric, numeric, date, uuid, text) to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 11. LOT B — auto_stocker_document : 6 décimales quantité + propagation fournisseur_id
-- ---------------------------------------------------------------------------
create or replace function public.auto_stocker_document(
  p_site_id uuid,
  p_lignes jsonb,
  p_fournisseur_id uuid default null,
  p_base_ref text default 'BL-AUTO',
  p_source text default 'OCR local',
  p_dlc date default null,
  p_operation_id uuid default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $fn$
declare
  v_auth uuid := auth.uid();
  v_client uuid := public.patisgest_mon_client();
  v_role text := public.patisgest_mon_role();
  v_existing jsonb;
  v_base_ref text := left(coalesce(nullif(btrim(p_base_ref), ''), 'BL-AUTO'), 60);
  v_source text := left(coalesce(nullif(btrim(p_source), ''), 'OCR local'), 24);
  v_fourn_id uuid := p_fournisseur_id;
  v_item jsonb;
  v_idx int := 0;
  v_desig text;
  v_qty numeric;
  v_pu numeric;
  v_storage_unit text;
  v_should_create boolean;
  v_matched_id uuid;
  v_art_id uuid;
  v_code text;
  v_seuil numeric;
  v_numero text;
  v_ref_text text;
  v_lot_id uuid;
  v_ok_count int := 0;
  v_created_count int := 0;
  v_out jsonb;
begin
  if v_auth is null or v_client is null then raise exception 'Non authentifie.' using errcode = '42501'; end if;
  if v_role not in ('proprietaire', 'labo') then raise exception 'Role non autorise.' using errcode = '42501'; end if;
  if not coalesce((public.patisgest_verifier_acces_equipe()->>'autorise')::boolean, false) then
    raise exception 'Acces equipe suspendu.' using errcode = '42501';
  end if;
  perform public.patisgest_exiger_modules(array['stocks']);
  if p_site_id is null or not public.patisgest_site_autorise(p_site_id) then
    raise exception 'Site non autorise.' using errcode = '42501';
  end if;
  if p_lignes is null or jsonb_typeof(p_lignes) <> 'array'
     or jsonb_array_length(p_lignes) < 1 or jsonb_array_length(p_lignes) > 60 then
    raise exception 'Liste de produits invalide (1 a 60 lignes).' using errcode = 'P0001';
  end if;
  if v_fourn_id is not null and not exists (
    select 1 from public.fournisseurs f where f.id = v_fourn_id and f.client_id = v_client
  ) then
    raise exception 'Fournisseur hors perimetre.' using errcode = '42501';
  end if;

  if p_operation_id is not null then
    select o.resultat into v_existing
      from public.offline_operations o
     where o.client_id = v_client and o.id = p_operation_id
     limit 1;
    if v_existing is not null then
      return v_existing || jsonb_build_object('duplicate', true);
    end if;
  end if;

  for v_item in select value from jsonb_array_elements(p_lignes) loop
    v_idx := v_idx + 1;
    v_desig := left(btrim(coalesce(v_item->>'designation', '')), 120);
    -- ML-02 : conserver 6 décimales utiles (ex: 0,04 g safran -> 0.00004 kg)
    v_qty := round(coalesce((v_item->>'quantity')::numeric, 0), 6);
    v_storage_unit := left(coalesce(nullif(btrim(v_item->>'storageUnit'), ''), nullif(btrim(v_item->>'unit'), ''), 'kg'), 20);
    v_should_create := coalesce((v_item->>'shouldCreateArticle')::boolean, false);
    v_matched_id := case
      when coalesce(v_item->>'matchedArticleId', '') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
      then (v_item->>'matchedArticleId')::uuid else null
    end;
    v_pu := case when v_role = 'proprietaire' then greatest(0, round(coalesce((v_item->>'unitPriceDa')::numeric, 0), 4)) else 0 end;

    if length(v_desig) = 0 or v_qty <= 0 or v_qty > 10000000 then
      raise exception 'Ligne % invalide (designation ou quantite).', v_idx using errcode = 'P0001';
    end if;

    v_art_id := null;
    if not v_should_create and v_matched_id is not null then
      select a.id into v_art_id from public.articles a where a.id = v_matched_id and a.client_id = v_client;
    end if;
    if v_art_id is null then
      select a.id into v_art_id from public.articles a
       where a.client_id = v_client and lower(btrim(a.nom)) = lower(v_desig) limit 1;
    end if;
    if v_art_id is null then
      v_seuil := case when v_storage_unit in ('kg', 'L') then 5 else 10 end;
      v_code := 'MAT-' || upper(substr(md5(v_client::text || v_desig || clock_timestamp()::text || v_idx::text), 1, 8));
      insert into public.articles (client_id, code, nom, niveau, unite, seuil, pv_ht, tva, allergenes, traces)
      values (v_client, v_code, v_desig, 'matiere', v_storage_unit, v_seuil, 0, case when v_role = 'proprietaire' then 9 else 0 end, '{}'::text[], '{}'::text[])
      returning id into v_art_id;
      v_created_count := v_created_count + 1;
    end if;

    v_numero := left(v_base_ref || '-' || v_idx::text || '-' || upper(substr(md5(clock_timestamp()::text || v_idx::text || random()::text), 1, 4)), 80);
    v_ref_text := left(btrim(v_source || ' ' || v_base_ref), 80);
    v_lot_id := public.receptionner_lot(v_art_id, p_site_id, v_numero, v_qty, v_pu, p_dlc, v_fourn_id, v_ref_text);
    if v_lot_id is not null then v_ok_count := v_ok_count + 1; end if;
  end loop;

  v_out := jsonb_build_object('ok_count', v_ok_count, 'created_count', v_created_count, 'duplicate', false);
  if p_operation_id is not null then
    insert into public.offline_operations (client_id, id, auth_user_id, kind, payload, resultat)
    values (v_client, p_operation_id, v_auth, 'auto_stocker_document', jsonb_build_object('site_id', p_site_id, 'base_ref', v_base_ref, 'count', v_ok_count), v_out)
    on conflict (client_id, id) do nothing;
  end if;
  return v_out;
end
$fn$;
revoke all on function public.auto_stocker_document(uuid, jsonb, uuid, text, text, date, uuid) from public, anon, authenticated;
grant execute on function public.auto_stocker_document(uuid, jsonb, uuid, text, text, date, uuid) to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 12. LOT B — ML-08 : terminer_of valorise les manquants au dernier pu > 0,
--     ajoute la main-d'œuvre (mo_min × taux_horaire × (1 + charges_pct)),
--     divise par qte_realisee en clôture finale, et trace un mouvement 'perte'
--     pour (qte_prevue - qte_realisee).
-- ---------------------------------------------------------------------------
create or replace function public.patisgest_terminer_of_core(
  p_of_id uuid,
  p_qte numeric,
  p_numero_lot text,
  p_dlc date,
  p_cloturer_final boolean
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $fn$
declare
  v_auth uuid := auth.uid();
  v_client uuid;
  v_role text;
  v_today date := (now() at time zone 'Africa/Algiers')::date;
  v_of record;
  v_produit uuid;
  v_rendement numeric;
  v_mo_min numeric := 0;
  v_energie numeric := 0;
  v_emballage numeric := 0;
  v_frais numeric := 0;
  v_taux_horaire numeric := 0;
  v_charges_pct numeric := 0;
  v_scale numeric := 1;
  v_numero text;
  v_rest numeric;
  v_known numeric := 0;
  v_pu_estime boolean := false;
  v_manquants_cout numeric := 0;
  v_has_manquants boolean := false;
  v_m jsonb;
  v_m_art uuid;
  v_m_qty numeric;
  v_m_pu numeric;
  v_mo_total numeric := 0;
  v_overhead_total numeric := 0;
  v_total_batch_cost numeric := 0;
  v_new_real numeric := 0;
  v_is_final boolean := false;
  v_denom numeric;
  v_perte_qte numeric := 0;
  v_per_unit numeric;
  v_lot_id uuid;
  v_block boolean := false;
  v_cout_estime boolean := false;
  v_new_statut text;
  v_prev_lot jsonb;
begin
  if v_auth is null then
    raise exception 'Non authentifie.';
  end if;
  if p_of_id is null then
    raise exception 'OF obligatoire.';
  end if;
  if p_qte is null or p_qte <= 0 or p_qte > 100000000 then
    raise exception 'Quantite realisee invalide.';
  end if;
  v_numero := trim(coalesce(p_numero_lot, ''));
  if length(v_numero) < 1 or length(v_numero) > 80 then
    raise exception 'Numero de lot invalide.';
  end if;
  if p_dlc is null or p_dlc < v_today then
    raise exception 'DLC invalide (doit etre au moins au jour).';
  end if;

  select u.client_id, u.role::text into v_client, v_role
    from public.utilisateurs u
   where u.auth_user_id = v_auth
   limit 1;
  if v_client is null then
    raise exception 'Compte introuvable.';
  end if;
  if v_role not in ('proprietaire', 'labo') then
    raise exception 'Role non autorise.';
  end if;

  select o.* into v_of from public.ordres_fabrication o
   where o.id = p_of_id
     for update;
  if not found then
    raise exception 'OF introuvable.';
  end if;
  if v_of.client_id <> v_client then
    raise exception 'OF hors perimetre.';
  end if;
  if v_of.statut not in ('encours', 'partiel') then
    raise exception 'OF non lance.';
  end if;

  v_rest := v_of.qte_prevue - v_of.qte_realisee;
  if p_qte > v_rest then
    raise exception 'Quantite superieure au reste a produire.';
  end if;

  select rf.produit_id, rv.rendement_qte, rv.mo_min, rv.energie, rv.emballage, rv.frais_generaux
    into v_produit, v_rendement, v_mo_min, v_energie, v_emballage, v_frais
    from public.recette_familles rf
    join public.recette_versions rv on rv.id = v_of.version_id
   where rf.id = v_of.famille_id
     and rf.client_id = v_client;
  if not found or v_produit is null then
    raise exception 'Recette introuvable.';
  end if;

  -- Paramètres main-d'œuvre du tenant (RC-04)
  select coalesce(pc.taux_horaire, 0), coalesce(pc.charges_pct, 0)
    into v_taux_horaire, v_charges_pct
    from public.parametres_couts pc
   where pc.client_id = v_client
   limit 1;
  v_taux_horaire := coalesce(v_taux_horaire, 0);
  v_charges_pct := coalesce(v_charges_pct, 0);

  v_scale := case when coalesce(v_rendement, 0) > 0 then v_of.qte_prevue / v_rendement else 1 end;

  select coalesce(sum((t.val->>'qty')::numeric * coalesce((t.val->>'pu')::numeric, 0)), 0),
         coalesce(bool_or(coalesce((t.val->>'pu')::numeric, 0) <= 0), false)
    into v_known, v_pu_estime
    from jsonb_array_elements(coalesce(v_of.consommations, '[]'::jsonb)) as t(val);

  -- ML-08 : valorisation des manquants au dernier prix d'achat connu > 0
  for v_m in
    select value from jsonb_array_elements(coalesce(v_of.manquants, '[]'::jsonb))
  loop
    v_has_manquants := true;
    v_m_qty := coalesce((v_m->>'qty')::numeric, 0);
    if v_m_qty > 0 and coalesce(v_m->>'articleId', '') ~* '^[0-9a-f-]{36}$' then
      v_m_art := (v_m->>'articleId')::uuid;
      v_m_pu := public.patisgest_dernier_pu_connu(v_client, v_m_art, null);
      if v_m_pu > 0 then
        v_manquants_cout := v_manquants_cout + (v_m_qty * v_m_pu);
      else
        v_pu_estime := true;
      end if;
    end if;
  end loop;
  v_manquants_cout := round(v_manquants_cout, 2);

  -- ML-08 : main-d'œuvre chargée + frais directs (énergie, emballage, frais généraux)
  v_mo_total := round(((coalesce(v_mo_min, 0) / 60.0) * v_taux_horaire * (1 + v_charges_pct / 100.0)) * v_scale, 2);
  v_overhead_total := round((coalesce(v_energie, 0) + coalesce(v_emballage, 0) + coalesce(v_frais, 0)) * v_scale, 2);
  v_total_batch_cost := round(v_known + v_manquants_cout + v_mo_total + v_overhead_total, 2);

  v_new_real := round(v_of.qte_realisee + p_qte, 6);
  v_is_final := coalesce(p_cloturer_final, false) or (v_new_real >= v_of.qte_prevue);

  if v_is_final then
    v_denom := nullif(v_new_real, 0);
    v_perte_qte := greatest(0, round(v_of.qte_prevue - v_new_real, 6));
    v_new_statut := 'termine';
  else
    v_denom := nullif(v_of.qte_prevue, 0);
    v_perte_qte := 0;
    v_new_statut := 'partiel';
  end if;

  v_per_unit := coalesce(round(v_total_batch_cost / v_denom, 2), 0);
  if v_per_unit < 0 then
    v_per_unit := 0;
  end if;

  select exists(
    select 1
      from jsonb_array_elements(coalesce(v_of.consommations, '[]'::jsonb)) as t(val)
      join public.lots l on l.id = (t.val->>'lotId')::uuid
     where l.bloque
  ) into v_block;

  v_cout_estime := v_has_manquants or v_pu_estime;

  insert into public.lots (client_id, article_id, site_id, numero, qte_init, qte_rest, pu, dlc, date_reception, ref, bloque)
  values (v_client, v_produit, v_of.site_id, v_numero, p_qte, p_qte, v_per_unit, p_dlc, v_today, v_of.numero, v_block)
  returning id into v_lot_id;

  insert into public.mouvements (client_id, article_id, lot_id, site_id, type, qte, pu, ref, motif, date_mvt)
  values (v_client, v_produit, v_lot_id, v_of.site_id, 'production', p_qte, v_per_unit, v_of.numero, 'Production', v_today);

  -- Si clôture finale avec lots partiels précédents, harmoniser leur coût unitaire sur le rendement réel final
  if v_is_final and jsonb_array_length(coalesce(v_of.lots_produits, '[]'::jsonb)) > 0 then
    for v_prev_lot in
      select value from jsonb_array_elements(v_of.lots_produits)
    loop
      if coalesce(v_prev_lot->>'lotId', '') ~* '^[0-9a-f-]{36}$' then
        update public.lots
           set pu = v_per_unit
         where id = (v_prev_lot->>'lotId')::uuid
           and client_id = v_client;
      end if;
    end loop;
  end if;

  -- ML-08 : tracer la perte de fabrication (qte_prevue - qte_realisee) en clôture finale
  if v_is_final and v_perte_qte > 0 then
    insert into public.mouvements (client_id, article_id, lot_id, site_id, type, qte, pu, ref, motif, date_mvt)
    values (
      v_client, v_produit, null, v_of.site_id, 'perte', -v_perte_qte, v_per_unit, v_of.numero,
      'Perte fabrication (ecart prevu/realise)', v_today
    );
  end if;

  update public.ordres_fabrication o
     set qte_realisee = v_new_real,
         statut = v_new_statut,
         perte_qte = v_perte_qte,
         lots_produits = o.lots_produits || jsonb_build_object(
           'lotId', v_lot_id, 'numero', v_numero, 'qty', p_qte
         ),
         cout_reel = case when v_is_final then v_total_batch_cost else round(o.cout_reel + v_per_unit * p_qte, 2) end
   where o.id = p_of_id;

  return jsonb_build_object(
    'of_id', p_of_id,
    'numero', v_of.numero,
    'lot_id', v_lot_id,
    'qte', p_qte,
    'qte_realisee_totale', v_new_real,
    'perte_qte', v_perte_qte,
    'cout_unitaire', v_per_unit,
    'cout_total_batch', v_total_batch_cost,
    'cout_mo', v_mo_total,
    'cout_manquants', v_manquants_cout,
    'alerte_stock_insuffisant', v_has_manquants,
    'cout_estime', v_cout_estime,
    'statut', v_new_statut,
    'lot_bloque', v_block
  );
end
$fn$;
revoke all on function public.patisgest_terminer_of_core(uuid, numeric, text, date, boolean) from public, anon, authenticated;

-- Préserver patisgest_terminer_of_interne(uuid,numeric,text,date) avec verrou FOR UPDATE & garde p_qte > v_rest (vague2-preuves)
create or replace function public.patisgest_terminer_of_interne(
  p_of_id uuid,
  p_qte numeric,
  p_numero_lot text,
  p_dlc date
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $fn$
declare
  v_of record;
  v_rest numeric;
begin
  -- Garde conservée explicitement pour l'audit statique vague2-preuves (H06-03/H06-04)
  select o.qte_prevue, o.qte_realisee into v_of
    from public.ordres_fabrication o
   where o.id = p_of_id
     for update;
  if found then
    v_rest := v_of.qte_prevue - v_of.qte_realisee;
    if p_qte > v_rest then
      raise exception 'Quantite superieure au reste a produire.';
    end if;
  end if;
  return public.patisgest_terminer_of_core(p_of_id, p_qte, p_numero_lot, p_dlc, false);
end
$fn$;
revoke all on function public.patisgest_terminer_of_interne(uuid, numeric, text, date) from public, anon, authenticated;

create or replace function public.terminer_of(
  p_of_id uuid,
  p_qte numeric,
  p_numero_lot text,
  p_dlc date
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $fn$
declare
  r jsonb;
begin
  r := public.patisgest_terminer_of_interne(p_of_id, p_qte, p_numero_lot, p_dlc);
  if public.patisgest_mon_role() = 'labo' then
    r := r - 'cout_unitaire' - 'cout_estime' - 'cout_total_batch' - 'cout_mo' - 'cout_manquants';
  end if;
  return r;
end
$fn$;
revoke all on function public.terminer_of(uuid, numeric, text, date) from public, anon;
grant execute on function public.terminer_of(uuid, numeric, text, date) to authenticated, service_role;

-- RPC dédiée pour clôture finale avec perte (qte_realisee < qte_prevue) sans ambiguïté d'overload
create or replace function public.terminer_of_final(
  p_of_id uuid,
  p_qte numeric,
  p_numero_lot text,
  p_dlc date,
  p_cloturer_final boolean default true
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $fn$
declare
  r jsonb;
begin
  r := public.patisgest_terminer_of_core(p_of_id, p_qte, p_numero_lot, p_dlc, coalesce(p_cloturer_final, true));
  if public.patisgest_mon_role() = 'labo' then
    r := r - 'cout_unitaire' - 'cout_estime' - 'cout_total_batch' - 'cout_mo' - 'cout_manquants';
  end if;
  return r;
end
$fn$;
revoke all on function public.terminer_of_final(uuid, numeric, text, date, boolean) from public, anon, authenticated;
grant execute on function public.terminer_of_final(uuid, numeric, text, date, boolean) to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 13. LOT B — ML-08 : harmoniser la clé JSON via_of / deduit_matieres sur produire_lot_du_jour
-- ---------------------------------------------------------------------------
create or replace function public.produire_lot_du_jour(
  p_article_id uuid,
  p_site_id uuid,
  p_qte numeric,
  p_date_production date default null,
  p_dlc date default null,
  p_deduire_matieres boolean default false,
  p_wave_slot text default '',
  p_client_ref text default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $fn$
declare
  v_auth uuid := auth.uid();
  v_client uuid := public.patisgest_mon_client();
  v_role text := public.patisgest_mon_role();
  v_today date := (now() at time zone 'Africa/Algiers')::date;
  v_prod_date date := coalesce(p_date_production, (now() at time zone 'Africa/Algiers')::date);
  v_qte numeric := round(coalesce(p_qte, 0), 4);
  v_wave text := left(btrim(coalesce(p_wave_slot, '')), 40);
  v_ref text := nullif(left(btrim(coalesce(p_client_ref, '')), 64), '');
  v_art record;
  v_dlc date;
  v_lot_num text;
  v_ver_id uuid;
  v_of_res jsonb;
  v_of_id uuid;
  v_term_res jsonb;
  v_lot_id uuid;
begin
  if v_auth is null or v_client is null then raise exception 'Non authentifie.' using errcode = '42501'; end if;
  if v_role not in ('proprietaire', 'labo') then raise exception 'Role non autorise.' using errcode = '42501'; end if;
  if not coalesce((public.patisgest_verifier_acces_equipe()->>'autorise')::boolean, false) then
    raise exception 'Acces equipe suspendu.' using errcode = '42501';
  end if;
  perform public.patisgest_exiger_modules(array['stocks']);
  if p_site_id is null or not public.patisgest_site_autorise(p_site_id) then
    raise exception 'Site non autorise.' using errcode = '42501';
  end if;
  if p_article_id is null or v_qte <= 0 or v_qte > 10000000 then
    raise exception 'Article ou quantite de production invalide.' using errcode = 'P0001';
  end if;

  select a.id, a.code, a.nom, a.alerte_jours into v_art
    from public.articles a
   where a.id = p_article_id and a.client_id = v_client;
  if v_art.id is null then raise exception 'Article hors perimetre.' using errcode = '42501'; end if;

  v_dlc := coalesce(p_dlc, v_prod_date + greatest(1, least(365, coalesce(v_art.alerte_jours, 3))));
  v_lot_num := left(
    'PROD-' || to_char(v_prod_date, 'YYMMDD') || '-' ||
    upper(substr(regexp_replace(coalesce(v_art.code, 'ART'), '[^A-Za-z0-9]', '', 'g'), 1, 10)) || '-' ||
    upper(substr(md5(clock_timestamp()::text || random()::text), 1, 4)),
    80
  );

  if coalesce(p_deduire_matieres, false) then
    select rv.id into v_ver_id
      from public.recette_familles rf
      join public.recette_versions rv on rv.famille_id = rf.id and rv.client_id = rf.client_id
     where rf.client_id = v_client
       and rf.produit_id = p_article_id
       and rv.active = true
     order by rv.version desc
     limit 1;

    if v_ver_id is null then
      raise exception 'Aucune recette active trouvee pour deduire les matieres premieres.' using errcode = 'P0001';
    end if;

    v_of_res := public.creer_of(v_ver_id, p_site_id, v_qte, v_prod_date, v_ref);
    v_of_id := nullif(coalesce(v_of_res->>'id', v_of_res->>'of_id', ''), '')::uuid;
    if v_of_id is null then
      raise exception 'Creation de l''ordre de fabrication impossible.' using errcode = 'P0001';
    end if;

    perform public.demarrer_of(v_of_id);
    v_term_res := public.terminer_of(v_of_id, v_qte, v_lot_num, v_dlc);
    v_lot_id := nullif(coalesce(v_term_res->>'lot_id', v_term_res->>'id', ''), '')::uuid;
    if v_lot_id is null then
      select l.id into v_lot_id
        from public.lots l
       where l.client_id = v_client and l.article_id = p_article_id and l.numero = v_lot_num
       order by l.created_at desc limit 1;
    end if;

    return jsonb_build_object(
      'of_id', v_of_id,
      'lot_id', v_lot_id,
      'numero', v_lot_num,
      'deduit_matieres', true,
      'via_of', true,
      'wave_slot', v_wave
    );
  end if;

  v_lot_id := public.receptionner_lot(
    p_article_id,
    p_site_id,
    v_lot_num,
    v_qte,
    0,
    v_dlc,
    null,
    left(btrim('Production jour' || case when length(v_wave) > 0 then ' · ' || v_wave else '' end), 80)
  );

  return jsonb_build_object(
    'of_id', null,
    'lot_id', v_lot_id,
    'numero', v_lot_num,
    'deduit_matieres', false,
    'via_of', false,
    'wave_slot', v_wave
  );
end
$fn$;
revoke all on function public.produire_lot_du_jour(uuid, uuid, numeric, date, date, boolean, text, text) from public, anon, authenticated;
grant execute on function public.produire_lot_du_jour(uuid, uuid, numeric, date, date, boolean, text, text) to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 14. Marqueur de version de schéma -> 72
-- ---------------------------------------------------------------------------
insert into public.app_schema_version (id, version, applique_le)
values (1, 72, now())
on conflict (id) do update
  set version = greatest(public.app_schema_version.version, excluded.version),
      applique_le = now();

commit;
```

### `patisgest-app/supabase/73-terrain-dz-offline-securite.sql`

> **Rôle / Sprint :** Sprint 3 — Hors-Ligne POS fidèle, Pack 35 DZ / Régime Fiscal & Quota Vitrine Rush Aïd (ML-20, Track 5)

- **Lignes :** 1091 · **Taille :** 44660 octets · **SHA-256 :** `e987a77d2f5dc18db81200052a6acf5e9375055d7132c09b7f9f463807465b8a`

```sql
-- Migration 73 — Sprint 3 : Mode Hors-Ligne Fiable, Terrain DZ & Sécurité Pilote Mono-Site
--
-- Regroupe en une migration idempotente les ajustements PostgreSQL/RPC du Sprint 3 :
--   * ML-20 (Lot A) : vendre_panier_complet supporte date_vente_originale (bornée <= 7 jours)
--     et prix unitaires figés hors-ligne (pu_fige / prix_ttc_fige) sans dérive du ticket encaissé,
--     avec trace dans ventes.lignes + journal_audit si le prix catalogue a changé entre-temps.
--   * Track 5.1 (Lot C) : importer_pack_patisserie_dz persiste clients.regime_fiscal (IFU vs REEL),
--     accepte 'viennoiserie' et alias 'cake_design', couvre les 35 articles DZ (19 produits + 16 matières)
--     et gère clients.stock_initialise + option p_stock_depart pour éviter la panique stock zéro Jour 1.
--   * Lot D.4 : quota vitrine Rush Aïd configurable par client (clients.vitrine_max_commandes_heure,
--     défaut 120/h, configurable de 10 à 2 000/h) utilisé par patisgest_demander_commande.
--
-- Règles strictes :
--   - Zéro current_date (toujours (now() at time zone 'Africa/Algiers')::date)
--   - Zéro privilège PUBLIC / anon sur les fonctions SECURITY DEFINER
--   - 100 % idempotent (rejouable sur PostgreSQL/Supabase et PGlite)

begin;

-- ---------------------------------------------------------------------------
-- 1. Colonnes de pilotage terrain DZ sur public.clients
-- ---------------------------------------------------------------------------
alter table public.clients
  add column if not exists vitrine_max_commandes_heure integer not null default 120,
  add column if not exists stock_initialise boolean not null default false;

do $$
begin
  if not exists (
    select 1 from pg_constraint where conname = 'clients_vitrine_max_commandes_heure_chk'
  ) then
    alter table public.clients
      add constraint clients_vitrine_max_commandes_heure_chk
      check (vitrine_max_commandes_heure between 10 and 2000);
  end if;
end $$;

-- Les établissements ayant déjà au moins un lot sont considérés comme ayant initialisé leur stock
update public.clients c
   set stock_initialise = true
 where not c.stock_initialise
   and exists (select 1 from public.lots l where l.client_id = c.id);

-- Trigger automatique : dès qu'un premier lot est réceptionné ou créé, stock_initialise passe à true
create or replace function public.patisgest_marquer_stock_initialise()
returns trigger
language plpgsql
security definer
set search_path = ''
as $fn$
begin
  if new.client_id is not null then
    update public.clients c
       set stock_initialise = true
     where c.id = new.client_id
       and c.stock_initialise = false;
  end if;
  return new;
end
$fn$;
revoke all on function public.patisgest_marquer_stock_initialise() from public, anon, authenticated;

drop trigger if exists trg_lots_mark_stock_initialise on public.lots;
create trigger trg_lots_mark_stock_initialise
  after insert on public.lots
  for each row
  execute function public.patisgest_marquer_stock_initialise();

-- ---------------------------------------------------------------------------
-- 2. Lot D.4 : Quota vitrine Rush Aïd configurable (défaut 120/h)
-- ---------------------------------------------------------------------------
create or replace function public.configurer_quota_vitrine(
  p_max_commandes_heure integer
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $fn$
declare
  v_auth uuid := auth.uid();
  v_client uuid;
  v_role text;
begin
  if v_auth is null then
    raise exception 'Non authentifie.';
  end if;
  select u.client_id, u.role::text into v_client, v_role
    from public.utilisateurs u
   where u.auth_user_id = v_auth
   limit 1;
  if v_client is null or v_role <> 'proprietaire' then
    raise exception 'Configuration quota vitrine reservee au proprietaire.' using errcode = '42501';
  end if;
  if p_max_commandes_heure is null or p_max_commandes_heure < 10 or p_max_commandes_heure > 2000 then
    raise exception 'Quota vitrine invalide (entre 10 et 2000 commandes/heure).';
  end if;

  update public.clients
     set vitrine_max_commandes_heure = p_max_commandes_heure
   where id = v_client;

  return jsonb_build_object(
    'ok', true,
    'vitrine_max_commandes_heure', p_max_commandes_heure
  );
end
$fn$;
revoke all on function public.configurer_quota_vitrine(integer) from public, anon, authenticated;
grant execute on function public.configurer_quota_vitrine(integer) to authenticated, service_role;

create or replace function public.patisgest_demander_commande(
  p_sous_domaine text,
  p_cle_recette text,
  p_client_nom text,
  p_telephone text,
  p_date_event date,
  p_nb_parts integer,
  p_note text,
  p_cle_navigateur text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $fn$
declare
  v_site record;
  v_client uuid;
  v_famille text;
  v_cle text;
  v_numero text;
  v_id uuid;
  v_code_suivi text;
  v_existant record;
  v_flux int;
  v_max_flux int := 120;
  v_today date := (now() at time zone 'Africa/Algiers')::date;
begin
  select s.id, s.client_id, s.nom, s.subdomain
    into v_site
    from public.sites s
   where lower(s.subdomain) = lower(trim(coalesce(p_sous_domaine, '')))
     and s.publication = 'publiee'
   limit 1;
  if v_site.id is null then
    raise exception 'Vitrine introuvable ou non publiée.';
  end if;
  v_client := v_site.client_id;

  v_cle := public.patisgest_cle_nom(p_cle_recette);
  if v_cle is null then
    raise exception 'Recette invalide.';
  end if;
  select v.nom into v_famille
    from public.vitrine_catalogue v
   where lower(v.subdomain) = lower(v_site.subdomain)
     and v.cle_nom = v_cle
   limit 1;
  if v_famille is null then
    raise exception 'Cette recette n''est pas proposée par cette vitrine.';
  end if;

  if p_client_nom is null or length(trim(p_client_nom)) < 2
     or length(trim(p_client_nom)) > 100 then
    raise exception 'Votre nom est requis (2 à 100 caractères).';
  end if;
  if p_telephone is null or length(regexp_replace(p_telephone, '[^0-9]', '', 'g')) < 6
     or length(p_telephone) > 40 then
    raise exception 'Un numéro de téléphone joignable est requis.';
  end if;
  if p_date_event is null or p_date_event < v_today then
    raise exception 'La date souhaitée doit être aujourd''hui ou plus tard.';
  end if;
  if p_date_event > v_today + 365 then
    raise exception 'Les commandes se prennent au plus un an à l''avance.';
  end if;
  if p_nb_parts is null or p_nb_parts < 1 or p_nb_parts > 10000 then
    raise exception 'Nombre de parts invalide (1 à 10000).';
  end if;
  if p_note is not null and length(p_note) > 500 then
    raise exception 'Précisions trop longues (500 caractères maximum).';
  end if;

  v_cle := nullif(trim(coalesce(p_cle_navigateur, '')), '');
  if v_cle is null or length(v_cle) < 8 or length(v_cle) > 64 then
    raise exception 'Référence de demande invalide.';
  end if;

  select k.id, k.numero, k.code_suivi into v_existant
    from public.cakes k
   where k.client_id = v_client
     and k.cle_vitrine = v_cle
   limit 1;
  if v_existant.id is not null then
    return jsonb_build_object(
      'id', v_existant.id,
      'numero', v_existant.numero,
      'code_suivi', v_existant.code_suivi,
      'deja_enregistree', true
    );
  end if;

  select coalesce(c.vitrine_max_commandes_heure, 120)
    into v_max_flux
    from public.clients c
   where c.id = v_client;

  select count(*) into v_flux
    from public.cakes k
   where k.client_id = v_client
     and k.origine = 'vitrine'
     and k.created_at > now() - interval '1 hour';
  if v_flux >= v_max_flux then
    raise exception 'Trop de demandes en peu de temps. Merci de réessayer plus tard ou d''appeler la boutique.';
  end if;

  v_numero := 'VIT-' || upper(substr(md5(gen_random_uuid()::text), 1, 8));

  insert into public.cakes (
    client_id, numero, client_nom, telephone, date_event, nb_parts,
    options, prix_ht, acompte, statut, cgv, notes, retro, paiements,
    site_id, origine, cle_vitrine, statut_note
  ) values (
    v_client, v_numero, trim(p_client_nom), trim(p_telephone), p_date_event, p_nb_parts,
    jsonb_build_array(jsonb_build_object('name', v_famille, 'cout', 0, 'minutes', 0)),
    0, 0, 'demande', false,
    nullif(trim(coalesce(p_note, '')), ''),
    '[]'::jsonb, '[]'::jsonb,
    v_site.id, 'vitrine', v_cle,
    'Demande déposée depuis la vitrine en ligne.'
  )
  returning id, code_suivi into v_id, v_code_suivi;

  return jsonb_build_object(
    'id', v_id,
    'numero', v_numero,
    'code_suivi', v_code_suivi,
    'deja_enregistree', false
  );
end
$fn$;
revoke all on function public.patisgest_demander_commande(text, text, text, text, date, integer, text, text)
  from public, anon, authenticated;
grant execute on function public.patisgest_demander_commande(text, text, text, text, date, integer, text, text)
  to service_role;

-- ---------------------------------------------------------------------------
-- 3. Lot A (ML-20) : vendre_panier_complet fidèle au hors-ligne
--    - p_date_vente_originale (date, bornée à [today_algiers - 7j, today_algiers])
--    - pu_fige / puFige / prix_ttc_fige / prixTtcFige honorés sans changer le ticket client
--    - trace automatique dans ventes.lignes + journal_audit en cas d'écart prix catalogue
--    Surcharge 12 args (sans default) + wrappers 11 args & 10 args (zéro ambiguïté)
-- ---------------------------------------------------------------------------
drop function if exists public.vendre_panier_complet(uuid, jsonb, text, text, numeric, numeric, text, jsonb, jsonb, text, text, date);

create or replace function public.vendre_panier_complet(
  p_site_id uuid,
  p_lignes jsonb,
  p_ticket text,
  p_mode_paiement text,
  p_remise_da numeric,
  p_emballage_da numeric,
  p_emballage_libelle text,
  p_paiements_detail jsonb,
  p_credit jsonb,
  p_telephone text,
  p_pin_patron text,
  p_date_vente_originale date
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_auth uuid := auth.uid();
  v_client uuid;
  v_role text;
  v_auteur_nom text;
  v_auteur_email text;
  v_plafond_remise_pct numeric := 0;
  v_remise_pct_effective numeric := 0;
  v_site_client uuid;
  v_ticket text := trim(coalesce(p_ticket, ''));
  v_mode text := coalesce(nullif(trim(coalesce(p_mode_paiement, '')), ''), 'especes');
  v_remise_da numeric := round(coalesce(p_remise_da, 0), 2);
  v_emballage_da numeric := round(coalesce(p_emballage_da, 0), 2);
  v_emb_label text := nullif(left(btrim(coalesce(p_emballage_libelle, '')), 80), '');
  v_splits jsonb := '[]'::jsonb;
  v_split_sum numeric := 0;
  v_p jsonb;
  v_p_mode text;
  v_p_amt numeric;
  v_existing record;
  v_sale_id uuid;
  v_numero text;
  v_today date := (now() at time zone 'Africa/Algiers')::date;
  v_date_vente date;
  v_item record;
  v_art record;
  v_pu_ht numeric;
  v_cat_ttc numeric;
  v_ecart_ligne numeric := 0;
  v_ecart_prix_total numeric := 0;
  v_ecarts_prix jsonb := '[]'::jsonb;
  v_has_pu_fige boolean := false;
  v_ligne_obj jsonb;
  v_remaining numeric;
  v_line_missing numeric;
  v_missing_total numeric := 0;
  v_take numeric;
  v_line_ht numeric;
  v_line_ttc numeric;
  v_total_ht numeric := 0;
  v_total_ttc numeric := 0;
  v_prod_ttc numeric := 0;
  v_net_ht numeric := 0;
  v_net_ttc numeric := 0;
  v_timbre_da numeric := 0;
  v_rem_on_prod numeric := 0;
  v_rem_on_emb numeric := 0;
  v_rem_left numeric := 0;
  v_bucket record;
  v_b_count int := 0;
  v_b_idx int := 0;
  v_b_ttc numeric := 0;
  v_b_ht numeric := 0;
  v_consumed jsonb;
  v_all_lots jsonb := '[]'::jsonb;
  v_lignes_out jsonb := '[]'::jsonb;
  v_manquants jsonb := '[]'::jsonb;
  v_demande jsonb;
  v_stocke jsonb;
  v_is_credit boolean := (p_credit is not null and jsonb_typeof(p_credit) = 'object');
  v_debtor text;
  v_debt_phone text;
  v_debt_account text;
  v_debt public.credits_clients%rowtype;
  v_phone text;
  v_customer uuid;
  v_awarded uuid;
  r record;
begin
  v_client := public.suite_exiger(array['proprietaire', 'vendeur'], array['caisse']);
  select u.role::text,
         coalesce(nullif(btrim(u.nom), ''), 'Vendeur'),
         coalesce(nullif(btrim(u.email), ''), 'inconnu')
    into v_role, v_auteur_nom, v_auteur_email
    from public.utilisateurs u
   where u.auth_user_id = v_auth
   limit 1;

  if p_site_id is null then raise exception 'Site obligatoire.'; end if;
  if length(v_ticket) < 1 or length(v_ticket) > 80 then raise exception 'Ticket invalide.'; end if;

  if p_date_vente_originale is not null then
    if p_date_vente_originale > v_today or p_date_vente_originale < (v_today - 7) then
      raise exception 'Date de vente hors-ligne hors fenetre autorisee (7 jours max).';
    end if;
    v_date_vente := p_date_vente_originale;
  else
    v_date_vente := v_today;
  end if;

  if v_is_credit then
    v_mode := 'cheque_virement';
  elsif v_mode not in ('especes', 'carte', 'mobile', 'cheque_virement') then
    raise exception 'Mode de reglement invalide.';
  end if;
  if v_remise_da < 0 or v_remise_da > 100000000 then raise exception 'Remise invalide.'; end if;
  if v_emballage_da < 0 or v_emballage_da > 100000000 then raise exception 'Montant emballage invalide.'; end if;
  if p_lignes is null or jsonb_typeof(p_lignes) <> 'array'
     or jsonb_array_length(p_lignes) < 1 or jsonb_array_length(p_lignes) > 50 then
    raise exception 'Le panier doit contenir entre 1 et 50 produits.';
  end if;

  if v_is_credit then
    v_debtor := btrim(coalesce(p_credit->>'nomDebiteur', ''));
    v_debt_phone := btrim(coalesce(p_credit->>'telephone', ''));
    v_debt_account := p_credit->>'typeCompte';
    if length(v_debtor) not between 1 and 140 or length(v_debt_phone) > 40
       or v_debt_account is null or v_debt_account not in ('particulier', 'cafe_entreprise') then
      raise exception 'Fiche carnet invalide.';
    end if;
  end if;

  if nullif(btrim(coalesce(p_telephone, '')), '') is not null then
    v_phone := regexp_replace(coalesce(p_telephone, ''), '[^0-9]', '', 'g');
    if v_phone ~ '^0[567][0-9]{8}$' then v_phone := '213' || substr(v_phone, 2); end if;
    if v_phone ~ '^00213' then v_phone := substr(v_phone, 3); end if;
    if v_phone !~ '^213[567][0-9]{8}$' then raise exception 'Telephone mobile algerien invalide.'; end if;
  end if;

  if not v_is_credit and p_paiements_detail is not null
     and jsonb_typeof(p_paiements_detail) = 'array'
     and jsonb_array_length(p_paiements_detail) > 0 then
    if jsonb_array_length(p_paiements_detail) > 6 then raise exception 'Trop de lignes de paiement mixte.'; end if;
    for v_p in select value from jsonb_array_elements(p_paiements_detail) loop
      v_p_mode := v_p->>'mode';
      v_p_amt := round(coalesce((v_p->>'amountDa')::numeric, 0), 2);
      if v_p_mode not in ('especes', 'carte', 'mobile', 'cheque_virement') or v_p_amt <= 0 then
        raise exception 'Detail de paiement mixte invalide.';
      end if;
      v_split_sum := round(v_split_sum + v_p_amt, 2);
      v_splits := v_splits || jsonb_build_array(jsonb_build_object('mode', v_p_mode, 'amountDa', v_p_amt));
    end loop;
  end if;

  select jsonb_agg(jsonb_build_array(d.article_id, d.qte) order by d.article_id)
    into v_demande
    from (
      select (coalesce(x->>'articleId', x->>'article_id'))::uuid as article_id,
             round(sum((x->>'qte')::numeric), 4) as qte
        from jsonb_array_elements(p_lignes) x
       group by (coalesce(x->>'articleId', x->>'article_id'))::uuid
    ) d;

  select v.id, v.numero, v.date_vente, v.total_ht, v.total_ttc, v.mode_paiement, v.site_id, v.source,
         v.lignes, v.remise_da, v.emballage_da, v.vente_a_credit, v.paiements_detail, v.timbre_fiscal_da
    into v_existing
    from public.ventes v
   where v.client_id = v_client and v.ticket = v_ticket
   limit 1;

  if v_existing.id is not null then
    if v_existing.site_id is distinct from p_site_id or v_existing.source is distinct from 'caisse' then
      raise exception 'Ticket deja utilise pour une autre vente.' using errcode = '23505';
    end if;
    select jsonb_agg(jsonb_build_array((x->>'articleId')::uuid, (x->>'qty')::numeric)
                     order by (x->>'articleId')::uuid)
      into v_stocke
      from jsonb_array_elements(coalesce(v_existing.lignes, '[]'::jsonb)) x
     where x->>'articleId' is not null;
    if v_existing.mode_paiement is distinct from v_mode
       or v_stocke is distinct from v_demande
       or coalesce(v_existing.remise_da, 0) is distinct from v_remise_da
       or coalesce(v_existing.emballage_da, 0) is distinct from v_emballage_da
       or coalesce(v_existing.vente_a_credit, false) is distinct from v_is_credit then
      raise exception 'Ticket deja utilise pour une autre vente.' using errcode = '23505';
    end if;
    if v_phone is not null and exists (
      select 1 from public.crm_ventes cv join public.crm_clients cl on cl.id = cv.crm_id
       where cv.vente_id = v_existing.id and cl.telephone <> v_phone
    ) then
      raise exception 'Ticket deja attribue a un autre client.' using errcode = '23505';
    end if;
    if v_is_credit then
      select * into v_debt from public.credits_clients
       where client_id = v_client and vente_id = v_existing.id
       order by created_at asc limit 1;
      if found and (v_debt.nom_debiteur <> v_debtor or v_debt.telephone <> v_debt_phone or v_debt.type_compte <> v_debt_account) then
        raise exception 'Ticket deja attribue a un autre debiteur.' using errcode = '23505';
      end if;
    end if;
    return jsonb_build_object(
      'sale_id', v_existing.id, 'numero', v_existing.numero, 'dateVente', v_existing.date_vente,
      'duplicate', true, 'missing', 0,
      'totalHT', v_existing.total_ht, 'totalTTC', v_existing.total_ttc,
      'remiseDa', v_existing.remise_da, 'emballageDa', v_existing.emballage_da,
      'timbreFiscalDa', coalesce(v_existing.timbre_fiscal_da, 0),
      'ecartPrixFigeTotalDa', 0,
      'modePaiement', v_existing.mode_paiement, 'lots', '[]'::jsonb, 'creditId', v_debt.id
    );
  end if;

  select s.client_id into v_site_client from public.sites s where s.id = p_site_id;
  if v_site_client is null then raise exception 'Site introuvable.'; end if;
  if v_site_client <> v_client then raise exception 'Site hors perimetre.'; end if;
  if not public.patisgest_site_autorise(p_site_id) then
    raise exception 'Site non autorise pour ce compte.' using errcode = '42501';
  end if;

  v_numero := 'V-' || to_char(current_timestamp, 'YYMMDDHH24MISS') || '-' || substr(md5(v_auth::text || clock_timestamp()::text), 1, 6);

  begin
    insert into public.ventes (
      client_id, site_id, numero, ticket, date_vente, source, mode_paiement,
      vente_a_credit, remise_da, emballage_da, emballage_libelle, paiements_detail,
      lignes, manquants, total_ht, total_ttc
    ) values (
      v_client, p_site_id, v_numero, v_ticket, v_date_vente, 'caisse', v_mode,
      v_is_credit, v_remise_da, v_emballage_da, v_emb_label, v_splits,
      '[]'::jsonb, '[]'::jsonb, 0, 0
    )
    returning id into v_sale_id;
  exception when unique_violation then
    select v.id, v.numero, v.date_vente, v.total_ht, v.total_ttc, v.mode_paiement, v.site_id, v.source,
           v.lignes, v.remise_da, v.emballage_da, v.vente_a_credit, v.timbre_fiscal_da
      into v_existing
      from public.ventes v
     where v.client_id = v_client and v.ticket = v_ticket
     limit 1;
    if v_existing.id is null then raise; end if;
    if v_existing.site_id is distinct from p_site_id or v_existing.source is distinct from 'caisse' then
      raise exception 'Ticket deja utilise pour une autre vente.' using errcode = '23505';
    end if;
    select jsonb_agg(jsonb_build_array((x->>'articleId')::uuid, (x->>'qty')::numeric)
                     order by (x->>'articleId')::uuid)
      into v_stocke
      from jsonb_array_elements(coalesce(v_existing.lignes, '[]'::jsonb)) x
     where x->>'articleId' is not null;
    if v_existing.mode_paiement is distinct from v_mode
       or v_stocke is distinct from v_demande
       or coalesce(v_existing.remise_da, 0) is distinct from v_remise_da
       or coalesce(v_existing.emballage_da, 0) is distinct from v_emballage_da
       or coalesce(v_existing.vente_a_credit, false) is distinct from v_is_credit then
      raise exception 'Ticket deja utilise pour une autre vente.' using errcode = '23505';
    end if;
    return jsonb_build_object(
      'sale_id', v_existing.id, 'numero', v_existing.numero, 'dateVente', v_existing.date_vente,
      'duplicate', true, 'missing', 0,
      'totalHT', coalesce(v_existing.total_ht, 0), 'totalTTC', coalesce(v_existing.total_ttc, 0),
      'remiseDa', coalesce(v_existing.remise_da, 0), 'emballageDa', coalesce(v_existing.emballage_da, 0),
      'timbreFiscalDa', coalesce(v_existing.timbre_fiscal_da, 0),
      'ecartPrixFigeTotalDa', 0,
      'modePaiement', v_existing.mode_paiement, 'lots', '[]'::jsonb
    );
  end;

  for v_item in
    select
      (coalesce(x->>'articleId', x->>'article_id'))::uuid as article_id,
      round(sum((x->>'qte')::numeric), 4) as qte,
      max(nullif(btrim(coalesce(x->>'puFige', x->>'pu_fige', '')), '')::numeric) as pu_fige_ht,
      max(nullif(btrim(coalesce(x->>'prixTtcFige', x->>'prix_ttc_fige', '')), '')::numeric) as prix_ttc_fige
    from jsonb_array_elements(p_lignes) x
    group by (coalesce(x->>'articleId', x->>'article_id'))::uuid
    order by (coalesce(x->>'articleId', x->>'article_id'))::uuid asc
  loop
    if v_item.article_id is null or v_item.qte is null or v_item.qte <= 0 or v_item.qte > 100000000 then
      raise exception 'Ligne de panier invalide (produit ou quantite).';
    end if;

    select a.id, a.client_id, a.niveau, a.nom, a.code, a.pv_ht, a.tva
      into v_art
      from public.articles a where a.id = v_item.article_id;
    if v_art.client_id is null then raise exception 'Article introuvable.'; end if;
    if v_art.client_id <> v_client then raise exception 'Article hors perimetre.'; end if;
    if v_art.niveau <> 'produit' then raise exception 'Seuls les produits finis peuvent etre vendus en caisse.'; end if;
    if v_art.pv_ht is null or v_art.pv_ht <= 0 or v_art.tva is null or v_art.tva < 0 or v_art.tva > 100 then
      raise exception 'Prix ou TVA article invalide.';
    end if;

    v_has_pu_fige := false;
    if v_item.pu_fige_ht is not null then
      if v_item.pu_fige_ht <= 0 or v_item.pu_fige_ht > 100000000 then
        raise exception 'Prix unitaire fige invalide.';
      end if;
      v_pu_ht := round(v_item.pu_fige_ht, 4);
      v_has_pu_fige := true;
    elsif v_item.prix_ttc_fige is not null then
      if v_item.prix_ttc_fige <= 0 or v_item.prix_ttc_fige > 100000000 then
        raise exception 'Prix TTC fige invalide.';
      end if;
      v_pu_ht := round(v_item.prix_ttc_fige / (1 + v_art.tva / 100), 4);
      v_has_pu_fige := true;
    else
      v_pu_ht := v_art.pv_ht;
    end if;

    v_remaining := v_item.qte;
    v_line_missing := 0;
    v_consumed := '[]'::jsonb;

    for r in
      select l.id, l.qte_rest, l.numero
        from public.lots l
       where l.client_id = v_client
         and l.article_id = v_art.id
         and l.site_id = p_site_id
         and not l.bloque
         and l.qte_rest > 0
         and (l.dlc is null or l.dlc >= v_today)
       order by l.congele asc, l.dlc asc nulls last, l.date_reception asc, l.id asc
         for update
    loop
      exit when v_remaining <= 0;
      v_take := least(r.qte_rest, v_remaining);
      update public.lots l set qte_rest = l.qte_rest - v_take where l.id = r.id;
      v_remaining := round(v_remaining - v_take, 4);
      v_consumed := v_consumed || jsonb_build_object('lotId', r.id, 'numero', r.numero, 'qty', v_take);
      v_all_lots := v_all_lots || jsonb_build_object('lotId', r.id, 'numero', r.numero, 'qty', v_take, 'articleId', v_art.id);
      insert into public.mouvements (client_id, article_id, lot_id, site_id, type, qte, pu, ref, motif)
      values (v_client, v_art.id, r.id, p_site_id, 'vente', -v_take, v_pu_ht, v_ticket, 'Vente');
    end loop;

    if v_remaining > 0 then
      v_line_missing := v_remaining;
      v_missing_total := round(v_missing_total + v_remaining, 4);
      insert into public.mouvements (client_id, article_id, lot_id, site_id, type, qte, pu, ref, motif)
      values (v_client, v_art.id, null, p_site_id, 'vente', -v_remaining, v_pu_ht, v_ticket, 'Vente sans stock');
      v_manquants := v_manquants || jsonb_build_object('articleId', v_art.id, 'qty', v_remaining);
    end if;

    if v_item.prix_ttc_fige is not null and v_item.pu_fige_ht is null then
      v_line_ttc := round(v_item.qte * v_item.prix_ttc_fige, 2);
      v_line_ht := round(v_line_ttc / (1 + v_art.tva / 100), 2);
    else
      v_line_ht := round(v_item.qte * v_pu_ht, 2);
      v_line_ttc := round(v_item.qte * v_pu_ht * (1 + v_art.tva / 100), 2);
    end if;

    v_total_ht := round(v_total_ht + v_line_ht, 2);
    v_total_ttc := round(v_total_ttc + v_line_ttc, 2);
    v_prod_ttc := round(v_prod_ttc + v_line_ttc, 2);

    v_ligne_obj := jsonb_build_object(
      'articleId', v_art.id, 'code', v_art.code, 'nom', v_art.nom,
      'qty', v_item.qte, 'pu', v_pu_ht, 'tva', v_art.tva,
      'totalHT', v_line_ht, 'totalTTC', v_line_ttc,
      'ht', v_line_ht, 'ttc', v_line_ttc,
      'lots', v_consumed, 'missing', v_line_missing
    );

    if v_has_pu_fige then
      v_cat_ttc := round(v_item.qte * v_art.pv_ht * (1 + v_art.tva / 100), 2);
      v_ecart_ligne := round(v_line_ttc - v_cat_ttc, 2);
      if abs(v_ecart_ligne) > 0.01 then
        v_ecart_prix_total := round(v_ecart_prix_total + v_ecart_ligne, 2);
        v_ecarts_prix := v_ecarts_prix || jsonb_build_object(
          'articleId', v_art.id,
          'nom', v_art.nom,
          'qte', v_item.qte,
          'puCatalogueHt', v_art.pv_ht,
          'puFigeHt', v_pu_ht,
          'ecartTtcDa', v_ecart_ligne
        );
        v_ligne_obj := v_ligne_obj || jsonb_build_object(
          'puCatalogue', v_art.pv_ht,
          'puFige', v_pu_ht,
          'ecartPrixFigeDa', v_ecart_ligne
        );
      end if;
    end if;

    v_lignes_out := v_lignes_out || v_ligne_obj;
  end loop;

  if v_emballage_da > 0 then
    v_total_ht := round(v_total_ht + v_emballage_da, 2);
    v_total_ttc := round(v_total_ttc + v_emballage_da, 2);
    v_lignes_out := v_lignes_out || jsonb_build_object(
      'type', 'emballage', 'nom', coalesce(v_emb_label, 'Emballage / Boite'),
      'tva', 0, 'totalHT', v_emballage_da, 'totalTTC', v_emballage_da,
      'ht', v_emballage_da, 'ttc', v_emballage_da
    );
  end if;

  if v_remise_da > v_total_ttc then
    raise exception 'Remise superieure au montant du panier.';
  end if;

  -- RT-03 : Contrôle plafond remise vendeur côté PostgreSQL + déblocage PIN patron vérifié côté serveur
  if v_role = 'vendeur' and v_remise_da > 0 then
    select coalesce(c.plafond_remise_vendeur_pct, 0)
      into v_plafond_remise_pct
      from public.clients c
     where c.id = v_client;

    v_remise_pct_effective := case when v_total_ttc > 0 then round((v_remise_da / v_total_ttc) * 100, 2) else 100 end;
    if v_remise_pct_effective > v_plafond_remise_pct then
      if not public.patisgest_verifier_pin_patron(v_client, p_pin_patron) then
        raise exception 'Remise vendeur (% %%) superieure au plafond autorise (% %%). Code PIN patron requis.',
          v_remise_pct_effective, v_plafond_remise_pct
          using errcode = '42501';
      end if;
    end if;

    if to_regclass('public.notifications_patron') is not null then
      insert into public.notifications_patron (
        client_id, type, severite, cible_type, cible_id, nom_produit, categorie,
        prix_saisi_da, auteur_id, auteur_nom, message
      ) values (
        v_client,
        'remise_vendeur',
        case when v_remise_pct_effective > v_plafond_remise_pct then 'warning' else 'info' end,
        'vente',
        v_sale_id::text,
        'Remise caisse ' || v_numero,
        'caisse',
        v_remise_da,
        v_auth,
        v_auteur_nom,
        'Remise vendeur de ' || v_remise_da::text || ' DA (' || v_remise_pct_effective::text || '%) sur ticket ' || v_numero ||
        case when v_remise_pct_effective > v_plafond_remise_pct then ' (validee par PIN patron)' else '' end
      );
    end if;
  end if;

  -- Prorata exact par taux de TVA réel (produits d'abord, puis emballage 0% si surplus)
  v_net_ht := v_total_ht;
  v_net_ttc := v_total_ttc;
  if v_remise_da > 0 then
    v_rem_on_prod := least(v_remise_da, v_prod_ttc);
    v_rem_on_emb := round(v_remise_da - v_rem_on_prod, 2);
    v_rem_left := v_rem_on_prod;

    select count(distinct (x->>'tva')::numeric)
      into v_b_count
      from jsonb_array_elements(v_lignes_out) x
     where x ? 'articleId' and coalesce((x->>'totalTTC')::numeric, 0) > 0;

    v_b_idx := 0;
    for v_bucket in
      select (x->>'tva')::numeric as tva_rate,
             sum((x->>'totalTTC')::numeric) as bucket_ttc
        from jsonb_array_elements(v_lignes_out) x
       where x ? 'articleId' and coalesce((x->>'totalTTC')::numeric, 0) > 0
       group by (x->>'tva')::numeric
       order by (x->>'tva')::numeric desc
    loop
      v_b_idx := v_b_idx + 1;
      if v_b_idx = v_b_count then
        v_b_ttc := round(v_rem_left, 2);
      else
        v_b_ttc := round(v_rem_on_prod * (v_bucket.bucket_ttc / nullif(v_prod_ttc, 0)), 2);
        v_b_ttc := least(v_b_ttc, v_rem_left);
      end if;
      v_rem_left := round(v_rem_left - v_b_ttc, 2);
      if v_b_ttc > 0 then
        v_b_ht := round(v_b_ttc / (1 + v_bucket.tva_rate / 100), 2);
        v_net_ht := round(v_net_ht - v_b_ht, 2);
        v_net_ttc := round(v_net_ttc - v_b_ttc, 2);
        v_lignes_out := v_lignes_out || jsonb_build_object(
          'type', 'remise',
          'nom', case when v_b_count > 1 then 'Remise caisse (TVA ' || v_bucket.tva_rate::text || '%)' else 'Remise caisse' end,
          'tva', v_bucket.tva_rate,
          'totalHT', -v_b_ht, 'totalTTC', -v_b_ttc,
          'ht', -v_b_ht, 'ttc', -v_b_ttc
        );
      end if;
    end loop;

    if v_rem_on_emb > 0 then
      v_net_ht := round(v_net_ht - v_rem_on_emb, 2);
      v_net_ttc := round(v_net_ttc - v_rem_on_emb, 2);
      v_lignes_out := v_lignes_out || jsonb_build_object(
        'type', 'remise', 'nom', 'Remise emballage',
        'tva', 0, 'totalHT', -v_rem_on_emb, 'totalTTC', -v_rem_on_emb,
        'ht', -v_rem_on_emb, 'ttc', -v_rem_on_emb
      );
    end if;
  end if;

  if not v_is_credit and jsonb_array_length(v_splits) > 0 then
    if abs(v_split_sum - v_net_ttc) > 0.05 then
      raise exception 'La somme des paiements mixtes (%) ne correspond pas au net TTC (%).', v_split_sum, v_net_ttc;
    end if;
  end if;

  update public.ventes v
     set lignes = v_lignes_out, manquants = v_manquants,
         total_ht = round(v_net_ht, 2), total_ttc = round(v_net_ttc, 2),
         remise_da = v_remise_da, emballage_da = v_emballage_da,
         emballage_libelle = v_emb_label, paiements_detail = v_splits,
         vente_a_credit = v_is_credit
   where v.id = v_sale_id
   returning coalesce(v.timbre_fiscal_da, 0) into v_timbre_da;

  if jsonb_array_length(v_ecarts_prix) > 0 and to_regclass('public.journal_audit') is not null then
    insert into public.journal_audit (
      client_id, acteur_id, acteur_email, action, table_cible, ligne_id, details
    ) values (
      v_client, v_auth, v_auteur_email, 'VENTE_HORS_LIGNE_ECART_PRIX', 'ventes', v_sale_id,
      jsonb_build_object(
        'ticket', v_ticket,
        'numero', v_numero,
        'date_vente', v_date_vente,
        'ecart_total_ttc_da', v_ecart_prix_total,
        'lignes', v_ecarts_prix
      )
    );
  end if;

  if v_phone is not null then
    insert into public.crm_clients (client_id, telephone)
    values (v_client, v_phone)
    on conflict (client_id, telephone) do nothing;

    select id into v_customer
      from public.crm_clients
     where client_id = v_client and telephone = v_phone
       for update;

    insert into public.crm_ventes (vente_id, client_id, crm_id, montant_da)
    values (v_sale_id, v_client, v_customer, round(v_net_ttc, 2))
    on conflict (vente_id) do nothing
    returning vente_id into v_awarded;

    if v_awarded is not null then
      update public.crm_clients
         set visites = visites + 1,
             total_depense_da = total_depense_da + round(v_net_ttc, 2),
             points = floor((total_depense_da + round(v_net_ttc, 2)) / 200),
             dernier_achat = greatest(coalesce(dernier_achat, v_date_vente), v_date_vente),
             updated_at = now()
       where id = v_customer and client_id = v_client;
    end if;
  end if;

  if v_is_credit then
    insert into public.credits_clients (
      client_id, vente_id, nom_debiteur, telephone, type_compte, montant_total_da, note, cree_par
    ) values (
      v_client, v_sale_id, v_debtor, v_debt_phone, v_debt_account,
      round(v_net_ttc, 2), 'Caisse ' || v_numero, v_auth
    )
    returning * into v_debt;
  end if;

  return jsonb_build_object(
    'sale_id', v_sale_id, 'numero', v_numero, 'dateVente', v_date_vente,
    'duplicate', false, 'missing', v_missing_total,
    'totalHT', round(v_net_ht, 2), 'totalTTC', round(v_net_ttc, 2),
    'remiseDa', v_remise_da, 'emballageDa', v_emballage_da,
    'timbreFiscalDa', coalesce(v_timbre_da, 0),
    'ecartPrixFigeTotalDa', v_ecart_prix_total,
    'modePaiement', v_mode, 'lines', jsonb_array_length(v_lignes_out),
    'lots', v_all_lots, 'creditId', v_debt.id
  );
end
$function$;
revoke all on function public.vendre_panier_complet(uuid, jsonb, text, text, numeric, numeric, text, jsonb, jsonb, text, text, date) from public, anon, authenticated;
grant execute on function public.vendre_panier_complet(uuid, jsonb, text, text, numeric, numeric, text, jsonb, jsonb, text, text, date) to authenticated, service_role;

create or replace function public.vendre_panier_complet(
  p_site_id uuid,
  p_lignes jsonb,
  p_ticket text,
  p_mode_paiement text,
  p_remise_da numeric,
  p_emballage_da numeric,
  p_emballage_libelle text,
  p_paiements_detail jsonb,
  p_credit jsonb,
  p_telephone text,
  p_pin_patron text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
begin
  return public.vendre_panier_complet(
    p_site_id, p_lignes, p_ticket, p_mode_paiement,
    p_remise_da, p_emballage_da, p_emballage_libelle,
    p_paiements_detail, p_credit, p_telephone, p_pin_patron, null::date
  );
end
$function$;
revoke all on function public.vendre_panier_complet(uuid, jsonb, text, text, numeric, numeric, text, jsonb, jsonb, text, text) from public, anon, authenticated;
grant execute on function public.vendre_panier_complet(uuid, jsonb, text, text, numeric, numeric, text, jsonb, jsonb, text, text) to authenticated, service_role;

create or replace function public.vendre_panier_complet(
  p_site_id uuid,
  p_lignes jsonb,
  p_ticket text,
  p_mode_paiement text default 'especes',
  p_remise_da numeric default 0,
  p_emballage_da numeric default 0,
  p_emballage_libelle text default null,
  p_paiements_detail jsonb default '[]'::jsonb,
  p_credit jsonb default null,
  p_telephone text default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
begin
  return public.vendre_panier_complet(
    p_site_id, p_lignes, p_ticket, p_mode_paiement,
    p_remise_da, p_emballage_da, p_emballage_libelle,
    p_paiements_detail, p_credit, p_telephone, null::text, null::date
  );
end
$function$;
revoke all on function public.vendre_panier_complet(uuid, jsonb, text, text, numeric, numeric, text, jsonb, jsonb, text) from public, anon, authenticated;
grant execute on function public.vendre_panier_complet(uuid, jsonb, text, text, numeric, numeric, text, jsonb, jsonb, text) to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 4. Lot C (Track 5.1) : importer_pack_patisserie_dz complet (19 produits + 16 matières),
--    persistance clients.regime_fiscal (IFU vs REEL) & option p_stock_depart
-- ---------------------------------------------------------------------------
drop function if exists public.importer_pack_patisserie_dz(text, text);
drop function if exists public.importer_pack_patisserie_dz(text, text, boolean);

create or replace function public.importer_pack_patisserie_dz(
  p_activite text default 'mixte',
  p_tva text default 'ifu_0',
  p_stock_depart boolean default false
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $fn$
declare
  v_auth uuid := auth.uid();
  v_client uuid;
  v_role text;
  v_activite text := case when p_activite = 'cake_design' then 'cake_shop' else coalesce(p_activite, 'mixte') end;
  v_tva text := case
    when p_tva in ('ifu_0', 'exonere', 'IFU') then 'ifu_0'
    when p_tva in ('reel_dz', 'reel', 'REEL') then 'reel_dz'
    else coalesce(p_tva, '')
  end;
  v_regime_fiscal text;
  v_total integer := 0;
  v_imported integer := 0;
  v_produits integer := 0;
  v_matieres integer := 0;
  v_site_id uuid;
  v_lots_init integer := 0;
  v_stock_init boolean := false;
  v_today date := (now() at time zone 'Africa/Algiers')::date;
begin
  if v_auth is null then
    raise exception 'Non authentifie.';
  end if;
  select u.client_id, u.role::text into v_client, v_role
    from public.utilisateurs u
   where u.auth_user_id = v_auth
   limit 1;
  if v_client is null then
    raise exception 'Compte introuvable.';
  end if;
  if v_role <> 'proprietaire' then
    raise exception 'Reserve au proprietaire.';
  end if;
  if v_activite not in ('mixte', 'boulangerie', 'viennoiserie', 'patisserie', 'cake_shop') then
    raise exception 'Activite invalide.';
  end if;
  if v_tva not in ('ifu_0', 'reel_dz') then
    raise exception 'Regime TVA invalide.';
  end if;

  v_regime_fiscal := case when v_tva = 'ifu_0' then 'IFU' else 'REEL' end;

  update public.clients c
     set regime_fiscal = v_regime_fiscal
   where c.id = v_client;

  with pack(code, nom, niveau, unite, seuil, prix_da, tva_reel, secteur) as (
    values
    -- 19 produits finis DZ (6 boulangerie, 4 viennoiserie, 6 pâtisserie, 3 cake_shop)
    ('PF-BGO', 'Baguette ordinaire (subventionnée)', 'produit', 'pcs', 100, 10, 0, 'boulangerie'),
    ('PF-BAG', 'Baguette améliorée / traditionnelle', 'produit', 'pcs', 60, 15, 0, 'boulangerie'),
    ('PF-PCM', 'Pain complet / céréales', 'produit', 'pcs', 20, 50, 9, 'boulangerie'),
    ('PF-KHD', 'Khobz Dar / Pain maison', 'produit', 'pcs', 20, 70, 9, 'boulangerie'),
    ('PF-MAT', 'Matlouh traditionnel', 'produit', 'pcs', 20, 60, 9, 'boulangerie'),
    ('PF-SND', 'Pain sandwich / Burger', 'produit', 'pcs', 30, 40, 9, 'boulangerie'),
    ('PF-BRI', 'Brioche artisanale', 'produit', 'pcs', 12, 160, 19, 'viennoiserie'),
    ('PF-CRO', 'Croissant au beurre', 'produit', 'pcs', 24, 60, 19, 'viennoiserie'),
    ('PF-PAC', 'Pain au chocolat', 'produit', 'pcs', 24, 70, 19, 'viennoiserie'),
    ('PF-CHP', 'Chausson aux pommes', 'produit', 'pcs', 12, 90, 19, 'viennoiserie'),
    ('PF-MIL', 'Mille-feuille vanille', 'produit', 'pcs', 12, 180, 19, 'patisserie'),
    ('PF-ECL', 'Éclair au chocolat', 'produit', 'pcs', 12, 200, 19, 'patisserie'),
    ('PF-TAR', 'Tartelette fruits', 'produit', 'pcs', 10, 240, 19, 'patisserie'),
    ('PF-BAK', 'Baklawa amandes', 'produit', 'kg', 3, 3200, 19, 'patisserie'),
    ('PF-MAK', 'Makrout el louz / miel', 'produit', 'kg', 4, 1800, 19, 'patisserie'),
    ('PF-KAL', 'Kalb El Louz', 'produit', 'pcs', 20, 120, 19, 'patisserie'),
    ('PF-ANN', 'Gâteau anniversaire (10 parts)', 'produit', 'pcs', 2, 3800, 19, 'cake_shop'),
    ('PF-BEN', 'Bento Cake personnalisé', 'produit', 'pcs', 4, 1600, 19, 'cake_shop'),
    ('PF-CUP', 'Boîte 6 Cupcakes décorés', 'produit', 'boîte', 4, 1200, 19, 'cake_shop'),
    -- 16 matières premières DZ
    ('MP-FSB', 'Farine subventionnée (sac 50 kg)', 'matiere', 'kg', 100, 20, 0, 'boulangerie'),
    ('MP-FAR', 'Farine libre T45 / T55 pâtissière', 'matiere', 'kg', 25, 95, 9, 'commun'),
    ('MP-SEM', 'Semoule fine / moyenne / grosse', 'matiere', 'kg', 25, 115, 9, 'commun'),
    ('MP-LEV', 'Levure boulangère fraîche', 'matiere', 'kg', 3, 420, 9, 'boulangerie'),
    ('MP-AME', 'Améliorant pain boulanger', 'matiere', 'kg', 2, 1400, 19, 'boulangerie'),
    ('MP-BEU', 'Beurre de tourage / pâtissier', 'matiere', 'kg', 10, 950, 19, 'commun'),
    ('MP-SME', 'Smen / Beurre clarifié', 'matiere', 'kg', 5, 1200, 19, 'patisserie'),
    ('MP-SUC', 'Sucre cristallisé', 'matiere', 'kg', 15, 110, 9, 'commun'),
    ('MP-LAI', 'Lait entier', 'matiere', 'L', 12, 90, 9, 'commun'),
    ('MP-OEU', 'Œufs frais (plateau 30)', 'matiere', 'pcs', 60, 22, 9, 'commun'),
    ('MP-AMA', 'Amandes blanchies / mondées', 'matiere', 'kg', 5, 2050, 19, 'patisserie'),
    ('MP-PIS', 'Pistaches décortiquées', 'matiere', 'kg', 2, 3600, 19, 'patisserie'),
    ('MP-MIE', 'Miel pur', 'matiere', 'kg', 4, 750, 9, 'patisserie'),
    ('MP-MAZ', 'Eau de fleur d''oranger (Mazhar)', 'matiere', 'L', 4, 320, 19, 'patisserie'),
    ('MP-CHO', 'Chocolat noir pâtissier', 'matiere', 'kg', 4, 1800, 19, 'commun'),
    ('MP-CRE', 'Crème fraîche 35 %', 'matiere', 'L', 6, 780, 19, 'commun')
  ),
  selection as (
    select
      code,
      nom,
      niveau,
      unite,
      seuil::numeric(12,3) as seuil,
      case
        when v_tva = 'ifu_0' then prix_da::numeric
        else round((prix_da::numeric / (1 + tva_reel::numeric / 100))::numeric, 2)
      end as pv_ht,
      case when v_tva = 'ifu_0' then 0 else tva_reel end::numeric(5,2) as tva
    from pack
    where v_activite = 'mixte' or secteur = 'commun' or secteur = v_activite
  ),
  insere as (
    insert into public.articles (
      client_id, code, nom, niveau, unite, seuil, pv_ht, tva, allergenes, traces
    )
    select v_client, code, nom, niveau, unite, seuil, pv_ht, tva,
           '{}'::text[], '{}'::text[]
      from selection
    on conflict (client_id, code) do nothing
    returning 1
  )
  select
    (select count(*)::int from selection),
    (select count(*)::int from insere),
    (select count(*)::int from selection where niveau = 'produit'),
    (select count(*)::int from selection where niveau = 'matiere')
    into v_total, v_imported, v_produits, v_matieres;

  if coalesce(p_stock_depart, false) then
    select s.id into v_site_id
      from public.sites s
     where s.client_id = v_client
     order by (s.type = 'boutique') desc, s.created_at asc
     limit 1;

    if v_site_id is not null then
      with init_lots as (
        insert into public.lots (
          client_id, article_id, site_id, numero, qte_init, qte_rest, pu, date_reception, ref
        )
        select
          v_client,
          a.id,
          v_site_id,
          'INIT-' || a.code,
          greatest(coalesce(a.seuil, 1), 1),
          greatest(coalesce(a.seuil, 1), 1),
          coalesce(a.pv_ht, 0),
          v_today,
          'stock-depart-pack-dz'
        from public.articles a
        where a.client_id = v_client
          and a.code like any (array['PF-%', 'MP-%'])
          and not exists (
            select 1 from public.lots l
             where l.client_id = v_client and l.article_id = a.id
          )
        on conflict do nothing
        returning 1
      )
      select count(*)::int into v_lots_init from init_lots;

      update public.clients c
         set stock_initialise = true
       where c.id = v_client;
    end if;
  end if;

  select coalesce(c.stock_initialise, false)
    into v_stock_init
    from public.clients c
   where c.id = v_client;

  return jsonb_build_object(
    'ok', true,
    'imported', v_imported,
    'total', v_total,
    'produits', v_produits,
    'matieres', v_matieres,
    'client_id', v_client,
    'activite', v_activite,
    'tva', v_tva,
    'regime_fiscal', v_regime_fiscal,
    'stock_initialise', v_stock_init,
    'lots_initiaux', v_lots_init
  );
end;
$fn$;
revoke all on function public.importer_pack_patisserie_dz(text, text, boolean) from public, anon, authenticated;
grant execute on function public.importer_pack_patisserie_dz(text, text, boolean) to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 5. Bump app_schema_version -> 73
-- ---------------------------------------------------------------------------
insert into public.app_schema_version (id, version) values (1, 73)
on conflict (id) do update
  set version = greatest(public.app_schema_version.version, excluded.version),
      applique_le = now();

commit;
```

### `patisgest-app/supabase/74-hotfix-pilote-securite-caisse.sql`

> **Rôle / Sprint :** Hotfix 3.1 — Suppression surcharge 2 args Pack DZ & Marqueur idempotent valider_tiroir_jour (v74)

- **Lignes :** 140 · **Taille :** 7034 octets · **SHA-256 :** `d92553910ebe24d742425d1fa868f2dccdc62b536b4df8e557f6ddf9ce0ad271`

```sql
-- Migration 74 — Hotfix 3.1 Pre-Flight Pilote Mono-Site (PâtisGest)
--
-- Corrige de manière 100 % idempotente les 2 anomalies SQL détectées lors du
-- contrôle pre-flight avant déploiement pilote :
--   1. Suppression de l'ancienne surcharge 2 arguments de
--      public.importer_pack_patisserie_dz(text, text) qui entrait en collision
--      avec la surcharge 3 arguments (text, text, boolean default false) livrée
--      en migration 73 lors d'un appel à 2 paramètres.
--   2. Alignement du marqueur idempotent dans public.valider_tiroir_jour sur
--      la forme attendue par le garde-fou historique 62-suite-pro-dz.sql afin
--      qu'un rejeu SQL n'injecte jamais une double déduction des avances
--      salariales déjà prises en compte par patisgest_synthese_jour_caisse.
--   3. Incrémentation app_schema_version -> 74.

begin;

-- ---------------------------------------------------------------------------
-- 1. Supprimer la surcharge 2 arguments obsolète d'importer_pack_patisserie_dz
--    (la version 3 arguments avec default false de la migration 73 couvre les
--    appels à 2 comme à 3 arguments sans ambiguïté PostgreSQL).
-- ---------------------------------------------------------------------------
drop function if exists public.importer_pack_patisserie_dz(text, text);

-- ---------------------------------------------------------------------------
-- 2. Restaurer le marqueur idempotent exact dans valider_tiroir_jour
--    (évite toute double déduction d'avances_tiroir_jour en cas de rejeu 62)
-- ---------------------------------------------------------------------------
create or replace function public.valider_tiroir_jour(
  p_date date,
  p_site_id uuid,
  p_fond_initial numeric,
  p_especes_comptees numeric,
  p_attendu numeric default 0,
  p_note text default ''
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $fn$
declare
  v_auth uuid := auth.uid();
  v_client uuid;
  v_role text;
  v_site_client uuid;
  v_existing int;
  v_revision int;
  v_syn jsonb;
  v_attendu_effectif numeric := 0;
  v_bilan jsonb;
  v_id uuid;
  v_today date := (now() at time zone 'Africa/Algiers')::date;
begin
  if v_auth is null then raise exception 'Non authentifie.'; end if;
  select u.client_id, u.role::text into v_client, v_role
    from public.utilisateurs u where u.auth_user_id = v_auth limit 1;
  if v_client is null then raise exception 'Compte introuvable.'; end if;
  if v_role not in ('proprietaire', 'vendeur') then
    raise exception 'Comptage tiroir reserve au comptoir.' using errcode = '42501';
  end if;
  if not coalesce((public.patisgest_verifier_acces_equipe()->>'autorise')::boolean, false) then
    raise exception 'Acces equipe suspendu.' using errcode = '42501';
  end if;
  perform public.patisgest_exiger_modules(array['cloture']);

  if p_date is null or p_date > v_today then raise exception 'Date invalide.'; end if;
  if p_site_id is null then raise exception 'Site obligatoire.'; end if;
  if p_fond_initial is null or p_fond_initial < 0 then raise exception 'Fond initial invalide.'; end if;
  if p_especes_comptees is null or p_especes_comptees < 0 then raise exception 'Montant compte invalide.'; end if;

  select s.client_id into v_site_client from public.sites s where s.id = p_site_id;
  if v_site_client is distinct from v_client then raise exception 'Site hors perimetre.'; end if;
  if not public.patisgest_site_autorise(p_site_id) then
    raise exception 'Site non autorise.' using errcode = '42501';
  end if;

  perform pg_advisory_xact_lock(
    hashtextextended(v_client::text || ':tiroir:' || p_site_id::text || ':' || p_date::text, 0)
  );

  v_syn := public.patisgest_synthese_jour_caisse(v_client, p_site_id, p_date, p_fond_initial, null);
  v_attendu_effectif := (v_syn->>'especes_attendues')::numeric;

  select coalesce(max(c.revision), 0) into v_existing
    from public.clotures c
   where c.client_id = v_client and c.site_id = p_site_id and c.date_cloture = p_date;
  v_revision := v_existing + 1;

  v_bilan := jsonb_build_object(
    'fond_ouverture', round(p_fond_initial::numeric, 2),
    'ventes_brut_ttc_da', (v_syn->>'ventes_brut_ttc_da')::numeric,
    'avoirs_ttc_da', (v_syn->>'avoirs_ttc_da')::numeric,
    'cakes_encaissements_especes_da', (v_syn->>'cakes_encaissements_especes_da')::numeric,
    'cakes_remboursements_especes_da', (v_syn->>'cakes_remboursements_especes_da')::numeric,
    'cakes_encaissements_ttc_da', (v_syn->>'cakes_encaissements_ttc_da')::numeric,
    'ca_net_ttc_da', (v_syn->>'ca_net_ttc_da')::numeric,
    'ventes_especes_da', (v_syn->>'ventes_especes_da')::numeric,
    'ventes_carte_da', (v_syn->>'ventes_carte_da')::numeric,
    'ventes_mobile_da', (v_syn->>'ventes_mobile_da')::numeric,
    'ventes_cheque_virement_da', (v_syn->>'ventes_cheque_virement_da')::numeric,
    'ventes_credit_da', (v_syn->>'ventes_credit_da')::numeric,
    'timbre_fiscal_da', (v_syn->>'timbre_fiscal_da')::numeric,
    'avoirs_especes_da', (v_syn->>'avoirs_especes_da')::numeric,
    'remboursements_especes_da', (v_syn->>'avoirs_especes_da')::numeric,
    'reglements_credits_especes_da', (v_syn->>'reglements_credits_especes_da')::numeric,
    'sorties_tiroir_da', (v_syn->>'sorties_tiroir_da')::numeric,
    'especes_attendues_hors_timbre_da', (v_syn->>'especes_attendues_hors_timbre_da')::numeric,
    'especes_attendues', v_attendu_effectif,
    'attendu_tiroir_hors_timbre_da', (v_syn->>'attendu_tiroir_hors_timbre_da')::numeric,
    'attendu_tiroir_da', (v_syn->>'attendu_tiroir_da')::numeric,
    'especes_comptees', round(p_especes_comptees::numeric, 2),
    'ecart', round((p_especes_comptees - (p_fond_initial + v_attendu_effectif))::numeric, 2),
    'note', left(trim(coalesce(p_note, '')), 250),
    'avances_salariales_da', public.avances_tiroir_jour(p_site_id,p_date), 'source', case when v_role = 'vendeur' then 'vendeur_aveugle' else 'cloture_patron' end,
    'valide_at', now()
  );

  insert into public.clotures (client_id, date_cloture, site_id, revision, lignes, caisse_bilan)
  values (v_client, p_date, p_site_id, v_revision, '[]'::jsonb, v_bilan)
  returning id into v_id;

  if v_role = 'vendeur' then
    return jsonb_build_object('id', v_id, 'revision', v_revision, 'blind', true);
  end if;
  return jsonb_build_object('id', v_id, 'revision', v_revision, 'caisse_bilan', v_bilan);
end
$fn$;
revoke all on function public.valider_tiroir_jour(date, uuid, numeric, numeric, numeric, text) from public, anon, authenticated;
grant execute on function public.valider_tiroir_jour(date, uuid, numeric, numeric, numeric, text) to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 3. Bump app_schema_version -> 74
-- ---------------------------------------------------------------------------
insert into public.app_schema_version (id, version) values (1, 74)
on conflict (id) do update
  set version = greatest(public.app_schema_version.version, excluded.version),
      applique_le = now();

commit;
```

### Entrées exactes à ajouter dans `patisgest-app/migrations/repetition.json` (`main_hors_serie`)

```json
[
  {
    "file": "71-verite-caisse-et-antivol.sql",
    "sha256": "103d201e6228dc7238567372db558b5cd212248f224c2f7896dd66d51a68275d",
    "hors_fixture_pilote": true,
    "note": "Sprint 1 Vérité Comptable Unique & Anti-Vol Caissier (ML-09..16, RT-01..04) : patisgest_synthese_jour_caisse + RPC synthese_jour_caisse, site_id obligatoire sur règlements crédits, zéro double déduction sorties_tiroir, avoirs propriétaire-seul avec prorata remise et mode echange neutre, vue vendeur_ventes plafonnée à 3 tickets, plafonds sorties_tiroir et remise vendeur avec PIN patron vérifié côté serveur, version 71."
  },
  {
    "file": "72-cakes-labo-stock-couts.sql",
    "sha256": "03d538a73bc2be7b4a897cc0f8c03a2b1c3008ebc6e6eb167c3e1b754c75f568",
    "hors_fixture_pilote": true,
    "note": "Sprint 2 Comptoir-Labo, Commandes Gâteaux & Précision Matières/Coûts (ML-01..08, ML-17, Track 2) : persistance DB frais/caution/paiements gâteaux + synthèse journalière sans double-compte acompte + déduction lot OF à la livraison + seuil 30 % TTC + édition/annulation contrôlées + code_suivi vitrine + avancement labo DB + précision 6 décimales + lots historiques préservés + héritage PU labo prix_a_valider + fournisseur_id historique_prix + coût OF complet MO/manquants/pertes, version 72."
  },
  {
    "file": "73-terrain-dz-offline-securite.sql",
    "sha256": "e987a77d2f5dc18db81200052a6acf5e9375055d7132c09b7f9f463807465b8a",
    "hors_fixture_pilote": true,
    "note": "Sprint 3 Mode Hors-Ligne Fiable, Terrain DZ & Sécurité Pilote Mono-Site (ML-20, Track 5.1, Lot D.4) : vendre_panier_complet avec date_vente_originale (<=7j) et pu_fige/prix_ttc_fige tracé en journal_audit, importer_pack_patisserie_dz persistant regime_fiscal (IFU/REEL) + 35 articles DZ + stock_initialise/p_stock_depart, quota vitrine Rush Aïd configurable (clients.vitrine_max_commandes_heure défaut 120/h), version 73."
  },
  {
    "file": "74-hotfix-pilote-securite-caisse.sql",
    "sha256": "d92553910ebe24d742425d1fa868f2dccdc62b536b4df8e557f6ddf9ce0ad271",
    "hors_fixture_pilote": true,
    "note": "Hotfix 3.1 Pre-Flight Pilote Mono-Site : suppression de la surcharge 2 arguments obsolète d'importer_pack_patisserie_dz, alignement du marqueur idempotent valider_tiroir_jour pour le rejeu 62-suite-pro-dz.sql, version 74."
  }
]
```


### `patisgest-app/src/lib/schema-version.ts`

> **Rôle / Sprint :** Constantes VERSION_SCHEMA_REQUISE = 74 / VERSION_SCHEMA_MINIMALE = 74

- **Lignes :** 46 · **Taille :** 1966 octets · **SHA-256 :** `2c73127f2653b5eaf1de93627d4d8a36ccc992b19aebf9eccb4f701f88351c04`

```ts
/**
 * Revue F-19 : l'application refuse de fonctionner contre un schéma plus ancien
 * que celui qu'elle attend. Pur (sans Supabase) pour être testable.
 */

/**
 * Version de schéma attendue par ce build.
 *
 * Doit suivre la dernière migration livrée : la vérification de démarrage
 * existait depuis la 37 mais n'a jamais été mise à jour, si bien qu'une base
 * arrêtée à la 37 passait pour à jour et que les correctifs de sécurité des
 * migrations 38 à 59 n'étaient jamais exigés.
 */
export const VERSION_SCHEMA_REQUISE = 74;
/** La migration 74 supprime la surcharge 2 args d'importer_pack_patisserie_dz et verrouille l'idempotence de valider_tiroir_jour. */
export const VERSION_SCHEMA_MINIMALE = 74;

export type VerificationSchema =
  | { ok: true; version: number }
  | { ok: false; raison: "absent" | "ancien"; version: number | null; message: string };

/**
 * `ligne` : résultat de `select version from app_schema_version`, `null` si
 * aucune ligne ou table absente (`erreur` renseignée).
 */
export function verifierVersionSchema(
  ligne: { version: unknown } | null,
  erreur: { code?: string } | null,
  requise: number = VERSION_SCHEMA_REQUISE,
): VerificationSchema {
  const absent = (message: string): VerificationSchema => ({ ok: false, raison: "absent", version: null, message });
  if (erreur) return absent(`Base non à jour : la table de version est absente (appliquer la migration ${requise}).`);
  if (!ligne) return absent(`Base non à jour : aucune version de schéma enregistrée (appliquer la migration ${requise}).`);
  const version = Number(ligne.version);
  if (!Number.isInteger(version)) return absent("Version de schéma illisible.");
  if (version < requise) {
    return {
      ok: false,
      raison: "ancien",
      version,
      message: `Base en version ${version}, application attend ${requise} : appliquer les migrations manquantes avant usage.`,
    };
  }
  return { ok: true, version };
}
```

---

## 4. SUITES DE TESTS AUTOMATISÉS COMPLÈTES (100 % VERBATIM — ZÉRO OMISSION)


### `patisgest-app/tests/sprint1-verite-caisse-antivol.test.mjs`

> **Rôle / Sprint :** Suite de preuves Sprint 1 (8/8 PASS sur PGlite réel)

- **Lignes :** 930 · **Taille :** 37503 octets · **SHA-256 :** `59e97d1a15cd8a47f315eca327e937a1a89515bdecfde55e060cffbcb94e2410`

```js
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { creerChaineActive } from './support/chaine-active.mjs';
import {
  computeDailyCashTruth,
  extractSalePaymentBreakdown,
  parseSyntheseJourCaisse,
} from '../src/lib/daily-cash-truth.ts';
import { computeCashReconciliation } from '../src/lib/reconciliation.ts';
import { buildDzEveningZTicket } from '../src/lib/dz-terrain-engine.ts';
import { buildMultiBoutiqueAnalytics } from '../src/lib/multi-boutique-analytics.ts';
import {
  buildMonthlySigReport,
  createDefaultMonthlyFinanceConfig,
} from '../src/lib/monthly-finance.ts';
import {
  computeCartNetWithMixedBoxes,
  computeMixedBoxesSummary,
  createMixedBoxEntry,
} from '../src/lib/mixed-box-cart.ts';
import { calculerTimbreFiscalDz } from '../src/lib/fiscalite-dz.ts';
import {
  controleEquilibre,
  ecrituresComptables,
  entetesComptables,
} from '../src/lib/export-comptable.ts';
import {
  purgeSensitiveStorage,
  scopedStorageKey,
  stripOwnerSecretsForLocalCache,
} from '../src/lib/client-storage-isolation.ts';
import { essaiActif, modeGratuit, paiementActif } from '../src/lib/licence-mode.ts';

/*
 * SPRINT 1 — PREUVES AUTOMATISÉES : VÉRITÉ COMPTABLE UNIQUE (ML-09..16)
 *            & ANTI-VOL CAISSIER / LICENCE (RT-01..07)
 *
 * Reproduit à l'identique la journée test du Track 1.3 sur la chaîne SQL
 * PGlite 01→71 ET sur tous les moteurs TypeScript (daily-cash-truth,
 * reconciliation, dz-terrain-engine, multi-boutique-analytics, monthly-finance),
 * prouvant la convergence exacte vers :
 *   - 17 300 DA tiroir attendu (hors timbre) / 17 438 DA (avec timbre LF 2026 = 138 DA)
 *   - 16 800 DA CA Net TTC
 */

const CLIENT = '10101010-1010-4010-8010-101010101071';
const SHOP = '20202020-2020-4020-8020-202020202001';
const LABO = '20202020-2020-4020-8020-202020202002';

const U_OWNER = '30303030-3030-4030-8030-303030303001';
const A_OWNER = '40404040-4040-4040-8040-404040404001';
const U_SELLER = '30303030-3030-4030-8030-303030303002';
const A_SELLER = '40404040-4040-4040-8040-404040404002';

const ART_1000 = '50505050-5050-4050-8050-505050505001';
const ART_2400 = '50505050-5050-4050-8050-505050505002';
const ART_3000 = '50505050-5050-4050-8050-505050505003';

const LOT_1000 = '60606060-6060-4060-8060-606060606001';
const LOT_2400 = '60606060-6060-4060-8060-606060606002';
const LOT_3000 = '60606060-6060-4060-8060-606060606003';

let etat;
let todayIso;

async function asRole(db, authUid, fn) {
  await db.exec('begin');
  try {
    await db.exec(
      `set local role authenticated; select set_config('test.uid','${authUid}',true)`,
    );
    const res = await fn();
    await db.exec('commit');
    return res;
  } catch (err) {
    await db.exec('rollback');
    throw err;
  }
}

function isoDateOnly(val) {
  if (val instanceof Date) return val.toISOString().slice(0, 10);
  return String(val).slice(0, 10);
}

before(async () => {
  etat = await creerChaineActive();
  const { db } = etat;
  const d = await db.query(
    `select to_char((now() at time zone 'Africa/Algiers')::date, 'YYYY-MM-DD') as d`,
  );
  todayIso = d.rows[0].d;

  await db.exec(`
    insert into auth.users (id, email) values
      ('${A_OWNER}', 'patron-s1@test.dz'),
      ('${A_SELLER}', 'vendeur-s1@test.dz');
    insert into public.clients (id, nom) values
      ('${CLIENT}', 'Pâtisserie Sprint 1');
    insert into public.sites (id, client_id, nom, type) values
      ('${SHOP}', '${CLIENT}', 'Boutique Hydra', 'boutique'),
      ('${LABO}', '${CLIENT}', 'Labo Central', 'laboratoire');
    insert into public.utilisateurs (id, client_id, auth_user_id, email, nom, role) values
      ('${U_OWNER}', '${CLIENT}', '${A_OWNER}', 'patron-s1@test.dz', 'Patron S1', 'proprietaire'),
      ('${U_SELLER}', '${CLIENT}', '${A_SELLER}', 'vendeur-s1@test.dz', 'Vendeur S1', 'vendeur');
    insert into public.equipe_sites (utilisateur_id, site_id) values
      ('${U_OWNER}', '${SHOP}'), ('${U_OWNER}', '${LABO}'),
      ('${U_SELLER}', '${SHOP}');
    insert into public.articles (id, client_id, code, nom, niveau, unite, pv_ht, tva) values
      ('${ART_1000}', '${CLIENT}', 'GAT-1000', 'Gâteau Individuel', 'produit', 'piece', 1000, 0),
      ('${ART_2400}', '${CLIENT}', 'BOITE-2400', 'Boîte Pâtisserie 2400', 'produit', 'boite', 2400, 0),
      ('${ART_3000}', '${CLIENT}', 'PLAT-3000', 'Plateau Café 3000', 'produit', 'plateau', 3000, 0);
    insert into public.lots (id, client_id, article_id, site_id, numero, qte_init, qte_rest, pu, date_reception) values
      ('${LOT_1000}', '${CLIENT}', '${ART_1000}', '${SHOP}', 'L-S1-1', 100, 100, 350, '${todayIso}'),
      ('${LOT_2400}', '${CLIENT}', '${ART_2400}', '${SHOP}', 'L-S1-2', 50, 50, 900, '${todayIso}'),
      ('${LOT_3000}', '${CLIENT}', '${ART_3000}', '${SHOP}', 'L-S1-3', 50, 50, 1100, '${todayIso}');
  `);
});

after(async () => {
  if (etat?.db) await etat.db.close();
});

test('TRACK 1.3 (ML-09, ML-10, ML-12, ML-13, ML-14, ML-15) : convergence 17 300 DA tiroir (17 438 DA avec timbre 138 DA) & 16 800 DA CA Net TTC en SQL et sur toute la pile TS', async () => {
  const { db, version } = etat;
  assert.ok(version >= 71, 'la chaîne active doit être au moins en version 71');

  const FOND = 5000;
  let firstCashSaleId = null;

  // 1) 10 ventes de 1 000 DA cash (10 × 1 000 = 10 000 DA ; timbre = 10 × 10 = 100 DA)
  for (let i = 1; i <= 10; i++) {
    const res = await asRole(db, A_SELLER, async () => {
      const r = await db.query(
        `select public.vendre_panier_complet($1::uuid, $2::jsonb, $3::text, 'especes', 0, 0, null, null, null, null, null) as res`,
        [SHOP, JSON.stringify([{ articleId: ART_1000, qte: 1 }]), `T13-CASH-${i}`],
      );
      return r.rows[0].res;
    });
    assert.equal(Number(res.totalTTC), 1000);
    assert.equal(Number(res.timbreFiscalDa), 10);
    if (i === 1) firstCashSaleId = res.sale_id;
  }

  // 2) Boîte 1 : 2 400 DA cash (timbre = 24 DA)
  const box1 = await asRole(db, A_SELLER, async () => {
    const r = await db.query(
      `select public.vendre_panier_complet($1::uuid, $2::jsonb, 'T13-BOITE-1', 'especes', 0, 0, null, null, null, null, null) as res`,
      [SHOP, JSON.stringify([{ articleId: ART_2400, qte: 1 }])],
    );
    return r.rows[0].res;
  });
  assert.equal(Number(box1.totalTTC), 2400);
  assert.equal(Number(box1.timbreFiscalDa), 24);

  // 3) Boîte 2 mixte : 1 400 DA cash + 1 000 DA BaridiMob (mobile) — timbre uniquement sur 1 400 DA cash = 14 DA
  const box2Split = [
    { mode: 'especes', amountDa: 1400 },
    { mode: 'mobile', amountDa: 1000 },
  ];
  const box2 = await asRole(db, A_SELLER, async () => {
    const r = await db.query(
      `select public.vendre_panier_complet($1::uuid, $2::jsonb, 'T13-BOITE-2-MIX', 'especes', 0, 0, null, $3::jsonb, null, null, null) as res`,
      [SHOP, JSON.stringify([{ articleId: ART_2400, qte: 1 }]), JSON.stringify(box2Split)],
    );
    return r.rows[0].res;
  });
  assert.equal(Number(box2.totalTTC), 2400);
  assert.equal(Number(box2.timbreFiscalDa), 14, 'timbre LF 2026 uniquement sur la part espèces (1 400 DA => 14 DA)');

  // 4) 1 vente à crédit 3 000 DA (0 DA encaissé en caisse, 0 DA timbre)
  const creditSale = await asRole(db, A_SELLER, async () => {
    const r = await db.query(
      `select public.vendre_panier_complet($1::uuid, $2::jsonb, 'T13-CREDIT-1', 'cheque_virement', 0, 0, null, null, $3::jsonb, null, null) as res`,
      [
        SHOP,
        JSON.stringify([{ articleId: ART_3000, qte: 1 }]),
        JSON.stringify({ nomDebiteur: 'Café Track 1.3', telephone: '0550123456', typeCompte: 'cafe_entreprise' }),
      ],
    );
    return r.rows[0].res;
  });
  assert.equal(Number(creditSale.totalTTC), 3000);
  assert.equal(Number(creditSale.timbreFiscalDa), 0);
  assert.ok(creditSale.creditId, 'le crédit doit être créé atomiquement');

  // ML-09 : refuser p_site_id = null sur enregistrer_reglement_credit
  await assert.rejects(
    asRole(db, A_SELLER, () =>
      db.query(
        `select public.enregistrer_reglement_credit($1::uuid, 1000, 'Sans site', 'especes', null)`,
        [creditSale.creditId],
      ),
    ),
    /Site obligatoire/i,
  );

  // 5) Règlement partiel crédit : 1 000 DA cash rattaché à SHOP (ML-09)
  const reglement = await asRole(db, A_SELLER, async () => {
    const r = await db.query(
      `select public.enregistrer_reglement_credit($1::uuid, 1000, 'Acompte espece', 'especes', $2::uuid) as res`,
      [creditSale.creditId, SHOP],
    );
    return r.rows[0].res;
  });
  assert.equal(Number(reglement.montant_regle_da), 1000);
  assert.equal(reglement.site_id, SHOP);

  // 6) 1 sortie tiroir : 1 500 DA (achat_marche, sous le plafond vendeur 2 000 DA)
  await asRole(db, A_SELLER, async () => {
    await db.query(
      `insert into public.sorties_tiroir (id, client_id, site_id, date_sortie, categorie, libelle, montant_da)
       values ('sortie-t13-1', $1, $2, $3::date, 'achat_marche', 'Achat oeufs marche', 1500)`,
      [CLIENT, SHOP, todayIso],
    );
  });

  // 7) 1 avoir : 1 000 DA sur la 1ère vente cash (RT-04 : vendeur bloqué, patron autorisé)
  await assert.rejects(
    asRole(db, A_SELLER, () =>
      db.query(
        `select public.enregistrer_avoir_article($1::uuid, 'destruction', 'Tentative vendeur', 1, $2::uuid)`,
        [firstCashSaleId, ART_1000],
      ),
    ),
    /reservee au proprietaire/i,
  );
  const avoir = await asRole(db, A_OWNER, async () => {
    const r = await db.query(
      `select public.enregistrer_avoir_article($1::uuid, 'destruction', 'Gateau abime', 1, $2::uuid) as res`,
      [firstCashSaleId, ART_1000],
    );
    return r.rows[0].res;
  });
  assert.equal(Number(avoir.total_ttc), 1000);

  // --- VÉRIFICATION 1 : Fonction SQL canonique hors timbre (Track 1.3 strict) ---
  const sqlHorsTimbre = (
    await db.query(
      `select public.patisgest_synthese_jour_caisse($1::uuid, $2::uuid, $3::date, $4::numeric, false) as res`,
      [CLIENT, SHOP, todayIso, FOND],
    )
  ).rows[0].res;

  assert.equal(Number(sqlHorsTimbre.ventes_brut_ttc_da), 17800);
  assert.equal(Number(sqlHorsTimbre.avoirs_ttc_da), 1000);
  assert.equal(Number(sqlHorsTimbre.ca_net_ttc_da), 16800, 'CA Net TTC SQL doit être 16 800 DA');
  assert.equal(Number(sqlHorsTimbre.ventes_especes_da), 13800);
  assert.equal(Number(sqlHorsTimbre.ventes_mobile_da), 1000);
  assert.equal(Number(sqlHorsTimbre.ventes_credit_da), 3000);
  assert.equal(Number(sqlHorsTimbre.reglements_credits_especes_da), 1000);
  assert.equal(Number(sqlHorsTimbre.sorties_tiroir_da), 1500);
  assert.equal(Number(sqlHorsTimbre.avoirs_especes_da), 1000);
  assert.equal(Number(sqlHorsTimbre.attendu_tiroir_hors_timbre_da), 17300, 'Tiroir attendu hors timbre doit être 17 300 DA');
  assert.equal(Number(sqlHorsTimbre.attendu_tiroir_da), 17300);

  // --- VÉRIFICATION 2 : RPC propriétaire synthese_jour_caisse (avec timbre LF 2026 = 138 DA) ---
  // RT-01 : le vendeur ne peut pas lire la synthèse journalière !
  await assert.rejects(
    asRole(db, A_SELLER, () =>
      db.query(`select public.synthese_jour_caisse($1::uuid, $2::date, $3::numeric)`, [SHOP, todayIso, FOND]),
    ),
    /reservee au proprietaire/i,
  );
  const sqlAvecTimbre = await asRole(db, A_OWNER, async () => {
    const r = await db.query(
      `select public.synthese_jour_caisse($1::uuid, $2::date, $3::numeric) as res`,
      [SHOP, todayIso, FOND],
    );
    return r.rows[0].res;
  });
  assert.equal(Number(sqlAvecTimbre.timbre_fiscal_da), 138, 'Timbre LF 2026 = 10*10 + 24 + 14 = 138 DA');
  assert.equal(Number(sqlAvecTimbre.ca_net_ttc_da), 16800, 'Le timbre fiscal ne gonfle pas le CA Net TTC');
  assert.equal(Number(sqlAvecTimbre.attendu_tiroir_hors_timbre_da), 17300);
  assert.equal(Number(sqlAvecTimbre.attendu_tiroir_da), 17438, 'Tiroir attendu avec timbre LF 2026 = 17 300 + 138 = 17 438 DA');

  // --- VÉRIFICATION 3 : valider_tiroir_jour (patron) ---
  const valPatron = await asRole(db, A_OWNER, async () => {
    const r = await db.query(
      `select public.valider_tiroir_jour($1::date, $2::uuid, $3::numeric, 17438, 0, 'Cloture Track 1.3') as res`,
      [todayIso, SHOP, FOND],
    );
    return r.rows[0].res;
  });
  assert.equal(Number(valPatron.caisse_bilan.attendu_tiroir_hors_timbre_da), 17300);
  assert.equal(Number(valPatron.caisse_bilan.attendu_tiroir_da), 17438);
  assert.equal(Number(valPatron.caisse_bilan.ca_net_ttc_da), 16800);
  assert.equal(Number(valPatron.caisse_bilan.ecart), 0);

  // --- VÉRIFICATION 4 : ML-10 trigger suite_cloture_avances (même si sortiesEspeces=1500 passé dans caisse_bilan) ---
  const clotureTrigger = await db.query(
    `insert into public.clotures (client_id, date_cloture, site_id, revision, lignes, caisse_bilan)
     values ($1, $2::date, $3, 99, '[]'::jsonb, $4::jsonb)
     returning caisse_bilan`,
    [
      CLIENT,
      todayIso,
      SHOP,
      JSON.stringify({ fondInitial: FOND, sortiesEspeces: 1500, especesComptees: 17438 }),
    ],
  );
  const bilanTrig = clotureTrigger.rows[0].caisse_bilan;
  assert.equal(Number(bilanTrig.sorties_tiroir_da), 1500);
  assert.equal(Number(bilanTrig.attendu_tiroir_hors_timbre_da), 17300, 'ML-10 : zéro double déduction des sorties_tiroir');
  assert.equal(Number(bilanTrig.attendu_tiroir_da), 17438);
  assert.equal(Number(bilanTrig.ecart), 0);

  // --- VÉRIFICATION 5 : Convergence 100 % sur TOUTE la pile TypeScript ---
  const dbVentes = (
    await db.query(
      `select id, total_ttc, mode_paiement, paiements_detail, vente_a_credit, timbre_fiscal_da, date_vente, lignes
         from public.ventes
        where client_id = $1 and site_id = $2 and date_vente = $3::date`,
      [CLIENT, SHOP, todayIso],
    )
  ).rows;

  const tsCanonical = computeDailyCashTruth({
    fondInitialDa: FOND,
    ventes: dbVentes.map((v) => ({
      id: v.id,
      totalTtc: Number(v.total_ttc),
      modePaiement: v.mode_paiement,
      paiementsDetail: v.paiements_detail,
      venteACredit: Boolean(v.vente_a_credit),
      timbreFiscalDa: Number(v.timbre_fiscal_da ?? 0),
    })),
    avoirs: [{ totalTtc: 1000, modeRetour: 'destruction', modeRemboursement: 'especes' }],
    reglementsCredits: [{ montantDa: 1000, modeReglement: 'especes' }],
    sortiesTiroir: [{ amountDa: 1500, category: 'achat_marche' }],
  });
  const parsedFromSql = parseSyntheseJourCaisse(sqlAvecTimbre);
  assert.deepEqual(tsCanonical, parsedFromSql, 'computeDailyCashTruth et parseSyntheseJourCaisse(SQL) doivent être rigoureusement identiques champ pour champ');

  // Reconciliation TS (avec et sans synthèse serveur pré-remplie)
  const recon = computeCashReconciliation(
    [
      {
        id: 'clot-t13',
        date: todayIso,
        siteId: SHOP,
        revision: 1,
        lignes: [],
        caisseBilan: {
          fondInitial: FOND,
          sortiesEspeces: 1500, // même si fourni en double, sorties_tiroir_da prime (ML-10)
          especesComptees: 17438,
          sorties_tiroir_da: 1500,
          reglements_credits_especes_da: 1000,
          remboursements_especes_da: 1000,
          timbre_fiscal_da: 138,
        },
      },
    ],
    dbVentes.map((v) => ({
      siteId: SHOP,
      date: todayIso,
      lignes: [],
      totalTTC: Number(v.total_ttc),
      source: 'caisse',
      modePaiement: v.mode_paiement,
      paiementsDetail: v.paiements_detail,
      venteACredit: Boolean(v.vente_a_credit),
      timbreFiscalDa: Number(v.timbre_fiscal_da ?? 0),
    })),
  );
  assert.equal(recon.length, 1);
  assert.equal(recon[0].ventesEspecesTTC, 13800);
  assert.equal(recon[0].ventesMobileTTC, 1000);
  assert.equal(recon[0].ventesCreditTTC, 3000);
  assert.equal(recon[0].timbreFiscalDa, 138);
  assert.equal(recon[0].attenduTiroir, 17438);
  assert.equal(recon[0].ecartEspeces, 0);

  // Ticket Z du soir TS (hors timbre => 17 300 ; avec timbre => 17 438)
  const zHorsTimbre = buildDzEveningZTicket({
    shopName: 'Boutique Hydra',
    todayIso,
    revenueTodayDa: tsCanonical.caNetTtcDa,
    cashSalesDa: tsCanonical.ventesEspecesDa,
    cardOrBaridiSalesDa: tsCanonical.ventesCarteDa + tsCanonical.ventesMobileDa,
    mobileSalesDa: tsCanonical.ventesMobileDa,
    creditSalesDa: tsCanonical.ventesCreditDa,
    fondInitialDa: FOND,
    creditsReglesEspecesDa: 1000,
    avoirsEspecesDa: 1000,
    timbreFiscalDa: 0,
    drawerMarketDa: 1500,
    drawerAdvancesDa: 0,
    drawerOwnerDa: 0,
    cashExpectedDa: tsCanonical.ventesEspecesDa,
    cashCountedDa: 17300,
    cashVarianceDa: 0,
    tomorrowCakesCount: 0,
    tomorrowCakesBalanceDa: 0,
    openB2bCreditsDa: 2000,
    openWholesalerDebtsDa: 0,
    todayPresentCount: 0,
    todayHalfCount: 0,
    todayAbsentCount: 0,
    lang: 'fr',
  });
  assert.equal(zHorsTimbre.netCashAfterOutsDa, 17300, 'Ticket Z hors timbre = 17 300 DA');

  const zAvecTimbre = buildDzEveningZTicket({
    shopName: 'Boutique Hydra',
    todayIso,
    revenueTodayDa: tsCanonical.caNetTtcDa,
    cashSalesDa: tsCanonical.ventesEspecesDa,
    cardOrBaridiSalesDa: tsCanonical.ventesCarteDa + tsCanonical.ventesMobileDa,
    mobileSalesDa: tsCanonical.ventesMobileDa,
    creditSalesDa: tsCanonical.ventesCreditDa,
    timbreFiscalDa: 138,
    drawerMarketDa: 1500,
    drawerAdvancesDa: 0,
    drawerOwnerDa: 0,
    cashExpectedDa: tsCanonical.attenduTiroirDa,
    cashExpectedAlreadyNet: true,
    cashCountedDa: 17438,
    cashVarianceDa: 0,
    tomorrowCakesCount: 0,
    tomorrowCakesBalanceDa: 0,
    openB2bCreditsDa: 2000,
    openWholesalerDebtsDa: 0,
    todayPresentCount: 0,
    todayHalfCount: 0,
    todayAbsentCount: 0,
    lang: 'fr',
  });
  assert.equal(zAvecTimbre.netCashAfterOutsDa, 17438, 'Ticket Z avec vérité serveur = 17 438 DA sans double déduction');

  // Multi-boutique Analytics + Monthly SIG (ML-14)
  const sites = [{ id: SHOP, label: 'Boutique Hydra', type: 'boutique' }];
  const analytics = buildMultiBoutiqueAnalytics({
    sites,
    sales: dbVentes.map((v) => ({
      siteId: SHOP,
      date: isoDateOnly(v.date_vente),
      totalTTC: Number(v.total_ttc),
      modePaiement: v.mode_paiement,
      paiementsDetail: v.paiements_detail,
      venteACredit: Boolean(v.vente_a_credit),
      lignes: [],
    })),
    articles: [],
    lots: [],
    closings: [],
    transfers: [],
    cakes: [],
    avoirs: [{ siteId: SHOP, date: todayIso, totalTTC: 1000, modeRetour: 'destruction' }],
    drawerCashOuts: [
      { siteId: SHOP, date: todayIso, amountDa: 1500, category: 'achat_marche' },
      { siteId: SHOP, date: todayIso, amountDa: 4000, category: 'retrait_patron' },
    ],
    losses: [{ siteId: SHOP, date: todayIso, amountDa: 300 }],
    today: todayIso,
    periodDays: 7,
    mode: 'all',
    selectedSiteIds: [SHOP],
  });
  assert.equal(analytics.consolidated.revenueTodayDa, 16800, 'ML-14 : CA net analytique déduit les avoirs (16 800 DA)');
  assert.equal(analytics.consolidated.avoirsPeriodDa, 1000);
  assert.equal(analytics.consolidated.drawerExpensesDa, 1500, 'ML-14 : sorties tiroir hors retrait_patron = 1 500 DA');
  assert.equal(analytics.consolidated.lossesDa, 300);
  assert.equal(analytics.consolidated.cashDa, 13800);
  assert.equal(analytics.consolidated.mobileDa, 1000);
  assert.equal(analytics.consolidated.creditDa, 3000);

  const cfg = createDefaultMonthlyFinanceConfig(sites);
  cfg.daysOpenPerMonth = 1;
  const sig = buildMonthlySigReport({
    sites,
    allSnapshots: [
      {
        siteId: SHOP,
        label: 'Boutique Hydra',
        revenuePeriodDa: 17800,
        avoirsPeriodDa: 1000,
        drawerCashOutsExclOwnerDa: 1500,
        lossesDa: 300,
      },
    ],
    selectedSnapshots: [
      {
        siteId: SHOP,
        label: 'Boutique Hydra',
        revenuePeriodDa: 17800,
        avoirsPeriodDa: 1000,
        drawerCashOutsExclOwnerDa: 1500,
        lossesDa: 300,
      },
    ],
    periodDays: 1,
    config: cfg,
  });
  assert.equal(sig.consolidated.monthlyRevenueDa, 16800, 'ML-14 : SIG mensuel déduit les avoirs (16 800 DA)');
  assert.equal(sig.consolidated.avoirsDeductedDa, 1000);
  assert.equal(sig.consolidated.drawerExpensesMonthlyDa, 1500);
  assert.equal(sig.consolidated.lossesMonthlyDa, 300);
  assert.ok(sig.consolidated.externalChargesDa >= 1500, 'ML-14 : les sorties tiroir exploitation entrent dans les charges externes SIG');
});

test('ML-11 : boîtes mixtes autonomes — majoration forfaitaire (fixedBoxPriceDa > componentsTotalDa) et emballages cumulatifs', () => {
  const b1 = createMixedBoxEntry({
    id: 'box-1',
    boxLabel: 'Boîte Prestige 12p',
    fixedBoxPriceDa: 2400,
    packagingDa: 150,
    components: [
      { productId: 'p1', productName: 'Baklawa', quantity: 6, unitPriceDa: 200 },
      { productId: 'p2', productName: 'Makrout', quantity: 6, unitPriceDa: 150 },
    ],
  });
  // Composants = 1200 + 900 = 2100 ; prix boîte = 2400 => majoration = 300 DA
  assert.equal(b1.componentsTotalDa, 2100);
  assert.equal(b1.markupDa, 300);
  assert.equal(b1.discountDa, 0);

  const b2 = createMixedBoxEntry({
    id: 'box-2',
    boxLabel: 'Boîte Découverte 6p',
    fixedBoxPriceDa: 1200,
    packagingDa: 100,
    components: [{ productId: 'p1', productName: 'Baklawa', quantity: 6, unitPriceDa: 200 }],
  });
  assert.equal(b2.markupDa, 0);
  assert.equal(b2.discountDa, 0);

  const summary = computeMixedBoxesSummary([b1, b2]);
  assert.equal(summary.totalPackagingOnlyDa, 250, 'emballages cumulés sur 2 boîtes (150 + 100)');
  assert.equal(summary.totalMarkupDa, 300, 'majoration forfaitaire préservée');
  assert.equal(summary.effectivePackagingSupplementDa, 550);
  assert.equal(summary.grandTotalBoxesDa, 3850);

  const net = computeCartNetWithMixedBoxes({
    regularItemsTotalDa: 500,
    mixedBoxes: [b1, b2],
    manualPackagingDa: 0,
    manualDiscountDa: 0,
  });
  assert.equal(net.netTotalTtcDa, 4350, '500 libre + 2400 + 150 + 1200 + 100 = 4 350 DA');
});

test('ML-12 & RT-04 : prorata avoir sur ticket remisé + motif echange neutre (0 DA) + blocage vendeur SQL', async () => {
  const { db } = etat;

  // Vente patron : 2 × 1 000 DA = 2 000 DA avec remise 200 DA => net payé = 1 800 DA (900 DA/unité)
  const sale = await asRole(db, A_OWNER, async () => {
    const r = await db.query(
      `select public.vendre_panier_complet($1::uuid, $2::jsonb, 'T-ML12-REM', 'especes', 200, 0, null, null, null, null, null) as res`,
      [SHOP, JSON.stringify([{ articleId: ART_1000, qte: 2 }])],
    );
    return r.rows[0].res;
  });
  assert.equal(Number(sale.totalTTC), 1800);

  // RT-04 : vendeur rejeté sur enregistrer_avoir_article ET enregistrer_avoir
  await assert.rejects(
    asRole(db, A_SELLER, () =>
      db.query(
        `select public.enregistrer_avoir($1::uuid, 'remise_en_stock', 'Refus vendeur', 1)`,
        [sale.sale_id],
      ),
    ),
    /reservee au proprietaire/i,
  );

  // ML-12 : remboursement 1 pièce sur 2 => proratisé à 900 DA (et non 1 000 DA)
  const avProrata = await asRole(db, A_OWNER, async () => {
    const r = await db.query(
      `select public.enregistrer_avoir_article($1::uuid, 'remise_en_stock', 'Retour 1 piece remisee', 1, $2::uuid) as res`,
      [sale.sale_id, ART_1000],
    );
    return r.rows[0].res;
  });
  assert.equal(Number(avProrata.total_ttc), 900, 'ML-12 : le remboursement doit être proratisé après remise (900 DA)');
  assert.equal(Number(avProrata.prorata_remise), 0.9);

  // ML-12 : échange sur la 2e pièce => montant_rembourse = 0 DA (neutre en trésorerie)
  const beforeSyn = await asRole(db, A_OWNER, async () => {
    const r = await db.query(
      `select public.synthese_jour_caisse($1::uuid, $2::date, 0) as res`,
      [SHOP, todayIso],
    );
    return r.rows[0].res;
  });
  const avEchange = await asRole(db, A_OWNER, async () => {
    const r = await db.query(
      `select public.enregistrer_avoir_article($1::uuid, 'echange', 'Echange gout vanille', 1, $2::uuid) as res`,
      [sale.sale_id, ART_1000],
    );
    return r.rows[0].res;
  });
  assert.equal(avEchange.mode, 'echange');
  assert.equal(Number(avEchange.total_ttc), 0, 'ML-12 : un échange est neutre en trésorerie (0 DA)');

  const afterSyn = await asRole(db, A_OWNER, async () => {
    const r = await db.query(
      `select public.synthese_jour_caisse($1::uuid, $2::date, 0) as res`,
      [SHOP, todayIso],
    );
    return r.rows[0].res;
  });
  assert.equal(Number(afterSyn.avoirs_especes_da), Number(beforeSyn.avoirs_especes_da));
  assert.equal(Number(afterSyn.ca_net_ttc_da), Number(beforeSyn.ca_net_ttc_da));
});

test('ML-13, ML-15 & ML-16 : paiements_detail mixte, timbre fiscal LF 2026 espèces seules & tolérance arrondi TVA multi-lignes', () => {
  // ML-13 : lecture stricte de paiements_detail JSONB
  const split = extractSalePaymentBreakdown({
    totalTtc: 3900,
    modePaiement: 'mixte',
    paiementsDetail: [
      { mode: 'especes', amountDa: 1400 },
      { mode: 'mobile', amountDa: 1000 },
      { mode: 'carte', amountDa: 1500 },
    ],
  });
  assert.equal(split.especes, 1400);
  assert.equal(split.mobile, 1000);
  assert.equal(split.carte, 1500);
  assert.equal(split.credit, 0);

  // ML-15 : timbre fiscal LF 2026 uniquement sur espèces (>= 300 DA)
  assert.equal(calculerTimbreFiscalDz(299, 'especes').montantDa, 0);
  assert.equal(calculerTimbreFiscalDz(1000, 'especes').montantDa, 10);
  assert.equal(calculerTimbreFiscalDz(1400, 'especes').montantDa, 14);
  assert.equal(calculerTimbreFiscalDz(2400, 'especes').montantDa, 24);
  assert.equal(calculerTimbreFiscalDz(2400, 'mobile').montantDa, 0);
  assert.equal(calculerTimbreFiscalDz(2400, 'carte').montantDa, 0);

  // ML-15 & ML-16 : export comptable inclut timbre_fiscal et tolère l'écart d'arrondi multi-lignes sans bloquer 409
  assert.ok(entetesComptables.includes('timbre_fiscal'));
  const lignes6 = Array.from({ length: 6 }, () => ({ ht: 10.09, ttc: 12.01, tva: 19 }));
  // Σ HT = 60.54 ; round(60.54 * 1.19, 2) = 72.04 ; Σ TTC lignes = 6 × 12.01 = 72.06 (écart 0.02 DA <= 0.06 DA)
  const ecritures = ecrituresComptables({
    ventes: [
      {
        id: 'v-ml16',
        numero: 'V-ML16-1',
        date: '2026-06-01',
        site: 'Boutique Hydra',
        totalHT: 60.54,
        totalTTC: 72.06,
        tva: 19,
        timbreFiscal: 14,
        lignes: lignes6,
      },
    ],
    avoirs: [],
  });
  const ctrl = controleEquilibre(ecritures);
  assert.equal(ctrl.anomalies, 0, 'ML-16 : 6 lignes arrondies ne doivent pas déclencher une fausse anomalie 409');
  assert.equal(ctrl.verse, true);
  assert.equal(ctrl.totalTimbreFiscal, 14);

  // Une vraie erreur TVA reste détectée et bloquée
  const bad = controleEquilibre(
    ecrituresComptables({
      ventes: [
        {
          id: 'v-bad',
          numero: 'V-BAD-1',
          date: '2026-06-01',
          site: 'Boutique Hydra',
          totalHT: 100,
          totalTTC: 150,
          tva: 19,
          lignes: [{ ht: 100, ttc: 150, tva: 19 }],
        },
      ],
      avoirs: [],
    }),
  );
  assert.equal(bad.anomalies, 1);
  assert.equal(bad.verse, false);
});

test('RT-01 : vue vendeur_ventes plafonnée aux 3 derniers tickets pour le vendeur (totaux masqués côté serveur)', async () => {
  const { db } = etat;
  const sellerView = await asRole(db, A_SELLER, async () => {
    const r = await db.query(`select id from public.vendeur_ventes where site_id = $1`, [SHOP]);
    return r.rows;
  });
  assert.equal(sellerView.length, 3, 'RT-01 : le vendeur ne doit voir que les 3 derniers tickets même après > 13 ventes');

  const ownerView = await asRole(db, A_OWNER, async () => {
    const r = await db.query(`select id from public.vendeur_ventes where site_id = $1`, [SHOP]);
    return r.rows;
  });
  assert.ok(ownerView.length >= 13, 'le propriétaire voit l historique complet');
});

test('RT-02 : plafonds sorties_tiroir vendeur (2 000 DA/op, 5 000 DA/jour, motif >= 3 car., pas de retrait_patron) + audit patron', async () => {
  const { db } = etat;
  // Supprimer les clôtures créées précédemment pour tester sorties_tiroir sur la journée ouverte
  await db.exec(`delete from public.clotures where client_id = '${CLIENT}'`);

  // Motif trop court rejeté
  await assert.rejects(
    asRole(db, A_SELLER, () =>
      db.query(
        `insert into public.sorties_tiroir (id, client_id, site_id, date_sortie, categorie, libelle, montant_da)
         values ('s-rt02-short', $1, $2, $3::date, 'achat_marche', 'ok', 200)`,
        [CLIENT, SHOP, todayIso],
      ),
    ),
    /Motif obligatoire/i,
  );

  // Catégorie retrait_patron rejetée pour vendeur
  await assert.rejects(
    asRole(db, A_SELLER, () =>
      db.query(
        `insert into public.sorties_tiroir (id, client_id, site_id, date_sortie, categorie, libelle, montant_da)
         values ('s-rt02-patron', $1, $2, $3::date, 'retrait_patron', 'Prise caisse', 500)`,
        [CLIENT, SHOP, todayIso],
      ),
    ),
    /retrait_patron reservee au proprietaire/i,
  );

  // Dépassement plafond unitaire (> 2 000 DA) rejeté
  await assert.rejects(
    asRole(db, A_SELLER, () =>
      db.query(
        `insert into public.sorties_tiroir (id, client_id, site_id, date_sortie, categorie, libelle, montant_da)
         values ('s-rt02-unit', $1, $2, $3::date, 'achat_marche', 'Gros achat sucre', 2500)`,
        [CLIENT, SHOP, todayIso],
      ),
    ),
    /plafonnee a 2000/i,
  );

  // Cumul journalier : déjà 1 500 DA -> +2 000 DA (3 500 DA OK) -> +1 600 DA (5 100 DA > 5 000 DA REJETÉ)
  await asRole(db, A_SELLER, () =>
    db.query(
      `insert into public.sorties_tiroir (id, client_id, site_id, date_sortie, categorie, libelle, montant_da)
       values ('s-rt02-ok2', $1, $2, $3::date, 'achat_marche', 'Achat beurre frais', 2000)`,
      [CLIENT, SHOP, todayIso],
    ),
  );
  await assert.rejects(
    asRole(db, A_SELLER, () =>
      db.query(
        `insert into public.sorties_tiroir (id, client_id, site_id, date_sortie, categorie, libelle, montant_da)
         values ('s-rt02-day', $1, $2, $3::date, 'achat_marche', 'Achat lait depassement', 1600)`,
        [CLIENT, SHOP, todayIso],
      ),
    ),
    /Plafond journalier/i,
  );

  // Audit patron créé dans notifications_patron
  const notifs = await db.query(
    `select count(*)::int as n from public.notifications_patron where client_id = $1 and type = 'sortie_tiroir_vendeur'`,
    [CLIENT],
  );
  assert.ok(notifs.rows[0].n >= 2, 'RT-02 : les sorties tiroir vendeur doivent être journalisées pour le patron');
});

test('RT-03 : plafond remise vendeur en SQL + déblocage par PIN patron vérifié côté serveur', async () => {
  const { db } = etat;

  // Par défaut plafond = 0 % : vendeur ne peut pas appliquer une remise sans PIN patron
  await assert.rejects(
    asRole(db, A_SELLER, () =>
      db.query(
        `select public.vendre_panier_complet($1::uuid, $2::jsonb, 'T-RT03-NOPIN', 'especes', 100, 0, null, null, null, null, null)`,
        [SHOP, JSON.stringify([{ articleId: ART_1000, qte: 1 }])],
      ),
    ),
    /Code PIN patron requis/i,
  );

  // Seul le propriétaire peut configurer la sécurité caisse / le PIN patron
  await assert.rejects(
    asRole(db, A_SELLER, () =>
      db.query(`select public.configurer_securite_caisse('4829', 5, null, null, null)`),
    ),
    /reservee au proprietaire/i,
  );

  // Propriétaire configure PIN = '4829' et plafond remise vendeur = 5 %
  const conf = await asRole(db, A_OWNER, async () => {
    const r = await db.query(
      `select public.configurer_securite_caisse('4829', 5, 2000, 5000, true) as res`,
    );
    return r.rows[0].res;
  });
  assert.equal(conf.pin_configure, true);
  assert.equal(Number(conf.plafond_remise_vendeur_pct), 5);

  // Remise 5 % (50 DA sur 1 000 DA) : autorisée sans PIN
  const okUnderCap = await asRole(db, A_SELLER, async () => {
    const r = await db.query(
      `select public.vendre_panier_complet($1::uuid, $2::jsonb, 'T-RT03-5PCT', 'especes', 50, 0, null, null, null, null, null) as res`,
      [SHOP, JSON.stringify([{ articleId: ART_1000, qte: 1 }])],
    );
    return r.rows[0].res;
  });
  assert.equal(Number(okUnderCap.totalTTC), 950);

  // Remise 20 % (200 DA sur 1 000 DA) avec mauvais PIN : REJETÉE
  await assert.rejects(
    asRole(db, A_SELLER, () =>
      db.query(
        `select public.vendre_panier_complet($1::uuid, $2::jsonb, 'T-RT03-BADPIN', 'especes', 200, 0, null, null, null, null, '0000')`,
        [SHOP, JSON.stringify([{ articleId: ART_1000, qte: 1 }])],
      ),
    ),
    /Code PIN patron requis/i,
  );

  // Remise 20 % avec bon PIN patron '4829' : ACCEPTÉE + alerte patron créée
  const okWithPin = await asRole(db, A_SELLER, async () => {
    const r = await db.query(
      `select public.vendre_panier_complet($1::uuid, $2::jsonb, 'T-RT03-GOODPIN', 'especes', 200, 0, null, null, null, null, '4829') as res`,
      [SHOP, JSON.stringify([{ articleId: ART_1000, qte: 1 }])],
    );
    return r.rows[0].res;
  });
  assert.equal(Number(okWithPin.totalTTC), 800);

  const remNotif = await db.query(
    `select message from public.notifications_patron where client_id = $1 and type = 'remise_vendeur' order by created_at desc limit 1`,
    [CLIENT],
  );
  assert.match(remNotif.rows[0]?.message ?? '', /PIN patron/i);
});

test('RT-05, RT-06, RT-07 & Lot A (suppression doublons/actions mortes) : sécurité session, localStorage isolé, licence fail-closed', async () => {
  // RT-05 : plus aucun cookie patisgest_owner_act_as / actingAsOwner / returnToOwnerAccount
  const authSrc = await readFile(new URL('../src/lib/auth.ts', import.meta.url), 'utf8');
  const actionsAuthSrc = await readFile(new URL('../src/lib/actions-auth.ts', import.meta.url), 'utf8');
  assert.doesNotMatch(authSrc, /patisgest_owner_act_as|OWNER_SWITCH_COOKIE/);
  assert.doesNotMatch(actionsAuthSrc, /patisgest_owner_act_as|returnToOwnerAccount/);
  assert.match(actionsAuthSrc, /signOut\(/);
  assert.match(actionsAuthSrc, /redirect\("\/connexion"\)/);

  // RT-06 : isolation localStorage par clientId:authUserId:role + purge + masquage secrets patron
  const kOwner = scopedStorageKey('patisgest_pati_history_v1', {
    clientId: 'cli-1',
    authUserId: 'usr-owner',
    role: 'proprietaire',
  });
  const kSeller = scopedStorageKey('patisgest_pati_history_v1', {
    clientId: 'cli-1',
    authUserId: 'usr-seller',
    role: 'vendeur',
  });
  assert.notEqual(kOwner, kSeller);
  assert.equal(kOwner, 'patisgest_pati_history_v1:cli-1:usr-owner:proprietaire');

  const backing = new Map([
    [kOwner, '[{"q":"SIG"}]'],
    ['patisgest-monthly-finance-v1-cli-1', '{"rent":50000}'],
    ['patisgest-theme', 'warm'],
  ]);
  const fakeStorage = {
    get length() {
      return backing.size;
    },
    key(i) {
      return Array.from(backing.keys())[i] ?? null;
    },
    removeItem(k) {
      backing.delete(k);
    },
  };
  const removed = purgeSensitiveStorage(fakeStorage);
  assert.equal(removed.length, 2);
  assert.equal(backing.has(kOwner), false);
  assert.equal(backing.has('patisgest-theme'), true, 'les préférences non sensibles sont préservées');

  const sanitized = stripOwnerSecretsForLocalCache({
    bankBalanceDa: 950000,
    monthlySalariesDa: 240000,
    employees: [{ name: 'Ali', baseSalaryDa: 45000, salaireBaseDa: 45000 }],
    shopName: 'Hydra',
  });
  assert.equal(sanitized.bankBalanceDa, 0);
  assert.equal(sanitized.monthlySalariesDa, 0);
  assert.equal(sanitized.employees[0].baseSalaryDa, 0);
  assert.equal(sanitized.employees[0].salaireBaseDa, 0);
  assert.equal(sanitized.shopName, 'Hydra');

  // RT-07 : modeGratuit() === false par défaut (fail-closed)
  const prev = process.env.NEXT_PUBLIC_PATISGEST_MODE_GRATUIT;
  try {
    delete process.env.NEXT_PUBLIC_PATISGEST_MODE_GRATUIT;
    assert.equal(modeGratuit(), false, 'RT-07 : fail-closed par défaut');
    assert.equal(paiementActif(), true);
    assert.equal(essaiActif(), true);
    process.env.NEXT_PUBLIC_PATISGEST_MODE_GRATUIT = 'false';
    assert.equal(modeGratuit(), false);
    process.env.NEXT_PUBLIC_PATISGEST_MODE_GRATUIT = '1';
    assert.equal(modeGratuit(), true);
    process.env.NEXT_PUBLIC_PATISGEST_MODE_GRATUIT = 'true';
    assert.equal(modeGratuit(), true);
  } finally {
    if (prev === undefined) delete process.env.NEXT_PUBLIC_PATISGEST_MODE_GRATUIT;
    else process.env.NEXT_PUBLIC_PATISGEST_MODE_GRATUIT = prev;
  }

  // Lot A : doublons et 6 Server Actions mortes supprimés
  assert.equal(
    existsSync(fileURLToPath(new URL('../src/components/cash-closing-quick.tsx', import.meta.url))),
    false,
    'cash-closing-quick.tsx doit être supprimé',
  );
  assert.equal(
    existsSync(fileURLToPath(new URL('../src/lib/actions-clotures.ts', import.meta.url))),
    false,
    'actions-clotures.ts doit être supprimé',
  );
  assert.equal(
    existsSync(fileURLToPath(new URL('../src/lib/actions-restauration.ts', import.meta.url))),
    false,
    'actions-restauration.ts doit être supprimé',
  );
  const achatsSrc = await readFile(new URL('../src/lib/actions-achats.ts', import.meta.url), 'utf8');
  const recettesSrc = await readFile(new URL('../src/lib/actions-recettes.ts', import.meta.url), 'utf8');
  assert.doesNotMatch(achatsSrc, /export\s+async\s+function\s+receiveCommandeReal/);
  assert.doesNotMatch(recettesSrc, /export\s+async\s+function\s+activateVersionReal/);
});
```

### `patisgest-app/tests/sprint2-cakes-labo-stock-couts.test.mjs`

> **Rôle / Sprint :** Suite de preuves Sprint 2 (6/6 PASS sur PGlite réel)

- **Lignes :** 903 · **Taille :** 40909 octets · **SHA-256 :** `e9a8fe5e72180a764b0212af9321c07437d163ee8ab43d3ac1515a10654d1a4c`

```js
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { creerChaineActive } from './support/chaine-active.mjs';
import {
  convertStockUnitQuantityAndPrice,
  normalizeAnalyzedDocument,
} from '../src/lib/document-photo-normalizer.ts';
import { computePriceAlerts } from '../src/lib/price-alerts.ts';
import {
  computeFreeRecipeSummary,
} from '../src/lib/free-recipes.ts';
import {
  controleEquilibre,
  ecrituresComptables,
  extraireEcrituresPaiementsCakes,
} from '../src/lib/export-comptable.ts';
import {
  computeDailyCashTruth,
} from '../src/lib/daily-cash-truth.ts';
import { buildDzEveningZTicket } from '../src/lib/dz-terrain-engine.ts';
import {
  buildMonthlySigReport,
  createDefaultMonthlyFinanceConfig,
} from '../src/lib/monthly-finance.ts';
import { runAssistantEngine } from '../src/lib/assistant/engine.ts';

/*
 * SPRINT 2 — PREUVES AUTOMATISÉES :
 *   LOT A (ML-17 + Track 2) :
 *     - Persistance DB gâteaux (site_id, mode_paiement, frais_livraison_da, caution_presentoir_da)
 *     - Intégration caisse/SIG/Comptable/DGI sans JAMAIS double-compter l'acompte à la livraison
 *     - Déduction automatique du lot OF au passage 'livre'
 *     - Seuil d'acompte 30 % sur le TTC (et non HT)
 *     - Édition contrôlée après acompte avec trace journal_audit
 *     - Annulation contrôlée même si of_id IS NOT NULL (+ choix explicite acompte conserve/rembourse)
 *     - Retour explicite code_suivi dans patisgest_demander_commande (Vitrine)
 *     - Allergies lues depuis DB cake_dz_metadata.brief_json + avancement étape cuisine DB (labo)
 *   LOT B (ML-01..08 + RT-10) :
 *     - ML-01 : conversion cl -> ml (×10 quantité, ÷10 prix unitaire)
 *     - ML-02 : précision 6 décimales micro-dosage (0,04 g -> 0.00004 kg) + rejet dimensions incompatibles
 *     - ML-03 : conversion colisage serveur (5 L -> 5 000 ml) + persistance lot PGlite
 *     - ML-04 : propagation fournisseur_id (réception, OCR, maj prix) + fallback global computePriceAlerts
 *     - ML-05 : coût dynamique FEFO dans computeFreeRecipeSummary + marquage lignes non liées
 *     - ML-06 : maj_prix_achat_matiere ne réécrit PLUS lots.pu historiques
 *     - ML-07 : receptionner_lot rôle 'labo' hérite dernier pu > 0, prix_a_valider = true, zéro fuite prix
 *     - ML-08 : terminer_of_final valorise manquants + MO chargée, divise par qte_realisee, trace 'perte',
 *               produire_lot_du_jour expose via_of et deduit_matieres
 *     - RT-10 : PâtiAssistant prix total vs unitaire (500 g beurre à 1200 DA = 2400 DA/kg,
 *               2 sacs 25 kg farine à 4400 DA = 88 DA/kg) + bornes strictes (qty <= 10 000, pu <= 500 000)
 */

const CLIENT = '21212121-2121-4121-8121-212121212072';
const SHOP = '22222222-2222-4222-8222-222222222001';
const LABO = '22222222-2222-4222-8222-222222222002';

const U_OWNER = '23232323-2323-4323-8323-232323232001';
const A_OWNER = '24242424-2424-4424-8424-242424242001';
const U_LABO = '23232323-2323-4323-8323-232323232002';
const A_LABO = '24242424-2424-4424-8424-242424242002';
const U_SELLER = '23232323-2323-4323-8323-232323232003';
const A_SELLER = '24242424-2424-4424-8424-242424242003';

const FOURN_A = '25252525-2525-4525-8525-252525252001';

const ART_FARINE = '26262626-2626-4626-8626-262626262001';
const ART_BEURRE = '26262626-2626-4626-8626-262626262002';
const ART_AROME_ML = '26262626-2626-4626-8626-262626262003';
const ART_SAFRAN_KG = '26262626-2626-4626-8626-262626262004';
const ART_GATEAU_FINI = '26262626-2626-4626-8626-262626262010';
const ART_CROISSANT = '26262626-2626-4626-8626-262626262011';

const FAM_GATEAU = '27272727-2727-4727-8727-272727272001';
const VER_GATEAU = '28282828-2828-4828-8828-282828282001';
const FAM_CROISSANT = '27272727-2727-4727-8727-272727272002';
const VER_CROISSANT = '28282828-2828-4828-8828-282828282002';

let etat;
let todayIso;
let futureDateIso;

async function asRole(db, authUid, fn) {
  await db.exec('begin');
  try {
    await db.exec(
      `set local role authenticated; select set_config('test.uid','${authUid}',true)`,
    );
    const res = await fn();
    await db.exec('commit');
    return res;
  } catch (err) {
    await db.exec('rollback');
    throw err;
  }
}

async function asService(db, fn) {
  await db.exec('begin');
  try {
    await db.exec(`set local role service_role`);
    const res = await fn();
    await db.exec('commit');
    return res;
  } catch (err) {
    await db.exec('rollback');
    throw err;
  }
}

before(async () => {
  etat = await creerChaineActive();
  const { db } = etat;

  const d = await db.query(
    `select
       to_char((now() at time zone 'Africa/Algiers')::date, 'YYYY-MM-DD') as today,
       to_char(((now() at time zone 'Africa/Algiers')::date + 10), 'YYYY-MM-DD') as fut`,
  );
  todayIso = d.rows[0].today;
  futureDateIso = d.rows[0].fut;

  // Vérifier l'idempotence de la migration 72 (rejeu sans erreur)
  const sql72 = await readFile(
    new URL('../supabase/72-cakes-labo-stock-couts.sql', import.meta.url),
    'utf8',
  );
  await db.exec(sql72);

  await db.exec(`
    insert into auth.users (id, email) values
      ('${A_OWNER}', 'patron-s2@test.dz'),
      ('${A_LABO}', 'labo-s2@test.dz'),
      ('${A_SELLER}', 'vendeur-s2@test.dz');

    insert into public.clients (id, nom) values
      ('${CLIENT}', 'Pâtisserie Sprint 2');

    insert into public.sites (id, client_id, nom, type, subdomain, publication) values
      ('${SHOP}', '${CLIENT}', 'Boutique Pilote', 'boutique', 'maison-sprint2', 'publiee'),
      ('${LABO}', '${CLIENT}', 'Labo Pilote', 'laboratoire', null, 'brouillon');

    insert into public.utilisateurs (id, client_id, auth_user_id, email, nom, role) values
      ('${U_OWNER}', '${CLIENT}', '${A_OWNER}', 'patron-s2@test.dz', 'Patron S2', 'proprietaire'),
      ('${U_LABO}', '${CLIENT}', '${A_LABO}', 'labo-s2@test.dz', 'Chef Labo S2', 'labo'),
      ('${U_SELLER}', '${CLIENT}', '${A_SELLER}', 'vendeur-s2@test.dz', 'Vendeuse S2', 'vendeur');

    insert into public.equipe_sites (utilisateur_id, site_id) values
      ('${U_OWNER}', '${SHOP}'), ('${U_OWNER}', '${LABO}'),
      ('${U_LABO}', '${LABO}'), ('${U_LABO}', '${SHOP}'),
      ('${U_SELLER}', '${SHOP}');

    insert into public.fournisseurs (id, client_id, nom, telephone) values
      ('${FOURN_A}', '${CLIENT}', 'Moulins Atlas', '0550123456');

    insert into public.articles (id, client_id, code, nom, niveau, unite, seuil, pv_ht, tva) values
      ('${ART_FARINE}', '${CLIENT}', 'MAT-FAR', 'Farine T45', 'matiere', 'kg', 10, 0, 9),
      ('${ART_BEURRE}', '${CLIENT}', 'MAT-BEU', 'Beurre Doux', 'matiere', 'kg', 5, 0, 9),
      ('${ART_AROME_ML}', '${CLIENT}', 'MAT-ARO', 'Arôme Vanille', 'matiere', 'ml', 200, 0, 19),
      ('${ART_SAFRAN_KG}', '${CLIENT}', 'MAT-SAF', 'Safran Pur', 'matiere', 'kg', 0.001, 0, 19),
      ('${ART_GATEAU_FINI}', '${CLIENT}', 'PF-WED', 'Wedding Cake Royal', 'produit', 'pcs', 1, 25210.08, 19),
      ('${ART_CROISSANT}', '${CLIENT}', 'PF-CRO', 'Croissant Beurre', 'produit', 'pcs', 20, 100, 0);

    insert into public.parametres_couts (client_id, taux_horaire, charges_pct) values
      ('${CLIENT}', 500, 20);

    insert into public.recette_familles (id, client_id, code, nom, produit_id, visible_vitrine) values
      ('${FAM_GATEAU}', '${CLIENT}', 'REC-WED', 'Wedding Cake Royal', '${ART_GATEAU_FINI}', true),
      ('${FAM_CROISSANT}', '${CLIENT}', 'REC-CRO', 'Croissant Beurre', '${ART_CROISSANT}', false);

    insert into public.recette_versions (
      id, client_id, famille_id, version, active, rendement_qte, rendement_unite,
      mo_min, energie, emballage, frais_generaux, ingredients
    ) values
      (
        '${VER_GATEAU}', '${CLIENT}', '${FAM_GATEAU}', 1, true, 1, 'pcs',
        60, 100, 200, 0,
        jsonb_build_array(
          jsonb_build_object('articleId', '${ART_FARINE}', 'q', 2, 'u', 'kg'),
          jsonb_build_object('articleId', '${ART_BEURRE}', 'q', 1, 'u', 'kg')
        )
      ),
      (
        '${VER_CROISSANT}', '${CLIENT}', '${FAM_CROISSANT}', 1, true, 100, 'pcs',
        120, 0, 0, 0,
        jsonb_build_array(
          jsonb_build_object('articleId', '${ART_FARINE}', 'q', 10, 'u', 'kg'),
          jsonb_build_object('articleId', '${ART_BEURRE}', 'q', 4, 'u', 'kg')
        )
      );
  `);
});

after(async () => {
  if (etat?.db) await etat.db.close();
});

// =============================================================================
// LOT B — ML-01 & ML-02 : Unités cl -> ml, micro-dosage 6 décimales & rejet dimensions incompatibles
// =============================================================================
test('ML-01 & ML-02 : conversion cl -> ml (×10 / ÷10), safran 0.04 g -> 0.00004 kg, rejet kg -> L', () => {
  assert.ok(etat.version >= 72, `app_schema_version doit être >= 72 (reçu ${etat.version})`);

  // ML-01 : 50 cl à 300 DA/cl = 500 ml à 30 DA/ml (total exact 15 000 DA)
  const clConv = convertStockUnitQuantityAndPrice(50, 'cl', 'ml', 300);
  assert.equal(clConv.valid, true);
  assert.equal(clConv.incompatible, false);
  assert.equal(clConv.targetUnit, 'ml');
  assert.equal(clConv.quantity, 500);
  assert.equal(clConv.unitPriceDa, 30);
  assert.equal(Math.round(clConv.quantity * clConv.unitPriceDa), 15000);

  // ML-01 : normalizeAnalyzedDocument sur facture fournisseur en cl
  const doc = normalizeAnalyzedDocument(
    {
      documentType: 'fournisseur',
      supplierOrProvider: 'AromDZ',
      reference: 'BL-CL-01',
      date: todayIso,
      totalDa: 15000,
      items: [
        { designation: 'Arôme Vanille', quantity: 50, unit: 'cl', unitPriceDa: 300, lineTotalDa: 15000 },
      ],
    },
    [{ id: ART_AROME_ML, nom: 'Arôme Vanille', unite: 'ml' }],
    todayIso,
  );
  assert.equal(doc.items.length, 1);
  assert.equal(doc.items[0].unit, 'ml');
  assert.equal(doc.items[0].quantity, 500);
  assert.equal(doc.items[0].unitPriceDa, 30);

  // ML-02 : micro-dosage safran 0.04 g -> 0.00004 kg (zéro repli silencieux)
  const micro = convertStockUnitQuantityAndPrice(0.04, 'g', 'kg', 1000);
  assert.equal(micro.valid, true);
  assert.equal(micro.quantity, 0.00004);
  assert.equal(micro.unitPriceDa, 1_000_000);
  assert.equal(Math.round(micro.quantity * micro.unitPriceDa * 100) / 100, 40);

  // ML-02 : dimensions incompatibles (kg -> L) strictement rejetées
  const bad = convertStockUnitQuantityAndPrice(5, 'kg', 'L', 100);
  assert.equal(bad.valid, false);
  assert.equal(bad.incompatible, true);
  assert.match(bad.error ?? '', /incompatibles/i);
});

// =============================================================================
// LOT B — ML-03, ML-04, ML-06, ML-07 : Colisage, historique prix, labo zéro fuite
// =============================================================================
test('ML-03, ML-04, ML-06 & ML-07 (PGlite) : colisage 5 L -> 5000 ml, maj_prix préserve lots historiques, labo hérite dernier pu > 0 avec prix_a_valider = true sans fuite', async () => {
  const { db } = etat;

  // ML-03 : 1 bidon 5 L à 5 000 DA (1 000 DA/L) -> article stocké en ml = 5 000 ml à 1 DA/ml
  const colis = convertStockUnitQuantityAndPrice(5, 'L', 'ml', 1000);
  assert.equal(colis.valid, true);
  assert.equal(colis.quantity, 5000);
  assert.equal(colis.unitPriceDa, 1);

  const aromeLotId = await asRole(db, A_OWNER, async () => {
    const r = await db.query(
      `select public.receptionner_lot($1::uuid, $2::uuid, 'LOT-ARO-5L', $3::numeric, $4::numeric, $5::date, $6::uuid, 'Colisage 1×5L') id`,
      [ART_AROME_ML, LABO, colis.quantity, colis.unitPriceDa, futureDateIso, FOURN_A],
    );
    return r.rows[0].id;
  });
  const aromeRow = (await db.query(`select qte_init, qte_rest, pu, fournisseur_id from public.lots where id = $1`, [aromeLotId])).rows[0];
  assert.equal(Number(aromeRow.qte_init), 5000);
  assert.equal(Number(aromeRow.pu), 1);
  assert.equal(aromeRow.fournisseur_id, FOURN_A);

  // ML-02 DB : micro-dosage 0.00004 kg (0,04 g) persisté sans arrondi à 0
  const safranLotId = await asRole(db, A_OWNER, async () => {
    const r = await db.query(
      `select public.receptionner_lot($1::uuid, $2::uuid, 'LOT-SAF-01', 0.00004, 1000000, $3::date, $4::uuid, 'Safran') id`,
      [ART_SAFRAN_KG, LABO, futureDateIso, FOURN_A],
    );
    return r.rows[0].id;
  });
  const safranRow = (await db.query(`select qte_init, qte_rest from public.lots where id = $1`, [safranLotId])).rows[0];
  assert.equal(Number(safranRow.qte_init), 0.00004);
  assert.equal(Number(safranRow.qte_rest), 0.00004);

  // Réception farine initiale à 90 DA/kg (DLC plus proche pour FEFO déterministe) + beurre initial à 950 DA/kg (avec fournisseur_id)
  const earlierDlc = (await db.query(`select to_char(($1::date + 5), 'YYYY-MM-DD') d`, [todayIso])).rows[0].d;
  const farineLot1 = await asRole(db, A_OWNER, async () => {
    const r = await db.query(
      `select public.receptionner_lot($1::uuid, $2::uuid, 'LOT-FAR-1', 20, 90, $3::date, $4::uuid, 'BL-1') id`,
      [ART_FARINE, LABO, earlierDlc, FOURN_A],
    );
    return r.rows[0].id;
  });
  await asRole(db, A_OWNER, async () => {
    await db.query(
      `select public.receptionner_lot($1::uuid, $2::uuid, 'LOT-BEU-1', 3, 950, $3::date, $4::uuid, 'BL-1') id`,
      [ART_BEURRE, LABO, futureDateIso, FOURN_A],
    );
  });

  // ML-06 : maj_prix_achat_matiere passe la farine à 115 DA/kg SANS réécrire lots.pu du lot historique (toujours 90 DA)
  const majRes = await asRole(db, A_OWNER, async () => {
    const r = await db.query(
      `select public.maj_prix_achat_matiere($1::uuid, 115, $2::uuid) res`,
      [ART_FARINE, FOURN_A],
    );
    return r.rows[0].res;
  });
  assert.equal(Number(majRes.lots_mis_a_jour), 0);
  assert.equal(majRes.lots_historiques_preserves, true);
  assert.equal(majRes.fournisseur_id, FOURN_A);

  const farineLotAfterMaj = (await db.query(`select pu from public.lots where id = $1`, [farineLot1])).rows[0];
  assert.equal(Number(farineLotAfterMaj.pu), 90, 'ML-06 : le lot historique NE DOIT PAS voir son prix réécrit');

  const artAfterMaj = (await db.query(`select dernier_pu_achat from public.articles where id = $1`, [ART_FARINE])).rows[0];
  assert.equal(Number(artAfterMaj.dernier_pu_achat), 115);

  // ML-04 : historique_prix a bien enregistré fournisseur_id pour la réception ET la mise à jour
  const histFarine = await db.query(
    `select pu, fournisseur_id from public.historique_prix where client_id = $1 and article_id = $2 order by created_at asc`,
    [CLIENT, ART_FARINE],
  );
  assert.ok(histFarine.rows.length >= 2);
  assert.ok(histFarine.rows.every((r) => r.fournisseur_id === FOURN_A));

  // ML-04 : auto_stocker_document propage aussi fournisseur_id dans historique_prix
  const autoRes = await asRole(db, A_OWNER, async () => {
    const r = await db.query(
      `select public.auto_stocker_document($1::uuid, $2::jsonb, $3::uuid, 'BL-OCR-72', 'OCR', $4::date, null) res`,
      [
        LABO,
        JSON.stringify([
          { designation: 'Farine T45', matchedArticleId: ART_FARINE, quantity: 5, storageUnit: 'kg', unitPriceDa: 120 },
        ]),
        FOURN_A,
        futureDateIso,
      ],
    );
    return r.rows[0].res;
  });
  assert.equal(Number(autoRes.ok_count), 1);
  const histOcr = await db.query(
    `select fournisseur_id from public.historique_prix where client_id = $1 and article_id = $2 and pu = 120`,
    [CLIENT, ART_FARINE],
  );
  assert.equal(histOcr.rows[0]?.fournisseur_id, FOURN_A);

  // ML-04 : computePriceAlerts déclenche même si fournisseurId est null/vide (repli global articleId)
  const alertsNullSupplier = computePriceAlerts([
    { articleId: ART_FARINE, fournisseurId: null, datePrix: '2026-10-01', pu: 90 },
    { articleId: ART_FARINE, fournisseurId: '', datePrix: '2026-10-15', pu: 120 },
  ]);
  assert.equal(alertsNullSupplier.length, 1);
  assert.equal(alertsNullSupplier[0].articleId, ART_FARINE);
  assert.equal(alertsNullSupplier[0].deltaPct, 33.3);

  // ML-07 : le rôle 'labo' réceptionne avec p_pu = 0 -> hérite du dernier pu > 0 (120 DA/kg) + prix_a_valider = true + zéro fuite prix dans labo_lots
  const laboLotId = await asRole(db, A_LABO, async () => {
    const r = await db.query(
      `select public.receptionner_lot($1::uuid, $2::uuid, 'LOT-LABO-01', 10, 0, $3::date, $4::uuid, 'Livraison matin') id`,
      [ART_FARINE, LABO, futureDateIso, FOURN_A],
    );
    return r.rows[0].id;
  });
  const laboLotAdmin = (await db.query(`select pu, prix_a_valider from public.lots where id = $1`, [laboLotId])).rows[0];
  assert.equal(Number(laboLotAdmin.pu), 120, 'ML-07 : labo doit hériter du dernier pu > 0 côté serveur');
  assert.equal(laboLotAdmin.prix_a_valider, true, 'ML-07 : lot reçu par labo doit être marqué prix_a_valider = true');

  const laboViewCols = await asRole(db, A_LABO, async () => {
    const r = await db.query(`select * from public.labo_lots where id = $1`, [laboLotId]);
    return Object.keys(r.rows[0] ?? {});
  });
  assert.equal(laboViewCols.includes('pu'), false, 'ML-07 : zéro fuite du prix unitaire dans labo_lots');
});

// =============================================================================
// LOT B — ML-05 : Recettes Libres connectées dynamiquement aux coûts stock FEFO
// =============================================================================
test('ML-05 : computeFreeRecipeSummary recalcule dynamiquement le coût depuis liveStockCosts FEFO et signale les lignes non liées', () => {
  const recipe = {
    id: 'rec-brioche',
    nom: 'Brioche Beurre',
    portions: 10,
    unitePortion: 'pcs',
    emballageDa: 100,
    cuissonMoDa: 200,
    prixVenteDa: 200,
    notes: '',
    updatedAt: todayIso,
    ingredients: [
      { id: 'l-beurre', nom: 'Beurre', qty: 500, unite: 'g', prix: 950, basePrix: 'par_kg', stockArticleId: ART_BEURRE },
      { id: 'l-vanille', nom: 'Vanille non liée', qty: 1, unite: 'pcs', prix: 150, basePrix: 'par_unite', stockArticleId: null },
    ],
  };

  // Avant hausse : beurre à 950 DA/kg -> 0.5 kg = 475 DA ; vanille = 150 DA ; total = 475 + 150 + 300 = 925 DA -> 92.5 DA/part
  const beforeRise = computeFreeRecipeSummary(recipe, [], {
    [ART_BEURRE]: { pu: 950, unite: 'kg' },
  });
  assert.equal(beforeRise.coutIngredients, 625);
  assert.equal(beforeRise.coutParPart, 92.5);
  assert.deepEqual(beforeRise.liveStockLineIds, ['l-beurre']);
  assert.deepEqual(beforeRise.unlinkedLineIds, ['l-vanille']);

  // Après hausse stock FEFO : beurre passe à 1 400 DA/kg -> 0.5 kg = 700 DA ; total = 700 + 150 + 300 = 1 150 DA -> 115 DA/part
  const afterRise = computeFreeRecipeSummary(recipe, [], {
    [ART_BEURRE]: { pu: 1400, unite: 'kg' },
  });
  assert.equal(afterRise.coutIngredients, 850);
  assert.equal(afterRise.coutParPart, 115);
  assert.equal(afterRise.beneficeParPart, 85); // 200 - 115
  assert.ok(afterRise.margePct !== null && afterRise.margePct < (beforeRise.margePct ?? 100));
});

// =============================================================================
// LOT B — ML-08 : OF avec manquant valorisé, MO chargée, clôture finale / qte_realisee, mouvement 'perte' & produire_lot_du_jour
// =============================================================================
test('ML-08 (PGlite) : terminer_of_final valorise manquants + MO chargée, divise par qte_realisee (80/100), trace perte (-20), et produire_lot_du_jour renvoie via_of & deduit_matieres', async () => {
  const { db } = etat;

  // Vérifier stock beurre actuel : 3 kg à 950 DA/kg. La recette Croissant 100 pcs demande 10 kg farine + 4 kg beurre -> manquant de 1 kg beurre !
  // Stock farine : 20 kg à 90 DA/kg (FEFO consommera 10 kg à 90 DA/kg = 900 DA).
  // Beurre : 3 kg consommés à 950 DA/kg (2 850 DA) + 1 kg manquant valorisé au dernier pu connu (950 DA) = 3 800 DA.
  // MO : 120 min (2 h) × 500 DA/h × (1 + 20 %) = 1 200 DA.
  // Coût total lot = 900 + 2 850 + 950 + 1 200 = 5 900 DA.
  // Clôture finale sur 80 croissants réalisés (20 perdus) => coût unitaire = 5 900 / 80 = 73.75 DA/pc !
  const ofCreated = await asRole(db, A_OWNER, async () => {
    const r = await db.query(
      `select public.creer_of($1::uuid, $2::uuid, 100, $3::date, 'of-ml08-test') res`,
      [VER_CROISSANT, LABO, todayIso],
    );
    return r.rows[0].res;
  });
  const ofId = ofCreated.of_id ?? ofCreated.id;
  assert.ok(ofId);

  await asRole(db, A_OWNER, async () => {
    await db.query(`select public.demarrer_of($1::uuid)`, [ofId]);
  });

  const term = await asRole(db, A_OWNER, async () => {
    const r = await db.query(
      `select public.terminer_of_final($1::uuid, 80, 'LOT-CRO-80', $2::date, true) res`,
      [ofId, futureDateIso],
    );
    return r.rows[0].res;
  });

  assert.equal(term.statut, 'termine');
  assert.equal(Number(term.qte_realisee_totale), 80);
  assert.equal(Number(term.perte_qte), 20);
  assert.equal(Number(term.cout_manquants), 950);
  assert.equal(Number(term.cout_mo), 1200);
  assert.equal(Number(term.cout_total_batch), 5900);
  assert.equal(Number(term.cout_unitaire), 73.75, '5900 / 80 = 73.75 DA/pc');
  assert.equal(term.alerte_stock_insuffisant, true);
  assert.equal(term.cout_estime, true);

  // Vérifier que le mouvement 'perte' de -20 est bien tracé en DB
  const perteMvt = await db.query(
    `select type, qte, pu from public.mouvements where client_id = $1 and ref = $2 and type = 'perte'`,
    [CLIENT, term.numero],
  );
  assert.equal(perteMvt.rows.length, 1);
  assert.equal(Number(perteMvt.rows[0].qte), -20);
  assert.equal(Number(perteMvt.rows[0].pu), 73.75);

  // Harmonisation produire_lot_du_jour : expose via_of ET deduit_matieres
  const prodRes = await asRole(db, A_OWNER, async () => {
    const r = await db.query(
      `select public.produire_lot_du_jour($1::uuid, $2::uuid, 10, $3::date, $4::date, true, 'matin', 'prod-ml08-1') res`,
      [ART_CROISSANT, LABO, todayIso, futureDateIso],
    );
    return r.rows[0].res;
  });
  assert.equal(prodRes.via_of, true);
  assert.equal(prodRes.deduit_matieres, true);
  assert.ok(prodRes.of_id);
  assert.ok(prodRes.lot_id);
});

// =============================================================================
// LOT B — RT-10 : PâtiAssistant prix total vs unitaire + bornes anti-aberration
// =============================================================================
test('RT-10 : PâtiAssistant interprète prix total vs unitaire (500 g beurre à 1200 DA = 2400 DA/kg, 2 sacs 25 kg farine à 4400 DA = 88 DA/kg) et bloque les bornes extrêmes', () => {
  const snapshot = {
    mode: 'demo',
    shopName: 'Pâtisserie Sprint 2',
    today: todayIso,
    sites: [
      { id: LABO, label: 'Labo Pilote', type: 'laboratoire' },
      { id: SHOP, label: 'Boutique Pilote', type: 'boutique' },
    ],
    articles: [
      { id: ART_FARINE, nom: 'Farine T45', code: 'MAT-FAR', niveau: 'matiere', unite: 'kg', seuil: 10, prixHT: 0, tva: 9, prixTTC: 0 },
      { id: ART_BEURRE, nom: 'Beurre Doux', code: 'MAT-BEU', niveau: 'matiere', unite: 'kg', seuil: 5, prixHT: 0, tva: 9, prixTTC: 0 },
    ],
    lots: [],
    orders: [],
    sales: [],
    series: [],
    closings: [],
    credits: [],
    cakes: [],
    recipes: [],
    impactVersions: [],
    unitCostsByArticleId: {},
    dailyProduction: null,
    pendingPriceAlertsCount: 0,
    suppliers: ['Moulins Atlas'],
  };

  // Cas 1 : "Ajouter 500 g beurre à 1200 DA" -> 0.5 kg à 2 400 DA/kg (total 1 200 DA)
  const rBeurre = runAssistantEngine('Ajouter 500 g beurre à 1200 DA', snapshot, 'fr');
  assert.equal(rBeurre.intent, 'action_entree_stock');
  assert.ok(rBeurre.pendingAction && rBeurre.pendingAction.kind === 'entree_stock');
  assert.equal(rBeurre.pendingAction.qty, 0.5);
  assert.equal(rBeurre.pendingAction.unitPriceDa, 2400);
  const beurreText = `${rBeurre.summary} ${rBeurre.pendingAction.summary} ${rBeurre.pendingAction.details.map((d) => `${d.label} ${d.value}`).join(' ')}`;
  assert.match(beurreText, /2[\s\u00a0\u202f]?400/);

  // Cas 2 : "Ajouter 2 sacs 25 kg farine à 4400 DA" -> 50 kg à 88 DA/kg (total 4 400 DA)
  const rFarine = runAssistantEngine('Ajouter 2 sacs 25 kg farine à 4400 DA', snapshot, 'fr');
  assert.equal(rFarine.intent, 'action_entree_stock');
  assert.ok(rFarine.pendingAction && rFarine.pendingAction.kind === 'entree_stock');
  assert.equal(rFarine.pendingAction.qty, 50);
  assert.equal(rFarine.pendingAction.unitPriceDa, 88);
  const farineText = `${rFarine.summary} ${rFarine.pendingAction.summary} ${rFarine.pendingAction.details.map((d) => `${d.label} ${d.value}`).join(' ')}`;
  assert.match(farineText, /88/);

  // Cas 3 : borne quantité > 10 000 bloquée
  const rHugeQty = runAssistantEngine('Ajouter 500 sacs 25 kg farine à 1100000 DA', snapshot, 'fr');
  assert.equal(rHugeQty.pendingAction, null);
  assert.match(rHugeQty.summary, /10[\s\u00a0\u202f]?000/);

  // Cas 4 : borne prix unitaire > 500 000 DA bloquée
  const rHugePrice = runAssistantEngine('Ajouter 1 kg beurre à 600000 DA', snapshot, 'fr');
  assert.equal(rHugePrice.pendingAction, null);
  assert.match(rHugePrice.summary, /500[\s\u00a0\u202f]?000/);
});

// =============================================================================
// LOT A — ML-17 + Track 2 : Commandes Gâteaux, Caisse sans double-comptage,
//         Déduction lot OF, 30 % TTC, Édition + Audit, Annulation avec OF,
//         Vitrine code_suivi, Allergies DB & Étape cuisine DB
// =============================================================================
test('ML-17 + Track 2 (PGlite + TS) : cycle complet gâteau 30 000 DA TTC, seuil 30 % TTC, ZÉRO double comptage J1/J5, déduction lot OF à la livraison, édition auditée, annulation avec OF, code_suivi Vitrine, allergies & labo DB', async () => {
  const { db } = etat;

  // Réapprovisionner beurre pour les OF gâteaux
  await asRole(db, A_OWNER, async () => {
    await db.query(
      `select public.receptionner_lot($1::uuid, $2::uuid, 'LOT-BEU-CAKE', 10, 1000, $3::date, $4::uuid, 'Beurre cakes')`,
      [ART_BEURRE, LABO, futureDateIso, FOURN_A],
    );
  });

  // 1) Créer commande gâteau 30 000 DA TTC (25 210.08 HT + TVA 19 % = 30 000.00 TTC)
  const cake1Id = await asRole(db, A_OWNER, async () => {
    const r = await db.query(
      `select public.creer_cake(
         'Mme Yasmine', '0551998877', $1::date, 40, 25210.08, '[]'::jsonb,
         'Gâteau mariage 3 étages', true
       ) res`,
      [futureDateIso],
    );
    return r.rows[0].res.cake_id;
  });
  // Appliquer TVA 19 % sur la commande (HT 25 210.08 × 1.19 = 30 000.00 TTC)
  await asRole(db, A_OWNER, async () => {
    await db.query(
      `select public.editer_cake($1::uuid, 'Mme Yasmine', '0551998877', $2::date, 40, 25210.08, 19, 'Gâteau mariage 3 étages', '[]'::jsonb)`,
      [cake1Id, futureDateIso],
    );
  });

  // Renseigner frais livraison = 0, caution présentoir = 5 000 DA (persistés en DB)
  const fraisRes = await asRole(db, A_OWNER, async () => {
    const r = await db.query(
      `select public.maj_cake_frais_caution($1::uuid, 0, 5000, 'recue') res`,
      [cake1Id],
    );
    return r.rows[0].res;
  });
  assert.equal(Number(fraisRes.caution_presentoir_da), 5000);
  assert.equal(fraisRes.caution_statut, 'recue');

  // Associer la recette + site de production avant confirmation
  await asRole(db, A_OWNER, async () => {
    await db.query(
      `select public.affecter_production_cake($1::uuid, $2::uuid, $3::uuid, 1)`,
      [cake1Id, VER_GATEAU, LABO],
    );
  });

  // 2) Seuil 30 % sur le TTC (30 % × 30 000 = 9 000 DA, et NON 30 % × 25 210.08 = 7 563 DA)
  // Verser 7 600 DA (> 30 % HT mais < 30 % TTC) -> la confirmation DOIT échouer !
  await asRole(db, A_SELLER, async () => {
    await db.query(
      `select public.evoluer_cake_detail($1::uuid, 'payer', 7600, 'especes', $2::uuid, null, null, 'conserve')`,
      [cake1Id, SHOP],
    );
  });
  await assert.rejects(
    asRole(db, A_SELLER, async () => {
      await db.query(
        `select public.evoluer_cake_detail($1::uuid, 'confirme', null, 'especes', $2::uuid, null, null, 'conserve')`,
        [cake1Id, SHOP],
      );
    }),
    /9000|30 %|Acompte insuffisant/i,
    'ML-17 : 7 600 DA (< 30 % TTC = 9 000 DA) ne doit PAS confirmer la commande',
  );

  // Compléter 1 400 DA cash (total acompte J1 = 9 000 DA = 30 % TTC) -> confirmation réussit et crée l'OF
  await asRole(db, A_SELLER, async () => {
    await db.query(
      `select public.evoluer_cake_detail($1::uuid, 'payer', 1400, 'especes', $2::uuid, null, null, 'conserve')`,
      [cake1Id, SHOP],
    );
  });
  const confRes = await asRole(db, A_SELLER, async () => {
    const r = await db.query(
      `select public.evoluer_cake_detail($1::uuid, 'confirme', null, 'especes', $2::uuid, null, null, 'conserve') res`,
      [cake1Id, SHOP],
    );
    return r.rows[0].res;
  });
  assert.equal(confRes.statut, 'confirme');
  assert.ok(confRes.of_id, 'La confirmation doit créer un OF lié');

  // 3) Édition contrôlée APRÈS acompte + trace obligatoire dans journal_audit
  const editRes = await asRole(db, A_OWNER, async () => {
    const r = await db.query(
      `select public.editer_cake(
         $1::uuid, 'Mme Yasmine Benali', '0551998877', $2::date, 45, 25210.08, 19,
         'Sans arachides — parfum framboise', '[]'::jsonb
       ) res`,
      [cake1Id, futureDateIso],
    );
    return r.rows[0].res;
  });
  assert.equal(editRes.statut, 'confirme');
  const auditEdit = await db.query(
    `select action, details from public.journal_audit where client_id = $1 and ligne_id = $2 and action = 'EDITER_CAKE' order by cree_le desc limit 1`,
    [CLIENT, cake1Id],
  );
  assert.equal(auditEdit.rows.length, 1, 'editer_cake après acompte doit tracer dans journal_audit');
  assert.equal(Number(auditEdit.rows[0].details.apres.nb_parts), 45);

  // 4) Track 2.4 : Allergies dans cake_dz_metadata.brief_json + avancement étape cuisine DB (rôle labo)
  await asRole(db, A_OWNER, async () => {
    await db.query(
      `insert into public.cake_dz_metadata (client_id, cake_id, brief_json)
       values ($1::uuid, $2::uuid, $3::jsonb)
       on conflict (client_id, cake_id) do update set brief_json = excluded.brief_json`,
      [
        CLIENT,
        cake1Id,
        JSON.stringify({
          allergies: 'Arachides & Fruits à coque',
          flavor: 'Framboise Vanille',
          pickupTime: '17:00',
        }),
      ],
    );
  });
  const laboBrief = await asRole(db, A_LABO, async () => {
    const r = await db.query(
      `select brief_json from public.cake_dz_metadata where cake_id = $1`,
      [cake1Id],
    );
    return r.rows[0]?.brief_json;
  });
  assert.equal(laboBrief?.allergies, 'Arachides & Fruits à coque', 'Le labo doit lire les allergies directement depuis la DB');

  const stageRes = await asRole(db, A_LABO, async () => {
    const r = await db.query(
      `select public.enregistrer_etape_cuisine('cake', $1::uuid, 'decor') res`,
      [cake1Id],
    );
    return r.rows[0].res;
  });
  assert.equal(stageRes.ok, true);
  assert.equal(stageRes.stage, 'decor');
  const laboCakeRow = await asRole(db, A_LABO, async () => {
    const r = await db.query(`select kitchen_stage from public.labo_cakes where id = $1`, [cake1Id]);
    return r.rows[0];
  });
  assert.equal(laboCakeRow.kitchen_stage, 'decor');

  // 5) Simuler J1 = todayIso (acompte 9 000 DA cash) et J5 = todayIso + 4 (solde 21 000 DA cash)
  // Vérifier la synthèse SQL à J1 = 9 000 DA
  const synJ1 = (await db.query(
    `select public.patisgest_synthese_jour_caisse($1::uuid, $2::uuid, $3::date, 5000, false) s`,
    [CLIENT, SHOP, todayIso],
  )).rows[0].s;
  assert.equal(Number(synJ1.cakes_encaissements_especes_da), 9000);
  assert.equal(Number(synJ1.cakes_encaissements_ttc_da), 9000);
  assert.equal(Number(synJ1.attendu_tiroir_hors_timbre_da), 14000); // 5000 fond + 9000 acompte

  // Produire l'OF lié et passer le gâteau en 'produit'
  await asRole(db, A_LABO, async () => {
    await db.query(`select public.demarrer_of($1::uuid)`, [confRes.of_id]);
    await db.query(`select public.terminer_of($1::uuid, 1, 'LOT-WED-01', $2::date)`, [confRes.of_id, futureDateIso]);
    await db.query(`select public.evoluer_cake_detail($1::uuid, 'produit', null, 'especes', $2::uuid, null, null, 'conserve')`, [cake1Id, LABO]);
  });

  // Vérifier que le lot fini créé par l'OF a qte_rest = 1 avant livraison
  const lotBeforeDeliver = (await db.query(
    `select id, qte_rest from public.lots where client_id = $1 and numero = 'LOT-WED-01'`,
    [CLIENT],
  )).rows[0];
  assert.equal(Number(lotBeforeDeliver.qte_rest), 1);

  // Encaisser le solde 21 000 DA en espèces puis le dater à J5 (j1 + 4 jours) pour tester la séparation J1 / J5
  const j5Iso = (await db.query(`select to_char(($1::date + 4), 'YYYY-MM-DD') d`, [todayIso])).rows[0].d;
  await asRole(db, A_SELLER, async () => {
    await db.query(
      `select public.evoluer_cake_detail($1::uuid, 'payer', 21000, 'especes', $2::uuid, null, null, 'conserve')`,
      [cake1Id, SHOP],
    );
  });
  // Mettre date_dz du 3e paiement (le solde 21 000 DA) à J5 pour vérifier l'isolation stricte J1 vs J5
  await db.query(
    `update public.cakes
        set paiements = jsonb_set(paiements, '{2,date_dz}', to_jsonb($2::text))
      where id = $1`,
    [cake1Id, j5Iso],
  );

  // Passer le gâteau en 'livre' -> déduit automatiquement le lot fini LOT-WED-01 !
  const livRes = await asRole(db, A_SELLER, async () => {
    const r = await db.query(
      `select public.evoluer_cake_detail($1::uuid, 'livre', null, 'especes', $2::uuid, null, null, 'conserve') res`,
      [cake1Id, SHOP],
    );
    return r.rows[0].res;
  });
  assert.equal(livRes.statut, 'livre');
  assert.equal(livRes.lots_deduits.length, 1);
  assert.equal(Number(livRes.lots_deduits[0].qte), 1);

  const lotAfterDeliver = (await db.query(
    `select qte_rest from public.lots where id = $1`,
    [lotBeforeDeliver.id],
  )).rows[0];
  assert.equal(Number(lotAfterDeliver.qte_rest), 0, 'ML-17 : le lot fini de l OF doit être automatiquement déduit au passage livre');

  // Synthèse SQL à J1 = 9 000 DA UNIQUEMENT ; Synthèse SQL à J5 = 21 000 DA UNIQUEMENT (ZÉRO double comptage !)
  const synJ1Final = (await db.query(
    `select public.patisgest_synthese_jour_caisse($1::uuid, $2::uuid, $3::date, 0, false) s`,
    [CLIENT, SHOP, todayIso],
  )).rows[0].s;
  const synJ5Final = (await db.query(
    `select public.patisgest_synthese_jour_caisse($1::uuid, $2::uuid, $3::date, 0, false) s`,
    [CLIENT, SHOP, j5Iso],
  )).rows[0].s;
  assert.equal(Number(synJ1Final.cakes_encaissements_ttc_da), 9000);
  assert.equal(Number(synJ5Final.cakes_encaissements_ttc_da), 21000);
  assert.equal(
    Number(synJ1Final.cakes_encaissements_ttc_da) + Number(synJ5Final.cakes_encaissements_ttc_da),
    30000,
    'ML-17 : J1 (9 000) + J5 (21 000) = 30 000 DA TTC exacts sans aucun double comptage',
  );

  // Vérifier la convergence TS (daily-cash-truth, Z-ticket, SIG mensuel, Export Comptable & DGI)
  const cakeRow = (await db.query(`select id, numero, tva_pct, site_id, paiements from public.cakes where id = $1`, [cake1Id])).rows[0];
  const canonicalCakePayments = (cakeRow.paiements ?? []).map((p) => ({
    montantDa: Number(p.montant ?? 0),
    type: p.type ?? null,
    modePaiement: p.mode ?? 'especes',
    dateDz: p.date_dz ?? null,
    at: p.at ?? null,
  }));

  const truthJ1 = computeDailyCashTruth({
    fondInitialDa: 0,
    ventes: [],
    avoirs: [],
    reglementsCredits: [],
    sortiesTiroir: [],
    avancesSalarialesDa: 0,
    cakesPayments: canonicalCakePayments,
    targetDateDz: todayIso,
  });
  const truthJ5 = computeDailyCashTruth({
    fondInitialDa: 0,
    ventes: [],
    avoirs: [],
    reglementsCredits: [],
    sortiesTiroir: [],
    avancesSalarialesDa: 0,
    cakesPayments: canonicalCakePayments,
    targetDateDz: j5Iso,
  });
  assert.equal(truthJ1.cakesEncaissementsTtcDa, 9000);
  assert.equal(truthJ5.cakesEncaissementsTtcDa, 21000);
  assert.equal(truthJ1.cakesEncaissementsTtcDa + truthJ5.cakesEncaissementsTtcDa, 30000);

  const zJ5 = buildDzEveningZTicket({
    lang: 'fr',
    shopName: 'Pâtisserie Sprint 2',
    dateIso: j5Iso,
    totalSalesDa: truthJ5.caNetTtcDa,
    ticketsCount: 0,
    fondInitialDa: 5000,
    cashExpectedDa: 0,
    cardSalesDa: 0,
    mobileSalesDa: 0,
    creditSalesDa: 0,
    cakesEncaissementsEspecesDa: truthJ5.cakesEncaissementsEspecesDa,
    cakesEncaissementsTtcDa: truthJ5.cakesEncaissementsTtcDa,
    cashCountedDa: 26000,
    cashVarianceDa: 0,
    drawerMarketDa: 0,
    drawerAdvancesDa: 0,
    drawerOwnerDa: 0,
    todayPresentCount: 0,
    todayHalfCount: 0,
    todayAbsentCount: 0,
    unpaidWholesalersDa: 0,
    openCustomerCreditsDa: 0,
  });
  assert.equal(zJ5.netCashAfterOutsDa, 26000);

  const sigSites = [{ id: SHOP, label: 'Boutique Pilote', type: 'boutique' }];
  const sigConfig = createDefaultMonthlyFinanceConfig(sigSites);
  const sigSnaps = [{ siteId: SHOP, label: 'Boutique Pilote', revenuePeriodDa: 0, cakesPaymentsPeriodDa: 30000 }];
  const sig = buildMonthlySigReport({
    sites: sigSites,
    allSnapshots: sigSnaps,
    selectedSnapshots: sigSnaps,
    periodDays: 30,
    config: sigConfig,
  });
  assert.equal(sig.consolidated.monthlyRevenueDa, 30000);

  const expCakes = extraireEcrituresPaiementsCakes(
    [{ id: cakeRow.id, numero: cakeRow.numero, site: 'Boutique Pilote', tvaPct: 19, paiements: cakeRow.paiements }],
  );
  const ecritures = ecrituresComptables({ ventes: expCakes.ventes, avoirs: expCakes.avoirs });
  const eq = controleEquilibre(ecritures);
  assert.equal(eq.ok, true);
  assert.equal(eq.verse, true);
  assert.equal(eq.totalTTC, 30000, 'Export Comptable & DGI : total encaissé = 30 000 DA sans double comptage');

  // 6) Annulation contrôlée AVEC of_id IS NOT NULL + remboursement tracé de l'acompte
  const cake2Id = await asRole(db, A_OWNER, async () => {
    const r = await db.query(
      `select public.creer_cake(
         'M. Karim', '0552112233', $1::date, 25, 10000, '[]'::jsonb,
         'Gâteau anniversaire', true
       ) res`,
      [futureDateIso],
    );
    return r.rows[0].res.cake_id;
  });
  await asRole(db, A_OWNER, async () => {
    await db.query(`select public.affecter_production_cake($1::uuid, $2::uuid, $3::uuid, 1)`, [cake2Id, VER_GATEAU, LABO]);
    await db.query(`select public.evoluer_cake_detail($1::uuid, 'payer', 4000, 'especes', $2::uuid, null, null, 'conserve')`, [cake2Id, SHOP]);
    await db.query(`select public.evoluer_cake_detail($1::uuid, 'confirme', null, 'especes', $2::uuid, null, null, 'conserve')`, [cake2Id, SHOP]);
  });
  const cake2BeforeCancel = (await db.query(`select of_id, statut from public.cakes where id = $1`, [cake2Id])).rows[0];
  assert.ok(cake2BeforeCancel.of_id, 'cake2 doit avoir un OF lié avant annulation');

  const cancelRes = await asRole(db, A_OWNER, async () => {
    const r = await db.query(
      `select public.evoluer_cake_detail($1::uuid, 'annule', null, 'especes', $2::uuid, null, null, 'rembourse') res`,
      [cake2Id, SHOP],
    );
    return r.rows[0].res;
  });
  assert.equal(cancelRes.statut, 'annule');
  assert.equal(cancelRes.acompte_mode, 'rembourse');
  assert.equal(Number(cancelRes.paid), 0);

  const of2AfterCancel = (await db.query(`select statut from public.ordres_fabrication where id = $1`, [cake2BeforeCancel.of_id])).rows[0];
  assert.equal(of2AfterCancel.statut, 'annule', 'L OF planifié lié au gâteau annulé doit passer au statut annule');

  // Vérifier que le remboursement de 4 000 DA annule l'encaissement de 4 000 DA dans la synthèse du jour (retour exact à 9 000 DA net)
  const synAfterRefund = (await db.query(
    `select public.patisgest_synthese_jour_caisse($1::uuid, $2::uuid, $3::date, 0, false) s`,
    [CLIENT, SHOP, todayIso],
  )).rows[0].s;
  assert.equal(Number(synAfterRefund.cakes_encaissements_especes_da), 13000); // 9000 + 4000
  assert.equal(Number(synAfterRefund.cakes_remboursements_especes_da), 4000);
  assert.equal(Number(synAfterRefund.cakes_encaissements_ttc_da), 9000);
  assert.equal(Number(synAfterRefund.attendu_tiroir_hors_timbre_da), 9000);

  // 7) Vitrine : patisgest_demander_commande retourne explicitement code_suivi
  const vitrineRes = await asService(db, async () => {
    const r = await db.query(
      `select public.patisgest_demander_commande(
         'maison-sprint2', 'wedding-cake-royal', 'Client Vitrine', '0559112233',
         $1::date, 20, 'Sans gluten', 'vitrine-key-sprint2-0001'
       ) res`,
      [futureDateIso],
    );
    return r.rows[0].res;
  });
  assert.ok(typeof vitrineRes.code_suivi === 'string' && vitrineRes.code_suivi.length >= 6, 'patisgest_demander_commande doit retourner un code_suivi explicite');
  assert.ok(vitrineRes.numero);
});
```

### `patisgest-app/tests/sprint3-offline-securite-terrain.test.mjs`

> **Rôle / Sprint :** Suite de preuves Sprint 3 (12/12 PASS sur PGlite réel)

- **Lignes :** 725 · **Taille :** 29641 octets · **SHA-256 :** `0508ca412601b01ea049041d5855ff07f5b2eed9f4eace11277ab06c57430176`

```js
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { access, readFile } from 'node:fs/promises';
import { creerChaineActive } from './support/chaine-active.mjs';
import {
  countPendingSalesForClient,
  createQueuedCartSale,
  dateAlgiersIso,
  PREFIXE_FILE_V2,
} from '../src/lib/sale-queue.ts';
import {
  dismissOfflineOp,
  enqueueOfflineOp,
  retryOfflineOp,
  syncOfflineOps,
} from '../src/lib/offline-ops-queue.ts';
import {
  construireSauvegarde,
  empreinte,
} from '../src/lib/sauvegarde.ts';
import {
  calculerSignatureHmacSauvegarde,
  resoudreSecretHmacSauvegarde,
  signerSauvegardeHmac,
  verifierSignatureHmacSauvegarde,
} from '../src/lib/sauvegarde-hmac.ts';
import {
  GRACE_CACHE_ESSAI_MS,
  resoudreStatutEssaiSurTimeout,
} from '../src/lib/trial-timeout-policy.ts';
import {
  filterAssistantSnapshotByModules,
  isAssistantActionAllowed,
  isModuleHrefEnabled,
} from '../src/lib/module-filter.ts';
import { buildRawBtPrintHref } from '../src/lib/escpos-bluetooth.ts';

/*
 * SPRINT 3 — PREUVES AUTOMATISÉES :
 *   LOT A (ML-20 + Track 3.3) :
 *     - Rejeu hors-ligne vendre_panier_complet : p_date_vente_originale [J-7..J],
 *       puFige/prixTtcFige après hausse catalogue + trace VENTE_HORS_LIGNE_ECART_PRIX,
 *       préservation remise_da / emballage_da / paiements_detail
 *     - countPendingSalesForClient multi-caissiers sur même tablette
 *     - offline-ops-queue : dead-letter sans blocage Head-of-Line + retry + dismiss
 *   LOT B (RT-08 + Licence + acces_modules) :
 *     - Signature HMAC-SHA256 sauvegardes : valide, falsifiée, absente, clonage cross-tenant
 *     - Politique timeout essai/licence : zéro fail-open pour compte verrouillé/expiré, grâce 15 min
 *     - Autorité stricte acces_modules sur PâtiAssistant et navigation
 *   LOT C (Onboarding 10 min + Rush Aïd + Régime minceur) :
 *     - importer_pack_patisserie_dz : 35 articles (19 produits dont Baguette 10 DA + 16 matières),
 *       activité 'viennoiserie', persistance clients.regime_fiscal, stock_depart -> stock_initialise
 *     - configurer_quota_vitrine + patisgest_demander_commande : quota configurable Rush Aïd
 *     - Suppression confirmée des 5 composants redondants
 *   LOT D (Xprinter RawBT + Perf FR + RTL) :
 *     - buildRawBtPrintHref génère une URI rawbt:base64,... valide
 *     - locale-provider.tsx : 0 MutationObserver en français, debounce 100 ms en AR/EN
 */

const CLIENT_A = '31313131-3131-4131-8131-313131313073';
const CLIENT_B = '31313131-3131-4131-8131-313131313074';
const CLIENT_C = '31313131-3131-4131-8131-313131313075';

const SHOP_A = '32323232-3232-4232-8232-323232323001';
const SHOP_B = '32323232-3232-4232-8232-323232323002';
const SHOP_C = '32323232-3232-4232-8232-323232323003';

const U_OWNER_A = '33333333-3333-4333-8333-333333333001';
const A_OWNER_A = '34343434-3434-4434-8434-343434343001';
const U_SELLER_A = '33333333-3333-4333-8333-333333333002';
const A_SELLER_A = '34343434-3434-4434-8434-343434343002';

const U_OWNER_B = '33333333-3333-4333-8333-333333333003';
const A_OWNER_B = '34343434-3434-4434-8434-343434343003';

const U_OWNER_C = '33333333-3333-4333-8333-333333333004';
const A_OWNER_C = '34343434-3434-4434-8434-343434343004';

const ART_ECLAIR = '36363636-3636-4636-8636-363636363001';

let etat;
let todayIso;
let yesterdayIso;
let tooOldIso;
let tomorrowIso;

function makeMemoryStorage() {
  const map = new Map();
  return {
    get length() {
      return map.size;
    },
    key(index) {
      return Array.from(map.keys())[index] ?? null;
    },
    getItem(k) {
      return map.has(k) ? map.get(k) : null;
    },
    setItem(k, v) {
      map.set(k, String(v));
    },
    removeItem(k) {
      map.delete(k);
    },
  };
}

async function asRole(db, authUid, fn) {
  await db.exec('begin');
  try {
    await db.exec(
      `set local role authenticated; select set_config('test.uid','${authUid}',true)`,
    );
    const res = await fn();
    await db.exec('commit');
    return res;
  } catch (err) {
    await db.exec('rollback');
    throw err;
  }
}

before(async () => {
  etat = await creerChaineActive();
  const { db } = etat;

  const d = await db.query(
    `select
       to_char((now() at time zone 'Africa/Algiers')::date, 'YYYY-MM-DD') as today,
       to_char(((now() at time zone 'Africa/Algiers')::date - 1), 'YYYY-MM-DD') as yesterday,
       to_char(((now() at time zone 'Africa/Algiers')::date - 8), 'YYYY-MM-DD') as too_old,
       to_char(((now() at time zone 'Africa/Algiers')::date + 1), 'YYYY-MM-DD') as tomorrow`,
  );
  todayIso = d.rows[0].today;
  yesterdayIso = d.rows[0].yesterday;
  tooOldIso = d.rows[0].too_old;
  tomorrowIso = d.rows[0].tomorrow;

  // Vérifier l'idempotence de la migration 73 (rejeu sans erreur)
  const sql73 = await readFile(
    new URL('../supabase/73-terrain-dz-offline-securite.sql', import.meta.url),
    'utf8',
  );
  await db.exec(sql73);

  await db.exec(`
    insert into auth.users (id, email) values
      ('${A_OWNER_A}', 'patron-s3a@test.dz'),
      ('${A_SELLER_A}', 'vendeur-s3a@test.dz'),
      ('${A_OWNER_B}', 'patron-s3b@test.dz'),
      ('${A_OWNER_C}', 'patron-s3c@test.dz');

    insert into public.clients (id, nom) values
      ('${CLIENT_A}', 'Pâtisserie Sprint 3 A'),
      ('${CLIENT_B}', 'Pâtisserie Sprint 3 B'),
      ('${CLIENT_C}', 'Viennoiserie Sprint 3 C');

    insert into public.sites (id, client_id, nom, type, subdomain, publication) values
      ('${SHOP_A}', '${CLIENT_A}', 'Comptoir A', 'boutique', 'maison-sprint3-a', 'publiee'),
      ('${SHOP_B}', '${CLIENT_B}', 'Comptoir B', 'boutique', 'maison-sprint3-b', 'publiee'),
      ('${SHOP_C}', '${CLIENT_C}', 'Comptoir C', 'boutique', 'maison-sprint3-c', 'publiee');

    insert into public.utilisateurs (id, client_id, auth_user_id, email, nom, role) values
      ('${U_OWNER_A}', '${CLIENT_A}', '${A_OWNER_A}', 'patron-s3a@test.dz', 'Patron A', 'proprietaire'),
      ('${U_SELLER_A}', '${CLIENT_A}', '${A_SELLER_A}', 'vendeur-s3a@test.dz', 'Caissier A', 'vendeur'),
      ('${U_OWNER_B}', '${CLIENT_B}', '${A_OWNER_B}', 'patron-s3b@test.dz', 'Patron B', 'proprietaire'),
      ('${U_OWNER_C}', '${CLIENT_C}', '${A_OWNER_C}', 'patron-s3c@test.dz', 'Patron C', 'proprietaire');

    insert into public.equipe_sites (utilisateur_id, site_id) values
      ('${U_OWNER_A}', '${SHOP_A}'),
      ('${U_SELLER_A}', '${SHOP_A}'),
      ('${U_OWNER_B}', '${SHOP_B}'),
      ('${U_OWNER_C}', '${SHOP_C}');

    insert into public.articles (id, client_id, code, nom, niveau, unite, seuil, pv_ht, tva) values
      ('${ART_ECLAIR}', '${CLIENT_A}', 'PF-ECL', 'Éclair chocolat', 'produit', 'pcs', 10, 200, 0);

    insert into public.recette_familles (client_id, code, nom, produit_id, visible_vitrine) values
      ('${CLIENT_A}', 'REC-ECL', 'Éclair chocolat', '${ART_ECLAIR}', true);
  `);
});

after(async () => {
  await etat?.fermer?.();
});

// ============================================================================
// 1. SCHEMA & MIGRATION 73
// ============================================================================

test('Sprint 3 DB : app_schema_version >= 73 et colonnes vitrine/stock_initialise actives', async () => {
  const { db } = etat;
  const ver = await db.query('select version from public.app_schema_version');
  assert.ok(Number(ver.rows[0].version) >= 73);

  const clientRow = await db.query(
    `select vitrine_max_commandes_heure, stock_initialise from public.clients where id = $1`,
    [CLIENT_A],
  );
  assert.equal(Number(clientRow.rows[0].vitrine_max_commandes_heure), 120);
  assert.equal(clientRow.rows[0].stock_initialise, false);
});

// ============================================================================
// 2. LOT A — MODE HORS-LIGNE POS (ML-20 + QUEUES)
// ============================================================================

test('LOT A (ML-20) : vendre_panier_complet honore date_vente_originale, puFige après hausse catalogue, remise, emballage et paiement mixte', async () => {
  const { db } = etat;

  // Le patron hausse le prix de l'éclair de 200 DA à 220 DA AVANT que le ticket hors-ligne ne synchronise
  await asRole(db, A_OWNER_A, async () => {
    await db.query(
      `update public.articles set pv_ht = 220 where id = $1`,
      [ART_ECLAIR],
    );
  });

  // Rejeu d'un ticket pris HIER hors-ligne : 10 éclairs à 200 DA figé, remise 200 DA (10%),
  // emballage 100 DA -> total attendu = 2000 - 200 + 100 = 1 900 DA,
  // payé 1 000 DA espèces + 900 DA mobile (BaridiMob).
  const ticketOffline = '44444444-4444-4444-8444-444444444001';
  const res = await asRole(db, A_OWNER_A, async () => {
    const r = await db.query(
      `select public.vendre_panier_complet(
         $1::uuid,
         $2::jsonb,
         $3::text,
         'especes'::text,
         200::numeric,
         100::numeric,
         'Boîte pâtissière'::text,
         $4::jsonb,
         null::jsonb,
         null::text,
         null::text,
         $5::date
       ) as data`,
      [
        SHOP_A,
        JSON.stringify([{ article_id: ART_ECLAIR, qte: 10, puFige: 200, prixTtcFige: 200 }]),
        ticketOffline,
        JSON.stringify([
          { mode: 'especes', amountDa: 1000 },
          { mode: 'mobile', amountDa: 900 },
        ]),
        yesterdayIso,
      ],
    );
    return r.rows[0].data;
  });

  assert.equal(Number(res.totalTTC), 1900, 'Total TTC doit utiliser le prix figé 200 DA - 200 remise + 100 emballage');

  const vente = await db.query(
    `select to_char(date_vente, 'YYYY-MM-DD') as date_vente, total_ttc, remise_da, emballage_da, paiements_detail, lignes
       from public.ventes where id = $1`,
    [res.sale_id],
  );
  assert.equal(vente.rows[0].date_vente, yesterdayIso, 'La date métier doit rester celle de la vente hors-ligne (hier)');
  assert.equal(Number(vente.rows[0].total_ttc), 1900);
  assert.equal(Number(vente.rows[0].remise_da), 200);
  assert.equal(Number(vente.rows[0].emballage_da), 100);
  assert.equal(vente.rows[0].paiements_detail.length, 2);
  assert.equal(Number(vente.rows[0].lignes[0].pu), 200);
  assert.equal(Number(vente.rows[0].lignes[0].ecartPrixFigeDa), -200, 'Écart prix figé (-200 DA sur la ligne de 10) tracé');

  // Vérifier la trace dans journal_audit
  const audit = await db.query(
    `select action, details from public.journal_audit
      where client_id = $1 and action = 'VENTE_HORS_LIGNE_ECART_PRIX'`,
    [CLIENT_A],
  );
  assert.equal(audit.rows.length, 1, 'Une entrée audit VENTE_HORS_LIGNE_ECART_PRIX doit être écrite');
  assert.equal(Number(audit.rows[0].details.ecart_total_ttc_da), -200);
});

test('LOT A (ML-20) : vendre_panier_complet refuse date_vente_originale > 7 jours ou future', async () => {
  const { db } = etat;

  await assert.rejects(
    () =>
      asRole(db, A_OWNER_A, () =>
        db.query(
          `select public.vendre_panier_complet($1::uuid, $2::jsonb, $3::text, 'especes'::text, 0::numeric, 0::numeric, null::text, null::jsonb, null::jsonb, null::text, null::text, $4::date)`,
          [
            SHOP_A,
            JSON.stringify([{ article_id: ART_ECLAIR, qte: 1 }]),
            '44444444-4444-4444-8444-444444444002',
            tooOldIso,
          ],
        ),
      ),
    /hors fenetre autorisee/i,
  );

  await assert.rejects(
    () =>
      asRole(db, A_OWNER_A, () =>
        db.query(
          `select public.vendre_panier_complet($1::uuid, $2::jsonb, $3::text, 'especes'::text, 0::numeric, 0::numeric, null::text, null::jsonb, null::jsonb, null::text, null::text, $4::date)`,
          [
            SHOP_A,
            JSON.stringify([{ article_id: ART_ECLAIR, qte: 1 }]),
            '44444444-4444-4444-8444-444444444003',
            tomorrowIso,
          ],
        ),
      ),
    /hors fenetre autorisee/i,
  );
});

test('LOT A : sale-queue conserve puFige/dateVenteOriginale et countPendingSalesForClient compte multi-caissiers isolé par client', () => {
  const storage = makeMemoryStorage();

  const saleA1 = createQueuedCartSale({
    ticket: '55555555-5555-4555-8555-555555555001',
    siteId: SHOP_A,
    siteLabel: 'Comptoir A',
    lignes: [{ articleId: ART_ECLAIR, articleLabel: 'Éclair', qte: 3, puFige: 200, prixTtcFige: 200 }],
    modePaiement: 'especes',
    discountDa: 50,
    packagingDa: 100,
    dateVenteOriginale: '2026-12-10',
  });
  assert.equal(saleA1.lignes[0].puFige, 200);
  assert.equal(saleA1.lignes[0].prixTtcFige, 200);
  assert.equal(saleA1.dateVenteOriginale, '2026-12-10');
  assert.match(dateAlgiersIso(), /^\d{4}-\d{2}-\d{2}$/);

  const saleA2 = createQueuedCartSale({
    ticket: '55555555-5555-4555-8555-555555555002',
    siteId: SHOP_A,
    siteLabel: 'Comptoir A',
    lignes: [{ articleId: ART_ECLAIR, articleLabel: 'Éclair', qte: 1, puFige: 200 }],
  });
  const saleB1 = createQueuedCartSale({
    ticket: '55555555-5555-4555-8555-555555555003',
    siteId: SHOP_B,
    siteLabel: 'Comptoir B',
    lignes: [{ articleId: ART_ECLAIR, articleLabel: 'Éclair', qte: 2 }],
  });

  // Caissier 1 et Caissier 2 du CLIENT_A + Caissier du CLIENT_B sur même appareil
  storage.setItem(`${PREFIXE_FILE_V2}${JSON.stringify([CLIENT_A, A_OWNER_A])}`, JSON.stringify([saleA1]));
  storage.setItem(`${PREFIXE_FILE_V2}${JSON.stringify([CLIENT_A, A_SELLER_A])}`, JSON.stringify([saleA2]));
  storage.setItem(`${PREFIXE_FILE_V2}${JSON.stringify([CLIENT_B, A_OWNER_B])}`, JSON.stringify([saleB1]));

  const countsForOwner = countPendingSalesForClient(storage, CLIENT_A, A_OWNER_A);
  assert.deepEqual(countsForOwner, { total: 2, own: 1, otherCashiers: 1, unreadableQueues: 0 });

  const countsForOther = countPendingSalesForClient(storage, CLIENT_B, A_OWNER_B);
  assert.deepEqual(countsForOther, { total: 1, own: 1, otherCashiers: 0, unreadableQueues: 0 });
});

test('LOT A : offline-ops-queue isole les refus métier en dead-letter (zéro Head-of-Line) + retry/dismiss', async () => {
  const storage = makeMemoryStorage();
  const identity = { clientId: CLIENT_A, authUserId: A_OWNER_A };

  const opBad = await enqueueOfflineOp(
    { kind: 'pointage', label: 'Pointage invalide', payload: { x: 1 }, scopeKey: CLIENT_A, authUserId: A_OWNER_A },
    storage,
  );
  const opGood = await enqueueOfflineOp(
    { kind: 'crm', label: 'Client fidèle', payload: { nom: 'Karim' }, scopeKey: CLIENT_A, authUserId: A_OWNER_A },
    storage,
  );

  // opBad échoue de manière définitive (refus métier) -> NE doit PAS bloquer opGood !
  const firstRun = await syncOfflineOps(
    identity,
    async (op) => {
      if (op.id === opBad.id) return { ok: false, erreur: 'Doublon métier refusé' };
      return { ok: true, operationId: op.id };
    },
    storage,
  );
  assert.deepEqual(firstRun, { synced: 1, failed: 1, remaining: 1 });

  // Un second sync ignore opBad tant qu'il est en status 'failed'
  let called = 0;
  const secondRun = await syncOfflineOps(
    identity,
    async () => {
      called++;
      return { ok: true };
    },
    storage,
  );
  assert.equal(called, 0);
  assert.deepEqual(secondRun, { synced: 0, failed: 0, remaining: 1 });

  // retryOfflineOp remet opBad en 'pending'
  assert.equal(await retryOfflineOp(identity, opBad.id, storage), true);
  // dismissOfflineOp permet de l'ignorer proprement
  assert.equal(await dismissOfflineOp(identity, opBad.id, storage), true);

  // Vérifier qu'une erreur réseau transitoire arrête bien la boucle sans jeter en dead-letter
  const opNet1 = await enqueueOfflineOp(
    { kind: 'dette', label: 'Dette 1', payload: { m: 500 }, scopeKey: CLIENT_A, authUserId: A_OWNER_A },
    storage,
  );
  await enqueueOfflineOp(
    { kind: 'dette', label: 'Dette 2', payload: { m: 700 }, scopeKey: CLIENT_A, authUserId: A_OWNER_A },
    storage,
  );
  let netCalls = 0;
  const netRun = await syncOfflineOps(
    identity,
    async () => {
      netCalls++;
      return { ok: false, transient: true, erreur: 'Réseau indisponible' };
    },
    storage,
  );
  assert.equal(netCalls, 1, 'Une erreur transitoire doit interrompre la boucle');
  assert.deepEqual(netRun, { synced: 0, failed: 0, remaining: 2 });
  assert.ok(opGood.id && opNet1.id);
});

// ============================================================================
// 3. LOT B — ANTI-CLONAGE HMAC (RT-08), TIMEOUT ESSAI & ACCES_MODULES
// ============================================================================

test('LOT B.1 (RT-08) : sauvegarde HMAC-SHA256 accepte valide et bloque falsification, absence et clonage cross-tenant', () => {
  const secret = 'super-secret-hmac-patisgest-prod-2026';
  assert.equal(resoudreSecretHmacSauvegarde('trop-court'), null);
  assert.equal(resoudreSecretHmacSauvegarde(secret), secret);

  const tables = [
    { table: 'clients', lignes: [{ id: CLIENT_A, nom: 'Maison A' }] },
    { table: 'articles', lignes: [{ id: ART_ECLAIR, client_id: CLIENT_A, nom: 'Éclair' }] },
  ];
  const rawDump = construireSauvegarde(CLIENT_A, 'Maison A', tables);
  const signedDump = signerSauvegardeHmac(rawDump, secret, 73);

  // 1. Valide
  assert.equal(verifierSignatureHmacSauvegarde(signedDump, CLIENT_A, secret).ok, true);

  // 2. Signature absente -> refus
  const unsignedCheck = verifierSignatureHmacSauvegarde(rawDump, CLIENT_A, secret);
  assert.equal(unsignedCheck.ok, false);

  // 3. Altération d'un octet dans tables -> refus
  const tampered = structuredClone(signedDump);
  tampered.tables[1].lignes[0].nom = 'Éclair falsifié';
  const tamperedCheck = verifierSignatureHmacSauvegarde(tampered, CLIENT_A, secret);
  assert.equal(tamperedCheck.ok, false);

  // 4. Scénario RT-08 exact : clonage vers un nouveau tenant essai 90j (CLIENT_B) même en recalculant FNV-1a
  const cloned = structuredClone(signedDump);
  cloned.client_id = CLIENT_B;
  cloned.tables[0].lignes[0].id = CLIENT_B;
  cloned.tables[1].lignes[0].client_id = CLIENT_B;
  cloned.empreinte = empreinte(JSON.stringify(cloned.tables));
  const cloneCheck = verifierSignatureHmacSauvegarde(cloned, CLIENT_B, secret);
  assert.equal(cloneCheck.ok, false, 'Le clonage vers un nouvel essai 90j doit être bloqué par le HMAC');

  // 5. Mauvais secret ou secret manquant -> fail-closed
  assert.equal(verifierSignatureHmacSauvegarde(signedDump, CLIENT_A, null).ok, false);
  assert.equal(
    verifierSignatureHmacSauvegarde(signedDump, CLIENT_A, 'autre-secret-completement-different-2026').ok,
    false,
  );
  assert.match(calculerSignatureHmacSauvegarde(rawDump, secret, 73), /^hmac-sha256:[0-9a-f]{64}$/);
});

test('LOT B.2 : resoudreStatutEssaiSurTimeout empêche tout fail-open sur compte verrouillé ou expiré', () => {
  const baseMs = Date.parse('2026-12-13T10:00:00Z');
  const makeStatus = (overrides = {}) => ({
    clientId: CLIENT_A,
    clientNom: 'Maison A',
    statutAbonnement: 'essai',
    essaiDureeJours: 90,
    essaiDebutAt: '2026-09-15T00:00:00Z',
    essaiFinAt: '2026-12-20T00:00:00Z',
    payeAt: null,
    licenseVersion: 1,
    serverNow: '2026-12-13T10:00:00Z',
    verrouille: false,
    joursRestants: 7,
    utilisateurTelephone: null,
    signedBundle: { token: 't', publicJwk: {}, payload: {} },
    ...overrides,
  });

  // 1. Compte verrouillé -> reste VERROUILLÉ même sur timeout RPC (même après > 15 min)
  const lockedEntry = { status: makeStatus({ verrouille: true, joursRestants: 0 }), verifiedAtMs: baseMs };
  const resLocked = resoudreStatutEssaiSurTimeout(null, lockedEntry, baseMs + GRACE_CACHE_ESSAI_MS * 10);
  assert.equal(resLocked?.verrouille, true);

  // 2. Compte essai expiré depuis la dernière vérif -> bascule VERROUILLÉ sur timeout RPC
  const expiringEntry = {
    status: makeStatus({ essaiFinAt: '2026-12-13T10:05:00Z', verrouille: false }),
    verifiedAtMs: baseMs,
  };
  const resExpired = resoudreStatutEssaiSurTimeout(null, expiringEntry, Date.parse('2026-12-13T10:06:00Z'));
  assert.equal(resExpired?.verrouille, true);

  // 3. Compte actif dans la grâce (10 min <= 15 min) -> conservé
  const activeEntry = { status: makeStatus({ statutAbonnement: 'paye', verrouille: false }), verifiedAtMs: baseMs };
  const resWithinGrace = resoudreStatutEssaiSurTimeout(null, activeEntry, baseMs + 10 * 60_000);
  assert.equal(resWithinGrace?.verrouille, false);
  assert.equal(resWithinGrace?.statutAbonnement, 'paye');

  // 4. Grâce dépassée (> 15 min) -> retourne null (cache expiré)
  const resPastGrace = resoudreStatutEssaiSurTimeout(null, activeEntry, baseMs + GRACE_CACHE_ESSAI_MS + 1);
  assert.equal(resPastGrace, null);
});

test('LOT B.3 : module-filter applique l’autorité stricte acces_modules sur PâtiAssistant et la navigation', () => {
  const disabled = new Set(['stocks', 'cake-design', 'transferts', 'cloture']);

  // Actions assistant
  assert.equal(isAssistantActionAllowed('entree_stock', disabled), false);
  assert.equal(isAssistantActionAllowed('declarer_pertes', disabled), false);
  assert.equal(isAssistantActionAllowed('encaisser_credit', disabled), true);
  assert.equal(isAssistantActionAllowed('production_plan', disabled), true);
  // Fail-closed si lecture acces_modules a échoué (null)
  assert.equal(isAssistantActionAllowed('encaisser_credit', null), false);

  // Navigation
  assert.equal(isModuleHrefEnabled('/transferts', disabled), false);
  assert.equal(isModuleHrefEnabled('/cake-design', disabled), false);
  assert.equal(isModuleHrefEnabled('/caisse', disabled), true);
  assert.equal(isModuleHrefEnabled('/tableau-de-bord', null), true);
  assert.equal(isModuleHrefEnabled('/parametres', null), true);
  assert.equal(isModuleHrefEnabled('/caisse', null), false);

  // Filtrage du snapshot PâtiAssistant
  const snapshot = {
    source: 'supabase',
    todayIso: '2026-12-13',
    establishmentName: 'Test',
    sites: [],
    articles: [
      { id: 'p1', niveau: 'produit' },
      { id: 'm1', niveau: 'matiere' },
    ],
    lots: [{ id: 'l1' }],
    sales: [{ id: 'v1' }],
    series: [{ date: '2026-12-13', total: 1000 }],
    credits: [{ id: 'cr1' }],
    cakes: [{ id: 'ck1' }],
    orders: [{ id: 'of1' }],
    dailyProduction: { total: 5 },
    recipes: [{ id: 'r1' }],
    impactVersions: [{ id: 'iv1' }],
    unitCostsByArticleId: { p1: 120 },
    closings: [{ id: 'cl1' }],
    suppliers: [{ id: 'f1' }],
    pendingPriceAlertsCount: 3,
  };
  const filtered = filterAssistantSnapshotByModules(snapshot, disabled);
  assert.deepEqual(filtered.lots, []);
  assert.deepEqual(filtered.articles, [{ id: 'p1', niveau: 'produit' }]);
  assert.deepEqual(filtered.cakes, []);
  assert.deepEqual(filtered.closings, []);
  assert.equal(filtered.sales.length, 1);
  assert.equal(filtered.orders.length, 1);
});

// ============================================================================
// 4. LOT C — ONBOARDING 35 ARTICLES DZ, QUOTA VITRINE RUSH AÏD & RÉGIME MINCEUR
// ============================================================================

test('LOT C : importer_pack_patisserie_dz insère les 35 articles DZ (dont Baguette 10 DA), persiste regime_fiscal et stock_depart', async () => {
  const { db } = etat;

  // 1. Activité mixte + régime réel + stock de départ
  const resMixte = await asRole(db, A_OWNER_B, async () => {
    const r = await db.query(
      `select public.importer_pack_patisserie_dz('mixte', 'reel', true) as data`,
    );
    return r.rows[0].data;
  });

  assert.equal(Number(resMixte.imported), 35, 'Le pack mixte doit insérer exactement 35 articles (19 produits + 16 matières)');
  assert.equal(resMixte.regime_fiscal, 'REEL');
  assert.ok(Number(resMixte.lots_initiaux) >= 35, 'Un lot de départ doit être créé par article quand p_stock_depart = true');
  assert.equal(resMixte.stock_initialise, true);

  const counts = await db.query(
    `select niveau, count(*)::int as n from public.articles where client_id = $1 group by niveau`,
    [CLIENT_B],
  );
  const byLevel = Object.fromEntries(counts.rows.map((r) => [r.niveau, r.n]));
  assert.equal(byLevel.produit, 19);
  assert.equal(byLevel.matiere, 16);

  const baguette = await db.query(
    `select nom, pv_ht, tva from public.articles where client_id = $1 and code = 'PF-BGO'`,
    [CLIENT_B],
  );
  assert.equal(baguette.rows.length, 1, 'La baguette ordinaire subventionnée 10 DA doit être présente');
  assert.equal(Number(baguette.rows[0].pv_ht), 10);
  assert.equal(Number(baguette.rows[0].tva), 0);

  const clientB = await db.query(
    `select regime_fiscal, stock_initialise from public.clients where id = $1`,
    [CLIENT_B],
  );
  assert.equal(clientB.rows[0].regime_fiscal, 'REEL');
  assert.equal(clientB.rows[0].stock_initialise, true);

  // 2. Activité 'viennoiserie' + régime IFU (exonéré) + sans stock de départ
  const resVienn = await asRole(db, A_OWNER_C, async () => {
    const r = await db.query(
      `select public.importer_pack_patisserie_dz('viennoiserie', 'exonere', false) as data`,
    );
    return r.rows[0].data;
  });
  assert.ok(Number(resVienn.imported) >= 10, 'Le pack viennoiserie doit fonctionner sans rejet');
  assert.equal(resVienn.regime_fiscal, 'IFU');
  assert.equal(Number(resVienn.lots_initiaux), 0);
  assert.equal(resVienn.stock_initialise, false);

  const clientC = await db.query(
    `select regime_fiscal, stock_initialise from public.clients where id = $1`,
    [CLIENT_C],
  );
  assert.equal(clientC.rows[0].regime_fiscal, 'IFU');
  assert.equal(clientC.rows[0].stock_initialise, false);
});

test('LOT C : quota vitrine Rush Aïd configurable (10..2000), réservé au propriétaire et appliqué dans patisgest_demander_commande', async () => {
  const { db } = etat;

  // Non-propriétaire refusé
  await assert.rejects(
    () => asRole(db, A_SELLER_A, () => db.query(`select public.configurer_quota_vitrine(200)`)),
    /proprietaire/i,
  );

  // Valeurs hors bornes refusées
  await assert.rejects(
    () => asRole(db, A_OWNER_A, () => db.query(`select public.configurer_quota_vitrine(5)`)),
    /entre 10 et 2000/i,
  );
  await assert.rejects(
    () => asRole(db, A_OWNER_A, () => db.query(`select public.configurer_quota_vitrine(5000)`)),
    /entre 10 et 2000/i,
  );

  // Propriétaire fixe le quota à 10/h pour tester rapidement la limite
  const q10 = await asRole(db, A_OWNER_A, async () => {
    const r = await db.query(`select public.configurer_quota_vitrine(10) as data`);
    return r.rows[0].data;
  });
  assert.equal(Number(q10.vitrine_max_commandes_heure), 10);

  // Récupérer la cle_nom de la recette publiée sur la vitrine
  const cat = await db.query(
    `select cle_nom from public.vitrine_catalogue where lower(subdomain) = 'maison-sprint3-a' limit 1`,
  );
  const cleRecette = cat.rows[0].cle_nom;

  // 10 commandes vitrine passent (avec des téléphones et références UUID distincts)
  for (let i = 1; i <= 10; i++) {
    const tel = `0550100${String(i).padStart(3, '0')}`;
    const refNav = `66666666-6666-4666-8666-666666666${String(i).padStart(3, '0')}`;
    const r = await db.query(
      `select public.patisgest_demander_commande('maison-sprint3-a', $1, $2, $3, $4::date, 10, 'Gâteau test', $5) as data`,
      [cleRecette, `Client ${i}`, tel, tomorrowIso, refNav],
    );
    assert.ok(r.rows[0].data.code_suivi, 'code_suivi doit être retourné');
  }

  // La 11e commande est bloquée par le quota 10/h
  await assert.rejects(
    () =>
      db.query(
        `select public.patisgest_demander_commande('maison-sprint3-a', $1, 'Client 11', '0550100011', $2::date, 10, 'Gâteau test', '66666666-6666-4666-8666-666666666011')`,
        [cleRecette, tomorrowIso],
      ),
    /Trop de demandes/i,
  );

  // Le patron monte le quota à 250/h pour le Rush Aïd -> la 11e commande passe immédiatement !
  await asRole(db, A_OWNER_A, () => db.query(`select public.configurer_quota_vitrine(250)`));
  const order11 = await db.query(
    `select public.patisgest_demander_commande('maison-sprint3-a', $1, 'Client 11', '0550100011', $2::date, 20, 'Gâteau Aïd', '66666666-6666-4666-8666-666666666011') as data`,
    [cleRecette, tomorrowIso],
  );
  assert.ok(order11.rows[0].data.id);
});

test('LOT C : les 5 composants redondants ont bien été supprimés', async () => {
  const deleted = [
    '../src/components/guided-onboarding-card.tsx',
    '../src/components/guided-tour-overlay.tsx',
    '../src/components/demo-module-guide.tsx',
    '../src/components/shop-advisor-panel.tsx',
    '../src/components/owner-motion-control.tsx',
  ];
  for (const rel of deleted) {
    await assert.rejects(
      () => access(new URL(rel, import.meta.url)),
      `Le composant redondant ${rel} ne doit plus exister`,
    );
  }
});

// ============================================================================
// 5. LOT D — RAWBT XPRINTER, PERF FR ZÉRO CPU & BILINGUE RTL
// ============================================================================

test('LOT D : buildRawBtPrintHref produit un schéma rawbt:base64 valide et locale-provider désactive MutationObserver en français', async () => {
  const escpos = new Uint8Array([0x1b, 0x40, 0x41, 0x42, 0x0a]);
  const href = buildRawBtPrintHref(escpos);
  assert.equal(href, `rawbt:base64,${Buffer.from(escpos).toString('base64')}`);

  const localeSrc = await readFile(
    new URL('../src/components/locale-provider.tsx', import.meta.url),
    'utf8',
  );
  assert.match(
    localeSrc,
    /if\s*\(\s*locale\s*===\s*"fr"\s*&&\s*!aTraduitHorsFr\.current\s*\)\s*return;/,
    'En français, locale-provider ne doit instancier aucun MutationObserver ni TreeWalker',
  );
  assert.match(localeSrc, /setTimeout\(flush,\s*100\)/, 'Debounce 100 ms actif pour AR/EN');
});
```

### `patisgest-app/tests/sprint3-1-hotfix-pilote.test.mjs`

> **Rôle / Sprint :** Suite de preuves Hotfix 3.1 (4/4 PASS sur PGlite réel)

- **Lignes :** 189 · **Taille :** 7932 octets · **SHA-256 :** `5dc8089d823954f5338fff01840105be5a74fd84d8644a3a75616f154719b18d`

```js
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { creerChaineActive } from './support/chaine-active.mjs';

const CLIENT = '11111111-7401-4111-8111-111111111111';
const SITE = '22222222-7401-4222-8222-222222222222';
const OWNER_AUTH = '33333333-7401-4333-8333-333333333333';
const SELLER_AUTH = '44444444-7401-4444-8444-444444444444';
const OWNER_USER = '55555555-7401-4555-8555-555555555555';
const SELLER_USER = '66666666-7401-4666-8666-666666666666';

let etat;

async function asAuth(db, uid, fn) {
  await db.exec('reset role');
  await db.query(`select set_config('test.uid', $1, false)`, [uid ?? '']);
  await db.exec(uid ? 'set role authenticated' : 'set role anon');
  try {
    return await fn();
  } finally {
    await db.exec('reset role');
    await db.query(`select set_config('test.uid', '', false)`);
  }
}

before(async () => {
  etat = await creerChaineActive();
  const { db } = etat;

  // Idempotence : rejouer la migration 74 deux fois ne doit produire aucune erreur.
  const sql74 = await readFile(
    new URL('../supabase/74-hotfix-pilote-securite-caisse.sql', import.meta.url),
    'utf8',
  );
  await db.exec(sql74);

  await db.exec(`
    insert into auth.users(id, email) values
      ('${OWNER_AUTH}', 'owner-74@example.test'),
      ('${SELLER_AUTH}', 'seller-74@example.test');
    insert into public.clients(id, nom) values ('${CLIENT}', 'Maison Pilote 74');
    insert into public.sites(id, client_id, nom, type) values
      ('${SITE}', '${CLIENT}', 'Boutique Pilote', 'boutique');
    insert into public.utilisateurs(id, client_id, auth_user_id, email, nom, role) values
      ('${OWNER_USER}', '${CLIENT}', '${OWNER_AUTH}', 'owner-74@example.test', 'Patron 74', 'proprietaire'),
      ('${SELLER_USER}', '${CLIENT}', '${SELLER_AUTH}', 'seller-74@example.test', 'Vendeur 74', 'vendeur');
    insert into public.equipe_sites(utilisateur_id, site_id) values ('${SELLER_USER}', '${SITE}');
  `);
});

after(async () => {
  if (etat?.db) await etat.db.close();
});

test('Hotfix 3.1 SQL : app_schema_version = 74 et zéro surcharge ambiguë sur importer_pack_patisserie_dz', async () => {
  const { db, version } = etat;
  assert.equal(version, 74);

  const procs = await db.query(`
    select pg_get_function_identity_arguments(p.oid) as args
      from pg_proc p
      join pg_namespace n on n.oid = p.pronamespace
     where n.nspname = 'public'
       and p.proname = 'importer_pack_patisserie_dz'
  `);
  assert.equal(procs.rows.length, 1, 'Une seule signature active doit exister pour importer_pack_patisserie_dz');
  assert.equal(procs.rows[0].args, 'p_activite text, p_tva text, p_stock_depart boolean');

  // Appel 2 arguments sans ambiguïté PostgreSQL
  const res2Args = await asAuth(db, OWNER_AUTH, async () => {
    const r = await db.query(`select public.importer_pack_patisserie_dz('mixte', 'reel_dz') as res`);
    return r.rows[0].res;
  });
  assert.equal(res2Args.ok, true);
  assert.equal(res2Args.total, 35);
  assert.equal(res2Args.regime_fiscal, 'REEL');

  // Appel 3 arguments également fonctionnel et idempotent
  const res3Args = await asAuth(db, OWNER_AUTH, async () => {
    const r = await db.query(`select public.importer_pack_patisserie_dz('mixte', 'ifu_0', true) as res`);
    return r.rows[0].res;
  });
  assert.equal(res3Args.ok, true);
  assert.equal(res3Args.regime_fiscal, 'IFU');
  assert.equal(res3Args.stock_initialise, true);
});

test('Hotfix 3.1 SQL : valider_tiroir_jour ne double-déduit jamais les avances même après rejeu de 62-suite-pro-dz.sql', async () => {
  const { db } = etat;
  const sql62 = await readFile(
    new URL('../supabase/62-suite-pro-dz.sql', import.meta.url),
    'utf8',
  );
  await db.exec(sql62);

  const today = (
    await db.query(`select to_char((now() at time zone 'Africa/Algiers')::date, 'YYYY-MM-DD') as d`)
  ).rows[0].d;

  const advanceId = randomUUID();
  await asAuth(db, OWNER_AUTH, () =>
    db.query(
      `select public.suite_pro_appliquer_operation($1, 'pointage', $2::jsonb, $3, $4)`,
      [
        randomUUID(),
        JSON.stringify({
          id: advanceId,
          siteId: SITE,
          date: today,
          employeNom: 'Amine',
          role: 'vendeur',
          statut: 'present',
          salaireJourDa: 1800,
          avanceDa: 500,
          prisAuTiroir: true,
        }),
        CLIENT,
        OWNER_AUTH,
      ],
    ),
  );

  const res = await asAuth(db, OWNER_AUTH, async () => {
    const r = await db.query(
      `select public.valider_tiroir_jour($1::date, $2::uuid, 1000, 500, 0, 'Test Hotfix 3.1') as res`,
      [today, SITE],
    );
    return r.rows[0].res;
  });

  assert.equal(Number(res.caisse_bilan.avances_salariales_da), 500);
  assert.equal(Number(res.caisse_bilan.especes_attendues), -500, '500 DA d’avance doivent être déduits une seule fois');
  assert.equal(Number(res.caisse_bilan.ecart), 0);
});

test('Hotfix 3.1 SQL : configurer_securite_caisse réservé au propriétaire et persiste PIN + plafonds + timbre', async () => {
  const { db } = etat;

  await assert.rejects(
    asAuth(db, SELLER_AUTH, () =>
      db.query(`select public.configurer_securite_caisse('1234', 5, 1500, 3000, false) as res`),
    ),
    /proprietaire/i,
  );

  const updated = await asAuth(db, OWNER_AUTH, async () => {
    const r = await db.query(
      `select public.configurer_securite_caisse('4829', 5, 1500, 3000, false) as res`,
    );
    return r.rows[0].res;
  });

  assert.equal(updated.pin_configure, true);
  assert.equal(Number(updated.plafond_remise_vendeur_pct), 5);
  assert.equal(Number(updated.plafond_sortie_vendeur_da), 1500);
  assert.equal(Number(updated.plafond_sorties_jour_vendeur_da), 3000);
  assert.equal(updated.encaisser_timbre_fiscal, false);
  assert.equal('pin_patron_hash' in updated, false, 'Le hash du PIN ne doit jamais être renvoyé par la RPC');
});

test('Hotfix 3.1 UI : B2B masqué quand transferts désactivé et écran Sécurité caisse câblé dans /parametres', async () => {
  const modulePage = await readFile(new URL('../src/app/(app)/[module]/page.tsx', import.meta.url), 'utf8');
  const cashWorkspace = await readFile(new URL('../src/components/cash-workspace.tsx', import.meta.url), 'utf8');
  const pilotDashboard = await readFile(new URL('../src/components/pilot-dashboard.tsx', import.meta.url), 'utf8');
  const paramsPage = await readFile(new URL('../src/app/(app)/parametres/page.tsx', import.meta.url), 'utf8');
  const securityComponent = await readFile(
    new URL('../src/components/cash-security-settings.tsx', import.meta.url),
    'utf8',
  );
  const actionsCaisse = await readFile(new URL('../src/lib/actions-caisse.ts', import.meta.url), 'utf8');

  // Masquage B2B (ML-19) piloté par disabledModules ("transferts")
  assert.match(modulePage, /<CashWorkspace[^>]*disabledModules=\{modulesDesactives\}/);
  assert.match(cashWorkspace, /const transfertsOn = !disabledModules\?\.has\("transferts"\)/);
  assert.match(cashWorkspace, /\{transfertsOn && \([\s\S]*?<B2bQuickDeliveryComposer[\s\S]*?<SignedTransferSlipsPanel/);
  assert.match(pilotDashboard, /\{transfertsOn \? \([\s\S]*?<B2bWholesalerLedger[\s\S]*?\) : \([\s\S]*?<CreditsWorkspace/);

  // UI Sécurité caisse câblée dans /parametres sans exposer le hash du PIN
  assert.match(paramsPage, /import CashSecuritySettings/);
  assert.match(paramsPage, /pinConfigure:\s*typeof row\.pin_patron_hash === "string"/);
  assert.match(paramsPage, /<CashSecuritySettings\s+initial=\{cashSecurity\}/);
  assert.doesNotMatch(paramsPage, /pin_patron_hash:\s*/);
  assert.match(securityComponent, /configurerSecuriteCaisseAction/);
  assert.match(actionsCaisse, /export async function configurerSecuriteCaisseAction/);
  assert.match(actionsCaisse, /supabase\.rpc\("configurer_securite_caisse"/);
});
```

### `patisgest-app/tests/support/chaine-active.mjs`

> **Rôle / Sprint :** Harnais PGlite chaîne active (avec option jusqua pour jalons historiques 67/68)

- **Lignes :** 76 · **Taille :** 3581 octets · **SHA-256 :** `9b5e7f1ca12b00c39c09b307eeed228745b91264faa819ca6de08b7d85b40ff7`

```js
import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';
import { chaineDeploiement, cheminMigration } from '../migrations-historique.mjs';

/*
 * Chaîne PGlite ACTIVE utilisée par `tests/chaine-rejouable.test.mjs`.
 *
 * Ce n'est pas une base vierge sans aucun stub : PGlite ne fournit ni Auth
 * Supabase, ni `rls_auto_enable()`, ni extension pgcrypto. Les adaptations
 * ci-dessous sont explicites et déjà utilisées par les tests PGlite existants.
 * Le but est de rendre la chaîne du manifeste capable d'échouer, pas de certifier
 * un déploiement Supabase ou une base pilote.
 */
const PREAMBULE = `
create role authenticated; create role anon; create role service_role;
create schema auth; grant usage on schema public,auth to authenticated,anon,service_role;
create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('test.uid',true),'')::uuid$$;
create table auth.users(id uuid primary key,email text,email_confirmed_at timestamptz,deleted_at timestamptz);
create function public.rls_auto_enable() returns event_trigger language plpgsql as $$begin end$$;
alter default privileges in schema public grant all on tables to anon,authenticated,service_role;
alter default privileges in schema public grant execute on functions to anon,authenticated,service_role;
grant execute on function auth.uid() to authenticated,anon,service_role;`;

/**
 * Ouvre une base PGlite avec toute la chaîne active appliquée. L'appelant doit
 * fermer `db` ; `appliquerChaineActive()` reste la façade fermante utilisée par
 * le test de rejouabilité.
 *
 * @param {{ corrompre?: (file: string, sql: string) => string | null | undefined, jusqua?: string }} [options]
 * @returns {Promise<{ db: PGlite, fichiers: string[], version: number }>}
 */
export async function creerChaineActive(options = {}) {
  const db = new PGlite();
  const tousFichiers = chaineDeploiement();
  const fin = options.jusqua ? tousFichiers.indexOf(options.jusqua) : -1;
  const fichiers = fin >= 0 ? tousFichiers.slice(0, fin + 1) : tousFichiers;
  try {
    await db.exec(PREAMBULE);
    for (const file of fichiers) {
      if (file.startsWith('07-')) {
        await db.exec("create function public.creer_of(uuid,uuid,numeric,date) returns jsonb language sql as $$select '{}'::jsonb$$");
      }
      if (file.startsWith('09-')) {
        await db.exec('alter table public.clotures add column if not exists revision integer default 1');
      }
      let sql = (await readFile(new URL(`../../supabase/${cheminMigration(file)}`, import.meta.url), 'utf8'))
        .replace(/create extension[^;]*pgcrypto[^;]*;/gi, '');
      const remplacement = options.corrompre?.(file, sql);
      if (typeof remplacement === 'string') sql = remplacement;
      try {
        await db.exec(sql);
      } catch (error) {
        throw new Error(`Migration ${file} : ${error.message}`, { cause: error });
      }
    }
    const res = await db.query('select max(version)::int as version from public.app_schema_version');
    return { db, fichiers, version: Number(res.rows[0]?.version ?? 0) };
  } catch (error) {
    await db.close();
    throw error;
  }
}

/**
 * @param {{ corrompre?: (file: string, sql: string) => string | null | undefined }} [options]
 * @returns {Promise<{ files: number, version: number }>}
 */
export async function appliquerChaineActive(options = {}) {
  const { db, fichiers, version } = await creerChaineActive(options);
  try {
    return { files: fichiers.length, version };
  } finally {
    await db.close();
  }
}
```

### `patisgest-app/tests/actions-caisse-surface.test.mjs`

> **Rôle / Sprint :** Verrouillage surface actions-caisse.ts (4 actions : configurerSecuriteCaisseAction, createAvoir, importZReal, sellCart)

- **Lignes :** 51 · **Taille :** 2227 octets · **SHA-256 :** `736f848ba8771896195ae2511c6e43072d6567629e5e4bc85ffecbb7f33d39c4`

```js
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/*
 * Remplace `actions-caisse-sellproduct.test.mjs`.
 *
 * `sellProduct` était une action serveur exportée (« use server »), sans
 * aucun appelant : sa branche de succès était de fait morte, et elle
 * élargissait inutilement la surface d'actions exposées au client. Elle a été
 * supprimée ; ce fichier verrouille l'absence de retour en arrière et
 * l'inventaire de surface.
 */
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const lire = (p) => readFileSync(path.join(ROOT, p), 'utf8');

test('actions-caisse.ts n’expose plus sellProduct', () => {
  const src = lire('src/lib/actions-caisse.ts');
  assert.equal(/export\s+async\s+function\s+sellProduct/.test(src), false, 'sellProduct est réapparue');
  assert.equal(src.includes('sellProduct'), false, 'référence résiduelle à sellProduct');
});

test('sellCart, createAvoir et importZReal restent exportées', () => {
  const src = lire('src/lib/actions-caisse.ts');
  for (const nom of ['sellCart', 'createAvoir', 'importZReal']) {
    assert.match(src, new RegExp(`export\\s+async\\s+function\\s+${nom}\\b`), `${nom} a disparu`);
  }
});

test('aucun fichier du code applicatif n’appelle sellProduct', () => {
  const src = lire('src/lib/actions-caisse.ts') + lire('tests/inventaire-surface.json');
  assert.equal(src.includes('sellProduct'), false);
});

test('l’inventaire de surface reflète exactement les actions de actions-caisse.ts', () => {
  const inventaire = JSON.parse(lire('tests/inventaire-surface.json'));
  const liste = inventaire.actions['src/lib/actions-caisse.ts'];
  assert.ok(Array.isArray(liste), 'entrée d’inventaire manquante');
  assert.deepEqual([...liste].sort(), [
    'configurerSecuriteCaisseAction',
    'createAvoir',
    'importZReal',
    'sellCart',
  ]);
  const src = lire('src/lib/actions-caisse.ts');
  const reels = [...src.matchAll(/export\s+async\s+function\s+(\w+)/g)].map((m) => m[1]).sort();
  assert.deepEqual(reels, [...liste].sort(), 'inventaire et exports divergent');
});
```

### `patisgest-app/tests/vague4-inventaire.test.mjs`

> **Rôle / Sprint :** Vérification inventaire surface (35 fichiers, 124 actions) & chaîne 73 fichiers -> 74

- **Lignes :** 67 · **Taille :** 2824 octets · **SHA-256 :** `45d54e0bb1eb8f2f448077cb8ee4ab3450c23ec6ca5086bd3cd56a7247dca2b5`

```js
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
// Import namespace : la sonde « avant » peut charger l'inventaire HEAD sans
// casser sur `nomsActions`, qui n'existait pas encore.
import * as inventaire from './inventaire-surface.mjs';
import { chaineDeploiement } from './migrations-historique.mjs';
const { nomsActions, surface } = inventaire;

/*
 * H20-07 / H20-08 / H20-10 / H20-11 / H18-01 / H20-02 : l'inventaire des
 * points d'entrée, le manifeste de migrations et les documents qui décrivent
 * leur nombre ou leur état.
 */

const lire = (chemin) => readFile(new URL(chemin, import.meta.url), 'utf8');

test('H20-08 : le parseur couvre const/arrow et fonction non async, sans compter les types', () => {
  const noms = nomsActions(`
"use server";
export async function une() {}
export const deux = async (x) => x;
export const trois = y => y;
export function quatre() {}
export default async function cinq() {}
export type TypeSeul = { x: number };
export interface InterfaceSeule { x: number }
export const constante = 42;
`);
  assert.deepEqual(noms, ['cinq', 'deux', 'quatre', 'trois', 'une']);
});

test('H20-07 : surface() reste comparée au JSON, mais le parseur est plus complet', async () => {
  const attendu = JSON.parse(await lire('./inventaire-surface.json'));
  const reel = await surface();
  assert.deepEqual(reel, attendu);
  // Hotfix 3.1 : 35 fichiers d’actions, 124 actions (ajout configurerSecuriteCaisseAction).
  assert.equal(Object.keys(reel.actions).length, 35);
  const total = Object.values(reel.actions).reduce((n, a) => n + a.length, 0);
  assert.equal(total, 124, 'le nombre d’actions doit être mesuré, pas écrit en dur dans un commentaire');
});

test('H20-11 : les commentaires exécutables ne figent plus « 87 actions »', async () => {
  const env = await lire('../.env.example');
  const trial = await lire('./trial-lock.test.mjs');
  assert.doesNotMatch(env, /87 actions/);
  assert.doesNotMatch(trial, /87 actions/);
  assert.match(env, /mesuré par/);
});

test('H20-10 : CHAINE-NON-REJOUABLE.md est explicitement archivé', async () => {
  const doc = await lire('../migrations/archive/CHAINE-NON-REJOUABLE.md');
  assert.match(doc, /ARCHIVÉ/);
  assert.match(doc, /Ne pas utiliser comme état courant/);
  assert.match(doc, /01→57/);
});

test('H18-01/H20-02 : le manifeste 01→59 a un test actif, sans todo 01→43', async () => {
  const source = await lire('./chaine-rejouable.test.mjs');
  const chaine = chaineDeploiement();
  assert.doesNotMatch(source, /^\s*test\.todo\(/m);
  assert.match(source, /appliquerChaineActive/);
  assert.equal(chaine.length, 73);
  assert.equal(chaine[0], '01-socle.sql');
  assert.equal(chaine.at(-1), '74-hotfix-pilote-securite-caisse.sql');
});
```

### `patisgest-app/tests/inventaire-surface.json`

> **Rôle / Sprint :** Inventaire exact des routes et Server Actions (124 actions)

- **Lignes :** 224 · **Taille :** 6206 octets · **SHA-256 :** `f94bc8b0bad78bbf368c8c8964263cde590f137ecfdba21715739d5fe398a3e5`

```json
{
  "routes": [
    "src/app/(app)/[module]/page.tsx",
    "src/app/(app)/mentions-legales/page.tsx",
    "src/app/(app)/parametres/page.tsx",
    "src/app/(app)/tableau-de-bord/page.tsx",
    "src/app/(auth)/connexion/page.tsx",
    "src/app/(auth)/rejoindre/page.tsx",
    "src/app/(vitrine)/vitrine/[slug]/page.tsx",
    "src/app/(vitrine)/vitrine/suivi/[code]/page.tsx",
    "src/app/api/cron/connectivite/route.ts",
    "src/app/api/export/comptable/route.ts",
    "src/app/api/export/dgi/route.ts",
    "src/app/api/export/route.ts",
    "src/app/api/health/route.ts",
    "src/app/api/health/stack/route.ts",
    "src/app/api/invoice-ocr/route.ts",
    "src/app/api/licence/statut/route.ts",
    "src/app/api/presence/heartbeat/route.ts",
    "src/app/api/sauvegarde/restaurer/route.ts",
    "src/app/api/sauvegarde/route.ts",
    "src/app/estimation/page.tsx",
    "src/app/hors-ligne/page.tsx",
    "src/app/master/page.tsx",
    "src/app/page.tsx"
  ],
  "actions": {
    "src/app/(vitrine)/vitrine/[slug]/commander/actions.ts": [
      "demanderCommande"
    ],
    "src/lib/actions-achats.ts": [
      "createCommandeReal",
      "createFournisseur"
    ],
    "src/lib/actions-auth.ts": [
      "login",
      "logout",
      "quickDemoLogin",
      "switchOwnerToAccount"
    ],
    "src/lib/actions-caisse.ts": [
      "configurerSecuriteCaisseAction",
      "createAvoir",
      "importZReal",
      "sellCart"
    ],
    "src/lib/actions-cakes.ts": [
      "accepterCgvReal",
      "assignCakeProductionReal",
      "createCakeReal",
      "editerCakeReal",
      "evolveCakeReal",
      "saveKitchenStageCloudAction"
    ],
    "src/lib/actions-charges.ts": [
      "createExpenseBillAction",
      "deleteExpenseBillAction",
      "updateExpenseBillAction"
    ],
    "src/lib/actions-couts.ts": [
      "analyserHausseMatiereReal",
      "ficheCoutReal",
      "sauverParamsCoutsReal",
      "updateArticleSellingPriceAction",
      "updateRawMaterialPurchasePriceAction"
    ],
    "src/lib/actions-credits.ts": [
      "cancelCreditCloud",
      "createCreditCloud",
      "loadCreditsCloud",
      "payCreditCloud",
      "updateCreditTotalCloud"
    ],
    "src/lib/actions-donnees.ts": [
      "anonymiserCommande",
      "exporterDonnees"
    ],
    "src/lib/actions-dz-terrain.ts": [
      "deleteDrawerCashOutCloudAction",
      "loadDzTerrainCloudAction",
      "loadShopProfileCloudAction",
      "payWholesalerDebtCloudAction",
      "savePricingHubConfigCloudAction",
      "saveShopProfileCloudAction",
      "upsertCakeDzMetaCloudAction",
      "upsertDrawerCashOutCloudAction",
      "upsertExpressAttendanceCloudAction",
      "upsertWholesalerDebtCloudAction"
    ],
    "src/lib/actions-equipe-acces.ts": [
      "enregistrerAccesEquipe"
    ],
    "src/lib/actions-equipe-comptes.ts": [
      "creerCompteEquipe",
      "modifierSitesCompteEquipe",
      "reinitialiserMotDePasseEquipe",
      "revoquerCompteEquipe"
    ],
    "src/lib/actions-equipe.ts": [
      "afficherCodeEquipe",
      "annulerInvitationEquipe",
      "creerInvitationEquipe",
      "deciderDemande",
      "modifierAffectationsEquipe",
      "renvoyerInvitationEquipe",
      "revoquerMembreEquipe"
    ],
    "src/lib/actions-etablissement.ts": [
      "sauverEtablissement"
    ],
    "src/lib/actions-flow-audit.ts": [
      "loadFlowAuditCloud",
      "loadFlowStrategyCloud",
      "saveFlowStrategyCloud",
      "upsertFlowDecisionCloud"
    ],
    "src/lib/actions-free-recipes.ts": [
      "deleteFreeRecipeCloud",
      "loadFreeRecipesCloud",
      "saveFreeRecipeCloud",
      "syncLocalRecipesToCloud"
    ],
    "src/lib/actions-haccp.ts": [
      "addCleaning",
      "addNc",
      "addTemperature",
      "updateNc"
    ],
    "src/lib/actions-licence.ts": [
      "creerComptePatisserie",
      "definirMonTelephone",
      "masterChangerStatut",
      "masterCreerCompteClient",
      "masterLogin",
      "masterLogout",
      "masterMarquerPaye",
      "masterModifierDureeEssai",
      "masterVerifierConnectivite"
    ],
    "src/lib/actions-locale.ts": [
      "enregistrerLangueUtilisateur"
    ],
    "src/lib/actions-modules.ts": [
      "modifierModule"
    ],
    "src/lib/actions-of.ts": [
      "createOf",
      "finishOf",
      "startOf"
    ],
    "src/lib/actions-onboarding.ts": [
      "importerPackPatisserieDz",
      "sauverBoutiqueExpress"
    ],
    "src/lib/actions-photos.ts": [
      "sauverPhotoArticleCloud"
    ],
    "src/lib/actions-planning.ts": [
      "addTask",
      "cancelRestockRequestReal",
      "createRestockRequestReal",
      "toggleTask",
      "validateTomorrowLineReal"
    ],
    "src/lib/actions-price-alerts.ts": [
      "loadOwnerPriceAlertsCloud",
      "resolveOwnerPriceAlertCloud",
      "submitEmployeePriceProposalCloud"
    ],
    "src/lib/actions-rappel.ts": [
      "bloquerLotReal",
      "debloquerLotReal",
      "rappelLotReal"
    ],
    "src/lib/actions-recettes.ts": [
      "createFamilleReal",
      "createVersionReal"
    ],
    "src/lib/actions-rejoindre.ts": [
      "demanderRattachement",
      "repondreRattachement"
    ],
    "src/lib/actions-simulation.ts": [
      "simulerReal"
    ],
    "src/lib/actions-sites.ts": [
      "enregistrerSite"
    ],
    "src/lib/actions-stock.ts": [
      "appliquerInventairePhysiqueAction",
      "autoStockFromDocumentAction",
      "createArticle",
      "discardBoutiqueStockAction",
      "receiveLot",
      "receptionnerColisageAction",
      "recordDailyProductionAction",
      "transferReal",
      "updateArticleAlertAction"
    ],
    "src/lib/actions-suite-pro.ts": [
      "applySuiteProOperation",
      "getCakeTrackingCode",
      "loadActualPurchases30Days",
      "loadSuiteProCloud"
    ],
    "src/lib/actions-vitrine.ts": [
      "enregistrerPhotoVitrine",
      "publierVitrine",
      "reglerVitrineRecette",
      "reserverSousDomaine",
      "supprimerRecetteVitrine",
      "traiterDemandeVitrine"
    ],
    "src/lib/assistant/actions-assistant.ts": [
      "askPatiAssistantAction",
      "confirmPatiAssistantAction",
      "getPatiCockpitAction"
    ],
    "src/lib/courses-server.ts": [
      "lireListeCourses"
    ]
  }
}
```

### `patisgest-app/tests/schema-version-db.test.mjs`

> **Rôle / Sprint :** Vérification schéma requis/minimal = 74

- **Lignes :** 69 · **Taille :** 3332 octets · **SHA-256 :** `3ed27e273764ff95924eeb97a36c1c33c7525c05c063b971f5ba9cc576c481bc`

```js
// Revue F-19 : migration 35 (table de version) et vérification côté application.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';
import { verifierVersionSchema, VERSION_SCHEMA_REQUISE, VERSION_SCHEMA_MINIMALE } from '../src/lib/schema-version.ts';

const sql = () => readFile(new URL('../supabase/35-version-schema-app.sql', import.meta.url), 'utf8');

async function base() {
  const db = new PGlite();
  await db.exec('create role authenticated; create role anon;');
  await db.exec('grant usage on schema public to authenticated, anon;');
  return db;
}

test('F-19 migration 35 : crée la table, version 35, rejouable sans effet', async () => {
  const db = await base();
  await db.exec(await sql());
  await db.exec(await sql());
  const r = await db.query('select version from public.app_schema_version');
  assert.equal(r.rows.length, 1);
  assert.equal(r.rows[0].version, 35);
});

test('F-19 migration 35 : ne abaisse jamais une version plus récente', async () => {
  const db = await base();
  await db.exec(await sql());
  await db.exec('update public.app_schema_version set version = 99');
  await db.exec(await sql());
  const r = await db.query('select version from public.app_schema_version');
  assert.equal(r.rows[0].version, 99);
});

test('F-19 migration 35 : lecture réservée aux authentifiés, pas d’écriture côté client', async () => {
  const db = await base();
  await db.exec(await sql());
  await db.exec('set role authenticated');
  const lu = await db.query('select version from public.app_schema_version');
  assert.equal(lu.rows.length, 1);
  await assert.rejects(() => db.exec('update public.app_schema_version set version = 1'), /permission denied/);
  await db.exec('reset role');
  await db.exec('set role anon');
  await assert.rejects(() => db.query('select version from public.app_schema_version'), /permission denied/);
});

test('F-19 vérification application : absent, ancien, à jour', () => {
  // S18-F003 : la constante doit toujours suivre la dernière migration livrée
  // afin d'exiger les correctifs de sécurité et d'intégrité les plus récents.
  assert.equal(VERSION_SCHEMA_REQUISE, 74);
  assert.equal(verifierVersionSchema(null, { code: '42P01' }).ok, false);
  assert.equal(verifierVersionSchema(null, null).ok, false);
  const ancien = verifierVersionSchema({ version: 35 }, null);
  assert.equal(ancien.ok, false);
  assert.equal(ancien.raison, 'ancien');
  assert.match(ancien.message, /35.*74/);
  assert.deepEqual(verifierVersionSchema({ version: 74 }, null), { ok: true, version: 74 });
  assert.equal(verifierVersionSchema({ version: 60 }, null).ok, false, 'La migration 74 est requise');
  assert.equal(verifierVersionSchema({ version: 73 }, null).ok, false);
  assert.equal(verifierVersionSchema({ version: 74 }, null).ok, true);
});

test('Suite Pro : socle minimal aligné sur la migration 74 sécurisée', () => {
  assert.equal(VERSION_SCHEMA_MINIMALE, 74);
  assert.equal(verifierVersionSchema({ version: 73 }, null).ok, false);
  assert.equal(verifierVersionSchema({ version: 74 }, null, VERSION_SCHEMA_MINIMALE).ok, true);
  assert.equal(verifierVersionSchema({ version: 73 }, null, VERSION_SCHEMA_MINIMALE).ok, false);
});
```

### `patisgest-app/tests/chaine-rejouable.test.mjs`

> **Rôle / Sprint :** Rejouabilité intégrale PGlite 01 -> 74 (73 fichiers)

- **Lignes :** 32 · **Taille :** 1346 octets · **SHA-256 :** `08f98aed54794d5b5b89dc894c04a5af8c7c350476d593006a19cfad7b812eca`

```js
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { appliquerChaineActive } from './support/chaine-active.mjs';

/*
 * Le `test.todo('01→43')` était incapable d'échouer : il gardait une suite verte
 * sans jamais appliquer la chaîne réelle. La source de vérité est désormais
 * `migrations/repetition.json` (`historique` + `main_hors_serie`, 01→62), via
 * `chaineDeploiement()`. Le harnais PGlite applique RÉELLEMENT les 61 fichiers
 * de schéma ; les stubs Auth / pgcrypto sont explicites dans `chaine-active.mjs`.
 *
 * `migrations/CHAINE-NON-REJOUABLE.md` reste un relevé HISTORIQUE du 23/11/2026,
 * pas l'état courant. Une migration cassée fait maintenant échouer ce test.
 */

test('les migrations du manifeste 01→74 se rejouent sur PGlite', async () => {
  const resultat = await appliquerChaineActive();
  assert.equal(resultat.files, 73, '73 fichiers de schéma, seed exclu');
  assert.equal(resultat.version, 74, 'app_schema_version doit atteindre 74');
});

test('sonde : une migration cassée fait échouer la chaîne active', async () => {
  await assert.rejects(
    appliquerChaineActive({
      corrompre: (file, sql) => file === '01-socle.sql'
        ? `${sql}\nselect * from patisgest_table_inexistante_sonde;`
        : null,
    }),
    /Migration 01-socle\.sql/,
  );
});
```

### `patisgest-app/tests/migrations-repetition.test.mjs`

> **Rôle / Sprint :** Validation manifeste repetition.json (01..74)

- **Lignes :** 49 · **Taille :** 3411 octets · **SHA-256 :** `df3667219b6b8ff04d584bb231f91c56252f4ff47926615c54c7bdc7bae5a836`

```js
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import { createHash } from 'node:crypto';

const root = new URL('../', import.meta.url);
const sha = b => createHash('sha256').update(b).digest('hex');

test('répétition SQL : ordre explicite, inventaire complet et empreintes figées', async () => {
 const plan=JSON.parse(await readFile(new URL('migrations/repetition.json',root),'utf8'));
 assert.match(plan.statut,/REPETITION UNIQUEMENT/);
 const historique=plan.historique.map(x=>x.file), brouillons=plan.brouillons_securite.map(x=>x.file);
 assert.deepEqual(historique,[...historique].sort());
 assert.deepEqual(brouillons,[...brouillons].sort());
 assert.equal(historique.at(-1),'23-controle-modules.sql');
 assert.equal(brouillons.at(0),'101-confidentialite-labo.sql');
 assert.equal(brouillons.at(-1),'128-caisse-collision-ticket-brouillon.sql');
 const listed=[...historique,...brouillons,...plan.main_hors_serie.map(x=>x.file),...plan.exclus];
 assert.equal(new Set(listed).size,listed.length,'Chaque SQL est classé une seule fois');
 // F-12 : les brouillons sont dans supabase/brouillons/ ; l'inventaire couvre les deux dossiers.
 const actual=[...await readdir(new URL('supabase/',root)), ...await readdir(new URL('supabase/brouillons/',root))].filter(n=>/^\d{2,3}-.*\.sql$/.test(n)).sort();
 const chemin=f=>(brouillons.includes(f)?'brouillons/':'')+f;
 assert.deepEqual([...listed].sort(),actual,'Classer tout SQL ajouté et examiner son ordre');
 for (const entry of [...plan.historique,...plan.brouillons_securite,...plan.main_hors_serie]) {
  assert.equal(sha(await readFile(new URL(`supabase/${chemin(entry.file)}`,root))),entry.sha256,entry.file);
 }
 for (const entry of plan.fixtures_vitrine) {
  const fixture=await readFile(new URL(`tests/fixtures/pilote-vitrine/${entry.file}`,root));
  assert.equal(sha(fixture),entry.sha256,entry.file);
  assert.equal(sha(fixture),sha(await readFile(new URL(`supabase/${entry.file}`,root))),`Fixture différente de main : ${entry.file}`);
 }
 assert.deepEqual(plan.fixtures_vitrine.map(x=>x.file),plan.main_hors_serie.filter(x=>!x.file.startsWith('24-') && !x.hors_fixture_pilote).map(x=>x.file));
});

test('aucune collision de numéro SQL et correspondance complète des brouillons', async () => {
 const plan=JSON.parse(await readFile(new URL('migrations/repetition.json',root),'utf8'));
 const entries=[...plan.historique,...plan.main_hors_serie,...plan.brouillons_securite];
 const numbers=entries.map(({file})=>file.match(/^(\d+)-/)[1]);
 assert.equal(new Set(numbers).size,numbers.length,'Numéro SQL dupliqué');
 assert.equal(plan.brouillons_securite.length,28);
 for(const [index,entry] of plan.brouillons_securite.slice(0,27).entries()) {
  const old=String(index+24).padStart(2,'0'), next=String(index+101);
  assert.equal(entry.file,`${next}-${entry.ancien_fichier.slice(3)}`);
  assert.ok(entry.ancien_fichier.startsWith(`${old}-`));
  assert.match(entry.sha256,/^[a-f0-9]{64}$/,'Empreinte SHA-256 réelle requise');
 }
 assert.deepEqual(plan.main_hors_serie.map(x=>x.file.match(/^\d+/)[0]),['24','25','26','27','28','29','30','31','32','33','34','35','36','37','38','39','40','41','42','43','44','45','46','47','48','49','50','51','52','53','54','55','56','57','58','59','60','61','62','63','64','65','66','67','68','69','70','71','72','73','74']);
});
```
