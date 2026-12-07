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

## Répétition sur le projet Supabase de test

Les migrations 67 et 68 ont été exécutées sur `PatsyGest Test` (`gmmjrzyhvihxvaqvuoxy`) uniquement. La version applicative est 68. Des transactions fictives annulées ont contrôlé le règlement et son rejeu, le refus pour un vendeur, l'isolation entre deux tenants, la vente et son rejeu, le paiement mixte et la fabrication avec rollback en cas d'erreur. Le test reproductible `tests/sql/supabase-68-validation.sql` couvre la vente, la fabrication et le règlement ; il est réservé à un projet de test autorisé. Les tests locaux de concurrence ne remplacent pas une certification Cloud complète. La disponibilité d'une sauvegarde préalable de ce projet de test n'a pas été vérifiée.

Les entrées d'historique Supabase `charges_factures_rattrapage_67` et `solidification_backend_68` utilisent un chargeur transactionnel qui télécharge les fichiers à partir du commit Git `c01e318335e311a7d6d46ae52f458404f807cd5a`, vérifie leur SHA-256, puis exécute leur contenu. Cet historique dépend de la disponibilité de GitHub et de l'extension PostgreSQL `http` ; il n'est donc pas autonome pour rejouer une base. Pour une nouvelle base ou une restauration, utiliser les fichiers SQL versionnés et la procédure de déploiement habituelle, plutôt que supposer ces entrées d'historique portables.

Un aperçu Vercel isolé a été autorisé pour la branche `arena/265d0f29-patsygest` et le seul projet de test `gmmjrzyhvihxvaqvuoxy`. Le garde-fou n'ouvre cette branche qu'en environnement preview avec cette URL exacte et un opt-in figé au build ; un build de test promu en production reste bloqué. Les autres aperçus restent bloqués. L'URL et la clé publique sont limitées à cette branche dans Vercel. La connexion et les fonctions privilégiées nécessitent en plus une `SUPABASE_SERVICE_ROLE_KEY` de test, configurée séparément et seulement en preview pour cette branche ; sans elle, le limiteur de connexion refuse les tentatives. Ne jamais fournir une clé de production. L'inspection du rôle et du projet dans la clé est une protection contre les erreurs de configuration, pas une vérification cryptographique ; Supabase vérifie la signature. Ne pas committer de clé. Les variables de preview ainsi créées sont temporaires et devront être supprimées après validation, puis un nouveau déploiement devra être construit pour revenir à l'aperçu bloqué.

Le parcours navigateur Cloud n'est pas encore certifié. Aucun déploiement ni migration de production n'a été effectué.
