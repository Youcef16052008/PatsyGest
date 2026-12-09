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
