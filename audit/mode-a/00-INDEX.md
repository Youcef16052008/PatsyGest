# PâtisGest — MODE A : Cartographie & Découpage de l'Audit Forensique (20 tranches)

> **Méthode** : audit 100 % basé sur le **code exécutable réel** (`src/`, `supabase/*.sql`, `.github/workflows/*`, `scripts/`, `deploy/`, tests). Aucun `README`, guide, commentaire ou nom de test n'a été traité comme une vérité : les commentaires cités ici le sont pour *confronter* le code, et toute contradiction est signalée en `DRIFT`.
>
> **Branche** : `arena/ba201e8f-patsygest` (depuis `16edc2bc`). **Date d'analyse statique** : 2026-12-26.
>
> **Emplacement de ce livrable** : `audit/mode-a/` (les rapports `audit/01-*.md … audit/20-*.md` existants sont une exécution antérieure — ils sont préservés ; les prompts MODE A autonomes sont regroupés ici).

## 0. Limites d'environnement (transparence totale)

| Capacité | État | Conséquence sur les preuves |
|---|---|---|
| Exécution de la base PostgreSQL / Supabase | **Non disponible** | Toutes les vérifications SQL sont marquées `PROUVÉ-STATIQUE` (lecture du DDL) ; les comportements d'exécution (deadlock, sérialisation, perte RLS) sont des **hypothèses à confirmer par les tests indiqués**, jamais prétendus exécutés. |
| Navigateur / Playwright | **Non disponible** | Comportements d'hydratation, SW, E2E non exécutés ; marqués `[STATIQUE UNIQUEMENT]`. |
| `node_modules` / `npm test` | **Non installé** | Les tests existants sont **inventoriés et critiqués** (méta-audit T20) mais non rejoués. |
| Lecture du code source | **Disponible** | Tous les `fichier:ligne` ci-dessous sont réels et vérifiables dans le dépôt. |

## 1. Métriques factuelles extraites du code (aucune supposition)

| Métrique | Valeur | Source |
|---|---|---|
| Fichiers TS/TSX applicatifs | 467 | `find patisgest-app/src` |
| Lignes de code source (`src`) | ~107 874 | `cat` cumulé |
| Fichiers SQL (`supabase/` + `audit/sql/`) | 139 SQL au total — dont **84 migrations `supabase/01→84`** et 1 chaîne de 83 fichiers `audit/sql/chain-01-58.sql` (1,4 Mo, sha256 vérifié) | `find` + `chain-01-58.meta.json` |
| Fichiers de test | 266 (`*.test.*` + `tests/**`) | `find` |
| `as any` (cast bannis) | **0** | `grep` |
| `as unknown as` (casts dangereux) | **22** | `grep` — voir T16 |
| `catch {}` entièrement vides | **0** | `grep` — mais voir T13 (`logIgnoredError` muet en prod) |
| Fonctions `SECURITY DEFINER` | 358 | `grep supabase/` |
| `set search_path` (défense injection) | 339 | `grep supabase/` |
| Politiques RLS `create policy` | 132 | `grep supabase/` |
| `enable row level security` | 48 | `grep supabase/` |
| `create table public.` | 47 | `grep supabase/` |
| **Écart RLS — RÉFUTÉ** | Hypothèse initiale « 9 tables sans RLS » (`alertes_vitrine, bons_transfert_signes, crm_clients, crm_ventes, dettes_fournisseurs, offline_operations, pointages_avances, sig_configurations, sig_snapshots`) : **réfutée** — `supabase/62-suite-pro-dz.sql:96-105` active RLS sur les 9 tables via DDL dynamique `format(...)` + `revoke all` + `grant select to authenticated` + politiques `suite_lecture` owner-only ; `offline_operations` n'a **aucune** policy → deny-all (0 ligne lisible), accès exclusivement RPC (62:392, 73:1832, 76:2326). **Leçon** : le DDL dynamique échappe au grep statique — toute affirmation « sans RLS » doit être confrontée aux blocs `do $$`/`format`. | `62-suite-pro-dz.sql:96-105` |
| Dépendances `dependencies` | next 16.4.6, @supabase/ssr ^0.5, supabase-js ^2.45, postgres ^3.4.9, tesseract.js ^5.1.1, nodemailer ^10.6, react 19 | `package.json` |
| Body limit Server Actions | `4.25mb` (config) ; route de restauration 16 Mo via API distincte | `next.config.ts:49` |
| `npm audit --omit=dev` en CI | oui | `.github/workflows/ci.yml` |

## 2. Matrice de propriété exclusive (chaque fichier → exactement une tranche)

Règle : un fichier partagé est découpé **par symbole/responsabilité** (ex. `auth.ts` → T01 ; `permissions.ts` → T02 ; `supabase/04` → T03 ; `reconciliation.ts` → T05/T07 selon la fonction). La colonne « Ancres réelles lues » cite les `fichier:ligne` déjà inspectés et servant d'hypothèses.

### Couche 1 — Sécurité & Frontières de Confiance (T01–T04)

| Tranche | Périmètre principal (fichiers) | Ancres réelles déjà lues |
|---|---|---|
| **T01 Auth / Sessions / Identités / Tokens** | `src/lib/auth.ts`, `auth-session.ts`, `supabase/{server,client,admin}.ts`, `app/auth/callback/route.ts`, `src/proxy.ts`, `lib/proxy-session.ts`, `licence-mode.ts`, `trial-server.ts`, `trial-crypto.ts`, `trial-timeout-policy.ts`, `trial-lock-client.ts`, `pilot-account.ts`, `pilot-accounts.ts`, `owner-switch.ts`, `demo-staff-store.ts`, `preview-guard.ts`, `preview-service-key.ts`, `components/login-form.tsx`, `app/(auth)/*`, `app/master/page.tsx`, `app/bienvenue/page.tsx` | `auth.ts:355` (HMAC cookie pilote), `auth.ts:430` (fail-closed sesssion), `trial-server.ts` (signe un licence à chaque lecture), `preview-service-key.ts:11` (**JWT service-role décodé sans vérification de signature**), `preview-guard.ts:11` (fail-closed preview), `admin.ts:24` (`createAdminClient` → `null` si refusé) |
| **T02 Autorisation / RBAC / Isolation tenant** | `lib/permissions.ts`, `server-guard.ts`, `staff-access.ts`, `staff-access-server.ts`, `vitrine-permissions.ts`, `equipe-*.ts`, `boutique-staff-manager.tsx`, `staff-access-guard.tsx`, `owner-account-switcher.tsx`, `multi-boutique/*`, `roles-settings.tsx`, `equipe-comptes-panel.tsx`, `retour-proprietaire-form.tsx` | `permissions.ts:40` (`canAccessModule` fail-closed), `staff-access.ts:175` (`evaluateStaffAccess`, `tempAccessUntil`), `staff-access-server.ts:73` (`verifierAccesEquipe` → RPC, fallback `INDISPONIBLE`) |
| **T03 Sécurité DB / RLS / Privilèges** | **Tous** `supabase/*.sql` (**84 migrations 01→84**), `rls-probe.ts`, `admin.ts` (usage `service_role`), fonctions `SECURITY DEFINER` (`simuler_recette`, `patisgest_mon_*`, `patisgest_journaliser`, …), migrations 04/05/17/19/40/42/43/44/62 | `supabase/04-securite-lecture.sql` (politiques **SELECT** seulement), `supabase/05` (`patisgest_mon_client` **SECURITY INVOKER** + RLS — sain), `supabase/17` (`simuler_recette` DEFINER `set search_path=''` — sain ; suppression surcharge `creer_of` 4 args), `supabase/40` (journal immuable — sain), **écart RLS 9 tables RÉFUTÉ** (62:96-105 DDL dynamique), `62:392` (offline_operations RPC-mediated) |
| **T04 Surfaces publiques / Anti-abus / Web** | `vitrine-anti-abus.ts`, `rate-limit.ts`, `rate-limit-server.ts`, `vitrine-slug.ts`, `vitrine.ts`, `vitrine-format.ts`, `app/(vitrine)/*`, `app/api/{licence/statut,presence/heartbeat,cron/connectivite,health/*}/route.ts`, `onboarding-routing.ts`, `supabase/26,27,30,31,32,38,39-*.sql` | `vitrine-anti-abus.ts:29` (**première** entrée `x-forwarded-for` — spoofable, DRIFT vs `rate-limit.ts` dernière entrée), `rate-limit.ts` (S04-F002 corrigé, dernière entrée — sain), `onboarding-routing.ts:118` (`sanitizeNextRedirect` ouverte-redirect bien gardée), `app/auth/callback/route.ts:36` (`resolveSafeOrigin` repli sur `requestUrl.origin` Host) |

### Couche 2 — Logique métier, Calculs & Intégrité transactionnelle (T05–T08)

| Tranche | Périmètre principal | Ancres réelles déjà lues |
|---|---|---|
| **T05 Moteurs de calcul / Précision / Financier** | `recipe-cost-engine.ts`, `pricing-hub-engine.ts`, `money-dz.ts`, `units-dz.ts`, `portion-estimator.ts`, `recipe-cost.ts`, `pricing/*`, `cost-sheet-form.tsx`, `monthly-finance-panel.tsx`, `finance/*`, `simulation-*`, `*test.ts` associés | `recipe-cost-engine.ts:154` (CUMP : `Math.round(avgCents)` avant `centsToDa` — perte de sous-cent), `reconciliation.ts:343` (`toCents` arrondi 2 décimales), `recipe-cost-engine.ts` (overhead borné [0,200] — sain) |
| **T06 Machines à états / Workflows / Invariants** | `sale-session.ts`, `sale-queue.ts`, `of-queue.ts`, `cloture-form.tsx`, `closing-operations.tsx`, `action states` (Server Actions `actions.ts`), `migrations 16,41,46` | `sale-session.ts` (machine caisse), migration `16-creer-of-idempotent.sql` |
| **T07 Concurrence / Verrous / Idempotence** | `of-queue.ts`, `sale-queue.ts`, `offline-outbox.ts`, `sale-session.ts`, RPC `creer_of` (`client_ref`), `rate-limit-server.ts`, `migrations 16 (idempotence), 43 (unicité lot)`, tests de concurrence | `offline-outbox.ts` (`offlineOpEntityKey` renvoie `null` pour `transfert`/`crm` → dédup client side incomplète), `offline-outbox.ts` (`syncOfflineOps` : `ack.ok` sans `operationId` → transient → **boucle de retry potentielle**) |
| **T08 Modèle données / Contraintes / Fuseaux** | `schema-version.ts`, `storage-mode.ts`, `units-dz.ts`, `timezone` (`36-dates-algiers.sql`), `reconciliation.ts`, `export/comptable` (TZ `+01:00` codé en dur), contraintes CHECK (`05` : `lots_qte_positive`), FK, NULL piégeux | `supabase/05:24` (`lots_qte_positive check qte_rest>=0` — sain), `export/comptable/route.ts:198` (`+01:00` codé en dur — Algérie sans DST, mais fragile multi-fuseau) |

### Couche 3 — Contrats API, État Client & Échanges (T09–T12)

| Tranche | Périmètre principal | Ancres réelles déjà lues |
|---|---|---|
| **T09 Contrats API / Validation / Sérialisation** | `app/api/export/*`, `api/invoice-ocr/route.ts`, `api/sauvegarde/*`, `api/licence/*`, Server Actions (`**/actions.ts`), `pagination.ts`, `csv.ts`, `erreurs-db.ts`, codes HTTP | `invoice-ocr/route.ts` (validation type+taille **et** magic bytes — sain), `export/comptable/route.ts` (refus si non réconcilié au centime — sain) |
| **T10 État client / Hydratation / Caches** | `suite-pro-cache.ts`, `patisgest-store.ts`, `shop-profile-provider.tsx`, `locale-provider.tsx`, `owner-day.tsx`, `dashboard-shell-tabs.tsx`, `network-status-pill.tsx`, `service-worker.tsx`, tous composants `useState/useEffect` | `suite-pro-cache.ts` (casts `as unknown as` sur chaque upsert — T16), risques d'hydratation SSR/CSR |
| **T11 Hors-ligne / PWA / Stockage local** | `public/sw.js`, `service-worker.tsx`, `offline-outbox.ts` (T07 aussi par symbole), `sauvegarde-panel.tsx`, `coquille-hors-ligne.tsx`, `hors-ligne/page.tsx`, `storage-mode.ts`, `localStorage`/`IndexedDB` | `sw.js` (ne cache AUCUNE page compte ; coquille `/hors-ligne` marquée `X-Patisgest-Offline-Shell` — sain), `offline-outbox.ts` (verrou inter-onglets `navigator.locks` — sain) |
| **T12 Fichiers / Médias / Imports-Exports** | `invoice-ocr/route.ts` (upload, T09 aussi), `ocr-server.ts`, `csv.ts`, `export-comptable.ts`, `sauvegarde.ts`, `sauvegarde-hmac.ts`, `api/sauvegarde/*`, validation magic bytes | `sauvegarde-hmac.ts:20,43` (`BACKUP_HMAC_SECRET` requis, **throw** si absent — fail-closed sain) ; hypothèse restante : la **restauration** accepte-t-elle un record `signature_hmac` absent (sauvegardes pré-HMAC/dev) ? — voir S12-F001 ; `csv.ts` (injection de formule ? à vérifier) |

### Couche 4 — Fiabilité, Performance & Qualité (T13–T16)

| Tranche | Périmètre principal | Ancres réelles déjà lues |
|---|---|---|
| **T13 Fiabilité / Erreurs / Reprise** | `safe-error.ts`, tous les `try/catch`, `trial-timeout-policy.ts`, `reconnect` logic, `error.tsx`, `global-error.tsx`, `proxy.ts` catch, gestion `unhandledRejection` | `safe-error.ts:1` (`logIgnoredError` **ne loggue qu'en `development`** → erreurs silencieuses en prod), `proxy.ts:118` (catch hors-ligne → `logIgnoredError`), `trial-timeout-policy.ts` (grace cache 15 min fail-closed) |
| **T14 Performance applicative** | composants lourds : `daily-production-panel.tsx`, `dashboard-charts.tsx`, `production-board.tsx`, `kitchen-lab-screen.tsx`, `pos-cash-split-panel.tsx`, taille de bundle, boucles bloquantes dans rendu | à instrumenter (pas de profiler dispo) |
| **T15 Performance DB / Scalabilité** | N+1, index manquants, coût RLS (sous-requête `client_id in (select …)`), `pagination.ts`, `supabase/24-index-exploitation.sql`, scans séquentiels, pagination offset gros volumes | `supabase/04` (politique `client_id in (select client_id from utilisateurs where auth_user_id=auth.uid())` par ligne — coût/scan par requête), `supabase/24` (index exploitation) |
| **T16 Architecture / Maintenabilité / Typage / Code mort** | `as unknown as` (22 sites), `patisgest-auth-ui.ts` (**mal nommé : palette/animation + force mot de passe, PAS le flux auth**), logique dupliquée (démo vs réel), modules morts, couplage | `patisgest-auth-ui.ts:1` (fausse appellation), `layout.tsx:134` / `production-workspace.tsx:99` / `export-comptable-lignes.ts:4` (casts sans validation), `permissions.ts` (16 checks inline remplacés — sain) |

### Couche 5 — Ops, Supply Chain & Vérité des Tests (T17–T20)

| Tranche | Périmètre principal | Ancres réelles déjà lues |
|---|---|---|
| **T17 Build / Config / Secrets / Supply chain** | `package.json`, `next.config.ts`, `.env.example`, config Vercel, `trial-crypto.ts` (secrets), `deploy/hostarts/*` (Dockerfile, Caddyfile, `scripts/`), `.github/workflows/*` (actions épinglées), `npm audit` | `trial-crypto.ts:38` (fail-closed si secret prod absent — sain), `next.config.ts:49` (body limit), `ci.yml` (actions épinglées par hash SHA — sain) |
| **T18 CI/CD / Migrations / Sauvegarde / Restauration** | `.github/workflows/{ci,certification-production,rollback-chaud,sauvegarde-free,supabase-isole,cron-connectivite,observabilite-sondes}.yml`, `audit/sql/chain*`, `migrations/*`, `scripts/construire-chaine-sql.mjs`, `rejouer-chaine-pilote.sql`, `sauvegarde.ts` (T12), `deploy/hostarts/scripts/backup-pg.sh`, `RUNBOOK-ROLLBACK.md` | `ci.yml` (`npm run build:chain -- --check` intégrité SQL ; `npm audit --omit=dev` ; piles Supabase jetables), `chain-01-58.meta.json` (sha256 + 5 replay_patches) |
| **T19 Observabilité / Audit / PII / Exploitation** | `supabase/40-journal-audit.sql` (T03 aussi), `supabase/42-donnees-personnelles.sql`, `observabilite-sondes.mjs`, `api/health/route.ts`, `api/health/stack/route.ts`, `journal-audit-panel.tsx`, PII, `cron-connectivite.yml` | `supabase/40` (`patisgest_journaliser` : `exception when others → raise warning` — **audit non bloquant par conception**), `api/health/stack/route.ts` (fuite d'info ? à vérifier) |
| **T20 Méta-audit Tests / DRIFT** | `tests/**`, `**/*.test.ts`, harnais (`tests/mocks/register-hooks.mjs`), `rls-probe.ts`, `audit/00-INDEX.md`, `audit/MATRICE-DERIVE-DOCS.md`, `docs/rapports/AUDIT-CONFORMITE-CDC-CODE.md` | `rls-probe.ts` (pièges tests RLS : rôle `postgres` contourne RLS), inventaire 266 tests,DRIFT doc existant |

## 3. Ordre de fusion (dépendances entre tranches)

L'exécution MODE B doit suivre cet ordre : **T01 → T02 → T03** (la sécurité nourrit toutes les autres : on établit l'identité, puis l'autorisation, puis l'isolation DB avant d'auditer la logique métier qui les suppose). Puis **T04** (surfaces publiques). Ensuite **T05→T06→T07→T08** (logique métier, transactions, concurrence, données). Puis **T09→T10→T11→T12** (contrats API, état client, hors-ligne, fichiers). Puis **T13→T14→T15→T16** (fiabilité/perf/architecture). Enfin **T17→T18→T19→T20** (ops, CI, observabilité, méta-test).

Les tranches **T03** et **T07** sont les plus à risque (isolations DB + idempotence hors-ligne) et doivent être exécutées en priorité absolue.

## 4. Résumé des hypothèses par tranche (à confirmer en MODE B)

| Tranche | # hypothèses | Niveaux de sévérité visés |
|---|---|---|
| T01 | 10 | 1 Haute, 5 Moyenne, 4 Basse |
| T02 | 8 | 2 Haute, 4 Moyenne, 2 Basse |
| T03 | 12 | 1 réfutée (preuve), 3 Haute, 6 Moyenne, 2 Basse/Info |
| T04 | 9 | 2 Haute, 5 Moyenne, 2 Basse |
| T05 | 8 | 1 Haute, 5 Moyenne, 2 Basse |
| T06 | 8 | 2 Haute, 4 Moyenne, 2 Basse |
| T07 | 8 | 2 Haute, 5 Moyenne, 1 Info |
| T08 | 8 | 1 Haute, 4 Moyenne, 3 Basse |
| T09 | 9 | 2 Haute, 5 Moyenne, 2 Basse |
| T10 | 8 | 1 Haute, 4 Moyenne, 3 Basse |
| T11 | 8 | 1 Haute, 5 Moyenne, 2 Basse |
| T12 | 8 | 1 Haute, 5 Moyenne, 2 Basse |
| T13 | 7 | 2 Haute, 4 Moyenne, 1 Basse |
| T14 | 7 | 3 Moyenne, 4 Basse |
| T15 | 7 | 2 Haute, 4 Moyenne, 1 Basse |
| T16 | 8 | 3 Moyenne, 4 Basse, 1 Info |
| T17 | 8 | 1 Haute, 4 Moyenne, 3 Basse |
| T18 | 8 | 1 Haute, 5 Moyenne, 2 Basse |
| T19 | 8 | 1 Haute, 4 Moyenne, 3 Basse |
| T20 | 8 | 1 Haute, 3 Moyenne, 4 Basse |

**Total : 165 hypothèses**, chacune ancrée sur un `fichier:ligne` réel (ou marquée « à confirmer par le test X » quand l'exécution n'a pas pu être faite). Deux hypothèses initiales ont déjà été **réfutées par la suite avec preuve** pendant la rédaction : l'écart RLS des 9 tables (62:96-105, DDL dynamique) et le fail-open du cron `CRON_SECRET` (fail-closed vérifié : longueur ≥12 + comparaison timing-safe, `cron/connectivite/route.ts:11-22`).

## 5. Comment utiliser ces prompts

Chaque fichier `NN-*.md` est **autonome** : il contient (1) ses fichiers exacts, (2) ses exclusions, (3) les tests à auditer, (4) 6–12 hypothèses techniques ancrées sur `fichier:ligne`. Exécutez-les en respectant l'ordre de fusion §3 et le protocole forensique (reconstruction → traçage → adversarial → matrice concurrence → exécution vérifiable → anti-tautologie → passe 2).
