# MODE B — Rapport Tranche 13/20 : Fiabilité Runtime, Gestion d'Erreurs & Reprise sur Panne

> **Périmètre** : `audit/mode-a/13-fiabilite-runtime-erreurs.md`. **Exécution réelle** : `npm test` → 1507/0/8 (suites `proxy-session`, `trial-timeout-*`, smoke). Pas de navigateur.

## 1. Synthèse exécutive
- **Maturité** : élevée — les attentes réseau critiques sont **bornées** (courses 8 s/6 s/5 s, budget 2,5 s, `AbortSignal.timeout(6000)`), les timers sont tous nettoyés, la reprise hors-ligne est assumée (« alerte, jamais blocage »).
- **Verdict** : `Prêt après correctifs P1 listés` — le P1 est l'observabilité des erreurs ignorées (silence production).
- **Top risques** : `logIgnoredError` muet en prod ; `maxDuration` absent hors OCR.

## 2. Modèle réel, invariants & réfutations
**Invariants** : (I1) `auth.getUser()` borné 8 s puis 6 s (`auth.ts:226-238`) ; (I2) RPC essai bornée 5 s + grâce 15 min fail-closed (`trial-server.ts:23`/`trial-timeout-policy`) ; (I3) rotation middleware bornée 2 500 ms + en-tête observable (`proxy-session.ts:33,52`) ; (I4) sonde pile `AbortSignal.timeout(6000)` (`health/stack/route.ts:50`) ; (I5) **tous** les `setInterval` ont leur `clearInterval` de démontage (vérifié : `oven-timer-panel.tsx:26,46`, `recipe-weighing-modal.tsx:133`, `kitchen-lab-screen.tsx` avec garde visibilité, `suite-pro-provider.tsx`, `trial-guard-client.tsx` T01).

**Réfutations avec preuve** :
- **S13-F004 (fuites de timers)** : RÉFUTÉE — cleanup systématique dans les 5 composants du périmètre.
- **S13-F002 (aucun timeout réseau)** : RÉFUTÉE en tant que telle — les chemins critiques auth/essai/sondes sont bornés (I1–I4) ; le chemin webhook SMS/WhatsApp est **localisé** (`src/lib/notifications-alerte.ts`) mais son timeout n'a pas été vérifié (P2, unique résidu).
- **S13-F007 (reprise après pause nocturne)** : partiellement RÉFUTÉE — la garde-veille planifiée (`sauvegarde-free.yml:53` « sonde non garantie contre la mise en pause » + sonde CRON `:85`) sonde la base la nuit ; la reprise applicative du matin reste à exercer (test absent).

## 3. Constats

### S13-F001 — CONFIRMÉ : erreurs ignorées invisibles en production
- **Sévérité :** Moyenne · **Statut :** PROUVÉ-STATIQUE · **Confiance :** Haute · **Catégorie :** Fiabilité/Observabilité
- **Localisation** : `src/lib/safe-error.ts` (`logIgnoredError` → sortie seulement si `NODE_ENV==="development"`) ; appelants : `proxy.ts:122`, `supabase/server.ts:26`, `auth-callback` ×4, `actions-auth` ×5.
- **Impact** : combiné à S01-F002 (déconnexions en cascade), une panne d'auth est **indiagnosable** côté serveur.
- **Correctif** : échantillonnage de sortie (1/N) ou compteur persistant même en prod — garder l'intention « pas de log verbeux ».
- **Test qui mord** : unitaire `logIgnoredError` en prod avec sink capturé.

### S13-F003 — `maxDuration` défini seulement sur `invoice-ocr`
- **Sévérité :** Basse · **Statut :** PROUVÉ-STATIQUE · **Confiance :** Haute · **Catégorie :** Ops/Plateforme
- **Preuve** : `maxDuration = 60` (`invoice-ocr/route.ts:13`) ; absent sur `export/*`, `sauvegarde/restaurer` (16 Mio), `export/dgi` (3 tables × 20 000).
- **Impact** : sous Vercel, un export/restauration long est tué au timeout plateforme avec une erreur peu claire. Les caps de pagination (T09) bornent le risque réel.
- **Correctif** : poser `maxDuration` explicite sur les 3 routes lourdes + message d'échec propre.

### S13-F005 — Cascade de sessions sous DB lente (renvoi T01-F002)
Rappel d'ancre : budget 2,5 s (`proxy-session`) puis 14 s cumulés dans RSC ⇒ déconnexion ; l'asymétrie avec la grâce essai (15 min) reste le cœur du correctif (T01).

**Zones saines** : smoke HTTP (`tests/smoke-http.mjs`) verts ; `preview-http.mjs` ; les courses Promise.race annulent leurs minuteurs (`finally clearTimeout` systématique — vérifié `auth.ts`, `trial-server.ts`, `proxy-session.ts`).

## 4. Angles morts de tests
**Sans test** : aucune panne simulée (DB lente, webhook en échec) dans la suite locale ; timeout du webhook `notifications-alerte.ts`.
**Faibles** : aucun — les bornes de temps sont testées (`proxy-session.test.mjs` vert).

## 5. Plan de tests ciblé
| Type | Entrée | Attendu |
|---|---|---|
| Unitaire | fetch mocké timeout > bornes | échec propre, pas de suspension |
| Unitaire | `logIgnoredError` prod | trace/counter |
| Intégration CI | Supabase jetable arrêtée 20 s | page de reprise, pas de boucle /connexion |
| E2E | réseau coupé pendant clôture | outbox + message, pas de double écriture |

## 6. Plan d'action priorisé
- **P1** : S13-F001 (sink d'erreurs prod).
- **P2** : `maxDuration` routes lourdes (S13-F003) ; timeout webhook (S13-F002 résidu) ; test de reprise après pause.
- **P3** : documenter le budget 2,5 s comme réglage opérationnel.

## 7. Verdict & Passe 2
**`Prêt après correctifs P1 listés`** — la gestion d'erreur est disciplinée (bornes + cleanup + fallbacks) ; le silence de production est le seul angle mort majeur.
**Bilan Passe 2** : réfutation S13-F004 (timers) et S13-F002 en tant que généralité (bornes prouvées sur les chemins critiques) ; le périmètre réel du risque réduit au webhook + `maxDuration` ; garde-veille nocturne découverte (réfutation partielle de S13-F007).
