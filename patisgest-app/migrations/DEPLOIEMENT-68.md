# Déploiement de la solidification backend (migration 68)

La migration `68-solidification-backend-et-bases.sql` adapte le handoff de solidification à cette branche. La migration `67-charges-factures-rattrapage.sql` existe déjà ici et reste inchangée. Les migrations historiques ne doivent pas être modifiées.

## Avant déploiement

1. Vérifier la sauvegarde et répéter la migration sur une copie représentative de la base cible. Confirmer l'ordre et l'état des migrations précédentes, notamment 64–67.
2. Configurer en production `PATISGEST_OWNER_SWITCH_SECRET` avec une valeur aléatoire dédiée d'au moins 16 caractères, différente des autres secrets. Ne pas la committer.
3. Vérifier la configuration serveur de `NEXT_PUBLIC_SUPABASE_URL` et `SUPABASE_SERVICE_ROLE_KEY`. Le limiteur persistant refuse les tentatives sur une production Supabase lorsque son stockage n'est pas disponible.
4. Appliquer la migration 68 **avant** de déployer l'application correspondante. L'application exige désormais la version de schéma 68 : la caisse n'utilise pas de repli non atomique si la RPC manque.
5. Après déploiement, vérifier la version du schéma, la connexion, une vente et son rejeu, les paiements mixtes et leur export comptable, les rôles et les clôtures dans un environnement de validation. Vérifier aussi les alertes de connectivité si elles sont configurées.

La fabrication rapide avec déduction des matières exige une recette active et une DLC : les trois étapes de fabrication sont exécutées dans une transaction unique. Les bases existantes ne sont pas modifiées par les tests locaux ; le déploiement réel et sa validation restent des opérations séparées.

PâtiAssistant est disponible pour le propriétaire. Le règlement d’un crédit Cloud est activé uniquement après aperçu et confirmation : `pati_regler_credit` enregistre la mutation et son reçu dans la même transaction, avec une clé persistante et un verrou de concurrence. Un résultat incertain peut être rejoué avec le même aperçu ; vérifiez le carnet avant de le fermer. Les autres écritures et confirmations opérationnelles du handoff restent désactivées : les fonctions génériques `assistant_idempotency_lire/ecrire` ne garantissent pas à elles seules l'atomicité d'une mutation suivie d'un enregistrement séparé.

Les reçus `pati_reglements_requetes` ne doivent pas être purgés : ils empêchent le rejeu de règlements. Ils ne font pas partie de l’export applicatif métier ; les sauvegardes/restaurations complètes PostgreSQL doivent les conserver avec les crédits, et une restauration partielle doit être planifiée avec précaution pour éviter un paiement rejoué après perte du reçu. L'historique des conversations et l'aperçu en attente sont stockés localement dans le navigateur, par compte ; évitez d'y saisir des données sensibles sur un appareil partagé. Les modules requis doivent être actifs pour accéder au cockpit.
