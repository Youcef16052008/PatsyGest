# MODE B — Synthèse de consolidation des 20 tranches

> **Exécutions réelles effectuées (PROUVÉ-EXÉCUTION)** : `npm ci` ✅ · `npm test` → **1515 tests : 1507 pass / 0 fail / 8 skipped** (415 s) · `npm run build:chain -- --check` → **exit 0** · `npm audit --omit=dev` → **0 vulnérabilités**.
> **Limites déclarées** : Docker absent (aucune exécution SQL/RLS réelle ; jobs DB de CI non rejoués) ; devDependencies non installées (`tsc`/`eslint`/build non exécutables) ; pas de navigateur (e2e non exécutés). Tout le reste est `PROUVÉ-STATIQUE` avec ancres `fichier:ligne`.

## Vue exécutive (20 lignes)

| # | Tranche | Verdict | Constats majeurs |
|---|---|---|---|
| 01 | Auth/Sessions | **Prêt prod** | S01-F002 déconnexions si Supabase > 14 s (Moy) ; S01-F007 erreurs silencieuses prod ; owner-switch mort (B) |
| 02 | RBAC/Tenant | **Prêt prod** | 3 hypothèses réfutées (RLS `acces_equipe`, verdict serveur, validation) ; matrice sans test unitaire (Moy) |
| 03 | DB/RLS | **Prêt prod** | Écart RLS 9 tables **réfuté** (DDL dynamique 62:96-105) ; 1 DEFINER candidate sans search_path (B) |
| 04 | Surfaces publiques | **Prêt après P1** | **S04-F001 confirmé** : HMAC sur 1ʳᵉ entrée XFF → plafond vitrine contournable (Haute) |
| 05 | Calculs financiers | **Prêt prod** | Anti-cycle prouvé ; arrondi half-up vs SQL half-away (Moy) ; locale tiroir (B) |
| 06 | Machines à états | **Prêt prod** | Crédits/pointages/clôtures portés par SQL verrouillé ; rejeu hors-ligne sans état terminal (Moy) |
| 07 | Concurrence | **Prêt prod** | FEFO ordonné+`for update` (réfuté deadlock) ; `creer_of` sans comparaison payload (Moy) ; idempotence partielle hors-ligne |
| 08 | Modèle données | **Prêt après P1** | 23 dates UTC naïves (Moy) ; `numero` NULL dans index unique (Moy) ; chaîne 01→58 (→T18) |
| 09 | Contrats API | **Prêt prod** | Caps 20000 partout (réfuté OOM) ; validation manuelle testée ; lint de garde à ajouter (B) |
| 10 | État client | **Prêt prod** | Fuite coûts **réfutée** (booléens nav) ; cache invalidé par clé d'identité ; revalidatePath à balayer (B) |
| 11 | Hors-ligne/PWA | **Prêt après P1** | File en `localStorage` (quota/éviction, Moy) ; SW versionné (réfuté) ; JSON corrompu géré (réfuté) |
| 12 | Fichiers/Exports | **Prêt prod** | **4 hypothèses Haute réfutées** : HMAC exigé à la restauration, cross-tenant 403, CSV injecté-guardé, OCR local |
| 13 | Fiabilité runtime | **Prêt après P1** | Timers tous nettoyés (réfuté) ; bornes prouvées ; silence prod (P1 partagé T01) ; `maxDuration` absent hors OCR |
| 14 | Perf applicative | **Prêt prod** | [STATIQUE] Récursion bornée, refetch amorti visibilité, caps ; budget de build absent (B) |
| 15 | Perf DB | **Prêt prod** | PostgREST HTTP (pooling réfuté) ; purge journal = RI-06 (réfuté défaut) ; `offline_operations` sans purge (Moy) |
| 16 | Architecture | **Prêt prod** | `as any`=0 ; 22 casts re-vérifiés bénins ; code mort nommé (owner-switch, STORAGE_BUCKET) |
| 17 | Build/Secrets | **Prêt prod** | `npm audit` 0 (réel) ; crons GH Actions (réfuté absence) ; secrets réutilisés licence/démo (B) |
| 18 | CI/CD/Migrations | **Prêt après P1** | **S18-F001 confirmé** : intégrité 01→58 sur 84 (Haute) ; rollback-chaud existe (réfuté) ; sauvegardes AES-256-GCM planifiées (réfuté) ; drill restauration absent (Moy) |
| 19 | Obs/PII | **Prêt après P1** | **S19-F003 confirmé** : `anonymiser_client` non étendu aux tables 62→84 (Haute, loi 18-07) ; garde-veille nocturne existe (réfuté panne silencieuse) |
| 20 | Méta-tests/DRIFT | **Prêt prod** | Suite réelle 1507/0/8 ; mocks honnêtes ; 3 DRIFT prouvés (chaîne SQL, owner-switch, auth-ui) ; 0 test tautologique détecté |

## Backlog dédupliqué par sévérité réelle

### P0 — Bloquant avant mise en production
**Aucun.** Aucune faille d'intégrité financière, aucune fuite inter-tenant, aucun crash fail-open trouvé sur les 20 tranches.

### P1 — Avant la prochaine release (5 chantiers)
1. **S04-F001** : `sourceVisiteur` → dernière entrée XFF (+ test qui mord) — plafond vitrine contournable.
2. **S18-F001** : étendre l'enveloppe d'intégrité SQL à 01→84 — 26 migrations hors checksum.
3. **S19-F003** : étendre `anonymiser_client` aux tables post-42 — conformité loi 18-07.
4. **S01-F002/S13-F001** : distinguer « auth indisponible » d'« absence de session » + sink d'erreurs en prod (fin des déconnexions en cascade silencieuses).
5. **S11-F001/S06-F004** : file hors-ligne → IndexedDB + état terminal de rejeu (fin du re-enqueue infini).

### P2 — Améliorations structurelles (sélection)
Plafond global de brute-force par e-mail (S01-F012) · hash payload `creer_of` + advisory clôture (S07-F001/F003) · purge+index `offline_operations` (S15-F005) · sweep des 23 dates UTC (S08-F001) · drill de restauration en CI (S18-F006) · activer les tests de concurrence dans le job DB · dédier les secrets (S17-F009) · `maxDuration` routes lourdes (S13-F003) · balayage `revalidatePath` (S10-F009) · suppression code mort (owner-switch, STORAGE_BUCKET) · compteur d'audit perdu (S19-F004).

### P3 — Hygiène
Renommages (`patisgest-auth-ui`, `cleServiceTestAutorisee`) · neutralisation bidi CSV · garde de longueur au point d'usage du secret démo · budget de build en CI · badge local « tests DB en CI ».

## Matrice de risques transverses

| Risque transverse | Tranches concernées | Maîtrise |
|---|---|---|
| Panne Supabase (pause nocturne, latence) | 01, 13, 19 | Sondes planifiées ✅ ; UX de reprise à durcir (P1-4) |
| Hors-ligne multi-appareils | 06, 07, 11, 14 | Scopage strict ✅ ; idempotence générale + stockage (P1-5) |
| Anti-abus anonyme | 04, 03 | DB-side solide ✅ ; source XFF à corriger (P1-1) |
| Conformité 18-07 | 19, 12, 08 | Export/anonymisation tracés ✅ ; couverture tables récentes (P1-3) |
| Supply chain & intégrité | 17, 18, 16 | Audit 0, pins, SHA ✅ ; chaîne 01→84 (P1-2) |
| Observabilité production | 13, 19, 01 | Sondes ✅ ; erreurs applicatives muettes (P1-4) |

## Release Gate (Go/No-Go)

**GO** — conditionné aux 5 chantiers P1 ci-dessus pour la montée en charge vitrine + données réelles multi-tenant ; les 15 verdicts « Prêt prod » couvrent le cœur financier (caisse, clôture, crédits, exports, sauvegarde/restauration, RLS), qui n'a révélé **aucun** constat Haute/Critique non traité hors anti-abus vitrine.
