# Rapport — validation de la migration 66 sur le pilote

**Projet** : `gmmjrzyhvihxvaqvuoxy` (« PatsyGest Test », eu-west-1)
**Date** : 2026-12-05
**Révision rejouée** : `fc0efb7` (branche `arena/aa310e85-patsygest`)

## 1. Pourquoi ce rejeu

La production `evepzygucfxarpdnflzv` est en `app_schema_version = 65` alors que la
migration 64 n'a jamais été jouée : son historique saute de la 63 à la 65 et
`charges_factures` n'existait pas. La 66 échouait donc en bloc, et le
durcissement caisse / avoirs ne pouvait pas être installé.

Le pilote ne pouvait pas recevoir la 66 directement : il était lui-même en
**v60** (historique réduit à deux entrées, 59 et 60) tout en portant des objets
d'une génération plus récente, dont des colonnes de la 66 (`clients.rc/nif/nis`).
Un `apply_migration` 61→66 fichier par fichier était donc impossible : la 61 a
bien été appliquée (v61), mais la 62 dépendait d'un socle absent (`sig_*`,
`pointages_avances`, `crm_*`, `alertes_vitrine`, `bons_transfert_signes`,
`offline_operations`).

## 2. Procédure réellement exécutée

Reprise de celle documentée dans `audit/RAPPORT-VAGUE6-PRODUCTION.md` §4,
avec trois garde-fous ajoutés :

| Étape | Détail |
|---|---|
| 1 | `_rejouer_chaine_pilote(ref, md5)` assemblée par `extensions.http_get` depuis `raw.githubusercontent.com`, fragments `part-01..12.sql` |
| 2 | **Empreinte vérifiée avant toute destruction** : MD5 `631b5f9c3d0b0d41070933d65fa8c54f` (704 920 octets, 66 fichiers) ; tout écart lève et n'écrit rien |
| 3 | `drop schema public cascade` puis rejeu intégral, `search_path` rétabli localement |
| 4 | Restauration de `public.rls_auto_enable()` (fournie par Supabase, détruite par le `drop`, absente de la chaîne) et de son garde d'ACL |

Script versionné : `patisgest-app/scripts/rejouer-chaine-pilote.sql`.

### Deux pièges corrigés en cours de route

- `md5(v_chaine::bytea)` échoue en `22P02` : PostgreSQL applique la syntaxe
  d'entrée `bytea` au texte. `md5(text)` est équivalent ici, la base étant en
  UTF-8.
- `execute` hérite du `search_path = ''` de la fonction : les `create table`
  non qualifiés de la chaîne échouaient en `3F000`.

Trois tentatives ont échoué **en transaction** (`rls_auto_enable` manquante) ;
le pilote est resté intact à chaque fois, vérifié après coup (v61, 48 tables,
0 client, 0 article). Aucune donnée n'a été perdue : le projet était vide.

## 3. Résultat

```
{"ok": true, "ref": "fc0efb7", "md5": "631b5f9c3d0b0d41070933d65fa8c54f",
 "version": 66, "tables": 65, "fonctions": 113, "bootstrap": true}
```

Contrôles de structure :

| Objet | État |
|---|---|
| `app_schema_version` | 66 |
| `charges_factures` | présente, 4 policies |
| `clotures.shift_label` | présente |
| `ventes.remise_da / emballage_da / emballage_libelle / paiements_detail` | 4/4 |
| `clients.rc / nif / nis / ai / regime_fiscal / profil_metier_json` | 6/6 |
| `vendre_panier` 8 args | présente (1 923 caractères de corps) |
| `vendre_panier` 4 args | relais de 55 caractères |
| `_vendre_panier_coeur` | présente, accepte `mobile` |
| `enregistrer_ajustement_inventaire`, `enregistrer_paiement_dette_grossiste` | présentes |
| `valider_tiroir_jour` | calcule **et écrit** `v_shift` |
| `saisir_cloture` | patchée, porte `shift_label` |
| `patisgest_restaurer_sauvegarde_interne` | filtre `v_presentes` / `to_regclass` |

## 4. Preuves fonctionnelles

Exécutées dans des transactions **annulées** (`rollback`), sur un tenant
jetable : rien n'a persisté.

### `valider_tiroir_jour`

```json
{"conforme": true, "shift_ecrit": "matin", "shift_attendu": "matin",
 "caisse_bilan_renvoye": true, "attendu_recalcule_serveur": true}
```

### `saisir_cloture` (second chemin de clôture)

```json
{"conforme": true, "shift_ecrit": "matin", "shift_attendu": "matin"}
```

### `vendre_panier` 8 arguments

Panier : 2 × 10 DA, remise 5 DA, emballage 15 DA « Boite 2 parts »,
paiement mixte 20 espèces + 20 mobile.

```json
{"mode": "mobile", "remise_da": 5, "total_ttc": 30,
 "emballage_da": 15, "emballage_libelle": "Boite 2 parts",
 "paiements_detail": [{"mode": "especes", "amountDa": 20},
                      {"mode": "mobile", "amountDa": 20}]}
```

`total_ttc = 20 + 15 − 5 = 30` : la remise et l'emballage entrent bien dans le
total, et les deux modes de paiement sont persistés.

## 5. Ce que cela ne couvre pas

- Le pilote est **vide** : aucun parcours utilisateur réel (pas de vente
  historique, pas de clôture existante à réviser).
- La 66 n'est **pas** appliquée en production ; `app_schema_version` y reste
  à 65. Seule `charges_factures` y a été créée, en préparation.
- Les tests PGlite de la suite (`npm test`) restent la référence de
  non-régression ; ce rejeu valide l'exécution réelle côté PostgreSQL Supabase.
