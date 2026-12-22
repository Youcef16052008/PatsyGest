# Note — limites connues après la version 66

Ce document liste ce que le logiciel **ne fait pas encore**, avec la preuve de la limite et la
décision qui la lèverait. Il n'est pas une liste de reproches : c'est ce qui permet de répondre
« non » à un client sans se tromper.

Format : **limite → conséquence concrète → ce qu'il faudrait pour la lever**.

---

## 1. Avoirs

### 1.1 Le moyen de remboursement d'un avoir n'est pas stocké

`avoirs` contient `mode` (`remise_en_stock` / `destruction`), `qte`, `total_ttc`, le motif, mais
**pas** « rendu en espèces / carte / BaridiMob ».

- **Conséquence** : seuls les avoirs rattachés à une vente en espèces sont déduits du tiroir.
  Un avoir rendu en carte n'apparaît nulle part dans le comptage d'espèces — correct, mais
  impossible à justifier *a posteriori* si le moyen n'a pas été noté ailleurs.
- **Pour lever** : migration 68 ajoutant `avoirs.moyen_remboursement` (contrainte à quatre
  valeurs) + champ au formulaire + test de réconciliation bancaire.

**Statut** : documenté à l'écran (`avoir-form.tsx`), pas masqué.

### 1.2 Un avoir ne s'annule pas

Une fois enregistré, un avoir ne peut pas être supprimé ni corrigé, seulement remplacé par une
opération inverse (nouvelle vente ou nouvel avoir). Il n'y a pas d'écran de correction d'avoir.

- **Pour lever** : RPC `annuler_avoir(id, motif)` réservée au propriétaire, avec écriture
  d'audit et compensation de stock. Aucune demande terrain n'a été remontée à ce jour.

### 1.3 Le retour se fait ligne par ligne

Le formulaire part d'une vente et d'un article (`enregistrer_avoir_article(p_vente_id, …, p_article_id)`).
Rendre **plusieurs articles d'un même ticket** demande autant d'avoirs que d'articles.

- **Conséquence** : plusieurs lignes d'avoir pour un seul geste client. La réconciliation globale
  reste juste, mais l'historique est plus bruyant.
- **Pour lever** : RPC `enregistrer_avoir_panier(p_vente_id, jsonb lignes, mode, motif)`.

## 2. Caisse et clôture

### 2.1 Le créneau n'est pas modifiable

`shift_label` est déduit de l'heure réelle de validation (matin < 12 h, soir < 20 h,
ramadan_nuit ≥ 20 h, `Africa/Algiers`).

- **Conséquence** : une clôture rattrapée à 23 h pour un service du matin sera classée
  `ramadan_nuit`. Le créneau est **juste sur l'heure**, faux sur l'intention humaine.
- **Pour lever** : soit une saisie explicite du créneau réservée au propriétaire, soit une
  déduction basée sur l'heure de **la dernière vente** de la journée plutôt que sur l'heure de
  validation.

### 2.2 Pas de verrouillage du tiroir entre deux postes

Deux comptages simultanés sur le même `(site, date)` sont sérialisés par un verrou consultatif
(`pg_advisory_xact_lock`), donc **pas de collision de révision** — mais rien n'empêche un second
comptage volontaire le même jour : il crée une révision supplémentaire, il ne bloque pas.

### 2.3 Les sorties de tiroir ne sont pas catégorisées

Une sortie a un montant et un motif libre. Il n'y a pas de catégorie (achat urgent, avance,
dépannage, autre), donc pas d'agrégation par nature dans le bilan.

## 3. Fiscalité et documents

### 3.1 Aucune facture fiscale conforme n'est générée

Le logiciel imprime des **tickets** et conserve `rc` / `nif` / `nis` / `ai` / `regime_fiscal`,
mais ne produit pas de facture au sens fiscal (mentions légales obligatoires, numérotation
séquentielle déclarée). Le ticket reste un document commercial interne.

- **Pour lever** : revue juridique + génération d'un document numéroté séquentiel, non
  renouvelable, archivé. Hors périmètre technique seul.

### 3.2 La TVA est un paramètre, pas une déclaration

`articles.tva` existe et entre dans les totaux. Aucune déclaration (G50) n'est produite, aucun
raccordement à la plateforme fiscale n'existe, aucun taux n'est validé contre la réglementation
en vigueur.

## 4. Sauvegarde et restauration

### 4.1 Pas de dump PostgreSQL intégré

La sauvegarde applicative exporte les tables métier (44 entrées, `ORDRE_RESTAURATION`). Elle ne
couvre pas : `journal_audit` (par conception), `utilisateurs` (rattachés à `auth.users`), les
tables `equipe_*` si le module équipe est installé, ni les objets Supabase hors schéma `public`.

- **Conséquence** : une restauration applicative ne remet pas en place les comptes Auth. Il faut
  recréer les comptes puis rattacher les utilisateurs.
- **Pour lever** : procédure d'hébergeur (`pg_dump` managé) documentée comme geste d'exploitation,
  ce qu'une sauvegarde d'interface ne peut pas être.

### 4.2 Pas de test de restauration automatisé sur la base réelle

La restauration est testée en PGlite (donc sur un PostgreSQL embarqué), et la fonction vérifie
les références inter-tenant. Elle n'a **pas** été exercée sur la production : un test de
restauration réel suppose une base de recette dédiée.

## 5. Exploitation

### 5.1 La version déployée peut être en retard sur la base

Ça **a été** le cas du 2026-12-05 au 2026-12-06 : la base était en **66** alors que la
production Vercel tournait encore `main` `4223672`. Aucune incompatibilité (la 66 est additive),
mais les corrections d'écran n'étaient pas en ligne.

**État au 2026-12-06** : la PR #48 est fusionnée (`main` = `1bc9a83`) et le déploiement de
production `dpl_EXTW2u9EoWdZnQQaNfPCabVRpAQc` est READY/PROMOTED sur ce commit. Le décalage est
résorbé — mais la limite structurelle demeure : **rien n'empêche** un futur déploiement de
`main` de prendre du retard sur une base déjà migrée.
- **Garde-fou existant** : `VERSION_SCHEMA_MINIMALE = 61` refuse une base trop ancienne, mais
  **ne refuse pas** une application plus ancienne que la base. C'est assumé : un déploiement en
  retard ne doit pas éteindre une pâtisserie en pleine journée.

### 5.2 La sonde de santé ne prouve pas la version 66

`/api/health/stack` compare `postgrest.version` à **61**, la version minimale. Une base en 65
passe au vert. La sonde prouve la connectivité, pas la conformité au schéma attendu.

### 5.3 Aucun test de charge sur la base hébergée

Le banc de charge (`npm run test:bench:pglite`) tourne sur PGlite, pas sur un PostgreSQL hébergé
multi-sessions. La concurrence réelle est certifiée sur un service PostgreSQL 17 du runner CI
(`tests/concurrence-transfert-reel.test.mjs`), pas sur la production.

## 6. Ce qui ne peut pas être certifié par le code

| Sujet | Pourquoi |
|---|---|
| Lisibilité réelle du ticket | dépend de l'imprimante ESC/POS et du papier — recette matérielle |
| Comportement sur tablette 10 pouces réelle | dépend du navigateur constructeur et de la luminosité |
| Coupure réseau prolongée en boutique | dépend du routeur et du forfait de l'opérateur |
| Conformité fiscale effective | dépend de la réglementation en vigueur et d'une validation comptable |
| Restauration après sinistre | dépend de la sauvegarde de l'hébergeur, pas de l'application |

Ces sujets sont traités par `docs/guides/PROTOCOLE-QUALIFICATION-MATERIELLE.md` (matériel) et
laissés explicitement ouverts ici.

---

## Décisions attendues

| # | Sujet | Décideur | Effet |
|---|---|---|---|
| 1 | Ajouter `avoirs.moyen_remboursement` (migration 68) | propriétaire | réconciliation carte/espèces complète |
| 2 | Créneau modifiable par le propriétaire | propriétaire | fin de la classification « à l'heure de validation » |
| 3 | Facture fiscale conforme | propriétaire + comptable | périmètre juridique, pas technique |
| 4 | Fusionner la PR #48 et redéployer | propriétaire | les écrans corrigés passent en ligne |
