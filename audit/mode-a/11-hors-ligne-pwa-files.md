# Tranche 11 — Mode Hors-Ligne, PWA, Files d'Attente & Stockage Local

## Périmètre assigné (fichiers exacts)
- `patisgest-app/public/sw.js` — service worker (déjà audité partiellement : cache conservateur)
- `patisgest-app/src/lib/offline-outbox.ts` — file hors-ligne (localStorage + navigator.locks)
- `patisgest-app/src/lib/trial-lock-client.ts` — IndexedDB (verrou d'essai)
- `patisgest-app/src/app/hors-ligne/page.tsx` + en-tête `X-Patisgest-Offline-Shell`
- `patisgest-app/src/lib/{pwa,offline-hints,vitrine-offline}.ts` (si présents)
- Suppression/registre du SW, quota, `navigator.storage.persist()`

## Exclusions (hors périmètre)
- Machine à états métier du rejeu → **T06** (mais le mécanisme de retry est ici). Fuseaux → **T08**.

## Tests à auditer
- `patisgest-app/src/lib/offline-outbox.test.ts`
- `patisgest-app/tests/e2e/*offline*.spec.mjs`, `pati-assistant-demo.spec.mjs`

## Hypothèses techniques (ancrées `fichier:ligne`)

**S11-F001 · Haute · PROUVÉ-STATIQUE · Fiabilité/Quota** — `offline-outbox.ts:57` : la file durable est stockée dans **`window.localStorage`**, pas IndexedDB (l'IndexedDB est réservé au verrou d'essai — `trial-lock-client.ts`). *Défaut* : localStorage est plafonné à ~5 Mo/partage avec toutes les autres clés (estimationDraft, session.v1) et **évicable par Safari ITP après 7 jours sans interaction**. Une file de clôtures/ventes hors-ligne peut dépasser 5 Mo (payload JSON brut) → `QuotaExceededError` **au moment de l'écriture**, perte de l'opération non enregistrée. *Impact* : perte silencieuse de recette en mode hors-ligne prolongé. *Correctif* : migrer la file vers IndexedDB + `navigator.storage.persist()` + signaler le refus d'écriture.

**S11-F002 · Moyenne · PROUVÉ-STATIQUE · Fiabilité** — `offline-outbox.ts:107` `navigator.locks.request(OFFLINE_OPS_STORAGE_KEY, ...)` : le verrou protège la lecture/écriture **dans un onglet** ; deux onglets de la même app rejouent la file en parallèle (le lock ne couvre que la durée de la fonction). Voir S07-F004 pour les doubles écritures serveur.

**S11-F003 · Moyenne · PROUVÉ-STATIQUE · Fiabilité/Rejeu** — `syncOfflineOps` : ack `ok:true` sans `operationId` correspondant classé « transitoire » → re-enqueue infini (lien S06-F004). *Écart de contrat client↔serveur* : le serveur (RPC) ne renvoie pas d'id d'opération sur certaines voies → la file grossit indéfiniment, la batterie se vide (loop), et chaque rejeu exécute à nouveau l'effet serveur si l'effet n'est pas idempotent.

**S11-F004 · Moyenne · [STATIQUE] · Sécurité/Poisonnement** — `sw.js` : vérifié conservateur (aucun cache HTML de compte, `/vitrine/` bypass, origine stricte). **Vérifier en plus** : (a) la version du cache (`patisgest-static-vN`) — un SW ancien jamais remplacé (bump de version oublié) fige le shell ; (b) le SW gère-t-il `skipWaiting`/`clients.claim` — sinon deux SW concurrents pendant une mise à jour (comportement à moitié nouveau).

**S11-F005 · Moyenne · [STATIQUE] · Fiabilité/JSON** — Corrupt JSON : `offline-outbox.ts:57` lit la file via `JSON.parse(localStorage.getItem(...))` — si le contenu est corrompu (localStorage partiellement écrit, extension de navigateur), le `parse` throw → la **totalité** de la file est-elle perdue (try/catch vide la file) ou protégée ? *Test qui mord* : mettre `{` dans la clé localStorage, ouvrir l'app, vérifier que la file se reconstruit ou se vide **avec notification**.

**S11-F006 · Moyenne · [STATIQUE] · Fiabilité/Horloge** — Horloge client déréglée : les opérations hors-ligne portent un timestamp local (horloge du poste). Un PC caisse déréglé de 3 h produit des écritures `created_at` dans le futur → rapports du jour faussés, tri journal incohérent. Vérifier si `created_at` de l'opération est **écrasé par now() du serveur** à l'ingestion (sain) ou conservé tel quel (dérive).

**S11-F007 · Basse · [STATIQUE] · UX/PWA** — `/hors-ligne` shell : vérifier que la page hors-ligne propose une **file visible** (liste des opérations en attente + bouton rejouer) — sinon l'opérateur ne sait pas que des données sont en attente (silence opérationnel).

**S11-F008 · Basse · [STATIQUE] · Sécurité** — Quota IndexedDB du verrou d'essai (`trial-lock-client.ts`) : si IndexedDB est bloqué (mode privé Safari), le verrou d'essai est-il **silencieusement levé** (fail-open → re-trial infini) ou fail-closed ? À tracer.

## Note de couverture tests
`offline-outbox.test.ts` existe — auditer s'il teste (a) le JSON corrompu, (b) le quota plein, (c) l'ack sans id. La plupart des suites n'en testent qu'un seul.
