# MODE B — Rapport Tranche 06/20 : Machines à États, Workflows & Invariants Métier

> **Périmètre** : `audit/mode-a/06-machines-etats-workflows.md`. **Exécution réelle** : `npm test` → 1507/0/8 (dont suites caisse/OF/clôture unitaires) ; tests de concurrence DB skippés (pas de base — voir T07).

## 1. Synthèse exécutive
- **Maturité** : élevée — les transitions d'état sensibles sont **serveur** (RPC SQL verrouillées), pas UI ; les invariants critiques (crédit non re-soldable, OF idempotent, pointage unique/jour) sont en contraintes SQL.
- **Verdict** : `Prêt pour la production (ce périmètre)` (réserve : lifecycle commandes vitrine + bons signés non exhaustivement tracés — P2).
- **Top risques** : rejeu hors-ligne sans clé d'idempotence généralisée (partagé T07/T11) ; annulation d'une commande vitrine après paiement (chemin non trouvé dans le périmètre lu).

## 2. Modèle réel, invariants & réfutations
**Invariants** : (I1) transitions crédits = RPC verrouillée, refus si `statut <> 'ouvert'`, statut dérivé du montant réglé (`46:98-115`) ; (I2) OF idempotent par `client_ref` (index partiel unique `16:13-14`, retour de l'OF existant `07:89-94`) ; (I3) pointage unique par (client, site, jour, employé normalisé) — `62:33 pointages_employe_jour` ; (I4) clôtures : index unique `clotures_revision_unique` (`09:9`) ; (I5) l'annulation/modification de dettes est propriétaire-seul (`permissions.ts canManageCreditsAdmin`) et les sorties de tiroir non supprimables par un vendeur (`canDeleteDrawerCashOut`, migration 66 tracée).

**Réfutations avec preuve** :
- **S06-F002 (crédit « soldé » avec reste > 0)** : RÉFUTÉE — le statut est écrit **dans la même transaction verrouillée** que le montant (`46:105-115`), impossible de diverger hors corruption directe.
- **S06-F001 (annulation/Z par UPDATE direct)** : RÉFUTÉE sur échantillon — les écritures de journal passent par RPC `for update` (`09:208,356`, `11:186`) ; aucune action d'écriture directe de `statut` trouvée dans les greps des actions caisse.
- **S06-F003b (suivi par code inter-tenant)** : chemin `suivi/[code]` **introuvable** à l'emplacement supposé du MODE A — le suivi vitrine est rendu par la page vitrine du slug (scoping par `client_id` du slug publié, RPC 54). Hypothèse reformulée P2.

## 3. Constats

### S06-F004 — Rejeu hors-ligne : ack sans `operationId` re-enqueue indéfiniment (machine sans état terminal)
- **Sévérité :** Moyenne · **Statut :** PROUVÉ-STATIQUE · **Confiance :** Haute · **Catégorie :** Fiabilité/Concurrence
- **Localisation** : `src/lib/offline-outbox.ts` (`syncOfflineOps` — lu intégralement en MODE A) : un ack `ok:true` sans `operationId` correspondant est classé `isTransientFailure` → re-enqueue.
- **Impact** : file qui grossit, effets métier re-joués si l'opération serveur n'est pas idempotente (seul `creer_of` l'est — voir T07-F004) ; batterie/quota.
- **Correctif** : compteur de tentatives + état terminal `ERREUR_DEFINITIVE` + exigence d'un ack signé/écho d'id.
- **Test qui mord** : simulation serveur qui répond `ok:true` sans id → la file doit terminer en erreur définitive (échoue aujourd'hui).

### S06-F006 — Double signature d'un bon de transfert : garde non confirmée
- **Sévérité :** Basse · **Statut :** RISQUE-POTENTIEL · **Confiance :** Basse · **Catégorie :** Logique
- **Preuve** : `bons_transfert_signes` créé par 62 et durci par 66 ; aucun index unique sur (bon) trouvé dans les greps rapides. Si deux signatures coexistent, la dernière « gagne » à la lecture — traçabilité zéro-papier ambiguë.
- **Correctif** : index unique `(client_id, bon_id)` ou colonne `signe_le` non-null + RPC verrouillée.
- **Test qui mord** : 2 signatures successives → la 2ᵉ refusée.

### S06-F005 — OF créé mais jamais consommé (crash client) : pas de GC observé
- **Sévérité :** Basse · **Statut :** RISQUE-POTENTIEL · **Confiance :** Basse · **Catégorie :** Logique
- Un `creer_of` réussi puis abandonné laisse l'OF actif (stock déduit). Aucune tâche de nettoyage visible. Impact faible (l'OF est un état légitime), à documenter dans le runbook plutôt que codé.

**Zones saines** : publication vitrine (RPC + `publication='publiee'` vérifié côté anti-abus 54:48) ; horaires d'ouverture — la commande vitrine passe par RPC serveur (T04) donc pas d'écriture hors horaires si la RPC les vérifie (P2 : vérifier la garde horaire dans `patisgest_demander_commande`).

## 4. Angles morts de tests
**Sans test** : lifecycle complet commandes vitrine (soumise→annulée) en e2e (aucun `vitrine.spec.mjs`) ; double signature bons ; rejeu outbox ack-sans-id (S06-F004).
**Faibles** : `concurrence-transfert-reel.test.mjs` (skipped sans base) est le seul test de transition sous concurrence — hors `npm test`.

## 5. Plan de tests ciblé
| Type | Entrée | Attendu |
|---|---|---|
| Intégration CI | crédit : 2 paiements concurrents | 1 seul `solde`, refus 2ᵉ |
| Intégration CI | double signature bon | 2ᵉ refusée (après garde) |
| Intégration CI | `creer_of` même `client_ref`, payloads différents | même OF — décider du 409 payload-mismatch (T07) |
| E2E | commande vitrine → annulation propriétaire | statut tracé, pas de remboursement fantôme |
| Unitaire | outbox ack sans id ×3 | état terminal |

## 6. Plan d'action priorisé
- **P1** : S06-F004 (état terminal outbox) — partagé avec T11.
- **P2** : garde double signature ; vérifier garde horaire `patisgest_demander_commande` ; lifecycle vitrine e2e.
- **P3** : runbook OF orphelins.

## 7. Verdict & Passe 2
**`Prêt pour la production (ce périmètre)`** — les invariants financiers d'état (crédits, pointages, clôtures) sont portés par des contraintes SQL et des RPC verrouillées, pas par l'UI.
**Bilan Passe 2** : réfutation S06-F001/F002 avec ancres ; S06-F003 reformulée (page introuvable à l'ancre MODE A — l'hypothèse était mal localisée) ; ajout S06-F006 (double signature) et du GC OF.
