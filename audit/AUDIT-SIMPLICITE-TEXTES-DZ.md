# Audit — Simplicité, textes et langue DZ

**Branche :** `arena/d27dafb3-patsygest`
**Périmètre :** textes visibles et organisation visuelle uniquement.
Aucune table, colonne, RPC, politique RLS, action serveur, variable métier TypeScript
ou attribut `name="…"` de formulaire n’a été renommé.

---

## 1. Ce qui a changé, vague par vague

### Vague 1A — Menus et navigation

| Avant | Après |
| --- | --- |
| `/cloture` rangée dans les outils avancés (invisible pour un vendeur) | `/cloture` **primaire**, dans le tronc commun pour tous les rôles |
| « Clôture & pertes » | « Fermer la caisse » — *« Compter la caisse du soir et les invendus »* |
| « Calcul & Prix » | « Prix & Bénéfices » |
| « HACCP & qualité » | « Hygiène & Frigos » |
| « Traçabilité des lots » | « Historique stock » |
| « Planning de production » | « Planning demain » |
| « Production du jour » | « À préparer » |
| « Caisse rapide » | « Vendre » |
| « Rentabilité & SIG » | « Bilan du mois » |
| Deux boutons contradictoires (« Mode Essentiel » / « Afficher tout l’atelier ») | **Un seul** bouton : « Plus d’outils atelier » ⇄ « Menu simplifié » |
| Libellé du menu variable | Toujours « Menu principal » |

Fichiers : `src/lib/workspace-nav.ts`, `src/components/workspace-nav.tsx`,
`src/components/dashboard-shell-tabs.tsx`, `src/lib/four-trades-engine.ts`.

Le socle `ALWAYS_CORE = { /tableau-de-bord, /caisse, /cloture }` garantit qu’un
vendeur voit toujours les trois gestes du jour, même en mode simple.

### Vague 1B — Marque et vocabulaire d’écran

- `/connexion` : titre « Bienvenue sur PâtisGest », badge « VÉRIFIÉ · PRÊT POUR
  L’ATELIER » supprimé (il s’affichait avant toute vérification), sélecteur de
  langue en double retiré, exemple de boutique algérienne, appel à l’action
  « Créer mon espace PâtisGest » / « Se connecter ».
- `src/lib/erreurs-db.ts` : traduction Postgres → phrases de comptoir
  (« ce numéro d’arrivage existe déjà… », « il manque une information… »,
  « vous n’avez pas accès à cette action. Prévenez le patron. »,
  « pas de connexion internet »…). Les codes SQL ne sortent plus.
- `src/components/thermal-print-controls.tsx` : plus de `RawBT`, `BLE ESC/POS`
  ni `GS v 0`. Deux boutons lisibles — « Imprimante directe » et
  « Imprimer le reçu (Bluetooth) » — et un statut honnête (« Vérifiez le papier
  qui sort »).
- `src/components/cost-sheet-form.tsx` : plus aucun code `RC-01 … RC-10`.
  L’écran s’appelle « Prix de revient & gain » ; jeté, casse, fabriqué et coût
  de référence sont dans « Options avancées ».
- `src/components/conformite-fiscale-panel.tsx` : « Dossier des impôts (DGI) »,
  plus de `SHA-256`, `Hostarts` ni `PostgreSQL` à l’écran.
- `src/components/storage-mode-settings.tsx` : « Sauvegarde de vos données »,
  plus de « base Supabase » ni « .json » dans le texte visible.
- `src/components/network-status-pill.tsx` : « Sans internet », « En attente
  d’envoi », « Internet est revenu », « Envoyer les ventes en attente → ».
- `src/components/of-forms.tsx`, `cake-forms.tsx`, `demo-module.tsx`,
  `daily-production-panel.tsx`, `cloture-form.tsx`, `seller-blind-closing.tsx`,
  `avoir-form.tsx`, `monthly-finance-panel.tsx` : `OF` → « bon de préparation »,
  `DLC` → « date limite » / « combien de temps ça se garde », `FEFO` → « plus
  anciens d’abord », `EBE`/`SIG`/`Point Mort` → « bénéfice net », « bilan du
  mois », « ventes minimum / jour », `Avoir` → « retour ».

### Vague 1C — Dictionnaires trilingues

- `i18n-dict.ts` : arabe commercial algérien — « الكاسة » (caisse),
  « وصل البيع » / « وصل المطبخ » (jamais « تذكرة »), « الفائدة الصافية »,
  « التسعير والفائدة », « إغلاق الكاسة ».
- `i18n.ts`, `i18n-ar-clean.ts`, `i18n-ar-complement.ts`,
  `ui-text-ar-complet.ts`, `guided-tour.ts` : purge de ~60 chaînes
  translittérées (`كومبتاغي تيروير`, `ينفاليدي`, `سوبابيز`, `ميغراتيون`,
  `مهرجان بيتسيغ`…) et remplacement global `تذكرة → وصل`,
  `تذاكر → وصولات`.
- Emplacements : `{عدد}` / `{نوع}` / `{مزود}` / `{مبلغ}` → `{n}`, `{type}`,
  `{fournisseur}`, `{montant}` — l’arabe ne montre plus un gabarit littéral.
- Anglais (`i18n-en.ts`) : « Sell », « To prepare », « Pricing & Profit »,
  « Close register », « Hygiene & Fridges », « Stock history », monnaie `DA`.
- `ui-catalog-fr.json` : trois entrées mixtes (NIF/NIS/RC) remises en français
  propre, sinon la couverture AR échouait.

### Vague 2 — Divulgation progressive

- `cloture-form.tsx` : le pavé explicatif devient un `<details>`
  « Comment ça marche ? » ; titres simplifiés « 1. Ce qui est sorti du four »,
  « 2. Je compte l’argent du tiroir (facultatif) », « Monnaie du matin »,
  « Argent compté dans le tiroir », « Expliquer un écart ».
  Tous les `name="…"` du formulaire sont conservés.
- `cost-sheet-form.tsx` : pertes et coût de référence dans
  « Options avancées » — champs montés en permanence, valeurs par défaut
  présentes, donc l’envoi fonctionne sans ouvrir le tiroir.
- `stock-write-forms.tsx` : conserve son mécanisme de tiroir avec champs
  cachés pré-remplis (`numero` auto, `code` auto, `pu`/`prix_ttc`/`tva`/`seuil`
  à 0) : la soumission reste valide tiroir fermé.
- `seller-blind-closing.tsx` : déjà en onglets — seuls les libellés ont été
  adoucis (« Je compte l’argent du tiroir », « Caisse envoyée ✓ »).
- `demo-module.tsx` : intitulés d’écran alignés sur la navigation
  (« Prix & Bénéfices », « Fermer la caisse du soir », « Hygiène & Frigos »).

### Vague 3 — Langage naturel et montants en RTL

**PâtiAssistant** (`src/lib/assistant/read-response.ts`, `analysis.ts`, `engine.ts`) :
- français de boulangerie : « Ventes d’aujourd’hui », « Il vous reste 3 kg de
  beurre (sans les lots bloqués ou périmés) », « Message prêt pour X : il doit
  1 200 DA », « Au dernier comptage de caisse, la différence était de… » ;
- arabe commercial : « مبيعات اليوم », « الكريدي عند الزبائن », « ما كاين حتى
  كريدي », « أعدّ نقود الدرج » ;
- les refus sont expliqués : « Action non autorisée ici : je ne peux pas la
  faire depuis le chat. Ouvrez le module concerné. » ;
- plus de `FEFO`, `HT`, `idempotent`, `atomique` dans les phrases rendues ;
- les raccourcis du chat parlent boutique : « Ma journée », « Liste de courses »,
  « Écarts de caisse », « Alertes stock », « Produits peu rentables ».

**Montants en RTL** : nouveau `src/components/money-text.tsx` (`dir="ltr"` +
`unicode-bidi: isolate`, classe `.pg-money`). L’assistant, le tableau de bord et
la clôture l’utilisent : une somme comme « 1 250,00 دج » ne se coupe plus à
l’envers. L’ancien `MoneyText` de `assistant/pati-ui.tsx` n’est plus qu’un
ré-export — une seule implémentation.

### Vague 3 bis — Écrans secondaires

Purge du jargon restant dans les écrans rarement ouverts :
`flow/flow-decision-center` (« Conditionnement »), `free-recipes-workspace`
(« Passerelle Bilan du mois »), `ingredient-impact-panel`,
`label-maker` (« À consommer avant »), `pricing-tarifs-tab` (« fiche des lots »),
`recall-form`, `signed-transfer-slips-panel` (« lots, en partant des plus
anciens »), `simulation-form` / `simulation-operations`, `stock-alert-manager`,
`stock-list`, `stock-colisage-inventory-panel` (« cartons / paquets »),
`trace-operations`, `tomorrow-lab-panel`, `quality-alerts-panel`,
`z-import-operations`, `actions-couts` / `actions-simulation` (messages).

Le libellé « DLC dépassée » des incidents qualité garde sa **valeur stockée**
(`value="DLC dépassée"`, contrat intact) et n’affiche plus que
« Date limite dépassée ».

### Vague 5 — Purge du jargon technique restant (messages d’erreur et caisse)

Les messages d’erreur remontés par les actions serveur et les routes d’export
parlaient encore de « Migration 62/63/65/69/70 », de `BACKUP_HMAC_SECRET`, de
« signature HMAC » et de « Supabase inaccessible ». Ils sont désormais écrits en
langage de boutique, avec la même information utile :

| Avant (visible) | Après |
| --- | --- |
| « Migration 65 non encore appliquée — cache local actif. » | « Vos données restent sur cet appareil : la mise à jour de votre espace n’est pas encore active. » |
| « Migration 62 requise : opération conservée sur cet appareil… » | « Opération conservée sur cet appareil : synchronisation impossible pour le moment. » |
| « Migration 42 non appliquée : l’export n’est pas encore disponible… » | « L’export n’est pas encore disponible sur cet espace. » |
| « Supabase est inaccessible depuis ce serveur. » (57 occurrences) | « Impossible de joindre votre espace pour le moment. Réessayez dans un instant. » |
| « Sauvegarde indisponible : BACKUP_HMAC_SECRET non configuré… » | « La copie de sauvegarde est momentanément indisponible… contactez le support PâtisGest. » |
| « Signature HMAC invalide : la sauvegarde a été modifiée… » | « Ce fichier a été modifié depuis sa création : restauration refusée. » |
| « L’export comptable sera exact une fois la migration 41 (avoirs) appliquée… » | « L’export comptable sera complet une fois votre espace à jour… » |
| « Migration 70 (scellement fiscal SHA-256) requise… » | « Votre espace doit être mis à jour avant de produire une archive fiscale. » |
| « Achats réels indisponibles : appliquez la migration 62… » | « Achats réels indisponibles : activez le module Achats dans vos réglages. » |
| « Options de production indisponibles. Vérifiez la migration 22… » | « Options de production indisponibles. Vérifiez votre connexion. » |

Côté caisse, les réglages secondaires sont désormais repliés dans un tiroir
« + Options (boîte, remise, fidélité) » : les champs restent montés (mêmes
valeurs par défaut, même contrat de formulaire, aucun `name` modifié), et le
bouton « Appoint » s’appelle « Montant exact » — le mot que dit un vendeur.

Côté arabe, « الصندوق » devient « الكاسة » dans tous les écrans et
dictionnaires (18 fichiers) ; le détecteur d’intention de l’assistant accepte
les deux mots, pour ne pas casser les habitudes de dictée.

### Vague 6 — PâtiAssistant trilingue et décisions tranchées

L’assistant ne servait que le français et l’arabe : un écran en anglais recevait
des réponses françaises. Il répond désormais dans la langue de l’écran.

- `read-response.ts` : troisième branche `answerEnglish`, mêmes chiffres, mêmes
  refus, aucune fuite de français (`Today’s sales…`, `Money owed by customers…`,
  `Not allowed from here…`).
- `analysis.ts` : gains et simulation de prix traduits (`Margin per piece…`,
  `cost would move by…`).
- `nlu-deterministic.ts` : le classifieur comprend aussi l’anglais simple
  (`what did I sell today`, `who owes me money`, `do I still have butter`,
  `low margin`, `till difference`, `supplier`, `remind …`, `cake orders`).
  Les verbes destructeurs anglais (`delete`, `remove`, `erase`, `wipe`,
  `clear`, `modify`) sont refusés comme leurs équivalents français.
- La décision de période (`aujourd’hui / hier / 7 jours / 30 jours`) est
  désormais **une seule fonction** `periodeDe()` partagée par les trois
  langues : l’arabe ne dépend plus des préfixes de phrase français, et aucune
  langue ne peut inventer un calendrier différent.

### Marque dans le code (invisible pour l’utilisateur)

`maison-pistache.*` renommé pour que plus rien ne porte l’ancienne marque :

| Avant | Après |
| --- | --- |
| `src/lib/maison-pistache.ts` | `src/lib/patisgest-auth-ui.ts` |
| `src/lib/maison-pistache.test.ts` | `src/lib/patisgest-auth-ui.test.ts` |
| `connexion/maison-pistache-showcase.tsx` | `connexion/patisgest-showcase.tsx` |
| `connexion/maison-pistache.css` | `connexion/patisgest-showcase.css` |
| `public/maison-pistache/` | `public/patisgest-media/` |
| `MaisonPistacheThemeToggle` | `PatisgestThemeToggle` |

**Bug corrigé au passage :** `connexion.css` et l’ancien `maison-pistache.css`
n’étaient importés nulle part : `/connexion` s’affichait sans style (hero vidéo
nu). Les deux feuilles sont maintenant importées par `connexion/page.tsx`
(`patisgest-showcase.css` puis `connexion.css`) et les polices pointent vers
`/patisgest-media/fonts/…`. Vérifié sur le serveur de dev : page 200, chunk CSS
de 33 Ko servi, polices et poster 200, ancien chemin 404.

### Vague 4 — Garde-fous

Nouveau fichier `tests/qualite-textes-dz.test.mjs` (12 tests) :

1. navigation sans sigle et sans titre > 32 caractères ;
2. arabe : `وصل` obligatoire, `تذكرة` interdit ;
3. monnaie : `دج` en arabe, `DA` en anglais, jamais `DZD` ni `د.ج` ;
4. messages d’erreur sans `SQL`, `RPC`, `RLS`, `PGRST…` ;
5. écrans du quotidien sans `RC-0x`, `RawBT`, `ESC/POS`, `SHA-256`,
   `Hostarts`, `Supabase` (commentaires de code exclus) ;
6. `/connexion` : marque PâtisGest, pas de badge prématuré, un seul
   sélecteur de langue ;
7. emplacements `{n}` valides ;
8. `/cloture` primaire et présente dans les essentiels du vendeur ;
9. aucun `تذكرة` dans `src/components` ;
10. montants isolés en RTL (`MoneyText`) sur la clôture et le tableau de bord ;
11. assistant sans `FEFO`/`HT`/`SIG`/`EBE` et en mots de boulangerie ;
12. plus aucun fichier ne porte « maison-pistache ».

---

## 2. Vérifications exécutées

| Commande | Résultat |
| --- | --- |
| `npx tsc --noEmit` | 0 erreur |
| `npx eslint <fichiers modifiés>` (65 fichiers) | 0 erreur |
| `npx next build` | build complet OK (53 routes) |
| `node --test` (206 fichiers, lots de ~25) | tout vert sauf 1 test OCR dépendant de `tessdata` absent du sandbox (environnement, pas régression) |
| `tests/pglite-benchmark.test.mjs` | vert (96 s, banc d’essai 100 000 ventes) |
| `tests/qualite-textes-dz.test.mjs` | 16/16 |
| `tests/i18n-100.test.mjs` | 3/3 |
| `tests/workspace-nav.test.mjs` | vert |
| `tests/usabilite-parcours.test.mjs` | 6/6 |
| `tests/erreurs-db.test.mjs` | vert |

Tests existants adaptés au nouveau vocabulaire (même intention, texte à jour) :
`i18n-100`, `i18n-ocr-vague6`, `workspace-nav`, `erreurs-db`,
`sprint3-terrain-integration`, `vague3-contrats`, `assistant/analysis`,
`assistant/engine`.

Trois garde-fous ajoutés au test DZ : montants isolés en RTL, assistant sans
jargon, disparition de l’ancienne marque dans les fichiers.

---

## 3. Décisions prises — plus aucun chantier ouvert

| Sujet | Décision | Pourquoi |
| --- | --- | --- |
| « Gâteau libre (sans recette liée) » | **Non**, contrat inchangé ; garde-fou `DZ-15` | `versionId` est `required` et l’action serveur l’attend : l’ouvrir modifierait le contrat de données, interdit par le handoff. Décision produit à reprendre explicitement. |
| Clôture en deux onglets | **Non**, résumé d’abord + tiroir | Des onglets démontent un panneau et feraient perdre des champs `required`. La divulgation progressive atteint le même but sans risque. |
| Options de caisse | **Fait** : tiroir « + Options (boîte, remise, fidélité) », garde-fou `DZ-16` | Les champs restent montés avec leurs valeurs par défaut et leurs `name` d’origine. |
| Langue de l’assistant | **Fait** : FR + AR + EN | Le sélecteur de langue existait déjà ; l’assistant suit maintenant l’écran. |
| Mentions légales | **Gardées telles quelles** | Page légale : « PostgreSQL », « RLS » y sont des engagements de conformité, pas du jargon d’écran. |
| Playwright | **Non exécuté ici** | Navigateurs absents de l’environnement. Vérification faite au HTML/CSS rendu (`curl`) et par tests unitaires ; l’ouverture réelle des tiroirs reste à confirmer sur un poste avec navigateurs. |
| Montants RTL dans les tableaux denses | **Reste cosmétique** | `MoneyText` couvre assistant, tableau de bord et clôture ; `pilot-dashboard`, `monthly-finance-panel` et `stock-list` interpolent encore les montants dans des phrases. Aucun risque fonctionnel. |
| Valeur métier `DLC dépassée` en base | **Inchangée** | Seule l’étiquette affichée a changé ; migrer le libellé serait une décision produit séparée. |

Compteurs finaux : `qualite-textes-dz` **16/16**, assistant **54/54**, suite
complète **206 fichiers verts sauf l’OCR** (ressources OCR absentes du runtime).
