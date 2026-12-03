# Évolutions terrain DZ — livraison et validation

Date : 2026-12-03.

## Implémentation

Implémentation adaptée au dépôt, **non identique octet pour octet au guide fourni**. Aucun nouveau paquet applicatif ni nouvelle migration SQL.

- Navigation essentielle persistante et réversible, accessible depuis l'onboarding et la navigation. Les autorisations des routes restent inchangées.
- 15 classiques indicatifs avec charges du hub, prix libres, choix individuel d'emballage et recommandations déterministes. Les prix indicatifs ne sont pas des tarifs officiels.
- Caisse : poids rapides et grammes personnalisés pour les unités kg/g/gr uniquement.
- Hub : emballage par produit, conservé localement et intégré au coût complet ainsi qu'aux paliers de prix. Les coûts et marges restent calculés HT ; les prix caisse sont TTC.
- Commandes démo et connectées : canal, heure de retrait, mode de l'acompte, photo modèle compressée JPEG par canvas, suppression de photo, copie et lien WhatsApp des reçus FR/AR. Aucun paiement électronique n'est exécuté.
- Retraits aujourd'hui/demain, capacité saisonnière persistante, indicateurs COMPLET, acomptes/soldes consolidés et FetesPlanner intégré.
- Confidentialité labo : pas de montants, soldes, reçus financiers, lien WhatsApp financier ni ticket financier. Les métadonnées y sont en lecture seule.
- Journal local du tiroir : achats marché, avances liées à l'identifiant d'un employé du bon site et retraits patron. Rechargement et événements inter-écrans pris en charge ; les erreurs de stockage ne sont pas annoncées comme des succès.
- Clôture détaillée : somme du journal du site et du jour intégrée une seule fois aux sorties déclarées ; les avances de pointage restent déduites séparément. Ne pas saisir le même décaissement dans les deux journaux.
- Salaires : avances du mois déduites du salaire de base, pas du coût employeur avec CNAS. Solde indicatif et trop-versé affichés ; les avances ne deviennent pas de nouvelles charges.
- Connexion : promesses concrètes et explication des limites hors ligne/paiements.
- Correction de la stabilité des identifiants initiaux des commandes démo : les métadonnées survivent au rechargement avant même une première mutation commerciale.

## Périmètre de persistance et clôture vendeur

Les nouvelles métadonnées/photos, capacités, choix d'emballage, configurations du hub et sorties sont **locaux à l'appareil et au scope établissement**. Ils ne sont pas présentés comme synchronisés avec Supabase. Le journal ne doit pas être recomposé sur un autre appareil pour clôturer.

La clôture détaillée propriétaire inclut le journal dans le montant transmis au mécanisme existant de clôture. Le comptage rapide vendeur connecté ne possède pas de paramètre serveur pour ces sorties : en leur présence, il demande explicitement une clôture détaillée propriétaire sur le même appareil, plutôt que de valider un rapprochement faux. La démo gère aussi ces sorties dans le comptage vendeur.

Les soldes salariés affichés ici portent sur les avances du journal tiroir. Ils ne prétendent pas remplacer un bulletin de paie ni fusionner automatiquement des avances saisies ailleurs par nom.

## Résultats exécutés

- `npm test` : 1 070 tests recensés, **1 064 réussis, 0 échec, 3 ignorés, 3 TODO**.
- `npm run test:suite-pro` : **24 réussis**.
- Tests ciblés terrain/pricing/navigation/inventaire/permissions/audit/i18n/isolation/rapprochement/saisies : **88 réussis**.
- Chromium, parcours démo desktop/mobile : **9 réussis**, aucun ignoré. Fichiers : `tests/e2e/dz-terrain-demo.spec.mjs`, `tests/e2e/recipe-dashboard-demo.spec.mjs`, `tests/e2e/suite-pro-demo.spec.mjs`.
- `npm run typecheck` : réussi.
- `npm run lint` : réussi, aucun avertissement ESLint.
- `npm run build` : réussi.
- `git diff --check` : réussi.

Les scénarios navigateur vérifient notamment la photo réellement compressée et stockée, la langue du reçu, les métadonnées après rechargement, la confidentialité labo, la liaison employé/site, le solde après avance, l'emballage persistant par produit, le mode essentiel et les sorties réellement sauvegardées dans la clôture. Les anciens scénarios de prix ont été adaptés au déplacement des coûts vers Calcul & Prix.

## Vérification Supabase distante et limite de certification

Le connecteur Supabase a été utilisé **en lecture seule** sur le projet « PatsyGest Test ». Les tables métier présentes consultées ont RLS activé. En revanche, les prérequis existants Suite Pro ne sont pas installés :

- RPC `suite_pro_appliquer_operation(uuid,text,jsonb,uuid,uuid)` absente ;
- table `pointages_avances` absente ;
- table `offline_operations` absente.

Ces éléments relèvent de la migration existante `supabase/62-suite-pro-dz.sql` et de sa chaîne de prérequis, non d'une nouvelle migration terrain. Aucune migration ni mutation distante n'a été effectuée pendant cette livraison. Aucun déploiement Vercel n'a été lancé.

**Il ne s'agit donc pas d'une certification à 100 % des écritures connectées en production.** Une installation distante des prérequis, puis un parcours authentifié avec un établissement de test isolé, restent nécessaires pour cette certification. Ne pas remplacer cette vérification par une écriture avec un rôle administrateur qui contournerait RLS.
