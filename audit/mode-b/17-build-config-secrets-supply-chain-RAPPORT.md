# MODE B — Rapport Tranche 17/20 : Build, Configuration, Secrets & Supply Chain

> **Périmètre** : `audit/mode-a/17-build-config-secrets-supply-chain.md`. **Exécution réelle** : `npm audit --omit=dev` → **« found 0 vulnerabilities »** (PROUVÉ-EXÉCUTION) ; `npm ci` exit 0.

## 1. Synthèse exécutive
- **Maturité** : élevée — secrets fail-closed vérifiés un à un, crons réellement planifiés (GitHub Actions), dépendances auditées propres, TypeScript/Next figés.
- **Verdict** : `Prêt pour la production (ce périmètre)`.
- **Top risque** : AUCUN bloquant. Vigilance P2 : secrets réutilisés entre domaines (licence/démo) et garde de longueur au point d'usage.

## 2. Modèle réel, invariants & réfutations
**Invariants** : (I1) fail-closed vérifié au code : `CRON_SECRET` (≥12 + `timingSafeEqual`, 2 routes), `BACKUP_HMAC_SECRET` (throw), `PATISGEST_OWNER_SWITCH_SECRET` (throw prod ≥16), seed licence (throw prod, couvre VERCEL_ENV), porte démo (`NODE_ENV` + mode + ≥32) ; (I2) crons planifiés : `sauvegarde-free.yml` (`schedule: 15 2 * * *` + `15 7 */2 * *`) et `cron-connectivite.yml` — **via GitHub Actions**, pas `vercel.json` ; (I3) `typescript: 5.9.3` pin exact, lockfile présent ; (I4) dev-only : `allowedDevOrigins` (flag Next dev, sans effet prod).

**Réfutations avec preuve** :
- **S17-F004 (crons non planifiés)** : RÉFUTÉE — schedules GitHub Actions vérifiés (`sauvegarde-free.yml:15-19`).
- **S17-F001 (HMAC démo sur secret `undefined`)** : RÉFUTÉE en tant que crash — `setSignedPilotCookie` n'est appelée **que** derrière `demoEnabled()` (`actions-auth.ts:75,81,190` : les 3 sites d'appel vérifient la porte) ; le `!` non-null est donc sûr en pratique. Réside l'hygiène (P3 : vérifier la longueur au point d'usage).
- **S17-F005 (artefacts dev en prod)** : RÉFUTÉE — `allowedDevOrigins` est un flag dev-only de Next ; aucune `productionBrowserSourceMaps` trouvée.

## 3. Constats

### S17-F009 — Secrets réutilisés entre domaines fonctionnels
- **Sévérité :** Basse · **Statut :** PROUVÉ-STATIQUE · **Confiance :** Haute · **Catégorie :** Sécurité/Config
- **Preuve** : `trial-crypto.ts:53-58` : seed de licence = `PATISGEST_LICENSE_PRIVATE_KEY || PATISGEST_MASTER_KEY || VITRINE_SECRET_ANTI_ABUS || PATISGEST_DEMO_SECRET` — un même secret sert potentiellement de clé licence, anti-abus et cookie démo. La compromission de l'un compromet les signatures de licence.
- **Correctif** : dédiex (`PATISGEST_LICENSE_SEED` dédié en premier dans la chaîne) ; rotation documentée (T01-F005).
- **Test qui mord** : config test — licence signée avec seed A ne se vérifie pas avec seed B (existe côté serveur, T01).

### S17-F002 — Variables `NEXT_PUBLIC_*` figées au build (comportement documenté)
- **Sévérité :** Basse · **Statut :** PROUVÉ-STATIQUE · **Confiance :** Haute
- `NEXT_PUBLIC_SITE_URL` absent en preview bascule `resolveSafeOrigin` sur l'hôte de requête (T01-F004 : Basse). Correctif : poser la variable sur tous les environnements ; alerte au démarrage si absente en preview.

### S17-F007 — Aucun secret haut-entropie détecté dans les greps (échantillon)
- **Sévérité :** Informationnelle · **Statut :** [STATIQUE] · **Confiance :** Moyenne
- L'identifiant de projet pilote (`gmmjrzyhvihxvaqvuoxy`) est public dans le code — acceptable (identifiant ≠ secret). Aucun JWT `service_role` complet (`eyJ…`) trouvé dans les greps effectués ; un scan exhaustif (gitleaks) reste à ajouter en CI (P2).

**Zones saines** : `npm audit --omit=dev` propre (exécution réelle) ; `npm ci` reproductible (lockfile) ; absence de `vercel.json` compensée par workflows GH ; body limit cohérent.

## 4. Angles morts de tests
**Sans test** : aucune assertion « sans X → 401/throw » par secret (le fail-closed n'est pas figé par test) ; pas de scan de secrets en CI.
**Faibles** : `preview-http.mjs` couvre le comportement preview (vert).

## 5. Plan de tests ciblé
| Type | Entrée | Attendu |
|---|---|---|
| Unitaire | chaque garde secret sans la variable | throw/401 (figer les 6 gardes) |
| CI | gitleaks/trufflehog | 0 finding |
| CI | build sans `NEXT_PUBLIC_SITE_URL` en preview | warning explicite |

## 6. Plan d'action priorisé
- **P1** : rien de bloquant.
- **P2** : dédier les secrets (S17-F009) ; scan de secrets en CI ; tests de fail-closed par secret.
- **P3** : garde de longueur au point d'usage du secret démo.

## 7. Verdict & Passe 2
**`Prêt pour la production (ce périmètre)`** — supply chain propre (audit 0, pins, lockfile), secrets fail-closed, crons réels ; les deux constats sont de l'hygiène.
**Bilan Passe 2** : réfutation S17-F004/F005 et S17-F001 (crash impossible — 3 portes vérifiées) ; ajout S17-F009 (réutilisation de secrets, déjà noté T01-F005 côté rotation) ; declaration précise des limites (devDeps absentes).
