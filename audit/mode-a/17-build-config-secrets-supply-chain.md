# Tranche 17 — Build, Configuration, Secrets & Supply Chain

## Périmètre assigné (fichiers exacts)
- `patisgest-app/next.config.ts` — `serverActions.bodySizeLimit:"4.25mb"`, `allowedDevOrigins`, CSP statique
- Les **40** variables d'environnement référencées (inventaire réel via grep) : `CRON_SECRET`, `PATISGEST_DEMO_SECRET`, `PATISGEST_LICENSE_PRIVATE_JWK/KEY`, `PATISGEST_MASTER_KEY`, `PATISGEST_OWNER_SWITCH_SECRET`, `BACKUP_HMAC_SECRET`, `SUPABASE_SERVICE_ROLE_KEY`, `TWILIO_*`, `PATISGEST_ISOLATED_TEST_*`, `PATISGEST_PREVIEW_BLOCKED`, `NEXT_PUBLIC_*`
- `patisgest-app/src/lib/actions-auth.ts:30,194,101` — HMAC démo, signup disabled
- `patisgest-app/src/lib/auth.ts:75` — porte démo
- `package.json` + lockfile (dépendances verrouillées), absence de `vercel.json`

## Exclusions (hors périmètre)
- CI/CD pipelines → **T18**. Runtime preview guard → **T01**. Anti-abus → **T04**.

## Tests à auditer
- `patisgest-app/tests/preview-http.mjs` (comportement preview)
- Verifier qu'aucun test ne dépend d'un secret réel.

## Hypothèses techniques (ancrées `fichier:ligne`)

**S17-F001 · Haute · PROUVÉ-STATIQUE · Sécurité/Secrets** — `actions-auth.ts:30,194` : `createHmac("sha256", process.env.PATISGEST_DEMO_SECRET!)` — **assertion non-nulle** sur un secret. La porte `auth.ts:75` exige `NODE_ENV!=="production" && DEMO_MODE==="true" && secret.length>=32`, mais si un chemin atteint directement la ligne 30 (ex. action appelée hors porte), prod+secret-absent = `createHmac(..., undefined)` → TypeError (crash), ou pire : un secret **court** défini accidentellement en prod produit un HMAC trivially bruteforçable. *Correctif* : valider la longueur au point d'usage, pas seulement à la porte.

**S17-F002 · Moyenne · PROUVÉ-STATIQUE · Fiabilité/Build-time vs runtime** — `NEXT_PUBLIC_*` (`NEXT_PUBLIC_SITE_URL`, `NEXT_PUBLIC_PATISGEST_MODE_GRATUIT`, `NEXT_PUBLIC_AUTH_INSTAGRAM_ENABLED`, `NEXT_PUBLIC_SUPABASE_*`) : figées **au build** — une rotation de site URL ou de projet Supabase exige un rebuild ; en preview, `NEXT_PUBLIC_SITE_URL` absent fait basculer `resolveSafeOrigin` sur le `Host` client (S01-F004/S04-F003). *DRIFT latent* : le comportement diffère entre build preview et build prod pour la même route.

**S17-F003 · Moyenne · PROUVÉ-STATIQUE · Fiabilité/Fail-mode** — Inventaire fail-open/fail-closed des 40 vars (échantillon vérifié) : `CRON_SECRET` fail-closed (connectivite/route.ts:11-22 : longueur ≥12 + comparaison timing-safe — **réfuté comme fail-open**, sain) ; `BACKUP_HMAC_SECRET` fail-closed (sauvegarde-hmac.ts:43 throw) ; `PATISGEST_MASTER_KEY`/`MASTER_EMAIL`/`MASTER_PHONE` → à vérifier (compte maître : fail-open si absent = pas de master ; fail-closed = pas de support) ; `PATISGEST_SMS_WEBHOOK_URL`/`TWILIO_*` → si absent, les SMS échouent silencieusement ? (lien T19 alertes).

**S17-F004 · Moyenne · [STATIQUE] · Ops/Config** — **Aucun `vercel.json`** : pas de `cron` déclarés ni de `functions.maxDuration` central. Le cron `api/cron/connectivite` n'est donc **pas planifié par la plateforme** (déclenchement externe supposé — à confirmer en T19). Les `maxDuration` par route ne sont définis que pour invoice-ocr (S13-F003).

**S17-F005 · Moyenne · [STATIQUE] · Sécurité/Config dev** — `next.config.ts:68` `allowedDevOrigins` inclut `*.e2b.app`/`*.run.app` (correct pour la preview sandbox) : vérifier que cette liste **n'est pas lue en production** (le flag est dev-only Next, sain par construction) et qu'aucun artefact de dev (source maps, debug routes) ne fuit en prod (chercher `productionBrowserSourceMaps`, `headers()` dev-only).

**S17-F006 · Basse · [STATIQUE] · Supply-chain** — `package.json` : dépendances `^` (ex. `playwright: ^1.65.1`) mais lockfile présent → versions verrouillées ; CI `npm audit --omit=dev` (prod deps only). *Vérifier* : lockfileVersion ≥ 3, aucune dépendance git-hub directe (URL github:) qui contournerait le registre.

**S17-F007 · Moyenne · [STATIQUE] · Sécurité/Secrets repo** — Grep des secrets à haute entropie dans le dépôt (clé licence, seed, JWT supabase de démonstration) : le preview guard compare `payload.ref === "gmmjrzyhvihxvaqvuoxy"` — l'identifiant de projet pilote est **public dans le code** : acceptable (identifiant ≠ secret) MAIS vérifier qu'aucun `service_role` JWT complet n'est commité (search `eyJ` sur les fichiers SQL/TS).

**S17-F008 · Basse · [STATIQUE] · Ops/Déterminisme** — `scripts/construire-chaine-sql.mjs` produit un artefact déterministe (sha256 vérifié en CI) — sain. Vérifier que le build Next n'embed aucun timestamp non contrôlé dans les assets (fingerprinting)

## Note de couverture tests
`preview-http.mjs` est le seul test de comportement config visible. Aucun test n'assert le fail-closed des secrets (ex. « sans CRON_SECRET → 401 »). Un test lint-maison qui vérifie « aucune var `PATISGEST_*` utilisée sans garde de longueur » est peu coûteux et mord durablement.
