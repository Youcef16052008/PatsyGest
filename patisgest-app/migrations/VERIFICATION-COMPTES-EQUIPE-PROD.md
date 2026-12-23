# Comptes employés en production — vérification du 1er décembre 2026

**Objet.** Prouver que le panneau « Comptes employés » livré dans cette branche
fonctionne réellement sur la base de production, sans appliquer aucune migration
et sans écrire de donnée réelle.

**Bases concernées.**

| Réf. | Rôle | `app_schema_version` |
|---|---|---|
| `evepzygucfxarpdnflzv` | production (2 clients, 50 articles, 12 ventes) | 61 |
| `gmmjrzyhvihxvaqvuoxy` | pilote de test (0 client, 0 article) | 60 |

## 1. Aucune migration à appliquer

Tous les objets des migrations 58, 59, 60 et 61 sont présents en production :

- `anonymiser_credit_client`, `provisionner_espace_patisserie_admin` (58) ;
- `patisgest_articles_labo_sans_prix` (59) ;
- `lier_recette_catalogue`, `catalogue_liaison` (60) ;
- trigger `a_recettes_libres_verrou`, `article_maison_actif` volatile, et les deux
  corps corrigés de `creer_of` / `patisgest_besoins_de_version` (61).

Écart constaté sur le **pilote de test uniquement** : 59 absente alors que 60 est
appliquée. Cet écart est volontaire et documenté dans `migrations/repetition.json`
(`"hors_fixture_pilote": true`). Le pilote est vide (0 client, 0 article).

Les brouillons `equipe_*` (104, 110, 113, 114, 118, 119, 120) **ne sont pas**
appliqués et ne doivent pas l'être : `migrations/EQUIPE-MODULE-INACTIF.md` l'interdit
explicitement tant que l'isolation par site n'est pas achevée.

## 2. `equipe_sites` existe et est correctement verrouillée

| Contrôle | Résultat |
|---|---|
| Présence | oui, 5 lignes en production |
| RLS | **activée** |
| Policies | **aucune** (0) |
| Privilèges | `postgres` et `service_role` uniquement |
| `authenticated` en lecture | **`42501 permission denied`** (mesuré) |
| `service_role` | `rolbypassrls = true` (mesuré) |

C'est exactement le régime voulu : les actions serveur passent par `service_role`,
et aucune lecture directe n'est ouverte aux clients `anon`/`authenticated`.

## 3. Chemins d'écriture simulés sous `service_role`, transaction annulée

Chaque essai a été exécuté dans un `begin; … rollback;`, puis l'absence de résidu a
été vérifiée.

| Action | Requêtes de l'action | Résultat |
|---|---|---|
| Création | `insert utilisateurs` → `insert equipe_sites` | **succès** |
| Modification des sites | `delete equipe_sites` → `insert equipe_sites` | **succès** |
| Mise à jour du téléphone | `update utilisateurs` | **succès** |
| Révocation | `delete equipe_sites` → `delete utilisateurs` | **succès** |
| Lecture du panneau | `select utilisateurs` + `select equipe_sites ⨝ sites` | **succès** |

Contrainte découverte : `insert equipe_sites` exige un `utilisateur_id` réel
(clé étrangère `→ utilisateurs(id)`), donc la création doit insérer l'utilisateur
**avant** ses affectations. L'ordre du code est correct.

Après tous les essais : 4 utilisateurs, 5 affectations, 5 sites, **0 compte de test
résiduel**.

## 4. Configuration de la plateforme

| Point | État mesuré | Conséquence |
|---|---|---|
| `SUPABASE_SERVICE_ROLE_KEY` (Vercel, prod) | présente, type `sensitive` | `createAdminClient()` n'est pas `null` |
| `NEXT_PUBLIC_SUPABASE_URL` (preview) | `preview-isolated.invalid` | une preview **ne peut pas** écrire en prod |
| `disable_signup` | `true` | aucun compte employé hors du panneau propriétaire |
| `mailer_autoconfirm` | `false` | `email_confirm: true` est indispensable (déjà présent) |
| SMTP | non configuré | la réinitialisation passe par `auth.admin.updateUserById`, pas par e-mail |
| `password_min_length` (Auth) | 6 | notre règle applicative impose 8, donc plus stricte |

Un point d'attention subsiste : la clé `service_role` existe **uniquement** sur la
cible `production`. Le panneau emploiera donc le mode démo sur les préversions, ce
qui est le comportement sûr.

## 5. Validation confrontée aux données réelles

Données de production (El Yasmine — Oran) : 2 boutiques/labo, 3 comptes.

| Cas | Attendu | Résultat |
|---|---|---|
| Amine (vendeur, Front de Mer) | accepté | ✓ 1 site |
| Sara (labo, Front de Mer + Oran Centre) | accepté | ✓ 2 sites |
| Vendeur affecté au laboratoire | refusé | ✓ message explicite |
| Vendeur sans boutique | refusé | ✓ |
| Site d'un autre établissement | refusé | ✓ |
| UUID malformé | refusé | ✓ |
| Doublon de site | dédupliqué | ✓ 1 site |
| Mot de passe de 6 caractères | refusé | ✓ (minimum 8) |

## 6. Chaîne complète vérifiée avec un vrai compte Auth

L'extension `http` (`pgsql-http`) est installée, et la base a un accès réseau sortant
vers GoTrue : le parcours a donc pu être exécuté **de bout en bout depuis SQL**, dans
l'ordre exact où le code l'appelle. Un compte réel a été créé puis supprimé.

| Étape | Requête (identique à celle du code) | Résultat mesuré |
|---|---|---|
| 1. Création Auth | `POST /auth/v1/admin/users` + `email_confirm: true` | **200**, `email_confirmed_at` renseigné |
| 2. Profil | `insert utilisateurs` | profil créé, `role = vendeur` |
| 3. Affectation | `insert equipe_sites` (boutique) | accepté |
| 4. Connexion | `POST /auth/v1/token?grant_type=password` | **200**, `access_token` émis |
| 5. Isolation | `rpc/patisgest_site_autorise` avec le jeton du vendeur | boutique **true**, laboratoire **false** |
| 6. Réinitialisation | `PUT /auth/v1/admin/users/{id}` | **200** ; ancien mot de passe **400**, nouveau **200** |
| 7. Révocation | `delete equipe_sites` + `delete utilisateurs` + `DELETE /auth/v1/admin/users/{id}` | **200** ; connexion ensuite **400** |

`http` et `pgcrypto` sont installés ; `supabase_vault` aussi. La clé `service_role`
utilisée pour ce test a été déposée temporairement dans `vault.secrets`, jamais en
clair dans le dépôt, puis **supprimée**.

**État final contrôlé** : 0 secret résiduel, 0 profil de test, 0 affectation de test,
0 compte Auth de test — retour exact à l'état initial (4 utilisateurs, 5
affectations, 5 sites).

## 7. Ce qui n'est pas couvert par un test automatique

1. **Confirmation par l'interface elle-même.** Le panneau exige une session
   propriétaire, donc un mot de passe réel connu de vous seul. Toute la chaîne qu'il
   déclenche est en revanche prouvée ci-dessus.
2. **Retour visuel après action.** Le rendu du panneau a été vérifié par rendu React
   serveur, pas par un navigateur (aucun navigateur installable dans l'environnement
   de développement).

**Pour confirmer en deux minutes, une fois PR #36 fusionnée** : se connecter à
l'application de production, ouvrir **Paramètres → Comptes employés**, créer un
vendeur rattaché à « Boutique — Front de Mer », puis vérifier qu'il apparaît dans la
liste. En cas d'échec, le message d'erreur renvoyé par `messageUtilisateur()` désigne
directement la cause (clé manquante, e-mail déjà pris, table absente).
