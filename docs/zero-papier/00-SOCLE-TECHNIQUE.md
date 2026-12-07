# Dossier Zero-Papier DZ — socle technique (v66)

**Branche** : `arena/aa310e85-patsygest` · **Commit de référence** : `a77de68`
**Date** : 2026-12-05 · **Schéma** : `app_schema_version = 66`

Ce dossier décrit l'état **réellement en base** après application de la migration 66 en
production. Chaque affirmation cite le fichier qui la porte. Là où le comportement dépend
d'une décision qui n'appartient pas au code (déploiement, recette terrain), c'est dit.

> **Ce dossier ne remplace pas** `docs/guides/GUIDE-PILOTE.md` (recette navigateur clic par
> clic) ni `audit/RAPPORT-PILOTE-66.md` (journal d'application des migrations). Il explique
> **comment fonctionne** le socle, pour pouvoir l'exploiter et le dépanner.

## Organisation du dossier

| Fichier | À qui il s'adresse | Ce qu'il répond |
|---|---|---|
| [`INDEX-ZERO-PAPIER.md`](INDEX-ZERO-PAPIER.md) | tout le monde | carte du dossier, ordre de lecture, sources de vérité |
| [`GUIDE-EXPLOITATION-CAISSE.md`](guides/GUIDE-EXPLOITATION-CAISSE.md) | propriétaire, vendeur | ouvrir, encaisser, rendre un avoir, clôturer |
| [`GUIDE-ADMINISTRATION-DZ.md`](guides/GUIDE-ADMINISTRATION-DZ.md) | propriétaire, technicien | migrations, sauvegarde, santé, incidents |
| [`NOTE-SCHEMA-V66.md`](rapports/NOTE-SCHEMA-V66.md) | développeur, auditeur | ce que la 66 apporte, table par table |
| [`NOTE-LIMITES-CONNUES.md`](rapports/NOTE-LIMITES-CONNUES.md) | décideur, auditeur | ce qui n'est pas couvert, et pourquoi |

## Les trois règles qui gouvernent tout le reste

1. **La base est la seule source de vérité des montants.** Un montant « attendu » envoyé par
   un navigateur n'est jamais utilisé ; il est recalculé côté serveur
   (`supabase/66-durcissement-zero-papier-dz.sql`, `valider_tiroir_jour`). Même logique pour
   le montant d'un avoir : il est figé par `enregistrer_avoir_article` et renvoyé à l'écran
   (`src/lib/actions-caisse.ts`, champ `AvoirState.totalTtc`).
2. **Chaque écart de caisse doit rester justifiable.** Un avoir ne supprime pas la vente, il
   la corrige ; une clôture est versionnée en révisions successives, jamais écrasée.
3. **Ce qui n'est pas stocké ne peut pas être déduit.** La base ne mémorise pas le moyen de
   remboursement d'un avoir : seuls les avoirs d'une vente en espèces sortent du tiroir. Cette
   limite est affichée à l'écran, pas masquée (`src/components/avoir-form.tsx`).

## État vérifié le 2026-12-05

| Contrôle | Valeur | Source |
|---|---|---|
| Version de schéma (prod) | 66 | requête directe `app_schema_version` |
| Tables / fonctions `public` | 68 / 142 | `information_schema` / `pg_proc` |
| Données métier | 3 clients, 14 ventes, 50 articles, 7 sites | comptages directs |
| Colonnes POS (`ventes`) | 4/4 (`remise_da`, `emballage_da`, `emballage_libelle`, `paiements_detail`) | `information_schema.columns` |
| Colonnes fiscales (`clients`) | 6/6 (`rc`, `nif`, `nis`, `ai`, `regime_fiscal`, `profil_metier_json`) | idem |
| `clotures.shift_label` | présente, contrainte `journee\|matin\|soir\|ramadan_nuit` | idem |
| `charges_factures` | présente, 4 policies | `pg_policies` |
| Tests | 1077 tests, 1071 pass, 0 fail | `npm test` |
| Build statique | `tsc --noEmit` 0 · `eslint .` 0 | exécuté |

## Ce qui reste à faire, et qui ne dépend pas du code

- ~~**Déployer l'application.**~~ **Fait le 2026-12-06.** La PR #48 est fusionnée dans `main`
  (`1bc9a83`) et le déploiement de production `dpl_EXTW2u9EoWdZnQQaNfPCabVRpAQc` est **READY /
  PROMOTED** sur ce commit, en 47 s. Les écrans corrigés (avoirs ouverts au vendeur, montant
  d'avoir renvoyé par la base, dialogues internes) sont **en ligne**. Reste la recette terrain.
- **Recetter sur le terrain** avec la vraie imprimante et la vraie tablette : le code ne peut
  pas prouver qu'un ticket sort lisiblement.
