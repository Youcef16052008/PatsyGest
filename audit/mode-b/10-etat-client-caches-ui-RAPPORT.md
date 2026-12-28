# MODE B — Rapport Tranche 10/20 : État Client, Hydratation, Caches & Cohérence UI↔Serveur

> **Périmètre** : `audit/mode-a/10-etat-client-caches-ui.md`. **Exécution réelle** : `npm test` → 1507/0/8 ; pas de navigateur (hydratation non exécutée).

## 1. Synthèse exécutive
- **Maturité** : élevée — les props serveur→client ne transportent **aucune donnée financière** ; le cache suite-pro est invalidé par **clé d'identité React** ; le verdict d'accès équipe arrive du serveur.
- **Verdict** : `Prêt pour la production (ce périmètre)`.
- **Top risque** : invalidation serveur (`revalidatePath`) exhaustivité — vérifiée par échantillon seulement.

## 2. Modèle réel, invariants & réfutations
**Invariants** : (I1) `SuiteProProvider` est monté avec `key={clientId:authUserId:role}` (`(app)/layout.tsx:134`) → tout changement d'identité **démonte/remonte** l'arbre de cache (logout, switch, changement de rôle) — pas de résidu possible ; (I2) ce qui traverse vers le client : bundle de licence signé (TrialGuardClient), `identity`, `role`, verdict d'accès (StaffAccessGuard), navigation filtrée par **booléens** `canAccessModule`/`canReadCosts` (`layout.tsx:100`) — jamais les coûts eux-mêmes ; (I3) `revalidatePath` appelé après mutation (`actions-rejoindre.ts:44` observé).

**Réfutations avec preuve** :
- **S10-F001 (fuite `canReadCosts`/coûts dans le bundle)** : RÉFUTÉE — `canReadCosts` ne sert qu'à filtrer la navigation (`layout.tsx:100`) ; aucun montant ne franchit la frontière RSC dans le layout ; les coûts confidentiels restent servis par pages RSC conditionnées au rôle (RLS `17` côté base).
- **S10-F003 (cache résiduel entre comptes)** : RÉFUTÉE — la clé d'identité (I1) garantit le reset ; `suite-pro-cache.ts` n'a même pas besoin de `clear()`.

## 3. Constats

### S10-F009 — Invalidation `revalidatePath` vérifiée par échantillon seulement
- **Sévérité :** Basse · **Statut :** RISQUE-POTENTIEL · **Confiance :** Moyenne · **Catégorie :** Cohérence
- **Preuve** : présence vérifiée dans les actions lues (`actions-rejoindre.ts:44`, actions caisse en MODE A) ; balayage exhaustif non fait.
- **Impact** : un `revalidatePath` manquant = stock/caisse fantôme après action → double saisie par l'utilisateur pressé.
- **Correctif** : lint « toute action mutante termine par revalidatePath approprié » + e2e « après écriture, l'UI reflète le serveur » (les specs caisse/stock existants comparent-ils à la base ? à vérifier en P2).

### S10-F004 — Hydratation dates : `dz-date.ts` canonique, dérive possible dans les composants
- **Sévérité :** Basse · **Statut :** RISQUE-POTENTIEL · **Confiance :** Basse · **Catégorie :** Fiabilité/Hydratation
- **Preuve** : le helper existe et documente le contrat ; les 23 sites `toISOString().slice(0,10)` (S08-F001) sont le pool de suspects pour un mismatch SSR/CSR près de minuit.
- **Correctif** : même sweep que S08-F001 (un seul chantier).

**Zones saines** : casts `as unknown as` de layout.tsx:134 = cast du bundle de licence **signé** (déjà vérifié cryptographiquement client, T01) — pas d'opacité dangereuse ; localStorage limité à `estimationDraft`/`session.v1` + outbox (T11).

## 4. Angles morts de tests
**Sans test** : rollback UI optimiste sur échec serveur (useOptimistic — aucun test) ; e2e « UI == base après action » systématique.
**Faibles** : les e2e caisse/stock comparent probablement l'UI à elle-même — vérifier qu'au moins un spec asserte depuis la base.

## 5. Plan de tests ciblé
| Type | Entrée | Attendu |
|---|---|---|
| E2E | écriture → rechargement → comparaison DB | valeurs identiques |
| E2E | action serveur échouée après optimiste | UI restaurée + message |
| Unitaire | `dateMetier` SSR vs CSR à 23:30 UTC | même jour |

## 6. Plan d'action priorisé
- **P2** : sweep dates (partagé S08-F001) ; lint revalidatePath ; e2e de cohérence DB↔UI.
- **P3** : normaliser l'affichage des dates via `dz-date`.

## 7. Verdict & Passe 2
**`Prêt pour la production (ce périmètre)`** — l'architecture de props est propre (identité/verdict/licence seulement), l'invalidation par clé d'identité est robuste.
**Bilan Passe 2** : réfutation nette de S10-F001 et S10-F003 (les deux hypothèses Haute du MODE A) ; ajout S10-F009 (revalidate exhaustivité) ; le cast layout.tsx:134 réinterprété (licence signée, pas de coût).
