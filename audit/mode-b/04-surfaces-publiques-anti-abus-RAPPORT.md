# MODE B — Rapport Tranche 04/20 : Surfaces Publiques, Anti-Abus & Sécurité Web

> **Périmètre** : `audit/mode-a/04-surfaces-publiques-anti-abus.md`. **Date** : 2026-12-26.
> **Exécution réelle partagée** : `npm test` → 1507 pass / 0 fail (inclut `tests/vitrine-anti-abus.test.mjs` et `tests/durcissement-forensique-58.test.mjs` — verts). Pas de navigateur → e2e non exécutés ici.

## 1. Synthèse exécutive

- **Maturité réelle** : bonne sur la structure (anti-abus DB-side avec verrou advisory, secrets fail-closed, redirects sanitizés) mais **une faille de conception confirmée** sur la source de rate-limit vitrine.
- **Verdict** : `Prêt après correctifs P1 listés` — le P1 est un correctif d'une ligne + test.
- **Top risques** : **S04-F001 (confirmé)** — contournement du plafond de commandes vitrine par rotation de `X-Forwarded-For`.
- **Actions immédiates** : remplacer la **première** par la **dernière** entrée XFF dans `sourceVisiteur` + test qui mord.

## 2. Modèle réel, invariants & réfutations

**Invariants** : (I1) l'anti-abus vitrine est **DB-side** : RPC `patisgest_verifier_source_vitrine` (54:40-76) valide le format hex, résout la boutique publiée, sérialise par `pg_advisory_xact_lock(hashtext(client||source))`, insère dans `vitrine_sources_recentes`, purge > 2 h, refuse au-delà de **10/h/source** ; (I2) sans secret ≥ 32 en production, la commande est refusée (fail-closed, `vitrine-anti-abus.ts:21-26 productionSansSecretAntiAbus`) ; (I3) l'IP n'est jamais envoyée à la base — seulement son HMAC ; (I4) `extractClientIpFromHeaders` (auth de référence) = plateformes d'abord puis **dernière** entrée XFF (`rate-limit.ts:144-158`).

**Réfutations avec preuve** :
- **S04-F005 (énumération licence sans session)** : RÉFUTÉE — `api/licence/statut/route.ts:11-17` : `getSessionContext({allowLocked:true})` requis, 401 sinon ; le statut lu est RLS-scoped (RPC `lire_statut_essai_client`).
- **S04-F008 (fuite `health/stack`)** : RÉFUTÉE — route protégée par `CRON_SECRET` (≥12 car., `timingSafeEqual`, `health/stack/route.ts:23-34`, même fail-closed que le cron), sondes avec `AbortSignal.timeout(6000)`, « ne révèle ni clé, ni jeton » (booléens seulement).
- **S05-F008/S09-F009 (prix vitrine transmis par le client)** : RÉFUTÉE — `commander/actions.ts:27` « refuse un prix transmis par le client (il n'y a pas de paramètre) » ; total calculé par RPC `patisgest_demander_commande` (:108).
- **S04-F004 (open-redirect `next`)** : sain — `sanitizeNextRedirect` strict (T01-F004 a déjà dégradé le risque `resolveSafeOrigin` à Basse/dev-only).

## 3. Constats

### S04-F001 — CONFIRMÉ : `sourceVisiteur` HMAC sur la première entrée XFF (contrôlée par le client)
- **Sévérité :** Haute · **Statut :** PROUVÉ-STATIQUE · **Confiance :** Haute · **Catégorie :** Sécurité/Anti-abus
- **Localisation** : `src/lib/vitrine-anti-abus.ts:36-37` : `const premiere = enTetes.get("x-forwarded-for")?.split(",")[0]?.trim(); const brut = premiere || x-real-ip || "inconnu"`
- **Preuve (chaîne complète)** : `demanderCommande` (commander/actions.ts:100) → `patisgest_verifier_source_vitrine({p_source: sourceVisiteur(...)})` → RPC 54 : le plafond 10/h est indexé sur `source_hash`. Le client contrôle la **première** entrée XFF ⇒ à chaque requête, `X-Forwarded-For: <random>, <vraie-ip>` produit un HMAC **différent** ⇒ nouveau bucket. **Calcul** : 10 commandes/h/source × sources illimitées = plafond inefficace (spam de commandes, saturation `vitrine_sources_recentes`, DoS léger du rappel téléphonique de la boutique).
- **Contradiction (DRIFT interne)** : `rate-limit.ts:154` (le standard du dépôt, S04-F002) prend `.at(-1)` — la **dernière** entrée, contrôlée par le proxy. Le commentaire « Revue B-008 » n'a pas corrigé ce point.
- **Correctif minimal** : `const derniere = enTetes.get("x-forwarded-for")?.split(",").at(-1)?.trim()` + conserver le fallback plateforme. Derrière Vercel, la dernière entrée XFF = IP réelle du client.
- **Test qui mord** : unitaire — `sourceVisiteur` avec `{"x-forwarded-for":"1.2.3.4, 9.9.9.9"}` vs `"5.6.7.8, 9.9.9.9"` doit retourner le **même** HMAC (échoue avant correctif ; `tests/vitrine-anti-abus.test.mjs` à étendre).

### S04-F009 — Bucket partagé `"inconnu"` si aucun en-tête IP
- **Sévérité :** Basse · **Statut :** PROUVÉ-STATIQUE · **Confiance :** Haute · **Catégorie :** Fiabilité
- **Preuve** : `vitrine-anti-abus.ts:37` fallback `"inconnu"` → toutes les sources sans en-tête partagent un bucket ; derrière Vercel, XFF est toujours présent ⇒ cas résiduel (appel direct d'origine non proxy, clients exotiques).
- **Impact** : un partage de bucket pourrait bloquer 10 commandes/h légitimes en cas de proxy mal configuré — non atteint sur l'infra cible. Documenter plutôt que corriger.

### S04-F006 — Anti-abus vitrine : purge et bornes côté DB saines
Zone saine (2 lignes) : purge `> 2 h` à chaque vérification (54:56-57), verrou advisory par (client, source) — pas de contention globale, pas de croissance infinie de la table.

## 4. Angles morts de tests

**Sans test** : **aucun e2e de la vitrine publique** (pas de `vitrine.spec.mjs` dans `tests/e2e/` — parcours commande anonyme non exercé en CI) ; spoof XFF (S04-F001) ; collision de sous-domaine vitrine (S04-F007, non vérifié statiquement — liste `sous_domaines_reserves` à confirmer en P2).
**Faibles** : `vitrine-anti-abus.test.mjs` teste le HMAC/secret mais **pas** la sélection de l'entrée XFF (d'où l'oubli) — le test « qui mord » proposé ci-dessus comble exactement ce trou.

## 5. Plan de tests ciblé
| Type | Entrée | Attendu |
|---|---|---|
| Unitaire | `sourceVisiteur` XFF multiple | HMAC sur dernière entrée (mord) |
| Unitaire | production sans secret | `productionSansSecretAntiAbus` = true → commande refusée |
| E2E (nouveau) | parcours commande vitrine anonyme complet | commande créée, prix serveur, code de suivi |
| Abus | 50 commandes avec XFF rotatif (après correctif) | plafond 10/h atteint sur la vraie source |
| Intégration CI | RPC 54 : 11ᵉ appel même source | exception « Trop de demandes » |

## 6. Plan d'action priorisé
- **P1** : S04-F001 (correctif `.at(-1)` + test qui mord).
- **P2** : e2e vitrine publique en CI ; vérifier la liste des sous-domaines réservés (S04-F007).
- **P3** : documenter le choix « dernière entrée » comme standard anti-spoof du dépôt (déjà appliqué dans `rate-limit.ts`).

## 7. Verdict & Passe 2

**`Prêt après correctifs P1 listés`** — la surface publique anonyme est autrement bien défendue (prix serveur, anti-abus DB-side, fail-closed secret, sondes protégées) ; le contournement de plafond confirmé est borné (spam de *demandes* de commande, pas d'écriture financière) mais doit être corrigé avant montée en charge de la vitrine.

**Bilan Passe 2** : S04-F001 **confirmé avec la chaîne complète** jusqu'à la RPC 54 (la Passe 1 s'arrêtait au HMAC) ; réfutations ajoutées avec preuve : S04-F005, S04-F008, S05-F008/S09-F009 ; découverte du **verrou advisory + purge 2 h** (qualité non Soupçonnée en Passe 1) ; constat du trou e2e vitrine.
