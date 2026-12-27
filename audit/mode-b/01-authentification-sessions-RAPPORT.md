# MODE B — Rapport Tranche 01/20 : Authentification, Sessions, Identités & Tokens

> **Périmètre** : `audit/mode-a/01-authentification-sessions.md` — lu intégralement (`2 346 lignes` sur 19 fichiers) + `actions-auth.ts` (symboles login/logout/switch) + harnais de tests exécutés.
> **Branche** : `arena/ba201e8f-patsygest`. **Date** : 2026-12-26.
> **Zéro modification de code produit.**

---

## 0. Exécution vérifiable (§5.5 — sortie brute)

| Commande | Résultat réel |
|---|---|
| `npm ci` (node v22.22.3, npm 10.9.8) | ✅ succès (15,3 s), `package-lock.json` présent |
| `npm test` (suite unitaire complète : `node --test` + strip-types + mocks `register-hooks.mjs`) | ✅ **`# tests 1515 · # pass 1507 · # fail 0 · # skipped 8 · # todo 0` — durée 415,6 s** |

Les 8 tests `skipped` sont les `sansBase = test.skip` de `tests/concurrence-transfert-reel.test.mjs:19` (hors périmètre T01, voir T07). Les tests d'intégration `tests/integration/auth-postgrest.mjs` (983 l.) **ne sont pas** dans la suite unitaire (glob `tests/*.test.mjs` ne les matche pas) : ils ne s'exécutent qu'en CI avec une Supabase jetable — ce point est assumé par leur garde `assert.equal(PATSYGEST_DISPOSABLE, 'yes')` (l.22) et l'assertion « base vierge » (l.70).

**Tout le reste de l'analyse ci-dessous est statique et sourcé `fichier:ligne`.** Pas de DB réelle, pas de navigateur : les comportements d'exécution restent `[STATIQUE]` sauf mention contraire.

---

## 1. Reconstruction depuis le code seul (§5.1, ≤15 lignes)

1. Deux mondes de session : **Supabase Auth** (cookies `sb-*` gérés par `@supabase/ssr`) et **mode démo pilote** (cookie `patisgest_pilot_session` HMAC-SHA256), mutuellement exclusifs (`demoEnabled()` exige `NODE_ENV!=="production"`, `auth.ts:75`).
2. Le middleware Next 16 est `src/proxy.ts` (aucun `middleware.ts` — Next 16 a renommé le fichier) : rafraîchit la session à chaque requête via `getUser()`, budget borné 2 500 ms (`proxy-session.ts:33`), marque `x-patisgest-session-stale` si le budget expire pendant la rotation en vol.
3. `auth.ts` : `readRealSessionContextCached` (mémoïsé par requête RSC via `react.cache`) lit le cookie pilote (HMAC + `timingSafeEqual` + expiration) sinon `supabase.auth.getUser()` avec **double timeout 8 s puis 6 s**, puis jointure `utilisateurs…clients` via `nomClientDepuisJointure` (pur, tolérant aux 3 formes PostgREST).
4. Le verrou d'essai (RT-05) est appliqué **au-dessus** de la session : `getSessionContextDetaille` lit `lire_statut_essai_client` (RPC RLS-scoped) avec timeout 5 s, cache vérifié en grâce 15 min **fail-closed** (`trial-timeout-policy.ts` : verrouillé reste verrouillé sur timeout ; essai expiré bascule verrouillé même sur timeout ; au-delà de la grâce → `null` → production refuse).
5. La licence essai est un token **ECDSA P-256/SHA-256** (`trial-crypto.ts`) dérivé d'un seed serveur ; en production sans clé → `throw` (fail-closed, couvre aussi la promotion build preview→prod via `NODE_ENV || VERCEL_ENV`).
6. Le verrou **client** (IndexedDB/localStorage/CacheStorage) est purement UX : toute ancre « paye » est re-vérifiée WebCrypto à chaque chargement (TOFU : `trustedJwk = existing?.publicJwk ?? serverBundle.publicJwk`), et `signatureVerified` n'est **jamais** persisté (recalculé).
7. Callback OAuth (`/auth/callback`) : échange code↔session, purge cookie pilote + owner-switch, destination calculée par `resolveAuthCallbackDestination` avec `lookupFailed` fail-closed (une panne de lecture n'est **jamais** interprétée comme « nouveau compte »).

**Invariants critiques déduits** : (I1) production = jamais de session démo ; (I2) toute décision de verrou d'essai en production est fail-closed sur panne ; (I3) un token de licence non vérifié cryptographiquement = essai verrouillé ; (I4) la session n'est jamais déduite d'un client_id passé en argument — toujours `auth.uid()` côté serveur.

---

## 2. Traçage de flux (§5.2) — 5 chemins critiques

**F1 — Login nominal (Supabase)** : `login-form.tsx:151` (`useActionState`) → `login()` `actions-auth.ts:41` → validation champs (:44-45) → `consumePersistentRateLimit("login:"+ip+":"+email, 10, 15min)` (:49-51, fail-closed prod) → `signInWithPassword` (:81) → succès : `resetPersistentRateLimit` (:97) + `store.delete(PILOT_COOKIE_NAME)` (:99, **anti-fixation** : purge du cookie démo) → auto-provisionnement éventuel via `createAdminClient()` + RPC `provisionner_espace_patisserie_admin` **service_role uniquement** (:122-137, garde `!existingUtil` :96-99) → `getSessionContextDetaille()` (:176) → si `essai-verrouille` → `/tableau-de-bord` (écran de verrou, pas de boucle) → `resolveAuthCallbackDestination` (:180-187).

**F2 — Entrée hostile (cookie pilote forgé)** : navigateur pose `patisgest_pilot_session=x.y` → `readRealSessionContextCached` (`auth.ts:175`) : garde `demoEnabled()` **d'abord** → en production, branche jamais atteinte (cookie ignoré). En dev : split `.` (:177), HMAC comparé `timingSafeEqual` (:185-187), `JSON.parse(base64url)` dans try (:189), `expires > Date.now()` (:191), lookup **par allowlist** `comptePilotePropre(PILOT_ACCOUNTS, email)` (O(1), sans héritage de prototype, `pilot-account.ts`) sinon annuaire démo scrypt (:196-207). Un payload falsifié sans signature valide = rejet. **Aucun sink sensible atteint.**

**F3 — Panne réseau/DB (utilisateur connecté)** : requête → `proxy.ts:103-107` `attendreRafraichissement(getUser)` — échec réseau → `issue:"echec"`, `perime:false`, réponse part immédiatement (hors-ligne OK) ; **budget dépassé en vol** → `perime:true` → `x-patisgest-session-stale:1` (:108-111) ; catch global → `logIgnoredError("proxy", …)` **silencieux en prod** (:120-123, S01-F007). Puis RSC → `auth.ts:226-238` : `getUser()` 8 s puis 6 s → les deux timeout ⇒ `null` ⇒ `requireSession` (`auth.ts:404-408`) ⇒ `redirect("/connexion")` : **l'utilisateur valide est déconnecté** (S01-F002). Le verrou d'essai, lui, a une grâce 15 min — la session, non : asymétrie de résilience.

**F4 — Rejeu/retry callback OAuth** : `/auth/callback?code=…` rejoué avec un code déjà échangé → `exchangeCodeForSession` (`route.ts:80`) → erreur Supabase → `redirectWithSessionCleanup("/connexion?auth_error=…")` (:83-88) — purge pilote + owner-switch (:66-70). Un `code` n'est consommable qu'une fois (côté GoTrue) ; pas d'état mutant local avant l'échange. Sain.

**F5 — Exécution concurrente (verrou d'essai)** : N rendus serveur simultanés du même utilisateur → `lireStatutEssaiMemoise` (`trial-server.ts:110-122`) : clé = SHA-256 des cookies `sb-*` triés (:75-88) → `essaisEnVol` déduplique : **1 seul RPC** pour N requêtes concurrentes ; sur timeout 5 s → `resoudreStatutEssaiSurTimeout(null, cache)` : cache 512 entrées FIFO borné (:57-66) — pas de croissance mémoire infinie.

---

## 3. Analyse adversariale multi-personas (§5.3)

- **Attaquant externe / authentifié malveillant** : brute-force login → plafonné `10/15 min` par `ip+email` (`actions-auth.ts:49`) — **mais pas de plafond global par e-mail** : N IP distinctes = N×10 essais/15 min sur un même compte (S01-F012, atténué par les limites propres de GoTrue Supabase, non vérifiables ici). Forgery de licence : `verifyTrialLicenseServer` n'a **aucun appelant production** (grep exhaustif : définition + tests seulement) → le serveur ne fait jamais confiance à un token fourni par le client ; la falsification ne modifie que l'UX locale, l'autorité reste RT-05 serveur. **Valeur sûre.**
- **Utilisateur pressé / distrait** : double soumission login → Server Action idempotente (Set-Cookie, pas d'écriture métier) ; onglets multiples → `react.cache` + `essaisEnVol` dédupliquent les lectures d'essai.
- **Opérateur 3 h du matin** : Supabase en pause → F3 : déconnexions massives au réveil de la base, sans log (S01-F007+S01-F002) ; le diagnostic repose sur l'en-tête `x-patisgest-session-stale` observable côté client uniquement.
- **Système sous charge / temps long** : cache d'essai borné (512) ; cookies pilote expirés à 8 h (`actions-auth.ts:31` `maxAge:8*3600`) ; rotation de clé de licence (S01-F005) ⇒ toutes les ancres locales signées avec l'ancienne clé sont déclassées en « verrouillé » jusqu'à re-synchronisation en ligne — direction fail-closed, jamais fail-open.

---

## 4. Matrice de concurrence & d'échec (§5.4)

| Écriture critique | Mécanisme réel | Échec à mi-parcours |
|---|---|---|
| Rotation cookies session (`proxy.ts` setAll) | Réécriture de `supabaseResponse` **avant** retour ; budget 2 500 ms avec marqueur stale | Budget dépassé → cookies anciens + en-tête observable (perte de rotation **non silencieuse**, documentée `proxy-session.ts:1-28`) |
| `setAll` depuis RSC (`supabase/server.ts:20-27`) | `try/catch` → `logIgnoredError` | Rotation perdue en RSC mais refaite par le proxy à la requête suivante — compensé |
| Provisionnement auto (`actions-auth.ts:94-140`) | RPC service_role + garde `!existingUtil` idempotente | RPC en erreur → `logIgnoredError` → l'utilisateur est connecté **sans espace provisionné** → l'onboarding re-proposera (`getAuthenticatedOnboardingState`) — pas d'état incohérent durable |
| Bascule propriétaire→staff (`switchOwnerToAccount:209-283`) | `signOut` + purge cookies `sb-*` et `patisgest_owner_*` **avant** redirect `/connexion` | Échec réseau de `signOut` → cookies **quand même** purgés localement (:271-278) ; le JWT reste valide côté GoTrue jusqu'à expiration (révocation non garantie hors ligne) — acceptable, noté |
| Logout (`actions-auth.ts:284-296`) | Purge locale systématique, `signOut` best-effort | Idem : session serveur potentiellement vivante si réseau coupé (jeton non révoqué) — par conception « alerte jamais blocage » |

---

## 5. Constats (Findings)

### S01-F001 — Inspection du JWT service_role sans vérification de signature (par conception documentée)

- **Sévérité :** Informationnelle · **Statut :** PROUVÉ-STATIQUE · **Confiance :** Haute · **Catégorie :** Sécurité
- **Localisation :** `src/lib/preview-service-key.ts:9-15` (`cleServiceTestAutorisee`)
- **Preuve :** `cleServiceTestAutorisee` décode `key.split(".")[1]` et compare `payload.ref==="gmmjrzyhvihxvaqvuoxy" && payload.role==="service_role"` ; ligne 10 : `if (vercelEnv !== "preview") return true;`. Le doc-comment du fichier l'assume : *« Cette inspection ne vérifie pas la signature : Supabase reste responsable de l'authentification. »*
- **Défaut (cause racine) :** fonction d'admission qui ressemble à un contrôle cryptographique sans l'être ; un JWT **forgé** passe l'inspection en preview.
- **Impact réel :** nul en production (no-op) ; en preview isolé, la clé forgée est ensuite **rejetée par Supabase** à l'usage (signature invalide côté GoTrue/PostgREST). Risque = faux sentiment de sécurité, pas de violation.
- **Correctif minimal :** renommer `cleServiceTestAutorisee` → `cleServiceRolePiloteAttendue` et/ou vérifier la signature HS256 avec le secret du projet ; sinon ne rien faire (doc honnête).
- **Test de régression :** unitaire — un JWT forgé (payload valide, signature bidon) doit rester refusé **par Supabase** (test d'intégration qui appelle un endpoint admin avec la clé forgée et attend 401).

### S01-F002 — Supabase lent/injoignable ⇒ déconnexion de tous les utilisateurs (asymétrie de résilience session vs essai)

- **Sévérité :** Moyenne · **Statut :** PROUVÉ-STATIQUE · **Confiance :** Haute · **Catégorie :** Fiabilité
- **Localisation :** `src/lib/auth.ts:226-238` (`fetchUserWithTimeout` 8 000 ms puis 6 000 ms), `:239-241` (`if (!userRes || …) return null`), `auth.ts:404-408` (`requireSession` → `redirect("/connexion")`), `src/proxy.ts:103-111`
- **Preuve (arithmétique)** : pire cas avant déconnexion = 8 s + 6 s = **14 s** d'indisponibilité de `auth.getUser()` ⇒ `ctx=null` ⇒ `redirect("/connexion")`. Le verrou d'essai, lui, tolère 5 s de RPC + **15 min de grâce** (`trial-timeout-policy.ts:26 GRACE_CACHE_ESSAI_MS`) : un utilisateur reste « connecté » pour le verrou mais est renvoyé à `/connexion` pour la session — deux budgets de résilience incohérents.
- **Défaut (cause racine) :** `getSessionContext` fusionne « pas de session » et « auth injoignable » en un seul `null`.
- **Impact réel :** base en pause/latente (Supabase gratuit en pause nocturne) ⇒ au premier accès du matin, **chaque** utilisateur connecté est renvoyé à `/connexion` et doit se reconnecter ; à 8 s de latence chronique, déconnexions en boucle. Pas de perte de données, mais indisponibilité perçue généralisée + aucune trace log (S01-F007).
- **Reproduction :** proxy qui retard > 14 s sur `…/auth/v1/user` → toute page `requireSession` redirige `/connexion`.
- **Correctif minimal :** retourner une raison `"auth-indisponible"` depuis `readRealSessionContextCached` (différencier timeout/catch de l'absence de cookie) ; dans `requireSession`, rendre une page « reprise en cours / réessayez » au lieu de `redirect("/connexion")`.
- **Exemple corrigé (esquisse)** : `type LectureSession = {genre:"aucune"} | {genre:"indisponible"} | {genre:"ok", ctx:SessionContext}` et `requireSession` : `if (r.genre==="indisponible") return <EcranIndisponible/>`.
- **Test de régression :** unitaire avec fetch mocké qui timeout → assert que le résultat expose `indisponible` (pas `aucune-session`) et que `requireSession` ne redirige pas vers `/connexion`.

### S01-F004 — Repli d'origine sur en-têtes forwardés limité au cas dev 0.0.0.0 (open-redirect théorique seulement)

- **Sévérité :** Basse · **Statut :** PROUVÉ-STATIQUE · **Confiance :** Haute · **Catégorie :** Sécurité
- **Localisation :** `src/app/auth/callback/route.ts:17-61` (`resolveSafeOrigin`)
- **Preuve :** la branche `x-forwarded-host`/`host` n'est atteinte **que si** `requestUrl.hostname ∈ {"0.0.0.0","::","[::]"}` (l.32) — cas du dev Next écoutant sur toutes les interfaces. Sinon : `return requestUrl.origin` (l.61). La destination finale est un **chemin** validé par `sanitizeNextRedirect` (l.52) sur cette origine, et les cookies pilote/owner-switch sont purgés avant redirection (:66-70).
- **Défaut :** en prod, `requestUrl.origin` dérive de l'hôte de la plateforme — un `Host` hostile n'atteint jamais le déploiement Vercel (routage par hôte enregistré) ; le flux OAuth exige un `redirect_uri` validé par le fournisseur. La falsification ne donne donc qu'une confusion **locale dev** (redirection vers un hôte quelconque après login dev).
- **Impact réel :** quasi nul ; les cookies de session restent host-bound. Pas d'hameçonnage réaliste via ce chemin en production.
- **Correctif minimal :** exiger `NEXT_PUBLIC_SITE_URL` en preview (T17) ; log d'avertissement quand le repli 0.0.0.0 est utilisé.
- **Test de régression :** unitaire sur `resolveSafeOrigin` (extraire la fonction) — `Host: evil.com` avec hostname non-0.0.0.0 → origine de la plateforme ; avec 0.0.0.0 + `x-forwarded-host: evil.com` → accepté en dev (comportement assumé, à figer par test).

### S01-F005 — Rotation de la clé de licence ⇒ verrouillage de toutes les ancres locales jusqu'à re-synchronisation + réutilisation de secrets entre domaines

- **Sévérité :** Basse · **Statut :** PROUVÉ-STATIQUE · **Confiance :** Haute · **Catégorie :** Fiabilité / Sécurité (hygiène crypto)
- **Localisation :** `src/lib/trial-crypto.ts:107-120` (`getLicenseKeyPair`, cache par `seedTag`), `:52-72` (`serverSeed` : `PATISGEST_LICENSE_PRIVATE_KEY || PATISGEST_MASTER_KEY || VITRINE_SECRET_ANTI_ABUS || PATISGEST_DEMO_SECRET`)
- **Preuve :** la clé privée est dérivée du **premier** secret disponible ; changer la variable d'env change la paire P-256 ⇒ tout token signé avant la rotation échoue à `verifyTrialLicenseWebCrypto` côté client (`trial-lock-client.ts:476-478`, TOFU sur l'ancienne `publicJwk`) ⇒ ancre déclassée `paye→essai`/verrouillé jusqu'au prochain heartbeat en ligne qui repinera la nouvelle JWK. Direction fail-closed (jamais d'ouverture), mais rupture de la grâce hors-ligne pour les clients payants pendant la fenêtre de rotation. Par ailleurs `PATISGEST_DEMO_SECRET` sert à la fois de clé HMAC du cookie démo (`auth.ts:185`) et de seed de licence — **pas de séparation des clés**.
- **Impact réel :** lors d'une rotation de secret, des boutiques payantes hors-ligne voient leur statut déclassé localement (UX) jusqu'à reconnexion ; aucun contournement de sécurité.
- **Correctif minimal :** dédiex les secrets (`PATISGEST_LICENSE_SEED` distinct) et versionner les clés (`licenseVersion` existe déjà : conserver N et N-1 pour la vérification transitoire).
- **Test de régression :** unitaire — signer avec seed A, vérifier avec seed B → `null` (déjà couvert par `tests/trial-license.test.mjs:66-75` côté serveur) ; ajouter le cas « rotation puis re-sync serveur » dans `trial-lock.test.mjs`.

### S01-F007 — Erreurs du middleware et des replis avalées sans trace en production

- **Sévérité :** Moyenne · **Statut :** PROUVÉ-STATIQUE · **Confiance :** Haute · **Catégorie :** Fiabilité/Observabilité
- **Localisation :** `src/proxy.ts:120-123` (`catch (ignoredErr) { logIgnoredError("proxy", ignoredErr); }`), `src/lib/supabase/server.ts:20-27`, `src/app/auth/callback/route.ts:37,58,180` ; mécanisme : `src/lib/safe-error.ts` (sortie seulement si `NODE_ENV==="development"`)
- **Preuve :** tout échec de rafraîchissement de session, d'échange OAuth ou de lookup profil passe par `logIgnoredError` → **aucune sortie en production** (constat partagé avec T13/S13-F001 ; cité ici car le middleware est le point d'entrée de toutes les sessions).
- **Impact réel :** une panne d'auth massive (S01-F002) est invisible côté serveur : aucun log, aucun compteur ; le diagnostic dépend du client.
- **Correctif minimal :** (T13) sink d'erreurs échantillonné même en prod (ou compteur persistant). Ne pas dupliquer le correctif ici.
- **Test de régression :** unitaire sur `logIgnoredError` avec `NODE_ENV=production` + sink capturé — doit produire une trace (échoue avant correctif).

### S01-F011 — `owner-switch.ts` : module cryptographique complet jamais câblé (code mort + DRIFT d'intention)

- **Sévérité :** Basse · **Statut :** PROUVÉ-STATIQUE (grep exhaustif des appelants) · **Confiance :** Haute · **Catégorie :** Maintenabilité / DRIFT
- **Localisation :** `src/lib/owner-switch.ts:31-92` (`signOwnerSwitchToken`/`verifyOwnerSwitchToken`) ; appelants réels : **aucun** dans `src/` — seuls `OWNER_SWITCH_COOKIE` (constante) et sa suppression sont référencés (`auth/callback/route.ts:4,68`, `actions-auth.ts:275,278,290-292`)
- **Preuve :** `grep -rn "signOwnerSwitchToken|verifyOwnerSwitchToken" src` (hors le module lui-même) → 0 occurrence. La bascule propriétaire→staff **réelle** (`switchOwnerToAccount`, `actions-auth.ts:209-283`) n'utilise pas de jeton : elle déconnecte le propriétaire (`signOut` + purge `sb-*`/`patisgest_owner_*`) et redirige vers `/connexion?email=…&switch=1` pour que l'employé se connecte avec **ses propres** identifiants — conception plus sûre (aucun jeton d'emprunt).
- **Défaut :** 92 lignes de crypto signée, testées (`tests/daily-production.test.mjs:132` : *« refuse altération, mauvais propriétaire ou expiration »*) mais **non câblées** ; le doc-comment (« Vérifié exclusivement côté serveur ») suggère un usage actif — DRIFT intention↔réalité. Risque futur : quelqu'un re-branche le jeton sans re-vérifier `verifyOwnerSwitchToken` contre le bon `expectedOwnerAuthUserId`.
- **Impact réel :** aucun comportement dangereux aujourd'hui ; coût de maintenance et illusion d'une fonctionnalité d'emprunt existante.
- **Correctif minimal :** supprimer le module + son test, ou documenter en tête « réservé, non câblé » ; garder la purge défensive du cookie legacy (utile pour les postes ayant un ancien cookie).
- **Test de régression :** sans objet (suppression) ; un test de lint « exports publics référencés » alerterait.

### S01-F012 — Brute-force par e-mail non borné globalement (plafond par `ip+email` uniquement)

- **Sévérité :** Basse · **Statut :** PROUVÉ-STATIQUE · **Confiance :** Moyenne · **Catégorie :** Sécurité/Anti-abus
- **Localisation :** `src/lib/actions-auth.ts:48-51` : `loginBucket = "login:" + ip + ":" + email.slice(0,80)` ; `consumePersistentRateLimit(loginBucket, 10, 15*60, …)`
- **Preuve (calcul)** : clé de bucket inclut l'IP ⇒ un attaquant avec 50 IP distinctes obtient 50 × 10 = **500 essais/15 min** sur un même e-mail, sans déclencher le plafond. La protection par IP est correcte contre un attaquant mono-source (et l'IP est la **dernière** entrée XFF, non spoofable — cf. T04-F002).
- **Défaut :** absence d'un second compteur global par e-mail.
- **Impact réel :** faible avec des mots de passe corrects (GoTrue applique aussi ses propres limites, non vérifiables ici) ; acceptable si la politique de mots de passe est forte.
- **Correctif minimal :** ajouter `consumePersistentRateLimit("login-email:"+email, 30, 15*60, …)` en plus du bucket IP.
- **Test de régression :** unitaire — 30 échecs répartis sur 10 IP pour un même e-mail → la 31ᵉ tentative est refusée.

### Zones saines (preuve ou silence — 2 lignes chacune)

- **Cookie pilote/HMAC démo** (`auth.ts:174-207`) : garde `demoEnabled()` avant toute utilisation du secret, `timingSafeEqual`, expiration vérifiée, lookup par allowlist sans héritage de prototype — sain.
- **Verrou d'essai serveur RT-05** (`auth.ts:101-160`, `trial-server.ts`, `trial-timeout-policy.ts`) : fail-closed sur panne en production, grâce bornée 15 min qui ne déverrouille jamais un compte verrouillé — sain et testé (`trial-timeout-policy.test.mjs`, `trial-timeout-integration.test.mjs` — verts dans l'exécution réelle).
- **Callback OAuth** (`route.ts`) : échange avant toute décision, `lookupFailed` fail-closed, purge de cookies avant redirection — sain.
- **`preview-guard.ts`** : `previewBloquee` échoue fermé sur toute config partielle ; `vercelEnv==="production"` ne bloque jamais (promotion-safe) — sain (réfutation de S01-F008 en tant que fail-open).
- **Timers client** (`trial-guard-client.tsx:64-75,105-113`) : `setInterval` + listeners toujours nettoyés au démontage — sain.

---

## 6. Angles morts de couverture de tests (§6.4)

**1. Comportements critiques sans aucun test :**
- **Panne d'auth lente** (S01-F002) : aucun test d'injection de latence sur `supabase.auth.getUser()` — le comportement « déconnexion en cascade » n'est encadré par rien.
- **Rejet du cookie pilote en production** : aucun test n'assert `demoEnabled()===false` ⇒ cookie ignoré (invariant I1) — la porte repose sur une seule condition jamais testée en environnement production.
- **`resolveSafeOrigin`** : aucune unité (fonction non extraite, non testable isolément).
- **Plafond global par e-mail** (S01-F012) : absent par construction.

**2. Tests présents mais faibles/découplés :**
- `src/lib/patisgest-auth-ui.test.ts` : porte le nom d'auth mais teste le contraste WCAG et la math d'animation « aurora » — **aucune couverture du flux d'auth** (confirmé par lecture des assertions :16-30). Non tautologique (les ratios pourraient échouer) mais découplé du nom.
- `tests/onboarding-oauth-callback.test.mjs` existe (vert dans la suite) — vérifier en Passe 2 qu'il couvre le cas `Host` spoofé ; à date non vérifié.
- Les tests d'intégration réels (`auth-postgrest.mjs`, 983 l., personae RLS multi-tenants, assertions mordantes) ne s'exécutent **pas** dans `npm test` — verts en CI uniquement : un développeur local peut valider sans eux.

---

## 7. Plan de tests ciblé pour la tranche (§6.5)

| Type | Entrée exacte | Résultat attendu |
|---|---|---|
| Unitaire | `auth.ts` pilot-cookie : payload falsifié/signature absente/expirée | `null` dans les 3 cas |
| Unitaire | `demoEnabled()` avec `NODE_ENV=production` + `DEMO_MODE=true` | `false` (invariant I1) |
| Unitaire | `resolveSafeOrigin` extraite : Host hostile, XFH spoofé, NEXT_PUBLIC_SITE_URL valide | allowlist ou origine plateforme, jamais l'hôte hostile en prod |
| Unitaire | `attendreRafraichissement` : succès 100 ms / échec / budget 100 ms | `fini` / `echec` (perime=false) / `budget` (perime=true) — **partiellement couvert** (`proxy-session.test.mjs`, vert) |
| Intégration (CI, Supabase jetable) | `auth-postgrest.mjs` déjà existant + cas « Supabase arrêté 20 s pendant un requireSession » | UX de reprise, pas de boucle `/connexion` |
| E2E (Playwright) | login → logout → retour arrière navigateur | aucune page protégée rendue depuis le cache bfcache |
| Sécurité/Abus | 50 échecs login répartis 10 IP / même e-mail | plafond global par e-mail déclenché (S01-F012) |
| Concurrence | 50 RSC simultanés, même session | **1** appel RPC essai (dédup `essaisEnVol`) — instrumentable via compteur de fetch mocké |
| Panne/Reprise | `getUser()` timeout 8 s+6 s mocké | résultat `indisponible` distinct (après S01-F002), page de reprise |
| Régression | rotation clé licence + re-sync heartbeat | ancre déclassée puis re-validée avec la nouvelle JWK (TOFU) |

---

## 8. Plan d'action priorisé (§6.6)

- **P0 — Bloquant avant mise en production :** aucun.
- **P1 — Avant la prochaine release :** S01-F002 (distinction indisponible/absente dans `getSessionContext` — éviter les déconnexions en cascade lors des pauses Supabase nocturnes) ; S01-F007 (sink d'erreurs prod — traité en T13 mais déclenché ici).
- **P2 — Amélioration structurelle :** S01-F012 (plafond par e-mail) ; S01-F011 (supprimer/débrancher `owner-switch.ts`) ; S01-F005 (dédiex les secrets de licence ; versionner les clés) ; extraire `resolveSafeOrigin` pour la tester.
- **P3 — Hygiène :** S01-F001 (renommer `cleServiceTestAutorisee`) ; renommer `patisgest-auth-ui.test.ts` → `patisgest-brand-motion.test.ts` ; documenter l'invariant de déploiement « prod ≠ projet pilote `gmmjrzyhvihxvaqvuoxy` » (T17/T18).

---

## 9. Verdict final de la tranche & Bilan de Passe 2 (§6.7)

### Verdict : **`Prêt pour la production (ce périmètre)`**

Justification factuelle : toutes les décisions sensibles du périmètre sont fail-closed et vérifiées dans le code (secret démo inutilisable hors dev ; verrou d'essai qui ne déverrouille jamais sur panne en production ; licence ECDSA re-vérifiée cryptographiquement côté client avec TOFU et déclassement strict ; serveur ne faisant jamais confiance à un token client) ; le périmètre est le mieux testé du dépôt (suite unitaire réelle : **1507/0/8** incluant `proxy-session`, `preview-guard`, `trial-timeout-policy`, `trial-license`, `trial-lock`, `onboarding-oauth-callback` ; intégration RLS multi-personae en CI). Les deux constats restants (S01-F002, S01-F007) sont des risques de **disponibilité/observabilité**, non d'intégrité ni de sécurité : ils dégradent l'expérience lors d'une panne Supabase sans jamais ouvrir de donnée.

### Bilan de Passe 2 (§5.7)

La relecture adversariale complète du périmètre (2ᵉ passe ligne à ligne + grep des appelants) a **ajouté** :
- **S01-F011** (code mort `owner-switch.ts`) — découvert en vérifiant qui consomme le cookie HMAC ; la réponse de la Passe 1 (MODE A) supposait un usage actif.
- **S01-F012** (brute-force distribué par e-mail) — calcul 50 IP × 10 essais.
- L'arithmétique exacte de **S01-F002** (8 s + 6 s = 14 s) et l'**asymétrie de grâce** session (0 s) vs essai (15 min).
- La réutilisation de secrets (`DEMO_SECRET`/`VITRINE_SECRET_ANTI_ABUS` comme seed de licence, S01-F005).

Et a **réfuté avec preuve** 5 hypothèses du MODE A : S01-F003 (coût ECDSA négligeable + chaîne TOFU stricte + `verifyTrialLicenseServer` sans appelant), S01-F006 (cookie owner-switch non forgable — module de surcroît mort), S01-F008 (preview-guard fail-closed), S01-F009 (`redirect()` typé `never`, motif correct), S01-F010 (mode démo impossible en preview : `NODE_ENV=production` y est posé par Vercel).
