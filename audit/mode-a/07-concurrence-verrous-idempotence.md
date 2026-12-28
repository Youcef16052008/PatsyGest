# Tranche 07 — Concurrence, Verrous, Isolation SQL & Idempotence

## Périmètre assigné (fichiers exacts)
- `patisgest-app/supabase/06-ventes-caisse-fefo.sql` (déduction FEFO), `07-of-production.sql`, `16-creer-of-idempotent.sql`, `37-transfert-client-ref.sql`
- `patisgest-app/supabase/{01,05,09,10,11,12,14,15,21,22,23,27,31,45,46,48}.sql` — verrous `FOR UPDATE` / advisory
- `patisgest-app/src/lib/offline-outbox.ts` — file de rejeu concurrente
- `patisgest-app/src/lib/actions-{caisse,credits,achats}.ts` — doubles soumissions
- Niveau d'isolation réel des RPC (READ COMMITTED par défaut PostgreSQL)

## Exclusions (hors périmètre)
- Transitions métier légales → **T06**. Types/contraintes → **T08**. Perf des verrous → **T15**.

## Tests à auditer
- `patisgest-app/tests/concurrence-transfert-reel.test.mjs` (seul test de concurrence réel visible)
- `patisgest-app/tests/roadmap-vague4-db.test.mjs`

## Hypothèses techniques (ancrées `fichier:ligne`)

**S07-F001 · Haute · PROUVÉ-STATIQUE · Concurrence/Idempotence** — `07-of-production.sql:89-94` + `16-creer-of-idempotent.sql:12-14` : l'idempotence repose sur l'index partiel unique `ofs_client_ref_uniq on ordres_fabrication(client_id, client_ref) where client_ref is not null`. *Défaut* : le payload **n'est pas comparé** à l'OF existant — même clé + consommations différentes = réponse « succès » avec le 1er payload appliqué (1er-écrit-gagnant silencieux). *Reproduction* : POST `client_ref:"A"` consommant 2 kg, puis rejouer `client_ref:"A"` consommant 10 kg → 200 OK, 2 kg déduits. *Correctif* : comparer un hash du payload ; mismatch → 409.

**S07-F002 · Moyenne · [STATIQUE] · Concurrence** — Déduction FEFO (`06-ventes-caisse-fefo.sql`) : si la boucle `FOR UPDATE` parcourt les lots **sans ORDER BY canonique** sur les locks, deux ventes concurrentes du même article peuvent se verrouiller mutuellement (déadlock A→lot1,lot2 vs B→lot2,lot1) → annulation d'une transaction (retry implicite absent). *À vérifier* : `order by` avant `for update` dans la boucle de déduction.

**S07-F003 · Haute · [STATIQUE] · Concurrence/Fiabilité** — Clôtures de caisse et journal (`09-journaux-ecritures.sql`, `11-import-z.sql`) : une clôture **double** (double-clic, deux onglets) — y a-t-il une contrainte d'unicité `(client_id, date_métier)` sur `clotures` ou un advisory lock ? Sans elle, deux clôtures pour le même jour métier → tiroir doublé, journal divergent. *Test qui mord* : deux POST clôture simultanés → un seul succès.

**S07-F004 · Moyenne · PROUVÉ-STATIQUE · Concurrence** — `offline-outbox.ts:107` : la file est protégée par `navigator.locks.request(...)` — verrou **navigateur local**, pas serveur. Deux onglets sur deux appareils rejouent la même file **sans coordination serveur** ; l'idempotence serveur (S07-F001) devient alors la seule défense, et elle ne couvre que `creer_of`. Pour clôtures/transferts/crédits rejoués : pas de clé d'idempotence → doubles écritures réelles. *Correctif* : généraliser `client_ref` (64-caractères) à toutes les écritures hors-ligne.

**S07-F005 · Moyenne · [STATIQUE] · Concurrence/Logique** — Crédits (`46-credits-clients.sql`) : paiement partiel concurrent (deux vendeurs encaissent le même crédit) — la fonction SQL lit `reste` puis `update` sans `for update` → READ COMMITTED permet un paiement au-delà du reste (reste négatif). *À vérifier* : présence de `for update` sur la ligne crédit dans la RPC de paiement.

**S07-F006 · Moyenne · [STATIQUE] · Concurrence** — Ré-entrée des Server Actions Next : le framework rejoue parfois les actions sur réseau instable. Vérifier que les actions d'écriture sensibles (`actions-caisse.ts`, `actions-credits.ts`) possèdent une clé de déduplication côté client **et** serveur, sinon un retry Next.js double la vente.

**S07-F007 · Basse · [STATIQUE] · Concurrence** — `supabase/48-notifications-patron.sql` : notifications poussées par trigger — sous rafale (100 ventes/min), un trigger non-bloquant doit être `set config` idempotent. Vérifier qu'un échec d'insertion notification ne fait pas **rollback** de la vente (trigger non `deferrable`).

**S07-F008 · Informationnelle · [STATIQUE] · Concurrence** — Isolation par défaut : rien dans le dépôt ne change le niveau d'isolation (pas de `set transaction isolation level serializable`). Le modèle repose donc sur : contraintes UNIQUE (20 index uniques détectés), `FOR UPDATE` (~20 fichiers), et idempotence par `client_ref`. Ce modèle est **cohérent** mais sa couverture d'écritures critiques doit être vérifiée table par table (clôtures, crédits, transferts).

## Note de couverture tests
Un seul test de concurrence réel (`concurrence-transfert-reel.test.mjs`). Les écritures critiques caisse/crédit/clôture n'ont pas de test « deux sessions simultanées ». Test minimal qui mord : deux `creer_of` mêmes `client_ref` payloads différents → attendre 409.
