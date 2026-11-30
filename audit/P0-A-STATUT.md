# P0-A — Statut d'exécution (vague 1 du plan de reprise)

Ce fichier est la référence citée par l'en-tête de
`patisgest-app/supabase/59-correctifs-audit-forensique.sql`. Il tient le compte
exact de ce qui est **corrigé et prouvé**, de ce qui est **volontairement
reporté**, et de la façon de le vérifier.

Règle de travail de la vague P0-A : aucun correctif n'est déclaré fait sans un
test qui échoue quand on le retire. Les tests PGlite rejouent la chaîne
`01 → 59` complète : ils ne simulent pas le schéma.

## 1. Fait, avec test qui mord

| Constat | Correctif | Preuve |
| --- | --- | --- |
| Lecture directe des coûts/recettes/clôtures par le vendeur (`parametres_couts`, `historique_prix`, `bons_commande`, `recette_versions`, `clotures`, `z_imports`) | Politiques `RESTRICTIVE … using (patisgest_mon_role() <> 'vendeur')` ; les vues `vendeur_*` restent le seul chemin et `ventes` reste lisible (écran Caisse) | `tests/correctifs-59.test.mjs` — « un vendeur ne lit plus les coûts… » |
| `avoirs` absent de `labo_sans_finance` (montants `pu_ht`/`total_ht`/`total_ttc` lisibles par le labo) | Politique restrictive `labo_sans_finance_avoirs` | idem — « un labo ne lit plus les montants des avoirs » |
| Un UPDATE du labo sur `articles` remettait `pv_ht`/`tva` à 0 | Trigger réécrit : UPDATE conserve `old.pv_ht`/`old.tva`, INSERT part à 0 | idem — « le seuil passe par la RPC, le prix de vente ne bouge jamais » |
| **Écriture du seuil d'alerte cassée** (découverte pendant P0-A) : `labo_sans_finance` est une politique SELECT restrictive, donc l'UPDATE direct du labo touchait **0 ligne sans erreur** ; l'écran annonçait « Seuil d'alerte enregistré » sans rien écrire | RPC `patisgest_maj_seuil_article(uuid, numeric)` : vérifie rôle (`proprietaire`/`labo`) et tenant, n'écrit **que** `seuil` ; `actions-stock.ts` l'appelle | idem — 3 assertions (UPDATE direct à 0 ligne, RPC effective, refus vendeur) |
| Vendeur/labo écrivant une vente ou un avoir sur un site hors de son `equipe_sites` | `patisgest_site_ecriture_autorisee(uuid)` + triggers `trg_ventes_site_autorise` / `trg_avoirs_site_autorise` (aucune deuxième copie de la logique métier) | idem — « la garde multi-sites refuse un site non affecté » |
| `notifications_patron` : `auteur_id` usurpable, alerte insérable déjà « approuvée », `delete` accordé à `authenticated` | `revoke delete` + `WITH CHECK` (`auteur_id = auth.uid()`, `traite_statut = 'en_attente'`, champs de traitement nuls) | idem — « refuse l'usurpation d'auteur et la pré-approbation » |
| `recettes_libres.photo_url` acceptait `https://…`, `data:image/svg+xml…` | Contrainte `recettes_libres_photo_url_check` (chemins `/recettes/…`, `/appearance/…` ou `data:image/(jpeg|png|webp)` ≤ 220 000 caractères), posée `NOT VALID` puis validée sous handler | idem — « photo_url refuse une URL externe ou un SVG » |
| `LOT-01` et `lot-01` doublaient le stock | Index unique `lots_reception_unique_ci` sur `(client_id, article_id, site_id, lower(btrim(numero)))`, partiel hors `TR-%`, avec pré-contrôle des doublons existants | idem — « “LOT-01” et “lot-01” ne peuvent plus doubler le stock » |
| `search_path` mutable sur les helpers de rôle | `set search_path = ''` sur `patisgest_mon_client()` / `patisgest_mon_role()` | exécution de la chaîne : toute référence non qualifiée casserait la suite |
| Version de schéma retardée (constante 37 pour 58 fichiers) | `VERSION_SCHEMA_REQUISE = 59`, sondes et workflows alignés ; `/api/health/stack` compare désormais à la constante au lieu d'un `>= 57` codé en dur | `tests/schema-version-db.test.mjs` (relatif à la constante), `tests/correctifs-59.test.mjs` |
| En-tête `x-forwarded-for` utilisé tel quel comme clé de plafond (usurpable) | `src/lib/client-ip.ts` : confiance explicite (plateforme Vercel, proxy déclaré via `PATISGEST_TRUST_XFF=1`, sinon bac commun), validation stricte IPv4/IPv6 ; `rate-limit.ts` et `vitrine-anti-abus.ts` convergent | `tests/client-ip.test.mjs`, `tests/vitrine-anti-abus.test.mjs` |
| Aucun `global-error.tsx` : échec du layout racine = page blanche | `src/app/global-error.tsx` (client, `<html>`/`<body>` propres, styles en ligne, aucun détail technique, reprise + reconnexion) | `tests/global-error.test.mjs` |

Vérification :

```bash
cd patisgest-app
npm test                      # 965 tests, 0 échec
node scripts/construire-chaine-sql.mjs --check
npx tsc --noEmit && npx eslint .
```

## 2. Reporté à P0-B / P0-C, avec la raison

Ces points touchaient P0-A mais exigent un remplacement complet de fonction
métier ; les corriger à moitié créerait deux sources de vérité.

- **`creer_of`** : la version rejouée ignore le payload client (retour anticipé).
  Réécriture en P0-B avec la signature 5 args unique.
- **`enregistrer_avoir_article`, restauration (`33-…`), export PII (`42-…`)** :
  même raison. La garde multi-sites est assurée par trigger en attendant.
- **`recettes_libres` lisible par le labo** : l'écran atelier en a besoin ; son
  expurgation des prix passera par une vue dédiée (P1), pas par un blocage qui
  casserait l'atelier.
- **CSP (`next.config.ts`)** : une politique mal calibrée casse silencieusement
  Supabase, les polices et le service worker. Elle sera posée en P0-C avec un
  test de fumée HTTP qui vérifie les en-têtes servis, pas seulement la config.
- **Vitrine anonyme (`27-commandes-vitrine.sql`)** : plafonds et abus à revoir
  avec P0-C, une fois `extractClientIpFromHeaders` déployé et observé.
- **`auth.ts`** : le repli « RPC d'essai en échec ⇒ non verrouillé » est assumé
  et documenté dans le code (une panne de base ne doit pas arrêter un atelier) ;
  il reste à décider en P0-C si l'abonnement doit, lui, échouer fermé.
- **`.env.example` à la racine** au lieu de `patisgest-app/` : déplacement à
  faire avec la revue des secrets (P0-C), pour ne pas casser les scripts de
  déploiement qui le lisent à cet emplacement.

## 3. Points de vigilance pour la revue

1. `59-…sql` est **idempotente** (toute la migration est rejouable) : les
   politiques sont recréées, la contrainte `photo_url` est supprimée avant
   d'être reposée, l'index est `IF NOT EXISTS`.
2. La migration **échoue** volontairement si des doublons de lots existent
   (casse/espaces confondus) : il faut nettoyer les données avant de la passer
   en production. C'est un choix explicite : un index unique silencieusement
   absent est pire qu'un déploiement refusé.
3. `notifications_patron` exige maintenant `auteur_id = auth.uid()` : une
   insertion faite avec la clé `service_role` continue de fonctionner (contourne
   la RLS), mais une insertion anonyme est refusée.
4. Le sha256 du fichier est enregistré dans `migrations/repetition.json` ;
   **toute** retouche du `.sql` impose de le recalculer, sinon
   `tests/migrations-repetition.test.mjs` échoue (c'est voulu).
