# Tranche 08 — Modèle de Données, Contraintes, Fuseaux Horaires & Intégrité Référentielle

## Périmètre assigné (fichiers exacts)
- `patisgest-app/src/lib/dz-date.ts` — fuseau métier unique `Africa/Algiers`
- `patisgest-app/supabase/01-socle.sql` (socle), `03-sprint2-modules.sql`, `43-unicite-lot.sql`
- `patisgest-app/supabase/62-suite-pro-dz.sql`, `63-cohesion-sauvegarde-et-liaisons.sql`, `69-solidification-integrite-complete.sql` (cohérence)
- `patisgest-app/src/lib/{journal-input,suite-pro-cache}.ts` (types applicatifs)
- Types SQL vs types TS sur les montants (`numeric(16,2)` ↔ `number`)

## Exclusions (hors périmètre)
- Perf/index → **T15**. RLS/politiques → **T03**. Cycle de vie métier → **T06**.

## Tests à auditer
- `patisgest-app/src/lib/dz-date.test.ts` (vérifier minuit, UTC+1, pas de DST)
- `patisgest-app/tests/roadmap-vague4-db.test.mjs`

## Hypothèses techniques (ancrées `fichier:ligne`)

**S08-F001 · Haute · PROUVÉ-STATIQUE · Données/Fuseau** — `dz-date.ts:2-13` : le dépôt déclare un contrat fort « fuseau métier unique `Africa/Algiers` (UTC+1, aucun DST) ; `at time zone 'Africa/Algiers'` reste la vérité côté SQL ». *Vérifier* qu'aucun module ne viole ce contrat par un `new Date(...).toISOString().slice(0,10)` naïf (50 fichiers utilisent `toISOString`) : un client à UTC+0 ou UTC+4 obtient la **date métier du mauvais jour** près de minuit. *Reproduction* : clôture à 00:30 heure d'Algérie depuis un navigateur en UTC → la clôture est datée du jour précédent. *Test qui mord* : figer l'horloge TZ=UTC et clôturer à 00:30 Algiers.

**S08-F002 · Moyenne · [STATIQUE] · Données** — `43-unicite-lot.sql` : unicité du lot (probablement `(client_id, reference, date_peremption)`). Vérifier le comportement PostgreSQL face à `NULL` : dans un index unique btree, `NULL != NULL` → deux lignes identiques avec date de péremption NULL passent la contrainte → doublons de lots silencieux (double comptabilité de stock).

**S08-F003 · Moyenne · [STATIQUE] · Données/Évolution** — Chaîne SQL : `scripts/construire-chaine-sql.mjs:3` déclare « chaîne SQL 01→58 appliquée au pilote » alors que `supabase/` contient **84 migrations** (01→84). Les migrations 59→84 (dont 62/63/64/66/69/76/82/83/84) sont **hors enveloppe d'intégrité** : aucun checksum n'atteste leur contenu déployé. DRIFT entre le discours d'intégrité (CI `build:chain -- --check`) et la réalité (26 migrations non couvertes).

**S08-F004 · Moyenne · [STATIQUE] · Données/API** — Montants `numeric(16,2)` côté SQL ↔ `number` JS côté TS : PostgreSQL `numeric` accepte 99999999999999.99 mais JS `number` perd la précision au-delà de 2^53. Le transport PostgREST renvoie des nombres JSON — un montant > 9×10^15 centimes est théoriquement invalide mais le type applicatif ne le borne pas. Vérifier les bornes côté validation (T09) : un montant de vente borné à combien ?

**S08-F005 · Moyenne · [STATIQUE] · Données** — `62-suite-pro-dz.sql:84-92` `offline_operations`: PK `(client_id,id)`, `payload jsonb`, `resultat jsonb`. Le payload est libre : aucune contrainte de schéma jsonb (pas de `check (jsonb_typeof(payload)='object')`, pas de versionnage `kind` énuméré). Un `kind` inconnu ingéré par une future RPC = comportement indéfini. *Correctif* : `check (kind in (...))` + version du payload.

**S08-F006 · Basse · [STATIQUE] · Données/Compat** — Compat ascendante du schéma : les migrations ajoutent des colonnes avec `add column if not exists` mais vérifier qu'aucune migration ne **renomme** ni ne **typifie différemment** une colonne existante (casse les sauvegardes antérieures restaurées — lien T12/T18). `63-cohesion-sauvegarde-et-liaisons.sql` est le candidat à relecture pour ce risque.

**S08-F007 · Basse · [STATIQUE] · Données** — FK et orphelins : les tables ajoutées tardivement (62→84) référencent-elles toutes `clients(id)` ? Une table métier sans FK `client_id` (ex. sig_snapshots ?) échapperait à la cascade de suppression et garderait des données d'un client effacé (RGPD, lien T19).

**S08-F008 · Basse · [STATIQUE] · Données/Fuseau** — `pointages_avances`, `fetes`, horaires : dates stockées en `date` (sans tz) vs `timestamptz`. Le mélange des deux types pour le même concept « jour métier » crée des comparaisons implicites (`date = timestamptz::date`) sensibles au fuseau. Inventorier et unifier via les helpers de `dz-date.ts`.

## Note de couverture tests
Aucun test automatique ne semble vérifier « le schéma 84 == le schéma restauré depuis une sauvegarde » (drift d'export/import). Le test `roadmap-vague4-db.test.mjs` doit être audité pour savoir s'il crée réellement les tables 62+.
