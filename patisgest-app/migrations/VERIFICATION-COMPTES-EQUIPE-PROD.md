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

## 6. Ce qui reste non vérifié, et pourquoi

1. **`auth.admin.createUser` en conditions réelles.** L'appel exige la clé
   `service_role`, que ce connecteur ne peut pas lire ; aucun test ne peut être fait
   sans créer un vrai compte Auth. La voie a été validée indirectement : clé présente
   sur Vercel (cible production), `disable_signup = true`, `email_confirm` géré,
   aucune règle de mot de passe contradictoire.
2. **Confirmation par l'interface elle-même.** Le panneau exige une session
   propriétaire, donc un mot de passe réel. Créer un compte de test dans la base de
   production n'a pas été jugé acceptable.

**Pour lever le doute en deux minutes, une fois PR #36 fusionnée** : se connecter à
l'application de production, ouvrir **Paramètres → Comptes employés**, créer un
vendeur rattaché à « Boutique — Front de Mer », puis vérifier qu'il apparaît dans la
liste. En cas d'échec, le message d'erreur renvoyé par `messageUtilisateur()` désigne
directement la cause (clé manquante, e-mail déjà pris, table absente).
