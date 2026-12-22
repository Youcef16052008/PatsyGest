# Plan de mise en production — schéma 84

**État vérifié le 22 décembre 2026.** Ce document accompagne la PR #67 et remplace les anciennes
références de versions 66/78 pour cette livraison. Il s'agit d'un runbook de préparation : **aucune
migration de ce lot n'a été appliquée à la production**.

> **Mise à jour du 22 décembre 2026 (exécution).** Les migrations 79 à 84 ont été appliquées à la
> production `evepzygucfxarpdnflzv`, dans l'ordre, puis enregistrées dans l'historique Supabase
> (`20261222112302` → `20261222112323`) par rejeu idempotent prouvé sans effet en local.
> `app_schema_version` = 84, comptages métier inchangés, vues de rôles 9/9, services sains,
> déploiement Vercel production `READY` sur le SHA `96cadd4` de la PR #67. Détail et contrôles
> dans `patisgest-app/migrations/DEPLOIEMENT-79-84.md`. Reste ouverte l'étape 7 (recette connectée
> avec le compte propriétaire) ; le projet Test, resté en 69, n'a volontairement pas été migré.

## État réel connu

| Système | État observé | Conclusion |
|---|---|---|
| Supabase Production (`evepzygucfxarpdnflzv`) | Services sains ; historique et `app_schema_version` à 78 | Migrations 79 à 84 à traiter, dans l'ordre |
| Supabase Test (`gmmjrzyhvihxvaqvuoxy`) | `app_schema_version` à 69 ; table `caisse_secrets` absente | Ce projet n'est pas un miroir de production et n'est pas un staging v78 |
| Supabase Branching | Refusé sur l'offre actuelle (`entitlement_required`, Pro requis) | Pas de base éphémère cloud pour valider le chemin 78→84 |
| Vercel Preview | Build prêt pour la révision de la PR | Valide le build, pas la connexion à une base v84 |
| CI / bases jetables | Chaîne ordonnée 01→84, intégration onboarding/PostgREST, tests et build réussis | Validation technique locale/éphémère ; pas une certification production |

Le code de la PR exige le schéma 84 au démarrage. **Ne pas fusionner/promouvoir cette version tant
que la base qui la servira n'est pas en 84.** Ne pas déployer seulement la migration 84 : elle
refuse maintenant explicitement tout schéma autre que 83 ou 84.

## Porte de déploiement — à effectuer par un opérateur habilité

1. **Préparer un vrai point de retour.** Vérifier qu'une sauvegarde gérée Supabase récente peut
   être restaurée, et consigner l'heure du snapshot. La sauvegarde applicative n'est pas un dump
   PostgreSQL complet.
2. **Vérifier la cible et son état immédiatement avant action.** Confirmer le projet Production,
   relever `app_schema_version`, l'historique des migrations, les extensions, les fonctions PIN et
   l'état des données concernées. La valeur connue à 78 est une observation antérieure, pas une
   garantie qu'elle n'a pas changé depuis.
3. **Vérifier la révision livrée.** Les fichiers doivent provenir de la tête de la PR #67 (ou de sa
   révision fusionnée), et la chaîne doit passer `npm run build:chain -- --check`. Ne jamais copier
   un SQL depuis une autre branche ou un ancien déploiement.
4. **Exiger une fenêtre d'intervention et un plan de retour.** Les migrations 79–83 remplacent des
   fonctions métier et effectuent des mises à jour de données ; elles ne doivent pas être présumées
   rétrocompatibles avec l'interface de production actuelle. Prévoir une fenêtre contrôlée, prévenir
   l'exploitant et suspendre les opérations métier si le plan de restauration l'exige.
5. **Appliquer les migrations 79, 80, 81, 82, 83, puis 84** dans l'ordre numérique et avec l'outil
   de migration autorisé du projet. Exécuter chaque fichier exactement comme livré ; ne pas les
   tronquer, les réordonner, ni marquer une migration comme appliquée à la main. Si une étape échoue,
   s'arrêter immédiatement : ne pas poursuivre avec la suivante. Faire vérifier l'état réellement
   obtenu avant toute reprise.
6. **Contrôler après application** : marqueur `app_schema_version = 84`, historique complet jusqu'à
   84, `public.caisse_secrets`, ses politiques RLS et privilèges, les RPC PIN attendues, les vues et
   RPC des modules déployés, puis les sondes protégées. Vérifier aussi les comptages et totaux métier
   consignés avant l'intervention. Le marqueur seul ne prouve pas que le schéma est correct.
7. **Promouvoir l'application seulement après ces contrôles.** Vérifier que Vercel construit le SHA
   attendu, que le déploiement est `READY`, puis faire une recette connectée avec comptes et
   établissements de test non productifs. Contrôler connexion, caisse, export, sauvegarde et mode
   hors-ligne avant de rendre le service aux utilisateurs.
8. **En cas d'échec après commit SQL, ne pas tenter un `DROP` ni rejouer aveuglément.** Les migrations
   ne disposent pas d'un rollback automatique garanti. Utiliser le plan de restauration approuvé
   ou préparer une migration corrective après diagnostic. Garder les journaux et les métriques de
   l'incident.

## Limites fonctionnelles à communiquer

- Le CSV G50 est une **synthèse préparatoire non déclarative**, limitée aux taux présents dans
  l'application (0 %, 9 %, 19 %). Il ne constitue ni un formulaire officiel DGI ni une attestation
  de conformité. Un comptable algérien doit qualifier les bases à 0 % et valider le report.
- La CI verte et le Preview Vercel ne remplacent ni le staging Supabase, ni la recette métier
  connectée, ni l'accord de l'opérateur sur la fenêtre de maintenance.
- Le blocage d'une branche de base Supabase ne doit pas être contourné en appliquant les migrations
  à un projet de production ou à un projet Test non équivalent.
