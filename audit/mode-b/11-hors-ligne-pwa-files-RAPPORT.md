# MODE B — Rapport Tranche 11/20 : Mode Hors-Ligne, PWA, Files d'Attente & Stockage Local

> **Périmètre** : `audit/mode-a/11-hors-ligne-pwa-files.md`. **Exécution réelle** : `npm test` → 1507/0/8 (dont suites offline/outbox) ; pas de navigateur (SW non exécuté ici).

## 1. Synthèse exécutive
- **Maturité** : élevée — SW conservateur versionné avec activation contrôlée, file outbox scopée par tenant/utilisateur avec cache mémoïsé et repli propre sur JSON corrompu, horodatage serveur à l'ingestion.
- **Verdict** : `Prêt après correctifs P1 listés` — le P1 est le **support localStorage** de la file (quota/éviction) partagé avec S06-F004.
- **Top risques** : file en `localStorage` (~5 Mo, éviction Safari 7 j) ; re-enqueue infini sur ack sans id (T06-F004).

## 2. Modèle réel, invariants & réfutations
**Invariants** : (I1) file = `window.localStorage` clé unique, écritures sous `navigator.locks` (`offline-outbox.ts:57,107`) ; (I2) lecture mémoïsée par contenu brut (`cachedRaw`) avec `try/catch` → snapshot `INVALID` **sans crash** (`:55-62`) ; (I3) scoping strict : `op.scopeKey === clientId && op.authUserId === authUserId` (`:70-72`) — pas de fuite inter-comptes sur appareil partagé ; (I4) SW : `VERSION "v4-coquille-hors-ligne"`, caches préfixés, purge des anciens caches, `skipWaiting` + `clients.claim` + message `SKIP_WAITING` (`sw.js:18-70`) ; (I5) l'ingestion serveur horodate **au serveur** : `created_at timestamptz not null default now()` (`62:87`) — l'horloge client ne persiste pas.

**Réfutations avec preuve** :
- **S11-F004 (SW jamais remplacé / double SW)** : RÉFUTÉE — version explicite + purge ancien cache (`sw.js:62`) + activation contrôlée (`:56,66,70`).
- **S11-F005 (JSON corrompu → crash/perte)** : RÉFUTÉE — `try/catch` + snapshot `INVALID` + `cachedRaw` conserve la donnée brute dans localStorage (récupérable après correction) — aucune exception ne casse l'app.
- **S11-F006 (horloge client déréglée fausse les journaux)** : RÉFUTÉE — `default now()` serveur à l'insertion RPC (`62:87,392`).
- **S11-F008 (verrou d'essai fail-open si IndexedDB bloqué)** : non tranchée ici — relevée pour P2 (le mode privé Safari reste à tracer dans `trial-lock-client.ts`, couverture multi-stockages déjà vue : localStorage + IDB + CacheStorage, donc la disparition d'un stockage ne lève pas le verrou — réfutation **partielle** par architecture multi-supports).

## 3. Constats

### S11-F001 — CONFIRMÉ : file durable sur `localStorage` (quota ~5 Mo partagé, éviction Safari ITP)
- **Sévérité :** Moyenne · **Statut :** PROUVÉ-STATIQUE · **Confiance :** Haute · **Catégorie :** Fiabilité/Panne
- **Localisation** : `offline-outbox.ts:57` (`window.localStorage.getItem(OFFLINE_OPS_STORAGE_KEY)`)
- **Preuve (calcul)** : quota localStorage ≈ 5 Mo **partagés** avec toutes les autres clés d'origine ; une journée de clôtures/ventes hors-ligne en JSON peut approcher le plafond → `QuotaExceededError` **à l'écriture** ; Safari ITP évite le localStorage après 7 jours sans interaction (poste caisse utilisé quotidiennement → risque faible mais réel sur tablette d'appoint).
- **Impact** : perte silencieuse d'une opération non encore enregistrée = recette manquante au retour du réseau.
- **Correctif** : migrer vers IndexedDB (déjà utilisé par le verrou d'essai — pattern présent dans le dépôt) + `navigator.storage.persist()` + signaler tout refus d'écriture à l'UI.
- **Test qui mord** : simulé — localStorage plein → l'opération doit être refusée **visiblement** (pas avalée).

### S11-F003 — (reporté T06-F004) ack `ok:true` sans `operationId` → re-enqueue infini
Machine de rejeu sans état terminal ; correctif commun : compteur de tentatives + état définitif + écho d'id exigé. Localisation : `offline-outbox.ts` (`syncOfflineOps`).

### S11-F007 — Page `/hors-ligne` : visibilité de la file à confirmer
- **Sévérité :** Basse · **Statut :** RISQUE-POTENTIEL · **Confiance :** Basse
- L'opérateur doit voir les opérations en attente + un bouton « rejouer ». `snapshotOfflineOpsNavigateur` expose le snapshot (API présente) — vérifier que `/hors-ligne` ou la pill réseau l'affiche. P2.

**Zones saines** : SW jamais de cache de pages compte (MODE A, re-confirmé : coquille `/hors-ligne` + statiques seulement) ; locks inter-onglets présents ; scope tenant/utilisateur strict sur la file.

## 4. Angles morts de tests
**Sans test** : quota plein ; rejeu multi-appareils (S07-F004) ; ack sans id ×N (S11-F003) ; éviction Safari.
**Faibles** : `offline-outbox.test.ts` — couvre le parsing (vert) mais pas le **refus d'écriture** (QuotaExceededError).

## 5. Plan de tests ciblé
| Type | Entrée | Attendu |
|---|---|---|
| Unitaire | `localStorage.setItem` throwing | refus d'écriture signalé, pas de perte |
| Unitaire | JSON corrompu | snapshot INVALID, app fonctionnelle (déjà vert) |
| Unitaire | ack sans id ×3 | état terminal (après correctif) |
| E2E | offline → 3 ventes → online | 3 écritures, 0 duplicata (avec client_ref) |

## 6. Plan d'action priorisé
- **P1** : migration IndexedDB + `persist()` (S11-F001) ; état terminal rejeu (S11-F003/T06-F004).
- **P2** : UI de la file sur `/hors-ligne` ; tracer le verrou d'essai en mode privé (S11-F008).
- **P3** : bump VERSION SW documenté dans le runbook de release.

## 7. Verdict & Passe 2
**`Prêt après correctifs P1 listés`** — la conception hors-ligne est remarquablement prudente (scope strict, serveur horodateur, SW versionné) ; le support de stockage de la file est le seul maillon faible structurel.
**Bilan Passe 2** : réfutations S11-F004/F005/F006 avec ancres ; S11-F008 partiellement réfutée (multi-stockages) ; S11-F001 confirmée avec le calcul de quota ; liaison explicite S11-F003 ↔ S06-F004 ↔ S07-F004 (un seul chantier).
