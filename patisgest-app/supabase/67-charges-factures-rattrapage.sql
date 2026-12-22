-- =====================================================================
-- Migration 67 — Rattrapage de la table `charges_factures` (migration 64).
--
-- Pourquoi cette migration existe
-- -------------------------------
-- La production est en version 65 alors que la 64 n'a jamais été appliquée :
-- son historique de migrations (`list_migrations`) saute de la 63 à la
-- 65 (`apply_migration_65_terrain_dz_cloud_sync`). La 65 ayant été appliquée
-- « à la main », rien n'a réinstallé `charges_factures`.
--
-- Conséquence constatée : la migration 66 échouait à l'application, car sa
-- version de `patisgest_restaurer_sauvegarde_interne` listait
-- `charges_factures` — une table inexistante en production. La sauvegarde et
-- la restauration étaient donc bloquées en même temps que le reste du
-- durcissement.
--
-- Ce fichier est le bloc « table + policies + droits » de la migration 64,
-- rejoué tel quel et **idempotent** : `create table if not exists`,
-- `drop policy if exists` avant chaque `create policy`. Il ne réécrit ni la
-- 64 (append-only) ni la 65. La migration 66 filtre de son côté les tables
-- réellement présentes, donc l'ordre 66 → 67 reste sûr.
--
-- Version de schéma : laissée à 66 (cette migration est additive, sans
-- changement de contrat applicatif).
-- =====================================================================
begin;

do $$ begin
  if to_regclass('public.app_schema_version') is null then
    raise exception 'Migration 67 : table app_schema_version absente (migrations 35..66 requises).';
  end if;
  if to_regclass('public.clients') is null or to_regclass('public.sites') is null then
    raise exception 'Migration 67 : tables clients/sites absentes (migrations 01..03 requises).';
  end if;
end $$;

create table if not exists public.charges_factures (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references public.clients(id) on delete cascade,
  site_id uuid references public.sites(id) on delete set null,
  date_facture date not null default (now() at time zone 'Africa/Algiers')::date,
  categorie text not null check (categorie in ('gaz', 'electricite', 'eau', 'loyer', 'autre')),
  organisme text not null check (length(btrim(organisme)) between 1 and 120),
  reference text not null default '' check (length(reference) <= 80),
  periode text not null default '' check (length(periode) <= 80),
  montant_da numeric(14,2) not null check (montant_da > 0 and montant_da <= 100000000),
  note text check (note is null or length(note) <= 500),
  source text not null default 'manuel' check (source in ('photo_ia', 'manuel')),
  auteur_id uuid,
  created_at timestamptz not null default now()
);

create index if not exists idx_charges_factures_client_date
  on public.charges_factures (client_id, date_facture desc, created_at desc);

alter table public.charges_factures enable row level security;

drop policy if exists charges_factures_select_owner on public.charges_factures;
create policy charges_factures_select_owner on public.charges_factures
  for select
  using (
    client_id = public.patisgest_mon_client()
    and public.patisgest_mon_role() = 'proprietaire'
  );

drop policy if exists charges_factures_insert_staff on public.charges_factures;
create policy charges_factures_insert_staff on public.charges_factures
  for insert
  with check (
    client_id = public.patisgest_mon_client()
    and public.patisgest_mon_role() in ('proprietaire', 'labo')
    and (
      site_id is null
      or exists (
        select 1 from public.sites s
         where s.id = site_id
           and s.client_id = public.patisgest_mon_client()
      )
    )
  );

drop policy if exists charges_factures_update_owner on public.charges_factures;
create policy charges_factures_update_owner on public.charges_factures
  for update
  using (
    client_id = public.patisgest_mon_client()
    and public.patisgest_mon_role() = 'proprietaire'
  )
  with check (
    client_id = public.patisgest_mon_client()
    and public.patisgest_mon_role() = 'proprietaire'
    and (
      site_id is null
      or exists (
        select 1 from public.sites s
         where s.id = site_id
           and s.client_id = public.patisgest_mon_client()
      )
    )
  );

drop policy if exists charges_factures_delete_owner on public.charges_factures;
create policy charges_factures_delete_owner on public.charges_factures
  for delete
  using (
    client_id = public.patisgest_mon_client()
    and public.patisgest_mon_role() = 'proprietaire'
  );

revoke all on public.charges_factures from public, anon;
grant select, insert, update, delete on public.charges_factures to authenticated, service_role;

commit;
