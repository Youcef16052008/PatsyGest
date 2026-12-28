-- Migration 84 — verrouillage PIN pré-pilote, isolé du modèle clients.
-- La migration 83 existante est conservée : ce numéro est donc réservé ici au PIN.
begin;

do $schema_guard$
declare v integer;
begin
  select version into v from public.app_schema_version where id = 1;
  if v is null or v not in (83, 84, 85) then
    raise exception 'Migration 84 refusee : schema 83 requis, schema courant %', coalesce(v, -1);
  end if;
end
$schema_guard$;

create schema if not exists extensions;
create extension if not exists pgcrypto;
grant usage on schema extensions to authenticated, service_role;

create table if not exists public.caisse_secrets (
  client_id uuid primary key references public.clients(id) on delete cascade,
  pin_patron_hash text,
  pin_tentatives_echec integer not null default 0 check (pin_tentatives_echec >= 0),
  pin_verrouille_jusqua timestamptz,
  updated_at timestamptz not null default now()
);
alter table public.caisse_secrets enable row level security;
do $policies$
declare p record;
begin
  for p in select policyname from pg_policies where schemaname='public' and tablename='caisse_secrets' loop
    execute format('drop policy if exists %I on public.caisse_secrets', p.policyname);
  end loop;
end
$policies$;
revoke all on table public.caisse_secrets from public, anon, authenticated;
-- Révocation explicite colonne par colonne : le hash PIN du patron ne doit
-- jamais être selectable, même si un grant table futur était ajouté.
revoke select (pin_patron_hash) on table public.caisse_secrets from public, anon, authenticated;
grant select, insert, update, delete on table public.caisse_secrets to service_role;

-- Déplacer les hashes avant de retirer les droits de lecture historiques.
insert into public.caisse_secrets(client_id, pin_patron_hash)
select id, pin_patron_hash from public.clients
where pin_patron_hash is not null and btrim(pin_patron_hash) <> ''
on conflict (client_id) do update set
  pin_patron_hash = coalesce(public.caisse_secrets.pin_patron_hash, excluded.pin_patron_hash),
  updated_at = now();
update public.clients set pin_patron_hash = null where pin_patron_hash is not null;

do $acl$
declare cols text;
begin
  select string_agg(quote_ident(column_name), ', ' order by ordinal_position) into cols
  from information_schema.columns
  where table_schema='public' and table_name='clients' and column_name <> 'pin_patron_hash';
  revoke select on table public.clients from public, anon, authenticated;
  if cols is not null then execute format('grant select (%s) on table public.clients to authenticated', cols); end if;
  grant select on table public.clients to service_role;
end
$acl$;

create or replace function public.patisgest_pin_patron_configure()
returns boolean language plpgsql stable security definer set search_path = '' as $fn$
declare a uuid := auth.uid(); c uuid; r text;
begin
  if a is null then return false; end if;
  select u.client_id, u.role::text into c, r from public.utilisateurs u where u.auth_user_id=a limit 1;
  if c is null or r <> 'proprietaire' then return false; end if;
  return exists(select 1 from public.caisse_secrets s where s.client_id=c and nullif(btrim(s.pin_patron_hash),'') is not null);
end
$fn$;
revoke all on function public.patisgest_pin_patron_configure() from public, anon, authenticated;
grant execute on function public.patisgest_pin_patron_configure() to authenticated, service_role;

create or replace function public.patisgest_verifier_pin_patron(p_client uuid, p_pin text)
returns boolean language plpgsql volatile security definer set search_path = '' as $fn$
declare
  pin text := btrim(coalesce(p_pin,'')); s public.caisse_secrets%rowtype;
  parts text[]; ok boolean := false; legacy boolean := false; fails integer;
begin
  if p_client is null or length(pin) < 4 or length(pin) > 32 or auth.uid() is null then return false; end if;
  if not exists (
    select 1 from public.utilisateurs u
     where u.auth_user_id=auth.uid() and u.client_id=p_client
  ) then return false; end if;
  select * into s from public.caisse_secrets where client_id=p_client for update;
  if not found then return false; end if;
  if s.pin_verrouille_jusqua is not null and s.pin_verrouille_jusqua > now() then return false; end if;
  if s.pin_patron_hash is null or btrim(s.pin_patron_hash)='' then return false; end if;
  if s.pin_patron_hash like '$2%$%' then
    ok := extensions.crypt(pin, s.pin_patron_hash) = s.pin_patron_hash;
  elsif left(s.pin_patron_hash,7)='sha256$' then
    legacy := true; parts := string_to_array(s.pin_patron_hash,'$');
    if array_length(parts,1)=3 and parts[1]='sha256' then
      ok := public.patisgest_sha256_hex(parts[2] || ':' || p_client::text || ':' || pin)=parts[3];
    end if;
  end if;
  if ok then
    update public.caisse_secrets set pin_tentatives_echec=0, pin_verrouille_jusqua=null,
      pin_patron_hash=case when legacy then extensions.crypt(pin,extensions.gen_salt('bf'::text,10)) else pin_patron_hash end,
      updated_at=now() where client_id=p_client;
    return true;
  end if;
  fails := case when s.pin_verrouille_jusqua is not null and s.pin_verrouille_jusqua <= now() then 1 else s.pin_tentatives_echec+1 end;
  update public.caisse_secrets set pin_tentatives_echec=fails,
    pin_verrouille_jusqua=case when fails>=5 then now()+interval '15 minutes' else null end,
    updated_at=now() where client_id=p_client;
  return false;
end
$fn$;
revoke all on function public.patisgest_verifier_pin_patron(uuid,text) from public, anon, authenticated;
grant execute on function public.patisgest_verifier_pin_patron(uuid,text) to authenticated, service_role;

drop function if exists public.configurer_securite_caisse(text,numeric,numeric,numeric,boolean,numeric);
drop function if exists public.configurer_securite_caisse(text,numeric,numeric,numeric,boolean);
create function public.configurer_securite_caisse(
  p_pin_patron text default null,
  p_plafond_remise_vendeur_pct numeric default null,
  p_plafond_sortie_vendeur_da numeric default null,
  p_plafond_sorties_jour_vendeur_da numeric default null,
  p_encaisser_timbre_fiscal boolean default null,
  p_plafond_credit_vendeur_da numeric default null
) returns jsonb language plpgsql security definer set search_path = '' as $fn$
declare a uuid:=auth.uid(); c uuid; r text; pin text:=nullif(btrim(coalesce(p_pin_patron,'')),''); row_data record; configured boolean;
begin
  if a is null then raise exception 'Non authentifie.' using errcode='42501'; end if;
  select u.client_id,u.role::text into c,r from public.utilisateurs u where u.auth_user_id=a limit 1;
  if c is null or r <> 'proprietaire' then raise exception 'Configuration securite caisse reservee au proprietaire.' using errcode='42501'; end if;
  if p_plafond_remise_vendeur_pct is not null and (p_plafond_remise_vendeur_pct<0 or p_plafond_remise_vendeur_pct>100) then raise exception 'Plafond remise vendeur invalide.'; end if;
  if p_plafond_sortie_vendeur_da is not null and (p_plafond_sortie_vendeur_da<0 or p_plafond_sortie_vendeur_da>10000000) then raise exception 'Plafond sortie vendeur invalide.'; end if;
  if p_plafond_sorties_jour_vendeur_da is not null and (p_plafond_sorties_jour_vendeur_da<0 or p_plafond_sorties_jour_vendeur_da>50000000) then raise exception 'Plafond journalier sorties vendeur invalide.'; end if;
  if p_plafond_credit_vendeur_da is not null and (p_plafond_credit_vendeur_da<0 or p_plafond_credit_vendeur_da>50000000) then raise exception 'Plafond credit vendeur invalide.'; end if;
  if pin is not null then
    if length(pin)<4 or length(pin)>32 then raise exception 'Le code PIN patron doit contenir entre 4 et 32 caracteres.'; end if;
    insert into public.caisse_secrets(client_id,pin_patron_hash,pin_tentatives_echec,pin_verrouille_jusqua,updated_at)
      values(c,extensions.crypt(pin,extensions.gen_salt('bf'::text,10)),0,null,now())
      on conflict(client_id) do update set pin_patron_hash=excluded.pin_patron_hash,pin_tentatives_echec=0,pin_verrouille_jusqua=null,updated_at=now();
  end if;
  update public.clients set pin_patron_hash=null,
    plafond_remise_vendeur_pct=coalesce(round(p_plafond_remise_vendeur_pct,2),plafond_remise_vendeur_pct),
    plafond_sortie_vendeur_da=coalesce(round(p_plafond_sortie_vendeur_da,2),plafond_sortie_vendeur_da),
    plafond_sorties_jour_vendeur_da=coalesce(round(p_plafond_sorties_jour_vendeur_da,2),plafond_sorties_jour_vendeur_da),
    plafond_credit_vendeur_da=coalesce(round(p_plafond_credit_vendeur_da,2),plafond_credit_vendeur_da),
    encaisser_timbre_fiscal=coalesce(p_encaisser_timbre_fiscal,encaisser_timbre_fiscal)
    where id=c returning plafond_remise_vendeur_pct,plafond_sortie_vendeur_da,plafond_sorties_jour_vendeur_da,plafond_credit_vendeur_da,encaisser_timbre_fiscal into row_data;
  select exists(select 1 from public.caisse_secrets where client_id=c and nullif(btrim(pin_patron_hash),'') is not null) into configured;
  return jsonb_build_object('plafond_remise_vendeur_pct',row_data.plafond_remise_vendeur_pct,'plafond_sortie_vendeur_da',row_data.plafond_sortie_vendeur_da,
    'plafond_sorties_jour_vendeur_da',row_data.plafond_sorties_jour_vendeur_da,'plafond_credit_vendeur_da',row_data.plafond_credit_vendeur_da,
    'encaisser_timbre_fiscal',row_data.encaisser_timbre_fiscal,'pin_configure',configured);
end
$fn$;
revoke all on function public.configurer_securite_caisse(text,numeric,numeric,numeric,boolean,numeric) from public,anon,authenticated;
grant execute on function public.configurer_securite_caisse(text,numeric,numeric,numeric,boolean,numeric) to authenticated,service_role;

insert into public.app_schema_version(id,version,applique_le) values(1,84,now())
on conflict(id) do update set version=greatest(public.app_schema_version.version,excluded.version),applique_le=now();
commit;
