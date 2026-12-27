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
-- 3. Lot A (ML-20) : vendre_panier_complet fidèle au hors-ligne
--    - p_date_vente_originale (date, bornée à [today_algiers - 7j, today_algiers])
--    - pu_fige / puFige / prix_ttc_fige / prixTtcFige honorés sans changer le ticket client
--    - trace automatique dans ventes.lignes + journal_audit en cas d'écart prix catalogue
--    Surcharge 12 args (sans default) + wrappers 11 args & 10 args (zéro ambiguïté)
-- ---------------------------------------------------------------------------
drop function if exists public.vendre_panier_complet(uuid, jsonb, text, text, numeric, numeric, text, jsonb, jsonb, text, text, date);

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
  p_pin_patron text,
  p_date_vente_originale date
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
  v_auteur_email text;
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
  v_date_vente date;
  v_item record;
  v_art record;
  v_pu_ht numeric;
  v_cat_ttc numeric;
  v_ecart_ligne numeric := 0;
  v_ecart_prix_total numeric := 0;
  v_ecarts_prix jsonb := '[]'::jsonb;
  v_has_pu_fige boolean := false;
  v_ligne_obj jsonb;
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
  select u.role::text,
         coalesce(nullif(btrim(u.nom), ''), 'Vendeur'),
         coalesce(nullif(btrim(u.email), ''), 'inconnu')
    into v_role, v_auteur_nom, v_auteur_email
    from public.utilisateurs u
   where u.auth_user_id = v_auth
   limit 1;

  if p_site_id is null then raise exception 'Site obligatoire.'; end if;
  if length(v_ticket) < 1 or length(v_ticket) > 80 then raise exception 'Ticket invalide.'; end if;

  if p_date_vente_originale is not null then
    if p_date_vente_originale > v_today or p_date_vente_originale < (v_today - 7) then
      raise exception 'Date de vente hors-ligne hors fenetre autorisee (7 jours max).';
    end if;
    v_date_vente := p_date_vente_originale;
  else
    v_date_vente := v_today;
  end if;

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

  select v.id, v.numero, v.date_vente, v.total_ht, v.total_ttc, v.mode_paiement, v.site_id, v.source,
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
      'sale_id', v_existing.id, 'numero', v_existing.numero, 'dateVente', v_existing.date_vente,
      'duplicate', true, 'missing', 0,
      'totalHT', v_existing.total_ht, 'totalTTC', v_existing.total_ttc,
      'remiseDa', v_existing.remise_da, 'emballageDa', v_existing.emballage_da,
      'timbreFiscalDa', coalesce(v_existing.timbre_fiscal_da, 0),
      'ecartPrixFigeTotalDa', 0,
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
      v_client, p_site_id, v_numero, v_ticket, v_date_vente, 'caisse', v_mode,
      v_is_credit, v_remise_da, v_emballage_da, v_emb_label, v_splits,
      '[]'::jsonb, '[]'::jsonb, 0, 0
    )
    returning id into v_sale_id;
  exception when unique_violation then
    select v.id, v.numero, v.date_vente, v.total_ht, v.total_ttc, v.mode_paiement, v.site_id, v.source,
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
      'sale_id', v_existing.id, 'numero', v_existing.numero, 'dateVente', v_existing.date_vente,
      'duplicate', true, 'missing', 0,
      'totalHT', coalesce(v_existing.total_ht, 0), 'totalTTC', coalesce(v_existing.total_ttc, 0),
      'remiseDa', coalesce(v_existing.remise_da, 0), 'emballageDa', coalesce(v_existing.emballage_da, 0),
      'timbreFiscalDa', coalesce(v_existing.timbre_fiscal_da, 0),
      'ecartPrixFigeTotalDa', 0,
      'modePaiement', v_existing.mode_paiement, 'lots', '[]'::jsonb
    );
  end;

  for v_item in
    select
      (coalesce(x->>'articleId', x->>'article_id'))::uuid as article_id,
      round(sum((x->>'qte')::numeric), 4) as qte,
      max(nullif(btrim(coalesce(x->>'puFige', x->>'pu_fige', '')), '')::numeric) as pu_fige_ht,
      max(nullif(btrim(coalesce(x->>'prixTtcFige', x->>'prix_ttc_fige', '')), '')::numeric) as prix_ttc_fige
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

    v_has_pu_fige := false;
    if v_item.pu_fige_ht is not null then
      if v_item.pu_fige_ht <= 0 or v_item.pu_fige_ht > 100000000 then
        raise exception 'Prix unitaire fige invalide.';
      end if;
      v_pu_ht := round(v_item.pu_fige_ht, 4);
      v_has_pu_fige := true;
    elsif v_item.prix_ttc_fige is not null then
      if v_item.prix_ttc_fige <= 0 or v_item.prix_ttc_fige > 100000000 then
        raise exception 'Prix TTC fige invalide.';
      end if;
      v_pu_ht := round(v_item.prix_ttc_fige / (1 + v_art.tva / 100), 4);
      v_has_pu_fige := true;
    else
      v_pu_ht := v_art.pv_ht;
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
      values (v_client, v_art.id, r.id, p_site_id, 'vente', -v_take, v_pu_ht, v_ticket, 'Vente');
    end loop;

    if v_remaining > 0 then
      v_line_missing := v_remaining;
      v_missing_total := round(v_missing_total + v_remaining, 4);
      insert into public.mouvements (client_id, article_id, lot_id, site_id, type, qte, pu, ref, motif)
      values (v_client, v_art.id, null, p_site_id, 'vente', -v_remaining, v_pu_ht, v_ticket, 'Vente sans stock');
      v_manquants := v_manquants || jsonb_build_object('articleId', v_art.id, 'qty', v_remaining);
    end if;

    if v_item.prix_ttc_fige is not null and v_item.pu_fige_ht is null then
      v_line_ttc := round(v_item.qte * v_item.prix_ttc_fige, 2);
      v_line_ht := round(v_line_ttc / (1 + v_art.tva / 100), 2);
    else
      v_line_ht := round(v_item.qte * v_pu_ht, 2);
      v_line_ttc := round(v_item.qte * v_pu_ht * (1 + v_art.tva / 100), 2);
    end if;

    v_total_ht := round(v_total_ht + v_line_ht, 2);
    v_total_ttc := round(v_total_ttc + v_line_ttc, 2);
    v_prod_ttc := round(v_prod_ttc + v_line_ttc, 2);

    v_ligne_obj := jsonb_build_object(
      'articleId', v_art.id, 'code', v_art.code, 'nom', v_art.nom,
      'qty', v_item.qte, 'pu', v_pu_ht, 'tva', v_art.tva,
      'totalHT', v_line_ht, 'totalTTC', v_line_ttc,
      'ht', v_line_ht, 'ttc', v_line_ttc,
      'lots', v_consumed, 'missing', v_line_missing
    );

    if v_has_pu_fige then
      v_cat_ttc := round(v_item.qte * v_art.pv_ht * (1 + v_art.tva / 100), 2);
      v_ecart_ligne := round(v_line_ttc - v_cat_ttc, 2);
      if abs(v_ecart_ligne) > 0.01 then
        v_ecart_prix_total := round(v_ecart_prix_total + v_ecart_ligne, 2);
        v_ecarts_prix := v_ecarts_prix || jsonb_build_object(
          'articleId', v_art.id,
          'nom', v_art.nom,
          'qte', v_item.qte,
          'puCatalogueHt', v_art.pv_ht,
          'puFigeHt', v_pu_ht,
          'ecartTtcDa', v_ecart_ligne
        );
        v_ligne_obj := v_ligne_obj || jsonb_build_object(
          'puCatalogue', v_art.pv_ht,
          'puFige', v_pu_ht,
          'ecartPrixFigeDa', v_ecart_ligne
        );
      end if;
    end if;

    v_lignes_out := v_lignes_out || v_ligne_obj;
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

  if jsonb_array_length(v_ecarts_prix) > 0 and to_regclass('public.journal_audit') is not null then
    insert into public.journal_audit (
      client_id, acteur_id, acteur_email, action, table_cible, ligne_id, details
    ) values (
      v_client, v_auth, v_auteur_email, 'VENTE_HORS_LIGNE_ECART_PRIX', 'ventes', v_sale_id,
      jsonb_build_object(
        'ticket', v_ticket,
        'numero', v_numero,
        'date_vente', v_date_vente,
        'ecart_total_ttc_da', v_ecart_prix_total,
        'lignes', v_ecarts_prix
      )
    );
  end if;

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
             dernier_achat = greatest(coalesce(dernier_achat, v_date_vente), v_date_vente),
             updated_at = now()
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
    'sale_id', v_sale_id, 'numero', v_numero, 'dateVente', v_date_vente,
    'duplicate', false, 'missing', v_missing_total,
    'totalHT', round(v_net_ht, 2), 'totalTTC', round(v_net_ttc, 2),
    'remiseDa', v_remise_da, 'emballageDa', v_emballage_da,
    'timbreFiscalDa', coalesce(v_timbre_da, 0),
    'ecartPrixFigeTotalDa', v_ecart_prix_total,
    'modePaiement', v_mode, 'lines', jsonb_array_length(v_lignes_out),
    'lots', v_all_lots, 'creditId', v_debt.id
  );
end
$function$;
revoke all on function public.vendre_panier_complet(uuid, jsonb, text, text, numeric, numeric, text, jsonb, jsonb, text, text, date) from public, anon, authenticated;
grant execute on function public.vendre_panier_complet(uuid, jsonb, text, text, numeric, numeric, text, jsonb, jsonb, text, text, date) to authenticated, service_role;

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
begin
  return public.vendre_panier_complet(
    p_site_id, p_lignes, p_ticket, p_mode_paiement,
    p_remise_da, p_emballage_da, p_emballage_libelle,
    p_paiements_detail, p_credit, p_telephone, p_pin_patron, null::date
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
    p_paiements_detail, p_credit, p_telephone, null::text, null::date
  );
end
$function$;
revoke all on function public.vendre_panier_complet(uuid, jsonb, text, text, numeric, numeric, text, jsonb, jsonb, text) from public, anon, authenticated;
grant execute on function public.vendre_panier_complet(uuid, jsonb, text, text, numeric, numeric, text, jsonb, jsonb, text) to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 4. Lot C (Track 5.1) : importer_pack_patisserie_dz complet (19 produits + 16 matières),
--    persistance clients.regime_fiscal (IFU vs REEL) & option p_stock_depart
-- ---------------------------------------------------------------------------
drop function if exists public.importer_pack_patisserie_dz(text, text);
drop function if exists public.importer_pack_patisserie_dz(text, text, boolean);

create or replace function public.importer_pack_patisserie_dz(
  p_activite text default 'mixte',
  p_tva text default 'ifu_0',
  p_stock_depart boolean default false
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
  v_activite text := case when p_activite = 'cake_design' then 'cake_shop' else coalesce(p_activite, 'mixte') end;
  v_tva text := case
    when p_tva in ('ifu_0', 'exonere', 'IFU') then 'ifu_0'
    when p_tva in ('reel_dz', 'reel', 'REEL') then 'reel_dz'
    else coalesce(p_tva, '')
  end;
  v_regime_fiscal text;
  v_total integer := 0;
  v_imported integer := 0;
  v_produits integer := 0;
  v_matieres integer := 0;
  v_site_id uuid;
  v_lots_init integer := 0;
  v_stock_init boolean := false;
  v_today date := (now() at time zone 'Africa/Algiers')::date;
begin
  if v_auth is null then
    raise exception 'Non authentifie.';
  end if;
  select u.client_id, u.role::text into v_client, v_role
    from public.utilisateurs u
   where u.auth_user_id = v_auth
   limit 1;
  if v_client is null then
    raise exception 'Compte introuvable.';
  end if;
  if v_role <> 'proprietaire' then
    raise exception 'Reserve au proprietaire.';
  end if;
  if v_activite not in ('mixte', 'boulangerie', 'viennoiserie', 'patisserie', 'cake_shop') then
    raise exception 'Activite invalide.';
  end if;
  if v_tva not in ('ifu_0', 'reel_dz') then
    raise exception 'Regime TVA invalide.';
  end if;

  v_regime_fiscal := case when v_tva = 'ifu_0' then 'IFU' else 'REEL' end;

  update public.clients c
     set regime_fiscal = v_regime_fiscal
   where c.id = v_client;

  with pack(code, nom, niveau, unite, seuil, prix_da, tva_reel, secteur) as (
    values
    -- 19 produits finis DZ (6 boulangerie, 4 viennoiserie, 6 pâtisserie, 3 cake_shop)
    ('PF-BGO', 'Baguette ordinaire (subventionnée)', 'produit', 'pcs', 100, 10, 0, 'boulangerie'),
    ('PF-BAG', 'Baguette améliorée / traditionnelle', 'produit', 'pcs', 60, 15, 0, 'boulangerie'),
    ('PF-PCM', 'Pain complet / céréales', 'produit', 'pcs', 20, 50, 9, 'boulangerie'),
    ('PF-KHD', 'Khobz Dar / Pain maison', 'produit', 'pcs', 20, 70, 9, 'boulangerie'),
    ('PF-MAT', 'Matlouh traditionnel', 'produit', 'pcs', 20, 60, 9, 'boulangerie'),
    ('PF-SND', 'Pain sandwich / Burger', 'produit', 'pcs', 30, 40, 9, 'boulangerie'),
    ('PF-BRI', 'Brioche artisanale', 'produit', 'pcs', 12, 160, 19, 'viennoiserie'),
    ('PF-CRO', 'Croissant au beurre', 'produit', 'pcs', 24, 60, 19, 'viennoiserie'),
    ('PF-PAC', 'Pain au chocolat', 'produit', 'pcs', 24, 70, 19, 'viennoiserie'),
    ('PF-CHP', 'Chausson aux pommes', 'produit', 'pcs', 12, 90, 19, 'viennoiserie'),
    ('PF-MIL', 'Mille-feuille vanille', 'produit', 'pcs', 12, 180, 19, 'patisserie'),
    ('PF-ECL', 'Éclair au chocolat', 'produit', 'pcs', 12, 200, 19, 'patisserie'),
    ('PF-TAR', 'Tartelette fruits', 'produit', 'pcs', 10, 240, 19, 'patisserie'),
    ('PF-BAK', 'Baklawa amandes', 'produit', 'kg', 3, 3200, 19, 'patisserie'),
    ('PF-MAK', 'Makrout el louz / miel', 'produit', 'kg', 4, 1800, 19, 'patisserie'),
    ('PF-KAL', 'Kalb El Louz', 'produit', 'pcs', 20, 120, 19, 'patisserie'),
    ('PF-ANN', 'Gâteau anniversaire (10 parts)', 'produit', 'pcs', 2, 3800, 19, 'cake_shop'),
    ('PF-BEN', 'Bento Cake personnalisé', 'produit', 'pcs', 4, 1600, 19, 'cake_shop'),
    ('PF-CUP', 'Boîte 6 Cupcakes décorés', 'produit', 'boîte', 4, 1200, 19, 'cake_shop'),
    -- 16 matières premières DZ
    ('MP-FSB', 'Farine subventionnée (sac 50 kg)', 'matiere', 'kg', 100, 20, 0, 'boulangerie'),
    ('MP-FAR', 'Farine libre T45 / T55 pâtissière', 'matiere', 'kg', 25, 95, 9, 'commun'),
    ('MP-SEM', 'Semoule fine / moyenne / grosse', 'matiere', 'kg', 25, 115, 9, 'commun'),
    ('MP-LEV', 'Levure boulangère fraîche', 'matiere', 'kg', 3, 420, 9, 'boulangerie'),
    ('MP-AME', 'Améliorant pain boulanger', 'matiere', 'kg', 2, 1400, 19, 'boulangerie'),
    ('MP-BEU', 'Beurre de tourage / pâtissier', 'matiere', 'kg', 10, 950, 19, 'commun'),
    ('MP-SME', 'Smen / Beurre clarifié', 'matiere', 'kg', 5, 1200, 19, 'patisserie'),
    ('MP-SUC', 'Sucre cristallisé', 'matiere', 'kg', 15, 110, 9, 'commun'),
    ('MP-LAI', 'Lait entier', 'matiere', 'L', 12, 90, 9, 'commun'),
    ('MP-OEU', 'Œufs frais (plateau 30)', 'matiere', 'pcs', 60, 22, 9, 'commun'),
    ('MP-AMA', 'Amandes blanchies / mondées', 'matiere', 'kg', 5, 2050, 19, 'patisserie'),
    ('MP-PIS', 'Pistaches décortiquées', 'matiere', 'kg', 2, 3600, 19, 'patisserie'),
    ('MP-MIE', 'Miel pur', 'matiere', 'kg', 4, 750, 9, 'patisserie'),
    ('MP-MAZ', 'Eau de fleur d''oranger (Mazhar)', 'matiere', 'L', 4, 320, 19, 'patisserie'),
    ('MP-CHO', 'Chocolat noir pâtissier', 'matiere', 'kg', 4, 1800, 19, 'commun'),
    ('MP-CRE', 'Crème fraîche 35 %', 'matiere', 'L', 6, 780, 19, 'commun')
  ),
  selection as (
    select
      code,
      nom,
      niveau,
      unite,
      seuil::numeric(12,3) as seuil,
      case
        when v_tva = 'ifu_0' then prix_da::numeric
        else round((prix_da::numeric / (1 + tva_reel::numeric / 100))::numeric, 2)
      end as pv_ht,
      case when v_tva = 'ifu_0' then 0 else tva_reel end::numeric(5,2) as tva
    from pack
    where v_activite = 'mixte' or secteur = 'commun' or secteur = v_activite
  ),
  insere as (
    insert into public.articles (
      client_id, code, nom, niveau, unite, seuil, pv_ht, tva, allergenes, traces
    )
    select v_client, code, nom, niveau, unite, seuil, pv_ht, tva,
           '{}'::text[], '{}'::text[]
      from selection
    on conflict (client_id, code) do nothing
    returning 1
  )
  select
    (select count(*)::int from selection),
    (select count(*)::int from insere),
    (select count(*)::int from selection where niveau = 'produit'),
    (select count(*)::int from selection where niveau = 'matiere')
    into v_total, v_imported, v_produits, v_matieres;

  if coalesce(p_stock_depart, false) then
    select s.id into v_site_id
      from public.sites s
     where s.client_id = v_client
     order by (s.type = 'boutique') desc, s.created_at asc
     limit 1;

    if v_site_id is not null then
      with init_lots as (
        insert into public.lots (
          client_id, article_id, site_id, numero, qte_init, qte_rest, pu, date_reception, ref
        )
        select
          v_client,
          a.id,
          v_site_id,
          'INIT-' || a.code,
          greatest(coalesce(a.seuil, 1), 1),
          greatest(coalesce(a.seuil, 1), 1),
          coalesce(a.pv_ht, 0),
          v_today,
          'stock-depart-pack-dz'
        from public.articles a
        where a.client_id = v_client
          and a.code like any (array['PF-%', 'MP-%'])
          and not exists (
            select 1 from public.lots l
             where l.client_id = v_client and l.article_id = a.id
          )
        on conflict do nothing
        returning 1
      )
      select count(*)::int into v_lots_init from init_lots;

      update public.clients c
         set stock_initialise = true
       where c.id = v_client;
    end if;
  end if;

  select coalesce(c.stock_initialise, false)
    into v_stock_init
    from public.clients c
   where c.id = v_client;

  return jsonb_build_object(
    'ok', true,
    'imported', v_imported,
    'total', v_total,
    'produits', v_produits,
    'matieres', v_matieres,
    'client_id', v_client,
    'activite', v_activite,
    'tva', v_tva,
    'regime_fiscal', v_regime_fiscal,
    'stock_initialise', v_stock_init,
    'lots_initiaux', v_lots_init
  );
end;
$fn$;
revoke all on function public.importer_pack_patisserie_dz(text, text, boolean) from public, anon, authenticated;
grant execute on function public.importer_pack_patisserie_dz(text, text, boolean) to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 5. Bump app_schema_version -> 74
-- ---------------------------------------------------------------------------
insert into public.app_schema_version (id, version) values (1, 74)
on conflict (id) do update
  set version = greatest(public.app_schema_version.version, excluded.version),
      applique_le = now();

-- ===== 75-hotfix-pilote-securite-caisse.sql =====
-- Migration 75 — Hotfix 3.1 Pre-Flight Pilote Mono-Site (PâtisGest)
--
-- Corrige de manière 100 % idempotente les 2 anomalies SQL détectées lors du
-- contrôle pre-flight avant déploiement pilote :
--   1. Suppression de l'ancienne surcharge 2 arguments de
--      public.importer_pack_patisserie_dz(text, text) qui entrait en collision
--      avec la surcharge 3 arguments (text, text, boolean default false) livrée
--      en migration 74 lors d'un appel à 2 paramètres.
--   2. Alignement du marqueur idempotent dans public.valider_tiroir_jour sur
--      la forme attendue par le garde-fou historique 62-suite-pro-dz.sql afin
--      qu'un rejeu SQL n'injecte jamais une double déduction des avances
--      salariales déjà prises en compte par patisgest_synthese_jour_caisse.
--   3. Incrémentation app_schema_version -> 75.

-- ---------------------------------------------------------------------------
-- 1. Supprimer la surcharge 2 arguments obsolète d'importer_pack_patisserie_dz
--    (la version 3 arguments avec default false de la migration 74 couvre les
--    appels à 2 comme à 3 arguments sans ambiguïté PostgreSQL).
-- ---------------------------------------------------------------------------
drop function if exists public.importer_pack_patisserie_dz(text, text);

-- ---------------------------------------------------------------------------
-- 2. Restaurer le marqueur idempotent exact dans valider_tiroir_jour
--    (évite toute double déduction d'avances_tiroir_jour en cas de rejeu 62)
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
    'cakes_encaissements_especes_da', (v_syn->>'cakes_encaissements_especes_da')::numeric,
    'cakes_remboursements_especes_da', (v_syn->>'cakes_remboursements_especes_da')::numeric,
    'cakes_encaissements_ttc_da', (v_syn->>'cakes_encaissements_ttc_da')::numeric,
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

-- ---------------------------------------------------------------------------
-- 3. Bump app_schema_version -> 75
-- ---------------------------------------------------------------------------
insert into public.app_schema_version (id, version) values (1, 75)
on conflict (id) do update
  set version = greatest(public.app_schema_version.version, excluded.version),
      applique_le = now();

-- ===== 76-patch-pre-pilote.sql =====
-- =============================================================================
-- Migration 76 — PATCH PRÉ-PILOTE CHIRURGICAL (Fermeture régressions & bloqueurs mono-site)
-- =============================================================================
-- 1. RT-01 / ML-01 : Fermeture backdoor prixTtcFige / puFige vendeur dans vendre_panier_complet
--    (PIN patron obligatoire + alerte notifications_patron dédiée 'ecart_prix_vendeur').
-- 2. RT-04         : Révocation EXECUTE restaurer_sauvegarde(jsonb) pour authenticated/anon/public
--    (strictement service_role), protection des tables fiscales scellées (ventes, avoirs, clotures)
--    sur tenant actif, et RPC admin patisgest_restaurer_sauvegarde_admin.
-- 3. RT-02 & RT-03 : Plafond sorties_tiroir vendeur par défaut à 0 DA (+ PIN patron via
--    enregistrer_sortie_tiroir_securisee), garde crédit POS vendeur (client enregistré/autorisé
--    + plafond_credit_vendeur_da ou PIN patron + alerte notifications_patron 'credit_vendeur').
-- 4. RT-06         : Révocation INSERT/UPDATE/DELETE labo sur pointages_express (réservé propriétaire).
-- 5. ML-10         : Traçabilité caution_presentoir_da (caution_mouvements non-CA) remontée dans
--    patisgest_synthese_jour_caisse / valider_tiroir_jour.
-- 6. ML-04         : Stock de départ pack DZ produits finis valorisé à 50 % du PV HT (jamais 100 %).
-- 7. ML-05         : Coût unitaire standard OF basé sur qte_prevue (zéro double comptage +25 %).
-- 8. Version schéma : 76.
-- 9. Règlement assistant V68 : site obligatoire (résolution unique en mono-site), reçu durable.
-- 10. Inventaire physique : transaction de lot et rejeu idempotent (ML-01).
-- =============================================================================

-- ---------------------------------------------------------------------------
-- 1. RT-02 & RT-03 : Colonnes & défauts anti-vol caisse (0 DA par défaut)
-- ---------------------------------------------------------------------------
alter table public.clients
  alter column plafond_sortie_vendeur_da set default 0;

alter table public.clients
  alter column plafond_sorties_jour_vendeur_da set default 0;

alter table public.clients
  add column if not exists plafond_credit_vendeur_da numeric(12,2) not null default 0;

alter table public.clients
  drop constraint if exists clients_plafond_credit_vendeur_da_check;

alter table public.clients
  add constraint clients_plafond_credit_vendeur_da_check
  check (plafond_credit_vendeur_da >= 0 and plafond_credit_vendeur_da <= 50000000);

-- Sécuriser les tenants pré-pilote non encore configurés (sans PIN patron)
update public.clients
   set plafond_sortie_vendeur_da = 0,
       plafond_sorties_jour_vendeur_da = 0
 where pin_patron_hash is null
   and plafond_sortie_vendeur_da = 2000
   and plafond_sorties_jour_vendeur_da = 5000;

-- Élargir les contraintes notifications_patron pour ecart_prix_vendeur et credit_vendeur
do $$
begin
  if to_regclass('public.notifications_patron') is not null then
    alter table public.notifications_patron
      drop constraint if exists notifications_patron_type_chk;
    alter table public.notifications_patron
      add constraint notifications_patron_type_chk
      check (type in (
        'nouveau_prix_employe',
        'prix_trop_bas',
        'sortie_tiroir_vendeur',
        'remise_vendeur',
        'ecart_prix_vendeur',
        'credit_vendeur'
      ));

    alter table public.notifications_patron
      drop constraint if exists notifications_patron_cible_type_chk;
    alter table public.notifications_patron
      add constraint notifications_patron_cible_type_chk
      check (cible_type in (
        'recette_libre',
        'article',
        'cake',
        'nouveau_produit',
        'sortie_tiroir',
        'vente',
        'credit'
      ));
  end if;
end $$;

drop function if exists public.configurer_securite_caisse(text, numeric, numeric, numeric, boolean);
drop function if exists public.configurer_securite_caisse(text, numeric, numeric, numeric, boolean, numeric);

create or replace function public.configurer_securite_caisse(
  p_pin_patron text default null,
  p_plafond_remise_vendeur_pct numeric default null,
  p_plafond_sortie_vendeur_da numeric default null,
  p_plafond_sorties_jour_vendeur_da numeric default null,
  p_encaisser_timbre_fiscal boolean default null,
  p_plafond_credit_vendeur_da numeric default null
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
  v_pin_clean text := btrim(coalesce(p_pin_patron, ''));
  v_pin_salt text;
  v_pin_hash text;
  v_row record;
begin
  if v_auth is null then
    raise exception 'Non authentifie.' using errcode = '42501';
  end if;

  select u.client_id, u.role::text
    into v_client, v_role
    from public.utilisateurs u
   where u.auth_user_id = v_auth
   limit 1;

  if v_client is null or v_role <> 'proprietaire' then
    raise exception 'Configuration securite caisse reservee au proprietaire.' using errcode = '42501';
  end if;

  if p_plafond_remise_vendeur_pct is not null
     and (p_plafond_remise_vendeur_pct < 0 or p_plafond_remise_vendeur_pct > 100) then
    raise exception 'Plafond remise vendeur invalide (0 a 100 %%).';
  end if;
  if p_plafond_sortie_vendeur_da is not null
     and (p_plafond_sortie_vendeur_da < 0 or p_plafond_sortie_vendeur_da > 10000000) then
    raise exception 'Plafond sortie vendeur invalide.';
  end if;
  if p_plafond_sorties_jour_vendeur_da is not null
     and (p_plafond_sorties_jour_vendeur_da < 0 or p_plafond_sorties_jour_vendeur_da > 50000000) then
    raise exception 'Plafond journalier sorties vendeur invalide.';
  end if;
  if p_plafond_credit_vendeur_da is not null
     and (p_plafond_credit_vendeur_da < 0 or p_plafond_credit_vendeur_da > 50000000) then
    raise exception 'Plafond credit vendeur invalide.';
  end if;

  if length(v_pin_clean) > 0 then
    if length(v_pin_clean) < 4 or length(v_pin_clean) > 32 then
      raise exception 'Le code PIN patron doit contenir entre 4 et 32 caracteres.';
    end if;
    v_pin_salt := replace(gen_random_uuid()::text, '-', '');
    v_pin_hash := 'sha256$' || v_pin_salt || '$' || public.patisgest_sha256_hex(v_pin_salt || ':' || v_client::text || ':' || v_pin_clean);
  end if;

  update public.clients c
     set pin_patron_hash = coalesce(v_pin_hash, c.pin_patron_hash),
         plafond_remise_vendeur_pct = coalesce(round(p_plafond_remise_vendeur_pct, 2), c.plafond_remise_vendeur_pct),
         plafond_sortie_vendeur_da = coalesce(round(p_plafond_sortie_vendeur_da, 2), c.plafond_sortie_vendeur_da),
         plafond_sorties_jour_vendeur_da = coalesce(round(p_plafond_sorties_jour_vendeur_da, 2), c.plafond_sorties_jour_vendeur_da),
         plafond_credit_vendeur_da = coalesce(round(p_plafond_credit_vendeur_da, 2), c.plafond_credit_vendeur_da),
         encaisser_timbre_fiscal = coalesce(p_encaisser_timbre_fiscal, c.encaisser_timbre_fiscal)
   where c.id = v_client
  returning
    c.plafond_remise_vendeur_pct,
    c.plafond_sortie_vendeur_da,
    c.plafond_sorties_jour_vendeur_da,
    c.plafond_credit_vendeur_da,
    c.encaisser_timbre_fiscal,
    (c.pin_patron_hash is not null) as pin_configure
  into v_row;

  return jsonb_build_object(
    'plafond_remise_vendeur_pct', v_row.plafond_remise_vendeur_pct,
    'plafond_sortie_vendeur_da', v_row.plafond_sortie_vendeur_da,
    'plafond_sorties_jour_vendeur_da', v_row.plafond_sorties_jour_vendeur_da,
    'plafond_credit_vendeur_da', v_row.plafond_credit_vendeur_da,
    'encaisser_timbre_fiscal', v_row.encaisser_timbre_fiscal,
    'pin_configure', v_row.pin_configure
  );
end
$fn$;
revoke all on function public.configurer_securite_caisse(text, numeric, numeric, numeric, boolean, numeric) from public, anon, authenticated;
grant execute on function public.configurer_securite_caisse(text, numeric, numeric, numeric, boolean, numeric) to authenticated, service_role;

-- Garde trigger sorties_tiroir : plafond par défaut 0 DA + support déblocage PIN vérifié serveur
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
  v_plafond_sortie numeric := 0;
  v_plafond_jour numeric := 0;
  v_deja_jour numeric := 0;
  v_motif text;
  v_pin_ok boolean := (coalesce(current_setting('patisgest.sortie_pin_valide', true), '') = '1');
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

    select coalesce(c.plafond_sortie_vendeur_da, 0),
           coalesce(c.plafond_sorties_jour_vendeur_da, 0)
      into v_plafond_sortie, v_plafond_jour
      from public.clients c
     where c.id = new.client_id;

    if not v_pin_ok then
      if coalesce(new.montant_da, 0) > v_plafond_sortie then
        raise exception 'Sortie tiroir vendeur plafonnee a % DA par operation (demande : % DA). Code PIN patron requis.',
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
        raise exception 'Plafond journalier de sorties tiroir vendeur depasse (% DA / % DA max). Code PIN patron requis.',
          round(v_deja_jour + coalesce(new.montant_da, 0), 2), v_plafond_jour
          using errcode = '42501';
      end if;
    end if;

    if to_regclass('public.notifications_patron') is not null then
      insert into public.notifications_patron (
        client_id, type, severite, cible_type, cible_id, nom_produit, categorie,
        prix_saisi_da, auteur_id, auteur_nom, message
      ) values (
        new.client_id,
        'sortie_tiroir_vendeur',
        case when v_pin_ok or coalesce(new.montant_da, 0) >= greatest(1000::numeric, v_plafond_sortie * 0.75) then 'warning' else 'info' end,
        'sortie_tiroir',
        coalesce(new.id, ''),
        left('Sortie tiroir : ' || v_motif, 160),
        coalesce(new.categorie, 'achat_marche'),
        round(coalesce(new.montant_da, 0), 2),
        v_auth,
        v_auteur_nom,
        'Sortie tiroir vendeur (' || coalesce(new.categorie, '') || ') de ' || round(coalesce(new.montant_da, 0), 2)::text || ' DA — Motif : ' || v_motif ||
        case when v_pin_ok then ' (validee par PIN patron)' else '' end
      );
    end if;
  end if;
  return coalesce(new, old);
end
$fn$;
revoke all on function public.patisgest_guard_sorties_tiroir() from public, anon, authenticated;

-- RPC dédiée pour sortie tiroir avec déblocage PIN patron vérifié côté SQL
create or replace function public.enregistrer_sortie_tiroir_securisee(
  p_id text,
  p_site_id uuid,
  p_date_sortie date,
  p_categorie text,
  p_libelle text,
  p_montant_da numeric,
  p_employe_id text default null,
  p_employe_nom text default null,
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
  v_id text := btrim(coalesce(p_id, ''));
  v_lib text := btrim(coalesce(p_libelle, ''));
  v_amt numeric := round(coalesce(p_montant_da, 0), 2);
  v_pin text := btrim(coalesce(p_pin_patron, ''));
begin
  v_client := public.suite_exiger(array['proprietaire', 'vendeur'], array['caisse']);
  select u.role::text into v_role from public.utilisateurs u where u.auth_user_id = v_auth limit 1;

  if length(v_id) < 1 or length(v_id) > 64 then
    raise exception 'Identifiant sortie tiroir invalide.';
  end if;
  if p_site_id is null then
    raise exception 'Site obligatoire pour une sortie tiroir.';
  end if;
  if not exists (select 1 from public.sites s where s.id = p_site_id and s.client_id = v_client) then
    raise exception 'Site hors perimetre.' using errcode = '42501';
  end if;
  if p_categorie not in ('achat_marche', 'avance_ouvrier', 'retrait_patron') then
    raise exception 'Categorie sortie tiroir invalide.';
  end if;
  if v_amt <= 0 or v_amt > 50000000 then
    raise exception 'Montant sortie tiroir invalide.';
  end if;
  if length(v_lib) < 3 then
    raise exception 'Motif obligatoire (3 caracteres minimum) pour toute sortie tiroir.' using errcode = '22023';
  end if;

  if v_role = 'vendeur' and length(v_pin) > 0 then
    if not public.patisgest_verifier_pin_patron(v_client, v_pin) then
      raise exception 'Code PIN patron invalide pour cette sortie tiroir.' using errcode = '42501';
    end if;
    perform set_config('patisgest.sortie_pin_valide', '1', true);
  else
    perform set_config('patisgest.sortie_pin_valide', '0', true);
  end if;

  insert into public.sorties_tiroir (
    id, client_id, date_sortie, categorie, montant_da, libelle,
    worker_id, worker_name, site_id, auteur_id
  ) values (
    v_id, v_client, p_date_sortie, p_categorie, v_amt, left(v_lib, 120),
    nullif(btrim(coalesce(p_employe_id, '')), ''),
    nullif(btrim(coalesce(p_employe_nom, '')), ''),
    p_site_id::text, v_auth
  )
  on conflict (client_id, id) do update
     set date_sortie = excluded.date_sortie,
         categorie = excluded.categorie,
         montant_da = excluded.montant_da,
         libelle = excluded.libelle,
         worker_id = excluded.worker_id,
         worker_name = excluded.worker_name,
         site_id = excluded.site_id;

  perform set_config('patisgest.sortie_pin_valide', '0', true);
  return jsonb_build_object('ok', true, 'id', v_id, 'montant_da', v_amt, 'site_id', p_site_id);
exception when others then
  perform set_config('patisgest.sortie_pin_valide', '0', true);
  raise;
end
$fn$;
revoke all on function public.enregistrer_sortie_tiroir_securisee(text, uuid, date, text, text, numeric, text, text, text) from public, anon, authenticated;
grant execute on function public.enregistrer_sortie_tiroir_securisee(text, uuid, date, text, text, numeric, text, text, text) to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 2. RT-01 & RT-03 : vendre_panier_complet + vendre_panier_carnet durcis
--    - Bloque tout prixTtcFige / puFige vendeur inférieur au catalogue ou
--      différent de > 1 % SANS PIN patron vérifié + alerte notifications_patron.
--    - Bloque les ventes POS « À crédit » vendeur sans client enregistré/autorisé
--      et au-delà de plafond_credit_vendeur_da sans PIN patron + alerte patron.
-- ---------------------------------------------------------------------------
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
  p_pin_patron text,
  p_date_vente_originale date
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
  v_auteur_email text;
  v_plafond_remise_pct numeric := 0;
  v_plafond_credit_da numeric := 0;
  v_remise_pct_effective numeric := 0;
  v_site_client uuid;
  v_ticket text := trim(coalesce(p_ticket, ''));
  v_mode text := coalesce(nullif(trim(p_mode_paiement), ''), 'especes');
  v_remise_da numeric := round(coalesce(p_remise_da, 0), 2);
  v_emballage_da numeric := round(coalesce(p_emballage_da, 0), 2);
  v_emb_label text := nullif(left(btrim(coalesce(p_emballage_libelle, '')), 120), '');
  v_splits jsonb := '[]'::jsonb;
  v_split_sum numeric := 0;
  v_p jsonb;
  v_p_mode text;
  v_p_amt numeric;
  v_existing record;
  v_sale_id uuid;
  v_numero text;
  v_today date := (now() at time zone 'Africa/Algiers')::date;
  v_date_vente date;
  v_item record;
  v_art record;
  v_pu_ht numeric;
  v_cat_unit_ttc numeric;
  v_fige_unit_ttc numeric;
  v_ecart_unit_pct numeric;
  v_cat_ttc numeric;
  v_ecart_ligne numeric := 0;
  v_ecart_prix_total numeric := 0;
  v_ecarts_prix jsonb := '[]'::jsonb;
  v_has_pu_fige boolean := false;
  v_vendor_price_override boolean := false;
  v_vendor_price_lower boolean := false;
  v_vendor_price_summary text := '';
  v_ligne_obj jsonb;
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
  v_debt_phone_digits text;
  v_debt_account text;
  v_credit_client_connu boolean := false;
  v_credit_pin_used boolean := false;
  v_debt public.credits_clients%rowtype;
  v_phone text;
  v_customer uuid;
  v_awarded uuid;
  r record;
begin
  v_client := public.suite_exiger(array['proprietaire', 'vendeur'], array['caisse']);
  select u.role::text,
         coalesce(nullif(btrim(u.nom), ''), 'Vendeur'),
         coalesce(nullif(btrim(u.email), ''), 'inconnu')
    into v_role, v_auteur_nom, v_auteur_email
    from public.utilisateurs u
   where u.auth_user_id = v_auth
   limit 1;

  if p_site_id is null then raise exception 'Site obligatoire.'; end if;
  if length(v_ticket) < 1 or length(v_ticket) > 80 then raise exception 'Ticket invalide.'; end if;

  if p_date_vente_originale is not null then
    if p_date_vente_originale > v_today or p_date_vente_originale < (v_today - 7) then
      raise exception 'Date de vente hors-ligne hors fenetre autorisee (7 jours max).';
    end if;
    v_date_vente := p_date_vente_originale;
  else
    v_date_vente := v_today;
  end if;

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

  select v.id, v.numero, v.date_vente, v.total_ht, v.total_ttc, v.mode_paiement, v.site_id, v.source,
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
      'sale_id', v_existing.id, 'numero', v_existing.numero, 'dateVente', v_existing.date_vente,
      'duplicate', true, 'missing', 0,
      'totalHT', v_existing.total_ht, 'totalTTC', v_existing.total_ttc,
      'remiseDa', v_existing.remise_da, 'emballageDa', v_existing.emballage_da,
      'timbreFiscalDa', coalesce(v_existing.timbre_fiscal_da, 0),
      'ecartPrixFigeTotalDa', 0,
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
      v_client, p_site_id, v_numero, v_ticket, v_date_vente, 'caisse', v_mode,
      v_is_credit, v_remise_da, v_emballage_da, v_emb_label, v_splits,
      '[]'::jsonb, '[]'::jsonb, 0, 0
    )
    returning id into v_sale_id;
  exception when unique_violation then
    select v.id, v.numero, v.date_vente, v.total_ht, v.total_ttc, v.mode_paiement, v.site_id, v.source,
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
      'sale_id', v_existing.id, 'numero', v_existing.numero, 'dateVente', v_existing.date_vente,
      'duplicate', true, 'missing', 0,
      'totalHT', coalesce(v_existing.total_ht, 0), 'totalTTC', coalesce(v_existing.total_ttc, 0),
      'remiseDa', coalesce(v_existing.remise_da, 0), 'emballageDa', coalesce(v_existing.emballage_da, 0),
      'timbreFiscalDa', coalesce(v_existing.timbre_fiscal_da, 0),
      'ecartPrixFigeTotalDa', 0,
      'modePaiement', v_existing.mode_paiement, 'lots', '[]'::jsonb
    );
  end;

  for v_item in
    select
      (coalesce(x->>'articleId', x->>'article_id'))::uuid as article_id,
      round(sum((x->>'qte')::numeric), 4) as qte,
      max(nullif(btrim(coalesce(x->>'puFige', x->>'pu_fige', '')), '')::numeric) as pu_fige_ht,
      max(nullif(btrim(coalesce(x->>'prixTtcFige', x->>'prix_ttc_fige', '')), '')::numeric) as prix_ttc_fige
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

    v_has_pu_fige := false;
    v_cat_unit_ttc := round(v_art.pv_ht * (1 + v_art.tva / 100.0), 2);
    if v_item.pu_fige_ht is not null then
      if v_item.pu_fige_ht <= 0 or v_item.pu_fige_ht > 100000000 then
        raise exception 'Prix unitaire fige invalide.';
      end if;
      v_pu_ht := round(v_item.pu_fige_ht, 4);
      v_fige_unit_ttc := round(v_pu_ht * (1 + v_art.tva / 100.0), 2);
      v_has_pu_fige := true;
    elsif v_item.prix_ttc_fige is not null then
      if v_item.prix_ttc_fige <= 0 or v_item.prix_ttc_fige > 100000000 then
        raise exception 'Prix TTC fige invalide.';
      end if;
      v_fige_unit_ttc := round(v_item.prix_ttc_fige, 2);
      v_pu_ht := round(v_item.prix_ttc_fige / (1 + v_art.tva / 100.0), 4);
      v_has_pu_fige := true;
    else
      v_pu_ht := v_art.pv_ht;
      v_fige_unit_ttc := v_cat_unit_ttc;
    end if;

    -- RT-01 / ML-01 : Interdire au vendeur tout prix figé inférieur au catalogue
    -- ou différent de > 1 % sans PIN patron vérifié côté serveur + alerte patron dédiée.
    if v_has_pu_fige and v_role = 'vendeur' then
      v_ecart_unit_pct := case
        when v_cat_unit_ttc > 0 then abs(v_fige_unit_ttc - v_cat_unit_ttc) / v_cat_unit_ttc * 100.0
        else 100.0
      end;
      if v_fige_unit_ttc < v_cat_unit_ttc or v_ecart_unit_pct > 1.0 then
        if not public.patisgest_verifier_pin_patron(v_client, p_pin_patron) then
          raise exception 'Prix fige vendeur (% DA) non conforme au catalogue (% DA sur %). Code PIN patron requis.',
            v_fige_unit_ttc, v_cat_unit_ttc, v_art.nom
            using errcode = '42501';
        end if;
        v_vendor_price_override := true;
        if v_fige_unit_ttc < v_cat_unit_ttc then
          v_vendor_price_lower := true;
        end if;
        v_vendor_price_summary := left(
          trim(both ' ; ' from v_vendor_price_summary || ' ; ' || v_art.nom || ' (' || v_fige_unit_ttc::text || ' DA vs ' || v_cat_unit_ttc::text || ' DA)'),
          260
        );
      end if;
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
      values (v_client, v_art.id, r.id, p_site_id, 'vente', -v_take, v_pu_ht, v_ticket, 'Vente');
    end loop;

    if v_remaining > 0 then
      v_line_missing := v_remaining;
      v_missing_total := round(v_missing_total + v_remaining, 4);
      insert into public.mouvements (client_id, article_id, lot_id, site_id, type, qte, pu, ref, motif)
      values (v_client, v_art.id, null, p_site_id, 'vente', -v_remaining, v_pu_ht, v_ticket, 'Vente sans stock');
      v_manquants := v_manquants || jsonb_build_object('articleId', v_art.id, 'qty', v_remaining);
    end if;

    if v_item.prix_ttc_fige is not null and v_item.pu_fige_ht is null then
      v_line_ttc := round(v_item.qte * v_item.prix_ttc_fige, 2);
      v_line_ht := round(v_line_ttc / (1 + v_art.tva / 100), 2);
    else
      v_line_ht := round(v_item.qte * v_pu_ht, 2);
      v_line_ttc := round(v_item.qte * v_pu_ht * (1 + v_art.tva / 100), 2);
    end if;

    v_total_ht := round(v_total_ht + v_line_ht, 2);
    v_total_ttc := round(v_total_ttc + v_line_ttc, 2);
    v_prod_ttc := round(v_prod_ttc + v_line_ttc, 2);

    v_ligne_obj := jsonb_build_object(
      'articleId', v_art.id, 'code', v_art.code, 'nom', v_art.nom,
      'qty', v_item.qte, 'pu', v_pu_ht, 'tva', v_art.tva,
      'totalHT', v_line_ht, 'totalTTC', v_line_ttc,
      'ht', v_line_ht, 'ttc', v_line_ttc,
      'lots', v_consumed, 'missing', v_line_missing
    );

    if v_has_pu_fige then
      v_cat_ttc := round(v_item.qte * v_art.pv_ht * (1 + v_art.tva / 100), 2);
      v_ecart_ligne := round(v_line_ttc - v_cat_ttc, 2);
      if abs(v_ecart_ligne) > 0.01 then
        v_ecart_prix_total := round(v_ecart_prix_total + v_ecart_ligne, 2);
        v_ecarts_prix := v_ecarts_prix || jsonb_build_object(
          'articleId', v_art.id,
          'nom', v_art.nom,
          'qte', v_item.qte,
          'puCatalogueHt', v_art.pv_ht,
          'puFigeHt', v_pu_ht,
          'ecartTtcDa', v_ecart_ligne
        );
        v_ligne_obj := v_ligne_obj || jsonb_build_object(
          'puCatalogue', v_art.pv_ht,
          'puFige', v_pu_ht,
          'ecartPrixFigeDa', v_ecart_ligne
        );
      end if;
    end if;

    v_lignes_out := v_lignes_out || v_ligne_obj;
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

  -- Contrôle plafond remise vendeur côté PostgreSQL + déblocage PIN patron vérifié côté serveur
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

  -- Alerte dédiée patron sur tout prix figé vendeur validé par PIN patron (RT-01)
  if v_vendor_price_override and to_regclass('public.notifications_patron') is not null then
    insert into public.notifications_patron (
      client_id, type, severite, cible_type, cible_id, nom_produit, categorie,
      prix_saisi_da, auteur_id, auteur_nom, message
    ) values (
      v_client,
      'ecart_prix_vendeur',
      case when v_vendor_price_lower then 'critical' else 'warning' end,
      'vente',
      v_sale_id::text,
      'Prix modifie caisse ' || v_numero,
      'caisse',
      abs(v_ecart_prix_total),
      v_auth,
      v_auteur_nom,
      'Modification prix unitaire vendeur (validee par PIN patron) sur ticket ' || v_numero || ' : ' || v_vendor_price_summary
    );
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

  -- RT-03 : Garde anti-faux-crédit vendeur côté SQL (client enregistré/autorisé + plafond ou PIN patron)
  if v_is_credit and v_role = 'vendeur' then
    v_debt_phone_digits := regexp_replace(coalesce(v_debt_phone, ''), '[^0-9]', '', 'g');
    if v_debt_phone_digits ~ '^0[567][0-9]{8}$' then
      v_debt_phone_digits := '213' || substr(v_debt_phone_digits, 2);
    elsif v_debt_phone_digits ~ '^00213' then
      v_debt_phone_digits := substr(v_debt_phone_digits, 3);
    end if;

    if length(v_debtor) < 3
       or lower(v_debtor) in ('divers', 'client', 'client divers', 'anonyme', 'inconnu', 'passage', 'comptoir', 'test')
       or length(v_debt_phone_digits) < 9 then
      raise exception 'Vente a credit vendeur refusee : nom complet et telephone valide requis.' using errcode = '42501';
    end if;

    select coalesce(c.plafond_credit_vendeur_da, 0)
      into v_plafond_credit_da
      from public.clients c
     where c.id = v_client;

    select (
      exists (
        select 1 from public.crm_clients cc
         where cc.client_id = v_client
           and regexp_replace(coalesce(cc.telephone, ''), '[^0-9]', '', 'g') in (
             v_debt_phone_digits,
             regexp_replace(coalesce(v_debt_phone, ''), '[^0-9]', '', 'g')
           )
      )
      or exists (
        select 1 from public.credits_clients cr
         where cr.client_id = v_client
           and cr.statut <> 'annule'
           and regexp_replace(coalesce(cr.telephone, ''), '[^0-9]', '', 'g') in (
             v_debt_phone_digits,
             regexp_replace(coalesce(v_debt_phone, ''), '[^0-9]', '', 'g')
           )
      )
    ) into v_credit_client_connu;

    if not v_credit_client_connu or round(v_net_ttc, 2) > v_plafond_credit_da then
      if not public.patisgest_verifier_pin_patron(v_client, p_pin_patron) then
        raise exception 'Vente a credit vendeur refusee (% DA, plafond % DA, client %). Code PIN patron requis.',
          round(v_net_ttc, 2),
          v_plafond_credit_da,
          case when v_credit_client_connu then 'enregistre' else 'non enregistre' end
          using errcode = '42501';
      end if;
      v_credit_pin_used := true;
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

  if jsonb_array_length(v_ecarts_prix) > 0 and to_regclass('public.journal_audit') is not null then
    insert into public.journal_audit (
      client_id, acteur_id, acteur_email, action, table_cible, ligne_id, details
    ) values (
      v_client, v_auth, v_auteur_email, 'VENTE_HORS_LIGNE_ECART_PRIX', 'ventes', v_sale_id,
      jsonb_build_object(
        'ticket', v_ticket,
        'numero', v_numero,
        'date_vente', v_date_vente,
        'ecart_total_ttc_da', v_ecart_prix_total,
        'lignes', v_ecarts_prix
      )
    );
  end if;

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
             dernier_achat = greatest(coalesce(dernier_achat, v_date_vente), v_date_vente),
             updated_at = now()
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

    if v_role = 'vendeur' and to_regclass('public.notifications_patron') is not null then
      insert into public.notifications_patron (
        client_id, type, severite, cible_type, cible_id, nom_produit, categorie,
        prix_saisi_da, auteur_id, auteur_nom, message
      ) values (
        v_client,
        'credit_vendeur',
        case when v_credit_pin_used or not v_credit_client_connu then 'warning' else 'info' end,
        'credit',
        v_debt.id::text,
        left('Credit POS : ' || v_debtor, 160),
        'caisse',
        round(v_net_ttc, 2),
        v_auth,
        v_auteur_nom,
        'Vente a credit vendeur de ' || round(v_net_ttc, 2)::text || ' DA pour ' || v_debtor || ' (' || v_debt_phone || ') — ticket ' || v_numero ||
        case when v_credit_pin_used then ' (validee par PIN patron)' else '' end
      );
    end if;
  end if;

  return jsonb_build_object(
    'sale_id', v_sale_id, 'numero', v_numero, 'dateVente', v_date_vente,
    'duplicate', false, 'missing', v_missing_total,
    'totalHT', round(v_net_ht, 2), 'totalTTC', round(v_net_ttc, 2),
    'remiseDa', v_remise_da, 'emballageDa', v_emballage_da,
    'timbreFiscalDa', coalesce(v_timbre_da, 0),
    'ecartPrixFigeTotalDa', v_ecart_prix_total,
    'modePaiement', v_mode, 'lines', jsonb_array_length(v_lignes_out),
    'lots', v_all_lots, 'creditId', v_debt.id
  );
end
$function$;
revoke all on function public.vendre_panier_complet(uuid, jsonb, text, text, numeric, numeric, text, jsonb, jsonb, text, text, date) from public, anon, authenticated;
grant execute on function public.vendre_panier_complet(uuid, jsonb, text, text, numeric, numeric, text, jsonb, jsonb, text, text, date) to authenticated, service_role;

-- Fermer aussi la voie vendre_panier_carnet pour les vendeurs (délègue à vendre_panier_complet)
create or replace function public.vendre_panier_carnet(
  p_site_id uuid,
  p_lignes jsonb,
  p_ticket text,
  p_credit jsonb,
  p_telephone text default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
begin
  if p_credit is null or jsonb_typeof(p_credit) <> 'object' then
    raise exception 'Fiche carnet requise';
  end if;
  return public.vendre_panier_complet(
    p_site_id, p_lignes, p_ticket, 'cheque_virement',
    0, 0, null, '[]'::jsonb, p_credit, p_telephone, null::text, null::date
  );
end
$$;
revoke all on function public.vendre_panier_carnet(uuid, jsonb, text, jsonb, text) from public, anon, authenticated;
grant execute on function public.vendre_panier_carnet(uuid, jsonb, text, jsonb, text) to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 3. RT-04 : Révocation PostgREST directe de restaurer_sauvegarde(jsonb)
--    + protection des tables fiscales scellées sur tenant actif
-- ---------------------------------------------------------------------------
drop function if exists public.patisgest_restaurer_sauvegarde_interne(jsonb);
drop function if exists public.patisgest_restaurer_sauvegarde_interne(jsonb, uuid, boolean);

create or replace function public.patisgest_restaurer_sauvegarde_interne(
  p_dump jsonb,
  p_actor_auth_id uuid default null,
  p_allow_fiscal_override boolean default false
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_auth   uuid := coalesce(p_actor_auth_id, auth.uid());
  v_client uuid;
  v_role   text;
  v_email  text := 'proprietaire';
  v_tbl    text;
  v_lignes jsonb;
  v_lu     int;
  v_n      int;
  v_total  int := 0;
  v_insere jsonb := '{}'::jsonb;
  v_ignore jsonb := '{}'::jsonb;
  v_rec    record;
  v_has_fiscal boolean := false;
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
begin
  if v_auth is null then raise exception 'Non authentifie.'; end if;
  select u.client_id, u.role::text, coalesce(u.email, 'proprietaire')
    into v_client, v_role, v_email
    from public.utilisateurs u where u.auth_user_id = v_auth limit 1;
  if v_client is null then raise exception 'Compte introuvable.'; end if;
  if v_role is distinct from 'proprietaire' then
    raise exception 'Role non autorise : restauration reservee au proprietaire.';
  end if;
  if p_dump is null or jsonb_typeof(p_dump) <> 'object' then raise exception 'Sauvegarde illisible.'; end if;
  if p_dump->>'version' is distinct from '1' then raise exception 'Version de sauvegarde non prise en charge (attendue : 1).'; end if;
  if p_dump->>'client_id' is distinct from v_client::text then raise exception 'Cette sauvegarde appartient a un autre etablissement.'; end if;
  if jsonb_typeof(p_dump->'tables') <> 'array' then raise exception 'Sauvegarde sans tables.'; end if;
  if not exists (select 1 from public.clients where id = v_client) then
    raise exception 'Etablissement introuvable : creez la fiche client avant de restaurer.';
  end if;

  -- RT-04 : Interdire l'injection/écrasement des tables fiscales scellées sur un tenant déjà actif
  select (
    exists (select 1 from public.ventes where client_id = v_client)
    or exists (select 1 from public.avoirs where client_id = v_client)
    or exists (select 1 from public.clotures where client_id = v_client)
  ) into v_has_fiscal;

  if v_has_fiscal and not coalesce(p_allow_fiscal_override, false) then
    if exists (
      select 1
        from jsonb_array_elements(p_dump->'tables') t
       where t->>'table' in ('ventes', 'avoirs', 'clotures')
         and jsonb_typeof(t->'lignes') = 'array'
         and jsonb_array_length(t->'lignes') > 0
    ) then
      raise exception 'Restauration refusee : ecrasement des tables fiscales scellees (ventes, avoirs, clotures) interdit sur un tenant actif.'
        using errcode = '42501';
    end if;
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

    v_total := v_total + v_n;
    v_insere := v_insere || jsonb_build_object(v_tbl, v_n);
    if v_lu - v_n > 0 then
      v_ignore := v_ignore || jsonb_build_object(v_tbl, v_lu - v_n);
    end if;
  end loop;

  for v_rec in select id, ingredients from public.recettes_libres where client_id = v_client loop
    perform public.suite_aplatir_ingredients(v_client, v_rec.ingredients, array[v_rec.id]);
  end loop;

  delete from public.patisgest_restauration_lock where txid = txid_current();

  if to_regclass('public.journal_audit') is not null then
    insert into public.journal_audit (
      client_id, acteur_id, acteur_email, action, table_cible, ligne_id, details
    ) values (
      v_client, v_auth, v_email, 'restauration_sauvegarde', 'sauvegarde', null,
      jsonb_build_object('total_insere', v_total, 'insere', v_insere, 'ignore', v_ignore)
    );
  end if;

  return jsonb_build_object('ok', true, 'insere', v_insere, 'ignore', v_ignore);
end
$function$;
revoke all on function public.patisgest_restaurer_sauvegarde_interne(jsonb, uuid, boolean) from public, anon, authenticated;
grant execute on function public.patisgest_restaurer_sauvegarde_interne(jsonb, uuid, boolean) to service_role;

-- Alias historique exact (migration 69 le vérifie au rejeu). Il reste fermé à
-- PUBLIC/authenticated et délègue à la même implémentation sécurisée.
create or replace function public.patisgest_restaurer_sauvegarde_interne(p_dump jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $function$
begin
  return public.patisgest_restaurer_sauvegarde_interne(p_dump, auth.uid(), false);
end
$function$;
revoke all on function public.patisgest_restaurer_sauvegarde_interne(jsonb) from public, anon, authenticated;
grant execute on function public.patisgest_restaurer_sauvegarde_interne(jsonb) to service_role;

create or replace function public.restaurer_sauvegarde(p_dump jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
begin
  return public.patisgest_restaurer_sauvegarde_interne(p_dump, auth.uid(), false);
end
$function$;
revoke all on function public.restaurer_sauvegarde(jsonb) from public, anon, authenticated;
grant execute on function public.restaurer_sauvegarde(jsonb) to service_role;

create or replace function public.patisgest_restaurer_sauvegarde_admin(
  p_dump jsonb,
  p_actor_auth_id uuid,
  p_allow_fiscal_override boolean default false
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
begin
  if p_actor_auth_id is null then
    raise exception 'Acteur obligatoire pour restauration admin.' using errcode = '42501';
  end if;
  return public.patisgest_restaurer_sauvegarde_interne(p_dump, p_actor_auth_id, coalesce(p_allow_fiscal_override, false));
end
$function$;
revoke all on function public.patisgest_restaurer_sauvegarde_admin(jsonb, uuid, boolean) from public, anon, authenticated;
grant execute on function public.patisgest_restaurer_sauvegarde_admin(jsonb, uuid, boolean) to service_role;

-- ---------------------------------------------------------------------------
-- 4. RT-06 : Révocation écriture labo sur pointages_express (réservé propriétaire)
-- ---------------------------------------------------------------------------
do $$
begin
  if to_regclass('public.pointages_express') is not null then
    execute 'drop policy if exists pointages_express_owner_and_labo on public.pointages_express';
    execute 'drop policy if exists pointages_express_owner_all on public.pointages_express';
    execute 'create policy pointages_express_owner_all on public.pointages_express for all to authenticated using (client_id = public.patisgest_mon_client() and public.patisgest_mon_role() = ''proprietaire'') with check (client_id = public.patisgest_mon_client() and public.patisgest_mon_role() = ''proprietaire'')';
  end if;
end $$;

-- ---------------------------------------------------------------------------
-- 5. ML-10 : Cautions présentoir comme mouvement tiroir non-CA dans synthese_jour_caisse
-- ---------------------------------------------------------------------------
alter table public.cakes
  add column if not exists caution_mouvements jsonb not null default '[]'::jsonb;

do $$
declare
  v_con record;
begin
  for v_con in
    select conname
      from pg_constraint
     where conrelid = 'public.cakes'::regclass
       and contype = 'c'
       and pg_get_constraintdef(oid) ilike '%caution_statut%'
  loop
    execute format('alter table public.cakes drop constraint if exists %I', v_con.conname);
  end loop;
  alter table public.cakes
    add constraint cakes_caution_statut_check
    check (caution_statut in ('none', 'recue', 'rendue', 'retenue'));
end $$;

drop function if exists public.maj_cake_frais_caution(uuid, numeric, numeric, text);
drop function if exists public.maj_cake_frais_caution(uuid, numeric, numeric, text, text, uuid);

create or replace function public.maj_cake_frais_caution(
  p_id uuid,
  p_frais_livraison_da numeric default null,
  p_caution_presentoir_da numeric default null,
  p_caution_statut text default null,
  p_mode_paiement text default 'especes',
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
  c record;
  v_frais numeric;
  v_caution numeric;
  v_raw_statut text;
  v_caution_statut text;
  v_mode text := lower(btrim(coalesce(p_mode_paiement, 'especes')));
  v_site_id uuid;
  v_today_dz text := to_char((now() at time zone 'Africa/Algiers')::date, 'YYYY-MM-DD');
  v_mouvements jsonb;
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
  v_raw_statut := nullif(lower(btrim(coalesce(p_caution_statut, ''))), '');
  v_caution_statut := case
    when v_raw_statut is null then c.caution_statut
    when v_raw_statut in ('en_cours', 'recue') then 'recue'
    when v_raw_statut in ('rendu_rembourse', 'rendue') then 'rendue'
    when v_raw_statut in ('non_rendu_retenu', 'retenue') then 'retenue'
    when v_raw_statut = 'none' then 'none'
    else v_raw_statut
  end;

  if v_frais < 0 or v_frais > 10000000 then raise exception 'Frais de livraison invalides.'; end if;
  if v_caution < 0 or v_caution > 10000000 then raise exception 'Caution presentoir invalide.'; end if;
  if v_caution_statut not in ('none', 'recue', 'rendue', 'retenue') then
    raise exception 'Statut de caution invalide.';
  end if;
  if v_mode not in ('especes', 'carte', 'mobile', 'cheque_virement') then
    v_mode := 'especes';
  end if;

  v_site_id := coalesce(p_site_id, c.site_id);
  v_mouvements := case when jsonb_typeof(c.caution_mouvements) = 'array' then c.caution_mouvements else '[]'::jsonb end;

  if v_caution > 0 and v_caution_statut = 'recue' and c.caution_statut is distinct from 'recue' then
    v_mouvements := v_mouvements || jsonb_build_object(
      'montant', v_caution,
      'type', 'encaissement',
      'mode', v_mode,
      'site_id', v_site_id,
      'date_dz', v_today_dz,
      'at', now()
    );
  elsif v_caution > 0 and v_caution_statut = 'rendue' and c.caution_statut = 'recue' then
    v_mouvements := v_mouvements || jsonb_build_object(
      'montant', v_caution,
      'type', 'restitution',
      'mode', v_mode,
      'site_id', v_site_id,
      'date_dz', v_today_dz,
      'at', now()
    );
  end if;

  update public.cakes
     set frais_livraison_da = v_frais,
         caution_presentoir_da = v_caution,
         caution_statut = v_caution_statut,
         caution_mouvements = v_mouvements
   where id = p_id;

  return jsonb_build_object(
    'cake_id', p_id,
    'frais_livraison_da', v_frais,
    'caution_presentoir_da', v_caution,
    'caution_statut', v_caution_statut,
    'caution_mouvements', v_mouvements
  );
end
$fn$;
revoke all on function public.maj_cake_frais_caution(uuid, numeric, numeric, text, text, uuid) from public, anon, authenticated;
grant execute on function public.maj_cake_frais_caution(uuid, numeric, numeric, text, text, uuid) to authenticated, service_role;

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
    and (p_site_id is null or pay_site_id = p_site_id or pay_site_id is null);

  -- ML-10 : Mouvements de caution présentoir espèces (mouvement de tiroir NON-CA)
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
    and (p_site_id is null or m_site_id = p_site_id or m_site_id is null);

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

  -- CA Net TTC exclut strictement les cautions présentoir (non-CA) et le timbre fiscal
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
-- 6. ML-04 : importer_pack_patisserie_dz — stock initial produits finis à 50 % PV HT
-- ---------------------------------------------------------------------------
create or replace function public.importer_pack_patisserie_dz(
  p_activite text default 'mixte',
  p_tva text default 'ifu_0',
  p_stock_depart boolean default false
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
  v_activite text := case when p_activite = 'cake_design' then 'cake_shop' else coalesce(p_activite, 'mixte') end;
  v_tva text := case
    when p_tva in ('ifu_0', 'exonere', 'IFU') then 'ifu_0'
    when p_tva in ('reel_dz', 'reel', 'REEL') then 'reel_dz'
    else coalesce(p_tva, '')
