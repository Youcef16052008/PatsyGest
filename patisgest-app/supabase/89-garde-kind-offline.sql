-- Migration 89 — garde de domaine : `offline_operations.kind` énuméré (P2-15, S08-F005).
--
-- La file hors-ligne serveur acceptait n'importe quel `kind` (texte libre) :
-- un faute de frappe côté client créait une opération jamais synchoronisable,
-- invisible des compteurs par type. La source de vérité est
-- `OFFLINE_OP_KINDS` (offline-outbox.ts) : cloture, transfert, reception,
-- alerte_vitrine, sig_config, sig_snapshot, pointage, dette, crm.
--
-- CHECK ... NOT VALID : les lignes historiques ne sont pas revalidées (aucun
-- verrou long), mais TOUTE nouvelle écriture est contrainte. Les `kind`
-- présents en production (sig_config, reception, cloture, transfert,
-- inventaire_physique 76, auto_stocker_document 73) sont
-- tous dans l'énumération — vérifié avant application.

begin;

alter table public.offline_operations
  add constraint offline_operations_kind_enum
  check (kind in ('cloture','transfert','reception','alerte_vitrine','sig_config','sig_snapshot','pointage','dette','crm','inventaire_physique','auto_stocker_document'))
  not valid;

insert into public.app_schema_version(id,version,applique_le) values(1,89,now())
on conflict(id) do update set version=greatest(public.app_schema_version.version,excluded.version),applique_le=now();

commit;
