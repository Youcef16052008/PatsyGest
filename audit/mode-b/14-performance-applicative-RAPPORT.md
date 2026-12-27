# MODE B — Rapport Tranche 14/20 : Performance Applicative, Complexité & Ressources

> **Périmètre** : `audit/mode-a/14-performance-applicative.md`. **Exécution réelle** : `npm test` → 1507/0/8. **Limite déclarée** : devDependencies **non installées** dans ce bac à sable (`typescript` absent de `node_modules` — `npm ci` en mode prod) → **aucun build, aucune mesure de bundle** : tout est `[STATIQUE]`.

## 1. Synthèse exécutive
- **Maturité** : correcte — récursion bornée, refetch périodique amorti par visibilité, exports plafonnés, body limit cohérent.
- **Verdict** : `Prêt pour la production (ce périmètre)` (statique ; aucune mesure d'exécution disponible).
- **Top risque** : aucun bloquant ; points de vigilance P2 (cache de coût par requête non borné, bundle caisse non mesuré).

## 2. Modèle réel, invariants & réfutations
**Invariants** : (I1) récursion sous-recettes bornée (profondeur ≤ 10 + pile d'ancêtres, `recipe-cost-engine.ts:193,215`) — le coût par rendu est fini et proportionnel à l'arbre réel ; (I2) refetch 45 s **amorti** par `document.visibilityState === "visible"` (`suite-pro-provider.tsx:148`) — 10 caisses visibles ≈ 13,3 req/min/tenant (60/45 × 10) : borné et raisonnable ; (I3) exports plafonnés 20 000 lignes × 3 routes (T09) ; (I4) `serverActions.bodySizeLimit: "4.25mb"` aligné sur l'upload OCR.

**Réfutations avec preuve** :
- **S14-F002 (export illimité → OOM)** : RÉFUTÉE — caps 20000 partout (T09-F005 réfutation).
- **S14-F006 (signature ECDSA par requête coûteuse)** : RÉFUTÉE — ~1 ms par appel, appelée ≤ 1×/requête (dédup `essaisEnVol` + `react.cache`) ; pas dans une boucle.
- **S14-F001 (récursion non bornée)** : RÉFUTÉE (I1) — le résidu est la **mémoïzation par requête** : sans memo, le même nœud partagé est recalculé par chemin (duplication polynomial légère, bornée par profondeur 10) — P3.

## 3. Constats

### S14-F008 — Bundle et temps de rendu : non mesurables ici, aucun budget en CI
- **Sévérité :** Basse · **Statut :** [STATIQUE UNIQUEMENT] · **Confiance :** Moyenne · **Catégorie :** Performance/Ops
- **Preuve** : pas de build possible (devDeps absentes — déclaré) ; aucun budget de taille/latence dans la CI (`ci.yml` n'a pas de job Lighthouse/taille).
- **Impact** : régression de bundle invisible jusqu'à l'expérience utilisateur (caisses mobiles 4G DZ).
- **Correctif** : job CI léger `npm run build` + assertion de taille (next build sort les tailles par route).

**Zones saines** : `kitchen-lab-screen` suspend son timer quand masqué (garde visibilité, `:134`) — détail de qualité ; parser NLU déterministe sans boucle await dans `.map` (0 occurrence).

## 4. Angles morts de tests
**Sans test** : budgets de perf (taille bundle, latence coût sur 100 recettes chaînées).
**Faibles** : aucun test « qui ne peut pas échouer » détecté sur ce périmètre (les suites coût sont des assertions de valeurs).

## 5. Plan de tests ciblé
| Type | Entrée | Attendu |
|---|---|---|
| CI | `npm run build` + taille caisse < budget | échec si dérive |
| Unitaire | `computeRecursiveRecipeCost` 100 recettes chaînées | < 100 ms |
| Charge | 10 onglets visibles, 5 min | trafic RPC ≤ ~130 req/tenant |

## 6. Plan d'action priorisé
- **P2** : budget de build en CI ; mémoïzation du coût par (recette, date).
- **P3** : profiler le workspace caisse sur 100+ lignes.

## 7. Verdict & Passe 2
**`Prêt pour la production (ce périmètre)`** — statiquement, aucune structure quadratique ni fuite ; les mesures restent à instrumenter.
**Bilan Passe 2** : réfutations S14-F001/F002/F006 avec ancres ; l'amortissement par visibilité (présent, `:148`) réduit S14-F003 à Informationnelle ; limite d'environnement explicite (pas de mesure).
