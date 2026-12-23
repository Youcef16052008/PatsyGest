
-- Lecture minimale du téléphone patron pour les boutons WhatsApp/SMS d'un
-- employé bloqué par StaffAccessGuard sur son propre téléphone.
create or replace function public.patisgest_contact_acces_equipe()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $fn$
declare
  v_client uuid := public.patisgest_mon_client();
  v_owner_phone text;
begin
  if auth.uid() is null or v_client is null then
    return jsonb_build_object('owner_phone', '');
  end if;

  select coalesce(
    nullif(btrim(c.telephone_contact_equipe), ''),
    nullif(btrim((
      select u.telephone from public.utilisateurs u
       where u.client_id = v_client and u.role = 'proprietaire'
         and nullif(btrim(u.telephone), '') is not null
       order by u.created_at asc limit 1
    )), ''),
    nullif(btrim(c.telephone), ''),
    ''
  )
    into v_owner_phone
    from public.clients c
   where c.id = v_client;

  return jsonb_build_object('owner_phone', coalesce(v_owner_phone, ''));
end
$fn$;

revoke all on function public.patisgest_contact_acces_equipe() from public, anon, authenticated;
grant execute on function public.patisgest_contact_acces_equipe() to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 4. Sauvegarde / Restauration : couverture complète des 37 tables enfants
--    (migrations 01..62, y compris `acces_equipe` et Suite Pro DZ)
-- ---------------------------------------------------------------------------

-- Table de verrou interne non accessible aux rôles applicatifs : prouve au
-- trigger `lier_recette_catalogue` que l'INSERT vient de la RPC de restauration
-- dans la même transaction, afin de restaurer `recettes_libres` sans dupliquer
-- `articles`, `recette_familles` ni `recette_versions`.
create table if not exists public.patisgest_restauration_lock (
  txid bigint primary key,
  client_id uuid not null
);
alter table public.patisgest_restauration_lock enable row level security;
revoke all on public.patisgest_restauration_lock from public, anon, authenticated;

do $$ declare
  v_src text;
  v_marker text := 'if tg_op=''DELETE'' then';
  v_guard text := 'if tg_op=''INSERT'' and exists(select 1 from public.patisgest_restauration_lock rl where rl.txid=txid_current() and rl.client_id=new.client_id) then return new; end if;';
begin
  if to_regprocedure('public.lier_recette_catalogue()') is not null then
    select pg_get_functiondef('public.lier_recette_catalogue()'::regprocedure) into v_src;
    if position('patisgest_restauration_lock' in v_src) = 0 then
      if position(v_marker in v_src) = 0 then
        raise exception 'Corps lier_recette_catalogue inattendu.';
      end if;
      v_src := replace(v_src, v_marker, v_guard || E'\n  ' || v_marker);
      execute v_src;
      revoke all on function public.lier_recette_catalogue() from public, anon, authenticated;
    end if;
  end if;
end $$;

create or replace function public.patisgest_verifier_references_tenant_dump(
  p_dump jsonb,
  p_client uuid
)
returns void
language plpgsql
security definer
set search_path = ''
as $fn$
declare
  v_fk record;
  v_foreign boolean;
  v_tables text[] := array[
    'sites','fournisseurs','articles','conversions','parametres_couts',
    'recette_familles','recette_versions','lots','mouvements','historique_prix',
    'bons_commande','ordres_fabrication','ventes','z_imports','clotures',
    'transferts','demandes_reassort','cakes','releve_temperatures','nettoyages',
    'non_conformites','taches_planning',
    'avoirs','credits_clients','recettes_libres','notifications_patron',
    'demandes_donnees','connectivite_alertes','acces_equipe',
    'sig_configurations','sig_snapshots','pointages_avances','dettes_fournisseurs',
    'alertes_vitrine','bons_transfert_signes','crm_clients','crm_ventes'
  ];
begin
  for v_fk in
    select child.relname as child_table,
           child_col.attname as child_column,
           parent.relname as parent_table
      from pg_catalog.pg_constraint fk
      join pg_catalog.pg_class child on child.oid = fk.conrelid
      join pg_catalog.pg_namespace child_ns on child_ns.oid = child.relnamespace
      join pg_catalog.pg_class parent on parent.oid = fk.confrelid
      join pg_catalog.pg_namespace parent_ns on parent_ns.oid = parent.relnamespace
      join pg_catalog.pg_attribute child_col
        on child_col.attrelid = child.oid and child_col.attnum = fk.conkey[1]
      join pg_catalog.pg_attribute parent_col
        on parent_col.attrelid = parent.oid and parent_col.attnum = fk.confkey[1]
     where fk.contype = 'f'
       and child_ns.nspname = 'public'
       and parent_ns.nspname = 'public'
       and array_length(fk.conkey, 1) = 1
       and array_length(fk.confkey, 1) = 1
       and parent_col.attname = 'id'
       and child.relname = any (v_tables)
       and parent.relname = any (v_tables)
       and exists (select 1 from pg_catalog.pg_attribute a
                    where a.attrelid = child.oid and a.attname = 'client_id' and not a.attisdropped)
       and exists (select 1 from pg_catalog.pg_attribute a
                    where a.attrelid = parent.oid and a.attname = 'client_id' and not a.attisdropped)
  loop
    execute pg_catalog.format($sql$
      select exists (
        select 1
          from jsonb_array_elements($1->'tables') as t(item)
          cross join lateral jsonb_array_elements(
            case when jsonb_typeof(t.item->'lignes') = 'array'
                 then t.item->'lignes' else '[]'::jsonb end
          ) as child_row(item)
         where t.item->>'table' = %L
           and child_row.item->>%L is not null
           and (
             exists (
               select 1 from public.%I parent_row
                where parent_row.id::text = child_row.item->>%L
                  and parent_row.client_id is distinct from $2
             )
             or (
               not exists (
                 select 1 from public.%I parent_row
                  where parent_row.id::text = child_row.item->>%L
                    and parent_row.client_id = $2
               )
               and not exists (
                 select 1
                   from jsonb_array_elements($1->'tables') as target_table(item)
                   cross join lateral jsonb_array_elements(
                     case when jsonb_typeof(target_table.item->'lignes') = 'array'
                          then target_table.item->'lignes' else '[]'::jsonb end
                   ) as target_row(item)
                  where target_table.item->>'table' = %L
                    and target_row.item->>'id' = child_row.item->>%L
                    and target_row.item->>'client_id' = $2::text
               )
             )
           )
      )
    $sql$, v_fk.child_table, v_fk.child_column, v_fk.parent_table, v_fk.child_column,
          v_fk.parent_table, v_fk.child_column, v_fk.parent_table, v_fk.child_column)
      into v_foreign using p_dump, p_client;
    if v_foreign then
      raise exception 'Reference etrangere inter-tenant detectee dans %.% : restauration refusee.',
        v_fk.child_table, v_fk.child_column;
    end if;
  end loop;
end;
$fn$;
revoke all on function public.patisgest_verifier_references_tenant_dump(jsonb, uuid) from public, anon, authenticated;

create or replace function public.patisgest_restaurer_sauvegarde_interne(p_dump jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_auth   uuid := auth.uid();
  v_client uuid;
  v_role   text;
  v_tbl    text;
  v_lignes jsonb;
  v_lu     int;
  v_n      int;
  v_insere jsonb := '{}'::jsonb;
  v_ignore jsonb := '{}'::jsonb;
  -- Liste fermée en ordre topologique FK strict : v_tbl ne vient jamais de l'entrée utilisateur.
  v_ordre  text[] := array[
    'sites','fournisseurs','articles','conversions','parametres_couts',
    'recette_familles','recette_versions','lots','mouvements','historique_prix',
    'bons_commande','ordres_fabrication','ventes','z_imports','clotures',
    'transferts','demandes_reassort','cakes','releve_temperatures','nettoyages',
    'non_conformites','taches_planning',
    'avoirs','credits_clients','recettes_libres','notifications_patron',
    'demandes_donnees','connectivite_alertes','acces_equipe',
    'sig_configurations','sig_snapshots','pointages_avances','dettes_fournisseurs',
    'alertes_vitrine','bons_transfert_signes','crm_clients','crm_ventes'
  ];
begin
  if v_auth is null then raise exception 'Non authentifie.'; end if;
  select u.client_id, u.role::text into v_client, v_role
    from public.utilisateurs u where u.auth_user_id = v_auth limit 1;
  if v_client is null then raise exception 'Compte introuvable.'; end if;
  if v_role is distinct from 'proprietaire' then
    raise exception 'Role non autorise : restauration reservee au proprietaire.';
  end if;
  if p_dump is null or jsonb_typeof(p_dump) <> 'object' then
    raise exception 'Sauvegarde illisible.';
  end if;
  if p_dump->>'version' is distinct from '1' then
    raise exception 'Version de sauvegarde non prise en charge (attendue : 1).';
  end if;
  if p_dump->>'client_id' is distinct from v_client::text then
    raise exception 'Cette sauvegarde appartient a un autre etablissement.';
  end if;
  if jsonb_typeof(p_dump->'tables') <> 'array' then
    raise exception 'Sauvegarde sans tables.';
  end if;
  if not exists (select 1 from public.clients where id = v_client) then
    raise exception 'Etablissement introuvable : creez la fiche client avant de restaurer.';
  end if;

  perform public.patisgest_verifier_references_tenant_dump(p_dump, v_client);

  insert into public.patisgest_restauration_lock (txid, client_id)
  values (txid_current(), v_client)
  on conflict (txid) do update set client_id = excluded.client_id;

  foreach v_tbl in array v_ordre loop
    select t->'lignes' into v_lignes
      from jsonb_array_elements(p_dump->'tables') t
     where t->>'table' = v_tbl;
    if v_lignes is null or jsonb_typeof(v_lignes) <> 'array' or jsonb_array_length(v_lignes) = 0 then
      continue;
    end if;

    if v_tbl <> 'clients' and exists (
      select 1 from jsonb_array_elements(v_lignes) l
       where coalesce(l->>'client_id', '') <> v_client::text
    ) then
      raise exception 'Ligne sans client_id valide dans la table % : restauration refusee.', v_tbl;
    end if;

    -- `connectivite_alertes.utilisateur_id` pointe vers `utilisateurs` (exclu de l'export).
    -- Si le compte n'existe pas dans la base cible, on remet la FK nullable à NULL
    -- pour ne pas bloquer la restauration de l'historique d'alertes.
    if v_tbl = 'connectivite_alertes' then
      select coalesce(jsonb_agg(
        case
          when l->>'utilisateur_id' is not null and not exists (
            select 1 from public.utilisateurs u
             where u.id::text = l->>'utilisateur_id' and u.client_id = v_client
          )
          then l || jsonb_build_object('utilisateur_id', null)
          else l
        end
      ), '[]'::jsonb)
        into v_lignes
        from jsonb_array_elements(v_lignes) l;
    end if;

    v_lu := jsonb_array_length(v_lignes);
    execute format(
      'insert into public.%I select r.* from jsonb_populate_recordset(null::public.%I, $1) r on conflict do nothing',
      v_tbl, v_tbl
    ) using v_lignes;
    get diagnostics v_n = row_count;

    v_insere := v_insere || jsonb_build_object(v_tbl, v_n);
    if v_lu - v_n > 0 then
      v_ignore := v_ignore || jsonb_build_object(v_tbl, v_lu - v_n);
    end if;
  end loop;

  delete from public.patisgest_restauration_lock where txid = txid_current();

  return jsonb_build_object('insere', v_insere, 'ignore', v_ignore);
end;
$function$;
revoke all on function public.patisgest_restaurer_sauvegarde_interne(jsonb) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 5. Version de schéma -> 63
-- ---------------------------------------------------------------------------
insert into public.app_schema_version (id, version) values (1, 63)
on conflict (id) do update
  set version = greatest(public.app_schema_version.version, excluded.version),
      applique_le = now();

-- ===== 64-charges-factures-et-cohesion.sql =====
-- =====================================================================
-- Migration 64 — Table `charges_factures` (factures gaz, électricité,
-- eau, loyer, autres charges) & cohésion sauvegarde/restauration.
--
-- Additive et rejouable (ne modifie aucune migration 01..63 ni Loi 18-07) :
--   1. Table `public.charges_factures` isolée par `client_id` avec RLS
--      stricte par rôle :
--        - Propriétaire : lecture, création, modification, suppression.
--        - Labo : création seule (scan photo IA d'une facture reçue au
--          labo, sans accès en lecture aux données financières).
--        - Vendeur : aucun accès (confidentialité financière).
--   2. Sauvegarde / Restauration étendue à 38 tables enfants (39 tables
--      avec `clients`) : `charges_factures` incluse dans
--      `patisgest_verifier_references_tenant_dump` et
--      `patisgest_restaurer_sauvegarde_interne`.
--   3. Version de schéma -> 64.
-- =====================================================================

do $$ begin
  if to_regclass('public.app_schema_version') is null then
    raise exception 'Migration 64 : table app_schema_version absente (migrations 35..63 requises).';
  end if;
end $$;

-- ---------------------------------------------------------------------------
-- 1. Table `charges_factures` (factures d'énergie, eau, loyer, charges)
-- ---------------------------------------------------------------------------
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

-- ---------------------------------------------------------------------------
-- 2. Sauvegarde / Restauration étendue à 38 tables enfants (+ charges_factures)
-- ---------------------------------------------------------------------------
create or replace function public.patisgest_verifier_references_tenant_dump(
  p_dump jsonb,
  p_client uuid
)
returns void
language plpgsql
security definer
set search_path = ''
as $fn$
declare
  v_fk record;
  v_foreign boolean;
  v_tables text[] := array[
    'sites','fournisseurs','articles','conversions','parametres_couts',
    'recette_familles','recette_versions','lots','mouvements','historique_prix',
    'bons_commande','ordres_fabrication','ventes','z_imports','clotures',
    'transferts','demandes_reassort','cakes','releve_temperatures','nettoyages',
    'non_conformites','taches_planning',
    'avoirs','credits_clients','recettes_libres','notifications_patron',
    'demandes_donnees','connectivite_alertes','acces_equipe',
    'sig_configurations','sig_snapshots','pointages_avances','dettes_fournisseurs',
    'alertes_vitrine','bons_transfert_signes','crm_clients','crm_ventes',
    'charges_factures'
  ];
begin
  for v_fk in
    select child.relname as child_table,
           child_col.attname as child_column,
           parent.relname as parent_table
      from pg_catalog.pg_constraint fk
      join pg_catalog.pg_class child on child.oid = fk.conrelid
      join pg_catalog.pg_namespace child_ns on child_ns.oid = child.relnamespace
      join pg_catalog.pg_class parent on parent.oid = fk.confrelid
      join pg_catalog.pg_namespace parent_ns on parent_ns.oid = parent.relnamespace
      join pg_catalog.pg_attribute child_col
        on child_col.attrelid = child.oid and child_col.attnum = fk.conkey[1]
      join pg_catalog.pg_attribute parent_col
        on parent_col.attrelid = parent.oid and parent_col.attnum = fk.confkey[1]
     where fk.contype = 'f'
       and child_ns.nspname = 'public'
       and parent_ns.nspname = 'public'
       and array_length(fk.conkey, 1) = 1
       and array_length(fk.confkey, 1) = 1
       and parent_col.attname = 'id'
       and child.relname = any (v_tables)
       and parent.relname = any (v_tables)
       and exists (select 1 from pg_catalog.pg_attribute a
                    where a.attrelid = child.oid and a.attname = 'client_id' and not a.attisdropped)
       and exists (select 1 from pg_catalog.pg_attribute a
                    where a.attrelid = parent.oid and a.attname = 'client_id' and not a.attisdropped)
  loop
    execute pg_catalog.format($sql$
      select exists (
        select 1
          from jsonb_array_elements($1->'tables') as t(item)
          cross join lateral jsonb_array_elements(
            case when jsonb_typeof(t.item->'lignes') = 'array'
                 then t.item->'lignes' else '[]'::jsonb end
          ) as child_row(item)
         where t.item->>'table' = %L
           and child_row.item->>%L is not null
           and (
             exists (
               select 1 from public.%I parent_row
                where parent_row.id::text = child_row.item->>%L
                  and parent_row.client_id is distinct from $2
             )
             or (
               not exists (
                 select 1 from public.%I parent_row
                  where parent_row.id::text = child_row.item->>%L
                    and parent_row.client_id = $2
               )
               and not exists (
                 select 1
                   from jsonb_array_elements($1->'tables') as target_table(item)
                   cross join lateral jsonb_array_elements(
                     case when jsonb_typeof(target_table.item->'lignes') = 'array'
                          then target_table.item->'lignes' else '[]'::jsonb end
                   ) as target_row(item)
                  where target_table.item->>'table' = %L
                    and target_row.item->>'id' = child_row.item->>%L
                    and target_row.item->>'client_id' = $2::text
               )
             )
           )
      )
    $sql$, v_fk.child_table, v_fk.child_column, v_fk.parent_table, v_fk.child_column,
          v_fk.parent_table, v_fk.child_column, v_fk.parent_table, v_fk.child_column)
      into v_foreign using p_dump, p_client;
    if v_foreign then
      raise exception 'Reference etrangere inter-tenant detectee dans %.% : restauration refusee.',
        v_fk.child_table, v_fk.child_column;
    end if;
  end loop;
end;
$fn$;
revoke all on function public.patisgest_verifier_references_tenant_dump(jsonb, uuid) from public, anon, authenticated;

create or replace function public.patisgest_restaurer_sauvegarde_interne(p_dump jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_auth   uuid := auth.uid();
  v_client uuid;
  v_role   text;
  v_tbl    text;
  v_lignes jsonb;
  v_lu     int;
  v_n      int;
  v_insere jsonb := '{}'::jsonb;
  v_ignore jsonb := '{}'::jsonb;
  -- Liste fermée en ordre topologique FK strict : v_tbl ne vient jamais de l'entrée utilisateur.
  v_ordre  text[] := array[
    'sites','fournisseurs','articles','conversions','parametres_couts',
    'recette_familles','recette_versions','lots','mouvements','historique_prix',
    'bons_commande','ordres_fabrication','ventes','z_imports','clotures',
    'transferts','demandes_reassort','cakes','releve_temperatures','nettoyages',
    'non_conformites','taches_planning',
    'avoirs','credits_clients','recettes_libres','notifications_patron',
    'demandes_donnees','connectivite_alertes','acces_equipe',
    'sig_configurations','sig_snapshots','pointages_avances','dettes_fournisseurs',
    'alertes_vitrine','bons_transfert_signes','crm_clients','crm_ventes',
    'charges_factures'
  ];
begin
  if v_auth is null then raise exception 'Non authentifie.'; end if;
  select u.client_id, u.role::text into v_client, v_role
    from public.utilisateurs u where u.auth_user_id = v_auth limit 1;
  if v_client is null then raise exception 'Compte introuvable.'; end if;
  if v_role is distinct from 'proprietaire' then
    raise exception 'Role non autorise : restauration reservee au proprietaire.';
  end if;
  if p_dump is null or jsonb_typeof(p_dump) <> 'object' then
    raise exception 'Sauvegarde illisible.';
  end if;
  if p_dump->>'version' is distinct from '1' then
    raise exception 'Version de sauvegarde non prise en charge (attendue : 1).';
  end if;
  if p_dump->>'client_id' is distinct from v_client::text then
    raise exception 'Cette sauvegarde appartient a un autre etablissement.';
  end if;
  if jsonb_typeof(p_dump->'tables') <> 'array' then
    raise exception 'Sauvegarde sans tables.';
  end if;
  if not exists (select 1 from public.clients where id = v_client) then
    raise exception 'Etablissement introuvable : creez la fiche client avant de restaurer.';
  end if;

  perform public.patisgest_verifier_references_tenant_dump(p_dump, v_client);

  insert into public.patisgest_restauration_lock (txid, client_id)
  values (txid_current(), v_client)
  on conflict (txid) do update set client_id = excluded.client_id;

  foreach v_tbl in array v_ordre loop
    select t->'lignes' into v_lignes
      from jsonb_array_elements(p_dump->'tables') t
     where t->>'table' = v_tbl;
    if v_lignes is null or jsonb_typeof(v_lignes) <> 'array' or jsonb_array_length(v_lignes) = 0 then
      continue;
    end if;

    if v_tbl <> 'clients' and exists (
      select 1 from jsonb_array_elements(v_lignes) l
       where coalesce(l->>'client_id', '') <> v_client::text
    ) then
      raise exception 'Ligne sans client_id valide dans la table % : restauration refusee.', v_tbl;
    end if;

    if v_tbl = 'connectivite_alertes' then
      select coalesce(jsonb_agg(
        case
          when l->>'utilisateur_id' is not null and not exists (
            select 1 from public.utilisateurs u
             where u.id::text = l->>'utilisateur_id' and u.client_id = v_client
          )
          then l || jsonb_build_object('utilisateur_id', null)
          else l
        end
      ), '[]'::jsonb)
        into v_lignes
        from jsonb_array_elements(v_lignes) l;
    end if;

    v_lu := jsonb_array_length(v_lignes);
    execute format(
      'insert into public.%I select r.* from jsonb_populate_recordset(null::public.%I, $1) r on conflict do nothing',
      v_tbl, v_tbl
    ) using v_lignes;
    get diagnostics v_n = row_count;

    v_insere := v_insere || jsonb_build_object(v_tbl, v_n);
    if v_lu - v_n > 0 then
      v_ignore := v_ignore || jsonb_build_object(v_tbl, v_lu - v_n);
    end if;
  end loop;

  delete from public.patisgest_restauration_lock where txid = txid_current();

  return jsonb_build_object('insere', v_insere, 'ignore', v_ignore);
end;
$function$;
revoke all on function public.patisgest_restaurer_sauvegarde_interne(jsonb) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 3. Version de schéma -> 64
-- ---------------------------------------------------------------------------
insert into public.app_schema_version (id, version) values (1, 64)
on conflict (id) do update
  set version = greatest(public.app_schema_version.version, excluded.version),
      applique_le = now();

-- ===== 65-terrain-dz-cloud-sync.sql =====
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

-- ===== 66-durcissement-zero-papier-dz.sql =====
-- =====================================================================
-- Migration 66 — Durcissement Sécurité Migration 65, Rapprochement Caisse
-- complet, Colonnes POS (remises/boîtes/paiements mixtes), Fiscales DZ
-- (RC/NIF/NIS/AI), RPC Inventaire/Dettes atomiques & Sauvegarde 44 tables.
--
-- Additive et rejouable (ne modifie aucune migration 01..65 ni Loi 18-07).
-- =====================================================================

do $$ begin
  if to_regclass('public.app_schema_version') is null then
    raise exception 'Migration 66 : table app_schema_version absente (migrations 35..65 requises).';
  end if;
end $$;

-- ---------------------------------------------------------------------------
-- 1. Colonnes fiscales algériennes & profil métier partagé sur `clients`
-- ---------------------------------------------------------------------------
alter table public.clients
  add column if not exists rc text,
  add column if not exists nif text,
  add column if not exists nis text,
  add column if not exists ai text,
  add column if not exists regime_fiscal text not null default 'IFU',
  add column if not exists profil_metier_json jsonb;

-- Contrainte de régime fiscal : ajoutée séparément pour rester rejouable
-- même si une première exécution l'a déjà posée.
do $$ begin
  if not exists (
    select 1 from pg_constraint c
      join pg_class t on t.oid = c.conrelid
      join pg_namespace n on n.oid = t.relnamespace
     where n.nspname = 'public' and t.relname = 'clients'
       and c.conname = 'clients_regime_fiscal_check'
  ) then
    alter table public.clients
      add constraint clients_regime_fiscal_check
      check (regime_fiscal in ('IFU', 'REEL', 'AUTO_ENTREPRENEUR'));
  end if;
end $$;

-- ---------------------------------------------------------------------------
-- 2. Colonnes POS sur `ventes` (remises anti-gaspi, boîtes, paiements mixtes)
--    & colonne `shift_label` sur `clotures` (Matin / Soir / Ramadan)
-- ---------------------------------------------------------------------------
alter table public.ventes
  add column if not exists remise_da numeric(12,2) not null default 0,
  add column if not exists emballage_da numeric(12,2) not null default 0,
  add column if not exists emballage_libelle text,
  add column if not exists paiements_detail jsonb not null default '[]'::jsonb;

do $$ begin
  if not exists (
    select 1 from pg_constraint c
      join pg_class t on t.oid = c.conrelid
      join pg_namespace n on n.oid = t.relnamespace
     where n.nspname = 'public' and t.relname = 'ventes'
       and c.conname = 'ventes_remise_positive'
  ) then
    alter table public.ventes
      add constraint ventes_remise_positive check (remise_da >= 0);
  end if;
  if not exists (
    select 1 from pg_constraint c
      join pg_class t on t.oid = c.conrelid
      join pg_namespace n on n.oid = t.relnamespace
     where n.nspname = 'public' and t.relname = 'ventes'
       and c.conname = 'ventes_emballage_positive'
  ) then
    alter table public.ventes
      add constraint ventes_emballage_positive check (emballage_da >= 0);
  end if;
  if not exists (
    select 1 from pg_constraint c
      join pg_class t on t.oid = c.conrelid
      join pg_namespace n on n.oid = t.relnamespace
     where n.nspname = 'public' and t.relname = 'ventes'
       and c.conname = 'ventes_paiements_detail_array'
  ) then
    alter table public.ventes
      add constraint ventes_paiements_detail_array
      check (jsonb_typeof(paiements_detail) = 'array');
  end if;
end $$;

-- Réouverture contrôlée des modes de règlement algériens (CIB/Edahabia & BaridiMob).
-- Toute contrainte CHECK antérieure sur `mode_paiement` est remplacée ; les
-- ventes historiques « carte » redeviennent licites (aucune donnée réécrite).
do $$
declare
  v_con record;
begin
  for v_con in
    select c.conname
      from pg_constraint c
      join pg_class t on t.oid = c.conrelid
      join pg_namespace n on n.oid = t.relnamespace
     where n.nspname = 'public'
       and t.relname = 'ventes'
       and c.contype = 'c'
       and pg_get_constraintdef(c.oid) ilike '%mode_paiement%'
  loop
    execute format('alter table public.ventes drop constraint if exists %I', v_con.conname);
  end loop;
  alter table public.ventes
    add constraint ventes_mode_paiement_dz_check
    check (
      mode_paiement is null
      or mode_paiement in ('especes', 'carte', 'mobile', 'cheque_virement')
    );
end $$;

alter table public.clotures
  add column if not exists shift_label text not null default 'journee';

do $$ begin
  if not exists (
    select 1 from pg_constraint c
      join pg_class t on t.oid = c.conrelid
      join pg_namespace n on n.oid = t.relnamespace
     where n.nspname = 'public' and t.relname = 'clotures'
       and c.conname = 'clotures_shift_label_check'
  ) then
    alter table public.clotures
      add constraint clotures_shift_label_check
      check (shift_label in ('journee', 'matin', 'soir', 'ramadan_nuit'));
  end if;
end $$;

-- Extension `cake_dz_metadata` pour synchroniser le brief complet (allergies,
-- inscription, photos, adresse livraison, cautions supports) dans le Cloud.
alter table public.cake_dz_metadata
  add column if not exists brief_json jsonb not null default '{}'::jsonb;

-- Extension `pointages_express` avec boutique facultative pour le multi-sites.
alter table public.pointages_express
  add column if not exists site_id uuid references public.sites(id) on delete set null;

-- ---------------------------------------------------------------------------
-- 2 bis. Alignement du pack DZ sur les invariants fiscaux algériens :
--        baguette courante 10 DA à 0 %, farine de base 20 DA/kg à 0 %.
--        Deux effets, tous deux additifs :
--        a) les articles déjà importés reprennent le prix fiscal *si* (et
--           seulement si) ils portent encore le prix d'origine du pack — un
--           prix corrigé par le pâtissier n'est jamais écrasé ;
--        b) la RPC d'import de la migration 57 est redéfinie à l'identique
--           avec les deux littéraux fiscaux, pour que les prochains imports
--           soient conformes. Le fichier 57 reste figé (append-only).
-- ---------------------------------------------------------------------------
do $pack$
declare
  v_client uuid := public.patisgest_mon_client();
  v_def text;
begin
  -- (b) Redéfinition de la RPC d'import : corps identique, deux littéraux alignés.
  select pg_get_functiondef(p.oid) into v_def
    from pg_proc p join pg_namespace ns on ns.oid = p.pronamespace
   where ns.nspname = 'public'
     and p.oid = to_regprocedure('public.importer_pack_patisserie_dz(text,text)');
  begin
    if v_def is not null and v_def not like '%''PF-BAG'', ''Baguette traditionnelle'', ''produit'', ''pcs'', 40, 10,%' then
      v_def := replace(
        v_def,
        $q$('PF-BAG', 'Baguette traditionnelle', 'produit', 'pcs', 40, 15, 0, 'boulangerie'),$q$,
        $q$('PF-BAG', 'Baguette traditionnelle', 'produit', 'pcs', 40, 10, 0, 'boulangerie'),$q$
      );
      v_def := replace(
        v_def,
        $q$('MP-FAR', 'Farine pâtissière / boulangère', 'matiere', 'kg', 25, 95, 9, 'commun'),$q$,
        $q$('MP-FAR', 'Farine pâtissière / boulangère', 'matiere', 'kg', 25, 20, 0, 'commun'),$q$
      );
      if v_def not like '%''MP-FAR'', ''Farine pâtissière / boulangère'', ''matiere'', ''kg'', 25, 20,%' then
        raise exception 'Pack DZ (migration 57) inattendu : alignement fiscal impossible.';
      end if;
      execute v_def;
    end if;
  exception when undefined_function then
    null; -- base sans la 57 : rien à réaligner
  end;

  -- (a) Articles déjà importés pour le client courant.
  if v_client is null then
    return;
  end if;
  update public.articles a
     set pv_ht = 10
   where a.client_id = v_client
     and a.code = 'PF-BAG'
     and a.niveau = 'produit'
     and a.pv_ht = 15
     and a.tva = 0;
  update public.articles a
     set pv_ht = 20, tva = 0
   where a.client_id = v_client
     and a.code = 'MP-FAR'
     and a.niveau = 'matiere'
     and a.pv_ht = 95
     and a.tva = 9;
end
$pack$;

-- ---------------------------------------------------------------------------
-- 3. Durcissement RLS & Audit immuable sur les 5 tables Migration 65
-- ---------------------------------------------------------------------------
create or replace function public.patisgest_site_text_autorise(p_site text)
returns boolean
language plpgsql
stable
security definer
set search_path = ''
as $fn$
declare
  v_uuid uuid;
begin
  if p_site is null or btrim(p_site) = '' then
    return true;
  end if;
  begin
    v_uuid := btrim(p_site)::uuid;
  exception when invalid_text_representation then
    return public.patisgest_mon_role() = 'proprietaire';
  end;
  return public.patisgest_site_autorise(v_uuid);
end
$fn$;

revoke all on function public.patisgest_site_text_autorise(text) from public, anon;
grant execute on function public.patisgest_site_text_autorise(text) to authenticated, service_role;

-- Trigger d'audit commun pour les 5 tables Terrain DZ (Migration 65)
create or replace function public.patisgest_audit_terrain_dz()
returns trigger
language plpgsql
security definer
set search_path = ''
as $fn$
declare
  v_auth uuid := auth.uid();
  v_email text := 'systeme';
  v_client uuid;
  v_row_id uuid;
begin
  if to_regclass('public.journal_audit') is null then
    return coalesce(new, old);
  end if;

  if v_auth is not null then
    select coalesce(u.email, 'inconnu') into v_email
      from public.utilisateurs u
     where u.auth_user_id = v_auth
     limit 1;
  end if;

  v_client := coalesce(new.client_id, old.client_id);
  -- `journal_audit.ligne_id` est un uuid : les clés texte (dettes_grossistes…)
  -- sont conservées telles quelles dans `details`, jamais castées en force.
  begin
    v_row_id := coalesce(new.id, old.id)::uuid;
  exception
    when undefined_column then v_row_id := v_client;
    when invalid_text_representation then v_row_id := null;
    when others then v_row_id := null;
  end;

  insert into public.journal_audit (
    client_id, acteur_id, acteur_email, action, table_cible, ligne_id, details
  ) values (
    v_client,
    v_auth,
    coalesce(v_email, 'inconnu'),
    lower(tg_op) || '_' || tg_table_name,
    tg_table_name,
    v_row_id,
    jsonb_build_object(
      'op', tg_op,
      'avant', case when tg_op in ('UPDATE', 'DELETE') then to_jsonb(old) else null end,
      'apres', case when tg_op in ('INSERT', 'UPDATE') then to_jsonb(new) else null end
    )
  );

  return coalesce(new, old);
end
$fn$;

revoke all on function public.patisgest_audit_terrain_dz() from public, anon, authenticated;

-- 3a. `sorties_tiroir` : DELETE réservé au PROPRIÉTAIRE uniquement (anti-fraude caisse)
--     + contrôle module, équipe et site autorisé.
drop policy if exists sorties_tiroir_select_shop on public.sorties_tiroir;
create policy sorties_tiroir_select_shop on public.sorties_tiroir
  for select
  using (
    client_id = public.patisgest_mon_client()
    and public.patisgest_mon_role() in ('proprietaire', 'vendeur')
    and coalesce((public.patisgest_verifier_acces_equipe()->>'autorise')::boolean, false)
    and public.patisgest_site_text_autorise(site_id)
  );

drop policy if exists sorties_tiroir_insert_shop on public.sorties_tiroir;
create policy sorties_tiroir_insert_shop on public.sorties_tiroir
  for insert
  with check (
    client_id = public.patisgest_mon_client()
    and public.patisgest_mon_role() in ('proprietaire', 'vendeur')
    and coalesce((public.patisgest_verifier_acces_equipe()->>'autorise')::boolean, false)
    and public.patisgest_site_text_autorise(site_id)
  );

drop policy if exists sorties_tiroir_delete_shop on public.sorties_tiroir;
drop policy if exists sorties_tiroir_delete_owner_only on public.sorties_tiroir;
create policy sorties_tiroir_delete_owner_only on public.sorties_tiroir
  for delete
  using (
    client_id = public.patisgest_mon_client()
    and public.patisgest_mon_role() = 'proprietaire'
  );

drop trigger if exists trg_audit_sorties_tiroir on public.sorties_tiroir;
create trigger trg_audit_sorties_tiroir
  after insert or update or delete on public.sorties_tiroir
  for each row execute function public.patisgest_audit_terrain_dz();

-- 3b. `cake_dz_metadata` : garde module cake-design + accès équipe + audit
drop policy if exists cake_dz_metadata_select_all_roles on public.cake_dz_metadata;
drop policy if exists cake_dz_meta_select_all on public.cake_dz_metadata;
create policy cake_dz_meta_select_all on public.cake_dz_metadata
  for select
  using (
    client_id = public.patisgest_mon_client()
    and public.patisgest_module_autorise('cake-design')
    and coalesce((public.patisgest_verifier_acces_equipe()->>'autorise')::boolean, false)
  );

drop policy if exists cake_dz_metadata_write_front on public.cake_dz_metadata;
drop policy if exists cake_dz_meta_write_shop on public.cake_dz_metadata;
create policy cake_dz_meta_write_shop on public.cake_dz_metadata
  for all
  using (
    client_id = public.patisgest_mon_client()
    and public.patisgest_mon_role() in ('proprietaire', 'vendeur')
    and public.patisgest_module_autorise('cake-design')
    and coalesce((public.patisgest_verifier_acces_equipe()->>'autorise')::boolean, false)
  )
  with check (
    client_id = public.patisgest_mon_client()
    and public.patisgest_mon_role() in ('proprietaire', 'vendeur')
    and public.patisgest_module_autorise('cake-design')
    and coalesce((public.patisgest_verifier_acces_equipe()->>'autorise')::boolean, false)
  );

drop trigger if exists trg_audit_cake_dz_metadata on public.cake_dz_metadata;
create trigger trg_audit_cake_dz_metadata
  after insert or update or delete on public.cake_dz_metadata
  for each row execute function public.patisgest_audit_terrain_dz();

-- 3c. `pricing_hub_configs` : propriétaire + audit
drop trigger if exists trg_audit_pricing_hub_configs on public.pricing_hub_configs;
create trigger trg_audit_pricing_hub_configs
  after insert or update or delete on public.pricing_hub_configs
  for each row execute function public.patisgest_audit_terrain_dz();

-- 3d. `pointages_express` : propriétaire + audit
drop trigger if exists trg_audit_pointages_express on public.pointages_express;
create trigger trg_audit_pointages_express
  after insert or update or delete on public.pointages_express
  for each row execute function public.patisgest_audit_terrain_dz();

-- 3e. `dettes_grossistes` : propriétaire + audit + RPC paiement atomique FOR UPDATE
drop trigger if exists trg_audit_dettes_grossistes on public.dettes_grossistes;
create trigger trg_audit_dettes_grossistes
  after insert or update or delete on public.dettes_grossistes
  for each row execute function public.patisgest_audit_terrain_dz();

create or replace function public.enregistrer_paiement_dette_grossiste(
  p_dette_id text,
  p_montant_da numeric,
  p_mode text default 'especes',
  p_note text default ''
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $fn$
declare
  v_client uuid := public.patisgest_mon_client();
  v_role text := public.patisgest_mon_role();
  v_row public.dettes_grossistes%rowtype;
  v_montant numeric := round(coalesce(p_montant_da, 0), 2);
  v_mode text := case when p_mode in ('especes', 'cheque', 'virement', 'baridimob', 'cheque_virement', 'mobile') then p_mode else 'especes' end;
  v_applied numeric;
  v_new_paid numeric;
  v_new_statut text;
  v_reglements jsonb;
begin
  if auth.uid() is null or v_client is null then
    raise exception 'Non authentifie.' using errcode = '42501';
  end if;
  if v_role is distinct from 'proprietaire' then
    raise exception 'Reserve au proprietaire.' using errcode = '42501';
  end if;
  if v_montant <= 0 or v_montant > 100000000 then
    raise exception 'Montant de versement invalide.' using errcode = 'P0001';
  end if;

  select * into v_row
    from public.dettes_grossistes
   where id = p_dette_id
     and client_id = v_client
     for update;

  if not found or v_row.statut <> 'ouvert' then
    raise exception 'Dette grossiste introuvable ou deja soldee.' using errcode = 'P0001';
  end if;

  v_applied := round(least(greatest(0, v_row.montant_total_da - v_row.montant_regle_da), v_montant), 2);
  v_new_paid := round(least(v_row.montant_total_da, v_row.montant_regle_da + v_applied), 2);
  v_new_statut := case when v_new_paid >= v_row.montant_total_da then 'solde' else 'ouvert' end;
  v_reglements := coalesce(v_row.reglements, '[]'::jsonb) || jsonb_build_array(
    jsonb_build_object(
      'montantDa', v_applied,
      'mode', v_mode,
      'note', left(btrim(coalesce(p_note, '')), 140),
      'at', now()
    )
  );

  update public.dettes_grossistes
     set montant_regle_da = v_new_paid,
         statut = v_new_statut,
         reglements = v_reglements,
         updated_at = now()
   where id = v_row.id;

  return jsonb_build_object(
    'id', v_row.id,
    'montant_regle_da', v_new_paid,
    'reste_da', round(greatest(0, v_row.montant_total_da - v_new_paid), 2),
    'statut', v_new_statut
  );
end
$fn$;

revoke all on function public.enregistrer_paiement_dette_grossiste(text, numeric, text, text) from public, anon, authenticated;
grant execute on function public.enregistrer_paiement_dette_grossiste(text, numeric, text, text) to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 4. RPC Atomique d'ajustement d'inventaire physique & colisage (Stocks)
-- ---------------------------------------------------------------------------
create or replace function public.enregistrer_ajustement_inventaire(
  p_article_id uuid,
  p_site_id uuid,
  p_delta numeric,
  p_pu numeric default 0,
  p_motif text default 'Inventaire physique'
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $fn$
declare
  v_client uuid := public.patisgest_mon_client();
  v_role text := public.patisgest_mon_role();
  v_today date := (now() at time zone 'Africa/Algiers')::date;
  v_delta numeric := round(coalesce(p_delta, 0), 4);
  v_pu numeric := greatest(0, round(coalesce(p_pu, 0), 4));
  v_motif text := left(coalesce(nullif(btrim(p_motif), ''), 'Inventaire physique'), 160);
  v_lot record;
  v_reste numeric;
  v_take numeric;
  v_new_lot_id uuid;
begin
  perform public.patisgest_exiger_modules(string_to_array('stocks', '|'));
  if auth.uid() is null or v_client is null then
    raise exception 'Non authentifie.' using errcode = '42501';
  end if;
  if v_role not in ('proprietaire', 'labo') then
    raise exception 'Role non autorise pour ajustement inventaire.' using errcode = '42501';
  end if;
  if p_article_id is null then
    raise exception 'Article obligatoire.' using errcode = 'P0001';
  end if;
  if not exists (
    select 1 from public.articles a
     where a.id = p_article_id and a.client_id = v_client
  ) then
    raise exception 'Article hors perimetre.' using errcode = '42501';
  end if;
  if not public.patisgest_site_autorise(p_site_id) then
    raise exception 'Site non autorise.' using errcode = '42501';
  end if;
  if v_delta = 0 then
    return jsonb_build_object('delta', 0, 'lots_modifies', 0);
  end if;

  if v_delta > 0 then
    insert into public.lots (
      client_id, article_id, site_id, numero, qte_init, qte_rest, pu, dlc
    ) values (
      v_client, p_article_id, p_site_id,
      'INV-' || to_char(now() at time zone 'Africa/Algiers', 'YYYYMMDD-HH24MISS'),
      v_delta, v_delta, v_pu, v_today + 30
    )
    returning id into v_new_lot_id;

    insert into public.mouvements (
      client_id, article_id, lot_id, site_id, type, qte, pu, ref, motif, date_mvt
    ) values (
      v_client, p_article_id, v_new_lot_id, p_site_id, 'entree',
      v_delta, v_pu, 'INV-PLUS', v_motif, v_today
    );

    return jsonb_build_object('delta', v_delta, 'lot_id', v_new_lot_id);
  else
    v_reste := abs(v_delta);
    for v_lot in
      select l.id, l.qte_rest, l.pu, l.numero
        from public.lots l
       where l.client_id = v_client
         and l.article_id = p_article_id
         and l.site_id = p_site_id
         and l.qte_rest > 0
         and not coalesce(l.bloque, false)
       order by l.dlc asc nulls last, l.id asc
         for update
    loop
      exit when v_reste <= 0;
      v_take := least(v_lot.qte_rest, v_reste);
      update public.lots
         set qte_rest = round(qte_rest - v_take, 4)
       where id = v_lot.id;

      insert into public.mouvements (
        client_id, article_id, lot_id, site_id, type, qte, pu, ref, motif, date_mvt
      ) values (
        v_client, p_article_id, v_lot.id, p_site_id, 'perte',
        -v_take, coalesce(nullif(v_lot.pu, 0), v_pu),
        'INV-' || left(v_lot.numero, 36), v_motif, v_today
      );

      v_reste := round(v_reste - v_take, 4);
    end loop;

    return jsonb_build_object('delta', v_delta, 'non_couvert', v_reste);
  end if;
end
$fn$;

revoke all on function public.enregistrer_ajustement_inventaire(uuid, uuid, numeric, numeric, text) from public, anon, authenticated;
grant execute on function public.enregistrer_ajustement_inventaire(uuid, uuid, numeric, numeric, text) to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 5. Rapprochement de caisse corrigé : `valider_tiroir_jour` inclut désormais
--    `sorties_tiroir` (Mig 65), règlements crédits espèces & acomptes gâteaux.
--    La signature historique (date, uuid, numeric, numeric, numeric, text) est
--    conservée pour ne casser aucun appelant ni grant existant.
-- ---------------------------------------------------------------------------
create or replace function public.valider_tiroir_jour(
  p_date date,
  p_site_id uuid,
  p_fond_initial numeric,
  p_especes_comptees numeric,
  p_attendu numeric default 0,
  p_note text default ''
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $fn$
declare
  v_auth uuid := auth.uid();
  v_client uuid;
  v_role text;
  v_site_client uuid;
  v_existing int;
  v_revision int;
  v_ventes_especes numeric := 0;
  v_avoirs_especes numeric := 0;
  v_sorties_tiroir numeric := 0;
  v_credits_especes numeric := 0;
  v_avances_salaires numeric := 0;
  v_attendu_effectif numeric;
  v_bilan jsonb;
  v_id uuid;
  v_today date := (now() at time zone 'Africa/Algiers')::date;
  -- Créneau déduit de l'heure réelle de validation (Africa/Algiers, UTC+1 sans
  -- heure d'été) : une clôture de 16 h est un « soir » même saisie en journée.
  v_shift text := case
    when extract(hour from (now() at time zone 'Africa/Algiers')) < 12 then 'matin'
    when extract(hour from (now() at time zone 'Africa/Algiers')) < 20 then 'soir'
    else 'ramadan_nuit'
  end;
begin
  if v_auth is null then raise exception 'Non authentifie.'; end if;
  select u.client_id, u.role::text into v_client, v_role
    from public.utilisateurs u where u.auth_user_id = v_auth limit 1;
  if v_client is null then raise exception 'Compte introuvable.'; end if;
  if v_role not in ('proprietaire', 'vendeur') then
    raise exception 'Comptage tiroir reserve au comptoir.' using errcode = '42501';
  end if;
  perform public.patisgest_exiger_modules(array['cloture']);

  if p_date is null or p_date > v_today then raise exception 'Date invalide.'; end if;
  if p_site_id is null then raise exception 'Site obligatoire.'; end if;
  if p_fond_initial is null or p_fond_initial < 0 then raise exception 'Fond initial invalide.'; end if;
  if p_especes_comptees is null or p_especes_comptees < 0 then raise exception 'Montant compte invalide.'; end if;

  select s.client_id into v_site_client from public.sites s where s.id = p_site_id;
  if v_site_client is distinct from v_client then raise exception 'Site hors perimetre.'; end if;
  if not public.patisgest_site_autorise(p_site_id) then
    raise exception 'Site non autorise.' using errcode = '42501';
  end if;

  -- Sérialise les validations simultanées pour (tenant, site, date) -> révision sans collision.
  perform pg_advisory_xact_lock(
    hashtextextended(v_client::text || ':tiroir:' || p_site_id::text || ':' || p_date::text, 0)
  );

  -- Propriétaire ET vendeur recalculent depuis les ventes/avoirs réels : un
  -- « attendu » envoyé par le navigateur n'est jamais une source de vérité
  -- (garantie posée par la migration 62, conservée ici).
  if v_role in ('vendeur', 'proprietaire') then
    -- Ventes espèces du jour, reconnaissance des paiements mixtes (Migration 66).
    select coalesce(sum(
      case
        when jsonb_typeof(v.paiements_detail) = 'array' and jsonb_array_length(v.paiements_detail) > 0 then
          coalesce((
            select sum(coalesce((p->>'amountDa')::numeric, 0))
              from jsonb_array_elements(v.paiements_detail) p
             where p->>'mode' = 'especes'
          ), 0)
        when coalesce(v.mode_paiement, 'especes') = 'especes' then coalesce(v.total_ttc, 0)
        else 0
      end), 0)
      into v_ventes_especes
      from public.ventes v
     where v.client_id = v_client
       and v.site_id = p_site_id
       and v.date_vente = p_date;

    -- Avoirs du jour. Limite assumée : `avoirs` ne porte pas le moyen de
    -- remboursement ; seuls les avoirs d'une vente encaissée en espèces sont
    -- donc déduits du tiroir (un avoir rendu en carte ne sort pas de caisse).
    -- Le jour où la colonne existera, ce filtre se resserrera ici, pas dans
    -- l'interface.
    select coalesce(sum(a.total_ttc), 0) into v_avoirs_especes
      from public.avoirs a
      join public.ventes v on v.id = a.vente_id
     where a.client_id = v_client
       and a.site_id = p_site_id
       and (a.cree_le at time zone 'Africa/Algiers')::date = p_date
       and coalesce(v.mode_paiement, 'especes') = 'especes';

    -- Sorties de tiroir Migration 65 (achats marché, avances ouvriers, retraits patron).
    if to_regclass('public.sorties_tiroir') is not null then
      select coalesce(sum(st.montant_da), 0) into v_sorties_tiroir
        from public.sorties_tiroir st
       where st.client_id = v_client
         and (st.site_id = p_site_id::text or st.site_id = 'default')
         and st.date_sortie = p_date;
    end if;

    -- Règlements de crédits clients encaissés en espèces ce jour (carnet B2B/particulier).
    if to_regclass('public.credits_clients') is not null then
      select coalesce(sum(coalesce((reg->>'montant')::numeric, coalesce((reg->>'montantDa')::numeric, 0))), 0)
        into v_credits_especes
        from public.credits_clients cc,
             lateral jsonb_array_elements(
               case when jsonb_typeof(cc.reglements) = 'array' then cc.reglements else '[]'::jsonb end
             ) as reg
       where cc.client_id = v_client
         and coalesce(reg->>'mode', 'especes') = 'especes'
         and left(coalesce(reg->>'date', reg->>'at', ''), 10) = p_date::text;
    end if;

    -- Avances salariales prises au tiroir (Migration 62), jamais ressaisies en sorties.
    if to_regclass('public.pointages_avances') is not null then
      select coalesce(sum(pa.avance_da), 0) into v_avances_salaires
        from public.pointages_avances pa
       where pa.client_id = v_client
         and pa.site_id = p_site_id
         and pa.date_pointage = p_date
         and coalesce(pa.pris_au_tiroir, false);
    end if;

    v_attendu_effectif := round((
      v_ventes_especes + v_credits_especes - v_avoirs_especes - v_sorties_tiroir - v_avances_salaires
    )::numeric, 2);
  else
    -- Rôles hors comptoir (labo) : plus d'accès ici, mais on garde un repli sain.
    v_attendu_effectif := coalesce(p_attendu, 0);
  end if;

  select coalesce(max(c.revision), 0) into v_existing
    from public.clotures c
   where c.client_id = v_client and c.site_id = p_site_id and c.date_cloture = p_date;
  v_revision := v_existing + 1;

  v_bilan := jsonb_build_object(
    'fond_ouverture', round(p_fond_initial::numeric, 2),
    'especes_attendues', round(v_attendu_effectif::numeric, 2),
    'especes_comptees', round(p_especes_comptees::numeric, 2),
    'ecart', round((p_especes_comptees - (p_fond_initial + v_attendu_effectif))::numeric, 2),
    'ventes_especes', round(v_ventes_especes::numeric, 2),
    'credits_especes', round(v_credits_especes::numeric, 2),
    'avoirs_especes', round(v_avoirs_especes::numeric, 2),
    'sorties_tiroir', round(v_sorties_tiroir::numeric, 2),
    'avances_salariales_da', round(v_avances_salaires::numeric, 2),
    'note', left(trim(coalesce(p_note, '')), 250),
    'source', case when v_role = 'vendeur' then 'vendeur_aveugle' else 'dashboard_rapide' end,
    'shift_label', v_shift,
    'valide_at', now()
  );

  insert into public.clotures (client_id, date_cloture, site_id, revision, lignes, caisse_bilan, shift_label)
  values (v_client, p_date, p_site_id, v_revision, '[]'::jsonb, v_bilan, v_shift)
  returning id into v_id;

  -- Contrat historique conservé : le propriétaire reçoit `caisse_bilan`,
  -- le vendeur reste aveugle (ni attendu, ni écart).
  if v_role = 'vendeur' then
    return jsonb_build_object('id', v_id, 'revision', v_revision, 'blind', true);
  end if;
  return jsonb_build_object('id', v_id, 'revision', v_revision, 'caisse_bilan', v_bilan);
end
$fn$;


-- 5 quater. `saisir_cloture` (migration 21, patchée en 50/59) écrit la clôture
-- produits. Elle ne renseignait pas le créneau : `shift_label` resterait à
-- `journee` pour toute clôture produits. On l'ajoute par substitution exacte du
-- corps installé, avec garde (aucune supposition silencieuse sur la définition).
do $shift$
declare
  v_def text;
  v_avant text := 'insert into public.clotures (client_id, site_id, date_cloture, revision, lignes, caisse_bilan)';
  v_apres text := 'insert into public.clotures (client_id, site_id, date_cloture, revision, lignes, caisse_bilan, shift_label)';
begin
  select pg_get_functiondef(p.oid) into v_def
    from pg_proc p join pg_namespace ns on ns.oid = p.pronamespace
   where ns.nspname = 'public'
     and p.oid = to_regprocedure('public.saisir_cloture(date,uuid,jsonb,boolean,jsonb)');
  if v_def is not null and position('shift_label' in v_def) = 0 then
    if position(v_avant in v_def) = 0 or position('values (v_client, p_site_id, p_date, v_revision, v_enriched, v_caisse)' in v_def) = 0 then
      raise exception 'Corps saisir_cloture inattendu : créneau de clôture non ajoutable.';
    end if;
    v_def := replace(v_def, v_avant, v_apres);
    v_def := replace(
      v_def,
      'values (v_client, p_site_id, p_date, v_revision, v_enriched, v_caisse)',
      $q$values (v_client, p_site_id, p_date, v_revision, v_enriched, v_caisse,
              case
                when extract(hour from (now() at time zone 'Africa/Algiers')) < 12 then 'matin'
                when extract(hour from (now() at time zone 'Africa/Algiers')) < 20 then 'soir'
                else 'ramadan_nuit'
              end)$q$
    );
    execute v_def;
  end if;
end
$shift$;

revoke all on function public.valider_tiroir_jour(date, uuid, numeric, numeric, numeric, text) from public, anon, authenticated;
grant execute on function public.valider_tiroir_jour(date, uuid, numeric, numeric, numeric, text) to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 5 bis. `vendre_panier` : réouverture contrôlée des 4 modes DZ (Espèces,
--        CIB/Edahabia, BaridiMob, Chèque/Virement). Le corps installé (21+32,
--        retiré en 44, durci en 59) est patché par substitution exacte : si le
--        garde attendu est introuvable, la migration s'arrête au lieu de deviner.
-- ---------------------------------------------------------------------------
-- 5 bis-1. Corps métier historique promu en fonction cœur `_vendre_panier_coeur`
--          (nom préfixé : jamais appelée directement par l'application).
do $promotion$
declare
  definition text;
  corrigee text;
  n integer;
  v_ancien_44 constant text := $q$if v_mode not in ('especes', 'cheque_virement') then$q$;
  v_ancien_pre44 constant text := $q$if v_mode not in ('especes', 'carte', 'cheque_virement') then$q$;
  v_nouveau constant text := $q$if v_mode not in ('especes', 'carte', 'mobile', 'cheque_virement') then$q$;
begin
  if to_regprocedure('public._vendre_panier_coeur(uuid,jsonb,text,text)') is not null then
    return; -- déjà promu lors d'une exécution précédente
  end if;

  select pg_get_functiondef(p.oid) into definition
    from pg_proc p join pg_namespace ns on ns.oid = p.pronamespace
   where ns.nspname = 'public'
     and p.oid = to_regprocedure('public.vendre_panier(uuid,jsonb,text,text)');
  if definition is null then
    raise exception 'RPC vendre_panier absente : appliquer 21 à 65 avant 66.';
  end if;

  if position(v_nouveau in definition) > 0 then
    null; -- modes déjà rouverts
  else
    n := (length(definition) - length(replace(definition, v_ancien_44, ''))) / length(v_ancien_44);
    if n = 1 then
      corrigee := replace(definition, v_ancien_44, v_nouveau);
    else
      n := (length(definition) - length(replace(definition, v_ancien_pre44, ''))) / length(v_ancien_pre44);
      if n = 1 then
        corrigee := replace(definition, v_ancien_pre44, v_nouveau);
      else
        raise exception 'Corps de vendre_panier inattendu (garde des modes de reglement introuvable ou ambigue) : reconciliation manuelle requise.';
      end if;
    end if;
    definition := corrigee;
  end if;

  -- Renommage du corps métier : `create or replace function public.vendre_panier(`
  definition := replace(
    definition,
    'CREATE OR REPLACE FUNCTION public.vendre_panier(',
    'CREATE OR REPLACE FUNCTION public._vendre_panier_coeur('
  );
  definition := replace(
    definition,
    'FUNCTION public.vendre_panier(',
    'FUNCTION public._vendre_panier_coeur('
  );
  if position('_vendre_panier_coeur' in definition) = 0 then
    raise exception 'Renommage du corps vendre_panier impossible (definition inattendue).';
  end if;
  execute definition;

  revoke all on function public._vendre_panier_coeur(uuid, jsonb, text, text) from public, anon, authenticated;
end
$promotion$;

-- 5 bis-2. Les deux signatures publiques délèguent au cœur.
create or replace function public.vendre_panier(
  p_site_id uuid,
  p_lignes jsonb,
  p_ticket text,
  p_mode_paiement text default 'especes'
)
returns jsonb
language sql
security definer
set search_path = ''
as $fn$
  select public._vendre_panier_coeur($1, $2, $3, $4);
$fn$;

revoke all on function public.vendre_panier(uuid, jsonb, text, text) from public, anon, authenticated;
grant execute on function public.vendre_panier(uuid, jsonb, text, text) to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 5 ter. Surcharge `vendre_panier` (8 arguments) : remise anti-gaspi,
--        emballage et détail des paiements mixtes. Elle appelle le CŒUR, jamais
--        la version 4 arguments (sinon récursion).
-- ---------------------------------------------------------------------------
create or replace function public.vendre_panier(
  p_site_id uuid,
  p_lignes jsonb,
  p_ticket text,
  p_mode_paiement text,
  p_remise_da numeric,
  p_emballage_da numeric,
  p_emballage_libelle text,
  p_paiements_detail jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $fn$
declare
  v_base jsonb;
  v_sale_id uuid;
  v_remise numeric := round(greatest(0, coalesce(p_remise_da, 0)), 2);
  v_emballage numeric := round(greatest(0, coalesce(p_emballage_da, 0)), 2);
  v_detail jsonb := case
    when jsonb_typeof(p_paiements_detail) = 'array' then p_paiements_detail
    else '[]'::jsonb
  end;
  v_total numeric;
  v_total_net numeric;
  v_mode text;
begin
  -- Le métier d'abord : stock FEFO, idempotence ticket, totaux de lignes.
  v_base := public._vendre_panier_coeur(p_site_id, p_lignes, p_ticket, p_mode_paiement);
  if coalesce((v_base->>'duplicate')::boolean, false) then
    return v_base;
  end if;
  v_sale_id := (v_base->>'sale_id')::uuid;
  v_total := round(coalesce((v_base->>'totalTTC')::numeric, 0), 2);

  if v_remise > 100000000 or v_emballage > 1000000 then
    raise exception 'Remise ou emballage hors limites.' using errcode = 'P0001';
  end if;
  if v_remise > v_total then
    raise exception 'La remise anti-gaspillage depasse le total du ticket.' using errcode = 'P0001';
  end if;
  -- Garde-fou fiscal : jamais plus de 90 % de rabais sur un ticket.
  if v_total > 0 and v_remise > round(v_total * 0.9, 2) then
    raise exception 'Remise excessive : 90 %% du ticket au maximum.' using errcode = 'P0001';
  end if;

  v_total_net := round(v_total - v_remise + v_emballage, 2);
  v_mode := coalesce(nullif(trim(coalesce(p_mode_paiement, '')), ''), 'especes');

  update public.ventes v
     set total_ttc = v_total_net,
         remise_da = v_remise,
         emballage_da = v_emballage,
         emballage_libelle = nullif(left(btrim(coalesce(p_emballage_libelle, '')), 80), ''),
         paiements_detail = v_detail
   where v.id = v_sale_id;

  return v_base || jsonb_build_object(
    'totalTTC', v_total_net,
    'totalBrutTTC', v_total,
    'remiseDa', v_remise,
    'emballageDa', v_emballage,
    'paiementsDetail', v_detail,
    'modePaiement', v_mode
  );
end;
$fn$;

revoke all on function public.vendre_panier(uuid, jsonb, text, text, numeric, numeric, text, jsonb) from public, anon, authenticated;
grant execute on function public.vendre_panier(uuid, jsonb, text, text, numeric, numeric, text, jsonb) to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 6. Sauvegarde / Restauration étendue aux 43 tables enfants (+ 5 tables Mig 65)
-- ---------------------------------------------------------------------------
create or replace function public.patisgest_verifier_references_tenant_dump(
  p_dump jsonb,
  p_client uuid
)
returns void
language plpgsql
security definer
set search_path = ''
as $fn$
declare
  v_fk record;
  v_foreign boolean;
  v_tables text[] := array[
    'sites','fournisseurs','articles','conversions','parametres_couts',
    'recette_familles','recette_versions','lots','mouvements','historique_prix',
    'bons_commande','ordres_fabrication','ventes','z_imports','clotures',
    'transferts','demandes_reassort','cakes','releve_temperatures','nettoyages',
    'non_conformites','taches_planning',
    'avoirs','credits_clients','recettes_libres','notifications_patron',
    'demandes_donnees','connectivite_alertes','acces_equipe',
    'sig_configurations','sig_snapshots','pointages_avances','dettes_fournisseurs',
    'alertes_vitrine','bons_transfert_signes','crm_clients','crm_ventes',
    'charges_factures',
    'sorties_tiroir','cake_dz_metadata','pricing_hub_configs','pointages_express','dettes_grossistes'
  ];
begin
  for v_fk in
    select child.relname as child_table,
           child_col.attname as child_column,
           parent.relname as parent_table
      from pg_catalog.pg_constraint fk
      join pg_catalog.pg_class child on child.oid = fk.conrelid
      join pg_catalog.pg_namespace child_ns on child_ns.oid = child.relnamespace
      join pg_catalog.pg_class parent on parent.oid = fk.confrelid
      join pg_catalog.pg_namespace parent_ns on parent_ns.oid = parent.relnamespace
      join pg_catalog.pg_attribute child_col
        on child_col.attrelid = child.oid and child_col.attnum = fk.conkey[1]
      join pg_catalog.pg_attribute parent_col
        on parent_col.attrelid = parent.oid and parent_col.attnum = fk.confkey[1]
     where fk.contype = 'f'
       and child_ns.nspname = 'public'
       and parent_ns.nspname = 'public'
       and array_length(fk.conkey, 1) = 1
       and array_length(fk.confkey, 1) = 1
       and parent_col.attname = 'id'
       and child.relname = any (v_tables)
       and parent.relname = any (v_tables)
       and exists (select 1 from pg_catalog.pg_attribute a
                    where a.attrelid = child.oid and a.attname = 'client_id' and not a.attisdropped)
       and exists (select 1 from pg_catalog.pg_attribute a
                    where a.attrelid = parent.oid and a.attname = 'client_id' and not a.attisdropped)
  loop
    execute pg_catalog.format($sql$
      select exists (
        select 1
          from jsonb_array_elements($1->'tables') as t(item)
          cross join lateral jsonb_array_elements(
            case when jsonb_typeof(t.item->'lignes') = 'array'
                 then t.item->'lignes' else '[]'::jsonb end
          ) as child_row(item)
         where t.item->>'table' = %L
           and child_row.item->>%L is not null
           and (
             exists (
               select 1 from public.%I parent_row
                where parent_row.id::text = child_row.item->>%L
                  and parent_row.client_id is distinct from $2
             )
             or (
               not exists (
                 select 1 from public.%I parent_row
                  where parent_row.id::text = child_row.item->>%L
                    and parent_row.client_id = $2
               )
               and not exists (
                 select 1
                   from jsonb_array_elements($1->'tables') as target_table(item)
                   cross join lateral jsonb_array_elements(
                     case when jsonb_typeof(target_table.item->'lignes') = 'array'
                          then target_table.item->'lignes' else '[]'::jsonb end
                   ) as target_row(item)
                  where target_table.item->>'table' = %L
                    and target_row.item->>'id' = child_row.item->>%L
                    and target_row.item->>'client_id' = $2::text
               )
             )
           )
      )
    $sql$, v_fk.child_table, v_fk.child_column, v_fk.parent_table, v_fk.child_column,
          v_fk.parent_table, v_fk.child_column, v_fk.parent_table, v_fk.child_column)
      into v_foreign using p_dump, p_client;
    if v_foreign then
      raise exception 'Reference etrangere inter-tenant detectee dans %.% : restauration refusee.',
        v_fk.child_table, v_fk.child_column;
    end if;
  end loop;
end;
$fn$;
revoke all on function public.patisgest_verifier_references_tenant_dump(jsonb, uuid) from public, anon, authenticated;

create or replace function public.patisgest_restaurer_sauvegarde_interne(p_dump jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_auth   uuid := auth.uid();
  v_client uuid;
  v_role   text;
  v_tbl    text;
  v_lignes jsonb;
  v_lu     int;
  v_n      int;
  v_insere jsonb := '{}'::jsonb;
  v_ignore jsonb := '{}'::jsonb;
  -- Liste fermée en ordre topologique FK strict : v_tbl ne vient jamais de l'entrée utilisateur.
  v_ordre  text[] := array[
    'sites','fournisseurs','articles','conversions','parametres_couts',
    'recette_familles','recette_versions','lots','mouvements','historique_prix',
    'bons_commande','ordres_fabrication','ventes','z_imports','clotures',
    'transferts','demandes_reassort','cakes','releve_temperatures','nettoyages',
    'non_conformites','taches_planning',
    'avoirs','credits_clients','recettes_libres','notifications_patron',
    'demandes_donnees','connectivite_alertes','acces_equipe',
    'sig_configurations','sig_snapshots','pointages_avances','dettes_fournisseurs',
    'alertes_vitrine','bons_transfert_signes','crm_clients','crm_ventes',
    'charges_factures',
    'sorties_tiroir','cake_dz_metadata','pricing_hub_configs','pointages_express','dettes_grossistes'
  ];
  -- Tables de la liste réellement installées sur cette base. La 64 n'a jamais
  -- été appliquée en production : sans ce filtre, la restauration échouait sur
  -- `charges_factures` à chaque sauvegarde, et la 66 refusait de s'appliquer.
  v_presentes text[];
begin
  if v_auth is null then raise exception 'Non authentifie.'; end if;
  select u.client_id, u.role::text into v_client, v_role
    from public.utilisateurs u where u.auth_user_id = v_auth limit 1;
  if v_client is null then raise exception 'Compte introuvable.'; end if;
  if v_role is distinct from 'proprietaire' then
    raise exception 'Role non autorise : restauration reservee au proprietaire.';
  end if;
  if p_dump is null or jsonb_typeof(p_dump) <> 'object' then
    raise exception 'Sauvegarde illisible.';
  end if;
  if p_dump->>'version' is distinct from '1' then
    raise exception 'Version de sauvegarde non prise en charge (attendue : 1).';
  end if;
  if p_dump->>'client_id' is distinct from v_client::text then
    raise exception 'Cette sauvegarde appartient a un autre etablissement.';
  end if;
  if jsonb_typeof(p_dump->'tables') <> 'array' then
    raise exception 'Sauvegarde sans tables.';
  end if;
  if not exists (select 1 from public.clients where id = v_client) then
    raise exception 'Etablissement introuvable : creez la fiche client avant de restaurer.';
  end if;

  perform public.patisgest_verifier_references_tenant_dump(p_dump, v_client);

  insert into public.patisgest_restauration_lock (txid, client_id)
  values (txid_current(), v_client)
  on conflict (txid) do update set client_id = excluded.client_id;

  select coalesce(array_agg(t order by ord), '{}')
    into v_presentes
    from unnest(v_ordre) with ordinality as x(t, ord)
   where to_regclass('public.' || quote_ident(t)) is not null;

  foreach v_tbl in array v_presentes loop
    select t->'lignes' into v_lignes
      from jsonb_array_elements(p_dump->'tables') t
     where t->>'table' = v_tbl;
    if v_lignes is null or jsonb_typeof(v_lignes) <> 'array' or jsonb_array_length(v_lignes) = 0 then
      continue;
    end if;

    if v_tbl <> 'clients' and exists (
      select 1 from jsonb_array_elements(v_lignes) l
       where coalesce(l->>'client_id', '') <> v_client::text
    ) then
      raise exception 'Ligne sans client_id valide dans la table % : restauration refusee.', v_tbl;
    end if;

    if v_tbl = 'connectivite_alertes' then
      select coalesce(jsonb_agg(
        case
          when l->>'utilisateur_id' is not null and not exists (
            select 1 from public.utilisateurs u
             where u.id::text = l->>'utilisateur_id' and u.client_id = v_client
          )
          then l || jsonb_build_object('utilisateur_id', null)
          else l
        end
      ), '[]'::jsonb)
        into v_lignes
        from jsonb_array_elements(v_lignes) l;
    end if;

    v_lu := jsonb_array_length(v_lignes);
    execute format(
      'insert into public.%I select r.* from jsonb_populate_recordset(null::public.%I, $1) r on conflict do nothing',
      v_tbl, v_tbl
    ) using v_lignes;
    get diagnostics v_n = row_count;

    v_insere := v_insere || jsonb_build_object(v_tbl, v_n);
    if v_lu - v_n > 0 then
      v_ignore := v_ignore || jsonb_build_object(v_tbl, v_lu - v_n);
    end if;
  end loop;

  delete from public.patisgest_restauration_lock where txid = txid_current();

  return jsonb_build_object('insere', v_insere, 'ignore', v_ignore);
end;
$function$;
revoke all on function public.patisgest_restaurer_sauvegarde_interne(jsonb) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 7. Version de schéma -> 66
-- ---------------------------------------------------------------------------
insert into public.app_schema_version (id, version) values (1, 66)
on conflict (id) do update
  set version = greatest(public.app_schema_version.version, excluded.version),
      applique_le = now();

-- ===== 67-charges-factures-rattrapage.sql =====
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

-- ===== 68-solidification-backend-et-bases.sql =====
-- =====================================================================
-- Migration 68 — Solidification Backend & Bases PostgreSQL
--
-- Additive et 100 % rejouable (ne modifie aucune migration 01..66 ni
-- Loi 18-07). Corrige de façon atomique les défauts critiques relevés :
--   1. Trigger `patisgest_audit_terrain_dz` compatible clés `text` & `uuid`
--      (débloque les écritures sur `sorties_tiroir`, `pointages_express`,
--      `dettes_grossistes`, `cake_dz_metadata`, `pricing_hub_configs`).
--   2. Clés primaires composites `(client_id, id)` sur `sorties_tiroir`,
--      `pointages_express` et `dettes_grossistes` (zéro collision
--      inter-tenant) + rétro-remplissage `sorties_tiroir.site_id`.
--   3. Fermeture des failles RLS Migration 65/66 (`cake_dz_metadata`
--      anciennes policies supprimées, `sorties_tiroir` rejouable + UPDATE,
--      `pointages_express` soumis à `patisgest_verifier_acces_equipe`).
--   4. Vue comptoir sans coûts `public.vendeur_ventes` (historique caisse
--      vendeur sans exposer les marges ni les autres sites).
--   5. Rapprochement caisse unifié : suppression de la surcharge cassée
--      4 arguments de `valider_tiroir_jour`, réécriture propre de la
--      signature canonique 6 arguments avec `pg_advisory_xact_lock`,
--      `sorties_tiroir.montant_da`, `pointages_avances.avance_da`,
--      `avoirs` et part espèces de `paiements_detail` (hors ventes crédit),
--      et alignement du trigger `suite_cloture_avances`.
--   6. Encaissement POS atomique : `vendre_panier` préserve sa signature
--      canonique (compatibilité 44/53/59) et filtre les lignes d'ajustement
--      au rejeu ; nouveau RPC `vendre_panier_complet` gérant les 4 modes
--      DZ (`especes`, `carte`, `mobile`, `cheque_virement`), remises,
--      emballages, paiements mixtes, fidélité CRM et carnet crédit en une
--      seule transaction équilibrée comptablement.
--   7. Durcissement `enregistrer_ajustement_inventaire` (vérification
--      `articles.client_id`, `patisgest_verifier_acces_equipe`, `pu = 0`
--      pour `labo`, numéro de lot anti-collision, `p_dlc` optionnelle).
--   8. RPC atomique `equipe_definir_sites_admin` (service_role) et tables
--      durables `patisgest_rate_limits` & `assistant_idempotency`.
-- =====================================================================

do $$ begin
  if to_regclass('public.app_schema_version') is null then
    raise exception 'Migration 68 : table app_schema_version absente (migrations 35..66 requises).';
  end if;
end $$;

-- ---------------------------------------------------------------------------
-- 1. Trigger d'audit Terrain DZ : support sûr des clés `text`, `uuid` et
--    tables sans colonne `id` (`cake_dz_metadata`, `pricing_hub_configs`).
-- ---------------------------------------------------------------------------
create or replace function public.patisgest_audit_terrain_dz()
returns trigger
language plpgsql
security definer
set search_path = ''
as $fn$
declare
  v_auth uuid := auth.uid();
  v_email text := 'systeme';
  v_rec jsonb := case when tg_op = 'DELETE' then to_jsonb(old) else to_jsonb(new) end;
  v_client uuid;
  v_row_id_text text;
  v_row_id uuid;
begin
  if to_regclass('public.journal_audit') is null then
    return coalesce(new, old);
  end if;

  if v_auth is not null then
    select coalesce(u.email, 'inconnu') into v_email
      from public.utilisateurs u
     where u.auth_user_id = v_auth
     limit 1;
  end if;

  v_client := nullif(v_rec->>'client_id', '')::uuid;
  v_row_id_text := coalesce(
    nullif(v_rec->>'id', ''),
    nullif(v_rec->>'cake_id', ''),
    v_client::text
  );

  if v_row_id_text ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
    v_row_id := v_row_id_text::uuid;
  else
    v_row_id := null;
  end if;

  begin
    insert into public.journal_audit (
      client_id, acteur_id, acteur_email, action, table_cible, ligne_id, details
    ) values (
      v_client,
      v_auth,
      coalesce(v_email, 'inconnu'),
      lower(tg_op) || '_' || tg_table_name,
      tg_table_name,
      v_row_id,
      jsonb_build_object(
        'op', tg_op,
        'row_id_text', v_row_id_text,
        'avant', case when tg_op in ('UPDATE', 'DELETE') then to_jsonb(old) else null end,
        'apres', case when tg_op in ('INSERT', 'UPDATE') then to_jsonb(new) else null end
      )
    );
  exception when others then
    raise warning 'patisgest_audit_terrain_dz skipped (%): %', tg_table_name, sqlerrm;
  end;

  return coalesce(new, old);
end
$fn$;

revoke all on function public.patisgest_audit_terrain_dz() from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 2. Isolation PK composite `(client_id, id)` sur les tables Terrain DZ
--    + rétro-remplissage des anciens `sorties_tiroir.site_id = 'default'`.
-- ---------------------------------------------------------------------------
do $$
declare
  v_tbl text;
  v_pk record;
begin
  foreach v_tbl in array array['sorties_tiroir', 'pointages_express', 'dettes_grossistes'] loop
    select c.conname, array_length(c.conkey, 1) as col_count
      into v_pk
      from pg_catalog.pg_constraint c
      join pg_catalog.pg_class t on t.oid = c.conrelid
      join pg_catalog.pg_namespace n on n.oid = t.relnamespace
     where n.nspname = 'public'
       and t.relname = v_tbl
       and c.contype = 'p'
     limit 1;

    if v_pk.conname is not null and coalesce(v_pk.col_count, 0) = 1 then
      execute format('alter table public.%I drop constraint %I', v_tbl, v_pk.conname);
      execute format('alter table public.%I add primary key (client_id, id)', v_tbl);
    end if;
  end loop;
end $$;

-- Rétro-remplissage des anciennes sorties enregistrées avec `site_id = 'default'`
-- vers la première boutique réelle du tenant (zéro double comptage multi-sites).
update public.sorties_tiroir st
   set site_id = coalesce((
     select s.id::text
       from public.sites s
      where s.client_id = st.client_id
      order by case when s.type = 'boutique' then 0 else 1 end, s.nom asc, s.id asc
      limit 1
   ), st.site_id)
 where st.site_id = 'default'
    or btrim(coalesce(st.site_id, '')) = '';

-- Mise à jour de `enregistrer_paiement_dette_grossiste` pour filtrer explicitement
-- par `(client_id, id)` sur la PK composite.
create or replace function public.enregistrer_paiement_dette_grossiste(
  p_dette_id text,
  p_montant_da numeric,
  p_mode text default 'especes',
  p_note text default ''
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $fn$
declare
  v_client uuid := public.patisgest_mon_client();
  v_role text := public.patisgest_mon_role();
  v_row public.dettes_grossistes%rowtype;
  v_montant numeric := round(coalesce(p_montant_da, 0), 2);
  v_mode text := case when p_mode in ('especes', 'cheque', 'virement', 'baridimob', 'cheque_virement', 'mobile') then p_mode else 'especes' end;
  v_applied numeric;
  v_new_paid numeric;
  v_new_statut text;
  v_reglements jsonb;
begin
  if auth.uid() is null or v_client is null then
    raise exception 'Non authentifie.' using errcode = '42501';
  end if;
  if v_role is distinct from 'proprietaire' then
    raise exception 'Reserve au proprietaire.' using errcode = '42501';
  end if;
  if v_montant <= 0 or v_montant > 100000000 then
    raise exception 'Montant de versement invalide.' using errcode = 'P0001';
  end if;

  select * into v_row
    from public.dettes_grossistes
   where client_id = v_client
     and id = p_dette_id
     for update;

  if not found or v_row.statut <> 'ouvert' then
    raise exception 'Dette grossiste introuvable ou deja soldee.' using errcode = 'P0001';
  end if;

  v_applied := round(least(greatest(0, v_row.montant_total_da - v_row.montant_regle_da), v_montant), 2);
  v_new_paid := round(least(v_row.montant_total_da, v_row.montant_regle_da + v_applied), 2);
  v_new_statut := case when v_new_paid >= v_row.montant_total_da then 'solde' else 'ouvert' end;
  v_reglements := coalesce(v_row.reglements, '[]'::jsonb) || jsonb_build_array(
    jsonb_build_object(
      'montantDa', v_applied,
      'mode', v_mode,
      'note', left(btrim(coalesce(p_note, '')), 140),
      'at', now()
    )
  );

  update public.dettes_grossistes
     set montant_regle_da = v_new_paid,
         statut = v_new_statut,
         reglements = v_reglements,
         updated_at = now()
   where client_id = v_client
     and id = v_row.id;

  return jsonb_build_object(
    'id', v_row.id,
    'montant_regle_da', v_new_paid,
    'reste_da', round(greatest(0, v_row.montant_total_da - v_new_paid), 2),
    'statut', v_new_statut
  );
end
$fn$;

revoke all on function public.enregistrer_paiement_dette_grossiste(text, numeric, text, text) from public, anon, authenticated;
grant execute on function public.enregistrer_paiement_dette_grossiste(text, numeric, text, text) to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 3. Fermeture des failles RLS Migration 65 / 66
-- ---------------------------------------------------------------------------
-- 3a. `cake_dz_metadata` : supprimer les anciennes policies permissives de 65
--     qui contournaient les gardes module + équipe de 66.
drop policy if exists cake_dz_metadata_select_all_roles on public.cake_dz_metadata;
drop policy if exists cake_dz_metadata_write_front on public.cake_dz_metadata;

-- 3b. `sorties_tiroir` : rejouabilité DELETE + policy UPDATE manquante.
drop policy if exists sorties_tiroir_delete_shop on public.sorties_tiroir;
drop policy if exists sorties_tiroir_delete_owner_only on public.sorties_tiroir;
create policy sorties_tiroir_delete_owner_only on public.sorties_tiroir
  for delete
  using (
    client_id = public.patisgest_mon_client()
    and public.patisgest_mon_role() = 'proprietaire'
  );

drop policy if exists sorties_tiroir_update_shop on public.sorties_tiroir;
create policy sorties_tiroir_update_shop on public.sorties_tiroir
  for update
  using (
    client_id = public.patisgest_mon_client()
    and public.patisgest_mon_role() in ('proprietaire', 'vendeur')
    and coalesce((public.patisgest_verifier_acces_equipe()->>'autorise')::boolean, false)
    and public.patisgest_site_text_autorise(site_id)
  )
  with check (
    client_id = public.patisgest_mon_client()
    and public.patisgest_mon_role() in ('proprietaire', 'vendeur')
    and coalesce((public.patisgest_verifier_acces_equipe()->>'autorise')::boolean, false)
    and public.patisgest_site_text_autorise(site_id)
  );

-- 3c. `pointages_express` : exiger un compte équipe actif / dans les horaires.
drop policy if exists pointages_express_owner_and_labo on public.pointages_express;
create policy pointages_express_owner_and_labo on public.pointages_express
  for all
  using (
    client_id = public.patisgest_mon_client()
    and public.patisgest_mon_role() in ('proprietaire', 'labo')
    and coalesce((public.patisgest_verifier_acces_equipe()->>'autorise')::boolean, false)
  )
  with check (
    client_id = public.patisgest_mon_client()
    and public.patisgest_mon_role() in ('proprietaire', 'labo')
    and coalesce((public.patisgest_verifier_acces_equipe()->>'autorise')::boolean, false)
  );

-- ---------------------------------------------------------------------------
-- 4. Vue comptoir sans coûts `public.vendeur_ventes`
--    Permet au vendeur de consulter les derniers tickets de SA boutique
--    (réimpression / contrôle comptoir) sans exposer `total_ht`, coûts ni
--    chiffres des autres boutiques.
-- ---------------------------------------------------------------------------
create or replace view public.vendeur_ventes with (security_barrier = true) as
  select
    v.id,
    v.client_id,
    v.site_id,
    v.numero,
    v.ticket,
    v.source,
    v.mode_paiement,
    v.vente_a_credit,
    v.date_vente,
    v.created_at,
    v.total_ttc,
    v.remise_da,
    v.emballage_da,
    v.emballage_libelle,
    v.paiements_detail,
    coalesce((
      select jsonb_agg(
        jsonb_strip_nulls(jsonb_build_object(
          'articleId', case when jsonb_typeof(x.val->'articleId') = 'string' then x.val->>'articleId' end,
          'code', case when jsonb_typeof(x.val->'code') = 'string' then x.val->>'code' end,
          'nom', case when jsonb_typeof(x.val->'nom') = 'string' then x.val->>'nom' end,
          'type', case when jsonb_typeof(x.val->'type') = 'string' then x.val->>'type' end,
          'qty', case when jsonb_typeof(x.val->'qty') = 'number' then x.val->'qty' end,
          'totalTTC', case when jsonb_typeof(x.val->'totalTTC') = 'number' then x.val->'totalTTC' end
        ))
        order by x.pos
      )
      from jsonb_array_elements(
        case when jsonb_typeof(v.lignes) = 'array' then v.lignes else '[]'::jsonb end
      ) with ordinality x(val, pos)
    ), '[]'::jsonb) as lignes
  from public.ventes v
 where v.client_id = public.patisgest_mon_client()
   and public.patisgest_mon_role() = 'vendeur'
   and public.patisgest_site_autorise(v.site_id)
   and public.patisgest_module_autorise('caisse')
   and coalesce((public.patisgest_verifier_acces_equipe()->>'autorise')::boolean, false);

revoke all on public.vendeur_ventes from public, anon;
grant select on public.vendeur_ventes to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 5. Rapprochement de caisse unifié (`valider_tiroir_jour` + trigger clôture)
--    Supprime la surcharge cassée 4 arguments de Migration 66 et réécrit la
--    signature canonique 6 arguments avec les vraies colonnes de `sorties_tiroir`
--    (`montant_da`, `date_sortie`) et `pointages_avances` (`date_pointage`).
-- ---------------------------------------------------------------------------
drop function if exists public.valider_tiroir_jour(uuid, date, numeric, text);

create or replace function public.patisgest_ventes_especes_jour(
  p_client uuid,
  p_site_id uuid,
  p_date date
)
returns numeric
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(sum(
    case
      when coalesce(v.vente_a_credit, false) then 0
      when jsonb_typeof(v.paiements_detail) = 'array' and jsonb_array_length(v.paiements_detail) > 0 then
        coalesce((
          select sum(coalesce((p->>'amountDa')::numeric, 0))
            from jsonb_array_elements(v.paiements_detail) p
           where p->>'mode' = 'especes'
        ), 0)
      when coalesce(v.mode_paiement, 'especes') = 'especes' then coalesce(v.total_ttc, 0)
      else 0
    end
  ), 0)
  from public.ventes v
 where v.client_id = p_client
   and v.site_id = p_site_id
   and v.date_vente = p_date;
$$;

revoke all on function public.patisgest_ventes_especes_jour(uuid, uuid, date) from public, anon, authenticated;

create or replace function public.patisgest_sorties_tiroir_jour(
  p_client uuid,
  p_site_id uuid,
  p_date date
)
returns numeric
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(sum(st.montant_da), 0)
    from public.sorties_tiroir st
   where st.client_id = p_client
     and st.site_id = p_site_id::text
     and st.date_sortie = p_date;
$$;

revoke all on function public.patisgest_sorties_tiroir_jour(uuid, uuid, date) from public, anon, authenticated;

create or replace function public.valider_tiroir_jour(
  p_date date,
  p_site_id uuid,
  p_fond_initial numeric,
  p_especes_comptees numeric,
  p_attendu numeric default 0,
  p_note text default ''
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $fn$
declare
  v_auth uuid := auth.uid();
  v_client uuid;
  v_role text;
  v_site_client uuid;
  v_existing int;
  v_revision int;
  v_ventes_especes numeric := 0;
  v_avoirs_especes numeric := 0;
  v_avances numeric := 0;
  v_sorties_tiroir numeric := 0;
  v_attendu_effectif numeric := 0;
  v_bilan jsonb;
  v_id uuid;
  v_today date := (now() at time zone 'Africa/Algiers')::date;
begin
  if v_auth is null then raise exception 'Non authentifie.'; end if;
  select u.client_id, u.role::text into v_client, v_role
    from public.utilisateurs u where u.auth_user_id = v_auth limit 1;
  if v_client is null then raise exception 'Compte introuvable.'; end if;
  if v_role not in ('proprietaire', 'vendeur') then
    raise exception 'Comptage tiroir reserve au comptoir.' using errcode = '42501';
  end if;
  if not coalesce((public.patisgest_verifier_acces_equipe()->>'autorise')::boolean, false) then
    raise exception 'Acces equipe suspendu.' using errcode = '42501';
  end if;
  perform public.patisgest_exiger_modules(array['cloture']);

  if p_date is null or p_date > v_today then raise exception 'Date invalide.'; end if;
  if p_site_id is null then raise exception 'Site obligatoire.'; end if;
  if p_fond_initial is null or p_fond_initial < 0 then raise exception 'Fond initial invalide.'; end if;
  if p_especes_comptees is null or p_especes_comptees < 0 then raise exception 'Montant compte invalide.'; end if;

  select s.client_id into v_site_client from public.sites s where s.id = p_site_id;
  if v_site_client is distinct from v_client then raise exception 'Site hors perimetre.'; end if;
  if not public.patisgest_site_autorise(p_site_id) then
    raise exception 'Site non autorise.' using errcode = '42501';
  end if;

  -- Sérialise les validations simultanées pour (tenant, site, date) -> révision sans collision.
  perform pg_advisory_xact_lock(
    hashtextextended(v_client::text || ':tiroir:' || p_site_id::text || ':' || p_date::text, 0)
  );

  v_ventes_especes := public.patisgest_ventes_especes_jour(v_client, p_site_id, p_date);

  select coalesce(sum(a.total_ttc), 0) into v_avoirs_especes
    from public.avoirs a
    join public.ventes v on v.id = a.vente_id and v.client_id = a.client_id
   where a.client_id = v_client
     and a.site_id = p_site_id
     and (a.cree_le at time zone 'Africa/Algiers')::date = p_date
     and not coalesce(v.vente_a_credit, false)
     and (
       coalesce(v.mode_paiement, 'especes') = 'especes'
       or exists (
         select 1
           from jsonb_array_elements(
             case when jsonb_typeof(v.paiements_detail) = 'array' then v.paiements_detail else '[]'::jsonb end
           ) p
          where p->>'mode' = 'especes'
       )
     );

  v_avances := public.avances_tiroir_jour(p_site_id, p_date);

  v_sorties_tiroir := public.patisgest_sorties_tiroir_jour(v_client, p_site_id, p_date);

  v_attendu_effectif := round((v_ventes_especes - v_avoirs_especes - v_avances - v_sorties_tiroir)::numeric, 2);

  select coalesce(max(c.revision), 0) into v_existing
    from public.clotures c
   where c.client_id = v_client and c.site_id = p_site_id and c.date_cloture = p_date;
  v_revision := v_existing + 1;

  v_bilan := jsonb_build_object(
    'fond_ouverture', round(p_fond_initial::numeric, 2),
    'ventes_especes_da', round(v_ventes_especes::numeric, 2),
    'remboursements_especes_da', round(v_avoirs_especes::numeric, 2),
    'sorties_tiroir_da', round(v_sorties_tiroir::numeric, 2),
    'especes_attendues', v_attendu_effectif,
    'especes_comptees', round(p_especes_comptees::numeric, 2),
    'ecart', round((p_especes_comptees - (p_fond_initial + v_attendu_effectif))::numeric, 2),
    'note', left(trim(coalesce(p_note, '')), 250),
    'avances_salariales_da', public.avances_tiroir_jour(p_site_id,p_date), 'source', case when v_role = 'vendeur' then 'vendeur_aveugle' else 'dashboard_rapide' end,
    'valide_at', now()
  );

  insert into public.clotures (client_id, date_cloture, site_id, revision, lignes, caisse_bilan)
  values (v_client, p_date, p_site_id, v_revision, '[]'::jsonb, v_bilan)
  returning id into v_id;

  if v_role = 'vendeur' then
    return jsonb_build_object('id', v_id, 'revision', v_revision, 'blind', true);
  end if;
  return jsonb_build_object('id', v_id, 'revision', v_revision, 'caisse_bilan', v_bilan);
end
$fn$;

revoke all on function public.valider_tiroir_jour(date, uuid, numeric, numeric, numeric, text) from public, anon, authenticated;
grant execute on function public.valider_tiroir_jour(date, uuid, numeric, numeric, numeric, text) to authenticated, service_role;

-- Alignement du trigger `suite_cloture_avances` : inclut aussi `sorties_tiroir_da`
-- et la part espèces exacte des paiements mixtes lors des clôtures produits.
create or replace function public.suite_cloture_avances()
returns trigger
language plpgsql
security definer
set search_path = ''
as $fn$
declare
  a numeric;
  sorties numeric;
  sales numeric;
  refunds numeric;
  fond numeric;
  counted numeric;
  withdrawals numeric;
  expected numeric;
begin
  if new.caisse_bilan is null then return new; end if;
  perform pg_advisory_xact_lock(
    hashtextextended(new.client_id::text || ':tiroir:' || new.site_id::text || ':' || new.date_cloture::text, 0)
  );
  select coalesce(sum(avance_da), 0) into a
    from public.pointages_avances
   where client_id = new.client_id
     and site_id = new.site_id
     and date_pointage = new.date_cloture
     and pris_au_tiroir;
  sorties := public.patisgest_sorties_tiroir_jour(new.client_id, new.site_id, new.date_cloture);
  new.caisse_bilan := new.caisse_bilan || jsonb_build_object(
    'avances_salariales_da', a,
    'sorties_tiroir_da', sorties
  );
  if new.caisse_bilan ? 'especesComptees' then
    fond := public.suite_num(coalesce(new.caisse_bilan->'fondInitial', '0'));
    counted := public.suite_num(new.caisse_bilan->'especesComptees');
    withdrawals := public.suite_num(coalesce(new.caisse_bilan->'sortiesEspeces', '0'));
    sales := public.patisgest_ventes_especes_jour(new.client_id, new.site_id, new.date_cloture);
    select coalesce(sum(av.total_ttc), 0) into refunds
      from public.avoirs av
      join public.ventes v on v.id = av.vente_id and v.client_id = av.client_id
     where av.client_id = new.client_id
       and av.site_id = new.site_id
       and (av.cree_le at time zone 'Africa/Algiers')::date = new.date_cloture
       and not coalesce(v.vente_a_credit, false)
       and (
         coalesce(v.mode_paiement, 'especes') = 'especes'
         or exists (
           select 1
             from jsonb_array_elements(
               case when jsonb_typeof(v.paiements_detail) = 'array' then v.paiements_detail else '[]'::jsonb end
             ) p
            where p->>'mode' = 'especes'
         )
       );
    expected := round(sales - refunds - withdrawals - a - sorties, 2);
    new.caisse_bilan := new.caisse_bilan || jsonb_build_object(
      'fond_ouverture', fond,
      'ventes_especes_da', round(sales, 2),
      'especes_comptees', counted,
      'especes_attendues', expected,
      'remboursements_especes_da', refunds,
      'ecart', round(counted - (fond + expected), 2)
    );
  end if;
  return new;
end
$fn$;

revoke all on function public.suite_cloture_avances() from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 6. Encaissement POS atomique
--    6a. `vendre_panier` (4 arguments) : filtre `articleId is not null` au
--        rejeu idempotent, en préservant exactement la signature et les
--        invariants vérifiés par les migrations 32/44/53/59.
-- ---------------------------------------------------------------------------
create or replace function public.vendre_panier(
  p_site_id uuid,
  p_lignes jsonb,
  p_ticket text,
  p_mode_paiement text default 'especes'
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_auth uuid := auth.uid();
  v_client uuid;
  v_role text;
  v_site_client uuid;
  v_ticket text := trim(coalesce(p_ticket, ''));
  v_mode text := coalesce(nullif(trim(coalesce(p_mode_paiement, '')), ''), 'especes');
  v_existing record;
  v_sale_id uuid;
  v_numero text;
  v_item record;
  v_art record;
  v_remaining numeric;
  v_line_missing numeric;
  v_missing_total numeric := 0;
  v_take numeric;
  v_line_ht numeric;
  v_line_ttc numeric;
  v_total_ht numeric := 0;
  v_total_ttc numeric := 0;
  v_consumed jsonb;
  v_all_lots jsonb := '[]'::jsonb;
  v_lignes_out jsonb := '[]'::jsonb;
  v_manquants jsonb := '[]'::jsonb;
  v_demande jsonb;
  v_stocke jsonb;
  r record;
begin if public.patisgest_mon_role() = 'labo' then raise exception 'Reserve au comptoir.' using errcode = '42501'; end if; perform public.patisgest_exiger_modules(string_to_array('caisse', '|'));
  if v_auth is null then raise exception 'Non authentifie.'; end if;
  if p_site_id is null then raise exception 'Site obligatoire.'; end if;
  if length(v_ticket) < 1 or length(v_ticket) > 80 then
    raise exception 'Ticket invalide.';
  end if;
  if v_mode not in ('especes', 'cheque_virement') then
    raise exception 'Mode de reglement invalide.';
  end if;
  if p_lignes is null or jsonb_typeof(p_lignes) <> 'array'
     or jsonb_array_length(p_lignes) < 1 or jsonb_array_length(p_lignes) > 50 then
    raise exception 'Le panier doit contenir entre 1 et 50 produits.';
  end if;

  select u.client_id, u.role::text into v_client, v_role
    from public.utilisateurs u where u.auth_user_id = v_auth limit 1;
  if v_client is null then raise exception 'Compte introuvable.'; end if;
  if v_role not in ('proprietaire', 'labo', 'vendeur') then
    raise exception 'Role non autorise a vendre.';
  end if;

  select jsonb_agg(jsonb_build_array(d.article_id, d.qte) order by d.article_id)
    into v_demande
    from (
      select (coalesce(x->>'articleId', x->>'article_id'))::uuid as article_id,
             round(sum((x->>'qte')::numeric), 4) as qte
        from jsonb_array_elements(p_lignes) x
       group by (coalesce(x->>'articleId', x->>'article_id'))::uuid
    ) d;

  select v.id, v.numero, v.total_ht, v.total_ttc, v.mode_paiement, v.site_id, v.source, v.lignes
    into v_existing
    from public.ventes v
   where v.client_id = v_client and v.ticket = v_ticket
   limit 1;
  if v_existing.id is not null then
    if v_existing.site_id is distinct from p_site_id or v_existing.source is distinct from 'caisse' then
      raise exception 'Ticket deja utilise pour une autre vente.' using errcode = '23505';
    end if;
    select jsonb_agg(jsonb_build_array((x->>'articleId')::uuid, (x->>'qty')::numeric)
                     order by (x->>'articleId')::uuid)
      into v_stocke
      from jsonb_array_elements(coalesce(v_existing.lignes, '[]'::jsonb)) x
     where x->>'articleId' is not null;
    if v_existing.mode_paiement is distinct from v_mode or v_stocke is distinct from v_demande then
      raise exception 'Ticket deja utilise pour une autre vente.' using errcode = '23505';
    end if;
    return jsonb_build_object(
      'sale_id', v_existing.id,
      'numero', v_existing.numero,
      'duplicate', true,
      'missing', 0,
      'totalHT', v_existing.total_ht,
      'totalTTC', v_existing.total_ttc,
      'modePaiement', v_existing.mode_paiement,
      'lots', '[]'::jsonb
    );
  end if;

  select s.client_id into v_site_client from public.sites s where s.id = p_site_id;
  if v_site_client is null then raise exception 'Site introuvable.'; end if;
  if v_site_client <> v_client then raise exception 'Site hors perimetre.'; end if;
  if not public.patisgest_site_autorise(p_site_id) then
    raise exception 'Site non autorise pour ce compte.' using errcode = '42501';
  end if;

  v_numero := 'V-' || to_char(current_timestamp, 'YYMMDDHH24MISS') || '-' || substr(md5(v_auth::text || clock_timestamp()::text), 1, 6);

  begin
    insert into public.ventes
      (client_id, site_id, numero, ticket, date_vente, source, mode_paiement, lignes, manquants, total_ht, total_ttc)
    values
      (v_client, p_site_id, v_numero, v_ticket, (now() at time zone 'Africa/Algiers')::date, 'caisse', v_mode, '[]'::jsonb, '[]'::jsonb, 0, 0)
    returning id into v_sale_id;
  exception when unique_violation then
    select v.id, v.numero, v.total_ht, v.total_ttc, v.mode_paiement, v.site_id, v.source, v.lignes
      into v_existing
      from public.ventes v
     where v.client_id = v_client and v.ticket = v_ticket
     limit 1;
    if v_existing.id is null then
      raise;
    end if;
    if v_existing.site_id is distinct from p_site_id or v_existing.source is distinct from 'caisse' then
      raise exception 'Ticket deja utilise pour une autre vente.' using errcode = '23505';
    end if;
    select jsonb_agg(jsonb_build_array((x->>'articleId')::uuid, (x->>'qty')::numeric)
                     order by (x->>'articleId')::uuid)
      into v_stocke
      from jsonb_array_elements(coalesce(v_existing.lignes, '[]'::jsonb)) x
     where x->>'articleId' is not null;
    if v_existing.mode_paiement is distinct from v_mode or v_stocke is distinct from v_demande then
      raise exception 'Ticket deja utilise pour une autre vente.' using errcode = '23505';
    end if;
    return jsonb_build_object(
      'sale_id', v_existing.id,
      'numero', v_existing.numero,
      'duplicate', true,
      'missing', 0,
      'totalHT', coalesce(v_existing.total_ht, 0),
      'totalTTC', coalesce(v_existing.total_ttc, 0),
      'modePaiement', v_existing.mode_paiement,
      'lots', '[]'::jsonb
    );
  end;

  for v_item in
    select
      (coalesce(x->>'articleId', x->>'article_id'))::uuid as article_id,
      round(sum((x->>'qte')::numeric), 4) as qte
    from jsonb_array_elements(p_lignes) x
    group by (coalesce(x->>'articleId', x->>'article_id'))::uuid
    order by (coalesce(x->>'articleId', x->>'article_id'))::uuid asc
  loop
    if v_item.article_id is null or v_item.qte is null or v_item.qte <= 0 or v_item.qte > 100000000 then
      raise exception 'Ligne de panier invalide (produit ou quantite).';
    end if;

    select a.id, a.client_id, a.niveau, a.nom, a.code, a.pv_ht, a.tva
      into v_art
      from public.articles a where a.id = v_item.article_id;
    if v_art.client_id is null then raise exception 'Article introuvable.'; end if;
    if v_art.client_id <> v_client then raise exception 'Article hors perimetre.'; end if;
    if v_art.niveau <> 'produit' then raise exception 'Seuls les produits finis peuvent etre vendus en caisse.'; end if;
    if v_art.pv_ht is null or v_art.pv_ht <= 0 or v_art.tva is null or v_art.tva < 0 or v_art.tva > 100 then
      raise exception 'Prix ou TVA article invalide.';
    end if;

    v_remaining := v_item.qte;
    v_line_missing := 0;
    v_consumed := '[]'::jsonb;

    for r in
      select l.id, l.qte_rest, l.numero
        from public.lots l
       where l.client_id = v_client
         and l.article_id = v_art.id
         and l.site_id = p_site_id
         and not l.bloque
         and l.qte_rest > 0
         and (l.dlc is null or l.dlc >= (now() at time zone 'Africa/Algiers')::date)
       order by l.congele asc, l.dlc asc nulls last, l.date_reception asc, l.id asc
         for update
    loop
      exit when v_remaining <= 0;
      v_take := least(r.qte_rest, v_remaining);
      update public.lots l set qte_rest = l.qte_rest - v_take where l.id = r.id;
      v_remaining := round(v_remaining - v_take, 4);
      v_consumed := v_consumed || jsonb_build_object('lotId', r.id, 'numero', r.numero, 'qty', v_take);
      v_all_lots := v_all_lots || jsonb_build_object('lotId', r.id, 'numero', r.numero, 'qty', v_take, 'articleId', v_art.id);
      insert into public.mouvements (client_id, article_id, lot_id, site_id, type, qte, pu, ref, motif)
      values (v_client, v_art.id, r.id, p_site_id, 'vente', -v_take, v_art.pv_ht, v_ticket, 'Vente');
    end loop;

    if v_remaining > 0 then
      v_line_missing := v_remaining;
      v_missing_total := round(v_missing_total + v_remaining, 4);
      insert into public.mouvements (client_id, article_id, lot_id, site_id, type, qte, pu, ref, motif)
      values (v_client, v_art.id, null, p_site_id, 'vente', -v_remaining, v_art.pv_ht, v_ticket, 'Vente sans stock');
      v_manquants := v_manquants || jsonb_build_object('articleId', v_art.id, 'qty', v_remaining);
    end if;

    v_line_ht := round(v_item.qte * v_art.pv_ht, 2);
    v_line_ttc := round(v_item.qte * v_art.pv_ht * (1 + v_art.tva / 100), 2);
    v_total_ht := v_total_ht + v_line_ht;
    v_total_ttc := v_total_ttc + v_line_ttc;

    v_lignes_out := v_lignes_out || jsonb_build_object(
      'articleId', v_art.id,
      'code', v_art.code,
      'nom', v_art.nom,
      'qty', v_item.qte,
      'pu', v_art.pv_ht,
      'tva', v_art.tva,
      'totalHT', v_line_ht,
      'totalTTC', v_line_ttc,
      'lots', v_consumed,
      'missing', v_line_missing
    );
  end loop;

  update public.ventes v
     set lignes = v_lignes_out,
         manquants = v_manquants,
         total_ht = round(v_total_ht, 2),
         total_ttc = round(v_total_ttc, 2)
   where v.id = v_sale_id;

  return jsonb_build_object(
    'sale_id', v_sale_id,
    'numero', v_numero,
    'duplicate', false,
    'missing', v_missing_total,
    'totalHT', round(v_total_ht, 2),
    'totalTTC', round(v_total_ttc, 2),
    'modePaiement', v_mode,
    'lines', jsonb_array_length(v_lignes_out),
    'lots', v_all_lots
  );
end;
$function$;

revoke all on function public.vendre_panier(uuid, jsonb, text, text) from public, anon, authenticated;
grant execute on function public.vendre_panier(uuid, jsonb, text, text) to authenticated, service_role;

--    6b. `vendre_panier_complet` : transaction atomique complète pour les
--        4 modes DZ, remises anti-gaspi, boîtes/emballages, paiements mixtes,
--        fidélité CRM et carnet crédit (lignes comptables équilibrées).
create or replace function public.vendre_panier_complet(
  p_site_id uuid,
  p_lignes jsonb,
  p_ticket text,
  p_mode_paiement text default 'especes',
  p_remise_da numeric default 0,
  p_emballage_da numeric default 0,
  p_emballage_libelle text default null,
  p_paiements_detail jsonb default '[]'::jsonb,
  p_credit jsonb default null,
  p_telephone text default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_auth uuid := auth.uid();
  v_client uuid;
