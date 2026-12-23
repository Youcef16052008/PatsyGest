# Déploiement des migrations 70–71 (conformité fiscale + Qodra Flow)

**Date :** 2026-12-10  
**Projet :** production `evepzygucfxarpdnflzv` (`eu-west-1`, PostgreSQL 17)  
**État avant :** version applicative 69. L’utilisateur a confirmé qu’une sauvegarde restaurable était vérifiée avant le déploiement.

## Exécution

Les migrations ont été appliquées dans l’ordre sur la base de production via le connecteur Supabase :

1. `70-conformite-fiscale-dz-2027.sql` (`conformite_fiscale_dz_2027_v70`) — scellement fiscal et chaîne SHA-256 pour ventes, avoirs et clôtures, avec backfill des pièces existantes.
2. `71-qodra-flow-roi-audit.sql` (`qodra_flow_roi_audit_v71`) — tables d’audit des décisions Flow et de configuration des stratégies, réservées au propriétaire par RLS.

## Contrôles après migration

- `public.app_schema_version.version` : **71**.
- Les 15 ventes et 2 clôtures préexistantes ont toutes des séquences et hashes; aucune pièce n’est restée non scellée. Aucun avoir n’était présent.
- Vérification fiscale exécutée sous le contexte propriétaire : `ok=true`, **0 rupture**, 9 ventes et 1 clôture vérifiées pour le tenant du compte propriétaire de contrôle.
- Les deux tables Flow existent avec RLS activée; le rôle `anon` n’a pas de privilège `SELECT`; les politiques imposent le tenant courant et `patisgest_mon_role()='proprietaire'`.
- Les tables Flow sont vides à la livraison (aucun historique ou configuration n’a été créé pendant le déploiement).
- Santé Supabase : Auth, DB et REST `ACTIVE_HEALTHY`.

Le SQL source reste versionné dans `supabase/70-conformite-fiscale-dz-2027.sql` et `supabase/71-qodra-flow-roi-audit.sql`. La migration 70 existante n’a pas été écrasée.
