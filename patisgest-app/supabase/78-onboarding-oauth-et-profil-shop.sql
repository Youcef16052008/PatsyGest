-- =====================================================================
-- Migration 78 — Connexion sociale & assistant d'onboarding /bienvenue
--
-- Socle requis : 01..77 (la migration 77 est déjà le Catalogue Maître DZ).
-- 1. Profil boutique et statut d'onboarding sur public.clients. Les boutiques
--    déjà présentes sont marquées comme configurées lors de l'ajout de la
--    colonne, afin de ne jamais bloquer un établissement en production.
-- 2. Provisionnement atomique et idempotent réservé au propriétaire.
-- 3. Mode gratuit idempotent réservé au service_role, jamais à l'appelant.
-- 4. Clôture de l'onboarding réservée au propriétaire.
-- 5. Version de schéma -> 78.
--
-- Migration additive, transactionnelle et rejouable.
-- =====================================================================
begin;

do $$ begin
  if to_regclass('public.app_schema_version') is null
     or to_regclass('public.clients') is null
     or to_regclass('public.utilisateurs') is null
     or to_regclass('public.sites') is null
     or to_regclass('public.acces_modules') is null then
    raise exception 'Migration 78 : socle 01..77 requis.';
  end if;
end $$;

-- ---------------------------------------------------------------------------
-- 1. Colonnes profil boutique & onboarding
-- ---------------------------------------------------------------------------
do $$
declare
  v_had_onboarding_col boolean;
begin
  select exists (
    select 1
      from information_schema.columns
     where table_schema = 'public'
       and table_name = 'clients'
       and column_name = 'onboarding_completed'
  ) into v_had_onboarding_col;

  alter table public.clients
    add column if not exists onboarding_completed boolean not null default false,
    add column if not exists wilaya text,
    add column if not exists instagram_handle text,
    add column if not exists facebook_page text,
    add column if not exists metiers text[] not null default '{}'::text[],
    add column if not exists structure_mode text not null default 'mono';

  if not v_had_onboarding_col then
    -- Protection stricte des boutiques déjà existentes : aucune n'est bloquée.
    update public.clients set onboarding_completed = true;
  end if;
end $$;

do $$ begin
  if not exists (
    select 1 from pg_constraint
     where conname = 'clients_structure_mode_chk'
       and conrelid = 'public.clients'::regclass
  ) then
    alter table public.clients
      add constraint clients_structure_mode_chk
      check (structure_mode in ('mono', 'multi'));
  end if;
end $$;

-- ---------------------------------------------------------------------------
-- 2. Provisionnement atomique & idempotent pour le propriétaire
-- ---------------------------------------------------------------------------
-- Supprime uniquement une éventuelle surcharge d'un brouillon 78 antérieur :
-- elle exposait p_mode_gratuit à tort aux appelants authentifiés.
drop function if exists public.provisionner_compte_onboarding_dz(
  text, text, text, text, text, text, text[], text, text, text, boolean
);

create or replace function public.provisionner_compte_onboarding_dz(
  p_nom_boutique text,
  p_wilaya text default null,
  p_telephone text default null,
  p_adresse text default null,
  p_regime_fiscal text default 'IFU',
  p_structure_mode text default 'mono',
  p_metiers text[] default '{}'::text[],
  p_instagram_handle text default null,
  p_facebook_page text default null,
  p_nom_proprietaire text default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $fn$
declare
  v_auth uuid := auth.uid();
  v_now timestamptz := now();
  v_duree integer := 90;
  v_nom text := left(btrim(coalesce(p_nom_boutique, '')), 100);
  v_wilaya text := nullif(left(btrim(coalesce(p_wilaya, '')), 80), '');
  v_tel text := nullif(left(btrim(coalesce(p_telephone, '')), 40), '');
  v_adresse text := nullif(left(btrim(coalesce(p_adresse, '')), 200), '');
  v_regime text := case
    when upper(btrim(coalesce(p_regime_fiscal, ''))) in ('REEL', 'REEL_DZ') then 'REEL'
    else 'IFU'
  end;
  v_mode text := case
    when lower(btrim(coalesce(p_structure_mode, ''))) = 'multi' then 'multi'
    else 'mono'
  end;
  v_offre text := case when v_mode = 'multi' then 'pro' else 'solo' end;
  v_metiers text[];
  v_ig text := nullif(left(regexp_replace(btrim(coalesce(p_instagram_handle, '')), '^@+', ''), 80), '');
  v_fb text := nullif(left(btrim(coalesce(p_facebook_page, '')), 160), '');
  v_existing_user_id uuid;
  v_existing_client_id uuid;
  v_existing_role text;
  v_existing_completed boolean;
  v_email text;
  v_prop text;
  v_client_id uuid;
  v_site_labo uuid;
  v_site_boutique uuid;
  v_util_id uuid;
  v_user_rec record;
begin
  if v_auth is null then
    raise exception 'Non authentifie.' using errcode = '42501';
  end if;

  if char_length(v_nom) < 2 or char_length(v_nom) > 100 then
    raise exception 'Nom de la boutique requis (2 a 100 caracteres).' using errcode = 'P0001';
  end if;

  select coalesce(
    array_agg(x order by case x
      when 'PM' then 1 when 'PT' then 2 when 'V' then 3 when 'B' then 4 when 'C' then 5
      else 6 end),
    '{}'::text[]
  )
    into v_metiers
    from (
      select distinct raw.value as x
        from unnest(coalesce(p_metiers, '{}'::text[])) as raw(value)
    ) allowed
   where x in ('PM', 'PT', 'V', 'B', 'C');

  if cardinality(v_metiers) = 0 then
    raise exception 'Au moins un metier est requis.' using errcode = 'P0001';
  end if;
  if 'PT' = any(v_metiers) and not ('PM' = any(v_metiers)) then
    v_metiers := array['PM'::text] || v_metiers;
  end if;

  perform pg_advisory_xact_lock(hashtextextended('onboarding:' || v_auth::text, 0));

  select u.id, u.client_id, u.role::text, coalesce(c.onboarding_completed, false)
    into v_existing_user_id, v_existing_client_id, v_existing_role, v_existing_completed
    from public.utilisateurs u
    left join public.clients c on c.id = u.client_id
   where u.auth_user_id = v_auth
   limit 1;

  if v_existing_user_id is not null then
    if v_existing_role is distinct from 'proprietaire' then
      raise exception 'Configuration de la boutique reservee au proprietaire.' using errcode = '42501';
    end if;

    if v_existing_completed then
      return jsonb_build_object(
        'ok', true,
        'client_id', v_existing_client_id,
        'utilisateur_id', v_existing_user_id,
        'created', false,
        'already_completed', true
      );
    end if;

    update public.clients
       set nom = v_nom,
           wilaya = v_wilaya,
           telephone = coalesce(v_tel, telephone),
           adresse = coalesce(v_adresse, adresse),
           regime_fiscal = v_regime,
           structure_mode = v_mode,
           offre = v_offre,
           metiers = v_metiers,
           instagram_handle = v_ig,
           facebook_page = v_fb
     where id = v_existing_client_id;

    if v_adresse is not null then
      update public.sites
         set adresse = v_adresse
       where client_id = v_existing_client_id
         and type = 'boutique'
         and adresse is null;
    end if;

    for v_user_rec in
      select id from public.utilisateurs where client_id = v_existing_client_id
    loop
      if v_mode = 'mono' then
        insert into public.acces_modules (utilisateur_id, module, actif)
        values (v_user_rec.id, 'transferts', false)
        on conflict (utilisateur_id, module) do update set actif = false;
      else
        delete from public.acces_modules
         where utilisateur_id = v_user_rec.id and module = 'transferts';
      end if;
    end loop;

    return jsonb_build_object(
      'ok', true,
      'client_id', v_existing_client_id,
      'utilisateur_id', v_existing_user_id,
      'created', false,
      'already_completed', false
    );
  end if;

  select lower(email)
    into v_email
    from auth.users
   where id = v_auth and deleted_at is null
   limit 1;

  if v_email is null or position('@' in v_email) < 2 then
    raise exception 'Compte utilisateur introuvable.' using errcode = '42501';
  end if;

  v_prop := coalesce(
    nullif(left(btrim(coalesce(p_nom_proprietaire, '')), 100), ''),
    nullif(left(split_part(v_email, '@', 1), 100), ''),
    'Proprietaire'
  );

  insert into public.clients (
    nom, adresse, telephone, offre, regime_fiscal,
    statut_abonnement, essai_duree_jours, essai_debut_at, essai_fin_at,
    paye_at, paye_par_master,
    onboarding_completed, wilaya, instagram_handle, facebook_page, metiers, structure_mode
  ) values (
    v_nom, v_adresse, v_tel, v_offre, v_regime,
    -- Jamais de statut de licence choisi par l'appelant authentifié.
    'essai', v_duree, v_now, v_now + make_interval(days => v_duree), null, null,
    false, v_wilaya, v_ig, v_fb, v_metiers, v_mode
  )
  returning id into v_client_id;

  insert into public.sites (client_id, nom, type, adresse)
  values (v_client_id, 'Laboratoire', 'laboratoire', v_adresse)
  returning id into v_site_labo;

  insert into public.sites (client_id, nom, type, adresse)
  values (v_client_id, 'Boutique', 'boutique', v_adresse)
  returning id into v_site_boutique;

  insert into public.utilisateurs (
    auth_user_id, client_id, email, nom, role, telephone, last_seen_at
  ) values (
    v_auth, v_client_id, v_email, v_prop, 'proprietaire', v_tel, v_now
  )
  returning id into v_util_id;

  insert into public.equipe_sites (utilisateur_id, site_id)
  values (v_util_id, v_site_labo), (v_util_id, v_site_boutique)
  on conflict do nothing;

  if v_mode = 'mono' then
    insert into public.acces_modules (utilisateur_id, module, actif)
    values (v_util_id, 'transferts', false)
    on conflict (utilisateur_id, module) do update set actif = false;
  end if;

  return jsonb_build_object(
    'ok', true,
    'client_id', v_client_id,
    'utilisateur_id', v_util_id,
    'site_labo_id', v_site_labo,
    'site_boutique_id', v_site_boutique,
    'created', true,
    'already_completed', false
  );
end
$fn$;

revoke all on function public.provisionner_compte_onboarding_dz(text, text, text, text, text, text, text[], text, text, text)
  from public, anon, authenticated;
grant execute on function public.provisionner_compte_onboarding_dz(text, text, text, text, text, text, text[], text, text, text)
  to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 3. Mode gratuit réservé au service_role
-- ---------------------------------------------------------------------------
-- Le mode gratuit est une décision de configuration serveur, jamais un argument
-- qu'un utilisateur peut ajouter à son propre appel PostgREST. Cette RPC de
-- service est idempotente : un rejeu n'augmente pas license_version.
create or replace function public.appliquer_mode_gratuit_onboarding_admin(p_client_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $fn$
declare
  v_changed uuid;
begin
  if p_client_id is null or not exists (
    select 1 from public.clients where id = p_client_id
  ) then
    raise exception 'Client introuvable.' using errcode = 'P0002';
  end if;

  update public.clients
     set statut_abonnement = 'paye',
         paye_at = coalesce(paye_at, now()),
         paye_par_master = 'mode-gratuit',
         license_version = coalesce(license_version, 1) + 1
   where id = p_client_id
     and (
       statut_abonnement is distinct from 'paye'
       or paye_at is null
       or paye_par_master is distinct from 'mode-gratuit'
     )
  returning id into v_changed;

  return jsonb_build_object(
    'ok', true,
    'client_id', p_client_id,
    'changed', v_changed is not null
  );
end
$fn$;

revoke all on function public.appliquer_mode_gratuit_onboarding_admin(uuid)
  from public, anon, authenticated;
grant execute on function public.appliquer_mode_gratuit_onboarding_admin(uuid)
  to service_role;

-- ---------------------------------------------------------------------------
-- 4. Finalisation de l'onboarding
-- ---------------------------------------------------------------------------
create or replace function public.terminer_onboarding_dz()
returns jsonb
language plpgsql
security definer
set search_path = ''
as $fn$
declare
  v_auth uuid := auth.uid();
  v_client uuid;
  v_role text;
begin
  if v_auth is null then
    raise exception 'Non authentifie.' using errcode = '42501';
  end if;

  select u.client_id, u.role::text
    into v_client, v_role
    from public.utilisateurs u
   where u.auth_user_id = v_auth
   limit 1;

  if v_client is null or v_role is distinct from 'proprietaire' then
    raise exception 'Action reservee au proprietaire.' using errcode = '42501';
  end if;

  update public.clients set onboarding_completed = true where id = v_client;

  return jsonb_build_object(
    'ok', true,
    'client_id', v_client,
    'onboarding_completed', true
  );
end
$fn$;

revoke all on function public.terminer_onboarding_dz() from public, anon, authenticated;
grant execute on function public.terminer_onboarding_dz() to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 5. Version de schéma -> 78 (jamais de rétrogradation)
-- ---------------------------------------------------------------------------
insert into public.app_schema_version (id, version)
values (1, 78)
on conflict (id) do update
  set version = greatest(public.app_schema_version.version, excluded.version),
      applique_le = now();

commit;
