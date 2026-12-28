# Tranche 04 — Surfaces Publiques, Anti-Abus & Sécurité Web

## Périmètre assigné (fichiers exacts)
- `patisgest-app/src/lib/vitrine-anti-abus.ts` — `sourceVisiteur` (HMAC IP)
- `patisgest-app/src/lib/rate-limit.ts` — `extractClientIpFromHeaders` (IP fiable)
- `patisgest-app/src/lib/rate-limit-server.ts` — `consumePersistentRateLimit`
- `patisgest-app/src/lib/vitrine-slug.ts`, `vitrine.ts`, `vitrine-format.ts`
- `patisgest-app/src/lib/onboarding-routing.ts` — `sanitizeNextRedirect`
- `patisgest-app/src/app/auth/callback/route.ts` — `resolveSafeOrigin`
- `patisgest-app/src/app/(vitrine)/**` (commander/actions.ts, page.tsx, suivi/[code]/page.tsx)
- `patisgest-app/src/app/api/{licence/statut,presence/heartbeat,cron/connectivite,health,health/stack}/route.ts`
- `patisgest-app/supabase/{26-vitrine-publique,27-commandes-vitrine,30-31,32,38-anti-abus,39}.sql`

## Exclusions
- Auth/sessions → **T01** ; RBAC → **T02** ; RLS → **T03** ; upload de fichiers → **T12**.

## Tests à auditer
- `patisgest-app/tests/e2e/vitrine.spec.mjs`, `tests/e2e/flow-role-privacy.spec.mjs`
- `patisgest-app/tests/integration/auth-postgrest.mjs`
- `patisgest-app/src/lib/rate-limit.test.ts` (si existant — vérifier T20)

## Hypothèses techniques (ancrées `fichier:ligne`)

**S04-F001 · Haute · PROUVÉ-STATIQUE · Sécurité/Anti-abus** — `vitrine-anti-abus.ts:29` `sourceVisiteur` calcule le HMAC sur la **première** entrée `x-forwarded-for` : `enTetes.get("x-forwarded-for")?.split(",")[0]?.trim()`. *Défaut* : la première entrée est **contrôlée par le client** (il suffit d'envoyer `X-Forwarded-For: 1.2.3.4, 5.6.7.8`). L'attaquant choisit donc la clé de bucket de rate-limit → **contournement total** de l'anti-abus vitrine (brute-force commandes, énumération). *DRIFT* flagrant avec `rate-limit.ts` (S04-F002) qui prend la **dernière** entrée. *Reproduction* : varier `X-Forwarded-For` à chaque requête → aucun plafond atteint. *Correctif* : utiliser `extractClientIpFromHeaders` (dernière entrée + en-têtes plateforme) au lieu de la première.

**S04-F002 · Moyenne · PROUVÉ-STATIQUE · Sécurité** — `rate-limit.ts:140` `extractClientIpFromHeaders` : priorité `x-vercel-forwarded-for`/`cf-connecting-ip`/`x-real-ip` puis **dernière** entrée `x-forwarded-for`. *Sain* (référence de correction pour S04-F001). À noter : `x-real-ip` reste spoofable si le proxy ne l'écrase pas — faible risque derrière Vercel/CF.

**S04-F003 · Haute · [STATIQUE] · Sécurité/Open-redirect** — `auth/callback/route.ts:36` `resolveSafeOrigin` : repli `return requestUrl.origin` quand `NEXT_PUBLIC_SITE_URL` est absent et hostname ≠ 0.0.0.0/::. *Défaut* : `requestUrl.origin` dérive de l'en-tête `Host` client. *Impact* : open-redirect post-login vers domaine attaquant (hameçonnage ; pas de vol de cookie car `Set-Cookie` host-bound). Voir S01-F004. *Correctif* : allowlist d'origine stricte.

**S04-F004 · Moyenne · PROUVÉ-STATIQUE · Sécurité** — `onboarding-routing.ts:118` `sanitizeNextRedirect` : rejette `//evil`, URLs absolues, `\`, caractères de contrôle, et revalide `parsed.origin === base.origin`. *Sain* (le paramètre `next` est bien gardé ; seul l'origine de base S04-F003 est faible).

**S04-F005 · Moyenne · [STATIQUE] · Sécurité** — `api/licence/statut/route.ts` (à lire) : endpoint de statut de licence — est-il accessible **sans session** ? Si oui, énumération de l'état d'essai d'un tenant par simple requête. *Hypothèse à confirmer*.

**S04-F006 · Moyenne · [STATIQUE] · Sécurité/DoS** — `api/presence/heartbeat` et `api/cron/connectivite` : mécanismes de présence/cron. *Hypothèse* : vérifier qu'ils ne sont pas appelables arbitrairement sans quota (sinon écritures massives `journal_audit`/heartbeat →DoS stockage). `rate-limit-server` est-il appliqué ?

**S04-F007 · Moyenne · [STATIQUE] · Sécurité/Prise de sous-domaine** — `vitrine-slug.ts` + `supabase/25-domaines-boutiques.sql` : génération/réservation de sous-domaines vitrine (`slug.patisgest.dz`). *Hypothèse* : collision ou prise de slug d'un autre tenant (ex. slug devinable `admin`, `api`). Vérifier la table `sous_domaines_reserves` (exclue de restauration — sauvegarde.ts) est bien appliquée.

**S04-F008 · Basse · [STATIQUE] · Sécurité/Fuite info** — `api/health/stack/route.ts` (à lire) : expose-t-il des détails d'infra (versions, schéma SQL, variables) à un appelant anonyme ? *Hypothèse*. `api/health/route.ts` simple est sain (CI s'en sert).

**S04-F009 · Moyenne · [STATIQUE] · Sécurité/Anti-abus** — `vitrine-anti-abus.ts:31` : si `x-forwarded-for` vide → `x-real-ip` (spoofable) → sinon `"inconnu"` (bucket **partagé** par tous). *Défaut* : un attaquant qui efface `x-forwarded-for` tombe dans le bucket `inconnu` commun → le plafond global est « trop large pour être contournable » (selon le commentaire), mais un déni de service partagé est possible. À confirmer avec S04-F001.

## Note de couverture tests
Aucun test ne semble couvrir la **spoofing d'en-têtes** (S04-F001). Ajouter un test qui envoie `X-Forwarded-For` variable et vérifie que le bucket de rate-limit est stable (preuve que la première entrée n'est pas utilisée). C'est le test « qui mord » prioritaire de la tranche.
