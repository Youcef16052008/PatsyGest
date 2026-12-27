# Tranche 06 — Machines à États, Workflows & Invariants Métier

## Périmètre assigné (fichiers exacts)
- `patisgest-app/src/lib/actions-{caisse,cakes,achats,credits,haccp,production,donnees}.ts` (partie transitions)
- `patisgest-app/supabase/06-ventes-caisse-fefo.sql`, `07-of-production.sql`, `08-transferts.sql`, `09-journaux-ecritures.sql`, `11-import-z.sql`
- `patisgest-app/supabase/27-commandes-vitrine.sql`, `31-publication-vitrine.sql`, `46-credits-clients.sql`, `22-cake-production.sql`
- `patisgest-app/src/lib/offline-outbox.ts` (machine à états de rejeu — partagée T11 pour le stockage)
- `patisgest-app/src/lib/cloture*.ts` (cycle de vie de clôture de caisse)

## Exclusions (hors périmètre)
- Arithmétique des montants → **T05**. Verrous/idempotence mécanisme → **T07**. Contraintes/types SQL → **T08**.

## Tests à auditer
- `patisgest-app/tests/concurrence-transfert-reel.test.mjs`
- `patisgest-app/tests/integration/*cloture*.mjs`, `tests/*vitrine-commande*.mjs`
- `patisgest-app/src/lib/offline-outbox.test.ts`

## Hypothèses techniques (ancrées `fichier:ligne`)

**S06-F001 · Haute · PROUVÉ-STATIQUE · Logique/Sécurité** — Transitions d'état caisse : vérifier que l'annulation/« Z » d'une vente est faite **exclusivement** par fonction SQL (avec re-vérification du client et du rôle) et jamais par un UPDATE direct de Server Action sur la colonne `statut`. Chercher dans `actions-caisse.ts` tout `.update({ statut: ... })` : un UPDATE direct contourne les invariants du journal (`09-journaux-ecritures.sql` enregistre les écritures de clôture) → vente annulée sans trace comptable. *Test qui mord* : annuler une vente déjà clôturée et vérifier le refus SQL.

**S06-F002 · Haute · [STATIQUE] · Logique** — Crédits clients (`46-credits-clients.sql`) : cycle « accordé → partiel → soldé → re-ouvert ». Hypothèse de blocage : le statut est déduit (`case when reste=0 then 'solde'`) ou stocké ? S'il est **stocké**, une écriture directe du montant sans mise à jour du statut crée un crédit « soldé » avec reste > 0 (invariant brisé silencieux). *À tracer* : qui écrit `statut_credit` et à quels endroits.

**S06-F003 · Moyenne · [STATIQUE] · Logique** — Commandes vitrine (`27-commandes-vitrine.sql`) : lifecycle `soumise → confirmée → préparée → retirée/payée → annulée`. Vérifier : (a) l'annulation après paiement est-elle possible côté vitrine publique (remboursement non tracé) ? (b) le retrait par code de suivi (`suivi/[code]`) ne peut pas confirmer une commande **d'un autre tenant** si `code` est global et non scoping par `client_id` dans la requête SQL.

**S06-F004 · Moyenne · PROUVÉ-STATIQUE · Fiabilité/State** — `offline-outbox.ts` : le rejeu traite un ack `ok:true` **sans** `operationId` correspondant comme échec transitoire (`isTransientFailure`) → re-enqueue **infini** si le serveur n'écho jamais l'id. Machine à états du rejeu sans état terminal `ERREUR_DEFNITIVE` : la file grossit à chaque session. *Impact* : batterie/quota localStorage (S11) et re-soumissions répétées du même effet métier si le serveur a en réalité appliqué l'opération (double effet). *Correctif* : ack signé obligatoire + compteur de tentatives → file d'attente d'inspection.

**S06-F005 · Moyenne · [STATIQUE] · Logique** — OF production (`07-of-production.sql:89-94`) : `creer_of` idempotent par `client_ref` retourne l'OF existant **sans comparer le payload** : un client qui rejoue le même `client_ref` avec des consommations différentes reçoit le 1er OF (1er écrit gagnant silencieux). Voir S07-F00x pour le verdict mécanisme ; côté machine à états : le draft OF orphelin (créé mais jamais consommé car l'app a crashé avant la confirmation) reste-t-il bloqué à l'état `en_cours` pour toujours ?

**S06-F006 · Moyenne · [STATIQUE] · Logique** — Transferts (`08-transferts.sql` + `37-transfert-client-ref.sql`) : machine « préparé → signé → reçu ». `bons_transfert_signes` porte la signature (zéro papier, `66-durcissement-zero-papier-dz.sql`). Hypothèse : la signature est un champ texte/base64 déposé par le client — un bon « reçu » peut-il être **signé deux fois** avec des réceptions différentes (pas de contrainte unique sur bon_id) ? *Test* : POST deux signatures sur le même bon.

**S06-F007 · Basse · [STATIQUE] · Logique** — Suppression douce vs dure : `62-suite-pro-dz.sql:85` `offline_operations ... on delete cascade` depuis `clients`. Vérifier que la suppression d'un client (RGPD/droit d'effacement T19) cascade bien sur toutes les entités **métier** (ventes ? crédits ? commandes vitrine ?) — sinon orphelins de références sur les tables sans FK (rapports comptables incohérents).

**S06-F008 · Basse · [STATIQUE] · Logique/UI-only** — Publication vitrine (`31-publication-vitrine.sql`) : bascule brouillon ↔ publiée. Hypothèse : les horaires d'ouverture de vitrine (fermé la nuit) sont-ils vérifiés **côté serveur** au moment de `commander` (action anonyme) ou seulement côté UI ? S'ils sont UI-only, une commande hors horaires est acceptée et cuisine le stock.

## Note de couverture tests
`concurrence-transfert-reel.test.mjs` est le seul test visiblement dédié à une machine à états sous concurrence. Les transitions annulation/Z/credit ne semblent pas couvertes — zone grise forte.
