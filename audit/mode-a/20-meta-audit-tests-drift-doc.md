# Tranche 20 — Méta-Audit des Tests & Dérive Code ↔ Documentation

## Périmètre assigné (fichiers exacts)
- `patisgest-app/package.json` — 10 scripts de test (`node --test`, strip-types, concurrency=2, mocks register-hooks)
- Les **266 fichiers de tests** (`tests/*.test.mjs`, `tests/e2e/*.spec.mjs`, `src/lib/**/*.test.ts`)
- `patisgest-app/tests/mocks/register-hooks.mjs` — mocks globaux (vérité vs runtime réel)
- `patisgest-app/tests/concurrence-transfert-reel.test.mjs:19` — `const sansBase = test.skip`
- README/guides vs code (détection DRIFT uniquement, lecture hostile)

## Exclusions (hors périmètre)
- Le contenu fonctionnel de chaque test → traité par sa tranche métier.

## Tests à auditer (méta)
- Tous : inventaire exécuté vs skip, assertions mortes, mocks divergents.

## Hypothèses techniques (ancrées `fichier:ligne`)

**S20-F001 · Haute · PROUVÉ-STATIQUE · Tests/Exécution** — `tests/concurrence-transfert-reel.test.mjs:19` : `const sansBase = test.skip` — le **seul** test de concurrence réel est **skippé sans base** : en local (pas de Supabase) il ne s'exécute jamais ; en CI il tourne. *Risque* : un dév valide localement des vertes qui ne testent rien. *Vérifier* : la CI lance bien le job qui fournit la base (sinon le test est toujours skip → « aucun test » déguisé).

**S20-F002 · Moyenne · PROUVÉ-STATIQUE · Tests/Mocks** — `tests/mocks/register-hooks.mjs` : mocks globaux injectés à **tous** les runs unitaires (`node --import ./tests/mocks/register-hooks.mjs`). *Risque classique* : un mock de `next/headers` ou de fetch Supabase qui accepte tout → les tests unitaires `src/lib/**/*.test.ts` valident un **runtime fantôme**. *Vérifier* : chaque mock divergent du runtime réel = DRIFT (comparer les signatures mockées aux signatures réelles de `supabase/server.ts`).

**S20-F003 · Moyenne · [STATIQUE] · Tests/Tautologie** — 266 fichiers de tests / 467 TS : vérifier un échantillon des tests financiers (`recipe-cost-engine.test.ts`, `reconciliation.test.ts`) pour les assertions faibles (`expect(x).toBeDefined()`, `> 0`) : une assertion qui ne peut pas échouer est pire qu'aucune assertion. *Critère* : si j'introduis le bug (arrondi half-up→half-down), le test échoue-t-il ?

**S20-F004 · Moyenne · [STATIQUE] · Tests/Skips** — 11 occurrences `.skip/.todo/.only` dans `tests/` : inventorier chacune ; un `.only` résiduel dans un spec Playwright **désactive** tous les autres tests du fichier (divergence silencieuse CI/local).

**S20-F005 · Moyenne · [STATIQUE] · DRIFT-Doc** — À auditer : chaque affirmation des README/guides (ex. « sauvegardes signées cryptographiquement », « idempotence complète hors-ligne », « chaîne SQL complète ») contre le code : la chaîne couvre 01→58 sur 84 (S08-F003/S18-F001), le HMAC de sauvegarde est optionnel (S18-F005), l'idempotence couvre seulement `creer_of` (S07-F004). Ces trois contre-exemples sont **prouvés** — chercher les formulations doc correspondantes pour l'entrée DRIFT-DOC.

**S20-F006 · Basse · [STATIQUE] · Tests/E2E réels** — `tests/e2e/*.spec.mjs` Playwright : vérifier qu'ils tournent contre la Supabase jetable **de CI** (parcours-e2e) et non contre des mocks réseau — un e2e mocké n'est pas un e2e.

**S20-F007 · Basse · [STATIQUE] · Tests/Couverture risque** — Cartographie risque↔test : les modules critiques **sans** test visible : `offline-outbox` (quota/corruption), `sauvegarde-hmac` (restauration), `owner-switch` (rotation secret), `proxy-session` (budget 2500 ms), `vitrine-anti-abus` (spoof XFF — S04-F001). Prioriser ces cinq.

**S20-F008 · Basse · [STATIQUE] · Tests/Limites env** — L'environnement d'audit **n'a pas de node_modules installés** : aucun test n'a été exécuté pendant cette mission (transparence). Tout verdict d'exécution d'autres tranches doit être marqué `[STATIQUE UNIQUEMENT]`.

## Note de couverture tests
Le harnais est **ambitieux et bien construit** (node:test natif, strip-types, mocks maîtrisés, Playwright réel, Supabase jetables en CI) — la méta-question est de vérifier que **tout ce qui est déclaré lancé est réellement lancé** et que les skips sans base ne masquent pas les failles de concurrence.
