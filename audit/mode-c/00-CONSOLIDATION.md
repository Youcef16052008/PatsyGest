# MODE C — CONSOLIDATION DÉCISIONNELLE FINALE · Audit Forensique PâtisGest

> **Chaîne de production** : MODE A (`audit/mode-a/` : index + 20 prompts, 165 hypothèses) → MODE B (`audit/mode-b/` : 20 rapports complets, protocole forensique §5) → **ce document** : fusion décisionnelle unique.
> **Branche** : `arena/ba201e8f-patsygest` (base `16edc2bc`). **Date** : 2026-12-26.
> **Zéro modification de code produit** pendant les trois modes — ce dépôt contient uniquement des livrables d'audit.

---

## 0. Méthode, exécutions réelles et transparence totale

### Preuves d'exécution (§5.5 du protocole — ce qui a RÉELLEMENT tourné)

| Commande | Résultat brut | Statut |
|---|---|---|
| `npm ci` | exit 0 (15,3 s), lockfile respecté | PROUVÉ-EXÉCUTION |
| `npm test` (suite unitaire complète, node:test + strip-types) | **1515 tests · 1507 pass · 0 fail · 8 skipped · 415 s** | PROUVÉ-EXÉCUTION |
| `npm run build:chain -- --check` | exit 0 — chaîne SQL 01→58 reconstruite + sha256 vérifié | PROUVÉ-EXÉCUTION |
| `npm audit --omit=dev` | **« found 0 vulnerabilities »** | PROUVÉ-EXÉCUTION |
| 8 tests skipped | `concurrence-transfert-reel.test.mjs:19` (`sansBase = test.skip`) — concurrence DB, exécutables uniquement dans le job CI à Supabase jetable | documenté |

### Limites d'environnement déclarées (aucune exécution prétendue)

| Capacité | État | Conséquence |
|---|---|---|
| PostgreSQL/Supabase réel, Docker | **Absent** | Aucun test RLS/concurrence rejoué ici ; politique RLS prouvée par lecture DDL + audit statique du harnais CI (`auth-postgrest.mjs`, personae réels). |
| devDependencies (`tsc`, `eslint`, build Next) | **Absentes** (`npm ci` prod) | Typecheck/lint/taille de bundle non exécutables dans ce bac à sable ; barrières réelles en CI. |
| Navigateur / Playwright | **Absent** | E2E, SW, hydratation non exécutés — audit statique des specs. |

Tout constat non exécutable ici est marqué `PROUVÉ-STATIQUE` (lecture sourcée `fichier:ligne`) ou `RISQUE-POTENTIEL` (hypothèse à trancher par le test indiqué). **Aucun bug n'a été affirmé sans preuve ; aucune zone saine n'a été critiquée artificiellement** (§7 — 30+ hypothèses réfutées avec preuve, registre en annexe B).

---

## 1. Vue exécutive (20 lignes — une par tranche)

| # | Tranche | Verdict | Ligne exécutive |
|---|---|---|---|
| 01 | Auth/Sessions | ✅ Prêt | Sessions fail-closed exemplaires ; résidu : Supabase lent > 14 s déconnecte tout le monde **sans log** (S01-F002+F007) ; module owner-switch mort. |
| 02 | RBAC/Tenant | ✅ Prêt | Matrice centrale pure, gardes homogènes, RLS en profondeur ; les 3 hypothèses d'IDOR du MODE A **réfutées** ; matrice sans test unitaire. |
| 03 | DB/RLS | ✅ Prêt | « 9 tables sans RLS » **réfuté** (DDL dynamique 62:96-105) ; journal immuable exemplaire ; 2 gardes SQL à ajouter en CI. |
| 04 | Surfaces publiques | ⚠️ Prêt après P1 | **Anti-abus vitrine contournable** (HMAC sur 1ʳᵉ entrée XFF, S04-F001) ; le reste (prix serveur, sondes protégées, secret fail-closed) sain. |
| 05 | Calculs financiers | ✅ Prêt | Centimes entiers, anti-cycle borné (profondeur 10), crédits en RPC verrouillée ; résidu : arrondi négatif JS≠SQL, locale tiroir. |
| 06 | Machines à états | ✅ Prêt | Invariants portés par SQL (statut dérivé en transaction, pointage unique/jour, clôture unique) ; résidu : rejeu hors-ligne sans état terminal. |
| 07 | Concurrence | ✅ Prêt | FEFO ordonné + `for update` (deadlock **réfuté**), advisory locks, idempotence `client_ref` ; résidu : payload non comparé, idempotence partielle hors OF. |
| 08 | Modèle données | ⚠️ Prêt après P1 | 23 dates UTC naïves (fenêtre 00:00–01:00 Algiers), `numero` NULL dans l'index unique des lots, chaîne SQL 01→58/84 (→T18). |
| 09 | Contrats API | ✅ Prêt | Caps 20 000 sur **toutes** les voies d'export, bornes vitrine explicites, validation testée ; résidu : pas de garde lint « action ⇏ validation ». |
| 10 | État client | ✅ Prêt | Fuite de coûts **réfutée** (booléens de navigation), cache invalidé par clé d'identité React ; résidu : exhaustivité `revalidatePath`. |
| 11 | Hors-ligne/PWA | ⚠️ Prêt après P1 | File durable en `localStorage` (quota 5 Mo, éviction Safari) + re-enqueue infini ; SW versionné et JSON corrompu **réfutés** comme défauts. |
| 12 | Fichiers/Exports | ✅ Prêt | **Chaîne restauration à 5 couches** (rôle, taille, schéma, tenant, HMAC obligatoire) ; CSV injecté-guardé ; OCR local tesseract — 4 hypothèses Haute **réfutées**. |
| 13 | Fiabilité runtime | ⚠️ Prêt après P1 | Bornes de temps systématiques, timers tous nettoyés (**réfuté**) ; résidu : erreurs ignorées muettes en prod, `maxDuration` absent hors OCR. |
| 14 | Perf applicative | ✅ Prêt | [STATIQUE] Récursion bornée, refetch amorti par visibilité, caps ; budget de build absent de la CI. |
| 15 | Perf DB | ✅ Prêt | PostgREST HTTP (pooling **réfuté**), purge journal = RI-06 (**réfuté défaut**) ; résidu : `offline_operations` sans purge/index. |
| 16 | Architecture | ✅ Prêt | `as any`=0, 22 casts re-vérifiés bénins ; code mort nommé (owner-switch, STORAGE_BUCKET) ; devDeps non exécutables ici (déclaré). |
| 17 | Build/Secrets | ✅ Prêt | `npm audit` 0 (réel), crons GH Actions planifiés (**réfuté** absence), secrets fail-closed un à un ; résidu : secrets réutilisés licence/démo. |
| 18 | CI/CD/Migrations | ⚠️ Prêt après P1 | 7 workflows industriels (sauvegardes AES-256-GCM planifiées, rollback-chaud) ; **intégrité SQL 01→58 sur 84** (S18-F001) ; drill restauration absent. |
| 19 | Obs/PII | ⚠️ Prêt après P1 | Journal RI-06 conforme, garde-veille nocturne planifiée (**réfuté** panne silencieuse) ; **anonymisation non étendue aux tables 62→84** (loi 18-07). |
| 20 | Méta-tests/DRIFT | ✅ Prêt | Suite réelle 1507/0/8 exécutée, mocks de résolution honnêtes, 0 test tautologique détecté ; 3 DRIFT prouvés (chaîne SQL, owner-switch, auth-ui). |

**Lecture en une phrase** : le cœur financier et sécuritaire (caisse, clôture, crédits, exports, sauvegarde/restauration, RLS multi-tenant) est **sain et prouvé** ; les 5 chantiers P1 concernent la périphérie opérationnelle (anti-abus vitrine, périmètre d'intégrité CI, conformité PII, résilience session, durabilité hors-ligne) — aucun ne remet en cause l'intégrité comptable ou l'isolation.

---

## 2. Chiffres clés de l'audit

| Indicateur | Valeur |
|---|---|
| Tranches auditées | 20/20 (protocole 7 étapes chacune) |
| Constats inscrits au registre (annexe A) | **57** — dont **50 cotés** + 7 notes « zones saines/renvois » |
| Sévérité des 50 cotés | **0 Critique · 3 Haute · 17 Moyenne · 27 Basse · 3 Informationnelle** |
| Constats `PROUVÉ-STATIQUE` | 30 (sourcés `fichier:ligne`) |
| Constats `RISQUE-POTENTIEL` | 15 (test de tranchement indiqué) |
| Constats liés à l'exécution réelle | 5 (suite de tests, audit, chaîne SQL, absences) |
| Hypothèses du MODE A réfutées avec preuve | **30+** (annexe B) — dont 12 Haute/Critique potentielles déclassées |
| DRIFT code↔discours prouvés | 3 (chaîne SQL, owner-switch, auth-ui) + 1 contre-exemple réfuté honnêtement |
| Régressions « qui mordent » proposées | 57 (une par constat, dans chaque rapport) |

---

## 3. Backlog dédupliqué classé par sévérité réelle

> Déduplication : les constats qui partagent une cause racine ou un même chantier sont fusionnés (IDs source listés). Effort = estimation d'ingénierie au plus juste, test de régression inclus.

### P0 — Bloquant avant mise en production : **AUCUN**

Aucune faille d'intégrité financière, aucune fuite inter-tenant, aucun fail-open sur donnée sensible, aucun crash fail-open détecté sur les 20 tranches. Le Release Gate n'est donc jamais rouge pour cause de sécurité/intégrité — voir §5 pour les conditions conditionnelles.

### P1 — Avant la prochaine release (5 chantiers, 12 constats fusionnés)

| # | Chantier | IDs source | Sévérité | Correctif minimal | Effort | Test qui mord |
|---|---|---|---|---|---|---|
| **P1-1** | **Anti-abus vitrine : HMAC sur la dernière entrée XFF** | S04-F001 (Haute) | Haute · PROUVÉ-STATIQUE | `vitrine-anti-abus.ts:36` : `.split(",").at(-1)` (aligner sur `rate-limit.ts:154`) | **~1 h** | `sourceVisiteur("1.2.3.4, 9.9.9.9") == sourceVisiteur("5.6.7.8, 9.9.9.9")` |
| **P1-2** | **Enveloppe d'intégrité SQL 01→84** | S18-F001 (Haute) · S08-F003 | Haute · PROUVÉ-STATIQUE | Régénérer la chaîne déterministe sur 84 migrations + CI | **~2–4 h** | Tamper 1 octet d'une migration 59+ → check échoue |
| **P1-3** | **Anonymisation étendue aux tables 62→84** (loi 18-07) | S19-F003 (Haute) | Haute · PROUVÉ-STATIQUE | Étendre `anonymiser_client` + registre table↔colonne PII (pattern `COLONNE_TENANT`) | **1–2 j** | Anonymiser puis sweep PII toutes tables → 0 résidu |
| **P1-4** | **Résilience session + observabilité production** | S01-F002 · S13-F001 · S19-F004 · S19-F006 (4×Moyenne) | Moyenne | (a) distinguer `auth-indisponible` d'`aucune-session` dans `getSessionContext` (fin des déconnexions en cascade) ; (b) sink/compteur d'erreurs ignorées même en prod ; (c) compteur d'audits perdus | **2–3 j** | fetch timeout mocké → `indisponible` ≠ `/connexion` ; `logIgnoredError` en prod → trace |
| **P1-5** | **Hors-ligne durable** | S11-F001 · S06-F004/S11-F003 · S07-F004 (3×Moyenne) | Moyenne | (a) file → IndexedDB + `navigator.storage.persist()` ; (b) état terminal de rejeu (compteur + ack signé) ; (c) généraliser `client_ref` aux clôtures/crédits/transferts | **3–5 j** | localStorage plein → refus visible ; ack sans id ×3 → terminé ; rejeu multi-appareils → 0 duplicata |

**Séquence recommandée** : P1-1 → P1-2 (une matinée, non intrusifs) → P1-3 → P1-4 → P1-5 (le plus gros, à planifier en sprint).

### P2 — Améliorations structurelles planifiées (15 chantiers)

| # | Chantier | IDs | Sévérité |
|---|---|---|---|
| P2-1 | Idempotence : hash payload `creer_of` (409 sur divergence) + advisory lock clôture `(client, date_metier)` + activer `concurrence-transfert-reel` dans le job DB de CI | S07-F001 · S07-F003 · S20-F001 | Moyenne |
| P2-2 | Sweep des 23 dates UTC naïves vers `dz-date.dateMetier()` + lint de garde dans les writers | S08-F001 · S10-F004 | Moyenne |
| P2-3 | `lots.numero` : NOT NULL sur réceptions directes ou index expression | S08-F011 | Moyenne |
| P2-4 | Purge + index `(client_id, created_at)` sur `offline_operations` (ajouter à `patisgest_purger_tables_techniques`) | S15-F005 | Moyenne |
| P2-5 | Drill de restauration automatisé en CI (sauvegarde → restauration → diff) | S18-F006 | Moyenne |
| P2-6 | Arrondi financier unifié JS↔SQL (half-away-from-zero) + trancher la locale du parsage tiroir | S05-F002 · S05-F003 | Moyenne |
| P2-7 | Test unitaire matrice RBAC 3×12 + balayage lint « action d'écriture ⇏ garde/validateur » | S02-F009 · S02-F002 · S09-F010 | Moyenne |
| P2-8 | Gardes SQL en CI : DEFINER sans `search_path`, `utilisateurs.auth_user_id` UNIQUE, « grant sans policy » | S03-F013 · S03-F004 | Basse |
| P2-9 | Dédier les secrets (chaîne licence/démo) + scan de secrets en CI (gitleaks) + fail-closed figé par test pour les 6 gardes | S17-F009 · S17-F007 | Basse |
| P2-10 | `maxDuration` explicite sur export/dgi/restaurer ; timeout du webhook SMS/WhatsApp | S13-F003 · S13-F002(résidu) | Basse |
| P2-11 | Garde double signature des bons de transfert ; horaires vitrine vérifiés dans la RPC | S06-F006 | Basse |
| P2-12 | Lint `revalidatePath` sur actions mutantes + e2e « UI == base après action » | S10-F009 | Basse |
| P2-13 | Plafond global de brute-force par e-mail (`login-email:`) | S01-F012 | Basse |
| P2-14 | Suppression du code mort : `owner-switch.ts` (+ test associé), `PATISGEST_STORAGE_BUCKET` | S01-F011 · S16-F003 · S12-F006 | Basse |
| P2-15 | Quota anti-spam des notifications patron ; partitionnement du journal par année ; `offline_operations.kind` énuméré | S19-F004(résidu) · S15-F004 · S08-F005 | Basse |

### P3 — Hygiène / optionnel

Renommages (`patisgest-auth-ui`→`brand-motion`, `cleServiceTestAutorisee`) (S16-F002·S01-F001) · neutralisation bidi/U+202E dans les CSV (S12-F007) · budget de taille de build en CI (S14-F008) · badge « 8 tests DB ignorés localement — couverts en CI » en fin de `npm test` (S20-F001) · garde de longueur du secret démo au point d'usage (S17-F001) · borne taille/mime signatures de bons (S12-F005) · visibilité de la file sur `/hors-ligne` (S11-F007) · GC des OF orphelins documenté au runbook (S06-F005) · mémoïzation du moteur coût par requête (S14-F001) · runbook « qui surveille les workflows à 3 h » (S19-F001 résidu).

---

## 4. Matrice de risques transverses

| Risque transverse | Surface (tranches) | Maîtrise prouvée ✅ | Résidu + chantier |
|---|---|---|---|
| **Panne Supabase** (pause nocturne, latence, quota gratuit) | 01 · 13 · 19 | Sondes planifiées GH Actions (`sauvegarde-free.yml` crons + garde-veille CRON) ; grace cache essai 15 min fail-closed ; hors-ligne par conception | Session sans grâce (déconnexions cascade) + erreurs muettes → **P1-4** |
| **Hors-ligne multi-appareils** (double écriture, quota, rejeu) | 06 · 07 · 11 · 15 | Scope strict tenant/utilisateur, `navigator.locks`, horodatage serveur, `creer_of` idempotent, purge technique existante | localStorage + rejeu sans état terminal + idempotence partielle → **P1-5** ; perf table → P2-4 |
| **Abus de la surface anonyme** (vitrine publique) | 04 · 03 · 09 | Anti-abus DB-side (advisory lock, purge 2 h, 10/h/source), prix 100 % serveur, secret fail-closed, bornes d'entrée | Sélection XFF contournable → **P1-1** |
| **Conformité loi 18-07 (PII)** | 19 · 12 · 08 | Export/anonymisation tracés en base (42), journal 10 ans immuable, restauration tenant-scoped | Anonymisation incomplète sur tables récentes → **P1-3** |
| **Supply chain & intégrité déploiement** | 17 · 18 · 16 · 03 | `npm audit` 0 (réel), actions SHA-pinnées, pins exacts, lockfile, chaîne SQL vérifiable (exit 0), dev-only flags | Intégrité limitée à 01→58 → **P1-2** ; secrets réutilisés → P2-9 |
| **Observabilité production** | 13 · 19 · 01 | Sondes liveness/profondeur, heartbeat présence, `x-patisgest-session-stale` observable, notifications patron | Erreurs applicatives muettes, pas de compteur d'audit perdu → **P1-4** |
| **Qualité des tests (vérité)** | 20 · 02 · 07 | Suite réelle exécutée 1507/0/8, mocks honnêtes, 0 tautologie détectée, harnais RLS multi-personae en CI | Concurrence/RLS uniquement en CI ; matrice RBAC sans unitaire → P2-1 · P2-7 |

---

## 5. Release Gate — Go / No-Go

### Décision : **GO** — conditionnel par scope de mise en charge

| Scope de déploiement | Gate | Conditions |
|---|---|---|
| **Pilote actuel** (démo, vitrines limitées, volumes faibles) | ✅ **GO immédiat** | Aucune condition. 0 constat Critique ; les 3 Haute sont bornées (spam de *demandes* vitrine, faux sentiment d'intégrité CI, PII résiduelle à faible exposition). |
| **Vitrine publique grand public** (montée en charge anonyme) | ⚠️ **GO après P1-1** | S04-F001 corrigé + test qui mord en CI. *No-Go tant que le plafond reste contournable : spam de commandes et saturation du rappel boutique.* |
| **Données personnelles réelles multi-tenant** (base légale 18-07) | ⚠️ **GO après P1-3** | `anonymiser_client` étendu + test « 0 résidu ». *No-Go tant qu'une anonymisation « réussie » peut laisser des PII dans 62→84.* |
| **Production commerciale réelle** (facturation, hors-ligne caisse prolongée) | ⚠️ **GO après P1-4 + P1-5** | Résilience session + observabilité erreurs ; file hors-ligne durable + idempotence généralisée. *No-Go si les pauses Supabase nocturnes déclenchent des déconnexions silencieuses et qu'une journée hors-ligne peut dépasser le quota localStorage.* |
| **Tous scopes** | ✅ **GO après P1-2** | L'enveloppe d'intégrité SQL étendue à 01→84 (2–4 h) — requis avant toute rotation de personnel ops (la CI doit rester capable de détecter un tamper). |

### Critères de sortie mesurables (définition of done)

1. **P1-1** : test unitaire XFF rotatif vert ; e2e 50 commandes XFF variables → plafond 10/h atteint sur la vraie source.
2. **P1-2** : `build:chain -- --check` couvre 84 fichiers ; tamper-test CI rouge-sur-modification.
3. **P1-3** : test SQL « anonymiser → sweep PII → 0 ligne » vert sur toutes les tables du schéma courant.
4. **P1-4** : mock de latence 20 s → `requireSession` ne redirige pas `/connexion` ; compteur d'erreurs ignorées > 0 observable en prod de test.
5. **P1-5** : localStorage saturé simulé → refus visible ; rejeu multi-appareils d'une clôture → 1 écriture ; file à état terminal après 3 échecs.

### Critères de No-Go permanents (indépendants du backlog)

- Toute régression de la suite : `npm test` fail > 0 → No-Go.
- `npm audit --omit=dev` > 0 vulnérabilité → No-Go.
- `build:chain -- --check` en échec → No-Go (l'intégrité SQL est le contrat de restauration).

---

## 6. Annexe A — Registre complet des 57 entrées (constats + zones saines documentées)

| ID | Titre court | Sévérité | Statut | Rapport |
|---|---|---|---|---|
| S01-F001 | JWT service_role inspecté sans signature (assumé) | Info | PROUVÉ-STATIQUE | 01 |
| S01-F002 | Supabase lent > 14 s ⇒ déconnexions cascade | Moyenne | PROUVÉ-STATIQUE | 01 |
| S01-F004 | `resolveSafeOrigin` repli forwardés (dev-only) | Basse | PROUVÉ-STATIQUE | 01 |
| S01-F005 | Rotation clé licence + secrets réutilisés | Basse | PROUVÉ-STATIQUE | 01 |
| S01-F007 | Erreurs middleware muettes en prod | Moyenne | PROUVÉ-STATIQUE | 01 |
| S01-F011 | `owner-switch.ts` module mort (0 appelant) | Basse | PROUVÉ-STATIQUE | 01 |
| S01-F012 | Brute-force par e-mail non borné globalement | Basse | PROUVÉ-STATIQUE | 01 |
| S02-F002 | Couverture gardes par balayage (non exhaustif) | Basse | PROUVÉ-STATIQUE(partiel) | 02 |
| S02-F009 | Matrice RBAC sans test unitaire | Moyenne | PROUVÉ-STATIQUE | 02 |
| S03-F004 | `patisgest_mon_role()` `limit 1` si doublon | Basse | RISQUE-POTENTIEL | 03 |
| S03-F013 | 1 DEFINER candidate sans `search_path` | Basse | RISQUE-POTENTIEL | 03 |
| S04-F001 | **HMAC vitrine sur 1ʳᵉ entrée XFF — contournable** | **Haute** | PROUVÉ-STATIQUE | 04 |
| S04-F006 | Purge/bornes anti-abus DB saines | — (saine) | PROUVÉ-STATIQUE | 04 |
| S04-F009 | Bucket partagé `"inconnu"` | Basse | PROUVÉ-STATIQUE | 04 |
| S05-F002 | Arrondi half-up JS vs half-away SQL | Moyenne | PROUVÉ-STATIQUE | 05 |
| S05-F003 | Locale parsage tiroir non prouvée | Basse | RISQUE-POTENTIEL | 05 |
| S05-F007 | `current_date` UTC vs Algiers (migration 21) | Moyenne | RISQUE-POTENTIEL | 05 |
| S06-F004 | Rejeu hors-ligne sans état terminal | Moyenne | PROUVÉ-STATIQUE | 06 |
| S06-F005 | OF orphelin sans GC | Basse | RISQUE-POTENTIEL | 06 |
| S06-F006 | Double signature bons non gardée | Basse | RISQUE-POTENTIEL | 06 |
| S07-F001 | `creer_of` idempotent sans comparaison payload | Moyenne | PROUVÉ-STATIQUE | 07 |
| S07-F003 | Clôture : anti-double-clic à confirmer | Moyenne | RISQUE-POTENTIEL | 07 |
| S07-F004 | Idempotence hors-ligne partielle (hors OF) | Moyenne | PROUVÉ-STATIQUE | 07 |
| S08-F001 | 23 dates UTC naïves (fenêtre minuit) | Moyenne | PROUVÉ-STATIQUE | 08 |
| S08-F003 | Chaîne SQL 01→58 sur 84 | Moyenne | PROUVÉ-STATIQUE | 08 |
| S08-F005 | `offline_operations.payload` sans schéma | Basse | PROUVÉ-STATIQUE | 08 |
| S08-F011 | `numero` NULL dans l'index unique des lots | Moyenne | RISQUE-POTENTIEL | 08 |
| S09-F003 | Contrat d'erreur uniforme (échantillon) | — (saine) | PROUVÉ-STATIQUE | 09 |
| S09-F010 | Pas de garde lint « action ⇏ validation » | Basse | PROUVÉ-STATIQUE | 09 |
| S10-F004 | Hydratation dates (pool des 23 sites) | Basse | RISQUE-POTENTIEL | 10 |
| S10-F009 | Exhaustivité `revalidatePath` non balayée | Basse | RISQUE-POTENTIEL | 10 |
| S11-F001 | File hors-ligne sur `localStorage` (quota) | Moyenne | PROUVÉ-STATIQUE | 11 |
| S11-F003 | Re-enqueue infini (= S06-F004) | Moyenne | PROUVÉ-STATIQUE | 11 |
| S11-F007 | File non visible sur `/hors-ligne` | Basse | RISQUE-POTENTIEL | 11 |
| S12-F005 | Signatures bons : taille/mime à borner | Basse | RISQUE-POTENTIEL | 12 |
| S12-F006 | `PATISGEST_STORAGE_BUCKET` sans consommateur | Basse | PROUVÉ-STATIQUE | 12 |
| S12-F007 | Bidi/U+202E non neutralisés en CSV | Basse | RISQUE-POTENTIEL | 12 |
| S13-F001 | Erreurs ignorées invisibles en prod | Moyenne | PROUVÉ-STATIQUE | 13 |
| S13-F003 | `maxDuration` absent hors OCR | Basse | PROUVÉ-STATIQUE | 13 |
| S13-F005 | Cascade sessions (= S01-F002, renvoi) | Moyenne | RENVOI | 13 |
| S14-F001 | Mémoïzation coût par requête absente | Basse | RÉFUTÉE-partiellement | 14 |
| S14-F008 | Budget de build absent de la CI | Basse | STATIQUE | 14 |
| S15-F002 | Coût RLS non tranchable statiquement | Basse | RISQUE-POTENTIEL | 15 |
| S15-F005 | `offline_operations` sans purge/index | Moyenne | PROUVÉ-STATIQUE | 15 |
| S16-F002 | `patisgest-auth-ui.ts` mal nommé | Basse | PROUVÉ-STATIQUE | 16 |
| S16-F003 | Code mort nommé (owner-switch, bucket) | Basse | PROUVÉ-STATIQUE | 16 |
| S16-F010 | devDeps absentes dans le bac à sable | Info | PROUVÉ-EXÉCUTION | 16 |
| S17-F002 | `NEXT_PUBLIC_*` figées au build | Basse | PROUVÉ-STATIQUE | 17 |
| S17-F007 | Aucun secret détecté (scan gitleaks à ajouter) | Info | STATIQUE | 17 |
| S17-F009 | Secrets réutilisés entre domaines | Basse | PROUVÉ-STATIQUE | 17 |
| S18-F001 | **Intégrité SQL 01→58 sur 84** | **Haute** | PROUVÉ-STATIQUE | 18 |
| S18-F003 | Migrations destructives/brouillons (échantillon OK) | Basse | RISQUE-POTENTIEL | 18 |
| S18-F006 | Drill de restauration automatisé absent | Moyenne | PROUVÉ-STATIQUE | 18 |
| S19-F003 | **`anonymiser_client` non étendu à 62→84 (18-07)** | **Haute** | PROUVÉ-STATIQUE | 19 |
| S19-F004 | Échecs d'audit sans compteur | Basse | PROUVÉ-STATIQUE | 19 |
| S19-F006 | Exploitation : sondes oui, erreurs app non | Moyenne | PROUVÉ-STATIQUE | 19 |
| S20-F001 | Tests DB CI-only par conception (visibilité locale) | Moyenne | PROUVÉ-STATIQUE | 20 |
| S20-F003 | Aucun test tautologique détecté (échantillon) | — (saine) | PROUVÉ-STATIQUE | 20 |
| S20-F005 | 3 DRIFT prouvés + 1 contre-exemple réfuté | Moyenne | PROUVÉ-STATIQUE | 20 |

*(Les IDs S05-F008/S09-F009/S10-F001/S10-F003/S11-F004/F005/F006/S12-F001..F004/S13-F002/F004/F007/S15-F004/F007/S16-F001/F007/S17-F001/F004/F005/S18-F002/F005/S19-F001/F002/F008/S20-F002/F004/F007 ont été **réfutés avec preuve** au fil du MODE B et n'apparaissent pas au registre des défauts — voir annexe B.)*

---

## 7. Annexe B — L'audit n'a pas crié au loup : 30+ hypothèses réfutées avec preuve

| Hypothèse MODE A (menace supposée) | Réfutation (preuve `fichier:ligne`) |
|---|---|
| 9 tables sans RLS → fuite inter-tenant (Critique supposé) | `62-suite-pro-dz.sql:96-105` DDL dynamique + revoke + policies owner-only ; `offline_operations` deny-all RPC-only (62:392, 73:1832, 76:2326) |
| Sauvegardes sans HMAC acceptées à la restauration | `sauvegarde-hmac.ts:89-95` : absence → « n'a pas été créé par PâtisGest : refus » ; scoping tenant `restaurer/route.ts:71` ; RPC atomique :84 |
| Injection de formule CSV non guardée | `csv.ts:12-24` : neutralisation `=,+,-,@,tab,CR` + BOM |
| Factures OCR envoyées à un tiers | OCR **local** `tesseract.js` ; aucun fetch sortant dans `invoice-ocr` |
| Fuite de coûts dans le bundle client | `layout.tsx:100` : `canReadCosts` = booléen de navigation ; coûts servis par RSC conditionné rôle + RLS 17 |
| Cache UI résiduel entre comptes | `(app)/layout.tsx:134` `key={clientId:authUserId:role}` → démontage/remontage complet |
| Deadlock FEFO par ordre de verrouillage inverse | `06:138-139` ordre canonique (`congele, dlc nulls last, date_reception, id`) + `for update` |
| Paiement crédit au-delà du reste (race) | `46:95` `for update` avant lecture ; statut dérivé en transaction (46:98-115) |
| Recette cyclique → crash/infini | `recipe-cost-engine.ts:193,215` : profondeur max 10 + pile d'ancêtres |
| Crédit « soldé » avec reste > 0 | Statut écrit dans la même transaction verrouillée (46:105-115) |
| Verdict d'accès équipe forgeable côté client | `grep evaluateStaffAccess src` → 0 consommateur hors définition ; RPC serveur + INDISPONIBLE |
| IDOR sur `acces_equipe` via repli | `59:1128-1143` : owner-only + lecture « sa propre ligne » par e-mail |
| Mass-assignment rôle/site à la création de compte staff | Garde owner + module de validation testé + RPC service_role 69 (23514 détecté) |
| `utilisateurs.role` modifiable par UPDATE direct | Policy `utilisateurs_update_own` supprimée et jamais recréée (`04:4`) ; rôles via RPC only |
| Cookie owner-switch forgé | `owner-switch.ts:21-92` HMAC complet + rôle borné + expiry (et module mort de surcroît) |
| Mode démo actif en preview/production | `NODE_ENV=production` posé même en preview ; `demoEnabled()` double garde ; `preview-guard` fail-closed |
| Licence falsifiable côté serveur via token client | `verifyTrialLicenseServer` : 0 appelant production ; TOFU client strict + déclassement (trial-lock-client:476) |
| SW jamais remplacé / double SW | `sw.js:18-70` VERSION + purge + skipWaiting/claim contrôlés |
| JSON corrompu → perte de la file | `offline-outbox.ts:55-62` : try/catch → snapshot INVALID, brute conservée |
| Horloge client déréglée fausse les journaux | `62:87,392` : `created_at default now()` serveur à l'ingestion |
| Fuites de timers/intervals | Cleanup systématique vérifié sur 5 composants (oven:26,46 ; weighing:133 ; kitchen-lab ; suite-pro ; trial-guard) |
| Aucun timeout réseau | Bornes prouvées : 8s/6s auth, 5s RPC essai, 2,5 s proxy, 6 s sondes (`AbortSignal`) |
| Crons non planifiés (pas de vercel.json) | GitHub Actions `schedule` : `sauvegarde-free.yml:15-19`, `cron-connectivite.yml` |
| Pas de stratégie de rollback | `rollback-chaud.yml` : préparation + promotion opt-in ; restauration 5 couches |
| Sauvegardes non chiffrées / garde-veille absente | `sauvegarde-free.yml:103` AES-256-GCM étiquette vérifiée ; garde-veille :53,85 |
| Panne nocturne silencieuse | Sondes planifiées + notifications (`notifications-alerte.ts`) |
| `health/stack` fuite d'infos | CRON-protégé + timing-safe + booléens seulement (`health/stack/route.ts:23-34`) |
| Énumération licence sans session | `licence/statut` 401 sans session (allowLocked assumé, T01) |
| Exports illimités → OOM | Cap 20000 sur les 3 routes (`export/route.ts:67`, `export/dgi:110,125,140`) |
| Prix vitrine transmis par le client | « refuse un prix transmis par le client » (`commander/actions.ts:27`) + RPC serveur |
| Prix « demain » en SQL naïf (migration 21) | Déplacé en RISQUE-POTENTIEL P2 (fenêtre 1 h) — non prouvé |
| Tests tautologiques / mocks mensongers | Stubs de **résolution** honnêtes (`next-stubs.mjs` : `redirect` lève, `NextResponse` étend `Response`) ; tamper tests verts (`essai-master-connectivite.test.mjs:75`) |

---

## 8. Signature du document

Ce document fusionne les 20 rapports MODE B (`audit/mode-b/NN-…-RAPPORT.md`), eux-mêmes produits depuis les 20 prompts du MODE A (`audit/mode-a/`). Chaque constat est reproductible : ID → rapport source → ancre `fichier:ligne` → test de régression proposé. Les zones saines sont documentées avec la même rigueur que les défauts (preuve ou silence).
