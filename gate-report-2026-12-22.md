# PatsyGest — gate raw output

Verbatim stdout/stderr from the verification gate. `[exit N]` is the shell exit code; nothing is summarised.

## Session

````
GATE RAW LOG — PatsyGest
Generated: 2026-12-22T14:40:21Z
Node: v26.12.1
Inner: /c/Users/pc/Desktop/PatsyGest/PatsyGest-main/PatsyGest-main
Outer: /c/Users/pc/Desktop/PatsyGest/PatsyGest-main
````

## STEP 1 — build:chain --check (INNER)

````
$ npm --prefix patisgest-app run build:chain -- --check
npm notice run patisgest-app@0.1.0 build:chain
npm notice run node scripts/construire-chaine-sql.mjs --check
[chaine-sql] CHECK OK files=83 bytes=1407198 sha256=bee3eb65010aff92e379879bb9692ade462abb3e101c1800f0daf77ac7f1fea7 md5=3e49df9af68a071c96d93f72d02f14c2
[exit 0]
````

## STEP 1 — build:chain --check (OUTER)

````
$ npm --prefix patisgest-app run build:chain -- --check
npm notice run patisgest-app@0.1.0 build:chain
npm notice run node scripts/construire-chaine-sql.mjs --check
[chaine-sql] CHECK OK files=64 bytes=652213 sha256=675f72ed9481d8bc5e535989dbefb2bfccc31d7fcfa57a59524f4f540756801c md5=bb2a76d9119c5d0037b20e7ceaeec528
[exit 0]
````

## STEP 2 — npx tsc --noEmit (INNER) — exact command

````
$ env -C patisgest-app npx tsc --noEmit
npm notice run patisgest-app@0.1.0 npx
npm notice run ^"tsc^" --noEmit

[41m                                                                               [0m
[41m[37m                This is not the tsc command you are looking for                [0m
[41m                                                                               [0m

To get access to the TypeScript compiler, [34mtsc[0m, from the command line either:

- Use [1mnpm install typescript[0m to first add TypeScript to your project [1mbefore[0m using npx
- Use [1myarn[0m to avoid accidentally running code from un-installed packages
[exit 1]
````

## STEP 2 — direct tsc shim (INNER)

````
$ env -C patisgest-app ./node_modules/.bin/tsc --noEmit
[exit 0]
````

## STEP 2 — npx tsc --noEmit (OUTER) — exact command

````
$ env -C patisgest-app npx tsc --noEmit
npm notice run patisgest-app@0.1.0 npx
npm notice run ^"tsc^" --noEmit

[41m                                                                               [0m
[41m[37m                This is not the tsc command you are looking for                [0m
[41m                                                                               [0m

To get access to the TypeScript compiler, [34mtsc[0m, from the command line either:

- Use [1mnpm install typescript[0m to first add TypeScript to your project [1mbefore[0m using npx
- Use [1myarn[0m to avoid accidentally running code from un-installed packages
[exit 1]
````

## STEP 2 — direct tsc shim (OUTER)

````
$ env -C patisgest-app ./node_modules/.bin/tsc --noEmit
[exit 0]

LOG_BYTES: 2641
````

## STEP 3 — exact seven-file command (OUTER)

````
$ env -C patisgest-app node --experimental-strip-types --experimental-test-module-mocks --import ./tests/mocks/register-hooks.mjs --test --test-concurrency=2 <7 test files>
Could not find 'tests/phase1-m1-m2-m3-unification.test.mjs, tests/phase2-m4-m5-m6-m7-invariants.test.mjs, tests/phase3-m8-m9-m11-m14-m15-invariants.test.mjs, tests/phase4-m10-m12-m13-invariants.test.mjs, tests/phase5-m16-qodra-flow-invariants.test.mjs, tests/audit-f002-f005-fixes.test.mjs, tests/migration-84-pilote-lock.test.mjs'
[exit 1]
````

## SUBSTITUTE 1 — playbook-phase1-5-sql.test.mjs (INNER, PGlite)

````
$ node --experimental-strip-types --experimental-test-module-mocks --import ./tests/mocks/register-hooks.mjs --test --test-concurrency=2 --test-reporter=spec tests/playbook-phase{1..5}-sql.test.mjs
(node:15092) [MODULE_TYPELESS_PACKAGE_JSON] Warning: Module type of file:///C:/Users/pc/Desktop/PatsyGest/PatsyGest-main/PatsyGest-main/patisgest-app/src/lib/patisgest-store.ts is not specified and it doesn't parse as CommonJS.
Reparsing as ES module because module syntax was detected. This incurs a performance overhead.
To eliminate this warning, add "type": "module" to \\?\C:\Users\pc\Desktop\PatsyGest\PatsyGest-main\PatsyGest-main\patisgest-app\package.json.
(Use `node --trace-warnings ...` to show where the warning was created)
▶ Migration 79 — Unification SQL PGlite (idempotence, avoirs, multi-sites)
  ✔ app_schema_version >= 79 et restaurer_sauvegarde reste révoquée pour authenticated/anon (7.7982ms)
  ✔ vendre_panier et vendre_panier_fidelite délèguent au pipeline canonique vendre_panier_complet (170.9106ms)
  ✔ enregistrer_avoir_article applique 0 DA en échange et bloque tout cumul > total_ttc (115.4792ms)
  ✔ patisgest_synthese_jour_caisse ne duplique plus les cakes/cautions sans site_id en multi-boutiques (68.628ms)
✔ Migration 79 — Unification SQL PGlite (idempotence, avoirs, multi-sites) (12445.8007ms)
(node:19936) [MODULE_TYPELESS_PACKAGE_JSON] Warning: Module type of file:///C:/Users/pc/Desktop/PatsyGest/PatsyGest-main/PatsyGest-main/patisgest-app/src/lib/patisgest-store.ts is not specified and it doesn't parse as CommonJS.
Reparsing as ES module because module syntax was detected. This incurs a performance overhead.
To eliminate this warning, add "type": "module" to \\?\C:\Users\pc\Desktop\PatsyGest\PatsyGest-main\PatsyGest-main\patisgest-app\package.json.
(Use `node --trace-warnings ...` to show where the warning was created)
▶ SQL Migration 80 — Invariants M4 / M5 / M7 en base PostgreSQL (PGlite)
  ✔ chaîne active >= 78 fichiers, version schéma >= 80 (contient migration 80) (5.3569ms)
  ✔ M4 SQL : patisgest_convertir et suite_conversion_unite exacts + rejet incompatible (35.6059ms)
  ✔ M5 SQL : patisgest_cout_unitaire_article (CUMP actif, jamais pv_ht) + blocage labo + maj_prix_achat_matiere (65.9348ms)
  ✔ M7 SQL : conservation exacte 80×120 + 20×120 = 12 000 DA & sur-rendement 110 @ 109.0909 DA (207.2699ms)
  ✔ M7 SQL : confidentialité labo sur terminer_of_final + routage auto OF dans produire_lot_du_jour (122.5031ms)
✔ SQL Migration 80 — Invariants M4 / M5 / M7 en base PostgreSQL (PGlite) (12594.8184ms)
(node:4528) [MODULE_TYPELESS_PACKAGE_JSON] Warning: Module type of file:///C:/Users/pc/Desktop/PatsyGest/PatsyGest-main/PatsyGest-main/patisgest-app/src/lib/patisgest-store.ts is not specified and it doesn't parse as CommonJS.
Reparsing as ES module because module syntax was detected. This incurs a performance overhead.
To eliminate this warning, add "type": "module" to \\?\C:\Users\pc\Desktop\PatsyGest\PatsyGest-main\PatsyGest-main\patisgest-app\package.json.
(Use `node --trace-warnings ...` to show where the warning was created)
▶ Phase 3 — SQL Migration 81 (PGlite chaîne active complète)
  ✔ chaîne active >= 79 fichiers, version schéma >= 81 (2.5504ms)
  ✔ M8 SQL : editer_cake synchronise date_prevue + snapshot sur OF planifié lié (160.7524ms)
  ✔ M9 SQL : plafond_commandes_jour = 2 bloque la 3e commande sur D1 et autorise D2 (88.5144ms)
  ✔ M11 SQL : patisgest_sig_mensuel réconcilie les flux réels, exclut patron/echange/caution et gère CA=0 (169.6238ms)
✔ Phase 3 — SQL Migration 81 (PGlite chaîne active complète) (11947.8407ms)
(node:19964) [MODULE_TYPELESS_PACKAGE_JSON] Warning: Module type of file:///C:/Users/pc/Desktop/PatsyGest/PatsyGest-main/PatsyGest-main/patisgest-app/src/lib/patisgest-store.ts is not specified and it doesn't parse as CommonJS.
Reparsing as ES module because module syntax was detected. This incurs a performance overhead.
To eliminate this warning, add "type": "module" to \\?\C:\Users\pc\Desktop\PatsyGest\PatsyGest-main\PatsyGest-main\patisgest-app\package.json.
(Use `node --trace-warnings ...` to show where the warning was created)
▶ Phase 4 — SQL Migration 82 (PGlite chaîne active complète)
  ✔ chaîne active >= 80 fichiers, version schéma >= 82 (inclut migration 82) (1.5405ms)
  ✔ M10 SQL : livraison B2B scellée + acompte unique + retour invendus sans double sortie caisse (396.2298ms)
  ✔ M10 SQL : lettrage FIFO strict + dette grossiste payée depuis tiroir + vue dettes unifiée RLS (128.515ms)
  ✔ M12 SQL : transfert 2 temps en_transit bloque le stock et trace les écarts en perte exacte (139.4856ms)
  ✔ M13 SQL : patisgest_assistant_cockpit_snapshot réserve accès au patron, aligne la caisse et respecte modules (115.9042ms)
✔ Phase 4 — SQL Migration 82 (PGlite chaîne active complète) (12324.8915ms)
(node:21176) [MODULE_TYPELESS_PACKAGE_JSON] Warning: Module type of file:///C:/Users/pc/Desktop/PatsyGest/PatsyGest-main/PatsyGest-main/patisgest-app/src/lib/patisgest-store.ts is not specified and it doesn't parse as CommonJS.
Reparsing as ES module because module syntax was detected. This incurs a performance overhead.
To eliminate this warning, add "type": "module" to \\?\C:\Users\pc\Desktop\PatsyGest\PatsyGest-main\PatsyGest-main\patisgest-app\package.json.
(Use `node --trace-warnings ...` to show where the warning was created)
▶ Phase 5 — SQL Migration 83 (PGlite chaîne active complète)
  ✔ chaîne active = 83 fichiers, version schéma = 84 (4.1665ms)
  ✔ RBAC : vendeur et labo sont refusés (42501) sur les RPCs Flow (49.6644ms)
  ✔ patisgest_flow_context_snapshot exclut bloqués/en_transit/périmés et agrège les BC ouverts (66.7558ms)
  ✔ une estimation non vérifiée ne devient jamais une perte évitée réalisée (60.545ms)
  ✔ patisgest_flow_roi_mensuel sans NaN sur mois vide puis exact après décisions (52.6005ms)
✔ Phase 5 — SQL Migration 83 (PGlite chaîne active complète) (11109.6345ms)
ℹ tests 23
ℹ suites 5
ℹ pass 23
ℹ fail 0
ℹ cancelled 0
ℹ skipped 0
ℹ todo 0
ℹ duration_ms 38114.1047
[exit 0]
````

## SUBSTITUTE 2 — migration 84 suites (INNER, PGlite)

````
$ node --experimental-strip-types --experimental-test-module-mocks --import ./tests/mocks/register-hooks.mjs --test --test-concurrency=2 --test-reporter=spec tests/migration-84-pin-isolation.test.mjs tests/migration-upgrade-78-84.test.mjs
(node:19248) [MODULE_TYPELESS_PACKAGE_JSON] Warning: Module type of file:///C:/Users/pc/Desktop/PatsyGest/PatsyGest-main/PatsyGest-main/patisgest-app/src/lib/patisgest-store.ts is not specified and it doesn't parse as CommonJS.
Reparsing as ES module because module syntax was detected. This incurs a performance overhead.
To eliminate this warning, add "type": "module" to \\?\C:\Users\pc\Desktop\PatsyGest\PatsyGest-main\PatsyGest-main\patisgest-app\package.json.
(Use `node --trace-warnings ...` to show where the warning was created)
✔ migration 84 : refuse un saut direct depuis la version 78 sans effet partiel (11274.7366ms)
✔ migration 84 : bcrypt, tentatives persistantes, lockout et statut PIN privé (1188.0931ms)
(node:11788) [MODULE_TYPELESS_PACKAGE_JSON] Warning: Module type of file:///C:/Users/pc/Desktop/PatsyGest/PatsyGest-main/PatsyGest-main/patisgest-app/src/lib/patisgest-store.ts is not specified and it doesn't parse as CommonJS.
Reparsing as ES module because module syntax was detected. This incurs a performance overhead.
To eliminate this warning, add "type": "module" to \\?\C:\Users\pc\Desktop\PatsyGest\PatsyGest-main\PatsyGest-main\patisgest-app\package.json.
(Use `node --trace-warnings ...` to show where the warning was created)
✔ upgrade incrémental : schéma 78 atteint 84 en rejouant uniquement 79→84 (11283.03ms)
ℹ tests 3
ℹ suites 0
ℹ pass 3
ℹ fail 0
ℹ cancelled 0
ℹ skipped 0
ℹ todo 0
ℹ duration_ms 13415.7671
[exit 0]
````

