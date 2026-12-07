# PâtiAssistant v1 — état et travail restant

Note de réconciliation : le protocole crédit 68 est distinct du protocole crédit historique décrit ci-dessous. Il utilise `pati_regler_credit` et le flag `PATISGEST_ASSISTANT_CREDIT_V68_WRITES` ; les clés en attente ne doivent jamais être transférées entre les deux journaux. Voir `patisgest-app/migrations/DEPLOIEMENT-68.md`.

Cette note accompagne la fusion d'un **travail incomplet**. Elle ne constitue ni une validation du hand-off à 100 %, ni une autorisation d'activer les écritures ou de déployer en production. Les changements existants doivent rester en échec fermé jusqu'à la fin des étapes ci-dessous.

## État livré

- Parseur déterministe partagé FR/arabe/darija, intentions de lecture et d'action, cockpit propriétaire Cloud/démo et brouillons WhatsApp. La reconnaissance d'une intention n'autorise pas une écriture.
- Aperçus de crédit et de réception Cloud ; confirmations protégées par `PATISGEST_ASSISTANT_CREDIT_WRITES` et `PATISGEST_ASSISTANT_STOCK_WRITES`. Aperçu et confirmation de perte sur un lot unique protégés par `PATISGEST_ASSISTANT_LOSS_WRITES`. Ces variables sont désactivées par défaut ; les clés soumises sont conservées pour les reprises incertaines.
- Actions serveur de finalisation de production et de perte réservées au propriétaire, derrière leurs flags, sans repli vers les RPC non idempotentes. La finalisation de production n'est **pas encore raccordée au tiroir**.
- Prototypes SQL dans `patisgest-app/supabase/assistant/ecritures-idempotentes-brouillon.sql` et `production-pertes-brouillon.sql` : **hors migrations, non déployés**. Sans les RPC, les confirmations échouent. Le journal `pati_operations_brouillon` n'est pas intégré à la sauvegarde/restauration.
- Démo : aperçus uniquement ; confirmations désactivées. Les autres écrans locaux ne partagent pas de verrou global pour toutes leurs écritures.

## Reste à faire avant activation

1. **Production** : raccorder la planification et la finalisation au tiroir. Fournir un aperçu explicite à partir de données autorisées (OF, site, quantité, numéro de lot et DLC), confirmation séparée, référence idempotente persistée avant envoi et reprise avec la même référence. Respecter les états métier et les précisions SQL ; ne pas démarrer ou terminer automatiquement un OF ambigu. Tester le rejeu, les conflits, les interruptions, les rôles et les sites.
2. **Démo** : coordonner toutes les mutations des données métier et des crédits entre onglets et écrans, pas uniquement celles de l'assistant. Garantir atomiquement absence de pertes de mises à jour et idempotence après interruption/rechargement ; couvrir concurrence et stockage indisponible. Ne pas activer les confirmations tant que tous les auteurs d'écritures ne participent pas à la coordination.
3. **Pertes et réception** : étendre le parcours guidé lorsque plusieurs lots ou sites existent sans en choisir un arbitrairement. Vérifier quantité, unité, site, motif et lot à l'aperçu ; conserver les validations transactionnelles au moment de confirmer.
4. **Migrations et sauvegardes** : revoir les prototypes SQL, leurs droits, contraintes et index ; les intégrer à la chaîne de migrations et au manifeste selon la version effective du schéma, sans écraser les migrations existantes. Intégrer le journal d'idempotence et ses références à la sauvegarde/restauration, tester une restauration et son rejeu. Ne pas utiliser les prototypes directement en production.
5. **Validation Cloud complète** : utiliser un environnement de test isolé, des utilisateurs/tenants fictifs et des données jetables. Tester le vrai parcours navigateur → Server Action → PostgREST → RPC → données, avec propriétaire, labo, vendeur, accès verrouillé, isolation tenant/site, confirmations explicites, doubles clics, deux sessions concurrentes, échecs réseau après commit, rejeu et restauration. Ne pas modifier les données métier existantes pendant les tests. PGlite ne prouve pas la concurrence PostgreSQL.
6. **Langues et accessibilité** : compléter les réponses et parcours FR/arabe/darija, notamment les analyses et les confirmations ; tester RTL/mobile, clavier, focus, annonces et absence de débordement. Maintenir les refus en cas d'ambiguïté et le seuil de confiance demandé ; aucun LLM ni envoi WhatsApp automatique.
7. **Intégration et livraison** : après intégration avec `main`, la suite complète locale passe (1 083 réussites, 4 ignorés), ainsi que les six parcours navigateur Suite Pro, le typecheck et le lint. L'inventaire des Server Actions a été actualisé. La matrice application × schéma traite explicitement les quatre RPC assistant comme expérimentales seulement quand leur flag respectif est désactivé : si un flag est activé, leur présence dans la chaîne est obligatoire. Les prototypes ne sont toujours pas des migrations déployables. Avant toute activation, supprimer cette exception après intégration et validation des migrations, puis relancer la CI complète et les parcours Cloud.
8. **Activation seulement après recette** : vérifier le schéma, les sauvegardes, l'environnement cible et le plan de retour arrière ; appliquer les migrations validées puis configurer séparément les flags `PATISGEST_ASSISTANT_CREDIT_WRITES`, `PATISGEST_ASSISTANT_STOCK_WRITES`, `PATISGEST_ASSISTANT_LOSS_WRITES` et, une fois son parcours terminé, `PATISGEST_ASSISTANT_PRODUCTION_WRITES`. Vérifier après déploiement avec des données de test et surveiller les erreurs. Une fusion sur `main` peut déclencher le déploiement automatique du dépôt : elle ne doit pas être assimilée à l'activation des flags.

## Vérifications déjà effectuées et limites

- Dernière exécution locale rapportée : 56 tests assistant/actions/SQL, typecheck, lint et build ; 6 parcours navigateur démo, dont récupération d'une perte en attente, rôle et mobile RTL. Ces parcours démo ne valident pas une confirmation Cloud réelle.
- PostgreSQL 17.12 local jetable : tests simultanés du crédit, de la réception et de la perte ; PGlite : tests des prototypes, notamment la finalisation d'OF. La concurrence de finalisation de production et le parcours Cloud complet restent à démontrer.
- Projet Supabase de test : essai transactionnel annulé pour les prototypes crédit/réception et contrôles non destructifs ; aucune RPC de ces prototypes n'a été laissée déployée. Cela ne valide ni les prototypes production/pertes, ni un déploiement réel.

## Repères techniques

- Interface : `patisgest-app/src/components/pati-assistant-drawer.tsx` ; montage conditionnel : `patisgest-app/src/app/(app)/layout.tsx`.
- Actions Cloud : `patisgest-app/src/lib/assistant/actions-assistant.ts` ; moteur, parseur, aperçus et validations dans le même dossier.
- Tests : `patisgest-app/src/lib/assistant/*.test.ts`, `patisgest-app/tests/pati-assistant-*.test.mjs`, `patisgest-app/tests/e2e/pati-assistant-demo.spec.mjs`.
- Test de concurrence PostgreSQL : `tests/pati-assistant-concurrence.test.mjs` exige explicitement une base **locale jetable** ; ne jamais le pointer vers une base hébergée ou métier.

La PR de suivi est [#50](https://github.com/Youcef16052008/PatsyGest/pull/50). Les points ci-dessus restent ouverts après sa fusion.
