# Index du dossier Zero-Papier DZ

**Version de schéma de référence : 66** · commit `a77de68` · 2026-12-05

## Par où commencer

| Je suis… | Je lis | Pourquoi |
|---|---|---|
| **Pâtissier propriétaire** | [`guides/GUIDE-EXPLOITATION-CAISSE.md`](guides/GUIDE-EXPLOITATION-CAISSE.md) puis [`rapports/NOTE-LIMITES-CONNUES.md`](rapports/NOTE-LIMITES-CONNUES.md) | savoir ce que je peux faire au comptoir, et ce que le logiciel ne fait pas encore |
| **Vendeur / caissier** | la partie « Vendeur » du guide d'exploitation | je n'ai pas accès aux montants attendus : voici ce que j'ai le droit de faire |
| **Technicien qui installe** | [`guides/GUIDE-ADMINISTRATION-DZ.md`](guides/GUIDE-ADMINISTRATION-DZ.md) | migrations, sauvegarde, sonde de santé, retour arrière |
| **Développeur / auditeur** | [`00-SOCLE-TECHNIQUE.md`](00-SOCLE-TECHNIQUE.md) puis [`rapports/NOTE-SCHEMA-V66.md`](rapports/NOTE-SCHEMA-V66.md) | contrat exact des tables et RPC, avec les fichiers qui les portent |

## Les quatre documents

1. **[`00-SOCLE-TECHNIQUE.md`](00-SOCLE-TECHNIQUE.md)** — les trois règles de conception, l'état
   vérifié, et ce qui reste à faire hors code.
2. **[`guides/GUIDE-EXPLOITATION-CAISSE.md`](guides/GUIDE-EXPLOITATION-CAISSE.md)** — le
   quotidien : ouvrir le tiroir, vendre, rendre un avoir, clôturer, lire un écart.
3. **[`guides/GUIDE-ADMINISTRATION-DZ.md`](guides/GUIDE-ADMINISTRATION-DZ.md)** — l'installation
   et la maintenance : ordre des migrations, sauvegarde/restauration, sonde protégée,
   procédure de retour arrière, incidents fréquents.
4. **[`rapports/NOTE-SCHEMA-V66.md`](rapports/NOTE-SCHEMA-V66.md)** et
   **[`rapports/NOTE-LIMITES-CONNUES.md`](rapports/NOTE-LIMITES-CONNUES.md)** — la référence
   froide : ce que la 66 ajoute colonne par colonne, et ce qu'elle ne prétend pas résoudre.

## Sources de vérité (ne pas dupliquer, citer)

Le dossier décrit ; il ne recopie pas le code. En cas de doute, ces fichiers gagnent toujours :

| Sujet | Fichier |
|---|---|
| Version attendue par l'application | `patisgest-app/src/lib/schema-version.ts` |
| Chaîne SQL publiée et empreintes par fichier | `audit/sql/chain-01-58.meta.json` |
| Chaîne SQL assemblée (audit) | `audit/sql/chain-01-58.sql` + 12 fragments |
| Contrat de la migration 66 | `patisgest-app/supabase/66-durcissement-zero-papier-dz.sql` |
| Rattrapage de la 64 absente | `patisgest-app/supabase/67-charges-factures-rattrapage.sql` |
| Droits et permissions applicatives | `patisgest-app/src/lib/permissions.ts` |
| Journal d'application en production | `audit/RAPPORT-PILOTE-66.md` |
| Recette navigateur clic par clic | `docs/guides/GUIDE-PILOTE.md` |

## Conventions de ce dossier

- Les montants sont en **dinars algériens (DA)**, stockés en `numeric` et jamais en centimes :
  le formatage (`dinars()`, `monnaie`, `monnaieCompacte`) vit dans `src/lib/workspace-data.ts` ;
  `src/lib/whatsapp.ts` en a sa propre variante pour les messages.
- Les dates métier sont celles d'**Africa/Algiers** (UTC+1 toute l'année, pas d'heure d'été),
  ce qui compte pour le découpage matin / soir / nuit.
- Un « créneau » vaut `matin` (< 12 h), `soir` (< 20 h) ou `ramadan_nuit` (≥ 20 h), déduit de
  **l'heure réelle de validation**, pas de l'heure de saisie prévue.
- Toute phrase qui commence par **« Limite : »** décrit un manque assumé, vérifié, et renvoyé à
  une décision future — pas une promesse.
