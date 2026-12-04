# Brouillons de sécurité SQL (101 à 128)

Ce dossier rassemble 28 brouillons exploratoires historiques (`101-confidentialite-labo.sql` à `128-caisse-collision-ticket-brouillon.sql`).

## Statut et gouvernance
- Ces fichiers sont **strictement exclus** de la chaîne de déploiement active (`01..65`).
- Leurs empreintes SHA-256 sont figées et validées par `patisgest-app/tests/migrations-repetition.test.mjs`.
- Ils servent de fixtures pour certains tests d'isolation PGlite.
- Les 9 vues de cloisonnement `security_barrier` (`labo_*` et `vendeur_*`) utilisées par l'application en production ne dépendent **pas** de ces brouillons : elles sont formellement déployées par `patisgest-app/supabase/50-roles-permissions-vues.sql`.
