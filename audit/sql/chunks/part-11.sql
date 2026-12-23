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

-- ===== 79-phase1-m1-m2-m3-unification.sql =====
-- ============================================================================
-- Migration 79 : Phase 1 — Unification M1 (POS), M2 (Vérité Caisse & Avoirs),
--                M3 (Sécurité, Anti-Fraude & Isolation Multi-Sites)
-- ============================================================================
-- Objectifs (100 % idempotente, zéro DROP FUNCTION, fuseau Africa/Algiers) :
--   1. M1 : Unifier toutes les RPC de vente vers le pipeline canonique unique
--           `public.vendre_panier_complet` (vendre_panier & vendre_panier_fidelite
--           deviennent de fins wrappers délégataires).
--   2. M2 : Durcir `enregistrer_avoir_article` (garde UUID défensive + plafond
--           cumulatif TTC strict sur `ventes.total_ttc`).
--   3. M2 : Corriger la fuite multi-sites dans `patisgest_synthese_jour_caisse`
--           (les paiements cakes et cautions sans site_id ne sont plus comptés
--           en double sur chaque boutique lorsqu'il existe >= 2 boutiques).
--   4. M3 : Ré-affirmer la révocation de `restaurer_sauvegarde(jsonb)` et
--           aligner `app_schema_version` sur 79.
-- ============================================================================

-- ---------------------------------------------------------------------------
-- 1. M1 : vendre_panier (4 args) -> wrapper délégataire vers vendre_panier_complet
--    Préserve les gardes historiques (`Reserve au comptoir.`, module `caisse`,
--    `search_path = ''`, `SECURITY DEFINER`). `vendre_article` délègue déjà à
--    `vendre_panier`, qui délègue désormais au pipeline unique.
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
  v_mode text := coalesce(nullif(trim(coalesce(p_mode_paiement, '')), ''), 'especes');
begin
  if public.patisgest_mon_role() = 'labo' then
    raise exception 'Reserve au comptoir.' using errcode = '42501';
  end if;
  perform public.patisgest_exiger_modules(array['caisse']);
  return public.vendre_panier_complet(
    p_site_id,
    p_lignes,
    p_ticket,
    v_mode,
    0,
    0,
    null,
    '[]'::jsonb,
    null,
    null,
    null,
    null
  );
end;
$function$;
revoke all on function public.vendre_panier(uuid, jsonb, text, text) from public, anon, authenticated;
grant execute on function public.vendre_panier(uuid, jsonb, text, text) to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 2. M1 : vendre_panier_fidelite -> wrapper délégataire vers vendre_panier_complet
--    Préserve la validation du mobile DZ et l'interdiction de réattribuer un
--    ticket déjà lié à un autre client CRM au rejeu.
-- ---------------------------------------------------------------------------
create or replace function public.vendre_panier_fidelite(
  p_site_id uuid,
  p_lignes jsonb,
  p_ticket text,
  p_mode_paiement text,
  p_telephone text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_client uuid;
  v_phone text;
  v_ticket text := trim(coalesce(p_ticket, ''));
  v_mode text := coalesce(nullif(trim(coalesce(p_mode_paiement, '')), ''), 'especes');
begin
  v_client := public.suite_exiger(array['proprietaire', 'vendeur'], array['caisse']);
  v_phone := regexp_replace(coalesce(p_telephone, ''), '[^0-9]', '', 'g');
  if v_phone ~ '^0[567][0-9]{8}$' then
    v_phone := '213' || substr(v_phone, 2);
  end if;
  if v_phone ~ '^00213' then
    v_phone := substr(v_phone, 3);
  end if;
  if v_phone !~ '^213[567][0-9]{8}$' then
    raise exception 'Telephone mobile algerien invalide';
  end if;

  if v_ticket <> '' and exists (
    select 1
      from public.ventes v
      join public.crm_ventes cv on cv.vente_id = v.id
      join public.crm_clients cl on cl.id = cv.crm_id
     where v.client_id = v_client
       and v.ticket = v_ticket
       and cl.telephone <> v_phone
  ) then
    raise exception 'Ticket deja attribue a un autre client';
  end if;

  return public.vendre_panier_complet(
    p_site_id,
    p_lignes,
    p_ticket,
    v_mode,
    0,
    0,
    null,
    '[]'::jsonb,
    null,
    v_phone,
    null,
    null
  );
end;
$function$;
revoke all on function public.vendre_panier_fidelite(uuid, jsonb, text, text, text) from public, anon, authenticated;
grant execute on function public.vendre_panier_fidelite(uuid, jsonb, text, text, text) to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 3. M2 : enregistrer_avoir_article — verrou FOR UPDATE + garde UUID +
--         plafond cumulatif TTC strict sur la vente encaissée + 0 DA échange.
-- ---------------------------------------------------------------------------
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
  v_existing_avoirs_ttc numeric := 0;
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
  v_x_art text;
begin
  if v_auth is null then raise exception 'Non authentifie.'; end if;
  select u.client_id, u.role::text, u.email into v_client, v_role, v_email
    from public.utilisateurs u where u.auth_user_id = v_auth limit 1;
  if v_client is null then raise exception 'Compte introuvable.'; end if;

  if v_role is distinct from 'proprietaire' then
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
      v_x_art := nullif(btrim(coalesce(v_x->>'articleId', '')), '');
      if v_x_art is not null
         and v_x_art ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
         and v_x_art::uuid = p_article_id then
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
     where nullif(btrim(coalesce(x->>'articleId', '')), '') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$';
    if v_matching_count > 1 then
      raise exception 'Vente multi-articles : selectionnez le produit concerne par l''avoir.';
    end if;
    select x into v_ligne
      from jsonb_array_elements(v_vente.lignes) x
     where nullif(btrim(coalesce(x->>'articleId', '')), '') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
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
    v_ht := 0;
    v_ttc := 0;
  elsif v_prorata < 1 then
    v_ttc := round(v_qte * v_pu_ht * (1 + v_tva / 100) * v_prorata, 2);
    v_ht := round(v_ttc / (1 + v_tva / 100), 2);
    v_pu_ht := round(v_ht / nullif(v_qte, 0), 2);
  else
    v_ht := round(v_qte * v_pu_ht, 2);
    v_ttc := round(v_qte * v_pu_ht * (1 + v_tva / 100), 2);
  end if;

  if p_mode <> 'echange' then
    select coalesce(sum(coalesce(av.total_ttc, 0)), 0)
      into v_existing_avoirs_ttc
      from public.avoirs av
     where av.vente_id = v_vente.id
       and av.mode <> 'echange';
    if round(v_existing_avoirs_ttc + v_ttc, 2) > round(coalesce(v_vente.total_ttc, 0), 2) + 0.01 then
      raise exception 'Cumul des avoirs (% DA) superieur au total encaisse du ticket (% DA).',
        round(v_existing_avoirs_ttc + v_ttc, 2),
        round(coalesce(v_vente.total_ttc, 0), 2);
    end if;
  end if;

  v_numero := 'AV-' || to_char(current_timestamp, 'YYMMDDHH24MISS') || '-'
              || substr(md5(v_auth::text || clock_timestamp()::text || v_vente.id::text), 1, 6);

  if p_mode = 'remise_en_stock' then
    if jsonb_typeof(v_ligne->'lots') = 'array'
       and jsonb_array_length(v_ligne->'lots') > 0
       and nullif(btrim(coalesce(v_ligne->'lots'->0->>'lotId', '')), '') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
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

-- ---------------------------------------------------------------------------
-- 4. M2 : patisgest_synthese_jour_caisse — isolation multi-sites stricte sur
--         les paiements cakes et mouvements de caution sans site_id.
-- ---------------------------------------------------------------------------
create or replace function public.patisgest_synthese_jour_caisse(
  p_client uuid,
  p_site_id uuid,
  p_date date,
  p_fond_initial numeric default 0,
  p_inclure_timbre boolean default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $fn$
declare
  v_fond numeric := greatest(round(coalesce(p_fond_initial, 0), 2), 0);
  v_inclure_timbre boolean := true;
  v_boutique_count int := 0;
  v_tickets int := 0;
  v_ventes_brut numeric := 0;
  v_ventes_especes numeric := 0;
  v_ventes_carte numeric := 0;
  v_ventes_mobile numeric := 0;
  v_ventes_cheque numeric := 0;
  v_ventes_credit numeric := 0;
  v_timbre_fiscal numeric := 0;
  v_avoirs_ttc numeric := 0;
  v_avoirs_especes numeric := 0;
  v_credits_especes numeric := 0;
  v_cakes_acomptes_especes numeric := 0;
  v_cakes_soldes_especes numeric := 0;
  v_cakes_especes numeric := 0;
  v_cakes_carte numeric := 0;
  v_cakes_mobile numeric := 0;
  v_cakes_cheque numeric := 0;
  v_cakes_remb_especes numeric := 0;
  v_cakes_encaissements_ttc numeric := 0;
  v_cautions_enc_especes numeric := 0;
  v_cautions_rest_especes numeric := 0;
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

  select count(*)::int
    into v_boutique_count
    from public.sites s
   where s.client_id = p_client
     and s.type = 'boutique';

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

  -- Isolation multi-sites : un paiement cake sans site_id n'est rattaché qu'en
  -- lecture consolidée (p_site_id is null) ou sur un compte mono-boutique.
  with cake_pays as (
    select
      coalesce((p->>'montant')::numeric, 0) as montant,
      lower(coalesce(p->>'type', 'acompte')) as ptype,
      case
        when lower(coalesce(p->>'mode', 'especes')) in ('especes', 'espèces', 'espece', 'cash', 'liquide', '') then 'especes'
        when lower(coalesce(p->>'mode', '')) in ('mobile', 'baridimob', 'baridi_mob', 'ccp') then 'mobile'
        when lower(coalesce(p->>'mode', '')) in ('carte', 'cb', 'cib', 'edahabia', 'tpe') then 'carte'
        when lower(coalesce(p->>'mode', '')) in ('cheque', 'virement', 'cheque_virement') then 'cheque_virement'
        else 'especes'
      end as pmode,
      coalesce(
        case when coalesce(p->>'site_id', '') ~* '^[0-9a-f-]{36}$' then (p->>'site_id')::uuid else null end,
        k.site_id
      ) as pay_site_id,
      case
        when coalesce(p->>'date_dz', '') ~ '^\d{4}-\d{2}-\d{2}$' then (p->>'date_dz')::date
        when nullif(p->>'at', '') is not null then ((p->>'at')::timestamptz at time zone 'Africa/Algiers')::date
        else null
      end as pay_date
    from public.cakes k
    cross join lateral jsonb_array_elements(
      case when jsonb_typeof(k.paiements) = 'array' then k.paiements else '[]'::jsonb end
    ) p
    where k.client_id = p_client
  )
  select
    coalesce(sum(case when montant > 0 and ptype = 'acompte' and pmode = 'especes' then montant else 0 end), 0),
    coalesce(sum(case when montant > 0 and ptype <> 'acompte' and pmode = 'especes' then montant else 0 end), 0),
    coalesce(sum(case when montant > 0 and pmode = 'especes' then montant else 0 end), 0),
    coalesce(sum(case when montant > 0 and pmode = 'carte' then montant else 0 end), 0),
    coalesce(sum(case when montant > 0 and pmode = 'mobile' then montant else 0 end), 0),
    coalesce(sum(case when montant > 0 and pmode = 'cheque_virement' then montant else 0 end), 0),
    coalesce(sum(case when montant < 0 and pmode = 'especes' then abs(montant) else 0 end), 0),
    coalesce(sum(montant), 0)
  into
    v_cakes_acomptes_especes,
    v_cakes_soldes_especes,
    v_cakes_especes,
    v_cakes_carte,
    v_cakes_mobile,
    v_cakes_cheque,
    v_cakes_remb_especes,
    v_cakes_encaissements_ttc
  from cake_pays
  where pay_date = p_date
    and (
      p_site_id is null
      or pay_site_id = p_site_id
      or (pay_site_id is null and v_boutique_count <= 1)
    );

  -- Isolation multi-sites identique sur les cautions présentoir (NON-CA).
  with caution_mvts as (
    select
      coalesce((m->>'montant')::numeric, 0) as montant,
      lower(coalesce(m->>'type', '')) as mtype,
      lower(coalesce(m->>'mode', 'especes')) as mmode,
      coalesce(
        case when coalesce(m->>'site_id', '') ~* '^[0-9a-f-]{36}$' then (m->>'site_id')::uuid else null end,
        k.site_id
      ) as m_site_id,
      case
        when coalesce(m->>'date_dz', '') ~ '^\d{4}-\d{2}-\d{2}$' then (m->>'date_dz')::date
        when nullif(m->>'at', '') is not null then ((m->>'at')::timestamptz at time zone 'Africa/Algiers')::date
        else null
      end as m_date
    from public.cakes k
    cross join lateral jsonb_array_elements(
      case when jsonb_typeof(k.caution_mouvements) = 'array' then k.caution_mouvements else '[]'::jsonb end
    ) m
    where k.client_id = p_client
  )
  select
    coalesce(sum(case when mtype = 'encaissement' and mmode in ('especes', 'espèces', 'espece', 'cash', '') then montant else 0 end), 0),
    coalesce(sum(case when mtype = 'restitution' and mmode in ('especes', 'espèces', 'espece', 'cash', '') then montant else 0 end), 0)
  into v_cautions_enc_especes, v_cautions_rest_especes
  from caution_mvts
  where m_date = p_date
    and (
      p_site_id is null
      or m_site_id = p_site_id
      or (m_site_id is null and v_boutique_count <= 1)
    );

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

  v_ca_net := round(v_ventes_brut - v_avoirs_ttc + v_cakes_encaissements_ttc, 2);
  v_especes_hors_timbre := round(
    v_ventes_especes
    - v_avoirs_especes
    + v_credits_especes
    + v_cakes_especes
    - v_cakes_remb_especes
    + v_cautions_enc_especes
    - v_cautions_rest_especes
    - v_sorties_total
    - v_avances_sal,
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
    'ca_brut_ttc_da', round(v_ventes_brut, 2),
    'avoirs_ttc_da', round(v_avoirs_ttc, 2),
    'cakes_acomptes_especes_da', round(v_cakes_acomptes_especes, 2),
    'cakes_soldes_especes_da', round(v_cakes_soldes_especes, 2),
    'cakes_encaissements_especes_da', round(v_cakes_especes, 2),
    'cakes_encaissements_carte_da', round(v_cakes_carte, 2),
    'cakes_encaissements_mobile_da', round(v_cakes_mobile, 2),
    'cakes_encaissements_cheque_da', round(v_cakes_cheque, 2),
    'cakes_remboursements_especes_da', round(v_cakes_remb_especes, 2),
    'cakes_encaissements_ttc_da', round(v_cakes_encaissements_ttc, 2),
    'cautions_encaissees_especes_da', round(v_cautions_enc_especes, 2),
    'cautions_restituees_especes_da', round(v_cautions_rest_especes, 2),
    'cautions_net_especes_da', round(v_cautions_enc_especes - v_cautions_rest_especes, 2),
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

-- ---------------------------------------------------------------------------
-- 5. M3 : Ré-affirmation de la révocation restauration JSON directe
-- ---------------------------------------------------------------------------
do $$
begin
  if to_regprocedure('public.restaurer_sauvegarde(jsonb)') is not null then
    revoke execute on function public.restaurer_sauvegarde(jsonb) from public, anon, authenticated;
    grant execute on function public.restaurer_sauvegarde(jsonb) to service_role;
  end if;
end $$;

-- ---------------------------------------------------------------------------
-- 6. Version de schéma applicative
-- ---------------------------------------------------------------------------
insert into public.app_schema_version (id, version)
values (1, 79)
on conflict (id) do update
  set version = greatest(public.app_schema_version.version, excluded.version),
      applique_le = now();

-- ===== 80-phase2-m4-m5-m6-m7-unification.sql =====
-- =============================================================================
-- Migration 79 — PHASE 2 : UNIFICATION & DURCISSEMENT MATHÉMATIQUE AMONT
-- (M4 Achats/Unités · M5 Stock FEFO/CUMP · M6 Recettes/Coûts · M7 Production/OF)
--
-- Idempotente : peut être rejouée sans erreur sur une base déjà en v79.
-- Préserve strictement :
--   - la confidentialité du rôle `labo` (0 prix/coût/marge exposés),
--   - la conservation historique de `lots.pu` lors de `maj_prix_achat_matiere`,
--   - la RLS et l'ensemble des triggers SHA-256 existants.
-- =============================================================================

-- ---------------------------------------------------------------------------
-- 1. M4 — Noyau SQL unique de conversion d'unités (mg/g/kg, ml/cl/L, u/pce/pcs)
--    Rejette explicitement toute dimension incompatible (ex. kg <-> L, g <-> u).
-- ---------------------------------------------------------------------------
create or replace function public.suite_conversion_unite(
  p_de text,
  p_vers text
)
returns numeric
language plpgsql
immutable
set search_path = ''
as $fn$
declare
  v_a text := lower(btrim(coalesce(p_de, '')));
  v_b text := lower(btrim(coalesce(p_vers, '')));
  v_ga text;
  v_gb text;
  v_fa numeric;
  v_fb numeric;
begin
  v_a := case
    when v_a in ('mg','milligramme','milligrammes') then 'mg'
    when v_a in ('g','gr','gramme','grammes') then 'g'
    when v_a in ('kg','kilo','kilos','kilogramme','kilogrammes') then 'kg'
    when v_a in ('ml','millilitre','millilitres') then 'ml'
    when v_a in ('cl','centilitre','centilitres') then 'cl'
    when v_a in ('l','lt','litre','litres') then 'l'
    when v_a in ('u','pce','pcs','pc','piece','pieces','pièce','pièces','part','parts','unite','unites','unité','unités') then 'pcs'
    else v_a
  end;
  v_b := case
    when v_b in ('mg','milligramme','milligrammes') then 'mg'
    when v_b in ('g','gr','gramme','grammes') then 'g'
    when v_b in ('kg','kilo','kilos','kilogramme','kilogrammes') then 'kg'
    when v_b in ('ml','millilitre','millilitres') then 'ml'
    when v_b in ('cl','centilitre','centilitres') then 'cl'
    when v_b in ('l','lt','litre','litres') then 'l'
    when v_b in ('u','pce','pcs','pc','piece','pieces','pièce','pièces','part','parts','unite','unites','unité','unités') then 'pcs'
    else v_b
  end;

  v_ga := case when v_a in ('mg','g','kg') then 'm' when v_a in ('ml','cl','l') then 'v' when v_a = 'pcs' then 'c' end;
  v_gb := case when v_b in ('mg','g','kg') then 'm' when v_b in ('ml','cl','l') then 'v' when v_b = 'pcs' then 'c' end;

  if v_ga is null or v_gb is null or v_ga <> v_gb then
    raise exception 'Unites de sous-recette incompatibles (% -> %)', p_de, p_vers using errcode = 'P0001';
  end if;

  v_fa := case v_a
    when 'mg' then 0.001::numeric
    when 'g'  then 1::numeric
    when 'kg' then 1000::numeric
    when 'ml' then 1::numeric
    when 'cl' then 10::numeric
    when 'l'  then 1000::numeric
    else 1::numeric
  end;
  v_fb := case v_b
    when 'mg' then 0.001::numeric
    when 'g'  then 1::numeric
    when 'kg' then 1000::numeric
    when 'ml' then 1::numeric
    when 'cl' then 10::numeric
    when 'l'  then 1000::numeric
    else 1::numeric
  end;

  return round((v_fa / v_fb)::numeric, 6)::numeric(14,6);
end
$fn$;
revoke all on function public.suite_conversion_unite(text, text) from public, anon, authenticated;

-- Interne uniquement (aucun grant aux clients) : aligné sur units-dz.ts
-- Priorité :
--   1. Conversion métrique/volume/pièce canonique si même dimension physique.
--   2. Table personnalisée public.conversions (directe puis inverse).
--   3. NULL si incompatible ou inconnue (jamais de repli silencieux).
create or replace function public.patisgest_convertir(
  p_client uuid,
  p_qte numeric,
  p_from text,
  p_to text
)
returns numeric
language plpgsql
stable
security definer
set search_path = ''
as $fn$
declare
  v_a text := lower(btrim(coalesce(p_from, '')));
  v_b text := lower(btrim(coalesce(p_to, '')));
  v_ga text;
  v_gb text;
  v_fa numeric;
  v_fb numeric;
  v_f numeric;
begin
  if p_qte is null then return null; end if;

  v_a := case
    when v_a in ('mg','milligramme','milligrammes') then 'mg'
    when v_a in ('g','gr','gramme','grammes') then 'g'
    when v_a in ('kg','kilo','kilos','kilogramme','kilogrammes') then 'kg'
    when v_a in ('ml','millilitre','millilitres') then 'ml'
    when v_a in ('cl','centilitre','centilitres') then 'cl'
    when v_a in ('l','lt','litre','litres') then 'l'
    when v_a in ('u','pce','pcs','pc','piece','pieces','pièce','pièces','part','parts','unite','unites','unité','unités') then 'pcs'
    else v_a
  end;
  v_b := case
    when v_b in ('mg','milligramme','milligrammes') then 'mg'
    when v_b in ('g','gr','gramme','grammes') then 'g'
    when v_b in ('kg','kilo','kilos','kilogramme','kilogrammes') then 'kg'
    when v_b in ('ml','millilitre','millilitres') then 'ml'
    when v_b in ('cl','centilitre','centilitres') then 'cl'
    when v_b in ('l','lt','litre','litres') then 'l'
    when v_b in ('u','pce','pcs','pc','piece','pieces','pièce','pièces','part','parts','unite','unites','unité','unités') then 'pcs'
    else v_b
  end;

  if v_a = v_b and v_a <> '' then
    return round(p_qte::numeric, 6);
  end if;

  v_ga := case when v_a in ('mg','g','kg') then 'm' when v_a in ('ml','cl','l') then 'v' when v_a = 'pcs' then 'c' end;
  v_gb := case when v_b in ('mg','g','kg') then 'm' when v_b in ('ml','cl','l') then 'v' when v_b = 'pcs' then 'c' end;

  if v_ga is not null and v_gb is not null and v_ga = v_gb then
    v_fa := case v_a
      when 'mg' then 0.001::numeric
      when 'g'  then 1::numeric
      when 'kg' then 1000::numeric
      when 'ml' then 1::numeric
      when 'cl' then 10::numeric
      when 'l'  then 1000::numeric
      else 1::numeric
    end;
    v_fb := case v_b
      when 'mg' then 0.001::numeric
      when 'g'  then 1::numeric
      when 'kg' then 1000::numeric
      when 'ml' then 1::numeric
      when 'cl' then 10::numeric
      when 'l'  then 1000::numeric
      else 1::numeric
    end;
    return round((p_qte * v_fa / v_fb)::numeric, 6);
  end if;

  -- Table personnalisée explicite (ex. densité ou colisage spécifique client)
  select c.facteur into v_f
    from public.conversions c
   where c.client_id = p_client
     and c.unite_from = p_from
     and c.unite_to = p_to
     and c.facteur > 0
   limit 1;
  if v_f is not null then
    return round((p_qte * v_f)::numeric, 6);
  end if;

  select c.facteur into v_f
    from public.conversions c
   where c.client_id = p_client
     and c.unite_from = p_to
     and c.unite_to = p_from
     and c.facteur > 0
   limit 1;
  if v_f is not null then
    return round((p_qte / v_f)::numeric, 6);
  end if;

  return null;
end
$fn$;
revoke all on function public.patisgest_convertir(uuid, numeric, text, text) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 2. M5 — Fonction canonique de coût unitaire article (CUMP actif -> dernier PU)
--    Ne retombe JAMAIS sur articles.pv_ht.
--    Interne / service_role uniquement : aucune exposition directe au rôle `labo`.
-- ---------------------------------------------------------------------------
create or replace function public.patisgest_cout_unitaire_article(
  p_client_id uuid,
  p_article_id uuid,
  p_site_id uuid default null
)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $fn$
declare
  v_today date := (now() at time zone 'Africa/Algiers')::date;
  v_wsum numeric := 0;
  v_qsum numeric := 0;
  v_cnt integer := 0;
  v_pu numeric := 0;
  v_source text := 'inconnu';
begin
  if p_client_id is null or p_article_id is null then
    return jsonb_build_object('pu_da', 0, 'source', 'inconnu', 'lot_count', 0, 'stock_total', 0);
  end if;

  -- Priorité 1 : CUMP des lots actifs éligibles (site demandé si précisé)
  select coalesce(sum(l.qte_rest * l.pu), 0),
         coalesce(sum(l.qte_rest), 0),
         count(*)::integer
    into v_wsum, v_qsum, v_cnt
    from public.lots l
   where l.client_id = p_client_id
     and l.article_id = p_article_id
     and (p_site_id is null or l.site_id = p_site_id)
     and not coalesce(l.bloque, false)
     and l.qte_rest > 0
     and l.pu > 0
     and (l.dlc is null or l.dlc >= v_today);

  -- Si aucun lot éligible sur le site demandé, repli CUMP multi-sites du même client
  if v_qsum <= 0 and p_site_id is not null then
    select coalesce(sum(l.qte_rest * l.pu), 0),
           coalesce(sum(l.qte_rest), 0),
           count(*)::integer
      into v_wsum, v_qsum, v_cnt
      from public.lots l
     where l.client_id = p_client_id
       and l.article_id = p_article_id
       and not coalesce(l.bloque, false)
       and l.qte_rest > 0
       and l.pu > 0
       and (l.dlc is null or l.dlc >= v_today);
  end if;

  if v_qsum > 0 and v_wsum > 0 then
    v_pu := round((v_wsum / v_qsum)::numeric, 4);
    v_source := 'cump_lots';
  else
    -- Priorité 2 : dernier prix d'achat connu > 0 (historique_prix -> lots -> articles.dernier_pu_achat)
    -- JAMAIS articles.pv_ht !
    v_pu := round(coalesce(public.patisgest_dernier_pu_connu(p_client_id, p_article_id, null), 0)::numeric, 4);
    if v_pu > 0 then
      v_source := 'dernier_pu_connu';
    else
      v_pu := 0;
      v_source := 'inconnu';
    end if;
  end if;

  return jsonb_build_object(
    'pu_da', v_pu,
    'source', v_source,
    'lot_count', v_cnt,
    'stock_total', round(coalesce(v_qsum, 0)::numeric, 6)
  );
end
$fn$;
revoke all on function public.patisgest_cout_unitaire_article(uuid, uuid, uuid) from public, anon, authenticated;
grant execute on function public.patisgest_cout_unitaire_article(uuid, uuid, uuid) to service_role;

-- ---------------------------------------------------------------------------
-- 3. M7 — patisgest_terminer_of_core : loi exacte de conservation + sur-rendement
--    - qte_realisee <= qte_prevue : v_pu = round(v_total / qte_prevue, 4),
--      perte = qte_prevue - qte_realisee -> qte_real*pu + perte*pu === v_total (±0,05 DA).
--    - qte_realisee > qte_prevue (sur-rendement) : AUTORISÉ (blocage supprimé !),
--      v_pu = round(v_total / v_new_real, 4), perte = 0.
--    - Exclut les coûts pour le rôle `labo` via les wrappers terminer_of / terminer_of_final.
-- ---------------------------------------------------------------------------
create or replace function public.patisgest_terminer_of_core(
  p_of_id uuid,
  p_qte numeric,
  p_numero_lot text,
  p_dlc date,
  p_cloturer_final boolean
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
  v_today date := (now() at time zone 'Africa/Algiers')::date;
  v_of record;
  v_produit uuid;
  v_rendement numeric;
  v_mo_min numeric := 0;
  v_energie numeric := 0;
  v_emballage numeric := 0;
  v_frais numeric := 0;
  v_taux_horaire numeric := 0;
  v_charges_pct numeric := 0;
  v_scale numeric := 1;
  v_numero text;
  v_known numeric := 0;
  v_pu_estime boolean := false;
  v_manquants_cout numeric := 0;
  v_has_manquants boolean := false;
  v_manquant_valorise boolean := false;
  v_m jsonb;
  v_m_art uuid;
  v_m_qty numeric;
  v_m_pu numeric;
  v_mo_total numeric := 0;
  v_overhead_total numeric := 0;
  v_total_batch_cost numeric := 0;
  v_new_real numeric := 0;
  v_is_final boolean := false;
  v_denom numeric;
  v_perte_qte numeric := 0;
  v_per_unit numeric;
  v_lot_id uuid;
  v_block boolean := false;
  v_cout_estime boolean := false;
  v_new_statut text;
  v_prev_lot jsonb;
begin
  if v_auth is null then
    raise exception 'Non authentifie.';
  end if;
  if p_of_id is null then
    raise exception 'OF obligatoire.';
  end if;
  if p_qte is null or p_qte <= 0 or p_qte > 100000000 then
    raise exception 'Quantite realisee invalide.';
  end if;
  v_numero := trim(coalesce(p_numero_lot, ''));
  if length(v_numero) < 1 or length(v_numero) > 80 then
    raise exception 'Numero de lot invalide.';
  end if;
  if p_dlc is null or p_dlc < v_today then
    raise exception 'DLC invalide (doit etre au moins au jour).';
  end if;

  select u.client_id, u.role::text into v_client, v_role
    from public.utilisateurs u
   where u.auth_user_id = v_auth
   limit 1;
  if v_client is null then
    raise exception 'Compte introuvable.';
  end if;
  if v_role not in ('proprietaire', 'labo') then
    raise exception 'Role non autorise.';
  end if;

  select o.* into v_of from public.ordres_fabrication o
   where o.id = p_of_id
     for update;
  if not found then
    raise exception 'OF introuvable.';
  end if;
  if v_of.client_id <> v_client then
    raise exception 'OF hors perimetre.';
  end if;
  if v_of.statut not in ('encours', 'partiel') then
    raise exception 'OF non lance.';
  end if;

  -- Phase 2 : sur-rendement AUTORISÉ (plus de blocage if p_qte > v_rest).

  select rf.produit_id, rv.rendement_qte, rv.mo_min, rv.energie, rv.emballage, rv.frais_generaux
    into v_produit, v_rendement, v_mo_min, v_energie, v_emballage, v_frais
    from public.recette_familles rf
    join public.recette_versions rv on rv.id = v_of.version_id
   where rf.id = v_of.famille_id
     and rf.client_id = v_client;
  if not found or v_produit is null then
    raise exception 'Recette introuvable.';
  end if;

  select coalesce(pc.taux_horaire, 0), coalesce(pc.charges_pct, 0)
    into v_taux_horaire, v_charges_pct
    from public.parametres_couts pc
   where pc.client_id = v_client
   limit 1;
  v_taux_horaire := coalesce(v_taux_horaire, 0);
  v_charges_pct := coalesce(v_charges_pct, 0);

  v_scale := case when coalesce(v_rendement, 0) > 0 then v_of.qte_prevue / v_rendement else 1 end;

  select coalesce(sum((t.val->>'qty')::numeric * coalesce((t.val->>'pu')::numeric, 0)), 0),
         coalesce(bool_or(coalesce((t.val->>'pu')::numeric, 0) <= 0), false)
    into v_known, v_pu_estime
    from jsonb_array_elements(coalesce(v_of.consommations, '[]'::jsonb)) as t(val);

  for v_m in
    select value from jsonb_array_elements(coalesce(v_of.manquants, '[]'::jsonb))
  loop
    v_has_manquants := true;
    v_m_qty := coalesce((v_m->>'qty')::numeric, 0);
    if v_m_qty > 0 and coalesce(v_m->>'articleId', '') ~* '^[0-9a-f-]{36}$' then
      v_m_art := (v_m->>'articleId')::uuid;
      v_m_pu := public.patisgest_dernier_pu_connu(v_client, v_m_art, null);
      if v_m_pu > 0 then
        v_manquants_cout := v_manquants_cout + (v_m_qty * v_m_pu);
        v_manquant_valorise := true;
      else
        v_pu_estime := true;
      end if;
    end if;
  end loop;
  v_manquants_cout := round(v_manquants_cout, 2);

  v_mo_total := round(((coalesce(v_mo_min, 0) / 60.0) * v_taux_horaire * (1 + v_charges_pct / 100.0)) * v_scale, 2);
  v_overhead_total := round((coalesce(v_energie, 0) + coalesce(v_emballage, 0) + coalesce(v_frais, 0)) * v_scale, 2);
  v_total_batch_cost := round(v_known + v_manquants_cout + v_mo_total + v_overhead_total, 2);

  v_new_real := round(v_of.qte_realisee + p_qte, 6);
  v_is_final := coalesce(p_cloturer_final, false) or (v_new_real >= v_of.qte_prevue);

  -- Loi exacte de conservation (4 décimales pour 12000/110 = 109.0909) :
  --   - qte_realisee <= qte_prevue : denom = qte_prevue, perte = qte_prevue - v_new_real
  --   - qte_realisee >  qte_prevue : denom = v_new_real, perte = 0
  v_denom := nullif(greatest(coalesce(v_of.qte_prevue, 0), v_new_real), 0);
  if v_is_final then
    v_perte_qte := greatest(0, round(v_of.qte_prevue - v_new_real, 6));
    v_new_statut := 'termine';
  else
    v_perte_qte := 0;
    v_new_statut := 'partiel';
  end if;

  v_per_unit := coalesce(round((v_total_batch_cost / v_denom)::numeric, 4), 0);
  if v_per_unit < 0 then
    v_per_unit := 0;
  end if;

  select exists(
    select 1
      from jsonb_array_elements(coalesce(v_of.consommations, '[]'::jsonb)) as t(val)
      join public.lots l on l.id = (t.val->>'lotId')::uuid
     where l.bloque
  ) into v_block;

  v_cout_estime := v_has_manquants or v_pu_estime;

  insert into public.lots (client_id, article_id, site_id, numero, qte_init, qte_rest, pu, dlc, date_reception, ref, bloque)
  values (v_client, v_produit, v_of.site_id, v_numero, p_qte, p_qte, v_per_unit, p_dlc, v_today, v_of.numero, v_block)
  returning id into v_lot_id;

  insert into public.mouvements (client_id, article_id, lot_id, site_id, type, qte, pu, ref, motif, date_mvt)
  values (v_client, v_produit, v_lot_id, v_of.site_id, 'production', p_qte, v_per_unit, v_of.numero, 'Production', v_today);

  if v_is_final and jsonb_array_length(coalesce(v_of.lots_produits, '[]'::jsonb)) > 0 then
    for v_prev_lot in
      select value from jsonb_array_elements(v_of.lots_produits)
    loop
      if coalesce(v_prev_lot->>'lotId', '') ~* '^[0-9a-f-]{36}$' then
        update public.lots
           set pu = v_per_unit
         where id = (v_prev_lot->>'lotId')::uuid
           and client_id = v_client;
      end if;
    end loop;
  end if;

  if v_is_final and v_perte_qte > 0 then
    insert into public.mouvements (client_id, article_id, lot_id, site_id, type, qte, pu, ref, motif, date_mvt)
    values (
      v_client, v_produit, null, v_of.site_id, 'perte', -v_perte_qte, v_per_unit, v_of.numero,
      'Perte fabrication (ecart prevu/realise)', v_today
    );
  end if;

  update public.ordres_fabrication o
     set qte_realisee = v_new_real,
         statut = v_new_statut,
         perte_qte = v_perte_qte,
         lots_produits = o.lots_produits || jsonb_build_object(
           'lotId', v_lot_id, 'numero', v_numero, 'qty', p_qte
         ),
         cout_reel = case when v_is_final then v_total_batch_cost else round(o.cout_reel + v_per_unit * p_qte, 2) end
   where o.id = p_of_id;

  return jsonb_build_object(
    'of_id', p_of_id,
    'numero', v_of.numero,
    'lot_id', v_lot_id,
    'qte', p_qte,
    'qte_realisee_totale', v_new_real,
    'perte_qte', v_perte_qte,
    'sur_rendement', (v_new_real > v_of.qte_prevue),
    'cout_unitaire', v_per_unit,
    'cout_total_batch', v_total_batch_cost,
    'cout_mo', v_mo_total,
    'cout_manquants', v_manquants_cout,
    'manquant_valorise', v_manquant_valorise,
    'alerte_stock_insuffisant', v_has_manquants,
    'cout_estime', v_cout_estime,
    'statut', v_new_statut,
    'lot_bloque', v_block
  );
end
$fn$;
revoke all on function public.patisgest_terminer_of_core(uuid, numeric, text, date, boolean) from public, anon, authenticated;

-- Garantir le masquage strict de `manquant_valorise` et des coûts pour le rôle `labo`
create or replace function public.terminer_of(
  p_of_id uuid,
  p_qte numeric,
  p_numero_lot text,
  p_dlc date
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $fn$
declare
  r jsonb;
begin
  r := public.patisgest_terminer_of_interne(p_of_id, p_qte, p_numero_lot, p_dlc);
  if public.patisgest_mon_role() = 'labo' then
    r := r - 'cout_unitaire' - 'cout_estime' - 'cout_total_batch' - 'cout_mo' - 'cout_manquants' - 'manquant_valorise';
  end if;
  return r;
end
$fn$;
revoke all on function public.terminer_of(uuid, numeric, text, date) from public, anon;
grant execute on function public.terminer_of(uuid, numeric, text, date) to authenticated, service_role;

create or replace function public.terminer_of_final(
  p_of_id uuid,
  p_qte numeric,
  p_numero_lot text,
  p_dlc date,
  p_cloturer_final boolean default true
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $fn$
declare
  r jsonb;
begin
  r := public.patisgest_terminer_of_core(p_of_id, p_qte, p_numero_lot, p_dlc, coalesce(p_cloturer_final, true));
  if public.patisgest_mon_role() = 'labo' then
    r := r - 'cout_unitaire' - 'cout_estime' - 'cout_total_batch' - 'cout_mo' - 'cout_manquants' - 'manquant_valorise';
  end if;
  return r;
end
$fn$;
revoke all on function public.terminer_of_final(uuid, numeric, text, date, boolean) from public, anon, authenticated;
grant execute on function public.terminer_of_final(uuid, numeric, text, date, boolean) to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 4. M7 — produire_lot_du_jour : routage automatique via OF atomique dès qu'une
--    recette active est liée à l'article (même sans cocher p_deduire_matieres).
--    Conserve le refus atomique si p_deduire_matieres = true sans recette active.
-- ---------------------------------------------------------------------------
create or replace function public.produire_lot_du_jour(
  p_article_id uuid,
  p_site_id uuid,
  p_qte numeric,
  p_date_production date default null,
  p_dlc date default null,
  p_deduire_matieres boolean default false,
  p_wave_slot text default '',
  p_client_ref text default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $fn$
declare
  v_auth uuid := auth.uid();
  v_client uuid := public.patisgest_mon_client();
  v_role text := public.patisgest_mon_role();
  v_prod_date date := coalesce(p_date_production, (now() at time zone 'Africa/Algiers')::date);
  v_qte numeric := round(coalesce(p_qte, 0), 4);
  v_wave text := left(btrim(coalesce(p_wave_slot, '')), 40);
  v_ref text := nullif(left(btrim(coalesce(p_client_ref, '')), 64), '');
  v_art record;
  v_dlc date;
  v_lot_num text;
  v_ver_id uuid;
  v_of_res jsonb;
  v_of_id uuid;
  v_term_res jsonb;
  v_lot_id uuid;
begin
  if v_auth is null or v_client is null then raise exception 'Non authentifie.' using errcode = '42501'; end if;
  if v_role not in ('proprietaire', 'labo') then raise exception 'Role non autorise.' using errcode = '42501'; end if;
  if not coalesce((public.patisgest_verifier_acces_equipe()->>'autorise')::boolean, false) then
    raise exception 'Acces equipe suspendu.' using errcode = '42501';
  end if;
  perform public.patisgest_exiger_modules(array['stocks']);
  if p_site_id is null or not public.patisgest_site_autorise(p_site_id) then
    raise exception 'Site non autorise.' using errcode = '42501';
  end if;
  if p_article_id is null or v_qte <= 0 or v_qte > 10000000 then
    raise exception 'Article ou quantite de production invalide.' using errcode = 'P0001';
  end if;

  select a.id, a.code, a.nom, a.alerte_jours into v_art
    from public.articles a
   where a.id = p_article_id and a.client_id = v_client;
  if v_art.id is null then raise exception 'Article hors perimetre.' using errcode = '42501'; end if;

  v_dlc := coalesce(p_dlc, v_prod_date + greatest(1, least(365, coalesce(v_art.alerte_jours, 3))));
  v_lot_num := left(
    'PROD-' || to_char(v_prod_date, 'YYMMDD') || '-' ||
    upper(substr(regexp_replace(coalesce(v_art.code, 'ART'), '[^A-Za-z0-9]', '', 'g'), 1, 10)) || '-' ||
    upper(substr(md5(clock_timestamp()::text || random()::text), 1, 4)),
    80
  );

  -- Détection systématique d'une recette active liée à l'article
  select rv.id into v_ver_id
    from public.recette_familles rf
    join public.recette_versions rv on rv.famille_id = rf.id and rv.client_id = rf.client_id
   where rf.client_id = v_client
     and rf.produit_id = p_article_id
     and rv.active = true
   order by rv.version desc
   limit 1;

  if v_ver_id is not null then
    v_of_res := public.creer_of(v_ver_id, p_site_id, v_qte, v_prod_date, v_ref);
    v_of_id := nullif(coalesce(v_of_res->>'id', v_of_res->>'of_id', ''), '')::uuid;
    if v_of_id is null then
      raise exception 'Creation de l''ordre de fabrication impossible.' using errcode = 'P0001';
    end if;

    perform public.demarrer_of(v_of_id);
    v_term_res := public.terminer_of(v_of_id, v_qte, v_lot_num, v_dlc);
    v_lot_id := nullif(coalesce(v_term_res->>'lot_id', v_term_res->>'id', ''), '')::uuid;
    if v_lot_id is null then
      select l.id into v_lot_id
        from public.lots l
       where l.client_id = v_client and l.article_id = p_article_id and l.numero = v_lot_num
       order by l.created_at desc limit 1;
    end if;

    return jsonb_build_object(
      'of_id', v_of_id,
      'lot_id', v_lot_id,
      'numero', v_lot_num,
      'dlc', v_dlc,
      'deduit_matieres', true,
      'via_of', true,
      'wave_slot', v_wave
    );
  end if;

  if coalesce(p_deduire_matieres, false) then
    raise exception 'Aucune recette active trouvee pour deduire les matieres premieres.' using errcode = 'P0001';
  end if;

  v_lot_id := public.receptionner_lot(
    p_article_id,
    p_site_id,
    v_lot_num,
    v_qte,
    0,
    v_dlc,
    null,
    left(btrim('Production jour' || case when length(v_wave) > 0 then ' · ' || v_wave else '' end), 80)
  );

  return jsonb_build_object(
    'of_id', null,
    'lot_id', v_lot_id,
    'numero', v_lot_num,
    'dlc', v_dlc,
    'deduit_matieres', false,
    'via_of', false,
    'wave_slot', v_wave
  );
end
$fn$;
revoke all on function public.produire_lot_du_jour(uuid, uuid, numeric, date, date, boolean, text, text) from public, anon, authenticated;
grant execute on function public.produire_lot_du_jour(uuid, uuid, numeric, date, date, boolean, text, text) to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 5. Marqueur de version de schéma -> 79
-- ---------------------------------------------------------------------------
insert into public.app_schema_version (id, version, applique_le)
values (1, 80, now())
on conflict (id) do update
  set version = greatest(public.app_schema_version.version, excluded.version),
      applique_le = now();

-- ===== 81-phase3-m8-m9-m11-m14-m15-unification.sql =====
-- ===========================================================================
-- 80-phase3-m8-m9-m11-m14-m15-unification.sql
-- Phase 3 : Unification & durcissement M8 (Cake Design -> Labo),
--           M9 (Capacité journalière vitrine), M11 (SIG mensuel SQL).
-- Migration 100 % idempotente. Conserve intégralement les acquis v78 & v79.
-- ===========================================================================

-- ---------------------------------------------------------------------------
-- 1. M8 — public.editer_cake : synchronise date_prevue + snapshot (notes,
--    nb_parts, client_nom, devis) sur l'OF 'planifie' lié, sans casser la
--    parité TTC (frais_livraison_da inclus, caution_presentoir_da exclue).
-- ---------------------------------------------------------------------------
create or replace function public.editer_cake(
  p_id uuid,
  p_client_nom text,
  p_telephone text,
  p_date_event date,
  p_nb_parts int,
  p_prix_ht numeric,
  p_tva_pct numeric,
  p_notes text,
  p_options jsonb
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
  v_email text;
  c record;
  v_opts jsonb := '[]'::jsonb;
  o jsonb;
  v_nom text;
  v_cout numeric;
  v_min int;
  v_new_ttc numeric;
  v_clean_client_nom text;
  v_clean_notes text;
  v_of_synced boolean := false;
begin
  if public.patisgest_mon_role() is distinct from 'proprietaire' then
    raise exception 'Creation reservee au proprietaire.' using errcode = '42501';
  end if;
  if v_auth is null then raise exception 'Non authentifie.'; end if;
  select u.client_id, u.role::text, u.email into v_client, v_role, v_email
    from public.utilisateurs u where u.auth_user_id = v_auth limit 1;
  if v_client is null then raise exception 'Compte introuvable.'; end if;
  if v_role is distinct from 'proprietaire' then raise exception 'Creation reservee au proprietaire.' using errcode = '42501'; end if;

  v_clean_client_nom := trim(coalesce(p_client_nom, ''));
  if length(v_clean_client_nom) < 1 or length(v_clean_client_nom) > 100 then
    raise exception 'Nom du client requis (1 a 100 caracteres).';
  end if;
  if p_telephone is not null and length(p_telephone) > 40 then
    raise exception 'Telephone trop long (40 max).';
  end if;
  if p_date_event is null or p_date_event < DATE '2000-01-04' then
    raise exception 'Date d''evenement invalide.';
  end if;
  if p_nb_parts is null or p_nb_parts < 1 or p_nb_parts > 10000 then
    raise exception 'Nombre de parts invalide (1 a 10000).';
  end if;
  if p_prix_ht is null or p_prix_ht <= 0 or p_prix_ht > 100000000000 then
    raise exception 'Prix HT invalide.';
  end if;
  if p_tva_pct is null or p_tva_pct < 0 or p_tva_pct > 100 then
    raise exception 'TVA invalide (0 a 100).';
  end if;
  if coalesce(p_notes, '') <> '' and length(p_notes) > 500 then
    raise exception 'Notes trop longues (500 max).';
  end if;
  if p_options is not null and jsonb_typeof(p_options) = 'array' then
    if jsonb_array_length(p_options) > 50 then
      raise exception 'Trop d''options (50 max).';
    end if;
    for o in select value from jsonb_array_elements(p_options) loop
      v_nom := trim(coalesce(o->>'name', ''));
      v_cout := (o->>'cout')::numeric;
      v_min := (o->>'minutes')::integer;
      if v_nom = '' or length(v_nom) > 100 then raise exception 'Option : nom requis (100 max).'; end if;
      if v_cout is null or v_cout < 0 or v_cout > 1000000000 then
        raise exception 'Option : cout invalide.';
      end if;
      if v_min is null or v_min < 0 or v_min > 100000 then
        raise exception 'Option : duree invalide.';
      end if;
      v_opts := v_opts || jsonb_build_object('name', v_nom, 'cout', v_cout, 'minutes', v_min);
    end loop;
  end if;

  select k.* into c from public.cakes k where k.id = p_id for update;
  if not found then raise exception 'Devis introuvable.'; end if;
  if c.client_id <> v_client then raise exception 'Devis hors perimetre.'; end if;
  if c.statut in ('livre', 'annule') then
    raise exception 'Edition impossible apres livraison ou annulation (statut actuel : %).', c.statut;
  end if;

  -- Parité exacte avec cakeConnectedTotals() : frais_livraison_da inclus, caution_presentoir_da exclue
  v_new_ttc := round(p_prix_ht * (1 + p_tva_pct / 100), 2) + coalesce(c.frais_livraison_da, 0);
  if v_new_ttc < coalesce(c.acompte, 0) then
    raise exception 'Le nouveau total TTC (% DA) ne peut pas etre inferieur a l''acompte deja encaisse (% DA).', v_new_ttc, c.acompte;
  end if;

  v_clean_notes := nullif(trim(coalesce(p_notes, '')), '');

  update public.cakes k set
    client_nom = v_clean_client_nom,
    telephone = nullif(trim(coalesce(p_telephone, '')), ''),
    date_event = p_date_event,
    retro = jsonb_build_array(
      jsonb_build_object('date', p_date_event - 3, 'task', 'Valider le devis', 'done', c.statut <> 'devis'),
      jsonb_build_object('date', p_date_event - 1, 'task', 'Préparer structure + crémage', 'done', c.statut in ('produit', 'livre')),
      jsonb_build_object('date', p_date_event, 'task', 'Décorer + livrer', 'done', false)
    ),
    nb_parts = p_nb_parts,
    prix_ht = p_prix_ht,
    tva_pct = p_tva_pct,
    options = coalesce(nullif(v_opts, '[]'::jsonb), k.options),
    notes = v_clean_notes
   where k.id = p_id;

  -- Synchronisation Comptoir -> Labo : date_prevue + snapshot complet sur l'OF encore 'planifie'
  if c.of_id is not null then
    update public.ordres_fabrication
       set date_prevue = p_date_event,
           snapshot = coalesce(snapshot, '{}'::jsonb) || jsonb_build_object(
             'devis', c.numero,
             'client_nom', v_clean_client_nom,
             'nb_parts', p_nb_parts,
             'notes', coalesce(v_clean_notes, ''),
             'maj_depuis_cake', now()
           )
     where id = c.of_id
       and client_id = v_client
       and statut = 'planifie';
    v_of_synced := found;
  end if;

  if to_regclass('public.journal_audit') is not null then
    insert into public.journal_audit (client_id, acteur_id, acteur_email, action, table_cible, ligne_id, details)
    values (
      v_client, v_auth, coalesce(v_email, 'inconnu'), 'EDITER_CAKE', 'cakes', p_id,
      jsonb_build_object(
        'numero', c.numero,
        'statut', c.statut,
        'of_synced', v_of_synced,
        'avant', jsonb_build_object(
          'client_nom', c.client_nom,
          'date_event', c.date_event,
          'nb_parts', c.nb_parts,
          'prix_ht', c.prix_ht,
          'tva_pct', c.tva_pct,
          'notes', c.notes
        ),
        'apres', jsonb_build_object(
          'client_nom', v_clean_client_nom,
          'date_event', p_date_event,
          'nb_parts', p_nb_parts,
          'prix_ht', p_prix_ht,
          'tva_pct', p_tva_pct,
          'notes', v_clean_notes
        )
      )
    );
  end if;

  return jsonb_build_object(
    'cake_id', p_id,
    'numero', c.numero,
    'statut', c.statut,
    'prix_ht', p_prix_ht,
    'tva_pct', p_tva_pct,
    'frais_livraison_da', coalesce(c.frais_livraison_da, 0),
    'ttc', v_new_ttc,
    'of_synced', v_of_synced
  );
end
$fn$;
revoke all on function public.editer_cake(uuid, text, text, date, int, numeric, numeric, text, jsonb) from public, anon;
grant execute on function public.editer_cake(uuid, text, text, date, int, numeric, numeric, text, jsonb) to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 2. M9 — Capacité journalière vitrine (anti-surcharge laboratoire / Aïd)
-- ---------------------------------------------------------------------------
alter table public.clients
  add column if not exists plafond_commandes_jour integer
  check (plafond_commandes_jour is null or (plafond_commandes_jour between 1 and 1000));

create or replace function public.configurer_capacite_vitrine(
  p_plafond_commandes_jour integer default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $fn$
declare
  v_client uuid := public.patisgest_mon_client();
  v_role text := public.patisgest_mon_role();
begin
  if auth.uid() is null or v_client is null then
    raise exception 'Non authentifie.' using errcode = '42501';
  end if;
  if v_role is distinct from 'proprietaire' then
    raise exception 'Reglage reserve au proprietaire.' using errcode = '42501';
  end if;
  if p_plafond_commandes_jour is not null
     and (p_plafond_commandes_jour < 1 or p_plafond_commandes_jour > 1000) then
    raise exception 'Plafond journalier invalide (1 a 1000, ou vide pour illimite).';
  end if;

  update public.clients
     set plafond_commandes_jour = p_plafond_commandes_jour
   where id = v_client;

  return jsonb_build_object(
    'plafond_commandes_jour', p_plafond_commandes_jour
  );
end
$fn$;
revoke all on function public.configurer_capacite_vitrine(integer) from public, anon, authenticated;
grant execute on function public.configurer_capacite_vitrine(integer) to authenticated, service_role;

create or replace function public.patisgest_demander_commande(
  p_sous_domaine text,
  p_cle_recette text,
  p_client_nom text,
  p_telephone text,
  p_date_event date,
  p_nb_parts integer,
  p_note text,
  p_cle_navigateur text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $fn$
declare
  v_site record;
  v_client uuid;
  v_famille text;
  v_cle text;
  v_numero text;
  v_id uuid;
  v_code_suivi text;
  v_existant record;
  v_flux int;
  v_max_flux int := 120;
  v_plafond_jour int;
  v_jour_count int;
  v_today date := (now() at time zone 'Africa/Algiers')::date;
begin
  select s.id, s.client_id, s.nom, s.subdomain
    into v_site
    from public.sites s
   where lower(s.subdomain) = lower(trim(coalesce(p_sous_domaine, '')))
     and s.publication = 'publiee'
   limit 1;
  if v_site.id is null then
    raise exception 'Vitrine introuvable ou non publiée.';
  end if;
  v_client := v_site.client_id;

  v_cle := public.patisgest_cle_nom(p_cle_recette);
  if v_cle is null then
    raise exception 'Recette invalide.';
  end if;
  select v.nom into v_famille
    from public.vitrine_catalogue v
   where lower(v.subdomain) = lower(v_site.subdomain)
     and v.cle_nom = v_cle
   limit 1;
  if v_famille is null then
    raise exception 'Cette recette n''est pas proposée par cette vitrine.';
  end if;

  if p_client_nom is null or length(trim(p_client_nom)) < 2
     or length(trim(p_client_nom)) > 100 then
    raise exception 'Votre nom est requis (2 à 100 caractères).';
  end if;
  if p_telephone is null or length(regexp_replace(p_telephone, '[^0-9]', '', 'g')) < 6
     or length(p_telephone) > 40 then
    raise exception 'Un numéro de téléphone joignable est requis.';
  end if;
  if p_date_event is null or p_date_event < v_today then
    raise exception 'La date souhaitée doit être aujourd''hui ou plus tard.';
  end if;
  if p_date_event > v_today + 365 then
    raise exception 'Les commandes se prennent au plus un an à l''avance.';
  end if;
  if p_nb_parts is null or p_nb_parts < 1 or p_nb_parts > 10000 then
    raise exception 'Nombre de parts invalide (1 à 10000).';
  end if;
  if p_note is not null and length(p_note) > 500 then
    raise exception 'Précisions trop longues (500 caractères maximum).';
  end if;

  v_cle := nullif(trim(coalesce(p_cle_navigateur, '')), '');
  if v_cle is null or length(v_cle) < 8 or length(v_cle) > 64 then
    raise exception 'Référence de demande invalide.';
  end if;

  select k.id, k.numero, k.code_suivi into v_existant
    from public.cakes k
   where k.client_id = v_client
     and k.cle_vitrine = v_cle
   limit 1;
  if v_existant.id is not null then
    return jsonb_build_object(
      'id', v_existant.id,
      'numero', v_existant.numero,
      'code_suivi', v_existant.code_suivi,
      'deja_enregistree', true
    );
  end if;

  select coalesce(c.vitrine_max_commandes_heure, 120), c.plafond_commandes_jour
    into v_max_flux, v_plafond_jour
    from public.clients c
   where c.id = v_client;

  select count(*) into v_flux
    from public.cakes k
   where k.client_id = v_client
     and k.origine = 'vitrine'
     and k.created_at > now() - interval '1 hour';
  if v_flux >= v_max_flux then
    raise exception 'Trop de demandes en peu de temps. Merci de réessayer plus tard ou d''appeler la boutique.';
  end if;

  -- Plafond journalier par date de retrait (sérialisé via verrou advisory transactionnel)
  if v_plafond_jour is not null then
    perform pg_advisory_xact_lock(hashtext('vitrine-jour:' || v_client::text || ':' || p_date_event::text));
    select count(*) into v_jour_count
      from public.cakes k
     where k.client_id = v_client
       and k.date_event = p_date_event
       and k.statut not in ('annule', 'refuse');
    if v_jour_count >= v_plafond_jour then
      raise exception 'Complet pour le % (capacité journalière atteinte). Choisissez une autre date ou appelez la boutique. / الموعد مكتمل لهذا اليوم. / Fully booked for this date.', p_date_event;
    end if;
  end if;

  v_numero := 'VIT-' || upper(substr(md5(gen_random_uuid()::text), 1, 8));

  insert into public.cakes (
    client_id, numero, client_nom, telephone, date_event, nb_parts,
    options, prix_ht, acompte, statut, cgv, notes, retro, paiements,
    site_id, origine, cle_vitrine, statut_note
  ) values (
    v_client, v_numero, trim(p_client_nom), trim(p_telephone), p_date_event, p_nb_parts,
    jsonb_build_array(jsonb_build_object('name', v_famille, 'cout', 0, 'minutes', 0)),
    0, 0, 'demande', false,
    nullif(trim(coalesce(p_note, '')), ''),
    '[]'::jsonb, '[]'::jsonb,
    v_site.id, 'vitrine', v_cle,
    'Demande déposée depuis la vitrine en ligne.'
  )
  returning id, code_suivi into v_id, v_code_suivi;

  return jsonb_build_object(
    'id', v_id,
    'numero', v_numero,
    'code_suivi', v_code_suivi,
    'deja_enregistree', false
  );
end
$fn$;
revoke all on function public.patisgest_demander_commande(text, text, text, text, date, integer, text, text)
  from public, anon, authenticated;
grant execute on function public.patisgest_demander_commande(text, text, text, text, date, integer, text, text)
  to service_role;

-- ---------------------------------------------------------------------------
-- 3. M11 — public.patisgest_sig_mensuel : source serveur unique du résultat
--    mensuel (propriétaire uniquement, zéro division par zéro, hors échanges
--    d'avoirs, hors cautions présentoir, hors retraits patron, hors transferts).
-- ---------------------------------------------------------------------------
create or replace function public.patisgest_sig_mensuel(
  p_mois text,
  p_site_id uuid default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $fn$
declare
  v_client uuid := public.patisgest_mon_client();
  v_role text := public.patisgest_mon_role();
  v_mois text := left(btrim(coalesce(p_mois, '')), 7);
  v_debut date;
  v_fin date;
  v_jours int;
  v_ca_ventes numeric := 0;
  v_ca_cakes numeric := 0;
  v_cakes_remb numeric := 0;
  v_avoirs numeric := 0;
  v_ca_net numeric := 0;
  v_achats_reels numeric := 0;
  v_cout_theo numeric := 0;
  v_pertes numeric := 0;
  v_sorties_tiroir numeric := 0;
  v_charges_factures numeric := 0;
  v_salaires numeric := 0;
  v_cout_matieres_retenu numeric := 0;
  v_marge_brute numeric := 0;
  v_ebe numeric := 0;
  v_charges_fixes numeric := 0;
  v_taux_marge numeric := 0;
  v_point_mort_jour numeric := 0;
begin
  if auth.uid() is null or v_client is null then
    raise exception 'Non authentifie.' using errcode = '42501';
  end if;
  if v_role is distinct from 'proprietaire' then
    raise exception 'Synthese mensuelle reservee au proprietaire.' using errcode = '42501';
  end if;
  if v_mois !~ '^\d{4}-(0[1-9]|1[0-2])$' then
    raise exception 'Mois invalide (format AAAA-MM).';
  end if;
  if p_site_id is not null and not exists (
    select 1 from public.sites s where s.id = p_site_id and s.client_id = v_client
  ) then
    raise exception 'Site hors perimetre.' using errcode = '42501';
  end if;

  v_debut := to_date(v_mois || '-01', 'YYYY-MM-DD');
  v_fin := (v_debut + interval '1 month')::date;
  v_jours := greatest(1, v_fin - v_debut);

  -- 1) Ventes caisse TTC
  select coalesce(sum(v.total_ttc), 0)
    into v_ca_ventes
    from public.ventes v
   where v.client_id = v_client
     and v.date_vente >= v_debut
     and v.date_vente < v_fin
     and (p_site_id is null or v.site_id = p_site_id);

  -- 2) Encaissements & remboursements cakes (hors cautions présentoir !)
  if to_regclass('public.cakes') is not null then
    select
      coalesce(sum(
        case
          when coalesce(p->>'type', '') not in ('remboursement', 'caution_recue', 'caution_rendue')
               and coalesce(nullif(p->>'montant', '')::numeric, 0) > 0
          then (p->>'montant')::numeric
          else 0
        end
      ), 0),
      coalesce(sum(
        case
          when coalesce(p->>'type', '') = 'remboursement'
               or (coalesce(p->>'type', '') not in ('caution_recue', 'caution_rendue')
                   and coalesce(nullif(p->>'montant', '')::numeric, 0) < 0)
          then abs(coalesce(nullif(p->>'montant', '')::numeric, 0))
          else 0
        end
      ), 0)
      into v_ca_cakes, v_cakes_remb
      from public.cakes k
      cross join lateral jsonb_array_elements(
        case when jsonb_typeof(coalesce(k.paiements, '[]'::jsonb)) = 'array'
             then coalesce(k.paiements, '[]'::jsonb)
             else '[]'::jsonb
        end
      ) as p
     where k.client_id = v_client
       and coalesce(nullif(p->>'date_dz', ''), left(coalesce(p->>'at', ''), 10)) ~ '^\d{4}-\d{2}-\d{2}$'
       and to_date(coalesce(nullif(p->>'date_dz', ''), left(coalesce(p->>'at', ''), 10)), 'YYYY-MM-DD') >= v_debut
       and to_date(coalesce(nullif(p->>'date_dz', ''), left(coalesce(p->>'at', ''), 10)), 'YYYY-MM-DD') < v_fin
       and (p_site_id is null or coalesce(nullif(p->>'site_id', ''), k.site_id::text) = p_site_id::text);
  end if;

  -- 3) Avoirs financiers (hors échanges 0 DA)
  if to_regclass('public.avoirs') is not null then
    select coalesce(sum(a.total_ttc), 0)
      into v_avoirs
      from public.avoirs a
     where a.client_id = v_client
       and a.mode <> 'echange'
       and (a.cree_le at time zone 'Africa/Algiers')::date >= v_debut
       and (a.cree_le at time zone 'Africa/Algiers')::date < v_fin
       and (p_site_id is null or a.site_id = p_site_id);
  end if;

  v_ca_net := round(v_ca_ventes + v_ca_cakes - v_avoirs - v_cakes_remb, 2);

  -- 4) Achats réels (hors transferts TRF-% et lots produits OF-%)
  if to_regclass('public.lots') is not null then
    select coalesce(sum(l.qte_init * coalesce(l.pu, 0)), 0)
      into v_achats_reels
      from public.lots l
     where l.client_id = v_client
       and coalesce(l.numero, '') not like 'TRF-%'
       and coalesce(l.numero, '') not like 'OF-%'
       and l.date_reception >= v_debut
       and l.date_reception < v_fin
       and (p_site_id is null or l.site_id = p_site_id);
  end if;

  -- 5) Coût matières théorique & pertes stock
  if to_regclass('public.mouvements') is not null then
    select
      coalesce(sum(case when m.type = 'vente' then abs(m.qte) * coalesce(m.pu, 0) else 0 end), 0),
      coalesce(sum(case when m.type = 'perte' then abs(m.qte) * coalesce(m.pu, 0) else 0 end), 0)
      into v_cout_theo, v_pertes
      from public.mouvements m
     where m.client_id = v_client
       and m.type in ('vente', 'perte')
       and m.date_mvt >= v_debut
       and m.date_mvt < v_fin
       and (p_site_id is null or m.site_id = p_site_id);
  end if;

  -- 6) Sorties de tiroir (hors retrait_patron) — site_id est text
  if to_regclass('public.sorties_tiroir') is not null then
    select coalesce(sum(st.montant_da), 0)
      into v_sorties_tiroir
      from public.sorties_tiroir st
     where st.client_id = v_client
       and st.categorie <> 'retrait_patron'
       and st.date_sortie >= v_debut
       and st.date_sortie < v_fin
       and (p_site_id is null or st.site_id = p_site_id::text);
  end if;

  -- 7) Factures de charges (gaz, électricité, eau, loyer, autre)
  if to_regclass('public.charges_factures') is not null then
    select coalesce(sum(cf.montant_da), 0)
      into v_charges_factures
      from public.charges_factures cf
     where cf.client_id = v_client
       and cf.date_facture >= v_debut
       and cf.date_facture < v_fin
       and (p_site_id is null or cf.site_id = p_site_id);
  end if;

  -- 8) Salaires journaliers acquis (hors double comptage avances tiroir)
  if to_regclass('public.pointages_avances') is not null then
    select coalesce(sum(
      case
        when pa.statut = 'present' then pa.salaire_jour_da
        when pa.statut = 'demi_journee' then round(pa.salaire_jour_da * 0.5, 2)
        else 0
      end
    ), 0)
      into v_salaires
      from public.pointages_avances pa
     where pa.client_id = v_client
       and pa.date_pointage >= v_debut
       and pa.date_pointage < v_fin
       and (p_site_id is null or pa.site_id = p_site_id);
  end if;

  v_cout_matieres_retenu := case when v_cout_theo > 0 then v_cout_theo else v_achats_reels end;
  v_marge_brute := round(v_ca_net - v_cout_matieres_retenu - v_pertes, 2);
  v_charges_fixes := round(v_sorties_tiroir + v_charges_factures + v_salaires, 2);
  v_ebe := round(v_marge_brute - v_charges_fixes, 2);

  if v_ca_net > 0 and v_marge_brute > 0 and v_charges_fixes > 0 then
    v_taux_marge := v_marge_brute / v_ca_net;
    if v_taux_marge > 0.0001 then
      v_point_mort_jour := round((v_charges_fixes / v_taux_marge) / v_jours, 2);
    end if;
  end if;

  return jsonb_build_object(
    'mois', v_mois,
    'site_id', p_site_id,
    'jours_mois', v_jours,
    'ca_ventes_ttc', round(v_ca_ventes, 2),
    'ca_cakes_encaissements_ttc', round(v_ca_cakes, 2),
    'avoirs_ttc', round(v_avoirs, 2),
    'cakes_remboursements_ttc', round(v_cakes_remb, 2),
    'ca_net_ttc', v_ca_net,
    'achats_reels_da', round(v_achats_reels, 2),
    'cout_matieres_theorique_da', round(v_cout_theo, 2),
    'pertes_stock_da', round(v_pertes, 2),
    'sorties_tiroir_charges_da', round(v_sorties_tiroir, 2),
    'charges_factures_da', round(v_charges_factures, 2),
    'salaires_et_avances_da', round(v_salaires, 2),
    'marge_brute_da', v_marge_brute,
    'ebe_da', v_ebe,
    'point_mort_jour_da', v_point_mort_jour
  );
end
$fn$;
revoke all on function public.patisgest_sig_mensuel(text, uuid) from public, anon, authenticated;
grant execute on function public.patisgest_sig_mensuel(text, uuid) to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 4. Marqueur de version de schéma -> 80
-- ---------------------------------------------------------------------------
insert into public.app_schema_version (id, version, applique_le)
values (1, 81, now())
on conflict (id) do update
  set version = greatest(public.app_schema_version.version, excluded.version),
      applique_le = now();

-- ===== 82-phase4-m10-m12-m13-unification.sql =====
-- =====================================================================
-- Migration 81 — PHASE 4 : UNIFICATION M10 (B2B/FIFO/DETTES),
--                M12 (TRANSFERTS 2 TEMPS EN_TRANSIT) &
--                M13 (COCKPIT ASSISTANT ALIGNÉ SQL)
-- =====================================================================
-- Idempotente et additive uniquement :
--   1. M10 : `credits_clients.site_id`, élargissement `sorties_tiroir.categorie`
--            avec `'fournisseur'`, mise à jour `patisgest_synthese_jour_caisse`
--            (zéro double déduction), RPC `enregistrer_livraison_b2b` (délègue à
--            `vendre_panier_complet` + crédit lié + acompte), RPC
--            `enregistrer_retour_invendus_b2b` (avoirs réels sans double retrait
--            tiroir), RPC `encaisser_reglement_fifo_client` (lettrage FIFO strict),
--            `enregistrer_paiement_dette_grossiste` (tiroir atomique optionnel),
--            vue unifiée `vue_dettes_fournisseurs_unifiee`.
--   2. M12 : RPC `expedier_transfert_signe` (lots miroirs destination bloqués
--            `bloque = true, bloque_motif = 'en_transit:<transfert_id>'`),
--            RPC `receptionner_transfert_signe` (déblocage exact + écart en
--            mouvement `perte` à valeur exacte, zéro stock fantôme, refus double
--            signature). `transferer_article` & `transferer_article_ref` restent
--            rétrocompatibles.
--   3. M13 : RPC `patisgest_assistant_cockpit_snapshot` (propriétaire seul,
--            aligné sur `patisgest_synthese_jour_caisse` et `acces_modules`).
--   4. Version de schéma : `app_schema_version = 81`.
-- =====================================================================

-- ---------------------------------------------------------------------------
-- 1. M10 — COLONNE `credits_clients.site_id` & CATÉGORIE `'fournisseur'`
-- ---------------------------------------------------------------------------
alter table public.credits_clients
  add column if not exists site_id uuid references public.sites(id) on delete set null;

create index if not exists credits_clients_client_site_idx
  on public.credits_clients (client_id, site_id, statut, created_at asc);

-- Élargir `sorties_tiroir.categorie` pour inclure `'fournisseur'`
alter table public.sorties_tiroir
  drop constraint if exists sorties_tiroir_categorie_check;

alter table public.sorties_tiroir
  add constraint sorties_tiroir_categorie_check
  check (categorie in ('achat_marche', 'fournisseur', 'avance_ouvrier', 'retrait_patron'));

-- S'assurer que `patisgest_synthese_jour_caisse` inclut `'fournisseur'` dans
-- `sorties_marche_da` (et une seule fois dans `sorties_tiroir_da`).
create or replace function public.patisgest_synthese_jour_caisse(
  p_client uuid,
  p_site_id uuid,
  p_date date,
  p_fond_initial numeric default 0,
  p_inclure_timbre boolean default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $fn$
declare
  v_fond numeric := greatest(round(coalesce(p_fond_initial, 0), 2), 0);
  v_inclure_timbre boolean := true;
  v_boutique_count int := 0;
  v_tickets int := 0;
  v_ventes_brut numeric := 0;
  v_ventes_especes numeric := 0;
  v_ventes_carte numeric := 0;
  v_ventes_mobile numeric := 0;
  v_ventes_cheque numeric := 0;
  v_ventes_credit numeric := 0;
  v_timbre_fiscal numeric := 0;
  v_avoirs_ttc numeric := 0;
  v_avoirs_especes numeric := 0;
  v_credits_especes numeric := 0;
  v_cakes_acomptes_especes numeric := 0;
  v_cakes_soldes_especes numeric := 0;
  v_cakes_especes numeric := 0;
  v_cakes_carte numeric := 0;
  v_cakes_mobile numeric := 0;
  v_cakes_cheque numeric := 0;
  v_cakes_remb_especes numeric := 0;
  v_cakes_encaissements_ttc numeric := 0;
  v_cautions_enc_especes numeric := 0;
  v_cautions_rest_especes numeric := 0;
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

  select count(*)::int
    into v_boutique_count
    from public.sites s
   where s.client_id = p_client
     and s.type = 'boutique';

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

  with cake_pays as (
    select
      coalesce((p->>'montant')::numeric, 0) as montant,
      lower(coalesce(p->>'type', 'acompte')) as ptype,
      case
        when lower(coalesce(p->>'mode', 'especes')) in ('especes', 'espèces', 'espece', 'cash', 'liquide', '') then 'especes'
        when lower(coalesce(p->>'mode', '')) in ('mobile', 'baridimob', 'baridi_mob', 'ccp') then 'mobile'
        when lower(coalesce(p->>'mode', '')) in ('carte', 'cb', 'cib', 'edahabia', 'tpe') then 'carte'
        when lower(coalesce(p->>'mode', '')) in ('cheque', 'virement', 'cheque_virement') then 'cheque_virement'
        else 'especes'
      end as pmode,
      coalesce(
        case when coalesce(p->>'site_id', '') ~* '^[0-9a-f-]{36}$' then (p->>'site_id')::uuid else null end,
        k.site_id
      ) as pay_site_id,
      case
        when coalesce(p->>'date_dz', '') ~ '^\d{4}-\d{2}-\d{2}$' then (p->>'date_dz')::date
        when nullif(p->>'at', '') is not null then ((p->>'at')::timestamptz at time zone 'Africa/Algiers')::date
        else null
      end as pay_date
    from public.cakes k
    cross join lateral jsonb_array_elements(
      case when jsonb_typeof(k.paiements) = 'array' then k.paiements else '[]'::jsonb end
    ) p
    where k.client_id = p_client
  )
  select
    coalesce(sum(case when montant > 0 and ptype = 'acompte' and pmode = 'especes' then montant else 0 end), 0),
    coalesce(sum(case when montant > 0 and ptype <> 'acompte' and pmode = 'especes' then montant else 0 end), 0),
    coalesce(sum(case when montant > 0 and pmode = 'especes' then montant else 0 end), 0),
    coalesce(sum(case when montant > 0 and pmode = 'carte' then montant else 0 end), 0),
    coalesce(sum(case when montant > 0 and pmode = 'mobile' then montant else 0 end), 0),
    coalesce(sum(case when montant > 0 and pmode = 'cheque_virement' then montant else 0 end), 0),
    coalesce(sum(case when montant < 0 and pmode = 'especes' then abs(montant) else 0 end), 0),
    coalesce(sum(montant), 0)
  into
    v_cakes_acomptes_especes,
    v_cakes_soldes_especes,
    v_cakes_especes,
    v_cakes_carte,
    v_cakes_mobile,
    v_cakes_cheque,
    v_cakes_remb_especes,
    v_cakes_encaissements_ttc
  from cake_pays
  where pay_date = p_date
    and (
      p_site_id is null
      or pay_site_id = p_site_id
      or (pay_site_id is null and v_boutique_count <= 1)
    );

  with caution_mvts as (
    select
      coalesce((m->>'montant')::numeric, 0) as montant,
      lower(coalesce(m->>'type', '')) as mtype,
      lower(coalesce(m->>'mode', 'especes')) as mmode,
      coalesce(
        case when coalesce(m->>'site_id', '') ~* '^[0-9a-f-]{36}$' then (m->>'site_id')::uuid else null end,
        k.site_id
      ) as m_site_id,
      case
        when coalesce(m->>'date_dz', '') ~ '^\d{4}-\d{2}-\d{2}$' then (m->>'date_dz')::date
        when nullif(m->>'at', '') is not null then ((m->>'at')::timestamptz at time zone 'Africa/Algiers')::date
        else null
      end as m_date
    from public.cakes k
    cross join lateral jsonb_array_elements(
      case when jsonb_typeof(k.caution_mouvements) = 'array' then k.caution_mouvements else '[]'::jsonb end
    ) m
    where k.client_id = p_client
  )
  select
    coalesce(sum(case when mtype = 'encaissement' and mmode in ('especes', 'espèces', 'espece', 'cash', '') then montant else 0 end), 0),
    coalesce(sum(case when mtype = 'restitution' and mmode in ('especes', 'espèces', 'espece', 'cash', '') then montant else 0 end), 0)
  into v_cautions_enc_especes, v_cautions_rest_especes
  from caution_mvts
  where m_date = p_date
    and (
      p_site_id is null
      or m_site_id = p_site_id
      or (m_site_id is null and v_boutique_count <= 1)
    );

  if to_regclass('public.sorties_tiroir') is not null then
    select
      coalesce(sum(case when s.categorie in ('achat_marche', 'fournisseur') then s.montant_da else 0 end), 0),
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

  v_ca_net := round(v_ventes_brut - v_avoirs_ttc + v_cakes_encaissements_ttc, 2);
  v_especes_hors_timbre := round(
    v_ventes_especes
    - v_avoirs_especes
    + v_credits_especes
    + v_cakes_especes
    - v_cakes_remb_especes
    + v_cautions_enc_especes
    - v_cautions_rest_especes
    - v_sorties_total
    - v_avances_sal,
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
    'ca_brut_ttc_da', round(v_ventes_brut, 2),
    'avoirs_ttc_da', round(v_avoirs_ttc, 2),
    'cakes_acomptes_especes_da', round(v_cakes_acomptes_especes, 2),
    'cakes_soldes_especes_da', round(v_cakes_soldes_especes, 2),
    'cakes_encaissements_especes_da', round(v_cakes_especes, 2),
    'cakes_encaissements_carte_da', round(v_cakes_carte, 2),
    'cakes_encaissements_mobile_da', round(v_cakes_mobile, 2),
    'cakes_encaissements_cheque_da', round(v_cakes_cheque, 2),
    'cakes_remboursements_especes_da', round(v_cakes_remb_especes, 2),
    'cakes_encaissements_ttc_da', round(v_cakes_encaissements_ttc, 2),
    'cautions_encaissees_especes_da', round(v_cautions_enc_especes, 2),
    'cautions_restituees_especes_da', round(v_cautions_rest_especes, 2),
    'cautions_net_especes_da', round(v_cautions_enc_especes - v_cautions_rest_especes, 2),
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

-- ---------------------------------------------------------------------------
-- 2. M10 — `enregistrer_livraison_b2b` : vente scellée + stock FEFO + crédit
-- ---------------------------------------------------------------------------
create or replace function public.enregistrer_livraison_b2b(
  p_site_id uuid,
  p_client_nom text,
  p_telephone text,
  p_lignes jsonb,
  p_acompte_da numeric default 0,
  p_mode_acompte text default 'especes',
  p_client_ref text default null,
  p_pin_patron text default null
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
  v_nom text := left(btrim(coalesce(p_client_nom, '')), 140);
  v_tel text := left(btrim(coalesce(p_telephone, '')), 40);
  v_tel_digits text;
  v_tel_crm text := null;
  v_acompte numeric := round(greatest(0, coalesce(p_acompte_da, 0)), 2);
  v_mode text := lower(btrim(coalesce(p_mode_acompte, 'especes')));
  v_ref_clean text := left(regexp_replace(coalesce(nullif(btrim(p_client_ref), ''), ''), '[^a-zA-Z0-9_-]', '', 'g'), 56);
  v_ticket text;
  v_existing_sale record;
  v_existing_credit record;
  v_sale_res jsonb;
  v_sale_id uuid;
  v_credit_id uuid;
  v_total_ttc numeric;
  v_new_statut text;
  v_reglements jsonb := '[]'::jsonb;
begin
  if v_auth is null then raise exception 'Non authentifie.' using errcode = '42501'; end if;
  select u.client_id, u.role::text into v_client, v_role
    from public.utilisateurs u where u.auth_user_id = v_auth limit 1;
  if v_client is null then raise exception 'Compte introuvable.' using errcode = '42501'; end if;
  if v_role not in ('proprietaire', 'vendeur') then
    raise exception 'Livraison client pro reservee au proprietaire ou au vendeur.' using errcode = '42501';
  end if;
  if not coalesce((public.patisgest_verifier_acces_equipe()->>'autorise')::boolean, false) then
    raise exception 'Acces equipe suspendu.' using errcode = '42501';
  end if;
  perform public.patisgest_exiger_modules(array['caisse']);
  if p_site_id is null or not exists (
    select 1 from public.sites s where s.id = p_site_id and s.client_id = v_client
  ) then
    raise exception 'Site hors perimetre.' using errcode = '42501';
  end if;
  if not public.patisgest_site_autorise(p_site_id) then
    raise exception 'Site non autorise pour ce compte.' using errcode = '42501';
  end if;
  if length(v_nom) < 1 then
    raise exception 'Nom du client professionnel obligatoire.';
  end if;
  if v_mode not in ('especes', 'carte', 'mobile', 'cheque_virement') then
    raise exception 'Mode d''acompte invalide.';
  end if;
  if p_lignes is null or jsonb_typeof(p_lignes) <> 'array' or jsonb_array_length(p_lignes) < 1 then
    raise exception 'Au moins un article est requis pour la livraison.';
  end if;

  if v_ref_clean <> '' then
    v_ticket := 'B2B-' || v_ref_clean;
    perform pg_advisory_xact_lock(hashtextextended(v_client::text || ':b2b:' || v_ticket, 0));

    select v.id, v.numero, v.total_ttc
      into v_existing_sale
      from public.ventes v
     where v.client_id = v_client and v.ticket = v_ticket
     limit 1;

    if v_existing_sale.id is not null then
      select c.id, c.montant_total_da, c.montant_regle_da, c.statut
        into v_existing_credit
        from public.credits_clients c
       where c.client_id = v_client and c.vente_id = v_existing_sale.id
       order by c.created_at asc limit 1;

      return jsonb_build_object(
        'sale_id', v_existing_sale.id,
        'numero', v_existing_sale.numero,
        'credit_id', v_existing_credit.id,
        'total_ttc_da', round(coalesce(v_existing_sale.total_ttc, 0), 2),
        'acompte_da', round(coalesce(v_existing_credit.montant_regle_da, 0), 2),
        'reste_da', round(greatest(0, coalesce(v_existing_credit.montant_total_da, 0) - coalesce(v_existing_credit.montant_regle_da, 0)), 2),
        'statut', coalesce(v_existing_credit.statut, 'ouvert'),
        'duplicate', true
      );
    end if;
  else
    v_ticket := 'B2B-' || upper(substr(md5(gen_random_uuid()::text), 1, 16));
  end if;

  -- Ne passer le téléphone à CRM que s'il s'agit d'un mobile algérien valide.
  v_tel_digits := regexp_replace(v_tel, '[^0-9]', '', 'g');
  if v_tel_digits ~ '^0[567][0-9]{8}$' then
    v_tel_crm := '213' || substr(v_tel_digits, 2);
  elsif v_tel_digits ~ '^213[567][0-9]{8}$' then
    v_tel_crm := v_tel_digits;
  end if;

  v_sale_res := public.vendre_panier_complet(
    p_site_id,
    p_lignes,
    v_ticket,
    'cheque_virement',
    0,
    0,
    null,
    '[]'::jsonb,
    jsonb_build_object(
      'nomDebiteur', v_nom,
      'telephone', v_tel,
      'typeCompte', 'cafe_entreprise'
    ),
    v_tel_crm,
    p_pin_patron,
    null::date
  );

  v_sale_id := (v_sale_res->>'sale_id')::uuid;
  v_credit_id := (v_sale_res->>'creditId')::uuid;
  v_total_ttc := round(coalesce((v_sale_res->>'totalTTC')::numeric, 0), 2);

  if v_acompte > v_total_ttc then
    raise exception 'Acompte (% DA) superieur au total de la livraison (% DA).', v_acompte, v_total_ttc;
  end if;

  v_new_statut := case when v_acompte >= v_total_ttc then 'solde' else 'ouvert' end;
  if v_acompte > 0 then
    v_reglements := jsonb_build_array(jsonb_build_object(
      'montant_da', v_acompte,
      'mode', v_mode,
      'site_id', p_site_id::text,
      'note', 'Acompte livraison pro',
      'at', now(),
      'par', v_auth
    ));
  end if;

  update public.credits_clients
     set site_id = p_site_id,
         montant_regle_da = v_acompte,
         statut = v_new_statut,
         reglements = v_reglements,
         note = left('Livraison pro · ' || coalesce(v_sale_res->>'numero', v_ticket), 400),
         updated_at = now()
   where id = v_credit_id
     and client_id = v_client;

  return jsonb_build_object(
    'sale_id', v_sale_id,
    'numero', v_sale_res->>'numero',
    'credit_id', v_credit_id,
    'total_ttc_da', v_total_ttc,
    'acompte_da', v_acompte,
    'reste_da', round(greatest(0, v_total_ttc - v_acompte), 2),
    'statut', v_new_statut,
    'missing', coalesce((v_sale_res->>'missing')::numeric, 0),
    'duplicate', false
  );
end
$fn$;
revoke all on function public.enregistrer_livraison_b2b(uuid, text, text, jsonb, numeric, text, text, text) from public, anon, authenticated;
grant execute on function public.enregistrer_livraison_b2b(uuid, text, text, jsonb, numeric, text, text, text) to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 3. M10 — `enregistrer_retour_invendus_b2b` : avoirs réels + baisse créance
-- ---------------------------------------------------------------------------
create or replace function public.enregistrer_retour_invendus_b2b(
  p_credit_id uuid,
  p_lignes jsonb,
  p_motif text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $fn$
declare
  v_client uuid := public.patisgest_mon_client();
  v_role text := public.patisgest_mon_role();
  v_auth uuid := auth.uid();
  v_motif text := left(btrim(coalesce(p_motif, '')), 300);
  v_credit public.credits_clients%rowtype;
  v_line jsonb;
  v_art_id uuid;
  v_qte numeric;
  v_mode text;
  v_avoir_res jsonb;
  v_avoir_ttc numeric;
  v_total_avoir numeric := 0;
  v_avoirs jsonb := '[]'::jsonb;
  v_new_total numeric;
  v_new_statut text;
  v_new_note text;
begin
  if v_auth is null or v_client is null then
    raise exception 'Non authentifie.' using errcode = '42501';
  end if;
  if v_role is distinct from 'proprietaire' then
    raise exception 'Retour invendus client pro reserve au proprietaire.' using errcode = '42501';
  end if;
  if not coalesce((public.patisgest_verifier_acces_equipe()->>'autorise')::boolean, false) then
    raise exception 'Acces equipe suspendu.' using errcode = '42501';
  end if;
  perform public.patisgest_exiger_modules(array['caisse']);
  if length(v_motif) < 2 then
    raise exception 'Motif du retour obligatoire (2 caracteres minimum).';
  end if;
  if p_lignes is null or jsonb_typeof(p_lignes) <> 'array' or jsonb_array_length(p_lignes) < 1 then
    raise exception 'Au moins une ligne de retour est requise.';
  end if;

  select * into v_credit
    from public.credits_clients
   where id = p_credit_id and client_id = v_client
     for update;

  if not found then
    raise exception 'Creance client introuvable.' using errcode = 'P0001';
  end if;
  if v_credit.vente_id is null then
    raise exception 'Cette creance n''est pas liee a un bon de vente (retour article impossible).' using errcode = 'P0001';
  end if;
  if v_credit.statut = 'annule' then
    raise exception 'Cette creance est deja annulee.' using errcode = 'P0001';
  end if;

  for v_line in select value from jsonb_array_elements(p_lignes) loop
    v_art_id := (coalesce(v_line->>'articleId', v_line->>'article_id'))::uuid;
    v_qte := round(coalesce((v_line->>'qte')::numeric, 0), 4);
    v_mode := coalesce(nullif(btrim(v_line->>'mode'), ''), 'destruction');
    if v_mode not in ('destruction', 'remise_en_stock') then
      raise exception 'Mode de retour invalide (destruction ou remise_en_stock).';
    end if;
    if v_qte <= 0 then
      raise exception 'Quantite de retour invalide.';
    end if;

    v_avoir_res := public.enregistrer_avoir_article(
      v_credit.vente_id,
      v_mode,
      v_motif,
      v_qte,
      v_art_id
    );
    v_avoir_ttc := round(coalesce((v_avoir_res->>'total_ttc')::numeric, (v_avoir_res->>'totalTTC')::numeric, 0), 2);
    v_total_avoir := round(v_total_avoir + v_avoir_ttc, 2);
    v_avoirs := v_avoirs || jsonb_build_array(v_avoir_res);
  end loop;

  v_new_total := round(v_credit.montant_total_da - v_total_avoir, 2);
  if v_new_total < v_credit.montant_regle_da then
    raise exception 'Le retour (% DA) reduirait la creance sous le montant deja encaisse (% DA).',
      v_total_avoir, v_credit.montant_regle_da
      using errcode = 'P0001';
  end if;

  v_new_note := left(
    coalesce(nullif(v_credit.note, ''), '')
    || case when coalesce(v_credit.note, '') <> '' then ' · ' else '' end
    || 'Retour -' || v_total_avoir::text || ' DA (' || v_motif || ')',
    400
  );

  if v_new_total <= 0 then
    -- Contre-passation totale (credits_clients.montant_total_da > 0 requis par CHECK)
    v_new_statut := 'annule';
    update public.credits_clients
       set statut = 'annule',
           note = v_new_note,
           updated_at = now()
     where id = v_credit.id and client_id = v_client;
    v_new_total := 0;
  else
    v_new_statut := case when v_credit.montant_regle_da >= v_new_total then 'solde' else 'ouvert' end;
    update public.credits_clients
       set montant_total_da = v_new_total,
           statut = v_new_statut,
           note = v_new_note,
           updated_at = now()
     where id = v_credit.id and client_id = v_client;
  end if;

  return jsonb_build_object(
    'credit_id', v_credit.id,
    'avoir_total_da', v_total_avoir,
    'nouveau_total_da', v_new_total,
    'montant_regle_da', v_credit.montant_regle_da,
    'reste_da', round(greatest(0, v_new_total - v_credit.montant_regle_da), 2),
    'statut', v_new_statut,
    'avoirs', v_avoirs
  );
end
$fn$;
revoke all on function public.enregistrer_retour_invendus_b2b(uuid, jsonb, text) from public, anon, authenticated;
grant execute on function public.enregistrer_retour_invendus_b2b(uuid, jsonb, text) to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 4. M10 — `encaisser_reglement_fifo_client` : lettrage strict FIFO
-- ---------------------------------------------------------------------------
create or replace function public.encaisser_reglement_fifo_client(
  p_client_nom text,
  p_montant_da numeric,
  p_site_id uuid,
  p_mode_reglement text,
  p_note text default null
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
  v_nom_key text := lower(btrim(coalesce(p_client_nom, '')));
  v_montant numeric := round(coalesce(p_montant_da, 0), 2);
  v_mode text := lower(btrim(coalesce(p_mode_reglement, 'especes')));
  v_note text := left(btrim(coalesce(p_note, 'Reglement FIFO')), 200);
  v_total_reste numeric := 0;
  v_remaining numeric;
  v_row public.credits_clients%rowtype;
  v_row_reste numeric;
  v_take numeric;
  v_new_regle numeric;
  v_new_statut text;
  v_entry jsonb;
  v_allocs jsonb := '[]'::jsonb;
  v_now timestamptz := now();
begin
  if v_auth is null then raise exception 'Non authentifie.' using errcode = '42501'; end if;
  select u.client_id, u.role::text into v_client, v_role
    from public.utilisateurs u where u.auth_user_id = v_auth limit 1;
  if v_client is null then raise exception 'Compte introuvable.' using errcode = '42501'; end if;
  if v_role not in ('proprietaire', 'vendeur') then
    raise exception 'Encaissement credit reserve au proprietaire ou au vendeur.' using errcode = '42501';
  end if;
  if not coalesce((public.patisgest_verifier_acces_equipe()->>'autorise')::boolean, false) then
    raise exception 'Acces equipe suspendu.' using errcode = '42501';
  end if;
  perform public.patisgest_exiger_modules(array['caisse']);

  if v_nom_key = '' then raise exception 'Nom du client obligatoire.'; end if;
  if v_montant <= 0 or v_montant > 100000000 then raise exception 'Montant invalide.'; end if;
  if v_mode not in ('especes', 'carte', 'mobile', 'cheque_virement') then
    raise exception 'Mode de reglement invalide.';
  end if;
  if p_site_id is null or not exists (
    select 1 from public.sites s where s.id = p_site_id and s.client_id = v_client
  ) then
    raise exception 'Boutique obligatoire ou hors perimetre.' using errcode = '22023';
  end if;
  if not public.patisgest_site_autorise(p_site_id) then
    raise exception 'Boutique non autorisee pour ce compte.' using errcode = '42501';
  end if;

  -- Verrouiller toutes les lignes ouvertes du client dans l'ordre FIFO.
  perform 1
     from public.credits_clients cc
    where cc.client_id = v_client
      and cc.statut = 'ouvert'
      and lower(btrim(cc.nom_debiteur)) = v_nom_key
      for update;

  select coalesce(sum(greatest(0, cc.montant_total_da - cc.montant_regle_da)), 0)
    into v_total_reste
    from public.credits_clients cc
   where cc.client_id = v_client
     and cc.statut = 'ouvert'
     and lower(btrim(cc.nom_debiteur)) = v_nom_key;

  if v_total_reste <= 0 then
    raise exception 'Aucune creance ouverte pour ce client.' using errcode = 'P0001';
  end if;
  if v_montant > round(v_total_reste, 2) then
    raise exception 'Le montant (% DA) depasse le total du (% DA).', v_montant, round(v_total_reste, 2)
      using errcode = 'P0001';
  end if;

  v_remaining := v_montant;
  for v_row in
    select *
      from public.credits_clients cc
     where cc.client_id = v_client
       and cc.statut = 'ouvert'
       and lower(btrim(cc.nom_debiteur)) = v_nom_key
       and cc.montant_regle_da < cc.montant_total_da
     order by cc.created_at asc, cc.id asc
  loop
    exit when v_remaining <= 0;
    v_row_reste := round(greatest(0, v_row.montant_total_da - v_row.montant_regle_da), 2);
    v_take := round(least(v_remaining, v_row_reste), 2);
    if v_take <= 0 then continue; end if;

    v_new_regle := round(v_row.montant_regle_da + v_take, 2);
    v_new_statut := case when v_new_regle >= v_row.montant_total_da then 'solde' else 'ouvert' end;
    v_entry := jsonb_build_object(
      'montant_da', v_take,
      'mode', v_mode,
      'site_id', p_site_id::text,
      'note', v_note,
      'at', v_now,
      'par', v_auth
    );

    update public.credits_clients
       set montant_regle_da = v_new_regle,
           statut = v_new_statut,
           reglements = coalesce(reglements, '[]'::jsonb) || jsonb_build_array(v_entry),
           updated_at = v_now
     where id = v_row.id and client_id = v_client;

    v_allocs := v_allocs || jsonb_build_array(jsonb_build_object(
      'credit_id', v_row.id,
      'montant_da', v_take,
      'reste_da', round(greatest(0, v_row.montant_total_da - v_new_regle), 2),
      'statut', v_new_statut
    ));
    v_remaining := round(v_remaining - v_take, 2);
  end loop;

  return jsonb_build_object(
    'client_nom', btrim(p_client_nom),
    'montant_encaisse_da', v_montant,
    'mode', v_mode,
    'site_id', p_site_id,
    'reste_global_da', round(greatest(0, v_total_reste - v_montant), 2),
    'allocations', v_allocs
  );
end
$fn$;
revoke all on function public.encaisser_reglement_fifo_client(text, numeric, uuid, text, text) from public, anon, authenticated;
grant execute on function public.encaisser_reglement_fifo_client(text, numeric, uuid, text, text) to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 5. M10 — `enregistrer_paiement_dette_grossiste` : option tiroir atomique
-- ---------------------------------------------------------------------------
drop function if exists public.enregistrer_paiement_dette_grossiste(text, numeric, text, text);

create or replace function public.enregistrer_paiement_dette_grossiste(
  p_dette_id text,
  p_montant_da numeric,
  p_mode text,
  p_note text,
  p_depuis_tiroir boolean,
  p_site_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $fn$
declare
  v_client uuid := public.patisgest_mon_client();
  v_role text := public.patisgest_mon_role();
  v_auth uuid := auth.uid();
  v_row public.dettes_grossistes%rowtype;
  v_montant numeric := round(coalesce(p_montant_da, 0), 2);
  v_mode text := case when p_mode in ('especes', 'cheque', 'virement', 'baridimob', 'cheque_virement', 'mobile') then p_mode else 'especes' end;
  v_applied numeric;
  v_new_paid numeric;
  v_new_statut text;
  v_reglements jsonb;
  v_sortie_id text := null;
  v_today date := (now() at time zone 'Africa/Algiers')::date;
begin
  if v_auth is null or v_client is null then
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
  if v_applied <= 0 then
    raise exception 'Aucun solde restant sur cette dette.' using errcode = 'P0001';
  end if;

  if coalesce(p_depuis_tiroir, false) and v_mode = 'especes' then
    if p_site_id is null or not exists (
      select 1 from public.sites s where s.id = p_site_id and s.client_id = v_client
    ) then
      raise exception 'Boutique obligatoire pour imputer une sortie au tiroir-caisse.' using errcode = '22023';
    end if;
    v_sortie_id := 'FRN-' || substr(md5(v_client::text || ':' || v_row.id || ':' || clock_timestamp()::text || ':' || gen_random_uuid()::text), 1, 20);
    insert into public.sorties_tiroir (
      id, client_id, site_id, date_sortie, categorie, montant_da, libelle, auteur_id
    ) values (
      v_sortie_id,
      v_client,
      p_site_id::text,
      v_today,
      'fournisseur',
      v_applied,
      left('Reglement ' || v_row.fournisseur_nom || case when nullif(btrim(coalesce(p_note, '')), '') is not null then ' · ' || btrim(p_note) else '' end, 120),
      v_auth
    );
  end if;

  v_new_paid := round(least(v_row.montant_total_da, v_row.montant_regle_da + v_applied), 2);
  v_new_statut := case when v_new_paid >= v_row.montant_total_da then 'solde' else 'ouvert' end;
  v_reglements := coalesce(v_row.reglements, '[]'::jsonb) || jsonb_build_array(
    jsonb_strip_nulls(jsonb_build_object(
      'montantDa', v_applied,
      'mode', v_mode,
      'depuisTiroir', coalesce(p_depuis_tiroir, false) and v_mode = 'especes',
      'sortieTiroirId', v_sortie_id,
      'siteId', case when p_site_id is not null then p_site_id::text else null end,
      'note', left(btrim(coalesce(p_note, '')), 140),
      'at', now()
    ))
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
    'montant_applique_da', v_applied,
    'montant_regle_da', v_new_paid,
    'reste_da', round(greatest(0, v_row.montant_total_da - v_new_paid), 2),
    'statut', v_new_statut,
    'sortie_tiroir_id', v_sortie_id
  );
end
$fn$;
revoke all on function public.enregistrer_paiement_dette_grossiste(text, numeric, text, text, boolean, uuid) from public, anon, authenticated;
grant execute on function public.enregistrer_paiement_dette_grossiste(text, numeric, text, text, boolean, uuid) to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 6. M10 — Vue unifiée des dettes fournisseurs (propriétaire uniquement via RLS)
-- ---------------------------------------------------------------------------
create or replace view public.vue_dettes_fournisseurs_unifiee
with (security_invoker = true) as
select
  dg.id as id,
  dg.client_id as client_id,
  'grossiste'::text as source,
  dg.fournisseur_nom as fournisseur_nom,
  dg.telephone as telephone,
  dg.categorie as categorie,
  dg.montant_total_da as montant_total_da,
  dg.montant_regle_da as montant_regle_da,
  round(greatest(0, dg.montant_total_da - dg.montant_regle_da), 2) as reste_da,
