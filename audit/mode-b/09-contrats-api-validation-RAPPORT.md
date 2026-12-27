# MODE B — Rapport Tranche 09/20 : Contrats API, Validation d'Entrées & Sérialisation

> **Périmètre** : `audit/mode-a/09-contrats-api-validation.md`. **Exécution réelle** : `npm test` → 1507/0/8 (inclut `equipe-comptes-validation.test.ts`).

## 1. Synthèse exécutive
- **Maturité** : élevée — pas de zod mais des **modules de validation dédiés** (`equipe-comptes-validation.ts`, 153 l. + test), bornes explicites sur la vitrine, exports tous paginés à 20 000, restauration en deux étapes avec plafonds.
- **Verdict** : `Prêt pour la production (ce périmètre)`.
- **Top risque** : couverture de validation « à la main » inégale — il n'existe pas de garde systématique « toute action valide ses entrées ».

## 2. Modèle réel, invariants & réfutations
**Invariants** : (I1) toute écriture sensible passe par RPC SQL qui re-valide (les RPC PostgreSQL sont la dernière ligne de validation — contraintes CHECK + exceptions) ; (I2) exports plafonnés : `.range(offset, offset+limite-1)` avec plafond **20000** sur les 3 routes d'export (`export/route.ts:64-67`, `export/dgi/route.ts:110,125,140` — chaque table) ; (I3) vitrine bornée : nom 2–100, tel 6–40 chiffres, note ≤500, clé navigateur 8–64 (`commander/actions.ts:50-66`) ; (I4) restauration : 411/413 sur taille (`restaurer/route.ts:38-39,61`), modes `analyser`/`confirmer` deux temps, `validerSauvegarde` schéma (`:65`).

**Réfutations avec preuve** :
- **S09-F005 (export sans borne → OOM)** : RÉFUTÉE — cap 20000 sur toutes les voies (comptable, générique, DGI ×3 tables).
- **S09-F001 (zéro validation)** : RÉFUTÉE en tant que telle — 0 zod mais validation manuelle structurée par module dédié **testé** (`equipe-comptes-validation.test.ts` vert) + RPC SQL garde-fous. Reformulée : couverture inégale à inventorier (P2).
- **S09-F006 (licence/heartbeat non authentifiés)** : RÉFUTÉE — `licence/statut` 401 sans session (T01/T04) ; heartbeat `getSessionContext({allowLocked:true})` 401 sinon (T01).
- **S09-F009 (payload vitrine libre)** : RÉFUTÉE partiellement — bornes présentes (I3) ; le recalcul serveur des prix (T04) ferme le risque financier.

## 3. Constats

### S09-F010 — Pas de garde systématique « action exportée ⇏ validation absente »
- **Sévérité :** Basse · **Statut :** PROUVÉ-STATIQUE · **Confiance :** Moyenne · **Catégorie :** Données-API/Maintenabilité
- **Preuve** : 34 fichiers d'actions, validation manuelle au cas par cas ; un seul module de validation formel détecté (`equipe-comptes-validation`). Une action oubliée ne serait détectée ni par test ni par lint.
- **Impact** : faible (RPC SQL re-valident) mais des erreurs 500 SQL peuvent fuiter en messages bruts au lieu de messages métier.
- **Correctif** : lint/AST « chaque action d'écriture appelle un validateur ou une RPC connue » ; inventaire des coercitions `String(formData.get(...))` sans borne.

### S09-F003 — Contrat d'erreur uniforme confirmé sur échantillon
Zone saine (2 lignes) : les routes retournent `{erreur, status}` (401/403/411/413/503 vérifiés) ; les actions retournent `{erreur}` sans throw — le pattern `redirect()` hors try/catch est respecté (`actions-auth.ts:155-157` comment explicite NEXT_REDIRECT).

## 4. Angles morts de tests
**Sans test** : fuzzing d'entrées par action (types, bornes, champs surnuméraires) ; troncature `varchar(n)` (erreur 22001 → message brut ?).
**Faibles** : aucun — les tests existants visent les validateurs réels.

## 5. Plan de tests ciblé
| Type | Entrée | Attendu |
|---|---|---|
| Unitaire (fuzz léger) | `qty:-1`, `qty:1e308`, `qty:"2abc"` par action | refus propre, pas de 500 |
| Intégration CI | payload 5 Mo sur action non-upload | 413 claire |
| Intégration CI | varchar(64) avec 500 car. | message métier, pas 22001 brut |

## 6. Plan d'action priorisé
- **P2** : inventaire coercitions + lint de garde ; messages SQL → métier.
- **P3** : normaliser un petit module de validation partagé (sans zod, cohérent avec le style).

## 7. Verdict & Passe 2
**`Prêt pour la production (ce périmètre)`** — la validation est réelle et multi-couches (TS + SQL), les caps d'export et de restauration sont prouvés.
**Bilan Passe 2** : réfutations S09-F001/F005/F006/F009 avec ancres exactes ; ajout S09-F010 (garde de couverture) ; l'inventaire « 34 actions » du MODE A confirmé.
