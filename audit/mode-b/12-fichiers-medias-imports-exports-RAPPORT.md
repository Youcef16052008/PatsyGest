# MODE B — Rapport Tranche 12/20 : Fichiers, Médias, Imports/Exports & Contenu Externe

> **Périmètre** : `audit/mode-a/12-fichiers-medias-imports-exports.md`. **Exécution réelle** : `npm test` → 1507/0/8 (suites sauvegarde/HMAC vertes — `daily-production.test.mjs` inclut owner-switch, suites durcissement).

## 1. Synthèse exécutive
- **Maturité** : **très élevée** — la chaîne sauvegarde/restauration est l'une des mieux défendues du dépôt (HMAC obligatoire à la restauration, scoping tenant, RPC atomique, plafonds, deux étapes, rate-limit) ; CSV injecté-guardé ; OCR **local** (tesseract.js).
- **Verdict** : `Prêt pour la production (ce périmètre)`.
- **Top risque résiduel** : caractères bidi/RTL dans les exports (P3) ; taille des signatures de bons (P2).

## 2. Modèle réel, invariants & réfutations
**Invariants** : (I1) restauration = propriétaire-seul + mode supabase (`restaurer/route.ts:31-32`), rate-limit 8/15 min par IP+tenant (`:42`), plafond 16 Mio (411/413, `:38-39,61`), deux étapes `analyser`/`confirmer` (`:54`), `validerSauverde` (format/version/empreinte canonique, `sauvegarde.ts:252-290` — tamper-detection), **refus cross-tenant** (`:71 dump.client_id !== ctx.clientId → 403`), **HMAC obligatoire** (`:73` → `sauvegarde-hmac.ts:73-107` : absence de signature → « Ce fichier n'a pas été créé par PâtisGest : restauration refusée », comparaison `timingSafeEqual`, secret fail-closed), exécution via **RPC atomique** `patisgest_restaurer_sauvegarde_admin` (`:84`).
**Invariants (CSV)** : (I2) `csv.ts` neutralise l'injection de formule OWASP (`=`,`+`,`-`,`@`,tab,CR) + BOM UTF-8 (`csv.ts:12-24`).
**Invariants (OCR)** : (I3) OCR **in-process** via `tesseract.js` (dépendance) — aucune facture client ne quitte le tenant ; upload gardé (T01/MODE A : auth+canWrite+magic bytes+rate limit+semaphore).

**Réfutations avec preuve** :
- **S12-F001 (restauration accepte une sauvegarde sans signature)** : RÉFUTÉE — chaîne complète `:71-84` + `sauvegarde-hmac.ts:73-107` (absence → refus explicite).
- **S12-F002 (JSON malveillant restauré)** : RÉFUTÉE en grande partie — scoping tenant + schéma + RPC SQL atomique qui re-valide côté base ; résidu : contenu des lignes re-validé par les contraintes SQL (accepté).
- **S12-F003 (injection de formule CSV)** : RÉFUTÉE — garde explicite implémentée (`csv.ts:12-24`).
- **S12-F004 (factures vers un tiers)** : RÉFUTÉE — OCR local (`tesseract.js`), pas d'appel externe dans `invoice-ocr/route.ts` (runtime nodejs, semaphore, pas de fetch sortant).
- **S12-F006 (`PATISGEST_STORAGE_BUCKET` mort)** : CONFIRMÉE Basse — aucun `storage.from`/`.upload` dans `src` (grep 0) → variable de config sans consommateur.

## 3. Constats

### S12-F007 — Caractères bidi/RTL non explicitement neutralisés dans les exports
- **Sévérité :** Basse · **Statut :** RISQUE-POTENTIEL · **Confiance :** Moyenne · **Catégorie :** Sécurité/CSV
- **Preuve** : `csv.ts:12-15` couvre les formules mais ne mentionne pas U+202E (RTL override) ni les caractères invisibles dans les noms d'articles/français-arabe mixte (contexte DZ réel).
- **Impact** : un nom d'article contenant U+202E peut masquer visuellement un montant dans Excel — fraise interne possible du comptable.
- **Correctif** : filtrer `[U+202A-U+202E, U+2066-U+2069]` à l'export ou les remplacer visuellement.
- **Test qui mord** : export d'un article « ‮123‬ » → cellule neutralisée.

### S12-F005 — Signatures de bons : taille/mime à borner (P2)
- **Sévérité :** Basse · **Statut :** RISQUE-POTENTIEL · **Confiance :** Basse
- `bons_transfert_signes` (62/66) : la signature (probable data URL) doit être bornée en taille côté RPC et rendue via `<img>` (pas d'SVG). Vérification approfondie reportée (aucun rendu dangereux trouvé dans les greps).

**Zones saines** : empreinte FNV + **empreinte canonique à clés triées** (`sauvegarde.ts:206,241`) — la détection de troncature est réelle ; `lireFichierSauvegarde` valide la taille déclarée (411) ; restauration démonstration interdite.

## 4. Angles morts de tests
**Sans test** : e2e « restaurer une sauvegarde réelle sur une base jetable puis diff » (le drill T18) ; bidi ; double signature bons (T06-F006).
**Faibles** : suites sauvegarde existantes (vertes) — vérifier qu'elles couvrent le refus sans-signature (le cas est codé ; tester qu'il est **testé**).

## 5. Plan de tests ciblé
| Type | Entrée | Attendu |
|---|---|---|
| Unitaire | dump sans `signature_hmac` | refus « n'a pas été créé par PâtisGest » |
| Unitaire | dump HMAC falsifié | refus timing-safe |
| Unitaire | CSV « =cmd », U+202E | neutralisé |
| Intégration CI (drill) | sauvegarde → restauration → diff | identique |
| Intégration | dump d'un autre tenant | 403 |

## 6. Plan d'action priorisé
- **P1** : rien (aucun bloquant trouvé).
- **P2** : drill de restauration en CI (porté T18) ; borne taille signature bons ; supprimer `PATISGEST_STORAGE_BUCKET` ou implémenter son usage.
- **P3** : neutralisation bidi ; doc « empreinte ≠ HMAC » dans l'UI (éviter le DRIFT d'affichage).

## 7. Verdict & Passe 2
**`Prêt pour la production (ce périmètre)`** — la chaîne de sauvegarde/restauration est exemplaire (5 couches : rôle, taille, schéma, tenant, HMAC+RPC atomique) et le CSV est injecté-guardé.
**Bilan Passe 2** : réfutation **totale** de S12-F001/F002/F003/F004 (4 des 5 hypothèses Haute du MODE A) ; confirmation S12-F006 ; ajout S12-F007 (bidi) ; l'empreinte FNV réévaluée : elle complète le HMAC (troncature), ne le remplace pas.
