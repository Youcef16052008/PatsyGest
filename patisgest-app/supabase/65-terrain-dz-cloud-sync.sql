-- =====================================================================
-- Migration 65 — Synchronisation Cloud Terrain DZ (Boutique ↔ Téléphone)
--
-- Additive et rejouable (ne modifie aucune migration 01..64 ni Loi 18-07) :
--   1. `public.sorties_tiroir` : achats marché express, avances ouvriers,
--      retraits patron saisis au comptoir et synchronisés vers le patron.
--   2. `public.cake_dz_metadata` : canal WhatsApp/Instagram, mode d'acompte
--      (Espèces/BaridiMob/CIB), heure de retrait et photo modèle compressée.
--   3. `public.pricing_hub_configs` : configuration complète Calcul & Prix
--      et préférence Mode Essentiel — strictement réservée au Propriétaire.
--   4. `public.pointages_express` : pointage quotidien Présent / ½ j / Absent
--      accessible au Propriétaire ET au Chef Labo (zéro salaire stocké ici).
--   5. `public.dettes_grossistes` : carnet dettes fournisseurs/grossistes DZ
--      et paiements par tranches — strictement réservée au Propriétaire.
-- =====================================================================
begin;

-- ---------------------------------------------------------------------------
-- 1. Table `sorties_tiroir` (Propriétaire + Vendeur comptoir ; 0 accès Labo)
-- ---------------------------------------------------------------------------
create table if not exists public.sorties_tiroir (
  id text primary key check (length(btrim(id)) between 1 and 64),
  client_id uuid not null references public.clients(id) on delete cascade,
  site_id text not null default 'default' check (length(site_id) <= 64),
  date_sortie date not null default (now() at time zone 'Africa/Algiers')::date,
  categorie text not null check (categorie in ('achat_marche', 'avance_ouvrier', 'retrait_patron')),
  montant_da numeric(14,2) not null check (montant_da > 0 and montant_da <= 50000000),
  libelle text not null check (length(btrim(libelle)) between 1 and 120),
  worker_id text check (worker_id is null or length(worker_id) <= 64),
  worker_name text check (worker_name is null or length(worker_name) <= 80),
  auteur_id uuid,
  created_at timestamptz not null default now()
);

create index if not exists idx_sorties_tiroir_client_date
  on public.sorties_tiroir (client_id, date_sortie desc, created_at desc);

alter table public.sorties_tiroir enable row level security;

drop policy if exists sorties_tiroir_select_shop on public.sorties_tiroir;
create policy sorties_tiroir_select_shop on public.sorties_tiroir
  for select
  using (
    client_id = public.patisgest_mon_client()
    and public.patisgest_mon_role() in ('proprietaire', 'vendeur')
  );

drop policy if exists sorties_tiroir_insert_shop on public.sorties_tiroir;
create policy sorties_tiroir_insert_shop on public.sorties_tiroir
  for insert
  with check (
    client_id = public.patisgest_mon_client()
    and public.patisgest_mon_role() in ('proprietaire', 'vendeur')
  );

drop policy if exists sorties_tiroir_delete_shop on public.sorties_tiroir;
create policy sorties_tiroir_delete_shop on public.sorties_tiroir
  for delete
  using (
    client_id = public.patisgest_mon_client()
    and public.patisgest_mon_role() in ('proprietaire', 'vendeur')
  );

-- ---------------------------------------------------------------------------
-- 2. Table `cake_dz_metadata` (WhatsApp/Instagram, BaridiMob, photo modèle)
-- ---------------------------------------------------------------------------
create table if not exists public.cake_dz_metadata (
  client_id uuid not null references public.clients(id) on delete cascade,
  cake_id text not null check (length(btrim(cake_id)) between 1 and 64),
  channel text not null default 'whatsapp' check (channel in ('whatsapp', 'instagram', 'comptoir', 'vitrine')),
  deposit_method text not null default 'especes' check (deposit_method in ('especes', 'baridimob', 'cib')),
  pickup_time text not null default '16:00' check (length(pickup_time) <= 16),
  model_photo_data_url text check (
    model_photo_data_url is null
    or (
      length(model_photo_data_url) <= 360000
      and model_photo_data_url ~ '^data:image/(jpeg|jpg|png|webp);base64,[A-Za-z0-9+/=]+$'
    )
  ),
  updated_by uuid,
  updated_at timestamptz not null default now(),
  primary key (client_id, cake_id)
);

alter table public.cake_dz_metadata enable row level security;

drop policy if exists cake_dz_metadata_select_all_roles on public.cake_dz_metadata;
create policy cake_dz_metadata_select_all_roles on public.cake_dz_metadata
  for select
  using (
    client_id = public.patisgest_mon_client()
    and public.patisgest_mon_role() in ('proprietaire', 'vendeur', 'labo')
  );

drop policy if exists cake_dz_metadata_write_front on public.cake_dz_metadata;
create policy cake_dz_metadata_write_front on public.cake_dz_metadata
  for all
  using (
    client_id = public.patisgest_mon_client()
    and public.patisgest_mon_role() in ('proprietaire', 'vendeur')
  )
  with check (
    client_id = public.patisgest_mon_client()
    and public.patisgest_mon_role() in ('proprietaire', 'vendeur')
  );

-- ---------------------------------------------------------------------------
-- 3. Table `pricing_hub_configs` (Strictement Propriétaire uniquement)
-- ---------------------------------------------------------------------------
create table if not exists public.pricing_hub_configs (
  client_id uuid primary key references public.clients(id) on delete cascade,
  payload jsonb not null default '{}'::jsonb,
  starter_focus boolean not null default true,
  updated_by uuid,
  updated_at timestamptz not null default now()
);

alter table public.pricing_hub_configs enable row level security;

drop policy if exists pricing_hub_configs_owner_only on public.pricing_hub_configs;
create policy pricing_hub_configs_owner_only on public.pricing_hub_configs
  for all
  using (
    client_id = public.patisgest_mon_client()
    and public.patisgest_mon_role() = 'proprietaire'
  )
  with check (
    client_id = public.patisgest_mon_client()
    and public.patisgest_mon_role() = 'proprietaire'
  );

-- ---------------------------------------------------------------------------
-- 4. Table `pointages_express` (Propriétaire + Chef Labo · 0 donnée salaire)
-- ---------------------------------------------------------------------------
create table if not exists public.pointages_express (
  id text primary key check (length(btrim(id)) between 1 and 96),
  client_id uuid not null references public.clients(id) on delete cascade,
  date_pointage date not null default (now() at time zone 'Africa/Algiers')::date,
  worker_key text not null check (length(btrim(worker_key)) between 1 and 64),
  worker_name text not null check (length(btrim(worker_name)) between 1 and 80),
  statut text not null check (statut in ('present', 'demi', 'absent')),
  note text not null default '' check (length(note) <= 160),
  auteur_id uuid,
  updated_at timestamptz not null default now(),
  unique (client_id, date_pointage, worker_key)
);

create index if not exists idx_pointages_express_client_date
  on public.pointages_express (client_id, date_pointage desc);

alter table public.pointages_express enable row level security;

drop policy if exists pointages_express_owner_and_labo on public.pointages_express;
create policy pointages_express_owner_and_labo on public.pointages_express
  for all
  using (
    client_id = public.patisgest_mon_client()
    and public.patisgest_mon_role() in ('proprietaire', 'labo')
  )
  with check (
    client_id = public.patisgest_mon_client()
    and public.patisgest_mon_role() in ('proprietaire', 'labo')
  );

-- ---------------------------------------------------------------------------
-- 5. Table `dettes_grossistes` (Strictement Propriétaire uniquement)
-- ---------------------------------------------------------------------------
create table if not exists public.dettes_grossistes (
  id text primary key check (length(btrim(id)) between 1 and 64),
  client_id uuid not null references public.clients(id) on delete cascade,
  fournisseur_nom text not null check (length(btrim(fournisseur_nom)) between 1 and 120),
  telephone text not null default '' check (length(telephone) <= 40),
  categorie text not null default 'matieres' check (categorie in ('matieres', 'emballages', 'energie', 'materiel', 'autre')),
  montant_total_da numeric(14,2) not null check (montant_total_da > 0 and montant_total_da <= 100000000),
  montant_regle_da numeric(14,2) not null default 0 check (montant_regle_da >= 0 and montant_regle_da <= montant_total_da),
  date_echeance date,
  note text not null default '' check (length(note) <= 300),
  statut text not null default 'ouvert' check (statut in ('ouvert', 'solde', 'annule')),
  reglements jsonb not null default '[]'::jsonb,
  auteur_id uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_dettes_grossistes_client_statut
  on public.dettes_grossistes (client_id, statut, created_at desc);

alter table public.dettes_grossistes enable row level security;

drop policy if exists dettes_grossistes_owner_only on public.dettes_grossistes;
create policy dettes_grossistes_owner_only on public.dettes_grossistes
  for all
  using (
    client_id = public.patisgest_mon_client()
    and public.patisgest_mon_role() = 'proprietaire'
  )
  with check (
    client_id = public.patisgest_mon_client()
    and public.patisgest_mon_role() = 'proprietaire'
  );

-- Verrouillage des privilèges : aucune table interne ne doit être exposée à `anon` ni `public`
revoke all on public.sorties_tiroir from public, anon;
grant select, insert, update, delete on public.sorties_tiroir to authenticated, service_role;

revoke all on public.cake_dz_metadata from public, anon;
grant select, insert, update, delete on public.cake_dz_metadata to authenticated, service_role;

revoke all on public.pricing_hub_configs from public, anon;
grant select, insert, update, delete on public.pricing_hub_configs to authenticated, service_role;

revoke all on public.pointages_express from public, anon;
grant select, insert, update, delete on public.pointages_express to authenticated, service_role;

revoke all on public.dettes_grossistes from public, anon;
grant select, insert, update, delete on public.dettes_grossistes to authenticated, service_role;

-- Mise à jour de la version de schéma -> 65
insert into public.app_schema_version (id, version) values (1, 65)
on conflict (id) do update
  set version = greatest(public.app_schema_version.version, excluded.version),
      applique_le = now();

commit;
