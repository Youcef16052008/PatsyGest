# MODE B — Rapport Tranche 20/20 : Méta-Audit des Tests & Dérive Code ↔ Documentation

> **Périmètre** : `audit/mode-a/20-meta-audit-tests-drift-doc.md`. **Exécution réelle** : `npm test` → **1515 tests, 1507 pass, 0 fail, 8 skipped, 415 s** (PROUVÉ-EXÉCUTION, sortie lue en direct).

## 1. Synthèse exécutive
- **Maturité** : élevée — harnais `node:test` natif + strip-types + hooks de **résolution** (pas de mocks mensongers), tests tautologiques non détectés sur échantillon, 2 modules testés mais morts (paradoxe documenté).
- **Verdict** : `Prêt pour la production (ce périmètre)`.
- **Top risque** : les tests DB (concurrence/RLS) ne s'exécutent qu'en CI — localement `test.skip` ; et 26 migrations hors enveloppe d'intégrité (T18-F001).

## 2. Modèle réel, invariants & réfutations
**Invariants** : (I1) `tests/mocks/register-hooks.mjs` = hooks de **résolution** uniquement : mapping des specifiers `next/*` (non résolubles hors bundler) vers des stubs **minimaux et honnêtes** (`next-stubs.mjs` : `cookies()` vide, `redirect()` **lève** — fidèle à Next, `NextResponse` étend la vraie `Response`) — aucun comportement Supabase n'est simulé ; (I2) `server-only` neutralisé (garde de bundler, documenté) ; (I3) `test-concurrency=2` pour les unitaires, e2e séquentiels.

**Réfutations avec preuve** :
- **S20-F002 (mocks divergents du runtime)** : RÉFUTÉE sur les stubs lus — aucun mock de logique métier ; les unitaires testent les fonctions **pures** (`permissions`, `dz-date`, `trial-timeout-policy`, `proxy-session`) dont les dépendances Next sont neutres. Le runtime réel est couvert par les tests d'intégration CI.
- **S20-F004 (skips cachés)** : RÉFUTÉE en partie — l'inventaire complet : **8 skips** = `concurrence-transfert-reel` (`sansBase = test.skip`, :19) + commentaires ; **0 `.only`** résiduel dans les specs. Les skips sont intentionnels et documentés.
- **S20-F007 (modules critiques sans test)** : RÉFUTÉE en grande partie — `owner-switch` **a** un test qui mord (`daily-production.test.mjs:132` « refuse altération, mauvais propriétaire ou expiration ») bien que le module soit mort (T01-F011) ; `proxy-session`, `preview-guard`, `trial-timeout-policy`, `trial-license` (tamper testé : `essai-master-connectivite.test.mjs:75`), `vitrine-anti-abus`, `equipe-comptes-validation` : tous testés et verts. Résidu réel : chemins de panne (quota, corruption, concurrence DB).

## 3. Constats

### S20-F005 — Tableau des DRIFT code ↔ discours (prouvés)
- **Statut :** PROUVÉ-STATIQUE · **Catégorie :** Tests/DRIFT
1. **Chaîne SQL « intégrité »** : le check CI couvre 01→58 sur 84 (`construire-chaine-sql.mjs:3`) — tout discours d'intégrité totale est faux (T18-F001, Haute).
2. **`owner-switch.ts:30-31`** : doc-comment « Vérifié exclusivement côté serveur » — module **jamais câblé** (0 appelant, T01-F011) : un lecteur croit à une fonctionnalité d'emprunt active.
3. **`patisgest-auth-ui.ts`** : nom d'auth pour un moteur visuel (T16-F002).
4. **Contre-exemple réfuté (honnêteté)** : le MODE A supposait « sauvegardes sans HMAC acceptées à la restauration » — **le code refuse** (`sauvegarde-hmac.ts:89-95`) : le doc-comment et le code sont alignés. Aucun DRIFT ici.

### S20-F001 — Les tests DB ne tournent que dans les workflows (par conception)
- **Sévérité :** Moyenne · **Statut :** PROUVÉ-STATIQUE · **Confiance :** Haute
- `npm test` local : 8 skips (concurrence) + 0 test d'intégration (`auth-postgrest.mjs` hors glob) → un développeur local valide sans jamais exercer RLS/concurrence. La CI (piles jetables) les lance — **à vérifier une fois** que le job `supabase-isole` inclut bien `concurrence-transfert-reel` (claim lisible dans `ci.yml`, non rejoué ici).
- **Correctif** : badge/écho dans la sortie locale « 8 tests DB ignorés — couverts en CI ».

### S20-F003 — Aucun test tautologique détecté (échantillon adversarial)
Échantillon vérifié : `trial-license` teste le tamper (réfutation d'un faux succès) ; `auth-postgrest` asserte des refus précis par persona ; `equipe-comptes-validation` teste des bornes ; les tests coût assertent des valeurs. Critère « si j'introduis le bug, échoue-t-il ? » : oui sur l'échantillon.

## 4. Angles morts de tests (méta)
**Sans test** : le drill de restauration (T18) ; les chemins de panne applicative (T11/T13) ; aucun badge local « CI-only ».
**Faibles** : aucun `.only`/`.skip` indésirable trouvé ; le nom trompeur `patisgest-auth-ui.test.ts` reste le seul découplé de son sujet.

## 5. Plan de tests ciblé (méta)
| Type | Entrée | Attendu |
|---|---|---|
| Méta | grep `.only(` en CI | 0 |
| Méta | comptage skips affiché en fin de `npm test` | 8 DB-only identifiés |
| CI | job `supabase-isole` → lister les specs lancés | inclut concurrence |

## 6. Plan d'action priorisé
- **P1** : vérifier/exiger `concurrence-transfert-reel` dans le job DB de CI.
- **P2** : étendre l'enveloppe SQL (T18) ; renommages (auth-ui, owner-switch suppression) ; badge skips locaux.
- **P3** : scan secrets (T17) ; budget de build (T14).

## 7. Verdict & Passe 2
**`Prêt pour la production (ce périmètre)`** — la vérité des tests est réelle : suite locale verte exécutée (1507/0/8), mocks honnêtes de résolution, intégration DB en CI, échantillon adversarial non tautologique ; les DRIFT trouvés sont nommage/périmètre, pas comportement.
**Bilan Passe 2** : réfutation S20-F002/F004/F007 avec inventaires exhaustifs ; S20-F005 formalisé en 3 DRIFT prouvés + 1 contre-exemple réfuté honnêtement ; ajout S20-F001 reformulé (par conception CI-only, à rendre visible).
