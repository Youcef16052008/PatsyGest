-- Brouillon de validation : deux opérations atomiques, sans repli non idempotent.
-- Les références sont conservées dans les données métier existantes, donc dans
-- les sauvegardes de lots et de crédits. Ne pas déployer sans tests PostgreSQL.
drop function if exists public.pati_encaisser_credit(uuid,numeric,uuid);
create or replace function public.pati_encaisser_credit(
  p_credit_id uuid, p_montant_da numeric, p_cle uuid, p_site_id uuid
) returns jsonb language plpgsql security definer set search_path = '' as $fn$
declare
  v_user uuid := auth.uid(); v_client uuid; v_role text;
  v_credit public.credits_clients%rowtype; v_entry jsonb; v_owner uuid;
  v_result jsonb; v_index integer;
begin
  if v_user is null then raise exception 'Session requise.' using errcode = '42501'; end if;
  select u.client_id, u.role::text into v_client, v_role from public.utilisateurs u where u.auth_user_id = v_user limit 1;
  if v_client is null or v_role <> 'proprietaire' then raise exception 'Acces reserve au proprietaire.' using errcode = '42501'; end if;
  if not coalesce((public.patisgest_verifier_acces_equipe()->>'autorise')::boolean, false) then raise exception 'Acces suspendu.' using errcode = '42501'; end if;
  perform public.patisgest_exiger_modules(array['caisse']);
  if p_cle is null or p_credit_id is null or p_site_id is null or p_montant_da is null or p_montant_da <= 0 or p_montant_da > 100000000 or p_montant_da <> round(p_montant_da, 2) then raise exception 'Saisie invalide.'; end if;
  -- La clé sérialise aussi des appels concurrents concernant deux crédits.
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(v_client::text || ':pati:credit:' || p_cle::text, 0));
  select c.id, e.item into v_owner, v_entry from public.credits_clients c
    cross join lateral jsonb_array_elements(c.reglements) e(item)
   where c.client_id = v_client and e.item->>'pati_cle' = p_cle::text limit 1;
  if v_entry is not null then
    if v_owner <> p_credit_id or (v_entry->>'montant_da')::numeric <> p_montant_da or (v_entry->>'site_id') is distinct from p_site_id::text then raise exception 'Cle deja utilisee avec une autre operation.'; end if;
    return (v_entry->'pati_result') || jsonb_build_object('duplicate', true);
  end if;
  select * into v_credit from public.credits_clients where client_id = v_client and id = p_credit_id for update;
  if not found then raise exception 'Credit introuvable.'; end if;
  if not exists (select 1 from public.sites s where s.id = p_site_id and s.client_id = v_client) or not public.patisgest_site_autorise(p_site_id) then raise exception 'Site non autorise.' using errcode = '42501'; end if;
  -- La fonction métier contrôle statut, reste et effectue la mise à jour sous verrou.
  v_result := public.enregistrer_reglement_credit(p_credit_id, p_montant_da, 'PâtiAssistant', 'especes', p_site_id);
  select jsonb_array_length(reglements) - 1 into v_index from public.credits_clients where id = p_credit_id and client_id = v_client;
  update public.credits_clients set reglements = jsonb_set(reglements, array[v_index::text],
    reglements->v_index || jsonb_build_object('pati_cle', p_cle::text, 'pati_result', v_result))
    where id = p_credit_id and client_id = v_client;
  return v_result || jsonb_build_object('duplicate', false);
end $fn$;
revoke all on function public.pati_encaisser_credit(uuid,numeric,uuid,uuid) from public, anon, authenticated;
grant execute on function public.pati_encaisser_credit(uuid,numeric,uuid,uuid) to authenticated;

create or replace function public.pati_receptionner_lot(
  p_article_id uuid, p_site_id uuid, p_qte numeric, p_pu numeric, p_dlc date, p_cle uuid
) returns jsonb language plpgsql security definer set search_path = '' as $fn$
declare
  v_user uuid := auth.uid(); v_client uuid; v_role text;
  v_ref text; v_lot public.lots%rowtype; v_id uuid;
begin
  if v_user is null then raise exception 'Session requise.' using errcode = '42501'; end if;
  select u.client_id, u.role::text into v_client, v_role from public.utilisateurs u where u.auth_user_id = v_user limit 1;
  if v_client is null or v_role <> 'proprietaire' then raise exception 'Acces reserve au proprietaire.' using errcode = '42501'; end if;
  if not coalesce((public.patisgest_verifier_acces_equipe()->>'autorise')::boolean, false) then raise exception 'Acces suspendu.' using errcode = '42501'; end if;
  perform public.patisgest_exiger_modules(array['stocks']);
  if p_cle is null or p_article_id is null or p_site_id is null or p_qte is null or p_qte <= 0 or p_qte >= 100000000 or p_qte <> round(p_qte, 4) or p_pu is null or p_pu < 0 or p_pu > 100000000 or p_pu <> round(p_pu, 2) then raise exception 'Saisie invalide.'; end if;
  if not exists (select 1 from public.articles where id = p_article_id and client_id = v_client and niveau = 'matiere') then raise exception 'Matiere introuvable.'; end if;
  if not exists (select 1 from public.sites where id = p_site_id and client_id = v_client and type = 'laboratoire') or not public.patisgest_site_autorise(p_site_id) then raise exception 'Site non autorise.' using errcode = '42501'; end if;
  v_ref := 'PATI-' || p_cle::text;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(v_client::text || ':pati:reception:' || p_cle::text, 0));
  select * into v_lot from public.lots where client_id = v_client and ref = v_ref and numero = v_ref and not miroir_transfert limit 1;
  if found then
    if v_lot.article_id is distinct from p_article_id or v_lot.site_id is distinct from p_site_id or v_lot.qte_init is distinct from p_qte or v_lot.pu is distinct from p_pu or v_lot.dlc is distinct from p_dlc then raise exception 'Cle deja utilisee avec une autre operation.'; end if;
    return jsonb_build_object('lot_id', v_lot.id, 'duplicate', true);
  end if;
  v_id := public.receptionner_lot(p_article_id, p_site_id, v_ref, p_qte, p_pu, p_dlc, null, v_ref);
  return jsonb_build_object('lot_id', v_id, 'duplicate', false);
end $fn$;
revoke all on function public.pati_receptionner_lot(uuid,uuid,numeric,numeric,date,uuid) from public, anon, authenticated;
grant execute on function public.pati_receptionner_lot(uuid,uuid,numeric,numeric,date,uuid) to authenticated;
