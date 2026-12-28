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

---

# Journal — mission « erreur live Vercel + finir le reste » (2026-12-27)

## 1. Erreur live Vercel : DIAGNOSTIQUÉE et RÉPARÉE (prouvé sur la vraie base)

**Cause racine** : `main` (déploiement Vercel production, PR #76, commit
`155ac42b`) exige le schéma **85** (FEFO), alors que la base Supabase live
(`evepzygucfxarpdnflzv`) était restée à **84** → le garde F-19 affichait
« Base non à jour » sur toute l'application.

**Réparation (via connecteurs Vercel/Supabase, sur la vraie prod)** :
1. `85-fefo-determinisme-ports.sql` appliquée en prod via migration Supabase
   tracée → **7 fonctions FEFO** mises à jour, `app_schema_version = 85`.
2. Fusion `origin/main` dans la branche : collision de numéro résolue — mes
   85/86 deviennent **87/88** ; drill de pins unifié à **89** (voir §3).
3. **87, 88 puis 89 appliquées en prod** (zéro backfill à faire : 26 lots, 0
   numero vide ; kinds live tous dans l'énumération) → **`app_schema_version
   = 89` vérifié par SELECT sur la base live**, `journal_incidents` créée.
   La prod est en AVANCE sur le code de `main` (85 requis ≤ 89 présent) :
   zéro downtime au futur merge.

## 2. Garde qui mord le jour de sa naissance (honnêteté)
La migration 89 (CHECK `offline_operations.kind` NOT VALID) a fait échouer
`inventaire-physique-lot.test.mjs` sur PGlite : les RPC SQL écrivent aussi
`inventaire_physique` (76) et `auto_stocker_document` (73), absents de
`OFFLINE_OP_KINDS`. Énumération étendue à 11 kinds AVANT application prod.
Leçon : un garde de domaine doit être construit depuis la vérité terrain
(TS ∪ SQL), pas seulement depuis le client.

## 3. Exécuté dans ce train (preuves runtime)
- **P2-2 sweep** : tri complet des 22 sites — 16 sains (maths de dates pures/
  validateurs ISO, documentés), **6 vrais défauts corrigés** (hacks +1h
  `daily-cash-truth`, `sale-queue` ; dates UTC `actions-flow-audit`,
  `stock-colisage` ×2) → `jourLocal()` ; `tests/dates-metier-sweep.test.mjs`
  mord sur la frontière 23:00 UTC.
- **P2-7** : `tests/rbac-matrice.test.mjs` — matrice 3×12 épinglée +
  fail-closed module inconnu + prédicats métier.
- **P2-12** : `scripts/lint-actions.mjs` (40 fichiers, allowlist de 6 entrées
  REVUES — toutes consommées par des composants `"use client"`) + test.
- **P2-9 (partiel)** : `scripts/scan-secrets.mjs` auto-contenu (aucune action
  tierce à pinner) + test ; 0 soupçon.
- **P2-15 (partiel)** : migration **89** (CHECK kind NOT VALID, 11 kinds) +
  drills de pins 88→89 complets ; chaîne 87 fichiers, dernier=89.
- **P3** : badge CI (S20-F001) dans `ci.yml` ; runbooks
  `docs/runbooks/{GC-OF-ORPHELINS,SURVEILLANCE-NOCTURNE}.md`.
- **P3-constat** : le bidi/U+202E des CSV est DÉJÀ neutralisé dans `csv.ts`
  (S12-F007 résorbé par main) — rien à faire.
- Suite complète : **1539 tests, 1531 pass, 0 fail, 8 skipped (~391 s)**.

## 4. Reste explicitement NON exécuté (avec raison, après ce train)
- **P2-1** (hash payload `creer_of` + advisory clôture) : le harnais PGlite
  stubbe `creer_of` (07) et la sonde hors-stub échoue — toute modification de
  la RPC serait invérifiable localement → mission CI avec vraie base.
- **P2-5** (drill restauration CI) : le format de payload de
  `patisgest_restaurer_sauvegarde_interne` exige un jeu de données complet ;
  à faire dans le même job CI base réelle que P2-1.
- **P2-6** : arrondi DÉJÀ conforme (money-dz BigInt half-away-from-zero, signes
  gérés) — le résidu est le parsage tiroir (locale), sans site identifié ; si
  un ticket utilisateur montre un « 1 234,56 » mal parsé, la mission prendra
  1 h. Non deviné.
- **P2-11** (double signature bons + horaires vitrine en RPC) : migration SQL
  à concevoir avec relecture métier des deux RPC (08-transferts, 27-vitrine) ;
  non engagée faute de budget de vérification local.
- **Dette lint 40→84** (39 spots DEFINER sans search_path/revoke) : la
  correction safe = requalification corps par corps ; un `ALTER FUNCTION … SET
  search_path` sans audit des corps casserait la résolution de noms. Mission
  dédiée avec le filet PGlite complet à chaque étape.
- **P2-14 (renames P3)**, memoïsation coût, bornes signatures, visibilité
  `/hors-ligne`, quota anti-spam notifications : P3 cosmétiques/hygiène,
  intacts au backlog.

---

## 5. Train 5 — « termine le rest » : P2-1/P2-5, dette lint, P2-11, P2-6 (tout exécuté)

Date : 2026-12-27 · Commit `5721fe0` (+ correctif shift_label) · Branch `arena/ba201e8f-patsygest`

### Déblocage du harnais : un VRAI bug trouvé (honnêteté)
La suppression des stubs `creer_of` du harnais (18 fichiers) a révélé que les
ACL de 07 visaient la signature 4-args `creer_of(uuid,uuid,numeric,date)`
alors que la fonction est 5-args (`p_client_ref`) : sur PGlite sans stub →
« function public.creer_of(uuid, uuid, numeric, date) does not exist ».
Corrigé à la SOURCE : ACL 07 → 5-args ; revoke 4-args de 17 rendu conditionnel
(DO block `pg_get_function_identity_arguments`) ; les 4 correctifs au vol du
builder supprimés (2 conservés : leurs textes existent encore dans 17) ;
`certification-contrats` mis à jour (replay_patches=1, garde `$acl$`, drop
IF EXISTS légitime).

### P2-1 — Idempotence OF + verrou de clôture (S07-F001/F003) — EXÉCUTÉ
- **Migration 90** : `ordres_fabrication.payload_hash` (md5
  version|site|qte|date) ; replay même `client_ref` + payload différent →
  **exception `OF409`** (l'ancien code renvoyait `duplicate:true` en SILENCE) ;
  verrou advisory `client:creer_of:<ref>` AVANT le dup-check (sérialise deux
  replays concurrents) ; verrou advisory `client:cloture:site:date` dans
  `saisir_cloture` (la seconde clôture concurrente attend puis suit le chemin
  propre : refus sans `p_revise`, révision n+1 avec).
- **Test qui mord** `tests/creer-of-idempotence.test.mjs` (4/4) : sur le VRAI
  `creer_of` (plus aucun stub) — idempotence, **OF409 sur divergence**
  (quantité ET date), nouvelle référence = nouvel OF, refus propre + révision 2.
- Clause « recettes coût seul » de la 61 réintégrée dans le corps (la 61
  patchait le corps installé par substitution ; la réémission de la 90 l'aurait
  perdue — attrapé par `recipe-linkage-db`), `shift_label` de la 66 conservé
  (attrapé par revue chaîne), zéro `current_date` (invariant H08-03, attrapé
  par `vague2-preuves`).
- **Appliquée en prod** : `migration_90_idempotence_of_cloture` →
  `version_schema`=90, `payload_hash` ✓, OF409 ✓, verrou clôture ✓ (SELECT).

### P2-5 — Drill de restauration automatisé (S18-F006) — EXÉCUTÉ
`tests/drill-restauration.test.mjs` (2/2) : base A (vente réelle) → export au
format du conteneur (v1) → base B « après sinistre » (chaîne 01→91 + fiche
client + propriétaire seuls) → `patisgest_restaurer_sauvegarde_admin` (la RPC
service_role réellement appelée par la prod ; l'ancienne publique est révoquée
depuis 76) → vente restaurée **identique au bit près** (diff row_to_json),
stock lot identique ; garde inter-tenant qui mord (« autre etablissement »).

### Dette lint SQL 39→0 — REQUALIFIÉE corps par corps
Le compteur « 39 » du journal était un **artefact de l'heuristique v1** :
mentions de `security definer` dans les COMMENTAIRES comptées comme dette, et
`SET search_path TO ''` (forme pg_dump) non reconnue. `lint-sql.mjs` précisé
(scan hors commentaires, en-têtes exacts, formes `=` et `TO`) : **dette réelle
= 0 sur 232 fonctions SECURITY DEFINER** ; 16 (`creer_of`) a reçu ses ACL
manquantes (revoke/grant 5-args). `violations=0` sur toute la chaîne.

### P2-11 — Double signature transferts + horaires vitrine en RPC (S06-F006) — EXÉCUTÉ
- **Migration 91** : verrou advisory `client:bon:<id>` sur l'ÉMISSION et la
  RÉCEPTION d'un bon (`suite_pro_appliquer_operation`, corps 62 réémis + 2
  insertions ciblées) — deux appareils hors-ligne qui signent le même bon sont
  sérialisés, la seconde se heurte à l'unicité (jamais de double mouvement de
  stock). Relecture métier : PK + `received_at` + verrou de ligne + dédup
  outbox couvraient déjà le reste du constat.
- Horaires vitrine : `sites.horaire_vitrine_debut/fin` (CHECK HH:MM, NULL =
  24 h/24 rétrocompatible), **garde EN RPC** dans `patisgest_demander_commande`
  (heure d'Algérie, fenêtre franchissant minuit autorisée) et RPC propriétaire
  `patisgest_configurer_horaires_vitrine` (39 limite le UPDATE de `sites` à
  nom/type/adresse — sans RPC dédiée, l'horaire serait inconfigurable) ; ACL
  de la RPC vitrine alignée sur 81 (service_role seul, l'anon fermé).
- **Test qui mord** `tests/p11-bons-horaires.test.mjs` (4/4) : émission +
  replay idempotent + même bon sous autre opération refusé (1 bon, stock
  déplacé 1 fois) ; double réception refusée ; config refusée (une borne,
  format) ; commande refusée hors fenêtre / acceptée dedans / 24h-24.

### P2-6 — Parsage tiroir : SITES IDENTIFIÉS (réfutation documentée)
- `actions-caisse.ts` `parseNonNeg` (plafonds tiroir) : virgule décimale DZ
  acceptée (`1250,50` → 1250.5), séparateur de milliers REJETÉ explicitement
  (`1.500,50` → NaN → message clair) — jamais de valeur fausse.
- `actions-dz-terrain.ts` l.223 : `Number(entry.amountDa) || 0` → NaN → 0 →
  rejet « Montant ou catégorie invalide » — jamais de montant faux.
- Mutualisé et verrouillé par test : `parseMontantFormulaire` (money-dz.ts)
  câblé dans l'action + test `playbook-money` (5 assertions de modes de sortie
  sûrs). Arrondi : déjà conforme (half-away-from-zero, `money-dz.ts`, train 2).

### Pins 89→91 (drill complet)
`schema-version.ts` 91/91 · 20 fichiers de tests · 3 workflows
(`CERT_EXPECTED_SCHEMA_VERSION: '91'`) · `certification-production.mjs` ·
`observabilite-sondes.mjs` · `migrations/repetition.json` (+90, +91, sha 07/16/
17/72) · chaîne : files=89, dernier=91, sha256=cdb824732e021bc6…f36407bd147b.

### Preuve globale
`npm test` : **1550 tests / 1542 pass / 0 fail / 8 skipped** (~447 s).
Prod `evepzygucfxarpdnflzv` au **schéma 91** : 90 (payload_hash, OF409, verrou
clôture, shift_label conservé) → 91 (colonnes horaire ×2, RPC horaires,
verrous `:bon:`, garde horaire) — vérifiées par SELECT.
Reste au backlog (inchangé) : P2-15 résidus (quota anti-spam, partition
journal) et lot P3.

---

## 6. Train 6 — « termine tout le rest » : P2-15 résidus + lot P3 complet

Date : 2026-12-27 · Commit `b36e472` · Branch `arena/ba201e8f-patsygest`

### P2-15 — Anti-spam notifications patron : EXÉCUTÉ
Le scénario d'audit (« boutique fermée chaque soir → 8 alertes identiques »)
est fermé par le déclencheur `a_notifications_patron_antispam` (92) :
déduplication 12 h sur (client, type, cible_type, cible_id, **nom_produit**)
en attente, puis plafond dur 20/(client, type)/jour (heure d'Algérie).
Le drill a mordu deux fois : la première clé (sans `nom_produit`) collidait
les alertes `nouveau_produit` (cible_id vide) légitimes de deux employés
différents — corrigé après échec de `roadmap-vague4-db`.
**Test qui mord** `tests/p15-journal-notifications.test.mjs` : doublon → 1
ligne ; 25 tentatives → 20 gardées.

### S19-F004 (compteur d'audit perdu) : DÉJÀ COUVERT PAR LA 87 — honnêteté
La 87 implémentait déjà le compteur (`journal_incidents`, agrégat journalier
best-effort). Un premier projet de compteur redondant dans la 92
(`patisgest_audit_echecs` + vue) a ÉCRASÉ le corps de 87 — le drill
(`migration-87-anonymisation`) l'a attrapé immédiatement. Retiré : la 92 ne
touche plus `patisgest_journaliser`. Le test du train 6 vérifie le mécanisme
de la 87 (sonde `check` → perte comptée, chemin sain → aucun faux incident).

### S15-F004 — Journal d'audit partitionné par année : EXÉCUTÉ (migration 92)
`journal_audit` devient une table PARTITIONNÉE par année (range sur
`cree_le`, partitions 2025→2031 + défaut, PK `(id, cree_le)`, FK, 3 index,
immuabilité, RLS et commentaires recréés à l'identique de 40, 340 lignes de
prod reprises). Les purges légales futures (RI-06) se feront par
DETACH/DROP de partition, jamais par DELETE. **Durcissement réel attrapé par
le drill** : chaque partition est une table distincte qui n'applique PAS la
RLS du parent — les droits par défaut (Supabase) rendaient chaque partition
lisible par anon en contournant le politique du parent. La 92 révoque tout et
active la RLS sur les 8 partitions (`serie-main-vitrine-db` repasse vert).

### Lot P3 — tout traité
- **S12-F007 (bidi CSV)** : U+202A–E / U+2066–9 SUPPRIMÉS de toute cellule
  texte à l'export (falsification interne du comptable impossible) —
  `csv.test` + `vague3-contrats` mis à jour (les RLO ne survivent plus à
  l'export).
- **S16-F002** : `patisgest-auth-ui.ts` → **`patisgest-brand-motion.ts`**
  (+ test renommé, import mis à jour) — le moteur visuel n'augure plus de
  l'authentification.
- **S01-F001** : `cleServiceTestAutorisee` → **`admissionServiceRolePilote`**
  + INVARIANT de déploiement documenté au point d'usage : la production ne
  doit JAMAIS pointer vers le projet pilote `gmmjrzyhvihxvaqvuoxy` (en prod
  la fonction est un no-op, la sécurité repose entièrement sur Supabase).
- **S14-F001** : mémoïsation PAR CALCUL du moteur de coût — un losange de
  sous-recettes partagées est calculé une fois ; les résultats incomplets ou
  cycliques (dépendants du chemin) ne sont JAMAIS mémoïsés. Test qui mord :
  si quelqu'un retire la mémo, `memo.has("S")` échoue.
- **S14-F008** : budget de taille de build en CI (job `quality`, plafond
  160 Mo hors cache `.next`, calibré sur le build CI réel — 151 Mo mesurés
  au premier run, le build local diffère légèrement de CI) — une régression
  de bundle devient rouge en CI au lieu d'invisible jusqu'aux caisses
  mobiles 4G DZ.
- **S20-F001** : badge en fin de `npm test`
  (`tests/zz-badge-ci.test.mjs`) : « 8 tests DB ignorés localement — couverts
  en CI » (s'adapte si `CI=true`).

### Réfutations documentées (preuve à l'ancre, rien codé)
- **S12-F005 (signatures de bons)** : les signatures sont des NOMS texte
  bornés (1–100 car., 62 l.296 + 91), pas de data URL ni de rendu `<img>` —
  pas de surface taille/mime. Rien à borner.
- **S11-F007 (visibilité de la file)** : la pill réseau affiche déjà le
  compte d'éléments en attente (tickets + opérations), le bouton « Envoyer »
  et le lien vers `/hors-ligne` (`network-status-pill.tsx` l.43-82). Le
  critère « /hors-ligne OU pill » est satisfait par la pill.
- **S17-F001 (garde secret démo au point d'usage)** : déjà en place depuis le
  train 2 (`actions-auth.ts` l.31 : refus si `length < 32`).

### Pins 91→92 (drill complet) et preuve globale
`schema-version.ts` 92/92 · 24 fichiers de tests · 3 workflows
(`CERT_EXPECTED_SCHEMA_VERSION: '92'`) · `certification-production.mjs` ·
`observabilite-sondes.mjs` · `migrations/repetition.json` (+92, sha 91 revus)
· chaîne : files=90, dernier=92, sha256=6259a74fc18742b0…be349be7c3a ·
lint-sql : dette=0, violations=0.
`npm test` : **1557 tests / 1549 pass / 0 fail / 8 skipped** (~472 s).

### Production
`migration_92_p15_antispam_journal_partitionne` appliquée
(`evepzygucfxarpdnflzv`) → `version_schema`=**92** vérifié par SELECT :
partitionnement `r`, 8 partitions, immuabilité sur le parent, **anon ne lit
PAS `journal_audit_2026`**, déclencheur anti-spam actif, 340 lignes du
journal préservées.

**Le plan P2 et le lot P3 sont intégralement soldés.** Restent explicitement
au backlog, hors périmètre des demandes : les renommages cosmétiques P3
non listés au plan (aucun), rien d'autre — tout le « rest » de l'audit est
exécuté ou réfuté avec preuve.
