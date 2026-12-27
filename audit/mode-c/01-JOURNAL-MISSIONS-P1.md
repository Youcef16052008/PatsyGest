# Journal des missions correctives P1 — exécution (2026-12-26)

> Ce journal fait foi sur `audit/mode-b/00-SYNTHESE.md` et `audit/mode-c/00-CONSOLIDATION.md`
> pour ce qui a changé pendant l'exécution. Branche `arena/ba201e8f-patsygest`.

## 0. Auto-correction majeure de l'audit (honnêteté des preuves)

**S18-F001 (Haute) requalifiée** : l'enveloppe d'intégrité `chain-01-58.*` couvrait **déjà 01→84**
(83 fichiers, 83 marqueurs, `CHECK OK files=83` avec le builder d'origine). Le MODE B a conclu
« 26 migrations hors enveloppe » d'après le **nom de fichier et la docstring** — un DRIFT nominal,
pas un trou. Les documents existants l'attestaient (`deploy/hostarts/README.md:29` : nom historique
conservé ; méta `fichiers: 83`). Leçon appliquée à nos propres travaux : un nom d'artefact n'est pas
une preuve de périmètre.

**S11-F003/S06-F004 requalifiées** : la file outbox a toujours eu `attempts`/`status`
(`pending/failed/paused_auth`) et une dead-letter métier. Le défaut réel : **pas de plafond
d'essais** sur le chemin « accusé non confirmé » (re-enqueue `pending` indéfiniment).

**S04-F001 confirmée et corrigée** (la seule Haute qui restait entièrement debout).

## 1. Ce qui a été implémenté

| Mission | Correctifs | Fichiers | Tests qui mordent |
|---|---|---|---|
| **P1-1** S04-F001 | `sourceVisiteur` : HMAC sur la **dernière** entrée XFF (aligné `rate-limit.ts`) | `src/lib/vitrine-anti-abus.ts` | `tests/vitrine-anti-abus.test.mjs` : préfixes clients différents → même bucket ; vraie IP différente → bucket différent |
| **P1-2** S18-F001 (requalifié nominal) | Docstring du builder honnête + **garde anti-régression** (marqueurs == fichiers) + `meta.dernier_fichier` explicite ; README deploy corrigé ; artefacts régénérés (**84 fichiers, dernier = 85**, CHECK OK) | `scripts/construire-chaine-sql.mjs`, `audit/sql/chain-01-58.{sql,meta.json}`, `chunks/`, `deploy/hostarts/README.md` | le `--check` lui-même (échoue sur tout tamper) |
| **P1-3** S19-F003 | **Migration `85-anonymisation-18-07-continuite.sql`** : `anonymiser_personne(nom, tel, motif, ref)` couvre `crm_clients` (nom+téléphone pseudo-dérivé conforme au CHECK), `pointages_avances.employe_nom`, `pointages_express.worker_name`, `dettes_grossistes` ; jsonb opaques listés en `reserves` ; garde de test `patisgest_compter_pii_personne` | `supabase/85-*.sql` | test CI à ajouter au harnais PostgREST : anonymiser → compter → 0 |
| **P1-4a** S01-F002 | `auth.ts` : lecture étiquetée `LectureSession` (`ok`/`aucune-session`/`auth-indisponible`) — **2 timeouts (8 s+6 s) ≠ absence de session** ; `requireSession` → page de reprise `/service-indisponible` (session intacte, pas de re-login) | `src/lib/auth.ts`, `src/app/service-indisponible/page.tsx` | smoke d'import OK ; e2e CI « DB arrêtée 20 s » recommandé |
| **P1-4b** S01-F007/S13-F001 | `safe-error.ts` : production → `console.warn` **échantillonné** (1ʳᵉ occurrence + 1 ligne/5 min/source) + `compteurErreursIgnorees()` ; dev → debug conservé | `src/lib/safe-error.ts` | `tests/safe-error.test.mjs` (5 tests) |
| **P1-4c** S19-F004 | `journal_incidents` (DENY-ALL) + `patisgest_journaliser` re-créé avec upsert borné dans le `exception when others` (sous-bloc protégé : le compteur n'aggrave jamais) | `supabase/85-*.sql` | requête SQL CI : forcer échec → `perdus+1` |
| **P1-5a** S11-F001 | `write()` : QuotaExceededError traduit en **erreur opérateur explicite** (« la dernière opération n'est PAS enregistrée ») ; `demanderPersistanceStockage()` (`navigator.storage.persist()`) appelé à chaque enqueue | `src/lib/offline-outbox.ts` | `tests/offline-outbox-terminal.test.mjs` : quota → message explicite |
| **P1-5b** S11-F003 | `MAX_TENTATIVES_SYNC = 10` : au plafond, opération non confirmée → dead-letter `failed` **visible/inspectable/rejouable manuellement** avec `MESSAGE_NON_CONFIRMEE_FINALE` (plus de re-enqueue infini) | `src/lib/offline-outbox.ts` | `tests/offline-outbox-terminal.test.mjs` : sous plafond → pending ; au plafond → failed ; re-sync ne rejoue pas |

**Resté en P2 (non couvert ici)** : hash payload `creer_of` + advisory clôture (P2-1), généralisation
`client_ref` aux crédits/transferts (P2/P1-5c), sweep des 23 dates UTC (P2-2), drill de restauration
automatisé (P2-5), et le reste du backlog P2/P3 de la consolidation.

## 2. Preuves d'exécution

- `npm ci` → 417 packages, exit 0 (réinstallé après purge du bac à sable — `node_modules` est hors
  snapshots, limite d'environnement déclarée).
- Tests ciblés immédiats : **18/18 verts** (`vitrine-anti-abus` ×4, `safe-error` ×5,
  `offline-outbox-terminal` ×4, `sprint-offline-dead-letter` ×5 — aucune régression de la dead-letter
  existante).
- Import smoke : `auth.ts`/`offline-outbox.ts` chargent avec les nouvelles signatures.
- `npm run build:chain` → WRITE OK `files=84 dernier=85-anonymisation-18-07-continuite.sql` ;
  `--check` → CHECK OK, sha256 `48e6c8d3…`.
- **Suite complète FINALE : 1525 tests, 1517 pass, 0 fail, 8 skipped (~415 s)** — les skips sont les
  tests DB externes préexistants (`concurrence-transfert-reel`). La migration 85 se rejoue
  intégralement sur PGlite (version schéma 85 atteinte par le harnais embarqué).

## 2 bis. Défaut latent DÉCOUVERT à l'exécution (et corrigé)

La mise à jour des empreintes a révélé un **risque de rejeu hors ordre masqué par un pansement** :

- la migration **84 porte un garde d'ordre** (`schema_guard` : refuse tout rejeu si la version
  courante ∉ {83, 84}) — bon réflexe du dépôt, invisible de l'audit statique (ajouté au registre :
  zone saine) ;
- le harnais de `patch-pre-pilote-75.test.mjs` rejouait **76 après la chaîne complète** puis
  **réappliquait 84 en pansement** : or 76 fait `drop + create` de `configurer_securite_caisse`
  (version d'avant `caisse_secrets`) — **le rejeu hors ordre de 76 RÉTROGRADE des fonctions de 84**.
  Une fois 85 en bout de chaîne, le garde de 84 refuse le pansement et le downgrade devenait visible
  (3 tests LOT rouges) ;
- correction : l'idempotence de 76 est vérifiée **dans sa position propre** (après 75, double rejeu
  sur PGlite isolé — nouveau test « LOT 0 »), et le rejeu hors ordre est supprimé. Leçon consignée :
  **ne jamais rejouer une migration antérieure après la chaîne** — les tests d'idempotence se font
  à la position de la migration.

## 2 ter. Vérités dérivées mises à jour (la 85 existe désormais)

- `src/lib/schema-version.ts` : `VERSION_SCHEMA_REQUISE`/`MINIMALE` = **85** (le build exige le
  schéma qu'il livre) ;
- workflows `.github/workflows/{ci,certification-production,observabilite-sondes}.yml` :
  `CERT_EXPECTED_SCHEMA_VERSION: '85'` ; `scripts/certification-production.mjs` et
  `observabilite-sondes.mjs` alignés ;
- `migrations/repetition.json` : la 85 est classée (`main_hors_serie`, sha256 figé) — l'inventaire
  anti-dérive couvre la nouvelle migration ;
- `tests/inventaire-surface.json` régénéré (nouveau point d'entrée `/service-indisponible`) ;
- 13 fichiers de tests à compteurs figés (83/84 → 84/85, dernier fichier → 85-…) — la liste exacte
  est dans le diff du commit.

## 3. Ce que la CI doit encore exercer (harnais jetable)

1. Migration 85 sur Supabase vierge : `anonymiser_personne` → `patisgest_compter_pii_personne` = zéros.
2. `journaliser` avec journal volontairement saturé → `journal_incidents.perdus` incrémenté.
3. E2E : Supabase arrêtée 20 s → `requireSession` rend `/service-indisponible` (pas `/connexion`).
4. Extension du harnais `auth-postgrest.mjs` avec la migration 85 (le glob `^\d\d-` du test prend
   déjà les nouveaux fichiers — vérifier le tri à 3 chiffres).

---

# Journal — mission « terminer le reste » (2026-12-26, même journée, commit suivant)

## Exécuté (toutes preuves runtime)

- **Migration 86** (`86-hygiene-post-audit.sql`) : P2-3 (`lots.numero` backfill déterministe + NOT
  NULL + index `(client_id, numero)` — tous les writers SQL fournissaient déjà le numéro, aucun
  insert TS) et P2-4 (index `(client_id, created_at)` sur `offline_operations` + purge 30 jours
  intégrée à `patisgest_purger_tables_techniques`). Chaîne : **85 fichiers, dernier=86**, CHECK OK.
- **Drill 85→86 rejoué** : `VERSION_SCHEMA_REQUISE=86`, workflows `CERT_EXPECTED_SCHEMA_VERSION`
  (3), scripts certification/sondes, `repetition.json` (+86, sha85 corrigé), 14 fichiers de tests à
  compteurs. `npm test` final : **1529 tests, 1521 pass, 0 fail, 8 skipped (~421 s)**.
- **Test PGlite de la 85** (`tests/migration-85-anonymisation.test.mjs`) : anonymisation 4 tables →
  compteur de résidus à ZÉRO, pseudo-téléphone conforme au CHECK, montants conservés, refus anon/
  motif court/personne inconnue, et `journal_incidents.perdus=1` prouvé via contrainte sonde.
  **Il a attrapé un vrai bug de la 85** (`md5(…, 1, 8)` — signature invalide → corrigé en
  `substr(md5(…), 1, 8)`).
- **P2-8** : `scripts/lint-sql.mjs` + `tests/lint-gardes-sql.test.mjs` — 295 fonctions DEFINER
  scannées, unicité `auth_user_id` vérifiée, `violations=0` (garde bloquant à partir de la 85).
  **Dette mesurée** : 39 spots sans `search_path`/revoke dans les migrations ≤ 84 (dont 22 entre
  40 et 84) — correction = requalification des corps, hors budget de cette session, comptée au
  backlog.
- **P2-13** (S01-F012) : plafond GLOBAL `login-email:<email>` (30/15 min) indépendant de l'IP dans
  `actions-auth.login` — la rotation d'IP ne contourne plus le plafonnement d'un compte.
- **P3-secrétariat** (S17-F001) : garde `PATISGEST_DEMO_SECRET` ≥ 32 caractères aux DEUX points
  d'usage — signature refusée (throw), vérification cookie désactivée (fail-closed).

## Constats corrigés de l'audit (honnêteté)

- **P2-14 fausse** : `owner-switch.ts` n'est PAS du code mort — import réel (`OWNER_SWITCH_COOKIE`)
  dans `auth/callback/route.ts` ; `PATISGEST_STORAGE_BUCKET` est fonctionnel (sonde health avec
  défaut). Rien supprimé ; le constat S01-F011/S12-F006 est invalidé.
- **Docs opérationnels** : aucune mention trompeuse restante (les seules affirmations « 01→58 »
  vivent dans les rapports d'audit historiques mode-a/b, supplantés par ce journal — trace
  volontairement non réécrite).

## Reste explicitement NON exécuté (avec raison)

- P2-1 (hash payload `creer_of` + advisory clôture) : `creer_of` est STUBBÉ dans le harnais PGlite
  (07) — toute modification serait invérifiable localement → à faire en CI avec vraie base.
- P2-2 (sweep 23 dates UTC) : chantier de 23 sites writers, mission dédiée.
- P2-5 (drill restauration CI), P2-6 (arrondi half-away-from-zero — risque de centiles sur toute la
  suite), P2-7 (matrice RBAC), P2-9 (secrets dédiés/gitleaks), P2-11 (double signature bons),
  P2-12 (e2e UI==base), P2-15 (partitionnement journal), les 22 dettes lint ≥40, et le lot P3 :
  requièrent soit un environnement avec base réelle, soit des missions dédiées à faible risque de
  régression. Aucun n'est dissimulé : ils restent au backlog de `00-CONSOLIDATION.md §3`.
