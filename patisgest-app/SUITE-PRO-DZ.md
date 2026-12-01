# Suite Pro DZ — livraison et qualification

## État de cette branche

La suite est implémentée dans l’application, avec une migration **additive 62**.
La migration 59 existe déjà : elle n’a pas été remplacée ni renumérotée.
`pilot-dashboard.tsx` reste un **Server Component**.

Après confirmation explicite du propriétaire, la migration **62 a été appliquée
le 1er décembre 2026** à la base de production liée au projet Vercel `patsy-gest`.
Les contrôles locaux et les vérifications SQL distantes sont distingués ci-dessous.
**Le code de production n’a pas été redéployé** : la livraison passe par une PR,
sans fusion automatique. La base de test n’a pas été modifiée.

## Où utiliser les fonctions

| Fonction | Point d’entrée |
| --- | --- |
| SIG cloud, objectifs, douze mois glissants et « Figer ce mois » | Tableau de bord → Rentabilité & SIG |
| Achats réceptionnés sur trente jours et écart matières | Achats → réception, puis injection réseau dans le SIG |
| Pointage, salaire acquis et avances 500 / 1 000 / 2 000 DA | Panneau Trésorerie, équipe et avances ; source de paie par site dans le SIG |
| Cash + banque + créances − dettes fournisseurs | Même panneau de trésorerie |
| Tickets ESC/POS 58 / 80 mm, client et cuisine | Tickets de caisse et commandes de gâteaux |
| Mode Rush, billets DA, F2 / F9, codes EAN-13 de balance | Caisse |
| Sous-recettes liées, prévention des cycles et coûts en cascade | Recettes |
| Multiplicateur, checklist mains farinées et minuteries multiples | Recettes → Peser ; minuteries hors de la modale |
| Départ signé FEFO, réception et écarts physiques | Transferts ; réception également en caisse ; onglet Répartition Labo Central du dashboard propriétaire |
| Prévision du lendemain et pertes | Tableau de bord → Préparer demain |
| Bilan WhatsApp exact du jour, libellé 21h | Tableau de bord → 21h · bilan du soir WhatsApp |
| Équipes matin / soir et fiabilité avec preuves | Tableau de bord → Équipes matin / soir |
| Demande +20 caisse → laboratoire | Produits à stock bas en caisse ; Réassort vitrine sur l’écran labo |
| Suivi anonyme sans coordonnées ni prix | Lien `/vitrine/suivi/[code]` depuis une commande de gâteau |
| Fidélité téléphone et rappels J−10 | Téléphone facultatif à la vente ; CRM du dashboard propriétaire |
| Agrégats sans plafond de 20 000 tickets | RPC `dashboard_multi_boutiques_resume` utilisée par le dashboard connecté |
| File durable unifiée | Pastille réseau et panneau Réseau & file d’opérations |

### Règles de calcul et d’exploitation

- Les achats réels proviennent des **réceptions d’origine**, pas du stock restant
  ni des lots miroirs de transfert. L’injection remplace l’ancienne valeur par
  site ; elle ne l’ajoute pas une seconde fois. Les achats ne sont pas une
  consommation comptable sans ajustement des stocks.
- Écart matières : avertissement à +4 %, danger à +10 %, avertissement à −10 %.
  Un coût théorique absent/incompatible est signalé, pas transformé en zéro.
- Présent = 1 journée, demi-journée = 0,5, absent = 0. Une avance prise au
  tiroir diminue les espèces attendues et le salaire net à payer, **pas une
  seconde fois la charge salariale**. Le serveur recalcule la clôture.
- Un départ signé déplace les lots FEFO une seule fois. La réception constate
  les quantités et les écarts, sans déplacer à nouveau les stocks. Un statut
  de demande de réassort ne crée pas de stock.
- Les points CRM sont inscrits par la transaction de vente réussie, de façon
  idempotente. Les ventes à crédit restent du CA et des créances, jamais des
  espèces ou des virements encaissés.
- EAN-13 : contrôle de clé ; préfixes 20–24 = cinq chiffres de code produit et
  grammes ; 25–29 = prix DA ; autres EAN valides = code standard. Une association
  de produit inconnue est refusée, jamais devinée.
- Météo normale ×1, pluie ×1,12, chaleur ×0,92 ; Ramadan ×1,35, Aïd ×1,55,
  Mawlid ×1,25, vendredi ×1,18, avec prise en compte des pertes.
- Le bilan 21h utilise **aujourd’hui uniquement**, pour le périmètre de boutiques
  sélectionné. Sa couverture du point mort nécessite un SIG publié pour ce
  même périmètre. Les ventes datées sans heure ne sont pas attribuées à un shift.

## Persistance, cache et file hors ligne

Les écritures connectées passent par des actions serveur et des RPC avec
identité attendue, contrôles de rôle/site/module et RLS tenant. Les opérations
ont un UUID stable et sont conservées jusqu’à un accusé **exact** du serveur.
Les erreurs, un schéma 62 absent et la déconnexion ne vident pas la file.
Les ventes gardent leur file dédiée ; la pastille réseau additionne les files.
La suite couvre notamment `cloture`, `transfert`, `reception` et
`alerte_vitrine`, ainsi que ses réglages.

Les clés et événements historiques sont conservés :

| Clé localStorage | Événement même fenêtre |
| --- | --- |
| `patisgest.attendance_advances.v1.${scopeKey}` | `patisgest-attendance-updated` |
| `patisgest.vitrine_alerts.v1.${scopeKey}` | `patisgest-vitrine-alerts-updated` |
| `patisgest.crm_clients.v1.${scopeKey}` | `patisgest-crm-updated` |
| `patisgest.signed_transfers.v1.${scopeKey}` | `patisgest-signed-transfers-updated` |
| `patisgest.offline_ops.v1` | `patisgest-offline-ops-updated` |
| `patisgest.monthly_finance_bridge.v1.${scopeKey}` | `patisgest-monthly-finance-bridge` |

L’historique, les dettes et la banque utilisent respectivement
`patisgest.sig_history.v1.${scopeKey}`, `patisgest.supplier_debts.v1.${scopeKey}`
et `patisgest.bank_balance.v1.${scopeKey}`. Les objectifs conservent
`patisgest-shop-targets-${scopeKey}`.

En démo, les données sont fictives et locales (`scopeKey=demo`) ; les transferts
signés et les réceptions modifient le véritable état de stock de cette démo.
En mode connecté, le socle sécurisé **61** reste le minimum accepté ; les
fonctions optionnelles 62 signalent l’indisponibilité du cloud et conservent
les opérations pour reprise. Ce repli ne contourne ni l’authentification ni les
protections des migrations 59–61.

**Limite du navigateur :** localStorage n’est pas chiffré et n’est pas une
isolation entre utilisateurs du même profil système. Le compte suivant ne
voit ni n’envoie les opérations d’un autre compte dans l’interface, mais les
données durables restent sur l’appareil. Les lots de mises à jour locales ont
un rollback au mieux ; ils ne constituent pas une transaction résistante à un
arrêt brutal du navigateur.

## Migration et configuration serveur

Fichier à examiner : **`supabase/62-suite-pro-dz.sql`**.

1. Confirmer le projet et l’environnement ciblés, sauvegarder la base et relever
   la version ainsi que les migrations réellement appliquées. Ne pas appliquer
   le dossier SQL par tri lexical et ne pas rejouer la chaîne complète sur une
   base existante. `migrations/repetition.json` est un inventaire de répétition,
   **pas** un ordre d’installation validé pour un projet distant.
2. Vérifier la compatibilité avec le socle 61 et les définitions présentes,
   particulièrement ventes, clôtures, recettes libres et fonctions de sécurité.
3. Sur une cible de qualification approuvée, appliquer **uniquement** le fichier
   62 après ses prérequis. Il contient sa transaction `begin` / `commit`, des
   créations conditionnelles et des remplacements de fonctions rejouables.
4. Tester les trois rôles et deux tenants sur cette cible. La migration ajoute
   des index non concurrents : prévoir une fenêtre adaptée aux grosses tables.
5. Configurer l’environnement d’application et déployer le code après validation.
   Contrôler la reprise de la file et le suivi public avant utilisation réelle.

Contrôles SQL en lecture seule après application :

```sql
select version from public.app_schema_version where id = 1; -- au moins 62
select has_function_privilege(
  'anon', 'public.suivi_gateaux_public(text)', 'execute'
); -- false
select has_function_privilege(
  'authenticated', 'public.suivi_gateaux_public(text)', 'execute'
); -- false
select has_function_privilege(
  'service_role', 'public.suivi_gateaux_public(text)', 'execute'
); -- true
```

`NEXT_PUBLIC_SUPABASE_URL` et `NEXT_PUBLIC_SUPABASE_ANON_KEY` gardent leur rôle
habituel. **`SUPABASE_SERVICE_ROLE_KEY` reste exclusivement serveur** ; le suivi
public en a besoin pour appeler sa projection minimale. Il ne charge pas de
session propriétaire et ne donne pas de droit direct à `anon`/`authenticated`
sur cette RPC ou sur les commandes.

Le suivi emploie un jeton opaque de 32 caractères hexadécimaux et n’affiche que
statut, date prévue et nombre de parts : ni nom, téléphone, adresse, note ou
prix. La route est dynamique, non indexable, sans cache et sans referrer, avec
un timeout de 7 s et une limite de 30 consultations/minute/IP/**instance**.
La garde des environnements preview reste en place. En déploiement multi-instance,
compléter la limite mémoire par une protection partagée au niveau de l’entrée.

La chaîne d’audit a été régénérée (61 fichiers SQL, version finale 62). Son nom
historique `audit/sql/chain-01-58.sql` est conservé pour les consommateurs
existants ; **ce nom ne représente plus sa version finale**.

## Vérifications reproductibles

Depuis la racine du dépôt, comme demandé :

```bash
npx --yes tsx --test patisgest-app/src/lib/suite-pro-dz.test.ts && \
npx --yes tsx --test patisgest-app/src/lib/monthly-finance.test.ts && \
npx --yes tsx --test patisgest-app/src/lib/multi-boutique-analytics.test.ts
npm run build
npm run lint
```

Depuis `patisgest-app` :

```bash
npm run typecheck
npm run lint -- --max-warnings=0
node --experimental-strip-types --experimental-test-module-mocks \
  --import ./tests/mocks/register-hooks.mjs --test --test-concurrency=2 tests/*.test.mjs
node scripts/construire-chaine-sql.mjs --check
```

Résultats locaux du 1er décembre 2026 :

- Trois suites demandées : **24/24**.
- `npm run build` depuis la racine : réussi, sans avertissement.
- `npm run lint -- --max-warnings=0` et `npm run typecheck` : réussis.
- Ensemble des tests `.mjs` : **1 022 réussis, 0 échec, 3 ignorés, 3 todo**, sur
  1 028 tests comptés. Les ignorés nécessitent un PostgreSQL externe ; les todo
  historiques concernent des allocations de coût et ne sont pas des preuves
  de fonctionnement de ces cas.
- Parcours Chromium démo : **6/6**, bureau et mobile, achat → SIG → avance →
  clôture → rechargement, Rush/F2/F9/CRM, pesée et minuteries, file hors ligne
  cloisonnée, transfert signé/écart reçu et réassort vers le labo.
- SQL PGlite : rejeu de la 62, contrôles d’ACL/RLS/rôles, rollback/idempotence,
  et agrégation de **20 005 vrais tickets**. Le benchmark de 100 000 ventes
  conserve la vérification d’un plan indexé, sans figer l’ancien nom d’index.

Les E2E démo utilisent un serveur de développement explicitement activé avec
`PATISGEST_DEMO_MODE=true`, un secret démo d’au moins 32 caractères et aucune
configuration Supabase réelle. Dans un autre terminal :

```bash
PATISGEST_DEMO_E2E=true \
PATSYGEST_E2E_BASE=http://127.0.0.1:3000 \
node --test --test-concurrency=1 \
  tests/e2e/recipe-dashboard-demo.spec.mjs tests/e2e/suite-pro-demo.spec.mjs
```

Le parcours navigateur de file teste la persistance, l’état hors ligne et le
cloisonnement de **lignes de file injectées comme fixtures** ; il ne prétend
pas prouver une synchronisation avec un Supabase distant. Le rejeu et les
accusés sont testés séparément dans les tests unitaires et SQL.

## CI et qualification distante du 1er décembre 2026

Les PR exécutent désormais `npm run test:suite-pro` (les 24 tests métier),
le lint avec zéro avertissement autorisé et les six parcours de démonstration
via `npm run test:e2e:suite-pro`. Ce dernier job démarre sa propre démo locale
sans clé distante, avec un secret démo éphémère. La concurrence de `npm test`
est bornée à deux fichiers pour limiter la mémoire des bases PGlite.

Sur la **base de production confirmée** (`evepzygucfxarpdnflzv`) :

- Migration Supabase **`20261201160620_suite_pro_dz_62`**, version 61 → **62**.
- Le SQL conservé dans l’historique distant est identique au fichier livré :
  **48 864 octets**, MD5 `1cb5e6f7fcb4428c59e3cac5635d1ae6`,
  SHA-256 du fichier `3f7dc00e8774edd8a412493813f13eb720f144ca9c50e8b135fa8e6f5b3e980b`.
- Neuf nouvelles tables : RLS active, aucune lecture anonyme, aucune écriture
  directe par `authenticated`. Les payloads de file ne sont pas lisibles par
  l’équipe. Le suivi n’est exécutable ni par `anon` ni par `authenticated` ;
  sa projection serveur contient exactement `dateEvent`, `nbParts`, `statut`.
- Vérification transactionnelle **en lecture seule avec rollback**, sous rôle
  `authenticated` et contexte JWT de propriétaire simulé : nombre de tickets
  et CA agrégés sur trente jours identiques aux ventes source ; projection
  achats de type tableau. Aucun ticket, client ou mouvement fictif ajouté.
- Les nombres de ventes, lots, commandes et recettes sont identiques avant et
  après migration. Les services Auth, base, REST et Storage répondent sains.
- Zéro RPC **métier** directement exécutable par `anon`. Les permissions des
  extensions installées sont comptées séparément et ne doivent pas être
  assimilées à une validation de sécurité globale de l’infrastructure.

Le diagnostic réutilisable est
[`supabase/verifications/62-suite-pro-dz.sql`](supabase/verifications/62-suite-pro-dz.sql).
Il ne lit ni identités ni montants, et ne modifie pas la base. Les écritures
métier et l’idempotence restent qualifiées par les tests locaux/SQL jetables,
pas par des mutations sur les données de production. Aucun compte Auth ni
secret de déploiement n’a été créé, déchiffré ou remplacé.

Le workflow de sauvegarde historique ne constitue **pas** une preuve de
sauvegarde/restauration récente : sa dernière étape de copie a échoué ; le
succès précédent était une sonde sans dump. Cette réserve préexistante reste
à traiter avec le propriétaire et n’est pas masquée par la réussite de la 62.

## Qualification encore nécessaire avant exploitation

- Parcours Auth/PostgREST et lien public de bout en bout après livraison du
  **code** : le déploiement de production reste inchangé en attendant la revue
  et la fusion de la PR. La vérification SQL distante n’est pas une session
  navigateur réelle ni une certification complète du cloud.
- Impression sur les modèles exacts : ESC/POS initialise et coupe en 32 colonnes
  (58 mm) ou 48 (80 mm), mais **Web Bluetooth exige du BLE/GATT**, HTTPS et un
  navigateur compatible. Bluetooth Classic/SPP et l’impression silencieuse ne
  sont pas pris en charge. Le navigateur reste le repli ; vérifier le papier
  avant de relancer après un envoi partiel.
- Audio des minuteries sur l’appareil cible : échéances persistées, mais son à
  réactiver par geste utilisateur ; pas de réveil garanti en arrière-plan ou
  écran verrouillé.
- Le choix météo/Hijri est **manuel**, sans service météo ni calendrier
  religieux certifié. Le bilan 21h et les rappels WhatsApp préparent un envoi
  **manuel**, sans tâche planifiée ni envoi automatique.
