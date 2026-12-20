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
