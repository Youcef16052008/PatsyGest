# MODE B — Rapport Tranche 08/20 : Modèle de Données, Contraintes, Fuseaux Horaires & Intégrité Référentielle

> **Périmètre** : `audit/mode-a/08-modele-donnees-constraints-tz.md`. **Exécution réelle** : `npm test` → 1507/0/8 (dont `auth-session.test.mjs`) ; `npm run build:chain -- --check` → exit 0 ; Docker absent (pas d'exécution SQL).

## 1. Synthèse exécutive
- **Maturité** : élevée — fuseau métier canonique (`dz-date.ts`), contraintes métier en SQL (43, 62), DDL durcissement récents, `offline_operations` typée PK composite.
- **Verdict** : `Prêt après correctifs P1 listés` — le P1 n'est pas un bug de prod mais l'**enveloppe d'intégrité** : 26 migrations hors chaîne vérifiée.
- **Top risques** : 23 extractions naïves de date UTC (`toISOString().slice(0,10)`) ; `NULL` dans l'index unique des lots ; chaîne SQL 01→58 seulement.

## 2. Modèle réel, invariants & réfutations
**Invariants** : (I1) fuseau métier unique `Africa/Algiers` (UTC+1, sans DST) déclaré `dz-date.ts:2-13`, « `at time zone 'Africa/Algiers'` reste la vérité côté SQL » ; (I2) `offline_operations` : PK `(client_id, id)`, `payload/resultat jsonb`, sans contrainte de schéma (`62:84-92`) ; (I3) lots : index unique **partiel** `lots_reception_unique (client_id, article_id, site_id, numero) where ref is null or ref not like 'TR-%'` (`43:62-64`) — les miroirs de transfert exclus par design (aller-retour de marchandise) ; (I4) `numeric(16,2)` pour les montants.

**Réfutations avec preuve** :
- **S08-F002 partiel** : le predicate du 43 gère explicitement les miroirs TR-* ; le résidu NULL est déplacé au constat S08-F011 ci-dessous (colonne `numero`).

## 3. Constats

### S08-F001 — CONFIRMÉ : 23 extractions naïves de date UTC dans `src/lib`
- **Sévérité :** Moyenne · **Statut :** PROUVÉ-STATIQUE · **Confiance :** Moyenne · **Catégorie :** Données/Fuseau
- **Preuve** : `grep "toISOString().slice(0,10)" src/lib` → **23 occurrences**. Pour un utilisateur à UTC+1 (Algérie), près de minuit local (23:00–00:59 UTC), `toISOString()` renvoie le **mauvais jour métier**.
- **Impact** : clôtures/journaux/filtres « jour » potentiellement décalés d'1 jour dans la fenêtre 00:00–01:00 (Algiers) si ces sites alimentent des champs « jour métier ».
- **Correctif** : sweep guidé : remplacer par `dz-date.ts` (`dateMetier()`); prioriser les sites qui écrivent en base (les affichages cosmétiques en P3).
- **Test qui mord** : unitaire — figer `now()` à 23:30 UTC (00:30 Algiers) → `dateMetier()` = jour Algiers ; les 23 sites migrés passent.

### S08-F011 — `lots_reception_unique` : `numero` NULL → doublons possibles
- **Sévérité :** Moyenne · **Statut :** RISQUE-POTENTIEL · **Confiance :** Moyenne · **Catégorie :** Données
- **Preuve** : dans un index btree unique, `NULL ≠ NULL` : si `lots.numero` est nullable et absent à l'insertion, deux réceptions directes identiques passent (`43:62-64`).
- **Impact** : double comptage de stock sur un même lot si le numéro est omis (saisie rapide).
- **Correctif** : `numero not null` sur les réceptions directes ou index expression `coalesce(numero,'∅')`.
- **Test qui mord** : SQL — 2 inserts identiques sans numero → 2ᵉ refusé.

### S08-F003 — CONFIRMÉ (reporté T18) : chaîne d'intégrité 01→58 sur 84 migrations
Le builder (`construire-chaine-sql.mjs:3`) l'assume ; les migrations 59→84 (durcissements récents inclus) n'ont **aucun** checksum d'intégrité déployé. Traitement complet en T18-F001.

### S08-F005 — `offline_operations.payload` sans contrainte de schéma
- **Sévérité :** Basse · **Statut :** PROUVÉ-STATIQUE · **Confiance :** Haute · **Catégorie :** Données
- `jsonb` libre, `kind` non énuméré (`62:84-92`). Correctif : `check (jsonb_typeof(payload)='object')` + table de référence des `kind` valides. Test : insert `kind:'inconnu'` → refus.

**Zones saines** : contrainte `lots_qte_positive` (05:24) ; FK cascade `offline_operations → clients` (62:85) ; `63-cohesion-sauvegarde-et-liaisons` — cohérence de sauvegarde traitée à sa migration (P2 : vérifier la compatibilité de restauration des sauvegardes antérieures, lien T12/T18).

## 4. Angles morts de tests
**Sans test** : aucun test « schéma restauré == schéma migré » ; aucun test des 23 sites de dates ; `numero` NULL.
**Faibles** : `roadmap-vague4-db.test.mjs` — vérifier (CI) qu'il crée les tables 62+ (sinon les garanties récentes ne sont jamais testées).

## 5. Plan de tests ciblé
| Type | Entrée | Attendu |
|---|---|---|
| SQL (CI) | `numero` NULL ×2 | 1 refusé |
| Unitaire | `dateMetier()` à 23:30 UTC | jour Algiers |
| Garde (CI) | sweep `toISOString().slice(0,10)` dans les writers | 0 occurrence |
| Intégration | restauration d'une sauvegarde v1 sur schéma 84 | succès ou migration explicite |

## 6. Plan d'action priorisé
- **P1** : sweep dates (S08-F001) ; étendre la chaîne d'intégrité (T18) ; trancher `numero` NULL (S08-F011).
- **P2** : contrainte `kind`/payload ; test de restauration réelle en CI.
- **P3** : unifier les types « jour métier » via `dz-date`.

## 7. Verdict & Passe 2
**`Prêt après correctifs P1 listés`** — aucun défaut d'intégrité référentielle trouvé ; les risques sont le fuseau (fenêtre d'1 h), le NULL d'index et l'enveloppe d'intégrité SQL.
**Bilan Passe 2** : S08-F001 confirmé avec le comptage exact (23) et la fenêtre horaire ; S08-F002 reformulé en S08-F011 (colonne précise) ; réfutation du cas TR-* déjà géré ; ajout S08-F005 (payload libre).
