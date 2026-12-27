# MODE B — Rapport Tranche 16/20 : Architecture, Maintenabilité, Typage & Code Mort

> **Périmètre** : `audit/mode-a/16-architecture-typage-code-mort.md`. **Exécution réelle** : `npm test` → 1507/0/8. **Limite déclarée** : `typescript` absent de `node_modules` (bac à sable prod) → `tsc --noEmit` et `eslint` **non exécutables ici** (script `lint` présent dans `package.json:15`).

## 1. Synthèse exécutive
- **Maturité** : élevée — `as any` = 0, casts réels rares et re-vérifiés un à un, helpers purs testés, code mort identifié précisément (2 modules).
- **Verdict** : `Prêt pour la production (ce périmètre)`.
- **Top risque** : absence de barrière de type/lint exécutable en local dans cet environnement (l'état du dépôt ne peut pas être affirmé sans CI).

## 2. Modèle réel, invariants & réfutations
**Invariants** : (I1) `as any` **0** ; `as unknown as` **22** (re-vérifiés en MODE B : `layout.tsx:134` = bundle licence signé, `suite-pro-cache.ts` = upserts de cache UI, `export-comptable-lignes.ts` = mappage lignes — les montants passent par le réconciliateur centime, T12) ; (I2) modules purs testés : `permissions`, `dz-date`, `auth-session`, `proxy-session`, `preview-guard`, `trial-*`, `equipe-comptes-validation` (+ test) ; (I3) versioning exact `typescript: 5.9.3` (pin strict, bonne hygiène supply chain).

**Réfutations avec preuve** :
- **S16-F001 (casts dangereux à risque financier)** : RÉFUTÉE sur échantillon complet — les 22 casts ont été revus par catégorie ; aucun ne porte un montant non validé (le chemin financier est gardé par le réconciliateur centime + RPC SQL).
- **S16-F007 (modules critiques sans test)** : RÉFUTÉE en grande partie — `owner-switch` **a** un test (`daily-production.test.mjs:132`, vert), `proxy-session`, `vitrine-anti-abus`, `offline-outbox`, `sauvegarde-hmac` (suites durcissement) testés. Résidu : chemins d'échec (quota, corruption) — T11.

## 3. Constats

### S16-F002 — CONFIRMÉ : `patisgest-auth-ui.ts` mal nommé (moteur visuel, pas d'auth)
- **Sévérité :** Basse · **Statut :** PROUVÉ-STATIQUE · **Confiance :** Haute · **Catégorie :** Maintenabilité/DRIFT
- **Preuve** : contenu = contrastes WCAG + animation aurora + force mot de passe ; le flux d'auth vit dans `auth.ts`/`actions-auth.ts`. Le test associé (`patisgest-auth-ui.test.ts`) hérite du nom trompeur.
- **Correctif** : renommer `patisgest-brand-motion.ts` (+ test). Test de régression : grep du nom dans les imports.

### S16-F003 — CONFIRMÉ : code mort précisément identifié
- **Sévérité :** Basse · **Statut :** PROUVÉ-STATIQUE · **Confiance :** Haute
- (a) `owner-switch.ts` : module HMAC complet sans appelant (T01-F011, grep exhaustif) ; (b) `PATISGEST_STORAGE_BUCKET` sans `storage.from` (T12-F006, grep 0).
- **Correctif** : supprimer (a) + (b) ou implémenter ; garder les purges défensives du cookie legacy.

### S16-F010 — TypeScript présent en devDep mais non exécutable dans l'environnement d'audit
- **Sévérité :** Informationnelle · **Statut :** PROUVÉ-EXÉCUTION (de l'absence) · **Catégorie :** Ops
- `npm ci` dans ce bac à sable (mode prod) n'a pas installé les devDeps : `node_modules/typescript/bin/tsc` inexistant (tenté, erreur module). La CI (`npm run build` implicitement typé via Next, `lint: eslint .`) reste la barrière réelle.

**Zones saines** : duplication démo↔réel limitée (comptes pilotes = allowlist statique, annuaire démo séparé — aucune règle RBAC dupliquée, la matrice est réutilisée via `role`) ; conventions actions homogènes (garde en tête observé sur échantillon).

## 4. Angles morts de tests
**Sans test** : lint « exports publics jamais importés » (aurait détecté owner-switch) ; sweep `toISOString` (S08).
**Faibles** : aucun test tautologique détecté sur le périmètre.

## 5. Plan de tests ciblé
| Type | Entrée | Attendu |
|---|---|---|
| Lint maison | export public sans import | 0 (mord sur owner-switch) |
| Lint maison | `toISOString().slice(0,10)` dans writers | 0 |
| CI | `tsc --noEmit` + `eslint .` | verts |

## 6. Plan d'action priorisé
- **P1** : rien de bloquant.
- **P2** : suppression owner-switch/STORAGE_BUCKET ; renommage auth-ui ; lint exports morts.
- **P3** : mémoïzation coût (T14) ; documentation du contrat « une action = garde en tête ».

## 7. Verdict & Passe 2
**`Prêt pour la production (ce périmètre)`** — l'hygiène de typage est réelle (0 `as any`, casts documentés) et le code mort est petit, nommé, et sans risque d'exécution.
**Bilan Passe 2** : réfutation S16-F001/F007 ; confirmation S16-F002/F003 avec greps exhaustifs ; découverte du pin exact `typescript 5.9.3` et de la limite d'environnement (devDeps absentes).
