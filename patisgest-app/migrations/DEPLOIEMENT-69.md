# Déploiement de la solidification intégrité (migration 69)

La migration `69-solidification-integrite-complete.sql` applique le handoff « solidification intégrité complète » à cette lignée. Les migrations `01..68` restent **inchangées** : tout est additif et rejouable dans le seul fichier 69. Il n'existe pas de migration `68-solidification-integrite-complete.sql` : le 68 du dépôt est `68-solidification-backend-et-bases.sql` et porte un autre contenu.

## Avant déploiement

1. Vérifier la sauvegarde et répéter la migration sur une copie représentative de la base cible. L'ordre précédent (64–68) doit être confirmé.
2. Appliquer **la 69 avant** de déployer l'application correspondante. `VERSION_SCHEMA_REQUISE` et `VERSION_SCHEMA_MINIMALE` passent à **69** : l'application refuse une base restée en 68.
3. Vérifier `NEXT_PUBLIC_SUPABASE_URL` et `SUPABASE_SERVICE_ROLE_KEY`. Sur une production Supabase, le limiteur persistant refuse les tentatives si son stockage est indisponible ; la purge technique exige la clé de service.
4. Après déploiement, vérifier dans un environnement de validation : une vente mixte et son ticket, une clôture de tiroir, un règlement de crédit en espèces, une création de compte d'équipe, et une restauration de sauvegarde.

## Ce que change la 69

- **Restauration** : les triggers d'audit (`patisgest_audit_ligne`, `patisgest_audit_terrain_dz`, triggers terrain, `lier_recette_catalogue`, suites recettes) sont neutralisés pendant la transaction de restauration. Il reste exactement **une** ligne `journal_audit` de type `restauration_sauvegarde`. `journal_audit` conserve son immutabilité.
- **Tiroir** : les avoirs en espèces sont plafonnés à la caisse réellement encaissée sur le ticket (un avoir supérieur ne peut plus vider le tiroir d'une vente payée en carte) ; les règlements de crédits en espèces d'un site entrent dans l'attendu. `remboursements_especes_da` est conservé pour compatibilité.
- **Règlement de crédit** : `enregistrer_reglement_credit` passe à cinq arguments (`p_mode`, `p_site_id`) avec valeurs par défaut. L'ancien appel à trois arguments continue de résoudre sans surcharge ambiguë. Seule une espèce **rattachée à un site** entre dans le tiroir : un règlement carte n'y touche jamais.
- **TVA caisse** : `vendre_panier_complet` répartit remise et emballage au prorata **exact par taux** (fini le taux « blendé »). Signature et comportement de rejeu inchangés.
- **Vues de rôle** : les dix vues `labo_*` / `vendeur_*` acceptent désormais le propriétaire, sans élargir ce que voit un vendeur ou un laboratoire.
- **Gardes tiroir** : site obligatoire et autorisé, catégorie `retrait_patron` réservée au propriétaire, saisie vendeur limitée au jour même, et **jour clôturé verrouillé pour tous les rôles** (auparavant le propriétaire passait outre).
- **Nouvelles RPC** : `creer_article_catalogue`, `creer_charge_facture` (site obligatoire et autorisé), `modifier_total_credit_client`, `annuler_credit_client`, `enregistrer_dette_grossiste` (préserve les versements), `maj_prix_achat_matiere` (lot + historique dans une transaction), `equipe_provisionner_membre_admin` et `patisgest_purger_tables_techniques` (toutes deux réservées au `service_role`).

## Purge technique

`patisgest_purger_tables_techniques()` élague `patisgest_rate_limits` (fenêtres expirées depuis plus d'une heure) et `assistant_idempotency` (clés expirées). Elle est appelée :

- par le cron de connectivité (`/api/cron/connectivite`, toutes les 30 minutes) — l'échec de la purge **ne fait pas** échouer le balayage d'alertes ;
- par la sonde `/api/health/stack`, qui l'expose dans un champ `purge` sans l'inclure dans son `ok`.

Sur une base non encore migrée, l'appel est ignoré avec un message explicite : le déploiement de l'application peut précéder l'application de la 69 sans casser le cron.

## Route de restauration 16 Mio

`POST /api/sauvegarde/restaurer` accepte un JSON de 16 Mio au plus (`MAX_OCTETS_RESTAURATION`), contre 4 Mio pour l'export et le formulaire des Server Actions. `bodySizeLimit` reste à `4.25mb` : le plafond est propre à cette route.

- Réservée au propriétaire (`allowLocked` conservé : un propriétaire verrouillé doit pouvoir restaurer ses données).
- `Content-Length` obligatoire et vérifié **avant** la lecture du corps ; un corps de taille inconnue est refusé (411).
- Limitation de débit : 8 tentatives par 15 minutes et par couple (IP, établissement).
- Aucune écriture propre : la route valide le format et le tenant, puis délègue à `restaurer_sauvegarde`.
- Dans l'interface, les fichiers de plus de 4 Mio basculent automatiquement sur cette route (confirmation `RESTAURER`, compteurs par table en retour).

## Blocages avant fusion et déploiement

- Ne pas fusionner cette application exigeant la version **69** avant d'avoir vérifié une sauvegarde restaurable et convenu d'un déploiement ordonné **68 puis 69**.
- Une CI verte sur une base jetable (PGlite) ne remplace pas cette préparation : aucun déploiement ni migration de production n'a été effectué depuis cette branche.
- `/api/sauvegarde/restaurer` n'est pas couverte par un test d'intégration HTTP réel dans cette branche (les tests couvrent la RPC de restauration et le calcul de plafond). La vérifier en validation avant de la présenter comme certifiée.
