# PâtisGest App — pilote Sprint 2 (démonstration + socle Supabase)

Application Next.js 16 pour pâtisseries artisanales : connexion Supabase à trois rôles
(propriétaire / labo / vendeur), isolement client par RLS, et modules Sprint 2.

> **État : non prête pour un déploiement commercial général.** Les migrations
> historiques 01–31 et les brouillons 101–128 sont des séries distinctes ; ne
> jamais appliquer le dossier par tri lexical. Le pilote présente aussi des
> écarts avec ce dépôt. Voir [l'état des phases 0 et 1](ETAT-PHASES-0-1.md),
> [PLAN-CLOTURE.md](PLAN-CLOTURE.md) et [CERTIFICATION-PHASES-2-3.md](CERTIFICATION-PHASES-2-3.md).
> Les instructions historiques ci-dessous ne constituent pas un ordre de
> migration validé et ne doivent pas être exécutées sur le pilote.

> **Démo et pilote connecté** : la démonstration manipule uniquement des données
> fictives dans le navigateur. En mode Supabase, la caisse, les stocks et la
> production utilisent les écritures et les contrôles de rôle existants. Les changements de cette branche nécessitent une réconciliation des migrations. Respecter la procédure
> du [guide pilote](../GUIDE-PILOTE.md) avant d’utiliser des données réelles.

## Préparation OCR reproductible

`npm test` et `npm run build` exécutent désormais `prepare:tessdata` avant de
commencer. Les modèles français, arabe et anglais sont téléchargés depuis des
blobs GitHub immuables et vérifiés par SHA-256 avant toute écriture. Les fichiers
binaires restent ignorés par Git. Un cache déjà valide ne nécessite aucun accès
réseau ; un premier build doit pouvoir joindre `api.github.com`.

- Préparation manuelle : `npm run prepare:tessdata`
- Vérification sans téléchargement : `npm run check:tessdata`
- Si le réseau utilise une autorité de certification interne, configurer le
  magasin de certificats de Node (par exemple `NODE_USE_SYSTEM_CA=1` sur les
  versions compatibles). Ne jamais désactiver la validation TLS.
- Une ressource manquante ou une empreinte invalide bloque la préparation au
  lieu de laisser passer un build avec un OCR incomplet.

## Suite Pro DZ

La suite ajoute SIG cloud et historique mensuel, achats réels, pointage/avances,
trésorerie, caisse Rush et ESC/POS, sous-recettes, pesée/minuteries, transferts
signés, prévisions, fidélité, suivi public minimal et file hors ligne unifiée.

Voir **[SUITE-PRO-DZ.md](SUITE-PRO-DZ.md)** pour les points d’entrée, les règles
anti-double comptage, les résultats de tests et les limites matérielles/cloud.
La migration additive est **`supabase/62-suite-pro-dz.sql`** : la 59 existante
reste intacte. Après confirmation explicite de la cible, elle a été appliquée
à la base de production le **1er décembre 2026** ; le code reste à livrer via
la PR. Voir les contrôles et réserves dans le guide, et ne pas migrer une autre
base sans validation de sa cible et de ses prérequis.

## Interface

Cinq designs sont livrés. Ils se changent depuis le bouton **Apparence** de
l’en-tête (n’importe quel écran) ou **Paramètres → Apparence**, avec cinq
vignettes d’aperçu :

- **Atelier** : accueil illustré, indicateurs du jour et raccourcis.
- **Pilotage** : suivi des ventes sur 7 ou 14 jours et alertes de stock.
- **Mise en place** : tableau des fournées à lancer, en cours et terminées.
- **Comptoir** : caisse directement sur l’accueil.
- **Essentiel** : une prochaine action, ou le guide *Premiers pas* lorsqu’il est disponible.

Chaque design garde **son propre** mode clair/sombre : l’atelier peut rester
clair sur le bureau pendant que le comptoir passe en sombre sur la tablette de
caisse. Le choix est mémorisé par appareil (cookie) et appliqué avant le premier
pixel de JavaScript : pas de flash clair sur un écran réglé en sombre. Changer
l’apparence ne change ni les données ni les droits.

### Licence & abonnement

Cette version est **gratuite et sans limite de durée** : pas d’essai qui
s’écoule, pas d’écran de verrouillage, pas de paiement dans l’application, et
les comptes créés (inscription libre ou espace Master) sont actifs sans
échéance. L’essai daté (60–90 jours) et la validation des paiements existent
toujours dans le code mais sont **désactivés par défaut** ; ils se réactivent
avec `PATISGEST_MODE_GRATUIT=0` (voir `src/lib/licence-mode.ts`).

### Photos de recettes

Huit photos de recettes sont livrées dans `public/recettes/` (WebP compressés,
~430 Ko au total) : baklawa, mille-feuille, layer cake, croissant, pain au
chocolat, éclair, tartelette citron et crème pâtissière (illustration générée).
Elles illustrent les
recettes de départ, sont déduites du nom pour les recettes saisies librement, et
peuvent être remplacées par une photo de l’atelier : celle-ci est alors réduite
et compressée **sur l’appareil** (520 px, JPEG ~0,72) avant l’envoi, et
l’original n’est jamais conservé. Dans Stocks, la recherche
accepte le nom, le code ou le numéro d’un lot en stock : cliquer sur une ligne
pour voir ses détails. En caisse, choisir le site et le produit, vérifier la
quantité et le TTC, puis enregistrer la vente (un produit par ticket). En démo,
ce bouton simule la vente et le ticket est sans valeur fiscale.

## Mise en route

### 1. Base de données (Supabase)

**Historique uniquement — ne pas exécuter ces étapes sur le pilote.** La
reconstruction des tests utilise des adaptations et ne constitue pas un plan
validé d'installation ou de mise à niveau. À titre de contexte, les premières
migrations décrivaient :

1. `supabase/01-socle.sql` — tables `clients`, `utilisateurs`, `sites` + RLS
   *(ne pas relancer sur une base déjà initialisée)*.
2. `supabase/02-seed-pilote.sql` — client, sites et comptes de démonstration.
3. `supabase/03-sprint2-modules.sql` — 17 tables métier + politiques de lecture.
4. `supabase/04-securite-lecture.sql` — retrait des politiques d'écriture larges.
5. `supabase/05-ecritures-articles-lots.sql` — écritures réelles articles/lots/mouvements
   (rôles propriétaire + labo, isolement strict par client, réception atomique RPC).
6. `supabase/06-ventes-caisse-fefo.sql` — ventes de caisse via la RPC `vendre_article`
   (FEFO atomique, idempotence par ticket, tous les rôles authentifiés).
7. `supabase/07-of-production.sql` — cycle OF via `creer_of` / `demarrer_of` /
   `terminer_of` (besoins figés côté serveur, FEFO au lancement, coût connu à la clôture).
8. `supabase/08-transferts.sql` — transferts entre sites via `transferer_article`
   (FEFO au départ, lots miroirs à l'arrivée, stock insuffisant refusé).

Le jeu de données métier du projet pilote distant n'est pas intégralement reproduit par
le seed local.

**Note historique :** les instructions antérieures proposaient les migrations
19 et 20 après la migration 18. Ne pas les rejouer sur le pilote : consulter
l'historique et comparer les définitions effectives avant toute intervention.
Le guide B était proposé au propriétaire et au labo ; ses conditions de retest
figurent dans [le guide pilote, étape 6](../GUIDE-PILOTE.md#étape-6--vérifier-et-chronométrer-le-guide-b).

**Index d’exploitation (non validés pour ce déploiement)** : examiner
`supabase/24-index-exploitation.sql`. Il crée 18 index composites par
`client_id` là où les écrans et les RPC FEFO filtrent réellement. Sur le pilote
(1 établissement) ils sont inutiles ; dès que plusieurs boutiques partagent les
mêmes tables, leur absence transforme chaque écran en balayage complet. Sur une
base déjà volumineuse, remplacer chaque `create index` par
`create index concurrently` hors transaction pour ne pas bloquer la caisse.
Coût d'infrastructure et arbitrage Free/Pro : [`../NOTE-HEBERGEMENT.md`](../NOTE-HEBERGEMENT.md).

### 2. Comptes

Les comptes `amina@patisserie.dz` (propriétaire), `sara@patisserie.dz` (labo) et
`amine@patisserie.dz` (vendeur) sont des **identifiants de démonstration publics**.
Les remplacer ou les désactiver avant toute utilisation réelle.

### 3. Variables d'environnement

```bash
cp .env.example .env.local
```

Seules deux variables sont nécessaires à l'application :
`NEXT_PUBLIC_SUPABASE_URL` et `NEXT_PUBLIC_SUPABASE_ANON_KEY`
(Supabase → Project Settings → API). Aucune clé service-role ni `DATABASE_URL`
n'est requise pour le fonctionnement (ces outils restent optionnels pour Drizzle).

Pour la démo locale sans réseau : `PATISGEST_DEMO_MODE=true` et un
`PATISGEST_DEMO_SECRET` aléatoire d'au moins 32 caractères.
Le mode démo est **désactivé en production** (`NODE_ENV`).

### 4. Lancer et vérifier

```bash
npm ci
npm run dev            # http://localhost:3000
npm run typecheck      # TypeScript
npm run lint           # ESLint
npm test               # tests unitaires et régressions (Node ≥ 22)
npm run test:smoke     # tests HTTP : gardes de routes, login/démo, cookie forgé, logout
npm run build          # build de production (celui que Vercel exécute)
```

Le test de fumée démarre son propre `next dev` sur le port 3411 (variable `SMOKE_PORT`
pour le changer). Arrêtez le serveur de développement avant de lancer ce test.

### 5. Hors-ligne (NF-02)

Une caisse déjà ouverte peut conserver les tickets localement lors d'une coupure ;
leur synchronisation est **manuelle** et la vente n'est confirmée qu'après réponse
du serveur. Le prix peut changer avant la synchronisation. Chaque compte et
établissement utilise une clé de file distincte et le serveur refuse un envoi
si la session a changé. La file utilise des verrous Web pour sérialiser les
onglets récents : sans verrou navigateur ou stockage persistant, la vente est
refusée avant envoi. Une file pleine ou corrompue n'est pas écrasée ; les refus
métier restent à vérifier, avec retrait manuel explicite après rapprochement.

**Limites :** les clés séparées ne protègent pas la confidentialité contre une
personne ayant accès au profil navigateur ou à ses outils de développement.
Le stockage local peut être supprimé par le navigateur et n'est pas une
sauvegarde. L'ancienne file non attribuée `patisgest.saleQueue.v1` est laissée
intacte, signalée et jamais rejouée automatiquement : conserver l'appareil,
ne pas effacer son stockage, et faire rapprocher les tickets avec l'historique
avant une reprise manuelle encadrée. La compatibilité avec les anciens onglets,
les pannes réelles et la procédure de reprise exigent encore validation sur
tablette. Les changements ici ne sont pas déployés au pilote.

Le service worker ne conserve que les assets statiques et purge les anciens
caches PâtisGest au changement de version. **Les pages authentifiées et les
réponses API ne sont pas mises en cache** : rouvrir `/caisse` hors connexion
n'est pas garanti. Le catalogue de secours de main n'est pas branché à la caisse
et la synchronisation automatique n'est pas activée : leur isolation par compte,
leurs risques sur les prix et la reprise des files doivent être revus. Le
manifeste et les icônes restent disponibles. Sur les appareils possédant déjà
l'ancien service worker, la purge n'intervient qu'après déploiement et activation
du nouveau ; elle n'a pas encore eu lieu en production.

### 6. Vitrine publique (site web du client)

Chaque boutique peut publier un site : `elyasmine.patisgest.dz` (ou
`/vitrine/elyasmine` sur le domaine de l'application). C'est un **catalogue
public**, pas un accès à l'application.

Migrations : `25-domaines-boutiques.sql` (sous-domaines), `26-vitrine-publique.sql`
(champs + vue `vitrine_catalogue`), `27-commandes-vitrine.sql` (RPC publiques),
`28-fermeture-anon.sql` (droits).

**Ce qu'un visiteur anonyme peut faire — et rien d'autre :**

| Action | `anon` | vendeur | labo | propriétaire |
|---|---|---|---|---|
| Lire le catalogue (`vitrine_catalogue`) | oui | oui | oui | oui |
| Déposer une demande de commande | oui (RPC) | — | — | — |
| Accepter / refuser une demande | non | oui | oui | oui |
| Changer une photo | non | **non** | oui | oui |
| Modifier la fiche (nom, description, ordre) | non | **non** | oui | oui |
| Ajouter / supprimer une recette | non | **non** | **non** | oui |
| Publier / dépublier la vitrine | non | non | non | oui |

Les règles de rôle vivent dans `src/lib/vitrine-permissions.ts` (pur, testé) ;
la base les revalide (RLS + RPC).

**Dédoublonnage :** deux recettes de même **nom** ne donnent qu'une entrée.
La clé `patisgest_cle_nom()` ignore accents, casse et ponctuation (« Éclair »,
« éclair » et « ECLAIR » = un seul gâteau). Les ingrédients ne sont pas
comparés : c'est la règle métier demandée.

**Ce qui n'est jamais publié :** aucune colonne de coût (matières, MO,
énergie, emballage, frais généraux), aucun ingrédient, aucune marge. Un
prix de vente à 0 sort à `null` et s'affiche « prix sur demande » — jamais
« 0 DA ».

**Traitement d'une demande :** le visiteur dépose un besoin (recette, date,
parts, téléphone). Le statut initial est `demande`, le prix n'est pas fixé
par lui. Un vendeur *accepte* (→ la demande devient un `devis` à chiffrer)
ou *refuse* (→ `annule`). Aucun paiement ne circule sur la vitrine.

**Idempotence :** la clé `cakes.cle_vitrine` est tirée par le navigateur et
unique par établissement ; un double clic ou une reprise réseau renvoie la
même demande au lieu d'en créer une seconde. Garde-fou anti-flood : 30
demandes par heure et par établissement, sans stocker d'IP.

**Routage :** `middleware.ts` classe l'hôte avec `resoudreHote()`. Un
sous-domaine boutique réécrit `/` vers `/vitrine/<slug>` (même origine,
pas de redirection). `/connexion`, `/tableau-de-bord`, `/api/*` et
`/parametres` restent ceux de l'application : le gérant gère sa boutique
depuis l'adresse de sa vitrine.

**Mise en service par le client (Paramètres → Vitrine) :**

1. réserver un sous-domaine (`ma-boutique`) — propriétaire seul ;
2. cocher « Publiée » sur les recettes à montrer, régler nom affiché, description, ordre ;
3. « Mettre en ligne » — refusé si aucune recette n'est publiée, ou sans adresse.

Le visiteur remplit ensuite un formulaire de commande sur la vitrine. La clé
d'idempotence est tirée une fois par page : un double clic renvoie la même
demande. Ces demandes apparaissent **en haut de Cake Design**, dans un encart
ambré « Demandes de la vitrine », séparé des devis : une demande n'a ni prix
ni acompte, la mêler aux devis laisserait croire qu'elle est chiffrée.

Le bouton **Accepter → devis** appelle `patisgest_traiter_demande` et passe le
statut à `devis` **sans fixer de prix** : c'est le personnel qui chiffre
ensuite. **Refuser** passe à `annule`. Les deux boutons sont affichés selon
`peutTraiterDemande(role)` — propriétaire, labo et vendeur ; le rôle n'est
jamais comparé en dur dans le composant.

Migrations 31 : publication par RPC, car la policy `sites_update_staff`
autorise propriétaire **et** labo — un `update` direct aurait laissé le
laboratoire publier un site.

## Déploiement (Vercel)

Le projet Vercel `patsy-gest` est lié à ce dépôt avec le **Root Directory
`patisgest-app`** (indispensable : le `package.json` est dans ce sous-dossier).
Variables d'environnement à définir dans Vercel → Settings → Environment Variables
(preview **et** production) :

- `NEXT_PUBLIC_SUPABASE_URL`
- `NEXT_PUBLIC_SUPABASE_ANON_KEY`

Ne **jamais** définir `PATISGEST_DEMO_MODE` sur Vercel : le mode démo est verrouillé
hors production par le code, mais inutile et risqué de l'activer.

## Structure

```
src/app/page.tsx                        → aiguillage connexion / dashboard
src/app/(auth)/connexion/               → page de connexion (FR) + boutons démo
src/app/(app)/tableau-de-bord/          → tableau de bord (rôle, sites, liens modules)
src/app/(app)/[module]/page.tsx         → routes des 13 modules Sprint 2
src/lib/supabase/{client,server}.ts     → clients Supabase (navigateur / serveur)
src/lib/auth.ts                         → session : user Supabase ou cookie pilote local
src/lib/actions-auth.ts                 → connexion / démo / déconnexion
src/lib/patisgest-store.ts              → moteur de démonstration local (tests dedans)
src/lib/stock-input.ts                  → validation pure des saisies stocks (tests dedans)
src/lib/journal-input.ts                → validation pure clôture/qualité/planning/cakes (tests dedans)
src/lib/purchase-input.ts               → validation pure commandes multi-lignes/réceptions (tests dedans)
src/lib/z-input.ts                       → validation pure du format d'import Z (tests dedans)
src/lib/price-alerts.ts                   → alertes de variation de prix > 10 % (tests dedans)
src/lib/reconciliation.ts                 → rapprochement caisse/clôture (tests dedans)
src/lib/label-model.ts                    → modèle d'étiquette produit / allergènes (tests dedans)
src/lib/version-input.ts                   → validation pure des versions de recette (tests dedans)
src/lib/fefo-cost.ts                       → coût FEFO pur (ordre congelé/DLC/réception, tests dedans)
src/lib/quality-alerts.ts                  → rappels qualité HACCP purs (tests dedans)
src/lib/cost-sheet.ts                      → formules RC-01..RC-10 gravées (tests dedans)
src/lib/sale-queue.ts                      → file de ventes hors-ligne + store React (tests dedans)
src/lib/actions-stock.ts                → server actions d'écriture réelle (RLS)
src/lib/actions-caisse.ts               → vente réelle via RPC FEFO
src/lib/actions-of.ts                   → cycle OF réel (créer / lancer / clôturer)
src/components/stock-write-forms.tsx    → formulaires article / réception (page Stocks)
src/components/sale-form.tsx            → formulaire de vente (page Caisse)
src/components/of-forms.tsx             → formulaires OF (page Production)
src/components/transfer-form.tsx        → formulaire de transfert (page Transferts)
src/db/schema.ts                        → représentation Drizzle historique, potentiellement incomplète
supabase/01..08-*.sql                   → socle, seed, modules, lecture, écritures RLS
middleware.ts                           → rafraîchit la session Supabase
tests/store.test.mjs                    → tests unitaires du moteur local
tests/stock-input.test.mjs              → tests unitaires de validation des saisies
tests/smoke-http.mjs                    → tests HTTP de bout en bout
```

## Règles d'or

- **Schéma** : `src/db/schema.ts` est une représentation historique, pas une source
  fiable pour synchroniser la base. `npm run db:push` échoue volontairement sans
  connexion. N'utilisez pas non plus `drizzle-kit push` directement : les migrations
  SQL du dépôt doivent être revues et comparées au catalogue effectivement déployé,
  qui peut diverger. `db:generate` ne valide ni n'autorise un déploiement. Le client
  et les outils Drizzle sont conservés pour examen de leurs usages éventuels.
- **Isolement** : les lectures passent par le client Supabase serveur → la RLS
  (`client_id`) s'applique automatiquement. Ne JAMAIS filtrer côté navigateur seul.
- **Écritures** : le client Drizzle direct contourne la RLS — ne pas l'utiliser dans le
  code utilisateur sans frontière d'autorisation explicite. Les politiques d'écriture
  métier sont volontairement désactivées en attendant des procédures transactionnelles.
- **Rôles** : `proprietaire` (tout) / `labo` (stocks, prod) / `vendeur` (caisse + lecture).
  Les recettes et paramètres de coûts sont réservés au propriétaire et au labo (RLS 17/19).
- **Argent** : montants arrondis au centime (centimes entiers pour les versements Cake) ;
  le total d'un ticket Z est la somme exacte de ses lignes arrondies.
- **Démo vs réel** : toute donnée issue du mode démo vit dans le `localStorage` — ni
  synchronisée, ni sauvegardée, ni isolée entre utilisateurs d'un même navigateur.

## Commandes

| Commande | Usage |
|---|---|
| `npm run dev` | Développement local |
| `npm run build` / `npm start` | Build + production locale |
| `npm run typecheck` / `npm run lint` | Qualité (avant chaque commit) |
| `npm test` | Tests unitaires du moteur local |
| `npm run test:smoke` | Tests HTTP (gardes, login démo, logout) |
| `npm run db:studio` | Explorer la base (nécessite `DATABASE_URL`) |

### Dossier gâteau et migration 22

`supabase/22-cake-production.sql` est appliquée au projet pilote `evepzygucfxarpdnflzv` sous la version `20261118161819 cake_production_22`. Elle n'est pas appliquée automatiquement sur d'autres bases : la lancer après 21 et après sauvegarde. Sans elle, les nouvelles options de production du module Cake Design sont indisponibles. Ne pas publier le nouveau parcours connecté avant d'avoir vérifié la migration sur un environnement de test.

Un nouveau devis demande une version de recette active, un site et une quantité exprimée dans l'unité du rendement de cette recette : le nombre de parts n'est pas supposé égal à la quantité de produit fini. La confirmation, après un acompte d'au moins 30 % du HT, crée atomiquement un OF planifié avec besoins calculés côté serveur ; le stock n'est consommé qu'au lancement. Un devis ancien non confirmé peut recevoir cette association manuellement. Les dossiers déjà confirmés sans OF ne sont pas modifiés ni rapprochés automatiquement.

Le ticket, le plafond de paiement et le solde avant livraison utilisent le TTC arrondi au centime. Les versements historiques sont conservés comme montants enregistrés : contrôler manuellement les dossiers existants à TVA non nulle, notamment ceux déjà marqués livrés, avant toute utilisation réelle. Ces écrans ne constituent pas une validation fiscale ou comptable. Un dossier avec OF lié ne peut être marqué produit qu'après finition de l'OF et création d'un lot. L'annulation d'un tel dossier est volontairement bloquée : aucun parcours d'annulation/compensation de l'OF n'est encore fourni, donc une procédure administrative doit être définie avant utilisation en pilote.

Les tests locaux incluent un PostgreSQL embarqué avec schéma minimal et la fonction réelle de calcul des besoins de la migration 12 ; ils ne remplacent pas une vérification sur une base de test avec les vraies recettes, RLS, restaurations et opérations concurrentes.

### Accueils et contrôles demandés — travail en cours

L'accueil propriétaire compare les ventes TTC enregistrées sur deux périodes de sept jours, montre les produits sous leur seuil et les déclarations de clôture par boutique. Il ne calcule pas le bénéfice et ne décide pas de la fermeture définitive d'un établissement ; charges, dettes, jours d'ouverture et rapprochement réel ne sont pas tous disponibles. L'accueil laboratoire affiche quantités, seuils et fournées, sans y charger de ventes en mode connecté.

**Non terminé / ne pas utiliser comme garantie de confidentialité :** les autorisations existantes donnent encore au laboratoire accès aux coûts et prix dans d'autres écrans et via Supabase ; le mode démo stocke toutes ses données dans le navigateur. Le contrôle d'activation des modules par compte n'est pas encore implémenté, et les modules qualité, traçabilité et transferts restent accessibles. Une revue des politiques RLS, colonnes, RPC `SECURITY DEFINER`, actions serveur, sauvegardes et flux de saisie est indispensable avant de considérer ces restrictions appliquées. La PR est à maintenir en brouillon jusqu'à ces vérifications.
