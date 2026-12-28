-- =====================================================================
-- Migration 92 — P2-15 (résidus) : anti-spam des notifications patron,
-- compteur des événements d'audit perdus (S19-F004), partitionnement
-- annuel du journal d'audit (S15-F004).
--
--   * Anti-spam notifications_patron : le scénario d'audit (« boutique
--     fermée chaque soir → 8 SMS ») est fermé par un déclencheur BEFORE
--     INSERT : déduplication 12 h par (client, type, cible) non traitée,
--     puis plafond dur de 20 par (client, type) et par jour (heure
--     d'Algérie) — au-delà, c'est une boucle, on écrête.
--   * S19-F004 : DÉJÀ couvert par la 87 (`journal_incidents`, compteur
--     journalier best-effort). La 92 ne duplique pas le mécanisme — un
--     premier projet de compteur redondant a été retiré après que le drill
--     (test 87) a montré l'écrasement du corps de 87.
--   * S15-F004 : la non-purge du journal est imposée (RI-06, 10 ans) ; le
--     résidu était le confort opérationnel. `journal_audit` devient une
--     table PARTITIONNÉE par année (range sur `cree_le`, partitions
--     2025→2031 + défaut) : les futures purges légales se feront par
--     DETACH/DROP de partition, jamais par DELETE. Immuabilité, RLS, FK,
--     index et commentaires recréés à l'identique de 40.
-- Rejouable (garde : ne s'exécute que si `journal_audit` n'est pas déjà
-- partitionnée).
-- =====================================================================

begin;

-- ---------------------------------------------------------------- anti-spam
create or replace function public.patisgest_antispam_notifications_patron()
returns trigger
language plpgsql
security definer
set search_path = ''
as $anti$
begin
  -- 1) Déduplication : une alerte non traitée pour la même cible < 12 h
  --    existe déjà — on ne rajoute pas un doublon que le patron devra
  --    traiter deux fois.
  if exists (
    select 1 from public.notifications_patron n
     where n.client_id = new.client_id
       and n.type = new.type
       and n.cible_type = new.cible_type
       and coalesce(n.cible_id, '') = coalesce(new.cible_id, '')
       and n.nom_produit = new.nom_produit
       and n.traite_statut = 'en_attente'
       and n.created_at > now() - interval '12 hours'
  ) then
    return null;
  end if;

  -- 2) Plafond dur : 20 notifications du même type par jour (heure
  --    d'Algérie). Au-delà c'est une boucle applicative, pas de l'info.
  if (select count(*) from public.notifications_patron n
       where n.client_id = new.client_id
         and n.type = new.type
         and (n.created_at at time zone 'Africa/Algiers')::date
             = (now() at time zone 'Africa/Algiers')::date) >= 20 then
    return null;
  end if;

  return new;
end;
$anti$;

revoke all on function public.patisgest_antispam_notifications_patron() from public, anon, authenticated;

drop trigger if exists a_notifications_patron_antispam on public.notifications_patron;
create trigger a_notifications_patron_antispam
  before insert on public.notifications_patron
  for each row execute function public.patisgest_antispam_notifications_patron();

-- ------------------------------------------------- compteur d'audit perdu
-- S19-F004 est DÉJÀ porté par la migration 87 (`journal_incidents`,
-- agrégat journalier + `patisgest_journaliser` v2). La 92 ne duplique PAS
-- le mécanisme : toute réémission ici écraserait le corps de 87.

-- ------------------------------------------ partitionnement annuel du journal
do $part$
declare
  v_partitionnee boolean;
  v_part record;
begin
  select exists (
    select 1
      from pg_partitioned_table pt
      join pg_class c on c.oid = pt.partrelid
      join pg_namespace n on n.oid = c.relnamespace
     where n.nspname = 'public' and c.relname = 'journal_audit'
  ) into v_partitionnee;

  if v_partitionnee then
    return; -- déjà partitionnée (rejeu) : rien à faire
  end if;

  -- 1) libérer les noms (table + index)
  alter table public.journal_audit rename to journal_audit_v1;
  alter index public.journal_audit_client_date_idx rename to journal_audit_v1_client_date_idx;
  alter index public.journal_audit_cible_idx rename to journal_audit_v1_cible_idx;
  alter index public.journal_audit_acteur_idx rename to journal_audit_v1_acteur_idx;

  -- 2) la table partitionnée (LIKE apporte defaults + NOT NULL, PAS la FK ni la PK)
  create table public.journal_audit (
    like public.journal_audit_v1 including defaults including constraints
  ) partition by range (cree_le);

  alter table public.journal_audit
    add constraint journal_audit_pk primary key (id, cree_le);
  alter table public.journal_audit
    add constraint journal_audit_client_fk foreign key (client_id) references public.clients (id);

  create index journal_audit_client_date_idx on public.journal_audit (client_id, cree_le desc);
  create index journal_audit_cible_idx on public.journal_audit (client_id, table_cible, ligne_id, cree_le desc);
  create index journal_audit_acteur_idx on public.journal_audit (client_id, acteur_id, cree_le desc);

  -- 3) partitions annuelles + défaut (les années hors bornes y atterrissent)
  create table journal_audit_2025 partition of public.journal_audit for values from ('2025-01-01') to ('2026-01-01');
  create table journal_audit_2026 partition of public.journal_audit for values from ('2026-01-01') to ('2027-01-01');
  create table journal_audit_2027 partition of public.journal_audit for values from ('2027-01-01') to ('2028-01-01');
  create table journal_audit_2028 partition of public.journal_audit for values from ('2028-01-01') to ('2029-01-01');
  create table journal_audit_2029 partition of public.journal_audit for values from ('2029-01-01') to ('2030-01-01');
  create table journal_audit_2030 partition of public.journal_audit for values from ('2030-01-01') to ('2031-01-01');
  create table journal_audit_2031 partition of public.journal_audit for values from ('2031-01-01') to ('2032-01-01');
  create table journal_audit_defaut partition of public.journal_audit default;

  -- Chaque partition est une table à part entière : interrogée DIRECTEMENT,
  -- elle n'applique PAS la RLS du parent. Sans ce durcissement, les droits par
  -- défaut (Supabase accorde tout à anon/authenticated sur les nouvelles
  -- tables) rendraient chaque partition lisible par anon en contournant la
  -- politique du parent.
  for v_part in
    select enfant.relname
      from pg_inherits i
      join pg_class enfant on enfant.oid = i.inhrelid
      join pg_class parent on parent.oid = i.inhparent
      join pg_namespace n on n.oid = parent.relnamespace
     where n.nspname = 'public' and parent.relname = 'journal_audit'
  loop
    execute format('revoke all on public.%I from public, anon, authenticated', v_part.relname);
    execute format('alter table public.%I enable row level security', v_part.relname);
  end loop;

  -- 4) reprise des données historiques, puis retrait de l'ancienne table
  insert into public.journal_audit select * from public.journal_audit_v1;
  drop table public.journal_audit_v1;

  -- 5) immuabilité, RLS et droits recréés à l'identique de 40
  drop trigger if exists journal_audit_immuable on public.journal_audit;
  create trigger journal_audit_immuable
    before update or delete on public.journal_audit
    for each row execute function public.patisgest_journal_audit_immuable();

  alter table public.journal_audit enable row level security;
  revoke all on public.journal_audit from public, anon, authenticated;
  grant select on public.journal_audit to authenticated;

  drop policy if exists journal_audit_lecture_proprietaire on public.journal_audit;
  create policy journal_audit_lecture_proprietaire on public.journal_audit
    for select to authenticated
    using (
      client_id = public.patisgest_mon_client()
      and public.patisgest_mon_role() = 'proprietaire'
    );

  comment on table public.journal_audit is
    'Journal d''audit NF-10 : qui, quoi, quand. Immuable, isolation par tenant, conservation 10 ans (RI-06). Partitionné par année (92) : les purges légales futures se font par DETACH/DROP de partition.';
end
$part$;

insert into public.app_schema_version(id,version,applique_le) values(1,92,now())
on conflict(id) do update set version=greatest(public.app_schema_version.version,excluded.version),applique_le=now();

commit;
