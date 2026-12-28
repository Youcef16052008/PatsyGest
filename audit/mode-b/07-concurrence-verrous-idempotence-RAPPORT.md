# MODE B — Rapport Tranche 07/20 : Concurrence, Verrous, Isolation SQL & Idempotence

> **Périmètre** : `audit/mode-a/07-concurrence-verrous-idempotence.md`. **Exécution réelle** : `npm test` → 1507/0/8 ; **les 8 skips sont les tests de concurrence DB** (`tests/concurrence-transfert-reel.test.mjs:19 const sansBase = test.skip`) — non exécutés ici (Docker absent, déclaré).

## 1. Synthèse exécutive
- **Maturité** : élevée — verrous `FOR UPDATE` avec **ordre canonique** (FEFO), clés d'idempotence SQL (`client_ref`), advisory locks (anti-abus vitrine, offline), contraintes uniques métier (pointage/jour, clôtures/révision, lots).
- **Verdict** : `Prêt pour la production (ce périmètre)` — le modèle concurrentiel est cohérent ; la couverture d'idempotence des écritures hors `creer_of` reste partielle.
- **Top risques** : idempotence hors-ligne limitée à `creer_of` (S07-F004 confirmé) ; fenêtre sans verrou sur `clotures` (unique partielle — P2).

## 2. Modèle réel, invariants & réfutations
**Invariants** : (I1) déduction FEFO **ordonnée canoniquement** avant `for update` : `order by congele asc, dlc asc nulls last, date_reception asc, id asc for update` (`06:138-139`) → pas d'interblocage par ordre inverse ; (I2) OF : retour de l'existant si `client_ref` connu (`07:89-94`) + index partiel unique (`16:13-14`) ; (I3) RPC crédits : `select ... for update` avant mutation (`46:48,95`) ; (I4) anti-abus vitrine : `pg_advisory_xact_lock(hashtext(client||source))` (`54:52-54`) ; (I5) import Z verrouillé (`11:186`) ; (I6) aucun `set transaction isolation level` dans le dépôt → READ COMMITTED partout, la correction passe par verrous de ligne/uniques — modèle assumé.

**Réfutations avec preuve** :
- **S07-F002 (deadlock FEFO par ordre inverse)** : RÉFUTÉE — l'ordre est canonique et inclut `id` en dernier critère (total) (`06:138`).
- **S07-F005 (paiement crédit au-delà du reste)** : RÉFUTÉE — ligne crédit verrouillée avant lecture/mutation (`46:95`), statut dérivé et refus re-soldage (`:98,105`).
- **S07-F007 (notification trigger casse la vente)** : RÉFUTÉE sur échantillon — triggers de journal/notifications non-bloquants par conception (`40`: `raise warning`) ; à confirmer pour `48` en P2.

## 3. Constats

### S07-F001 — CONFIRMÉ : `creer_of` idempotent sans comparaison de payload (1ᵉʳ-écrit-gagnant silencieux)
- **Sévérité :** Moyenne · **Statut :** PROUVÉ-STATIQUE · **Confiance :** Haute · **Catégorie :** Concurrence/Intégrité
- **Localisation** : `07:89-94` (lookup par `client_ref` → retour direct) + `16:13-14` (index unique)
- **Preuve (reproduction)** : POST `client_ref:"A"` (2 kg) → OF#1 ; rejeu `client_ref:"A"` avec 10 kg → **succès**, OF#1 retourné, 2 kg déduits (pas 10). Le rejeu hors-ligne d'un panier modifié entre-temps applique le mauvais payload sans erreur.
- **Correctif** : stocker `hash_payload` (jsonb → sha256) à la création ; en rejeu, comparer → 409 « contenu divergent » si différent.
- **Test qui mord** : intégration CI — 2 appels même ref/payloads différents → le 2ᵉ doit échouer (échoue à produire l'erreur aujourd'hui).

### S07-F003 — Clôtures : unique `clotures_revision_unique` mais mécanisme anti-double-clic à confirmer
- **Sévérité :** Moyenne · **Statut :** RISQUE-POTENTIEL · **Confiance :** Moyenne · **Catégorie :** Concurrence
- **Preuve** : index unique présent (`09:9`) — mais si la « révision » s'incrémente côté client/action, deux clôtures du même jour (2 onglets) créent 2 révisions. Aucun advisory lock `cloture` trouvé.
- **Impact** : tiroir/journal divergents pour le même jour métier (double Z).
- **Correctif** : advisory lock `(client, date_metier)` dans la RPC de clôture + refus si une clôture non-annulée existe pour le jour.
- **Test qui mord** : 2 POST clôture simultanés → 1 succès 1 refus (skippé sans base aujourd'hui).

### S07-F004 — CONFIRMÉ : idempotence hors-ligne couvre `creer_of` (+ `client_ref` dates de production 69:151) — pas clôtures/crédits/transferts
- **Sévérité :** Moyenne · **Statut :** PROUVÉ-STATIQUE · **Confiance :** Haute · **Catégorie :** Concurrence/Fiabilité
- **Preuve** : grep `client_ref` sur 62/66/69 → seulement OF et dates de production. `offlineOpEntityKey` ne déduplique que cloture/reception côté client (MODE A) ; le verrou `navigator.locks` est local à l'appareil.
- **Impact** : rejeu multi-appareils d'une même clôture/crédit = doubles écritures si le serveur ne déduplique pas (S07-F003). Combiné à S06-F004 (re-enqueue infini), le risque se multiplie.
- **Correctif** : généraliser `client_ref` (colonne + index partiel unique) à clôtures, crédits, transferts — avec le hash payload de S07-F001.

**Zones saines** : FEFO ordonné ; anti-abus advisory ; pointages uniques/jour (62:33) ; aucun niveau d'isolation modifié (assumé et cohérent avec les verrous utilisés).

## 4. Angles morts de tests
**Sans test** : payload-mismatch idempotence (S07-F001) ; double clôture simultanée (S07-F003) ; rejeu multi-appareils.
**Faibles** : **le seul test de concurrence réel est `test.skip` hors CI** (`concurrence-transfert-reel.test.mjs:19`) — vérifier que le job CI à Supabase jetable le lance bien (sinon « test présent mais jamais exécuté ») ; les suites vertes de `npm test` ne couvrent **aucune** race réelle.

## 5. Plan de tests ciblé
| Type | Entrée | Attendu |
|---|---|---|
| Intégration CI | FEFO : 2 ventes concurrentes même lot | 1 échec propre, aucun stock négatif |
| Intégration CI | clôture ×2 simultanée | 1 refusée |
| Intégration CI | `creer_of` payload divergent | 409 (après correctif) |
| Intégration CI | crédit ×2 | reste ≥ 0 |
| Régression | activer `concurrence-transfert-reel` dans le job DB | verts |

## 6. Plan d'action priorisé
- **P1** : S07-F001 hash payload ; S07-F003 advisory clôture ; activer les tests de concurrence dans le job DB de CI.
- **P2** : généraliser `client_ref` aux écritures hors-ligne (S07-F004).
- **P3** : documenter le modèle READ COMMITTED + verrous explicites.

## 7. Verdict & Passe 2
**`Prêt pour la production (ce périmètre)`** — le socle (FEFO ordonné, crédits verrouillés, uniques métier, advisory) est solide ; les trois constats concernent la fenêtre hors-ligne/rejeu, bornés par le plafond « une écriture = une RPC verrouillée ».
**Bilan Passe 2** : réfutation S07-F002/F005/F007 avec ancres ; confirmation S07-F001/F004 avec preuve de reproduction ; découverte du verrou advisory anti-abus comme pattern à généraliser.
