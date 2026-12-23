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

  -- Tables réellement installées sur cette base (la 64 n'a pas toujours été appliquée).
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

    -- `connectivite_alertes.utilisateur_id` pointe vers `utilisateurs` (exclu de l'export).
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

    v_total := v_total + v_n;
    v_insere := v_insere || jsonb_build_object(v_tbl, v_n);
    if v_lu - v_n > 0 then
      v_ignore := v_ignore || jsonb_build_object(v_tbl, v_lu - v_n);
    end if;
  end loop;

  -- Les triggers de recettes sont neutralisés pendant la transaction : la
  -- validation des sous-recettes restaurées est faite ici, explicitement.
  for v_rec in select id, ingredients from public.recettes_libres where client_id = v_client loop
    perform public.suite_aplatir_ingredients(v_client, v_rec.ingredients, array[v_rec.id]);
  end loop;

  delete from public.patisgest_restauration_lock where txid = txid_current();

  -- UNE seule trace récapitulative (aucun flood par ligne restaurée).
  if to_regclass('public.journal_audit') is not null then
    insert into public.journal_audit (
      client_id, acteur_id, acteur_email, action, table_cible, ligne_id, details
    ) values (
      v_client, v_auth, v_email, 'restauration_sauvegarde', 'sauvegarde', null,
      jsonb_build_object('total_insere', v_total, 'insere', v_insere, 'ignore', v_ignore)
    );
  end if;

  return jsonb_build_object('ok', true, 'insere', v_insere, 'ignore', v_ignore);
end;
$function$;
revoke all on function public.patisgest_restaurer_sauvegarde_interne(jsonb) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 8. Version de schéma -> 69
-- ---------------------------------------------------------------------------
insert into public.app_schema_version (id, version) values (1, 69)
on conflict (id) do update
  set version = greatest(public.app_schema_version.version, excluded.version),
      applique_le = now();

-- ===== 70-conformite-fiscale-dz-2027.sql =====
-- =============================================================================
-- Migration 70 : Bouclier de conformité fiscale Algérie 2027 (CTCA Art. 51 bis,
-- LF 2026 / LF 2027, Loi 18-07)
-- ADAPTATION : le guide visait « Migration 69 », mais ce dépôt a déjà livré
-- 69-solidification-integrite-complete.sql (version 69). Cette migration est
-- donc numérotée 70 et porte la version de schéma à 70, sans toucher 01..69.
-- Strictly additive & 100 % replayable.
--   - Zéro `current_date` (`Africa/Algiers` uniquement)
--   - Zéro privilège `PUBLIC` / `anon`
--   - Zéro extension externe requise (`pg_catalog.sha256` natif PostgreSQL)
--   - Préserve 100 % la restauration propriétaire (`patisgest_en_restauration`)
--     et les mises à jour intra-transactionnelles de `vendre_panier*`
-- =============================================================================

do $garde$
begin
  if to_regclass('public.app_schema_version') is null then
    raise exception 'Migration 70 : table app_schema_version absente (migrations 01..69 requises).';
  end if;
  if to_regclass('public.patisgest_restauration_lock') is null then
    raise exception 'Migration 70 : patisgest_restauration_lock absente (migration 69 requise).';
  end if;
end
$garde$;

alter table public.ventes
  add column if not exists timbre_fiscal_da numeric(12,2) not null default 0,
  add column if not exists chaine_seq bigint,
  add column if not exists hash_precedent text,
  add column if not exists hash_courant text,
  add column if not exists scelle_le timestamptz,
  add column if not exists scelle_txid bigint;

alter table public.avoirs
  add column if not exists chaine_seq bigint,
  add column if not exists hash_precedent text,
  add column if not exists hash_courant text,
  add column if not exists scelle_le timestamptz,
  add column if not exists scelle_txid bigint;

alter table public.clotures
  add column if not exists chaine_seq bigint,
  add column if not exists hash_precedent text,
  add column if not exists hash_courant text,
  add column if not exists scelle_le timestamptz,
  add column if not exists scelle_txid bigint;

create index if not exists ventes_client_chaine_seq_idx on public.ventes (client_id, chaine_seq desc);
create index if not exists avoirs_client_chaine_seq_idx on public.avoirs (client_id, chaine_seq desc);
create index if not exists clotures_client_chaine_seq_idx on public.clotures (client_id, chaine_seq desc);

create or replace function public.patisgest_timbre_fiscal_dz(p_montant_especes numeric, p_mode text default 'especes')
returns numeric language plpgsql immutable set search_path = ''
as $fn$
declare
  v_mode text := lower(btrim(coalesce(p_mode, '')));
  v_montant numeric := round(coalesce(p_montant_especes, 0), 2);
  v_taux numeric; v_brut numeric;
begin
  if v_mode not in ('especes', 'espèces', 'cash', 'liquide') then return 0; end if;
  if v_montant < 300 then return 0; end if;
  if v_montant <= 30000 then v_taux := 1; elsif v_montant <= 100000 then v_taux := 1.5; else v_taux := 2; end if;
  v_brut := greatest(5::numeric, ceil((v_montant * v_taux) / 100.0));
  return least(10000::numeric, round(v_brut, 2));
end
$fn$;
revoke all on function public.patisgest_timbre_fiscal_dz(numeric, text) from public, anon, authenticated;
grant execute on function public.patisgest_timbre_fiscal_dz(numeric, text) to authenticated, service_role;

create or replace function public.patisgest_sha256_hex(p_payload text)
returns text language sql immutable set search_path = ''
as $$ select pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(coalesce(p_payload, ''), 'UTF8')), 'hex'); $$;
revoke all on function public.patisgest_sha256_hex(text) from public, anon, authenticated;

create or replace function public.patisgest_part_especes_vente(p_total_ttc numeric, p_mode text, p_vente_a_credit boolean, p_paiements_detail jsonb)
returns numeric language sql immutable set search_path = ''
as $$
  select case
    when coalesce(p_vente_a_credit, false) then 0::numeric
    when jsonb_typeof(p_paiements_detail) = 'array' and jsonb_array_length(p_paiements_detail) > 0 then
      coalesce((select sum(coalesce((p->>'amountDa')::numeric, 0)) from jsonb_array_elements(p_paiements_detail) p
         where lower(coalesce(p->>'mode', '')) in ('especes', 'espèces', 'cash', 'liquide')), 0::numeric)
    when lower(coalesce(p_mode, 'especes')) in ('especes', 'espèces', 'cash', 'liquide') then greatest(0::numeric, coalesce(p_total_ttc, 0::numeric))
    else 0::numeric end;
$$;
revoke all on function public.patisgest_part_especes_vente(numeric, text, boolean, jsonb) from public, anon, authenticated;

create or replace function public.patisgest_hash_vente(p_prev text, p_seq bigint, p_client uuid, p_id uuid, p_site uuid, p_numero text, p_date date, p_total_ht numeric, p_total_ttc numeric, p_mode text, p_credit boolean, p_remise numeric, p_emballage numeric, p_timbre numeric)
returns text language sql immutable set search_path = ''
as $$
  select public.patisgest_sha256_hex('v1|vente|' || coalesce(p_prev, repeat('0', 64)) || '|' || coalesce(p_seq::text, '0') || '|' || coalesce(p_client::text, '') || '|' || coalesce(p_id::text, '') || '|' || coalesce(p_site::text, '') || '|' || coalesce(p_numero, '') || '|' || coalesce(p_date::text, '') || '|' || to_char(round(coalesce(p_total_ht, 0), 2), 'FM999999999990.00') || '|' || to_char(round(coalesce(p_total_ttc, 0), 2), 'FM999999999990.00') || '|' || lower(coalesce(p_mode, 'especes')) || '|' || case when coalesce(p_credit, false) then '1' else '0' end || '|' || to_char(round(coalesce(p_remise, 0), 2), 'FM999999999990.00') || '|' || to_char(round(coalesce(p_emballage, 0), 2), 'FM999999999990.00') || '|' || to_char(round(coalesce(p_timbre, 0), 2), 'FM999999999990.00'));
$$;
revoke all on function public.patisgest_hash_vente(text, bigint, uuid, uuid, uuid, text, date, numeric, numeric, text, boolean, numeric, numeric, numeric) from public, anon, authenticated;

create or replace function public.patisgest_hash_avoir(p_prev text, p_seq bigint, p_client uuid, p_id uuid, p_vente_id uuid, p_site uuid, p_numero text, p_total_ht numeric, p_total_ttc numeric, p_mode text)
returns text language sql immutable set search_path = ''
as $$
  select public.patisgest_sha256_hex('v1|avoir|' || coalesce(p_prev, repeat('0', 64)) || '|' || coalesce(p_seq::text, '0') || '|' || coalesce(p_client::text, '') || '|' || coalesce(p_id::text, '') || '|' || coalesce(p_vente_id::text, '') || '|' || coalesce(p_site::text, '') || '|' || coalesce(p_numero, '') || '|' || to_char(round(coalesce(p_total_ht, 0), 2), 'FM999999999990.00') || '|' || to_char(round(coalesce(p_total_ttc, 0), 2), 'FM999999999990.00') || '|' || lower(coalesce(p_mode, '')));
$$;
revoke all on function public.patisgest_hash_avoir(text, bigint, uuid, uuid, uuid, uuid, text, numeric, numeric, text) from public, anon, authenticated;

create or replace function public.patisgest_hash_cloture(p_prev text, p_seq bigint, p_client uuid, p_id uuid, p_site uuid, p_date date, p_revision int, p_caisse_bilan jsonb)
returns text language sql immutable set search_path = ''
as $$
  select public.patisgest_sha256_hex('v1|cloture|' || coalesce(p_prev, repeat('0', 64)) || '|' || coalesce(p_seq::text, '0') || '|' || coalesce(p_client::text, '') || '|' || coalesce(p_id::text, '') || '|' || coalesce(p_site::text, '') || '|' || coalesce(p_date::text, '') || '|' || coalesce(p_revision::text, '1') || '|' || coalesce(p_caisse_bilan::text, '{}'));
$$;
revoke all on function public.patisgest_hash_cloture(text, bigint, uuid, uuid, uuid, date, int, jsonb) from public, anon, authenticated;

create or replace function public.patisgest_sceller_vente()
returns trigger language plpgsql security definer set search_path = ''
as $fn$
declare v_prev_seq bigint := 0; v_prev_hash text := repeat('0', 64); v_part_especes numeric := 0;
begin
  if tg_op = 'DELETE' then
    if public.patisgest_en_restauration(old.client_id) then return old; end if;
    if auth.uid() is not null then raise exception 'Piece fiscale scellee (CTCA Art. 51 bis) : suppression de vente interdite, creez un avoir.' using errcode = '42501'; end if;
    return old;
  end if;
  if public.patisgest_en_restauration(new.client_id) and new.hash_courant is not null and new.chaine_seq is not null then return new; end if;
  v_part_especes := public.patisgest_part_especes_vente(new.total_ttc, new.mode_paiement, new.vente_a_credit, new.paiements_detail);
  if tg_op = 'INSERT' then
    perform pg_advisory_xact_lock(hashtextextended(new.client_id::text || ':chaine:ventes', 0));
    select v.chaine_seq, v.hash_courant into v_prev_seq, v_prev_hash from public.ventes v where v.client_id = new.client_id and v.chaine_seq is not null order by v.chaine_seq desc limit 1;
    new.chaine_seq := coalesce(v_prev_seq, 0) + 1;
    new.hash_precedent := coalesce(v_prev_hash, repeat('0', 64));
    new.timbre_fiscal_da := public.patisgest_timbre_fiscal_dz(v_part_especes, case when v_part_especes > 0 then 'especes' else coalesce(new.mode_paiement, 'carte') end);
    new.scelle_le := coalesce(new.scelle_le, now());
    new.scelle_txid := txid_current();
    new.hash_courant := public.patisgest_hash_vente(new.hash_precedent, new.chaine_seq, new.client_id, new.id, new.site_id, new.numero, new.date_vente, new.total_ht, new.total_ttc, new.mode_paiement, new.vente_a_credit, new.remise_da, new.emballage_da, new.timbre_fiscal_da);
    return new;
  end if;
  if old.scelle_txid is not null and old.scelle_txid = txid_current() then
    new.chaine_seq := old.chaine_seq; new.hash_precedent := old.hash_precedent; new.scelle_le := old.scelle_le; new.scelle_txid := old.scelle_txid;
    new.timbre_fiscal_da := public.patisgest_timbre_fiscal_dz(v_part_especes, case when v_part_especes > 0 then 'especes' else coalesce(new.mode_paiement, 'carte') end);
    new.hash_courant := public.patisgest_hash_vente(new.hash_precedent, new.chaine_seq, new.client_id, new.id, new.site_id, new.numero, new.date_vente, new.total_ht, new.total_ttc, new.mode_paiement, new.vente_a_credit, new.remise_da, new.emballage_da, new.timbre_fiscal_da);
    return new;
  end if;
  if (new.client_id, new.site_id, new.numero, new.date_vente, new.total_ht, new.total_ttc, new.mode_paiement, new.vente_a_credit, new.remise_da, new.emballage_da, new.timbre_fiscal_da, new.lignes, new.chaine_seq, new.hash_precedent, new.hash_courant) is distinct from (old.client_id, old.site_id, old.numero, old.date_vente, old.total_ht, old.total_ttc, old.mode_paiement, old.vente_a_credit, old.remise_da, old.emballage_da, old.timbre_fiscal_da, old.lignes, old.chaine_seq, old.hash_precedent, old.hash_courant) then
    raise exception 'Piece fiscale scellee (CTCA Art. 51 bis) : modification de vente interdite, creez un avoir.' using errcode = '42501';
  end if;
  return new;
end
$fn$;
revoke all on function public.patisgest_sceller_vente() from public, anon, authenticated;
drop trigger if exists z_patisgest_sceller_vente on public.ventes;
create trigger z_patisgest_sceller_vente before insert or update or delete on public.ventes for each row execute function public.patisgest_sceller_vente();

create or replace function public.patisgest_sceller_avoir()
returns trigger language plpgsql security definer set search_path = ''
as $fn$
declare v_prev_seq bigint := 0; v_prev_hash text := repeat('0', 64);
begin
  if tg_op = 'DELETE' then
    if public.patisgest_en_restauration(old.client_id) then return old; end if;
    if auth.uid() is not null then raise exception 'Piece fiscale scellee (CTCA Art. 51 bis) : suppression d''avoir interdite.' using errcode = '42501'; end if;
    return old;
  end if;
  if public.patisgest_en_restauration(new.client_id) and new.hash_courant is not null and new.chaine_seq is not null then return new; end if;
  if tg_op = 'INSERT' then
    perform pg_advisory_xact_lock(hashtextextended(new.client_id::text || ':chaine:avoirs', 0));
    select a.chaine_seq, a.hash_courant into v_prev_seq, v_prev_hash from public.avoirs a where a.client_id = new.client_id and a.chaine_seq is not null order by a.chaine_seq desc limit 1;
    new.chaine_seq := coalesce(v_prev_seq, 0) + 1;
    new.hash_precedent := coalesce(v_prev_hash, repeat('0', 64));
    new.scelle_le := coalesce(new.scelle_le, now());
    new.scelle_txid := txid_current();
    new.hash_courant := public.patisgest_hash_avoir(new.hash_precedent, new.chaine_seq, new.client_id, new.id, new.vente_id, new.site_id, new.numero, new.total_ht, new.total_ttc, new.mode);
    return new;
  end if;
  if old.scelle_txid is not null and old.scelle_txid = txid_current() then
    new.chaine_seq := old.chaine_seq; new.hash_precedent := old.hash_precedent; new.scelle_le := old.scelle_le; new.scelle_txid := old.scelle_txid;
    new.hash_courant := public.patisgest_hash_avoir(new.hash_precedent, new.chaine_seq, new.client_id, new.id, new.vente_id, new.site_id, new.numero, new.total_ht, new.total_ttc, new.mode);
    return new;
  end if;
  raise exception 'Piece fiscale scellee (CTCA Art. 51 bis) : modification d''avoir interdite.' using errcode = '42501';
end
$fn$;
revoke all on function public.patisgest_sceller_avoir() from public, anon, authenticated;
drop trigger if exists z_patisgest_sceller_avoir on public.avoirs;
create trigger z_patisgest_sceller_avoir before insert or update or delete on public.avoirs for each row execute function public.patisgest_sceller_avoir();

create or replace function public.patisgest_sceller_cloture()
returns trigger language plpgsql security definer set search_path = ''
as $fn$
declare v_prev_seq bigint := 0; v_prev_hash text := repeat('0', 64);
begin
  if tg_op = 'DELETE' then
    if public.patisgest_en_restauration(old.client_id) then return old; end if;
    if auth.uid() is not null then raise exception 'Piece fiscale scellee (CTCA Art. 51 bis) : suppression de cloture interdite.' using errcode = '42501'; end if;
    return old;
  end if;
  if public.patisgest_en_restauration(new.client_id) and new.hash_courant is not null and new.chaine_seq is not null then return new; end if;
  if tg_op = 'INSERT' then
    perform pg_advisory_xact_lock(hashtextextended(new.client_id::text || ':chaine:clotures', 0));
    select c.chaine_seq, c.hash_courant into v_prev_seq, v_prev_hash from public.clotures c where c.client_id = new.client_id and c.chaine_seq is not null order by c.chaine_seq desc limit 1;
    new.chaine_seq := coalesce(v_prev_seq, 0) + 1;
    new.hash_precedent := coalesce(v_prev_hash, repeat('0', 64));
    new.scelle_le := coalesce(new.scelle_le, now());
    new.scelle_txid := txid_current();
    new.hash_courant := public.patisgest_hash_cloture(new.hash_precedent, new.chaine_seq, new.client_id, new.id, new.site_id, new.date_cloture, new.revision, new.caisse_bilan);
    return new;
  end if;
  if old.scelle_txid is not null and old.scelle_txid = txid_current() then
    new.chaine_seq := old.chaine_seq; new.hash_precedent := old.hash_precedent; new.scelle_le := old.scelle_le; new.scelle_txid := old.scelle_txid;
    new.hash_courant := public.patisgest_hash_cloture(new.hash_precedent, new.chaine_seq, new.client_id, new.id, new.site_id, new.date_cloture, new.revision, new.caisse_bilan);
    return new;
  end if;
  raise exception 'Piece fiscale scellee (CTCA Art. 51 bis) : modification de cloture interdite, creez une nouvelle revision.' using errcode = '42501';
end
$fn$;
revoke all on function public.patisgest_sceller_cloture() from public, anon, authenticated;
drop trigger if exists z_patisgest_sceller_cloture on public.clotures;
create trigger z_patisgest_sceller_cloture before insert or update or delete on public.clotures for each row execute function public.patisgest_sceller_cloture();

do $backfill$
declare v_client record; v_row record; v_seq bigint; v_prev text; v_part numeric; v_timbre numeric; v_hash text;
begin
  for v_client in select distinct client_id from public.ventes where hash_courant is null loop
    insert into public.patisgest_restauration_lock (txid, client_id) values (txid_current(), v_client.client_id) on conflict (txid) do update set client_id = excluded.client_id;
    select coalesce(max(chaine_seq), 0) into v_seq from public.ventes where client_id = v_client.client_id and chaine_seq is not null;
    select coalesce(hash_courant, repeat('0', 64)) into v_prev from public.ventes where client_id = v_client.client_id and chaine_seq = v_seq limit 1;
    v_prev := coalesce(v_prev, repeat('0', 64));
    for v_row in select * from public.ventes where client_id = v_client.client_id and hash_courant is null order by created_at asc, id asc loop
      v_seq := v_seq + 1;
      v_part := public.patisgest_part_especes_vente(v_row.total_ttc, v_row.mode_paiement, v_row.vente_a_credit, v_row.paiements_detail);
      v_timbre := public.patisgest_timbre_fiscal_dz(v_part, case when v_part > 0 then 'especes' else coalesce(v_row.mode_paiement, 'carte') end);
      v_hash := public.patisgest_hash_vente(v_prev, v_seq, v_row.client_id, v_row.id, v_row.site_id, v_row.numero, v_row.date_vente, v_row.total_ht, v_row.total_ttc, v_row.mode_paiement, v_row.vente_a_credit, v_row.remise_da, v_row.emballage_da, v_timbre);
      update public.ventes set chaine_seq = v_seq, hash_precedent = v_prev, hash_courant = v_hash, timbre_fiscal_da = v_timbre, scelle_le = coalesce(created_at, now()) where id = v_row.id;
      v_prev := v_hash;
    end loop;
    delete from public.patisgest_restauration_lock where txid = txid_current();
  end loop;
  for v_client in select distinct client_id from public.avoirs where hash_courant is null loop
    insert into public.patisgest_restauration_lock (txid, client_id) values (txid_current(), v_client.client_id) on conflict (txid) do update set client_id = excluded.client_id;
    select coalesce(max(chaine_seq), 0) into v_seq from public.avoirs where client_id = v_client.client_id and chaine_seq is not null;
    select coalesce(hash_courant, repeat('0', 64)) into v_prev from public.avoirs where client_id = v_client.client_id and chaine_seq = v_seq limit 1;
    v_prev := coalesce(v_prev, repeat('0', 64));
    for v_row in select * from public.avoirs where client_id = v_client.client_id and hash_courant is null order by cree_le asc, id asc loop
      v_seq := v_seq + 1;
      v_hash := public.patisgest_hash_avoir(v_prev, v_seq, v_row.client_id, v_row.id, v_row.vente_id, v_row.site_id, v_row.numero, v_row.total_ht, v_row.total_ttc, v_row.mode);
      update public.avoirs set chaine_seq = v_seq, hash_precedent = v_prev, hash_courant = v_hash, scelle_le = coalesce(cree_le, now()) where id = v_row.id;
      v_prev := v_hash;
    end loop;
    delete from public.patisgest_restauration_lock where txid = txid_current();
  end loop;
  for v_client in select distinct client_id from public.clotures where hash_courant is null loop
    insert into public.patisgest_restauration_lock (txid, client_id) values (txid_current(), v_client.client_id) on conflict (txid) do update set client_id = excluded.client_id;
    select coalesce(max(chaine_seq), 0) into v_seq from public.clotures where client_id = v_client.client_id and chaine_seq is not null;
    select coalesce(hash_courant, repeat('0', 64)) into v_prev from public.clotures where client_id = v_client.client_id and chaine_seq = v_seq limit 1;
    v_prev := coalesce(v_prev, repeat('0', 64));
    for v_row in select * from public.clotures where client_id = v_client.client_id and hash_courant is null order by created_at asc, id asc loop
      v_seq := v_seq + 1;
      v_hash := public.patisgest_hash_cloture(v_prev, v_seq, v_row.client_id, v_row.id, v_row.site_id, v_row.date_cloture, v_row.revision, v_row.caisse_bilan);
      update public.clotures set chaine_seq = v_seq, hash_precedent = v_prev, hash_courant = v_hash, scelle_le = coalesce(created_at, now()) where id = v_row.id;
      v_prev := v_hash;
    end loop;
    delete from public.patisgest_restauration_lock where txid = txid_current();
  end loop;
end
$backfill$;

create or replace function public.verifier_chaine_fiscale_dz(p_date_du date default null, p_date_au date default null)
returns jsonb language plpgsql security definer set search_path = ''
as $fn$
declare
  v_auth uuid := auth.uid(); v_client uuid; v_role text; v_row record; v_prev text; v_expected_seq bigint; v_calc text;
  v_ventes_ok int := 0; v_avoirs_ok int := 0; v_clotures_ok int := 0; v_ruptures jsonb := '[]'::jsonb;
  v_ventes_last text := repeat('0', 64); v_avoirs_last text := repeat('0', 64); v_clotures_last text := repeat('0', 64);
  v_timbre_total numeric := 0;
begin
  if v_auth is null then raise exception 'Non authentifie.' using errcode = '42501'; end if;
  select u.client_id, u.role::text into v_client, v_role from public.utilisateurs u where u.auth_user_id = v_auth limit 1;
  if v_client is null then raise exception 'Compte introuvable.' using errcode = '42501'; end if;
  if v_role is distinct from 'proprietaire' then raise exception 'Verification fiscale reservee au proprietaire.' using errcode = '42501'; end if;
  v_prev := repeat('0', 64); v_expected_seq := 1;
  for v_row in select * from public.ventes where client_id = v_client order by chaine_seq asc nulls last, created_at asc, id asc loop
    v_calc := public.patisgest_hash_vente(v_prev, v_row.chaine_seq, v_row.client_id, v_row.id, v_row.site_id, v_row.numero, v_row.date_vente, v_row.total_ht, v_row.total_ttc, v_row.mode_paiement, v_row.vente_a_credit, v_row.remise_da, v_row.emballage_da, v_row.timbre_fiscal_da);
    if v_row.chaine_seq is distinct from v_expected_seq or v_row.hash_precedent is distinct from v_prev or v_row.hash_courant is distinct from v_calc then
      if jsonb_array_length(v_ruptures) < 50 then v_ruptures := v_ruptures || jsonb_build_array(jsonb_build_object('table', 'ventes', 'id', v_row.id, 'numero', v_row.numero, 'seq_attendue', v_expected_seq, 'seq_trouvee', v_row.chaine_seq)); end if;
    else v_ventes_ok := v_ventes_ok + 1; end if;
    if (p_date_du is null or v_row.date_vente >= p_date_du) and (p_date_au is null or v_row.date_vente <= p_date_au) then v_timbre_total := v_timbre_total + coalesce(v_row.timbre_fiscal_da, 0); end if;
    v_prev := coalesce(v_row.hash_courant, v_calc); v_expected_seq := coalesce(v_row.chaine_seq, v_expected_seq) + 1;
  end loop; v_ventes_last := v_prev;
  v_prev := repeat('0', 64); v_expected_seq := 1;
  for v_row in select * from public.avoirs where client_id = v_client order by chaine_seq asc nulls last, cree_le asc, id asc loop
    v_calc := public.patisgest_hash_avoir(v_prev, v_row.chaine_seq, v_row.client_id, v_row.id, v_row.vente_id, v_row.site_id, v_row.numero, v_row.total_ht, v_row.total_ttc, v_row.mode);
    if v_row.chaine_seq is distinct from v_expected_seq or v_row.hash_precedent is distinct from v_prev or v_row.hash_courant is distinct from v_calc then
      if jsonb_array_length(v_ruptures) < 50 then v_ruptures := v_ruptures || jsonb_build_array(jsonb_build_object('table', 'avoirs', 'id', v_row.id, 'numero', v_row.numero, 'seq_attendue', v_expected_seq, 'seq_trouvee', v_row.chaine_seq)); end if;
    else v_avoirs_ok := v_avoirs_ok + 1; end if;
    v_prev := coalesce(v_row.hash_courant, v_calc); v_expected_seq := coalesce(v_row.chaine_seq, v_expected_seq) + 1;
  end loop; v_avoirs_last := v_prev;
  v_prev := repeat('0', 64); v_expected_seq := 1;
  for v_row in select * from public.clotures where client_id = v_client order by chaine_seq asc nulls last, created_at asc, id asc loop
    v_calc := public.patisgest_hash_cloture(v_prev, v_row.chaine_seq, v_row.client_id, v_row.id, v_row.site_id, v_row.date_cloture, v_row.revision, v_row.caisse_bilan);
    if v_row.chaine_seq is distinct from v_expected_seq or v_row.hash_precedent is distinct from v_prev or v_row.hash_courant is distinct from v_calc then
      if jsonb_array_length(v_ruptures) < 50 then v_ruptures := v_ruptures || jsonb_build_array(jsonb_build_object('table', 'clotures', 'id', v_row.id, 'date_cloture', v_row.date_cloture, 'seq_attendue', v_expected_seq, 'seq_trouvee', v_row.chaine_seq)); end if;
    else v_clotures_ok := v_clotures_ok + 1; end if;
    v_prev := coalesce(v_row.hash_courant, v_calc); v_expected_seq := coalesce(v_row.chaine_seq, v_expected_seq) + 1;
  end loop; v_clotures_last := v_prev;
  return jsonb_build_object('ok', jsonb_array_length(v_ruptures) = 0, 'verifie_le', (now() at time zone 'Africa/Algiers'), 'schema_version', 70, 'ventes_verifiees', v_ventes_ok, 'avoirs_verifies', v_avoirs_ok, 'clotures_verifiees', v_clotures_ok, 'timbre_fiscal_periode_da', round(v_timbre_total, 2), 'derniers_hash', jsonb_build_object('ventes', v_ventes_last, 'avoirs', v_avoirs_last, 'clotures', v_clotures_last), 'ruptures_count', jsonb_array_length(v_ruptures), 'ruptures', v_ruptures);
end
$fn$;
revoke all on function public.verifier_chaine_fiscale_dz(date, date) from public, anon, authenticated;
grant execute on function public.verifier_chaine_fiscale_dz(date, date) to authenticated, service_role;

insert into public.app_schema_version (id, version) values (1, 70)
on conflict (id) do update set version = greatest(public.app_schema_version.version, excluded.version), applique_le = now();

-- ===== 71-qodra-flow-roi-audit.sql =====
-- Qodra Flow owner-only cloud persistence (additive migration 71; 70 is reserved).

create table if not exists public.flow_decision_audit(
 client_id uuid not null references public.clients(id) on delete cascade,
 decision_id text not null check(length(btrim(decision_id)) between 1 and 120),
 decision_date date not null default (now() at time zone 'Africa/Algiers')::date,
 source text not null check(source in ('optimizer','bottleneck','stock_f2','rescue_f3','margin_f1')),
 title text not null check(length(btrim(title)) between 1 and 180),
 impact_da numeric(14,2) not null default 0 check(impact_da between 0 and 100000000),
 realized_da numeric(14,2) check(realized_da is null or realized_da between 0 and 100000000),
 status text not null check(status in ('valide','ajuste','ignore')),
 note text check(note is null or length(note)<=240),recorded_at timestamptz not null default now(),updated_at timestamptz not null default now(),
 primary key(client_id,decision_id));
create index if not exists idx_flow_decision_audit_client_date on public.flow_decision_audit(client_id,decision_date desc,recorded_at desc);
alter table public.flow_decision_audit enable row level security;
revoke all on public.flow_decision_audit from public, anon;
grant select, insert, update, delete on public.flow_decision_audit to authenticated;
drop policy if exists flow_decision_audit_owner_all on public.flow_decision_audit;
create policy flow_decision_audit_owner_all on public.flow_decision_audit for all using(client_id=public.patisgest_mon_client() and public.patisgest_mon_role()='proprietaire') with check(client_id=public.patisgest_mon_client() and public.patisgest_mon_role()='proprietaire');
create table if not exists public.flow_strategy_configs(client_id uuid primary key references public.clients(id) on delete cascade,config jsonb not null default '{}'::jsonb,updated_at timestamptz not null default now());
alter table public.flow_strategy_configs enable row level security;
revoke all on public.flow_strategy_configs from public, anon;
grant select, insert, update, delete on public.flow_strategy_configs to authenticated;
drop policy if exists flow_strategy_configs_owner_all on public.flow_strategy_configs;
create policy flow_strategy_configs_owner_all on public.flow_strategy_configs for all using(client_id=public.patisgest_mon_client() and public.patisgest_mon_role()='proprietaire') with check(client_id=public.patisgest_mon_client() and public.patisgest_mon_role()='proprietaire');
insert into public.app_schema_version(id,version) values(1,71) on conflict(id) do update set version=greatest(public.app_schema_version.version,excluded.version),applique_le=now();

-- ===== 72-verite-caisse-et-antivol.sql =====
-- Migration 72 — Sprint 1 : Vérité Comptable Unique & Anti-Vol Caissier (PâtisGest)
--
-- Corrige en une migration idempotente les écarts comptables et failles sécurité
-- identifiés dans audit/ANALYSE-TERRAIN-FLUX-ARGENT-REDTEAM.md :
--   * ML-09 : site_id obligatoire sur enregistrer_reglement_credit (mode espèces rattaché au site actif)
--   * ML-10 : suppression de la double déduction des sorties_tiroir entre suite_cloture_avances et valider_tiroir_jour
--   * ML-12 : proratisation des avoirs sur le net payé après remise + motif 'echange' neutre en trésorerie (0 DA)
--   * ML-13 : fonction SQL canonique unique public.patisgest_synthese_jour_caisse lisant paiements_detail JSONB
--   * ML-15 : inclusion du droit de timbre fiscal LF 2026 dans la synthèse tiroir + retour timbreFiscalDa
--   * RT-01 : vue vendeur_ventes plafonnée aux 3 derniers tickets par boutique pour le rôle vendeur
--   * RT-02 : plafonds configurables sur sorties_tiroir pour vendeur (défaut 2 000 DA/sortie, 5 000 DA/jour, motif >= 3 car.) + alerte patron
--   * RT-03 : plafond configurable sur remise vendeur dans vendre_panier_complet (défaut 0 %) avec déblocage par PIN patron vérifié côté serveur
--   * RT-04 : restriction stricte d'enregistrer_avoir_article / enregistrer_avoir au rôle 'proprietaire' uniquement (42501)
--
-- Règles strictes :
--   - Zéro current_date (toujours (now() at time zone 'Africa/Algiers')::date)
--   - Zéro privilège PUBLIC / anon sur les fonctions SECURITY DEFINER
--   - 100 % idempotent (rejouable sur PostgreSQL/Supabase et PGlite)

-- ---------------------------------------------------------------------------
-- 1. Paramètres anti-vol et timbre fiscal sur public.clients
-- ---------------------------------------------------------------------------
alter table public.clients
  add column if not exists plafond_sortie_vendeur_da numeric(12,2) not null default 2000,
  add column if not exists plafond_sorties_jour_vendeur_da numeric(12,2) not null default 5000,
  add column if not exists plafond_remise_vendeur_pct numeric(5,2) not null default 0,
  add column if not exists pin_patron_hash text,
  add column if not exists encaisser_timbre_fiscal boolean not null default true;

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'clients_plafond_sortie_vendeur_chk') then
    alter table public.clients
      add constraint clients_plafond_sortie_vendeur_chk
      check (plafond_sortie_vendeur_da >= 0 and plafond_sortie_vendeur_da <= 10000000);
  end if;
  if not exists (select 1 from pg_constraint where conname = 'clients_plafond_sorties_jour_chk') then
    alter table public.clients
      add constraint clients_plafond_sorties_jour_chk
      check (plafond_sorties_jour_vendeur_da >= 0 and plafond_sorties_jour_vendeur_da <= 50000000);
  end if;
  if not exists (select 1 from pg_constraint where conname = 'clients_plafond_remise_vendeur_chk') then
    alter table public.clients
      add constraint clients_plafond_remise_vendeur_chk
      check (plafond_remise_vendeur_pct >= 0 and plafond_remise_vendeur_pct <= 100);
  end if;
end $$;

-- Étendre les types d'alertes patron pour journaliser sorties tiroir et remises vendeur (RT-02 / RT-03)
do $$
declare
  v_con record;
begin
  if to_regclass('public.notifications_patron') is not null then
    for v_con in
      select conname
        from pg_constraint
       where conrelid = 'public.notifications_patron'::regclass
         and contype = 'c'
         and (pg_get_constraintdef(oid) ilike '%nouveau_prix_employe%'
              or pg_get_constraintdef(oid) ilike '%recette_libre%')
    loop
      execute format('alter table public.notifications_patron drop constraint if exists %I', v_con.conname);
    end loop;

    alter table public.notifications_patron
      add constraint notifications_patron_type_chk
      check (type in ('nouveau_prix_employe', 'prix_trop_bas', 'sortie_tiroir_vendeur', 'remise_vendeur'));

    alter table public.notifications_patron
      add constraint notifications_patron_cible_type_chk
      check (cible_type in ('recette_libre', 'article', 'cake', 'nouveau_produit', 'sortie_tiroir', 'vente'));
  end if;
end $$;

-- ---------------------------------------------------------------------------
-- 2. Gestion sécurisée du PIN patron (RT-03) — hachage salé SHA-256 natif
-- ---------------------------------------------------------------------------
create or replace function public.patisgest_verifier_pin_patron(
  p_client uuid,
  p_pin text
)
returns boolean
language plpgsql
stable
security definer
set search_path = ''
as $fn$
declare
  v_stored text;
  v_parts text[];
  v_salt text;
  v_expected text;
  v_pin text := btrim(coalesce(p_pin, ''));
begin
  if p_client is null or length(v_pin) < 4 or length(v_pin) > 32 then
    return false;
  end if;
  select c.pin_patron_hash into v_stored from public.clients c where c.id = p_client;
  if v_stored is null or v_stored = '' then
    return false;
  end if;
  v_parts := string_to_array(v_stored, '$');
  if array_length(v_parts, 1) <> 3 or v_parts[1] <> 'sha256' then
    return false;
  end if;
  v_salt := v_parts[2];
  v_expected := public.patisgest_sha256_hex(v_salt || ':' || p_client::text || ':' || v_pin);
  return v_expected = v_parts[3];
end
$fn$;
revoke all on function public.patisgest_verifier_pin_patron(uuid, text) from public, anon, authenticated;

create or replace function public.configurer_securite_caisse(
  p_pin_patron text default null,
  p_plafond_remise_vendeur_pct numeric default null,
  p_plafond_sortie_vendeur_da numeric default null,
  p_plafond_sorties_jour_vendeur_da numeric default null,
  p_encaisser_timbre_fiscal boolean default null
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
  v_pin text := nullif(btrim(coalesce(p_pin_patron, '')), '');
  v_salt text;
  v_hash text;
  v_row record;
begin
  if v_auth is null then raise exception 'Non authentifie.'; end if;
  select u.client_id, u.role::text into v_client, v_role
    from public.utilisateurs u where u.auth_user_id = v_auth limit 1;
  if v_client is null or v_role <> 'proprietaire' then
    raise exception 'Configuration securite caisse reservee au proprietaire.' using errcode = '42501';
  end if;

  if v_pin is not null then
    if length(v_pin) < 4 or length(v_pin) > 32 then
      raise exception 'Le code PIN patron doit contenir entre 4 et 32 caracteres.';
    end if;
    v_salt := replace(gen_random_uuid()::text, '-', '');
    v_hash := 'sha256$' || v_salt || '$' || public.patisgest_sha256_hex(v_salt || ':' || v_client::text || ':' || v_pin);
  end if;

  if p_plafond_remise_vendeur_pct is not null and (p_plafond_remise_vendeur_pct < 0 or p_plafond_remise_vendeur_pct > 100) then
    raise exception 'Plafond remise vendeur invalide (0 a 100 %%).';
  end if;
  if p_plafond_sortie_vendeur_da is not null and (p_plafond_sortie_vendeur_da < 0 or p_plafond_sortie_vendeur_da > 10000000) then
    raise exception 'Plafond sortie vendeur invalide.';
  end if;
  if p_plafond_sorties_jour_vendeur_da is not null and (p_plafond_sorties_jour_vendeur_da < 0 or p_plafond_sorties_jour_vendeur_da > 50000000) then
    raise exception 'Plafond journalier sorties vendeur invalide.';
  end if;

  update public.clients c
     set pin_patron_hash = coalesce(v_hash, c.pin_patron_hash),
         plafond_remise_vendeur_pct = coalesce(round(p_plafond_remise_vendeur_pct, 2), c.plafond_remise_vendeur_pct),
         plafond_sortie_vendeur_da = coalesce(round(p_plafond_sortie_vendeur_da, 2), c.plafond_sortie_vendeur_da),
         plafond_sorties_jour_vendeur_da = coalesce(round(p_plafond_sorties_jour_vendeur_da, 2), c.plafond_sorties_jour_vendeur_da),
         encaisser_timbre_fiscal = coalesce(p_encaisser_timbre_fiscal, c.encaisser_timbre_fiscal)
   where c.id = v_client
   returning c.plafond_remise_vendeur_pct, c.plafond_sortie_vendeur_da, c.plafond_sorties_jour_vendeur_da,
             c.encaisser_timbre_fiscal, (c.pin_patron_hash is not null) as pin_configure
     into v_row;

  return jsonb_build_object(
    'plafond_remise_vendeur_pct', v_row.plafond_remise_vendeur_pct,
    'plafond_sortie_vendeur_da', v_row.plafond_sortie_vendeur_da,
    'plafond_sorties_jour_vendeur_da', v_row.plafond_sorties_jour_vendeur_da,
    'encaisser_timbre_fiscal', v_row.encaisser_timbre_fiscal,
    'pin_configure', v_row.pin_configure
  );
end
$fn$;
revoke all on function public.configurer_securite_caisse(text, numeric, numeric, numeric, boolean) from public, anon, authenticated;
grant execute on function public.configurer_securite_caisse(text, numeric, numeric, numeric, boolean) to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 3. ML-12 & RT-04 : Avoirs — mode 'echange' neutre (0 DA), prorata remise,
--    et blocage SQL strict au rôle 'proprietaire' uniquement
-- ---------------------------------------------------------------------------
do $$
declare
  v_con record;
begin
  for v_con in
    select conname
      from pg_constraint
     where conrelid = 'public.avoirs'::regclass
       and contype = 'c'
       and pg_get_constraintdef(oid) ilike '%remise_en_stock%'
  loop
    execute format('alter table public.avoirs drop constraint if exists %I', v_con.conname);
  end loop;

  alter table public.avoirs
    add constraint avoirs_mode_check
    check (mode in ('remise_en_stock', 'destruction', 'echange'));
end $$;

create or replace function public.enregistrer_avoir_article(
  p_vente_id uuid,
  p_mode text,
  p_motif text,
  p_qte numeric,
  p_article_id uuid default null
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
  v_email text;
  v_vente record;
  v_ligne jsonb;
  v_article record;
  v_article_id uuid;
  v_qte numeric := round(coalesce(p_qte, 0), 4);
  v_qte_vendue numeric;
  v_deja_rendu numeric := 0;
  v_motif text := trim(coalesce(p_motif, ''));
  v_lot_id uuid;
  v_lot_cree boolean := false;
  v_numero text;
  v_avoir_id uuid;
  v_pu_ht numeric;
  v_tva numeric;
  v_ht numeric;
  v_ttc numeric;
  v_prod_gross_ttc numeric := 0;
  v_remise_prod_ttc numeric := 0;
  v_prorata numeric := 1;
  v_ligne_trouvee boolean := false;
  v_matching_count int := 0;
  v_x jsonb;
begin
  if v_auth is null then raise exception 'Non authentifie.'; end if;
  select u.client_id, u.role::text, u.email into v_client, v_role, v_email
    from public.utilisateurs u where u.auth_user_id = v_auth limit 1;
  if v_client is null then raise exception 'Compte introuvable.'; end if;

  -- RT-04 : blocage SQL strict — seul le propriétaire peut émettre un avoir ou un échange
  if v_role <> 'proprietaire' then
    raise exception 'Emission d''avoir reservee au proprietaire.' using errcode = '42501';
  end if;

  if not coalesce((public.patisgest_verifier_acces_equipe()->>'autorise')::boolean, false) then
    raise exception 'Acces equipe suspendu.' using errcode = '42501';
  end if;
  perform public.patisgest_exiger_modules(array['caisse']);

  if p_mode is null or p_mode not in ('remise_en_stock', 'destruction', 'echange') then
    raise exception 'Mode d''avoir invalide (remise_en_stock, destruction ou echange).';
  end if;
  if length(v_motif) < 2 or length(v_motif) > 300 then
    raise exception 'Motif obligatoire (2 a 300 caracteres).';
  end if;
  if v_qte <= 0 or v_qte > 100000000 then raise exception 'Quantite invalide.'; end if;

  select v.id, v.client_id, v.site_id, v.numero, v.lignes, v.total_ht, v.total_ttc, v.remise_da
    into v_vente
    from public.ventes v
   where v.id = p_vente_id
     for update;
  if v_vente.id is null then raise exception 'Vente introuvable.'; end if;
  if v_vente.client_id <> v_client then raise exception 'Vente hors perimetre.'; end if;
  if not public.patisgest_site_autorise(v_vente.site_id) then
    raise exception 'Site non autorise pour ce compte.' using errcode = '42501';
  end if;

  if v_vente.lignes is null or jsonb_typeof(v_vente.lignes) <> 'array'
     or jsonb_array_length(v_vente.lignes) = 0 then
    raise exception 'La vente ne comporte aucune ligne exploitable.';
  end if;

  -- Calcul du prorata de remise sur les produits du ticket (ML-12)
  select coalesce(sum(coalesce((x->>'totalTTC')::numeric, (x->>'ttc')::numeric, 0)), 0)
    into v_prod_gross_ttc
    from jsonb_array_elements(v_vente.lignes) x
   where x ? 'articleId' and coalesce((x->>'qty')::numeric, 0) > 0;

  select coalesce(sum(abs(coalesce((x->>'totalTTC')::numeric, (x->>'ttc')::numeric, 0))), 0)
    into v_remise_prod_ttc
    from jsonb_array_elements(v_vente.lignes) x
   where x->>'type' = 'remise' and coalesce(x->>'nom', '') <> 'Remise emballage';

  if v_remise_prod_ttc <= 0 and coalesce(v_vente.remise_da, 0) > 0 then
    v_remise_prod_ttc := least(coalesce(v_vente.remise_da, 0), v_prod_gross_ttc);
  end if;

  if v_prod_gross_ttc > 0 and v_remise_prod_ttc > 0 then
    v_prorata := greatest(0::numeric, (v_prod_gross_ttc - v_remise_prod_ttc) / v_prod_gross_ttc);
  else
    v_prorata := 1;
  end if;

  if p_article_id is not null then
    for v_x in select value from jsonb_array_elements(v_vente.lignes) loop
      if (v_x->>'articleId')::uuid = p_article_id then
        v_ligne := v_x;
        v_ligne_trouvee := true;
        exit;
      end if;
    end loop;
    if not v_ligne_trouvee then
      raise exception 'Article absent de cette vente.';
    end if;
    v_article_id := p_article_id;
  else
    select count(*) into v_matching_count
      from jsonb_array_elements(v_vente.lignes) x
     where x ? 'articleId';
    if v_matching_count > 1 then
      raise exception 'Vente multi-articles : selectionnez le produit concerne par l''avoir.';
    end if;
    select x into v_ligne
      from jsonb_array_elements(v_vente.lignes) x
     where x ? 'articleId'
     limit 1;
    if v_ligne is null then raise exception 'La vente ne comporte aucune ligne produit exploitable.'; end if;
    v_article_id := (v_ligne->>'articleId')::uuid;
  end if;

  v_qte_vendue := coalesce((v_ligne->>'qty')::numeric, 0);
  if v_article_id is null or v_qte_vendue <= 0 then
    raise exception 'Ligne de vente incomplete.';
  end if;

  select a.id, a.client_id, a.nom, a.pv_ht, a.tva into v_article
    from public.articles a where a.id = v_article_id;
  if v_article.id is null or v_article.client_id <> v_client then
    raise exception 'Article de la vente introuvable.';
  end if;

  select coalesce(sum(av.qte), 0) into v_deja_rendu
    from public.avoirs av
   where av.vente_id = v_vente.id
     and av.article_id = v_article_id;
  if v_deja_rendu + v_qte > v_qte_vendue then
    raise exception 'Quantite superieure au reste de la vente (% deja rendu sur %).', v_deja_rendu, v_qte_vendue;
  end if;

  v_pu_ht := coalesce((v_ligne->>'pu')::numeric, v_article.pv_ht, 0);
  v_tva := coalesce((v_ligne->>'tva')::numeric, v_article.tva, 0);

  if p_mode = 'echange' then
    -- ML-12 : un échange standard produit contre produit est neutre en trésorerie (0 DA)
    v_ht := 0;
    v_ttc := 0;
  elsif v_prorata < 1 then
    -- ML-12 : remboursement proratisé sur le net effectivement payé après remise
    v_ttc := round(v_qte * v_pu_ht * (1 + v_tva / 100) * v_prorata, 2);
    v_ht := round(v_ttc / (1 + v_tva / 100), 2);
    v_pu_ht := round(v_ht / nullif(v_qte, 0), 2);
  else
    v_ht := round(v_qte * v_pu_ht, 2);
    v_ttc := round(v_qte * v_pu_ht * (1 + v_tva / 100), 2);
  end if;

  v_numero := 'AV-' || to_char(current_timestamp, 'YYMMDDHH24MISS') || '-'
              || substr(md5(v_auth::text || clock_timestamp()::text || v_vente.id::text), 1, 6);

  if p_mode = 'remise_en_stock' then
    if jsonb_typeof(v_ligne->'lots') = 'array' and jsonb_array_length(v_ligne->'lots') > 0 then
      v_lot_id := (v_ligne->'lots'->0->>'lotId')::uuid;
    end if;

    if v_lot_id is not null then
      update public.lots l
         set qte_rest = l.qte_rest + v_qte
       where l.id = v_lot_id
         and l.client_id = v_client
         and l.article_id = v_article.id
         and l.site_id = v_vente.site_id;
      if not found then v_lot_id := null; end if;
    end if;

    if v_lot_id is null then
      select l.id into v_lot_id
        from public.lots l
       where l.client_id = v_client
         and l.article_id = v_article.id
         and l.site_id = v_vente.site_id
         and not l.bloque
       order by l.date_reception desc, l.id desc
       limit 1
         for update;
      if v_lot_id is not null then
        update public.lots set qte_rest = qte_rest + v_qte where id = v_lot_id;
      end if;
    end if;

    if v_lot_id is null then
      insert into public.lots (client_id, article_id, site_id, numero, qte_init, qte_rest, pu, date_reception)
      values (v_client, v_article.id, v_vente.site_id, 'RET-' || v_numero, v_qte, v_qte, 0,
              (now() at time zone 'Africa/Algiers')::date)
      returning id into v_lot_id;
      v_lot_cree := true;
    end if;

    insert into public.mouvements (client_id, article_id, lot_id, site_id, type, qte, pu, ref, motif)
    values (v_client, v_article.id, v_lot_id, v_vente.site_id, 'avoir_retour', v_qte, 0,
            v_numero, 'Retour ' || v_vente.numero || ' — ' || v_motif);
  elsif p_mode = 'destruction' then
    insert into public.mouvements (client_id, article_id, lot_id, site_id, type, qte, pu, ref, motif)
    values (v_client, v_article.id, null, v_vente.site_id, 'avoir_destruction', -v_qte, 0,
            v_numero, 'Destruction ' || v_vente.numero || ' — ' || v_motif);
  else
    -- echange : trace sans mouvement de caisse (montant rembourse = 0 DA)
    insert into public.mouvements (client_id, article_id, lot_id, site_id, type, qte, pu, ref, motif)
    values (v_client, v_article.id, null, v_vente.site_id, 'avoir_echange', 0, 0,
            v_numero, 'Echange ' || v_vente.numero || ' — ' || v_motif);
  end if;

  insert into public.avoirs (
    client_id, vente_id, site_id, article_id, lot_id, lot_retour_cree, numero, mode, motif,
    qte, pu_ht, tva_pct, total_ht, total_ttc, acteur_id, acteur_email
  )
  values (
    v_client, v_vente.id, v_vente.site_id, v_article.id, v_lot_id, v_lot_cree, v_numero, p_mode, v_motif,
    v_qte, v_pu_ht, v_tva, v_ht, v_ttc, v_auth, v_email
  )
  returning id into v_avoir_id;

  return jsonb_build_object(
    'avoir_id', v_avoir_id, 'id', v_avoir_id, 'numero', v_numero, 'mode', p_mode, 'qte', v_qte,
    'article', v_article.nom, 'article_id', v_article.id, 'total_ht', v_ht, 'total_ttc', v_ttc,
    'prorata_remise', round(v_prorata, 6), 'lot_id', v_lot_id, 'lot_retour_cree', v_lot_cree
  );
end
$function$;
revoke all on function public.enregistrer_avoir_article(uuid, text, text, numeric, uuid) from public, anon, authenticated;
grant execute on function public.enregistrer_avoir_article(uuid, text, text, numeric, uuid) to authenticated, service_role;

create or replace function public.enregistrer_avoir(
  p_vente_id uuid,
  p_mode text,
  p_motif text,
  p_qte numeric
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
begin
  perform (now() at time zone 'Africa/Algiers')::date;
  return public.enregistrer_avoir_article(p_vente_id, p_mode, p_motif, p_qte, null);
end
$function$;
revoke all on function public.enregistrer_avoir(uuid, text, text, numeric) from public, anon, authenticated;
grant execute on function public.enregistrer_avoir(uuid, text, text, numeric) to authenticated, service_role;

-- Ignorer les échanges (mode = 'echange') dans les avoirs espèces du jour
create or replace function public.patisgest_avoirs_especes_jour(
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
  with par_vente as (
    select
      a.vente_id,
      sum(coalesce(a.total_ttc, 0)) as sum_avoirs,
      public.patisgest_part_especes_vente(v.total_ttc, v.mode_paiement, v.vente_a_credit, v.paiements_detail) as cash_paye
    from public.avoirs a
    join public.ventes v on v.id = a.vente_id and v.client_id = a.client_id
   where a.client_id = p_client
     and (p_site_id is null or a.site_id = p_site_id)
     and a.mode <> 'echange'
     and (a.cree_le at time zone 'Africa/Algiers')::date = p_date
   group by a.vente_id, v.vente_a_credit, v.paiements_detail, v.mode_paiement, v.total_ttc
  )
  select coalesce(sum(least(sum_avoirs, cash_paye)), 0)
    from par_vente
   where cash_paye > 0;
$$;
revoke all on function public.patisgest_avoirs_especes_jour(uuid, uuid, date) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 4. ML-09 : site_id obligatoire sur enregistrer_reglement_credit
-- ---------------------------------------------------------------------------
create or replace function public.enregistrer_reglement_credit(
  p_credit_id uuid,
  p_montant_da numeric,
  p_note text default '',
  p_mode text default 'especes',
  p_site_id uuid default null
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
  v_row public.credits_clients%rowtype;
  v_new_regle numeric;
  v_new_statut text;
  v_entry jsonb;
  v_mode text := lower(btrim(coalesce(p_mode, 'especes')));
  v_site_client uuid;
begin
  if v_auth is null then raise exception 'Non authentifie.'; end if;
  select u.client_id, u.role::text into v_client, v_role
    from public.utilisateurs u where u.auth_user_id = v_auth limit 1;
  if v_client is null then raise exception 'Compte introuvable.'; end if;
  if v_role not in ('proprietaire', 'vendeur') then
    raise exception 'Reglement de credit reserve au comptoir ou au proprietaire.' using errcode = '42501';
  end if;
  if not coalesce((public.patisgest_verifier_acces_equipe()->>'autorise')::boolean, false) then
    raise exception 'Acces equipe suspendu.' using errcode = '42501';
  end if;
  perform public.patisgest_exiger_modules(array['caisse']);

  if p_credit_id is null then raise exception 'Credit obligatoire.'; end if;
  if p_montant_da is null or p_montant_da <= 0 or p_montant_da > 100000000 then
    raise exception 'Montant invalide.';
  end if;
  if v_mode not in ('especes', 'carte', 'mobile', 'cheque_virement') then
    raise exception 'Mode de reglement invalide.';
  end if;

  -- ML-09 : site_id strictement obligatoire pour rattacher l'encaissement au tiroir de la boutique active
  if p_site_id is null then
    raise exception 'Site obligatoire pour enregistrer un reglement de credit.' using errcode = '22023';
  end if;
  select s.client_id into v_site_client from public.sites s where s.id = p_site_id;
  if v_site_client is distinct from v_client then raise exception 'Site hors perimetre.'; end if;
  if not public.patisgest_site_autorise(p_site_id) then
    raise exception 'Site non autorise pour ce compte.' using errcode = '42501';
  end if;

  select * into v_row
    from public.credits_clients
   where id = p_credit_id and client_id = v_client
   for update;

  if not found then raise exception 'Credit introuvable.' using errcode = 'P0001'; end if;
  if v_row.statut <> 'ouvert' then raise exception 'Ce credit est deja solde ou annule.' using errcode = 'P0001'; end if;

  v_new_regle := round((v_row.montant_regle_da + p_montant_da)::numeric, 2);
  if v_new_regle > v_row.montant_total_da then
    raise exception 'Le montant depasse le reste a payer.' using errcode = 'P0001';
  end if;

  v_new_statut := case when v_new_regle >= v_row.montant_total_da then 'solde' else 'ouvert' end;
  v_entry := jsonb_strip_nulls(jsonb_build_object(
    'montant_da', round(p_montant_da::numeric, 2),
    'mode', v_mode,
    'site_id', p_site_id::text,
    'note', left(trim(coalesce(p_note, '')), 200),
    'at', now(),
    'par', v_auth
  ));

  update public.credits_clients
     set montant_regle_da = v_new_regle,
         statut = v_new_statut,
         reglements = reglements || jsonb_build_array(v_entry),
         updated_at = now()
   where id = v_row.id;

  return jsonb_build_object(
    'id', v_row.id,
    'montant_regle_da', v_new_regle,
    'reste_da', round((v_row.montant_total_da - v_new_regle)::numeric, 2),
    'statut', v_new_statut,
    'mode', v_mode,
    'site_id', p_site_id
  );
end
$fn$;
revoke all on function public.enregistrer_reglement_credit(uuid, numeric, text, text, uuid) from public, anon, authenticated;
grant execute on function public.enregistrer_reglement_credit(uuid, numeric, text, text, uuid) to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 5. UNE SEULE SOURCE DE VÉRITÉ : Synthèse journalière canonique (ML-10, ML-13, ML-15)
--    Lit strictement paiements_detail JSONB, sépare especes / carte / mobile /
--    cheque_virement / credit, déduit avoirs et sorties_tiroir UNE SEULE FOIS,
--    et expose timbre_fiscal_da + attendu_tiroir_hors_timbre_da + attendu_tiroir_da.
-- ---------------------------------------------------------------------------
create or replace function public.patisgest_part_mode_vente(
  p_total_ttc numeric,
  p_mode text,
  p_vente_a_credit boolean,
  p_paiements_detail jsonb,
  p_cible text
)
returns numeric
language sql
immutable
set search_path = ''
as $$
  select case
    when p_cible = 'credit' then
      case when coalesce(p_vente_a_credit, false) then greatest(0::numeric, coalesce(p_total_ttc, 0::numeric)) else 0::numeric end
    when coalesce(p_vente_a_credit, false) then 0::numeric
    when jsonb_typeof(p_paiements_detail) = 'array' and jsonb_array_length(p_paiements_detail) > 0 then
      coalesce((
        select sum(coalesce((p->>'amountDa')::numeric, 0))
          from jsonb_array_elements(p_paiements_detail) p
         where lower(coalesce(p->>'mode', '')) = p_cible
            or (p_cible = 'especes' and lower(coalesce(p->>'mode', '')) in ('espèces', 'cash', 'liquide'))
            or (p_cible = 'mobile' and lower(coalesce(p->>'mode', '')) in ('baridimob'))
      ), 0::numeric)
    when (
      lower(coalesce(p_mode, 'especes')) = p_cible
      or (p_cible = 'especes' and lower(coalesce(p_mode, 'especes')) in ('espèces', 'cash', 'liquide'))
      or (p_cible = 'mobile' and lower(coalesce(p_mode, '')) in ('baridimob'))
    ) then greatest(0::numeric, coalesce(p_total_ttc, 0::numeric))
    else 0::numeric
  end;
$$;
revoke all on function public.patisgest_part_mode_vente(numeric, text, boolean, jsonb, text) from public, anon, authenticated;

create or replace function public.patisgest_synthese_jour_caisse(
  p_client uuid,
  p_site_id uuid,
  p_date date,
  p_fond_initial numeric default 0,
  p_inclure_timbre boolean default null
)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $fn$
declare
  v_fond numeric := round(greatest(0::numeric, coalesce(p_fond_initial, 0::numeric)), 2);
  v_inclure_timbre boolean;
  v_ventes_brut numeric := 0;
  v_ventes_especes numeric := 0;
  v_ventes_carte numeric := 0;
  v_ventes_mobile numeric := 0;
  v_ventes_cheque numeric := 0;
  v_ventes_credit numeric := 0;
  v_timbre_fiscal numeric := 0;
  v_tickets int := 0;
  v_avoirs_ttc numeric := 0;
  v_avoirs_especes numeric := 0;
  v_credits_especes numeric := 0;
  v_sorties_marche numeric := 0;
  v_sorties_avances numeric := 0;
  v_sorties_patron numeric := 0;
  v_sorties_total numeric := 0;
  v_avances_sal numeric := 0;
  v_ca_net numeric := 0;
  v_especes_hors_timbre numeric := 0;
  v_especes_attendues numeric := 0;
  v_attendu_tiroir_hors_timbre numeric := 0;
  v_attendu_tiroir numeric := 0;
begin
  if p_inclure_timbre is not null then
    v_inclure_timbre := p_inclure_timbre;
  else
    select coalesce(c.encaisser_timbre_fiscal, true)
      into v_inclure_timbre
      from public.clients c
     where c.id = p_client;
    v_inclure_timbre := coalesce(v_inclure_timbre, true);
  end if;

  select
    count(*)::int,
    coalesce(sum(coalesce(v.total_ttc, 0)), 0),
    coalesce(sum(public.patisgest_part_mode_vente(v.total_ttc, v.mode_paiement, v.vente_a_credit, v.paiements_detail, 'especes')), 0),
    coalesce(sum(public.patisgest_part_mode_vente(v.total_ttc, v.mode_paiement, v.vente_a_credit, v.paiements_detail, 'carte')), 0),
    coalesce(sum(public.patisgest_part_mode_vente(v.total_ttc, v.mode_paiement, v.vente_a_credit, v.paiements_detail, 'mobile')), 0),
    coalesce(sum(public.patisgest_part_mode_vente(v.total_ttc, v.mode_paiement, v.vente_a_credit, v.paiements_detail, 'cheque_virement')), 0),
    coalesce(sum(public.patisgest_part_mode_vente(v.total_ttc, v.mode_paiement, v.vente_a_credit, v.paiements_detail, 'credit')), 0),
    coalesce(sum(coalesce(v.timbre_fiscal_da, 0)), 0)
  into
    v_tickets, v_ventes_brut, v_ventes_especes, v_ventes_carte,
    v_ventes_mobile, v_ventes_cheque, v_ventes_credit, v_timbre_fiscal
  from public.ventes v
  where v.client_id = p_client
    and (p_site_id is null or v.site_id = p_site_id)
    and v.date_vente = p_date;

  select coalesce(sum(coalesce(a.total_ttc, 0)), 0)
    into v_avoirs_ttc
    from public.avoirs a
   where a.client_id = p_client
     and (p_site_id is null or a.site_id = p_site_id)
     and a.mode <> 'echange'
     and (a.cree_le at time zone 'Africa/Algiers')::date = p_date;

  v_avoirs_especes := public.patisgest_avoirs_especes_jour(p_client, p_site_id, p_date);

  select coalesce(sum(coalesce((r->>'montant_da')::numeric, 0)), 0)
    into v_credits_especes
    from public.credits_clients cc
    cross join lateral jsonb_array_elements(
      case when jsonb_typeof(cc.reglements) = 'array' then cc.reglements else '[]'::jsonb end
    ) r
   where cc.client_id = p_client
     and coalesce(r->>'mode', '') = 'especes'
     and (p_site_id is null or r->>'site_id' = p_site_id::text)
     and nullif(r->>'at', '') is not null
     and ((r->>'at')::timestamptz at time zone 'Africa/Algiers')::date = p_date;

  if to_regclass('public.sorties_tiroir') is not null then
    select
      coalesce(sum(case when s.categorie = 'achat_marche' then s.montant_da else 0 end), 0),
      coalesce(sum(case when s.categorie = 'avance_ouvrier' then s.montant_da else 0 end), 0),
      coalesce(sum(case when s.categorie = 'retrait_patron' then s.montant_da else 0 end), 0),
      coalesce(sum(s.montant_da), 0)
    into v_sorties_marche, v_sorties_avances, v_sorties_patron, v_sorties_total
    from public.sorties_tiroir s
    where s.client_id = p_client
      and (p_site_id is null or s.site_id = p_site_id::text)
      and s.date_sortie = p_date;
  end if;

  if to_regclass('public.pointages_avances') is not null then
    select coalesce(sum(pa.avance_da), 0)
      into v_avances_sal
      from public.pointages_avances pa
     where pa.client_id = p_client
       and (p_site_id is null or pa.site_id = p_site_id)
       and pa.date_pointage = p_date
       and pa.pris_au_tiroir;
  end if;

  v_ca_net := round(v_ventes_brut - v_avoirs_ttc, 2);
  v_especes_hors_timbre := round(
    v_ventes_especes - v_avoirs_especes + v_credits_especes - v_sorties_total - v_avances_sal,
    2
  );
  v_especes_attendues := round(
    v_especes_hors_timbre + (case when v_inclure_timbre then v_timbre_fiscal else 0::numeric end),
    2
  );
  v_attendu_tiroir_hors_timbre := round(v_fond + v_especes_hors_timbre, 2);
  v_attendu_tiroir := round(v_fond + v_especes_attendues, 2);

  return jsonb_build_object(
    'date', p_date,
    'site_id', p_site_id,
    'fond_ouverture', v_fond,
    'tickets_count', v_tickets,
    'ventes_brut_ttc_da', round(v_ventes_brut, 2),
    'avoirs_ttc_da', round(v_avoirs_ttc, 2),
    'ca_net_ttc_da', v_ca_net,
    'ventes_especes_da', round(v_ventes_especes, 2),
    'ventes_carte_da', round(v_ventes_carte, 2),
    'ventes_mobile_da', round(v_ventes_mobile, 2),
    'ventes_cheque_virement_da', round(v_ventes_cheque, 2),
    'ventes_credit_da', round(v_ventes_credit, 2),
    'timbre_fiscal_da', round(v_timbre_fiscal, 2),
    'inclure_timbre', v_inclure_timbre,
    'reglements_credits_especes_da', round(v_credits_especes, 2),
    'avoirs_especes_da', round(v_avoirs_especes, 2),
    'sorties_marche_da', round(v_sorties_marche, 2),
    'sorties_avances_da', round(v_sorties_avances, 2),
    'sorties_patron_da', round(v_sorties_patron, 2),
    'sorties_tiroir_da', round(v_sorties_total, 2),
    'avances_salariales_da', round(v_avances_sal, 2),
    'especes_attendues_hors_timbre_da', v_especes_hors_timbre,
    'especes_attendues', v_especes_attendues,
    'attendu_tiroir_hors_timbre_da', v_attendu_tiroir_hors_timbre,
    'attendu_tiroir_da', v_attendu_tiroir
  );
end
$fn$;
revoke all on function public.patisgest_synthese_jour_caisse(uuid, uuid, date, numeric, boolean) from public, anon, authenticated;

-- RPC publique authentifiée : réservée au propriétaire (RT-01 : jamais exposée au vendeur !)
create or replace function public.synthese_jour_caisse(
  p_site_id uuid,
  p_date date default null,
  p_fond_initial numeric default 0,
  p_inclure_timbre boolean default null
)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $fn$
declare
  v_auth uuid := auth.uid();
  v_client uuid;
  v_role text;
  v_site_client uuid;
  v_target_date date := coalesce(p_date, (now() at time zone 'Africa/Algiers')::date);
begin
  if v_auth is null then raise exception 'Non authentifie.'; end if;
  select u.client_id, u.role::text into v_client, v_role
    from public.utilisateurs u where u.auth_user_id = v_auth limit 1;
  if v_client is null or v_role <> 'proprietaire' then
    raise exception 'Synthese journaliere de caisse reservee au proprietaire.' using errcode = '42501';
  end if;
  if p_site_id is not null then
    select s.client_id into v_site_client from public.sites s where s.id = p_site_id;
    if v_site_client is distinct from v_client then
      raise exception 'Site hors perimetre.';
    end if;
  end if;
  return public.patisgest_synthese_jour_caisse(v_client, p_site_id, v_target_date, p_fond_initial, p_inclure_timbre);
end
$fn$;
revoke all on function public.synthese_jour_caisse(uuid, date, numeric, boolean) from public, anon, authenticated;
grant execute on function public.synthese_jour_caisse(uuid, date, numeric, boolean) to authenticated, service_role;

-- Brancher valider_tiroir_jour sur la fonction canonique unique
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
  v_syn jsonb;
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

  perform pg_advisory_xact_lock(
    hashtextextended(v_client::text || ':tiroir:' || p_site_id::text || ':' || p_date::text, 0)
  );

  v_syn := public.patisgest_synthese_jour_caisse(v_client, p_site_id, p_date, p_fond_initial, null);
  v_attendu_effectif := (v_syn->>'especes_attendues')::numeric;

  select coalesce(max(c.revision), 0) into v_existing
    from public.clotures c
   where c.client_id = v_client and c.site_id = p_site_id and c.date_cloture = p_date;
  v_revision := v_existing + 1;

  v_bilan := jsonb_build_object(
    'fond_ouverture', round(p_fond_initial::numeric, 2),
    'ventes_brut_ttc_da', (v_syn->>'ventes_brut_ttc_da')::numeric,
    'avoirs_ttc_da', (v_syn->>'avoirs_ttc_da')::numeric,
    'ca_net_ttc_da', (v_syn->>'ca_net_ttc_da')::numeric,
    'ventes_especes_da', (v_syn->>'ventes_especes_da')::numeric,
    'ventes_carte_da', (v_syn->>'ventes_carte_da')::numeric,
    'ventes_mobile_da', (v_syn->>'ventes_mobile_da')::numeric,
    'ventes_cheque_virement_da', (v_syn->>'ventes_cheque_virement_da')::numeric,
    'ventes_credit_da', (v_syn->>'ventes_credit_da')::numeric,
    'timbre_fiscal_da', (v_syn->>'timbre_fiscal_da')::numeric,
    'avoirs_especes_da', (v_syn->>'avoirs_especes_da')::numeric,
    'remboursements_especes_da', (v_syn->>'avoirs_especes_da')::numeric,
    'reglements_credits_especes_da', (v_syn->>'reglements_credits_especes_da')::numeric,
    'sorties_tiroir_da', (v_syn->>'sorties_tiroir_da')::numeric,
    'especes_attendues_hors_timbre_da', (v_syn->>'especes_attendues_hors_timbre_da')::numeric,
    'especes_attendues', v_attendu_effectif,
    'attendu_tiroir_hors_timbre_da', (v_syn->>'attendu_tiroir_hors_timbre_da')::numeric,
    'attendu_tiroir_da', (v_syn->>'attendu_tiroir_da')::numeric,
    'especes_comptees', round(p_especes_comptees::numeric, 2),
    'ecart', round((p_especes_comptees - (p_fond_initial + v_attendu_effectif))::numeric, 2),
    'note', left(trim(coalesce(p_note, '')), 250),
    'avances_salariales_da', public.avances_tiroir_jour(p_site_id,p_date), 'source', case when v_role = 'vendeur' then 'vendeur_aveugle' else 'cloture_patron' end,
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

-- ML-10 : Brancher suite_cloture_avances sur patisgest_synthese_jour_caisse (ZERO double déduction de sorties_tiroir !)
create or replace function public.suite_cloture_avances()
returns trigger
language plpgsql
security definer
set search_path = ''
as $fn$
declare
  v_fond numeric := 0;
  v_counted numeric := 0;
  v_syn jsonb;
  v_sorties_tiroir numeric := 0;
  v_manual_sorties numeric := 0;
  v_expected numeric := 0;
begin
  if new.caisse_bilan is null then return new; end if;
  if public.patisgest_en_restauration(new.client_id) then
    return new;
  end if;
  perform pg_advisory_xact_lock(
    hashtextextended(new.client_id::text || ':tiroir:' || new.site_id::text || ':' || new.date_cloture::text, 0)
  );

  v_fond := public.suite_num(coalesce(new.caisse_bilan->'fondInitial', new.caisse_bilan->'fond_ouverture', '0'));
  v_syn := public.patisgest_synthese_jour_caisse(new.client_id, new.site_id, new.date_cloture, v_fond, null);
  v_sorties_tiroir := (v_syn->>'sorties_tiroir_da')::numeric;
  -- ML-10 : si sorties_tiroir est présent en base, il fait foi et n'est JAMAIS soustrait une seconde fois.
  -- Fallback uniquement pour une clôture manuelle sans ligne dans sorties_tiroir.
  v_manual_sorties := case
    when v_sorties_tiroir > 0 then 0::numeric
    else public.suite_num(coalesce(new.caisse_bilan->'sortiesEspeces', '0'::jsonb))
  end;
  v_expected := round((v_syn->>'especes_attendues')::numeric - v_manual_sorties, 2);

  new.caisse_bilan := new.caisse_bilan || jsonb_build_object(
    'ventes_brut_ttc_da', (v_syn->>'ventes_brut_ttc_da')::numeric,
    'avoirs_ttc_da', (v_syn->>'avoirs_ttc_da')::numeric,
    'ca_net_ttc_da', (v_syn->>'ca_net_ttc_da')::numeric,
    'ventes_especes_da', (v_syn->>'ventes_especes_da')::numeric,
    'ventes_carte_da', (v_syn->>'ventes_carte_da')::numeric,
    'ventes_mobile_da', (v_syn->>'ventes_mobile_da')::numeric,
    'ventes_cheque_virement_da', (v_syn->>'ventes_cheque_virement_da')::numeric,
    'ventes_credit_da', (v_syn->>'ventes_credit_da')::numeric,
    'timbre_fiscal_da', (v_syn->>'timbre_fiscal_da')::numeric,
    'avances_salariales_da', (v_syn->>'avances_salariales_da')::numeric,
    'sorties_tiroir_da', v_sorties_tiroir,
    'reglements_credits_especes_da', (v_syn->>'reglements_credits_especes_da')::numeric,
    'avoirs_especes_da', (v_syn->>'avoirs_especes_da')::numeric,
    'remboursements_especes_da', (v_syn->>'avoirs_especes_da')::numeric,
    'especes_attendues_hors_timbre_da', round((v_syn->>'especes_attendues_hors_timbre_da')::numeric - v_manual_sorties, 2),
    'attendu_tiroir_hors_timbre_da', round((v_syn->>'attendu_tiroir_hors_timbre_da')::numeric - v_manual_sorties, 2),
    'attendu_tiroir_da', round(v_fond + v_expected, 2)
  );

  if new.caisse_bilan ? 'especesComptees' then
    v_counted := public.suite_num(new.caisse_bilan->'especesComptees');
    new.caisse_bilan := new.caisse_bilan || jsonb_build_object(
      'fond_ouverture', v_fond,
      'sortiesEspeces', case when v_sorties_tiroir > 0 then v_sorties_tiroir else v_manual_sorties end,
      'especes_comptees', v_counted,
      'especes_attendues', v_expected,
      'ecart', round(v_counted - (v_fond + v_expected), 2)
    );
  end if;
  return new;
end
$fn$;
revoke all on function public.suite_cloture_avances() from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 6. RT-01 : Vue vendeur_ventes plafonnée aux 3 derniers tickets par site pour le rôle vendeur
-- ---------------------------------------------------------------------------
create or replace view public.vendeur_ventes with (security_barrier = true) as
  with ranked as (
    select
      v.id, v.client_id, v.site_id, v.numero, v.ticket, v.source,
      v.mode_paiement, v.vente_a_credit, v.date_vente, v.created_at,
      v.total_ttc, v.remise_da, v.emballage_da, v.emballage_libelle, v.paiements_detail,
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
      ), '[]'::jsonb) as lignes,
      row_number() over (partition by v.site_id order by v.created_at desc, v.id desc) as rn
    from public.ventes v
    where v.client_id = public.patisgest_mon_client()
      and public.patisgest_mon_role() in ('vendeur', 'proprietaire')
      and public.patisgest_site_autorise(v.site_id)
      and public.patisgest_module_autorise('caisse')
  )
  select
    id, client_id, site_id, numero, ticket, source,
    mode_paiement, vente_a_credit, date_vente, created_at,
    total_ttc, remise_da, emballage_da, emballage_libelle, paiements_detail,
    lignes
  from ranked
  where public.patisgest_mon_role() = 'proprietaire'
     or rn <= 3;

revoke all on public.vendeur_ventes from public, anon;
grant select on public.vendeur_ventes to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 7. RT-02 : Garde sorties_tiroir — plafonds configurables vendeur, motif obligatoire,
--    et journalisation alerte patron dans notifications_patron
-- ---------------------------------------------------------------------------
create or replace function public.patisgest_guard_sorties_tiroir()
returns trigger
language plpgsql
security definer
set search_path = ''
as $fn$
declare
  v_auth uuid := auth.uid();
  v_client uuid := coalesce(new.client_id, old.client_id);
  v_role text;
  v_auteur_nom text;
  v_today date := (now() at time zone 'Africa/Algiers')::date;
  v_site_txt text;
  v_site_uuid uuid;
  v_date date;
  v_plafond_sortie numeric := 2000;
  v_plafond_jour numeric := 5000;
  v_deja_jour numeric := 0;
  v_motif text;
begin
  if v_client is not null and public.patisgest_en_restauration(v_client) then
    return coalesce(new, old);
  end if;
  if v_auth is null then
    return coalesce(new, old);
  end if;

  select u.role::text, coalesce(nullif(btrim(u.nom), ''), 'Vendeur')
    into v_role, v_auteur_nom
    from public.utilisateurs u
   where u.auth_user_id = v_auth
   limit 1;

  if v_role = 'proprietaire' then
    if tg_op in ('INSERT', 'UPDATE') and nullif(btrim(coalesce(new.site_id, '')), '') is not null then
      if new.site_id !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
         or not exists (select 1 from public.sites s where s.id = new.site_id::uuid and s.client_id = new.client_id) then
        raise exception 'Site non autorise.' using errcode = '42501';
      end if;
    end if;
    return coalesce(new, old);
  end if;

  if v_role <> 'vendeur' then
    raise exception 'Acces refuse sur sorties_tiroir.' using errcode = '42501';
  end if;
  if not coalesce((public.patisgest_verifier_acces_equipe()->>'autorise')::boolean, false) then
    raise exception 'Acces equipe suspendu.' using errcode = '42501';
  end if;

  v_site_txt := case when tg_op = 'DELETE' then old.site_id else new.site_id end;
  v_date := case when tg_op = 'DELETE' then old.date_sortie else new.date_sortie end;

  if v_site_txt is null or v_site_txt !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
    raise exception 'Site non autorise.' using errcode = '42501';
  end if;
  v_site_uuid := v_site_txt::uuid;
  if not public.patisgest_site_autorise(v_site_uuid) then
    raise exception 'Site non autorise.' using errcode = '42501';
  end if;

  if exists (
    select 1 from public.clotures c
     where c.client_id = v_client
       and c.site_id = v_site_uuid
       and c.date_cloture = v_date
  ) then
    raise exception 'Journee deja cloturee : modification des sorties tiroir verrouillee.' using errcode = '42501';
  end if;

  if tg_op in ('INSERT', 'UPDATE') then
    if new.categorie = 'retrait_patron' then
      raise exception 'Categorie retrait_patron reservee au proprietaire.' using errcode = '42501';
    end if;
    if new.date_sortie is distinct from v_today then
      raise exception 'Le vendeur ne peut saisir une sortie que pour la date du jour.' using errcode = '42501';
    end if;

    v_motif := btrim(coalesce(new.libelle, ''));
    if length(v_motif) < 3 then
      raise exception 'Motif obligatoire (3 caracteres minimum) pour toute sortie tiroir.' using errcode = '22023';
    end if;

    select coalesce(c.plafond_sortie_vendeur_da, 2000),
           coalesce(c.plafond_sorties_jour_vendeur_da, 5000)
      into v_plafond_sortie, v_plafond_jour
      from public.clients c
     where c.id = new.client_id;

    if coalesce(new.montant_da, 0) > v_plafond_sortie then
      raise exception 'Sortie tiroir vendeur plafonnee a % DA par operation (demande : % DA). Validation patron requise.',
        v_plafond_sortie, new.montant_da
        using errcode = '42501';
    end if;

    select coalesce(sum(s.montant_da), 0)
      into v_deja_jour
      from public.sorties_tiroir s
     where s.client_id = new.client_id
       and s.site_id = new.site_id
       and s.date_sortie = v_today
       and s.id is distinct from new.id;

    if round(v_deja_jour + coalesce(new.montant_da, 0), 2) > v_plafond_jour then
      raise exception 'Plafond journalier de sorties tiroir vendeur depasse (% DA / % DA max). Validation patron requise.',
        round(v_deja_jour + coalesce(new.montant_da, 0), 2), v_plafond_jour
        using errcode = '42501';
    end if;

    if to_regclass('public.notifications_patron') is not null then
      insert into public.notifications_patron (
        client_id, type, severite, cible_type, cible_id, nom_produit, categorie,
        prix_saisi_da, auteur_id, auteur_nom, message
      ) values (
        new.client_id,
        'sortie_tiroir_vendeur',
        case when coalesce(new.montant_da, 0) >= greatest(1000::numeric, v_plafond_sortie * 0.75) then 'warning' else 'info' end,
        'sortie_tiroir',
        coalesce(new.id, ''),
        left('Sortie tiroir : ' || v_motif, 160),
        coalesce(new.categorie, 'achat_marche'),
        round(coalesce(new.montant_da, 0), 2),
        v_auth,
        v_auteur_nom,
        'Sortie tiroir vendeur (' || coalesce(new.categorie, '') || ') de ' || round(coalesce(new.montant_da, 0), 2)::text || ' DA — Motif : ' || v_motif
      );
    end if;
  end if;
  return coalesce(new, old);
end
$fn$;
revoke all on function public.patisgest_guard_sorties_tiroir() from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 8. RT-03 & ML-15 : vendre_panier_complet — plafond remise vendeur vérifié
--    en SQL avec déblocage par PIN patron + retour timbreFiscalDa
--    Surcharge 11 args (sans default) + wrapper 10 args (compatible 67/68, zéro ambiguïté)
-- ---------------------------------------------------------------------------
drop function if exists public.vendre_panier_complet(uuid, jsonb, text, text, numeric, numeric, text, jsonb, jsonb, text, text);

create or replace function public.vendre_panier_complet(
  p_site_id uuid,
  p_lignes jsonb,
  p_ticket text,
  p_mode_paiement text,
  p_remise_da numeric,
  p_emballage_da numeric,
  p_emballage_libelle text,
  p_paiements_detail jsonb,
  p_credit jsonb,
  p_telephone text,
  p_pin_patron text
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
  v_auteur_nom text;
  v_plafond_remise_pct numeric := 0;
  v_remise_pct_effective numeric := 0;
  v_site_client uuid;
  v_ticket text := trim(coalesce(p_ticket, ''));
  v_mode text := coalesce(nullif(trim(coalesce(p_mode_paiement, '')), ''), 'especes');
  v_remise_da numeric := round(coalesce(p_remise_da, 0), 2);
  v_emballage_da numeric := round(coalesce(p_emballage_da, 0), 2);
  v_emb_label text := nullif(left(btrim(coalesce(p_emballage_libelle, '')), 80), '');
  v_splits jsonb := '[]'::jsonb;
  v_split_sum numeric := 0;
  v_p jsonb;
  v_p_mode text;
  v_p_amt numeric;
  v_existing record;
  v_sale_id uuid;
  v_numero text;
  v_today date := (now() at time zone 'Africa/Algiers')::date;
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
  v_prod_ttc numeric := 0;
  v_net_ht numeric := 0;
  v_net_ttc numeric := 0;
  v_timbre_da numeric := 0;
  v_rem_on_prod numeric := 0;
  v_rem_on_emb numeric := 0;
  v_rem_left numeric := 0;
  v_bucket record;
  v_b_count int := 0;
  v_b_idx int := 0;
  v_b_ttc numeric := 0;
  v_b_ht numeric := 0;
  v_consumed jsonb;
  v_all_lots jsonb := '[]'::jsonb;
  v_lignes_out jsonb := '[]'::jsonb;
  v_manquants jsonb := '[]'::jsonb;
  v_demande jsonb;
  v_stocke jsonb;
  v_is_credit boolean := (p_credit is not null and jsonb_typeof(p_credit) = 'object');
  v_debtor text;
  v_debt_phone text;
  v_debt_account text;
  v_debt public.credits_clients%rowtype;
  v_phone text;
  v_customer uuid;
  v_awarded uuid;
  r record;
begin
  v_client := public.suite_exiger(array['proprietaire', 'vendeur'], array['caisse']);
  select u.role::text, coalesce(nullif(btrim(u.nom), ''), 'Vendeur')
    into v_role, v_auteur_nom
    from public.utilisateurs u
   where u.auth_user_id = v_auth
   limit 1;

  if p_site_id is null then raise exception 'Site obligatoire.'; end if;
  if length(v_ticket) < 1 or length(v_ticket) > 80 then raise exception 'Ticket invalide.'; end if;
  if v_is_credit then
    v_mode := 'cheque_virement';
  elsif v_mode not in ('especes', 'carte', 'mobile', 'cheque_virement') then
    raise exception 'Mode de reglement invalide.';
  end if;
  if v_remise_da < 0 or v_remise_da > 100000000 then raise exception 'Remise invalide.'; end if;
  if v_emballage_da < 0 or v_emballage_da > 100000000 then raise exception 'Montant emballage invalide.'; end if;
  if p_lignes is null or jsonb_typeof(p_lignes) <> 'array'
     or jsonb_array_length(p_lignes) < 1 or jsonb_array_length(p_lignes) > 50 then
    raise exception 'Le panier doit contenir entre 1 et 50 produits.';
  end if;

  if v_is_credit then
    v_debtor := btrim(coalesce(p_credit->>'nomDebiteur', ''));
    v_debt_phone := btrim(coalesce(p_credit->>'telephone', ''));
    v_debt_account := p_credit->>'typeCompte';
    if length(v_debtor) not between 1 and 140 or length(v_debt_phone) > 40
       or v_debt_account is null or v_debt_account not in ('particulier', 'cafe_entreprise') then
      raise exception 'Fiche carnet invalide.';
    end if;
  end if;

  if nullif(btrim(coalesce(p_telephone, '')), '') is not null then
    v_phone := regexp_replace(coalesce(p_telephone, ''), '[^0-9]', '', 'g');
    if v_phone ~ '^0[567][0-9]{8}$' then v_phone := '213' || substr(v_phone, 2); end if;
    if v_phone ~ '^00213' then v_phone := substr(v_phone, 3); end if;
    if v_phone !~ '^213[567][0-9]{8}$' then raise exception 'Telephone mobile algerien invalide.'; end if;
  end if;

  if not v_is_credit and p_paiements_detail is not null
     and jsonb_typeof(p_paiements_detail) = 'array'
     and jsonb_array_length(p_paiements_detail) > 0 then
    if jsonb_array_length(p_paiements_detail) > 6 then raise exception 'Trop de lignes de paiement mixte.'; end if;
    for v_p in select value from jsonb_array_elements(p_paiements_detail) loop
      v_p_mode := v_p->>'mode';
      v_p_amt := round(coalesce((v_p->>'amountDa')::numeric, 0), 2);
      if v_p_mode not in ('especes', 'carte', 'mobile', 'cheque_virement') or v_p_amt <= 0 then
        raise exception 'Detail de paiement mixte invalide.';
      end if;
      v_split_sum := round(v_split_sum + v_p_amt, 2);
      v_splits := v_splits || jsonb_build_array(jsonb_build_object('mode', v_p_mode, 'amountDa', v_p_amt));
    end loop;
  end if;

  select jsonb_agg(jsonb_build_array(d.article_id, d.qte) order by d.article_id)
    into v_demande
    from (
      select (coalesce(x->>'articleId', x->>'article_id'))::uuid as article_id,
             round(sum((x->>'qte')::numeric), 4) as qte
        from jsonb_array_elements(p_lignes) x
       group by (coalesce(x->>'articleId', x->>'article_id'))::uuid
    ) d;

  select v.id, v.numero, v.total_ht, v.total_ttc, v.mode_paiement, v.site_id, v.source,
         v.lignes, v.remise_da, v.emballage_da, v.vente_a_credit, v.paiements_detail, v.timbre_fiscal_da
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
    if v_existing.mode_paiement is distinct from v_mode
       or v_stocke is distinct from v_demande
       or coalesce(v_existing.remise_da, 0) is distinct from v_remise_da
       or coalesce(v_existing.emballage_da, 0) is distinct from v_emballage_da
       or coalesce(v_existing.vente_a_credit, false) is distinct from v_is_credit then
      raise exception 'Ticket deja utilise pour une autre vente.' using errcode = '23505';
    end if;
    if v_phone is not null and exists (
      select 1 from public.crm_ventes cv join public.crm_clients cl on cl.id = cv.crm_id
       where cv.vente_id = v_existing.id and cl.telephone <> v_phone
    ) then
      raise exception 'Ticket deja attribue a un autre client.' using errcode = '23505';
    end if;
    if v_is_credit then
      select * into v_debt from public.credits_clients
       where client_id = v_client and vente_id = v_existing.id
       order by created_at asc limit 1;
      if found and (v_debt.nom_debiteur <> v_debtor or v_debt.telephone <> v_debt_phone or v_debt.type_compte <> v_debt_account) then
        raise exception 'Ticket deja attribue a un autre debiteur.' using errcode = '23505';
      end if;
    end if;
    return jsonb_build_object(
      'sale_id', v_existing.id, 'numero', v_existing.numero, 'duplicate', true, 'missing', 0,
      'totalHT', v_existing.total_ht, 'totalTTC', v_existing.total_ttc,
      'remiseDa', v_existing.remise_da, 'emballageDa', v_existing.emballage_da,
      'timbreFiscalDa', coalesce(v_existing.timbre_fiscal_da, 0),
      'modePaiement', v_existing.mode_paiement, 'lots', '[]'::jsonb, 'creditId', v_debt.id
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
    insert into public.ventes (
      client_id, site_id, numero, ticket, date_vente, source, mode_paiement,
      vente_a_credit, remise_da, emballage_da, emballage_libelle, paiements_detail,
      lignes, manquants, total_ht, total_ttc
    ) values (
      v_client, p_site_id, v_numero, v_ticket, v_today, 'caisse', v_mode,
      v_is_credit, v_remise_da, v_emballage_da, v_emb_label, v_splits,
      '[]'::jsonb, '[]'::jsonb, 0, 0
    )
    returning id into v_sale_id;
  exception when unique_violation then
    select v.id, v.numero, v.total_ht, v.total_ttc, v.mode_paiement, v.site_id, v.source,
           v.lignes, v.remise_da, v.emballage_da, v.vente_a_credit, v.timbre_fiscal_da
      into v_existing
      from public.ventes v
     where v.client_id = v_client and v.ticket = v_ticket
     limit 1;
    if v_existing.id is null then raise; end if;
    if v_existing.site_id is distinct from p_site_id or v_existing.source is distinct from 'caisse' then
      raise exception 'Ticket deja utilise pour une autre vente.' using errcode = '23505';
    end if;
    select jsonb_agg(jsonb_build_array((x->>'articleId')::uuid, (x->>'qty')::numeric)
                     order by (x->>'articleId')::uuid)
      into v_stocke
      from jsonb_array_elements(coalesce(v_existing.lignes, '[]'::jsonb)) x
     where x->>'articleId' is not null;
    if v_existing.mode_paiement is distinct from v_mode
       or v_stocke is distinct from v_demande
       or coalesce(v_existing.remise_da, 0) is distinct from v_remise_da
       or coalesce(v_existing.emballage_da, 0) is distinct from v_emballage_da
       or coalesce(v_existing.vente_a_credit, false) is distinct from v_is_credit then
      raise exception 'Ticket deja utilise pour une autre vente.' using errcode = '23505';
    end if;
    return jsonb_build_object(
      'sale_id', v_existing.id, 'numero', v_existing.numero, 'duplicate', true, 'missing', 0,
      'totalHT', coalesce(v_existing.total_ht, 0), 'totalTTC', coalesce(v_existing.total_ttc, 0),
      'remiseDa', coalesce(v_existing.remise_da, 0), 'emballageDa', coalesce(v_existing.emballage_da, 0),
      'timbreFiscalDa', coalesce(v_existing.timbre_fiscal_da, 0),
      'modePaiement', v_existing.mode_paiement, 'lots', '[]'::jsonb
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
         and (l.dlc is null or l.dlc >= v_today)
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
    v_total_ht := round(v_total_ht + v_line_ht, 2);
    v_total_ttc := round(v_total_ttc + v_line_ttc, 2);
    v_prod_ttc := round(v_prod_ttc + v_line_ttc, 2);

    v_lignes_out := v_lignes_out || jsonb_build_object(
      'articleId', v_art.id, 'code', v_art.code, 'nom', v_art.nom,
      'qty', v_item.qte, 'pu', v_art.pv_ht, 'tva', v_art.tva,
      'totalHT', v_line_ht, 'totalTTC', v_line_ttc,
      'ht', v_line_ht, 'ttc', v_line_ttc,
      'lots', v_consumed, 'missing', v_line_missing
    );
  end loop;

  if v_emballage_da > 0 then
    v_total_ht := round(v_total_ht + v_emballage_da, 2);
    v_total_ttc := round(v_total_ttc + v_emballage_da, 2);
    v_lignes_out := v_lignes_out || jsonb_build_object(
      'type', 'emballage', 'nom', coalesce(v_emb_label, 'Emballage / Boite'),
      'tva', 0, 'totalHT', v_emballage_da, 'totalTTC', v_emballage_da,
      'ht', v_emballage_da, 'ttc', v_emballage_da
    );
  end if;

  if v_remise_da > v_total_ttc then
    raise exception 'Remise superieure au montant du panier.';
  end if;

  -- RT-03 : Contrôle plafond remise vendeur côté PostgreSQL + déblocage PIN patron vérifié côté serveur
  if v_role = 'vendeur' and v_remise_da > 0 then
    select coalesce(c.plafond_remise_vendeur_pct, 0)
      into v_plafond_remise_pct
      from public.clients c
     where c.id = v_client;

    v_remise_pct_effective := case when v_total_ttc > 0 then round((v_remise_da / v_total_ttc) * 100, 2) else 100 end;
    if v_remise_pct_effective > v_plafond_remise_pct then
      if not public.patisgest_verifier_pin_patron(v_client, p_pin_patron) then
        raise exception 'Remise vendeur (% %%) superieure au plafond autorise (% %%). Code PIN patron requis.',
          v_remise_pct_effective, v_plafond_remise_pct
          using errcode = '42501';
      end if;
    end if;

    if to_regclass('public.notifications_patron') is not null then
      insert into public.notifications_patron (
        client_id, type, severite, cible_type, cible_id, nom_produit, categorie,
        prix_saisi_da, auteur_id, auteur_nom, message
      ) values (
        v_client,
        'remise_vendeur',
        case when v_remise_pct_effective > v_plafond_remise_pct then 'warning' else 'info' end,
        'vente',
        v_sale_id::text,
        'Remise caisse ' || v_numero,
        'caisse',
        v_remise_da,
        v_auth,
        v_auteur_nom,
        'Remise vendeur de ' || v_remise_da::text || ' DA (' || v_remise_pct_effective::text || '%) sur ticket ' || v_numero ||
        case when v_remise_pct_effective > v_plafond_remise_pct then ' (validee par PIN patron)' else '' end
      );
    end if;
  end if;

  -- Prorata exact par taux de TVA réel (produits d'abord, puis emballage 0% si surplus)
  v_net_ht := v_total_ht;
  v_net_ttc := v_total_ttc;
  if v_remise_da > 0 then
    v_rem_on_prod := least(v_remise_da, v_prod_ttc);
    v_rem_on_emb := round(v_remise_da - v_rem_on_prod, 2);
    v_rem_left := v_rem_on_prod;

    select count(distinct (x->>'tva')::numeric)
      into v_b_count
      from jsonb_array_elements(v_lignes_out) x
     where x ? 'articleId' and coalesce((x->>'totalTTC')::numeric, 0) > 0;

    v_b_idx := 0;
    for v_bucket in
      select (x->>'tva')::numeric as tva_rate,
             sum((x->>'totalTTC')::numeric) as bucket_ttc
        from jsonb_array_elements(v_lignes_out) x
       where x ? 'articleId' and coalesce((x->>'totalTTC')::numeric, 0) > 0
       group by (x->>'tva')::numeric
       order by (x->>'tva')::numeric desc
    loop
      v_b_idx := v_b_idx + 1;
      if v_b_idx = v_b_count then
        v_b_ttc := round(v_rem_left, 2);
      else
        v_b_ttc := round(v_rem_on_prod * (v_bucket.bucket_ttc / nullif(v_prod_ttc, 0)), 2);
        v_b_ttc := least(v_b_ttc, v_rem_left);
      end if;
      v_rem_left := round(v_rem_left - v_b_ttc, 2);
      if v_b_ttc > 0 then
        v_b_ht := round(v_b_ttc / (1 + v_bucket.tva_rate / 100), 2);
        v_net_ht := round(v_net_ht - v_b_ht, 2);
        v_net_ttc := round(v_net_ttc - v_b_ttc, 2);
        v_lignes_out := v_lignes_out || jsonb_build_object(
          'type', 'remise',
          'nom', case when v_b_count > 1 then 'Remise caisse (TVA ' || v_bucket.tva_rate::text || '%)' else 'Remise caisse' end,
          'tva', v_bucket.tva_rate,
          'totalHT', -v_b_ht, 'totalTTC', -v_b_ttc,
          'ht', -v_b_ht, 'ttc', -v_b_ttc
        );
      end if;
    end loop;

    if v_rem_on_emb > 0 then
      v_net_ht := round(v_net_ht - v_rem_on_emb, 2);
      v_net_ttc := round(v_net_ttc - v_rem_on_emb, 2);
      v_lignes_out := v_lignes_out || jsonb_build_object(
        'type', 'remise', 'nom', 'Remise emballage',
        'tva', 0, 'totalHT', -v_rem_on_emb, 'totalTTC', -v_rem_on_emb,
        'ht', -v_rem_on_emb, 'ttc', -v_rem_on_emb
      );
    end if;
  end if;

  if not v_is_credit and jsonb_array_length(v_splits) > 0 then
    if abs(v_split_sum - v_net_ttc) > 0.05 then
      raise exception 'La somme des paiements mixtes (%) ne correspond pas au net TTC (%).', v_split_sum, v_net_ttc;
    end if;
  end if;

  update public.ventes v
     set lignes = v_lignes_out, manquants = v_manquants,
         total_ht = round(v_net_ht, 2), total_ttc = round(v_net_ttc, 2),
         remise_da = v_remise_da, emballage_da = v_emballage_da,
         emballage_libelle = v_emb_label, paiements_detail = v_splits,
         vente_a_credit = v_is_credit
   where v.id = v_sale_id
   returning coalesce(v.timbre_fiscal_da, 0) into v_timbre_da;

  if v_phone is not null then
    insert into public.crm_clients (client_id, telephone)
    values (v_client, v_phone)
    on conflict (client_id, telephone) do nothing;

    select id into v_customer
      from public.crm_clients
     where client_id = v_client and telephone = v_phone
       for update;

    insert into public.crm_ventes (vente_id, client_id, crm_id, montant_da)
    values (v_sale_id, v_client, v_customer, round(v_net_ttc, 2))
    on conflict (vente_id) do nothing
    returning vente_id into v_awarded;

    if v_awarded is not null then
      update public.crm_clients
         set visites = visites + 1,
             total_depense_da = total_depense_da + round(v_net_ttc, 2),
             points = floor((total_depense_da + round(v_net_ttc, 2)) / 200),
             dernier_achat = v_today, updated_at = now()
       where id = v_customer and client_id = v_client;
    end if;
  end if;

  if v_is_credit then
    insert into public.credits_clients (
      client_id, vente_id, nom_debiteur, telephone, type_compte, montant_total_da, note, cree_par
    ) values (
      v_client, v_sale_id, v_debtor, v_debt_phone, v_debt_account,
      round(v_net_ttc, 2), 'Caisse ' || v_numero, v_auth
    )
    returning * into v_debt;
  end if;

  return jsonb_build_object(
    'sale_id', v_sale_id, 'numero', v_numero, 'duplicate', false, 'missing', v_missing_total,
    'totalHT', round(v_net_ht, 2), 'totalTTC', round(v_net_ttc, 2),
    'remiseDa', v_remise_da, 'emballageDa', v_emballage_da,
    'timbreFiscalDa', coalesce(v_timbre_da, 0),
    'modePaiement', v_mode, 'lines', jsonb_array_length(v_lignes_out),
    'lots', v_all_lots, 'creditId', v_debt.id
  );
end
$function$;
revoke all on function public.vendre_panier_complet(uuid, jsonb, text, text, numeric, numeric, text, jsonb, jsonb, text, text) from public, anon, authenticated;
grant execute on function public.vendre_panier_complet(uuid, jsonb, text, text, numeric, numeric, text, jsonb, jsonb, text, text) to authenticated, service_role;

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
begin
  return public.vendre_panier_complet(
    p_site_id, p_lignes, p_ticket, p_mode_paiement,
    p_remise_da, p_emballage_da, p_emballage_libelle,
    p_paiements_detail, p_credit, p_telephone, null::text
  );
end
$function$;
revoke all on function public.vendre_panier_complet(uuid, jsonb, text, text, numeric, numeric, text, jsonb, jsonb, text) from public, anon, authenticated;
grant execute on function public.vendre_panier_complet(uuid, jsonb, text, text, numeric, numeric, text, jsonb, jsonb, text) to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 9. Bump app_schema_version -> 72
-- ---------------------------------------------------------------------------
insert into public.app_schema_version (id, version) values (1, 72)
on conflict (id) do update
  set version = greatest(public.app_schema_version.version, excluded.version),
      applique_le = now();

-- ===== 73-cakes-labo-stock-couts.sql =====
-- =============================================================================
-- Migration 73 — Sprint 2 : Commandes Gâteaux, Labo Temps Réel, Stock & Coûts OF
--
-- Corrige en une migration idempotente les écarts identifiés dans
-- audit/ANALYSE-TERRAIN-FLUX-ARGENT-REDTEAM.md (Sprint 2 — Pilote mono-site) :
--   * LOT A (ML-17 + Track 2) :
--     - Persistance DB sur public.cakes : frais_livraison_da, caution_presentoir_da,
--       caution_statut, kitchen_stage ; mode_paiement + site_id dans paiements JSONB.
--     - Intégration des encaissements gâteaux (acompte J1, solde J5, remboursement)
--       dans public.patisgest_synthese_jour_caisse (ZÉRO double comptage de l'acompte).
--     - Déduction automatique du lot de produit fini généré par l'OF au passage 'livre'.
--     - Seuil d'acompte 30 % calculé sur le TTC (et non HT) dans evoluer_cake.
--     - Édition contrôlée (editer_cake) autorisée tant que statut NOT IN ('livre','annule')
--       avec trace dans public.journal_audit.
--     - Annulation contrôlée autorisée même si of_id IS NOT NULL (déliaison/annulation OF
--       ou traçage perte, et choix explicite acompte : 'conserve' | 'rembourse').
--     - Retour explicite de code_suivi dans public.patisgest_demander_commande (Vitrine).
--     - Persistance DB de l'avancement labo (enregistrer_etape_cuisine).
--   * LOT B (ML-02, ML-04, ML-06, ML-07, ML-08) :
--     - Précision 6 décimales sur lots.qte_init / qte_rest et mouvements.qte (safran 0,04 g -> 0.00004 kg).
--     - ML-06 : maj_prix_achat_matiere ne réécrit PLUS lots.pu existants (met à jour
--       articles.dernier_pu_achat + historique_prix avec fournisseur_id optionnel).
--     - ML-07 : receptionner_lot hérite du dernier pu > 0 côté serveur pour le rôle 'labo'
--       sans fuite prix, et positionne lots.prix_a_valider = true pour validation patron.
--     - ML-04 : propagation de fournisseur_id dans historique_prix via receptionner_lot,
--       auto_stocker_document et maj_prix_achat_matiere.
--     - ML-08 : terminer_of valorise les manquants au dernier pu > 0, ajoute la main-d'œuvre
--       (mo_min × taux_horaire × (1 + charges_pct)), divise par qte_realisee en clôture finale,
--       et trace un mouvement 'perte' pour (qte_prevue - qte_realisee).
--     - ML-08 : harmonisation clé JSON via_of / deduit_matieres dans produire_lot_du_jour.
--
-- Règles strictes :
--   - Zéro current_date (toujours (now() at time zone 'Africa/Algiers')::date)
--   - Zéro privilège PUBLIC / anon sur les fonctions SECURITY DEFINER
--   - 100 % idempotent (rejouable sur PostgreSQL/Supabase et PGlite)
-- =============================================================================

-- ---------------------------------------------------------------------------
-- 1. Extensions de schéma (cakes, ordres_fabrication, lots, mouvements, articles)
-- ---------------------------------------------------------------------------
alter table public.cakes
  add column if not exists agent_id uuid,
  add column if not exists frais_livraison_da numeric(12,2) not null default 0,
  add column if not exists caution_presentoir_da numeric(12,2) not null default 0,
  add column if not exists caution_statut text not null default 'none',
  add column if not exists kitchen_stage text;

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'cakes_frais_livraison_chk') then
    alter table public.cakes
      add constraint cakes_frais_livraison_chk
      check (frais_livraison_da >= 0 and frais_livraison_da <= 10000000);
  end if;
  if not exists (select 1 from pg_constraint where conname = 'cakes_caution_presentoir_chk') then
    alter table public.cakes
      add constraint cakes_caution_presentoir_chk
      check (caution_presentoir_da >= 0 and caution_presentoir_da <= 10000000);
  end if;
  if not exists (select 1 from pg_constraint where conname = 'cakes_caution_statut_chk') then
    alter table public.cakes
      add constraint cakes_caution_statut_chk
      check (caution_statut in ('none', 'recue', 'rendue'));
  end if;
  if not exists (select 1 from pg_constraint where conname = 'cakes_kitchen_stage_chk') then
    alter table public.cakes
      add constraint cakes_kitchen_stage_chk
      check (kitchen_stage is null or kitchen_stage in ('todo', 'prep', 'baking', 'decor', 'ready'));
  end if;
end $$;

-- Autoriser 'annule' sur ordres_fabrication.statut + suivi perte_qte et kitchen_stage
alter table public.ordres_fabrication
  add column if not exists kitchen_stage text,
  add column if not exists perte_qte numeric(14,6) not null default 0;

do $$
declare
  v_con record;
begin
  for v_con in
    select conname
      from pg_constraint
     where conrelid = 'public.ordres_fabrication'::regclass
       and contype = 'c'
       and pg_get_constraintdef(oid) ilike '%planifie%'
       and pg_get_constraintdef(oid) ilike '%termine%'
  loop
    execute format('alter table public.ordres_fabrication drop constraint if exists %I', v_con.conname);
  end loop;

  alter table public.ordres_fabrication
    add constraint ordres_fabrication_statut_chk
    check (statut in ('planifie', 'encours', 'partiel', 'termine', 'annule'));

  if not exists (select 1 from pg_constraint where conname = 'of_kitchen_stage_chk') then
    alter table public.ordres_fabrication
      add constraint of_kitchen_stage_chk
      check (kitchen_stage is null or kitchen_stage in ('todo', 'prep', 'baking', 'decor', 'ready'));
  end if;
end $$;

-- Précision 6 décimales sur lots/mouvements (ML-02 safran) + prix_a_valider (ML-07) + dernier_pu_achat (ML-06)
alter table public.articles
  add column if not exists dernier_pu_achat numeric(12,4);

alter table public.lots
  add column if not exists prix_a_valider boolean not null default false;

do $$
begin
  -- Dépendances des vues sur lots.qte_init / qte_rest
  drop view if exists public.labo_lots;
  drop view if exists public.vendeur_lots;

  alter table public.lots
    alter column qte_init type numeric(14,6),
    alter column qte_rest type numeric(14,6),
    alter column pu type numeric(12,4);

  alter table public.mouvements
    alter column qte type numeric(14,6),
    alter column pu type numeric(12,4);

  alter table public.historique_prix
    alter column pu type numeric(12,4);
end $$;

-- Recréation à l'identique des vues labo_lots & vendeur_lots (toujours zéro prix exposé)
create or replace view public.labo_lots with (security_barrier = true) as
  select id, client_id, article_id, site_id, fournisseur_id, numero, qte_init, qte_rest,
         dlc, date_reception, ref, congele, bloque, created_at, bloque_motif
    from public.lots
   where client_id = public.patisgest_mon_client()
     and public.patisgest_mon_role() in ('labo', 'proprietaire')
     and public.patisgest_site_autorise(site_id)
     and (
       public.patisgest_module_autorise('stocks')
       or public.patisgest_module_autorise('recettes')
       or public.patisgest_module_autorise('production')
       or public.patisgest_module_autorise('planning')
       or public.patisgest_module_autorise('transferts')
       or public.patisgest_module_autorise('tracabilite')
       or public.patisgest_module_autorise('achats')
       or public.patisgest_module_autorise('cake-design')
       or public.patisgest_module_autorise('qualite')
     );

revoke all on public.labo_lots from public, anon;
grant select on public.labo_lots to authenticated, service_role;

create or replace view public.vendeur_lots with (security_barrier = true) as
  select l.id, l.client_id, l.article_id, l.site_id, l.numero, l.qte_init, l.qte_rest,
         l.dlc, l.date_reception, l.ref, l.congele, l.bloque, l.bloque_motif, l.created_at
    from public.lots l
   where l.client_id = public.patisgest_mon_client()
     and public.patisgest_mon_role() in ('vendeur', 'proprietaire')
     and public.patisgest_site_autorise(l.site_id)
     and (
       public.patisgest_module_autorise('stocks')
       or public.patisgest_module_autorise('caisse')
       or public.patisgest_module_autorise('planning')
       or public.patisgest_module_autorise('qualite')
       or public.patisgest_module_autorise('tracabilite')
     );

revoke all on public.vendeur_lots from public, anon;
grant select on public.vendeur_lots to authenticated, service_role;

-- Ajouter kitchen_stage en fin de liste sur labo_cakes et labo_ordres_fabrication (zéro montant exposé)
create or replace view public.labo_ordres_fabrication with (security_barrier = true) as
  select id, client_id, famille_id, version_id, site_id, numero, qte_prevue, qte_realisee,
         date_prevue, date_lancement, statut, client_ref,
         jsonb_build_object('recette', snapshot->>'recette', 'version', snapshot->>'version', 'devis', snapshot->>'devis') as snapshot,
         created_at, kitchen_stage
    from public.ordres_fabrication
   where client_id = public.patisgest_mon_client()
     and public.patisgest_mon_role() in ('labo', 'proprietaire')
     and public.patisgest_site_autorise(site_id)
     and (public.patisgest_module_autorise('production') or public.patisgest_module_autorise('planning'));

revoke all on public.labo_ordres_fabrication from public, anon;
grant select on public.labo_ordres_fabrication to authenticated, service_role;

create or replace view public.labo_cakes with (security_barrier = true) as
  select id, client_id, numero, client_nom, telephone, date_event, nb_parts, statut,
         cgv, version_id, site_id, qte_fabrication, of_id, created_at, kitchen_stage
    from public.cakes
   where client_id = public.patisgest_mon_client()
     and public.patisgest_mon_role() in ('labo', 'proprietaire')
     and public.patisgest_site_autorise(site_id)
     and (public.patisgest_module_autorise('cake-design') or public.patisgest_module_autorise('planning'));

revoke all on public.labo_cakes from public, anon;
grant select on public.labo_cakes to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 2. Helper interne : dernier prix d'achat unitaire connu > 0 (ML-07 & ML-08)
-- ---------------------------------------------------------------------------
create or replace function public.patisgest_dernier_pu_connu(
  p_client uuid,
  p_article_id uuid,
  p_fournisseur_id uuid default null
)
returns numeric
language plpgsql
stable
security definer
set search_path = ''
as $fn$
declare
  v_pu numeric := null;
begin
  if p_client is null or p_article_id is null then
    return 0;
  end if;

  if p_fournisseur_id is not null then
    select h.pu into v_pu
      from public.historique_prix h
     where h.client_id = p_client
       and h.article_id = p_article_id
       and h.fournisseur_id = p_fournisseur_id
       and h.pu > 0
     order by h.date_prix desc, h.created_at desc
     limit 1;
    if v_pu is not null and v_pu > 0 then
      return v_pu;
    end if;
  end if;

  select h.pu into v_pu
    from public.historique_prix h
   where h.client_id = p_client
     and h.article_id = p_article_id
     and h.pu > 0
   order by h.date_prix desc, h.created_at desc
   limit 1;
  if v_pu is not null and v_pu > 0 then
    return v_pu;
  end if;

  select l.pu into v_pu
    from public.lots l
   where l.client_id = p_client
     and l.article_id = p_article_id
     and l.pu > 0
   order by l.date_reception desc, l.created_at desc
   limit 1;
  if v_pu is not null and v_pu > 0 then
    return v_pu;
  end if;

  select a.dernier_pu_achat into v_pu
    from public.articles a
   where a.client_id = p_client
     and a.id = p_article_id
     and a.dernier_pu_achat > 0
   limit 1;

  return coalesce(v_pu, 0);
end
$fn$;
revoke all on function public.patisgest_dernier_pu_connu(uuid, uuid, uuid) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 3. LOT A — Persistance étape labo en DB (Track 2.4)
-- ---------------------------------------------------------------------------
create or replace function public.enregistrer_etape_cuisine(
  p_target_type text,
  p_target_id uuid,
  p_stage text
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
  v_stage text := lower(btrim(coalesce(p_stage, '')));
  v_type text := lower(btrim(coalesce(p_target_type, '')));
  v_site_id uuid;
begin
  if v_auth is null then raise exception 'Non authentifie.' using errcode = '42501'; end if;
  select u.client_id, u.role::text into v_client, v_role
    from public.utilisateurs u where u.auth_user_id = v_auth limit 1;
  if v_client is null or v_role not in ('proprietaire', 'labo') then
    raise exception 'Avancement labo reserve au proprietaire et au labo.' using errcode = '42501';
  end if;
  if not coalesce((public.patisgest_verifier_acces_equipe()->>'autorise')::boolean, false) then
    raise exception 'Acces equipe suspendu.' using errcode = '42501';
  end if;
  if p_target_id is null then raise exception 'Cible obligatoire.'; end if;
  if v_stage not in ('todo', 'prep', 'baking', 'decor', 'ready') then
    raise exception 'Etape cuisine invalide.';
  end if;

  if v_type = 'cake' then
    select k.site_id into v_site_id
      from public.cakes k
     where k.id = p_target_id and k.client_id = v_client
     for update;
    if not found then raise exception 'Commande gateau introuvable.'; end if;
    if v_site_id is not null and not public.patisgest_site_autorise(v_site_id) then
      raise exception 'Site non autorise.' using errcode = '42501';
    end if;
    update public.cakes set kitchen_stage = v_stage where id = p_target_id;
  elsif v_type = 'of' then
    select o.site_id into v_site_id
      from public.ordres_fabrication o
     where o.id = p_target_id and o.client_id = v_client
     for update;
    if not found then raise exception 'OF introuvable.'; end if;
    if v_site_id is not null and not public.patisgest_site_autorise(v_site_id) then
      raise exception 'Site non autorise.' using errcode = '42501';
    end if;
    update public.ordres_fabrication set kitchen_stage = v_stage where id = p_target_id;
  else
    raise exception 'Type cible invalide (cake ou of).';
  end if;

  return jsonb_build_object('ok', true, 'target_type', v_type, 'target_id', p_target_id, 'stage', v_stage);
end
$fn$;
revoke all on function public.enregistrer_etape_cuisine(text, uuid, text) from public, anon, authenticated;
grant execute on function public.enregistrer_etape_cuisine(text, uuid, text) to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 4. LOT A — Frais de livraison & caution présentoir persistés en DB sur cakes
-- ---------------------------------------------------------------------------
create or replace function public.maj_cake_frais_caution(
  p_id uuid,
  p_frais_livraison_da numeric default null,
  p_caution_presentoir_da numeric default null,
  p_caution_statut text default null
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
  c record;
  v_frais numeric;
  v_caution numeric;
  v_caution_statut text;
begin
  if v_auth is null then raise exception 'Non authentifie.' using errcode = '42501'; end if;
  select u.client_id, u.role::text into v_client, v_role
    from public.utilisateurs u where u.auth_user_id = v_auth limit 1;
  if v_client is null or v_role not in ('proprietaire', 'vendeur') then
    raise exception 'Modification frais/caution reservee au comptoir ou au proprietaire.' using errcode = '42501';
  end if;
  if not coalesce((public.patisgest_verifier_acces_equipe()->>'autorise')::boolean, false) then
    raise exception 'Acces equipe suspendu.' using errcode = '42501';
  end if;
  perform public.patisgest_exiger_modules(array['cake-design']);

  select k.* into c from public.cakes k where k.id = p_id for update;
  if not found or c.client_id <> v_client then raise exception 'Commande introuvable.'; end if;
  if c.statut in ('livre', 'annule') and p_frais_livraison_da is not null and p_frais_livraison_da <> c.frais_livraison_da then
    raise exception 'Impossible de modifier les frais de livraison apres livraison ou annulation.';
  end if;

  v_frais := coalesce(round(p_frais_livraison_da, 2), c.frais_livraison_da);
  v_caution := coalesce(round(p_caution_presentoir_da, 2), c.caution_presentoir_da);
  v_caution_statut := coalesce(nullif(lower(btrim(coalesce(p_caution_statut, ''))), ''), c.caution_statut);

  if v_frais < 0 or v_frais > 10000000 then raise exception 'Frais de livraison invalides.'; end if;
  if v_caution < 0 or v_caution > 10000000 then raise exception 'Caution presentoir invalide.'; end if;
  if v_caution_statut not in ('none', 'recue', 'rendue') then
    raise exception 'Statut de caution invalide.';
  end if;

  update public.cakes
     set frais_livraison_da = v_frais,
         caution_presentoir_da = v_caution,
         caution_statut = v_caution_statut
   where id = p_id;

  return jsonb_build_object(
    'cake_id', p_id,
    'frais_livraison_da', v_frais,
    'caution_presentoir_da', v_caution,
    'caution_statut', v_caution_statut
  );
end
$fn$;
revoke all on function public.maj_cake_frais_caution(uuid, numeric, numeric, text) from public, anon, authenticated;
grant execute on function public.maj_cake_frais_caution(uuid, numeric, numeric, text) to authenticated, service_role;
