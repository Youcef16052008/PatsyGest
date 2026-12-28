# Tranche 13 — Fiabilité Runtime, Gestion d'Erreurs & Reprise sur Panne

## Périmètre assigné (fichiers exacts)
- `patisgest-app/src/lib/safe-error.ts` — `logIgnoredError` (silencieux en prod)
- `patisgest-app/src/lib/proxy.ts` (gestion d'erreur middleware), `src/lib/proxy-session.ts`
- `patisgest-app/src/app/api/{invoice-ocr,export/*,sauvegarde/*}/route.ts` — `runtime`/`maxDuration`
- `patisgest-app/src/components/{kitchen-lab-screen,oven-timer-panel,recipe-weighing-modal,suite-pro-provider,trial-guard-client}.tsx` — timers/intervalles
- Timeouts réseau : unique `AbortSignal.timeout` détecté dans `src/lib` (1 occurrence) — inventorier les `fetch` sans timeout

## Exclusions (hors périmètre)
- Offline/outbox → **T11**. Config/secrets → **T17**. Observabilité/alertes → **T19**.

## Tests à auditer
- `patisgest-app/tests/smoke-http.mjs`, `tests/preview-http.mjs` (smoke = la panne est-elle simulée ?)

## Hypothèses techniques (ancrées `fichier:ligne`)

**S13-F001 · Haute · PROUVÉ-STATIQUE · Fiabilité/Obs** — `safe-error.ts` : `logIgnoredError` ne produit de sortie **qu'en `NODE_ENV==="development"`**. Tous les `catch` du middleware (`proxy.ts:118`) et des helpers avalent donc l'erreur **sans trace en production**. *Impact* : une panne silencieuse (refresh session raté, cache non invalidé) est **indiagnosable** à 3 h du matin — aucun log, aucun compteur. *Correctif* : rediriger vers un compteur/endpoint d'observabilité même en prod (l'intention « zéro log verbeux » peut être gardée via échantillonnage).

**S13-F002 · Haute · PROUVÉ-STATIQUE · Fiabilité/Timeouts** — **Un seul** `AbortSignal.timeout` dans tout `src/lib` : les appels vers Supabase (auth, data), les webhooks SMS/WhatsApp (`PATISGEST_SMS_WEBHOOK_URL`, `PATISGEST_WHATSAPP_WEBHOOK_URL`, `TWILIO_*`) partent **sans timeout explicite** → requête Server Action suspendue jusqu'au timeout plateforme. *Impact* : utilisateur pressé double-clique (retry) → doublons (lien T07). *Correctif* : wrapper `fetch` maison avec timeout + classification transitoire.

**S13-F003 · Moyenne · PROUVÉ-STATIQUE · Fiabilité/Plateforme** — `runtime`/`maxDuration` : `invoice-ocr/route.ts:13` définit `maxDuration=60` mais **aucune** autre route ne le fait (export, sauvegarde/restaurer, dgi). Sur Vercel, une restauration de grande sauvegarde ou un export de 20 000 lignes sera **tué au timeout de plateforme** (silencieux côté client si streaming). *Test* : export > 30 s en environnement limité → vérifier le comportement d'échec propre.

**S13-F004 · Moyenne · [STATIQUE] · Fiabilité/Fuite** — 7 composants démarrent des `setInterval` (`oven-timer-panel.tsx:25,45` — 500 ms + beep 2 s ; `suite-pro-provider.tsx:148` — refresh 45 s ; `trial-guard-client.tsx:63,105`) : vérifier le **cleanup** systématique au démontage (`return () => clearInterval`). Un timer de beep qui survit au démontage continue d'émettre (batterie, double beep). *Test* : monter/démonter le panneau et compter les timers actifs.

**S13-F005 · Moyenne · [STATIQUE] · Fiabilité/Panne partielle** — `proxy-session.ts` : budget 2500 ms pour le rafraichissement — après quoi l'en-tête `EN_TETE_SESSION_PERIMEE` est posé. Combiné à `proxy.ts` (503 preview, nonce CSP) : en cas de Supabase **lent** (mais pas mort), chaque navigation paie 2,5 s + une session marquée périmée → la session de **tous** les utilisateurs expire en cascade. *Reproduction* : injecter 3 s de latence DB → observer les déconnexions massives (lien S01-F002).

**S13-F006 · Moyenne · [STATIQUE] · Fiabilité/State** — Fail-open vs fail-closed inventorié (à trancher fichier par fichier) : `staff-access.ts DEFAULT_SCHEDULE.enabled=false` (fail-open assumé), `admin.ts` (fail-closed), `trial-crypto serverSeed()` (fail-closed prod), `rate-limit-server` (fail-closed prod). Vérifier les zones restantes : assistant (`PATISGEST_ASSISTANT_*_WRITES`), licence statut.

**S13-F007 · Basse · [STATIQUE] · Fiabilité/Reprise** — Après panne DB longue (Supabase en pause la nuit — projet gratuit), le **premier** utilisateur du matin déclenche-t-il une reprise propre ? Vérifier qu'aucun état persistant côté serveur (cache de rôle, flag) n'est corrompu par l'échec initial (le cache grace 15 min de `trial-server.ts` peut servir un statut figé « lock » pendant 15 min — **par conception**, à confirmer).

## Note de couverture tests
Les smoke HTTP (`smoke-http.mjs`, `preview-http.mjs`) ne simulent **aucune panne** (DB lente, timeout webhook). Un test « Supabase injoignable → UX dégradée propre » manque entièrement.
