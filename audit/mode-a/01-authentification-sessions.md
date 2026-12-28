# Tranche 01 — Authentification, Sessions, Identités & Tokens

## Périmètre assigné (fichiers exacts)
- `patisgest-app/src/lib/auth.ts` — contexte de session, cookie pilote HMAC, verrou d'essai, `requireSession`/`requireRole`
- `patisgest-app/src/lib/auth-session.ts` — parsing jointure `utilisateurs…clients`
- `patisgest-app/src/lib/supabase/{server,client,admin}.ts` — clients Supabase (anon/RLS, service_role)
- `patisgest-app/src/app/auth/callback/route.ts` — callback OAuth (échange code↔session)
- `patisgest-app/src/proxy.ts` — middleware (rafraîchissement session par requête, CSP)
- `patisgest-app/src/lib/proxy-session.ts` — attente bornée rotation cookie
- `patisgest-app/src/lib/{licence-mode,trial-server,trial-crypto,trial-timeout-policy,trial-lock-client}.ts`
- `patisgest-app/src/lib/{pilot-account,pilot-accounts,owner-switch,demo-staff-store}.ts`
- `patisgest-app/src/lib/{preview-guard,preview-service-key}.ts`
- `patisgest-app/src/components/login-form.tsx`, `patisgest-app/src/app/(auth)/**`

## Exclusions (hors périmètre)
- Logique RBAC métier pure → **T02**. Isolation DB/RLS → **T03**. Anti-abus vitrine (XFF) → **T04**.
- `patisgest-auth-ui.ts` est **mal nommé** (palette/animation + force mot de passe) → **T16**.

## Tests à auditer
- `patisgest-app/tests/integration/auth-postgrest.mjs`, `auth-caisse-68.mjs`, `onboarding-postgrest.mjs`
- `patisgest-app/src/lib/patisgest-auth-ui.test.ts` (attention : ne teste que la palette, pas le flux auth)
- `patisgest-app/tests/e2e/pati-assistant-demo.spec.mjs`

## Hypothèses techniques (ancrées `fichier:ligne`)

**S01-F001 · Moyenne · [STATIQUE] · Sécurité** — `preview-service-key.ts:11` `cleServiceTestAutorisee` décode le JWT `service_role` et lit `payload.ref`/`payload.role` mais **ne vérifie jamais la signature** (le corps ne fait que `JSON.parse(atob(...))`). *Défaut* : défense-en-profondeur sans effet réel ; un JWT forgé avec `ref="gmmjrzyhvihxvaqvuoxy"` et `role="service_role"` passe le contrôle. *Impact* : limité, car c'est `createAdminClient` (admin.ts:24) qui consomme la clé et Supabase valide la signature à l'usage — mais la fonction donne un faux sentiment de sécurité. *Correctif* : vérifier la signature avec la clé publique projet, ou supprimer la fonction.

**S01-F002 · Moyenne · [STATIQUE] · Concurrence/Dispo** — `auth.ts:430` `getRealSessionContext` : tout rejet/`timeout` (double `fetchUserWithTimeout` 8s+6s) renvoie `null` → `getSessionContext` → `requireSession` déconnecte l'utilisateur. *Défaut* : fail-closed strict côté auth, mais une latence DB Supabase déconnecte **tous** les utilisateurs connectés. *Reproduction* : mettre Supabase en pause 9 s → tous les `requireSession` redirigent vers `/connexion`. *Correctif* : distinguer `aucune session` (cookie absent) de `indisponible` (ne pas rediriger en boucle).

**S01-F003 · Moyenne · [STATIQUE] · Sécurité** — `trial-server.ts` `lireStatutEssaiServeur` invoque `signTrialLicense(payload)` **à chaque lecture** du statut d'essai (via `cache()` par requête RSC, donc 1×/requête mais sign EC P-256 à chaque render serveur). *Défaut* : coût CPU non négligeable sous charge (T14) ; le `signedBundle` est-il ensuite **re-vérifié côté serveur** ou fait-il foi tel quel ? Si le client renvoie le bundle et qu'un endpoint y fait confiance sans `verifyTrialLicenseServer`, contournement possible. *À confirmer* : tracer où `signedBundle` est consommé.

**S01-F004 · Haute · [STATIQUE] · Sécurité/IDOR** — `auth/callback/route.ts:36` `resolveSafeOrigin` : si `NEXT_PUBLIC_SITE_URL` n'est pas défini et que `requestUrl.hostname` n'est pas `0.0.0.0/::`, elle renvoie `requestUrl.origin` (dérivé de l'en-tête `Host` **contrôlable par le client**). *Défaut* : open-redirect vers une origine attaquant après login (hameçonnage). *Impact limité* : les cookies de session sont `Set-Cookie` sur l'hôte réel (host-bound), donc pas de vol de session, mais redirection de l'utilisateur vers un domaine hostile. *Reproduction* : `Host: evil.com` sur `/auth/callback?code=...` → `Location: evil.com/tableau-de-bord`. *Correctif* : always dériver l'origine d'une allowlist stricte (DOMAINE_SERVICE_PAR_DEFAUT).

**S01-F005 · Moyenne · [STATIQUE] · Sécurité** — `trial-crypto.ts:38` `serverSeed()` lève en production si aucun secret → fail-closed (sain). Mais `getLicenseKeyPair` met en cache la paire dérivée de la *graine* (`cachedKeys.seedKey`). *Défaut* : une rotation de `PATISGEST_LICENSE_PRIVATE_JWK` invalide **toutes** les licences signées en cours (rupture de service pour les clients payants). *À confirmer* : existence d'une stratégie de transition de clé (version de licence).

**S01-F006 · Basse · PROUVÉ-STATIQUE · Sécurité** — `owner-switch.ts:21-25` : le cookie de basculement propriétaire↔staff est **HMAC-signé** (`PATISGEST_OWNER_SWITCH_SECRET`, requis ≥16 caractères en production, throw sinon — fail-closed sain). *Hypothèse restante (à trancher en MODE B)* : la signature couvre-t-elle **tous** les champs sensibles (`clientId`, `role`, expiration) ou seulement une partie ? Un champ hors signature (ex. `site_id`) reste manipulable. *Test* : alterner un champ non signé du cookie et vérifier le refus serveur.

**S01-F007 · Basse · [STATIQUE] · Fiabilité** — `proxy.ts:118` `catch (ignoredErr)` hors-ligne → `logIgnoredError("proxy", …)` qui **ne loggue qu'en dev** (safe-error.ts:1). *Défaut* : perte totale de signal en production lors d'échecs de rafraîchissement de session. (Voir T13.)

**S01-F008 · Moyenne · [STATIQUE] · Sécurité** — `preview-guard.ts:11` `previewBloquee` : en `build==="1"` le verrou est désactivé si `vercelEnv==="preview" && enabled==="1" && allowedBranch===branch && supabaseUrl==="https://gmmjrzyhvihxvaqvuoxy.supabase.co"`. *Défaut potentiel* : dépend de `PATISGEST_ISOLATED_TEST_BRANCH`/`_URL` définis au déploiement ; un preview mal configuré exposerait la base de test. *Sain par ailleurs* : `if vercelEnv==="production" return false` gère la promotion d'un build figé. À vérifier en T17 (config).

**S01-F009 · Basse · [STATIQUE] · Logique** — `auth.ts` `requireSession`/`requireRole` appellent `redirect(...)` sans `return` explicite dans certains appelants ; Next exige un `return` ou `throw` après `redirect()` sinon la suite du code s'exécute avec `ctx=null`. *À confirmer* : analyser tous les appelants de `requireSession` pour un usage de `ctx` après un redirect non retourné (crash ou fuite de données).

**S01-F010 · Moyenne · [STATIQUE] · Sécurité** — `auth.ts:355` cookie pilote : `demoEnabled()` exige `NODE_ENV!=="production" && PATISGEST_DEMO_MODE==="true" && secret.length>=32`. *Sain* : en production le cookie pilote est ignoré. *Hypothèse* : vérifier qu'aucun `preview` Vercel ne touche `NODE_ENV=production` tout en gardant `PATISGEST_DEMO_MODE` (sinon session démo active en preview).

## Note de couverture tests
Aucun test unitaire ne cible `auth.ts` directement (dépend de Next/cookies) ; la confiance repose sur `tests/integration/auth-postgrest.mjs` (rôles réels). **Risque** : S01-F002/F009 non couverts par un test de panne Supabase.
