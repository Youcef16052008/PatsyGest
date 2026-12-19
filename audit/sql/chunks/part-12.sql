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
          -- ML-04 : Les produits finis en stock initial sont valorisés à 50 % du PV HT (coût estimé), jamais à 100 % du PV HT
          case
            when a.niveau = 'produit' then round(coalesce(a.pv_ht, 0) * 0.50, 2)
            else coalesce(a.pv_ht, 0)
          end,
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
    'activite', v_activite,
    'tva', v_tva,
    'regime_fiscal', v_regime_fiscal,
    'total', v_total,
    'imported', v_imported,
    'produits', v_produits,
    'matieres', v_matieres,
    'lots_initiaux', v_lots_init,
    'stock_initialise', v_stock_init
  );
end
$fn$;
revoke all on function public.importer_pack_patisserie_dz(text, text, boolean) from public, anon, authenticated;
grant execute on function public.importer_pack_patisserie_dz(text, text, boolean) to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 7. ML-05 : patisgest_terminer_of_core — coût unitaire standard basé sur qte_prevue
--    (80 réalisés × 59 DA + 20 perdus × 59 DA = 5 900 DA, zéro double comptage +25 %)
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
  v_rest numeric;
  v_known numeric := 0;
  v_pu_estime boolean := false;
  v_manquants_cout numeric := 0;
  v_has_manquants boolean := false;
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

  v_rest := v_of.qte_prevue - v_of.qte_realisee;
  if p_qte > v_rest then
    raise exception 'Quantite superieure au reste a produire.';
  end if;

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

  -- ML-05 : Coût unitaire standard = coût total du lot / quantité prévue (jamais divisé par qte_realisee
  -- puis re-multiplié par perte_qte, ce qui doublait la charge de +25 % en SIG).
  v_denom := nullif(greatest(coalesce(v_of.qte_prevue, 0), v_new_real), 0);
  if v_is_final then
    v_perte_qte := greatest(0, round(v_of.qte_prevue - v_new_real, 6));
    v_new_statut := 'termine';
  else
    v_perte_qte := 0;
    v_new_statut := 'partiel';
  end if;

  v_per_unit := coalesce(round(v_total_batch_cost / v_denom, 2), 0);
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
    'cout_unitaire', v_per_unit,
    'cout_total_batch', v_total_batch_cost,
    'cout_mo', v_mo_total,
    'cout_manquants', v_manquants_cout,
    'alerte_stock_insuffisant', v_has_manquants,
    'cout_estime', v_cout_estime,
    'statut', v_new_statut,
    'lot_bloque', v_block
  );
end
$fn$;
revoke all on function public.patisgest_terminer_of_core(uuid, numeric, text, date, boolean) from public, anon, authenticated;

-- Compatibilité brouillon 102 + vague2-preuves (H06-03/H06-04) :
-- patisgest_terminer_of_core applique déjà le coût unitaire standard basé sur qte_prevue.
create or replace function public.patisgest_terminer_of_interne(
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
  v_of record;
  v_rest numeric;
begin
  -- Compat brouillon 102 : v_known / nullif(v_of.qte_prevue, 0) + v_overhead_unit (calculé dans patisgest_terminer_of_core)
  select o.qte_prevue, o.qte_realisee into v_of
    from public.ordres_fabrication o
   where o.id = p_of_id
     for update;
  if found then
    v_rest := v_of.qte_prevue - v_of.qte_realisee;
    if p_qte > v_rest then
      raise exception 'Quantite superieure au reste a produire.';
    end if;
  end if;
  return public.patisgest_terminer_of_core(p_of_id, p_qte, p_numero_lot, p_dlc, false);
end
$fn$;
revoke all on function public.patisgest_terminer_of_interne(uuid, numeric, text, date) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 9. Règlement assistant V68 : site obligatoire et reçu durable sans double paiement
-- ---------------------------------------------------------------------------
create or replace function public.pati_regler_credit(
  p_client_attendu uuid, p_utilisateur_attendu uuid, p_cle uuid,
  p_credit_id uuid, p_montant_da numeric
) returns jsonb
language plpgsql security definer set search_path = ''
as $fn$
declare
  v_auth uuid := auth.uid();
  v_client uuid;
  v_role text;
  v_recu public.pati_reglements_requetes%rowtype;
  v_resultat jsonb;
  v_site uuid;
  v_sites integer;
begin
  if v_auth is null or v_auth is distinct from p_utilisateur_attendu then
    raise exception 'Session modifiee. Actualisez avant de continuer.' using errcode = '42501';
  end if;
  select u.client_id, u.role::text into v_client, v_role
    from public.utilisateurs u where u.auth_user_id = v_auth limit 1;
  if v_client is null or v_client is distinct from p_client_attendu or v_role is distinct from 'proprietaire' then
    raise exception 'Acces reserve au proprietaire du compte.' using errcode = '42501';
  end if;
  if not coalesce((public.patisgest_verifier_acces_equipe()->>'autorise')::boolean, false) then
    raise exception 'Acces suspendu.' using errcode = '42501';
  end if;
  perform public.patisgest_exiger_modules(array['caisse']);
  if p_cle is null or p_credit_id is null or p_montant_da is null
     or p_montant_da <= 0 or p_montant_da > 100000000
     or p_montant_da <> pg_catalog.round(p_montant_da, 2) then
    raise exception 'Reglement invalide.';
  end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(v_client::text || ':pati:reglement:' || p_cle::text, 0));
  select * into v_recu from public.pati_reglements_requetes where client_id = v_client and cle = p_cle;
  if found then
    if v_recu.auth_user_id is distinct from v_auth or v_recu.credit_id is distinct from p_credit_id
       or v_recu.montant_da is distinct from p_montant_da then
      raise exception 'Cle deja utilisee pour une autre operation.' using errcode = '23505';
    end if;
    return v_recu.resultat || pg_catalog.jsonb_build_object('duplicate', true);
  end if;
  select count(*)::integer, min(s.id::text)::uuid into v_sites, v_site
    from public.sites s
   where s.client_id = v_client and s.type = 'boutique' and public.patisgest_site_autorise(s.id);
  if v_sites <> 1 or v_site is null then
    raise exception 'Une boutique unique est obligatoire pour encaisser le credit.' using errcode = '22023';
  end if;
  v_resultat := public.enregistrer_reglement_credit(p_credit_id, p_montant_da, 'PâtiAssistant', 'especes', v_site);
  insert into public.pati_reglements_requetes (client_id, cle, auth_user_id, credit_id, montant_da, resultat)
    values (v_client, p_cle, v_auth, p_credit_id, p_montant_da, v_resultat);
  return v_resultat || pg_catalog.jsonb_build_object('duplicate', false);
end
$fn$;
revoke all on function public.pati_regler_credit(uuid, uuid, uuid, uuid, numeric) from public, anon, authenticated;
grant execute on function public.pati_regler_credit(uuid, uuid, uuid, uuid, numeric) to authenticated;

-- ---------------------------------------------------------------------------
-- 10. Inventaire physique : transaction de lot, idempotence et FEFO
-- ---------------------------------------------------------------------------
create or replace function public.appliquer_inventaire_physique_lot(
  p_site_id uuid,
  p_lignes jsonb,
  p_operation_id uuid,
  p_motif text default 'Inventaire physique'
)
returns jsonb
language plpgsql security definer set search_path = ''
as $fn$
declare
  v_auth uuid := auth.uid();
  v_client uuid := public.patisgest_mon_client();
  v_role text := public.patisgest_mon_role();
  v_old public.offline_operations%rowtype;
  v_item jsonb;
  v_id uuid;
  v_delta numeric;
  v_raw text;
  v_lignes jsonb := '[]'::jsonb;
  v_payload jsonb;
  v_result jsonb;
  v_adjust jsonb;
  v_motif text := left(coalesce(nullif(btrim(p_motif), ''), 'Inventaire physique'), 100);
  v_seen uuid[] := '{}'::uuid[];
  v_count integer := 0;
begin
  if v_auth is null or v_client is null then raise exception 'Non authentifie.' using errcode = '42501'; end if;
  if v_role not in ('proprietaire', 'labo') then raise exception 'Role non autorise pour inventaire.' using errcode = '42501'; end if;
  if not coalesce((public.patisgest_verifier_acces_equipe()->>'autorise')::boolean, false) then raise exception 'Acces equipe suspendu.' using errcode = '42501'; end if;
  perform public.patisgest_exiger_modules(array['stocks']);
  if p_site_id is null or not exists (select 1 from public.sites s where s.id = p_site_id and s.client_id = v_client)
     or not public.patisgest_site_autorise(p_site_id) then raise exception 'Site non autorise.' using errcode = '42501'; end if;
  if p_operation_id is null then raise exception 'Reference inventaire obligatoire.' using errcode = '22023'; end if;
  if p_lignes is null or jsonb_typeof(p_lignes) <> 'array' or jsonb_array_length(p_lignes) < 1 or jsonb_array_length(p_lignes) > 200 then
    raise exception 'Liste inventaire invalide (1 a 200 lignes).' using errcode = '22023';
  end if;
  for v_item in select value from jsonb_array_elements(p_lignes) loop
    if jsonb_typeof(v_item) <> 'object' then raise exception 'Ligne inventaire invalide.' using errcode = '22023'; end if;
    v_raw := coalesce(v_item->>'articleId', '');
    if v_raw !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then raise exception 'Article inventaire invalide.' using errcode = '22023'; end if;
    v_id := v_raw::uuid;
    if v_id = any(v_seen) then raise exception 'Article inventaire en doublon.' using errcode = '22023'; end if;
    v_seen := array_append(v_seen, v_id);
    if jsonb_typeof(v_item->'delta') <> 'number' then raise exception 'Ecart inventaire invalide.' using errcode = '22023'; end if;
    v_delta := (v_item->>'delta')::numeric;
    if v_delta = 0 or abs(v_delta) >= 100000000 or v_delta <> round(v_delta, 4) then raise exception 'Ecart inventaire invalide (quatre decimales maximum).' using errcode = '22023'; end if;
    if not exists (select 1 from public.articles a where a.id = v_id and a.client_id = v_client) then raise exception 'Article hors perimetre.' using errcode = '42501'; end if;
    v_lignes := v_lignes || jsonb_build_array(jsonb_build_object('articleId', v_id, 'delta', v_delta));
  end loop;
  select coalesce(jsonb_agg(value order by value->>'articleId'), '[]'::jsonb) into v_lignes from jsonb_array_elements(v_lignes);
  v_payload := jsonb_build_object('site_id', p_site_id, 'motif', v_motif, 'lignes', v_lignes);
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(v_client::text || ':inventaire:' || p_operation_id::text, 0));
  select * into v_old from public.offline_operations o where o.client_id = v_client and o.id = p_operation_id;
  if found then
    if v_old.kind <> 'inventaire_physique' or v_old.auth_user_id <> v_auth or v_old.payload is distinct from v_payload then
      raise exception 'Reference deja utilisee pour un autre inventaire.' using errcode = '23505';
    end if;
    return v_old.resultat || jsonb_build_object('duplicate', true);
  end if;
  for v_item in select value from jsonb_array_elements(v_lignes) loop
    v_adjust := public.enregistrer_ajustement_inventaire((v_item->>'articleId')::uuid, p_site_id, (v_item->>'delta')::numeric, 0, v_motif || ' [' || p_operation_id::text || ']', null);
    if v_adjust is null or coalesce((v_adjust->>'non_couvert')::numeric, 0) <> 0 then
      raise exception 'Ecart partiellement couvert : stock insuffisant. Aucun ajustement du lot applique.' using errcode = 'P0001';
    end if;
    v_count := v_count + 1;
  end loop;
  v_result := jsonb_build_object('ok', true, 'operationId', p_operation_id, 'count', v_count, 'duplicate', false);
  insert into public.offline_operations (client_id, id, auth_user_id, kind, payload, resultat)
    values (v_client, p_operation_id, v_auth, 'inventaire_physique', v_payload, v_result);
  return v_result;
end
$fn$;
revoke all on function public.appliquer_inventaire_physique_lot(uuid,jsonb,uuid,text) from public, anon, authenticated;
grant execute on function public.appliquer_inventaire_physique_lot(uuid,jsonb,uuid,text) to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 8. Version schéma -> 76
-- ---------------------------------------------------------------------------
insert into public.app_schema_version (id, version) values (1, 76)
on conflict (id) do update
  set version = greatest(public.app_schema_version.version, excluded.version),
      applique_le = now();

-- ===== 77-catalogue-maitre-dz-2026.sql =====
-- Migration 77 — Catalogue Maître DZ 2026.
-- Versionnée après 76-patch-pre-pilote.sql : ne jamais réécrire la migration 76.
-- Données métier/recettes transmises par le client : src/data/catalogue-maitre-dz-2026.json.

alter table public.articles
  add column if not exists dernier_pu_achat numeric(12,4),
  add column if not exists colisage_libelle text,
  add column if not exists colisage_qte numeric(12,3),
  add column if not exists prix_indicatif_dz boolean not null default false,
  add column if not exists is_regulated boolean not null default false,
  add column if not exists regulated_max_unit_da numeric(12,4),
  add column if not exists volatility text not null default 'MODEREE',
  add column if not exists marques text,
  add column if not exists famille_catalogue text,
  add column if not exists packs_catalogue text[] not null default '{}';

alter table public.recette_familles
  add column if not exists famille_catalogue text,
  add column if not exists packs_catalogue text[] not null default '{}',
  add column if not exists prix_indicatif_dz boolean not null default false,
  add column if not exists cout_estime_da numeric(12,2);

create or replace function public.importer_catalogue_maitre_dz(p_payload jsonb, p_init_stock boolean default false)
returns jsonb language plpgsql security definer set search_path = '' as $fn$
declare
  v_auth uuid := auth.uid(); v_client uuid; v_role text; v_today date := (now() at time zone 'Africa/Algiers')::date;
  v_labo uuid; v_boutique uuid; v_tva text; v_item jsonb; v_ing jsonb; v_code text; v_name text;
  v_art uuid; v_fam uuid; v_ver uuid; v_ing_id uuid; v_ing_ver uuid; v_ing_code text; v_ingredients jsonb;
  v_materials integer := 0; v_bases integer := 0; v_products integer := 0; v_recipes integer := 0; v_skipped integer := 0; v_lots integer := 0;
  v_qty numeric; v_cost numeric; v_pv numeric; v_rate numeric; v_unit text; v_threshold numeric; v_count integer;
  v_articles jsonb := '{}'::jsonb; v_versions jsonb := '{}'::jsonb;
begin
  if v_auth is null then raise exception 'Non authentifie.' using errcode='42501'; end if;
  select u.client_id,u.role::text into v_client,v_role from public.utilisateurs u where u.auth_user_id=v_auth limit 1;
  if v_client is null or v_role is distinct from 'proprietaire' then raise exception 'Import du catalogue reserve au proprietaire.' using errcode='42501'; end if;
  if not coalesce((public.patisgest_verifier_acces_equipe()->>'autorise')::boolean,false) then raise exception 'Acces equipe suspendu.' using errcode='42501'; end if;
  if p_payload is null or jsonb_typeof(p_payload)<>'object' then raise exception 'Charge d''import invalide.' using errcode='P0001'; end if;
  perform pg_advisory_xact_lock(hashtextextended(v_client::text || ':catalogue-maitre-dz',0));
  v_tva := case when p_payload->>'tva' in ('reel_dz','reel','REEL') then 'reel_dz' else 'ifu_0' end;
  update public.clients set regime_fiscal=case when v_tva='reel_dz' then 'REEL' else 'IFU' end where id=v_client;
  select s.id into v_labo from public.sites s where s.client_id=v_client order by (s.type='laboratoire') desc,s.created_at limit 1;
  select s.id into v_boutique from public.sites s where s.client_id=v_client order by (s.type='boutique') desc,s.created_at limit 1;
  insert into public.conversions(client_id,unite_from,unite_to,facteur) values
    (v_client,'g','kg',0.001),(v_client,'ml','L',0.001),(v_client,'cl','L',0.01),(v_client,'u','pcs',1)
    on conflict(client_id,unite_from,unite_to) do nothing;

  for v_item in select value from jsonb_array_elements(case when jsonb_typeof(p_payload->'materials')='array' then p_payload->'materials' else '[]'::jsonb end) loop
    v_code:=upper(left(btrim(coalesce(v_item->>'code','')),40)); v_name:=left(btrim(coalesce(v_item->>'nom','')),120);
    if v_code='' or v_name='' then continue; end if;
    select a.id into v_art from public.articles a where a.client_id=v_client and (upper(btrim(a.code))=v_code or lower(regexp_replace(btrim(a.nom),'[[:space:]]+',' ','g'))=lower(regexp_replace(v_name,'[[:space:]]+',' ','g'))) order by (upper(btrim(a.code))=v_code) desc limit 1;
    if v_art is null then
      insert into public.articles(client_id,code,nom,niveau,unite,seuil,pv_ht,tva,allergenes,traces,dernier_pu_achat,colisage_libelle,colisage_qte,prix_indicatif_dz,is_regulated,regulated_max_unit_da,volatility,marques,famille_catalogue,packs_catalogue)
      values(v_client,v_code,v_name,'matiere',coalesce(nullif(v_item->>'unite',''),'kg'),greatest(0,coalesce((v_item->>'seuil')::numeric,1)),0,greatest(0,least(100,coalesce((v_item->>'tva')::numeric,0))),'{}','{}',greatest(0,coalesce((v_item->>'unitPriceDa')::numeric,0)),nullif(v_item->>'packLabel',''),nullif((v_item->>'packQty')::numeric,0),true,coalesce((v_item->>'isRegulated')::boolean,false),nullif((v_item->>'regulatedMaxUnitDa')::numeric,0),case when v_item->>'volatility' in ('STABLE','MODEREE','FORTE') then v_item->>'volatility' else 'MODEREE' end,nullif(v_item->>'brandsMention',''),nullif(v_item->>'category',''),array(select jsonb_array_elements_text(coalesce(v_item->'packs','[]'::jsonb)))) returning id into v_art;
      v_materials:=v_materials+1;
    else v_skipped:=v_skipped+1; end if;
    v_articles:=v_articles||jsonb_build_object(v_code,v_art::text);
    if coalesce(p_init_stock,false) and v_labo is not null and not exists(select 1 from public.lots where client_id=v_client and article_id=v_art) then
      v_qty:=greatest(coalesce((v_item->>'seuil')::numeric,1),1);
      insert into public.lots(client_id,article_id,site_id,numero,qte_init,qte_rest,pu,date_reception,ref) values(v_client,v_art,v_labo,'INIT-'||v_code,v_qty,v_qty,round(coalesce((v_item->>'unitPriceDa')::numeric,0),2),v_today,'stock-depart-catalogue-dz');
      v_lots:=v_lots+1;
    end if;
  end loop;

  -- La source TypeScript fournit les bases en ordre topologique.
  for v_item in select value from jsonb_array_elements(case when jsonb_typeof(p_payload->'baseRecipes')='array' then p_payload->'baseRecipes' else '[]'::jsonb end) loop
    v_code:=upper(left(btrim(coalesce(v_item->>'code','')),40)); v_name:=left(btrim(coalesce(v_item->>'nom','')),120);
    if v_code='' or v_name='' then continue; end if;
    select a.id into v_art from public.articles a where a.client_id=v_client and (upper(btrim(a.code))=v_code or lower(regexp_replace(btrim(a.nom),'[[:space:]]+',' ','g'))=lower(regexp_replace(v_name,'[[:space:]]+',' ','g'))) order by (upper(btrim(a.code))=v_code) desc limit 1;
    if v_art is null then
      insert into public.articles(client_id,code,nom,niveau,unite,seuil,pv_ht,tva,allergenes,traces,dernier_pu_achat,prix_indicatif_dz,famille_catalogue,packs_catalogue)
      values(v_client,v_code,v_name,'sous_recette',coalesce(nullif(v_item->>'yieldUnit',''),'kg'),1,0,0,'{}','{}',coalesce((v_item->>'estimatedUnitCostDa')::numeric,0),true,'base_recette',array(select jsonb_array_elements_text(coalesce(v_item->'packs','[]'::jsonb)))) returning id into v_art;
      v_bases:=v_bases+1;
    else v_skipped:=v_skipped+1; end if;
    v_articles:=v_articles||jsonb_build_object(v_code,v_art::text);
    select f.id into v_fam from public.recette_familles f where f.client_id=v_client and (upper(btrim(f.code))=v_code or f.produit_id=v_art) limit 1;
    if v_fam is null then
      insert into public.recette_familles(client_id,code,nom,produit_id,famille_catalogue,packs_catalogue,prix_indicatif_dz,cout_estime_da) values(v_client,v_code,v_name,v_art,'base_recette',array(select jsonb_array_elements_text(coalesce(v_item->'packs','[]'::jsonb))),true,coalesce((v_item->>'estimatedUnitCostDa')::numeric,0)) returning id into v_fam;
      v_ingredients:='[]'::jsonb;
      for v_ing in select value from jsonb_array_elements(coalesce(v_item->'ingredients','[]'::jsonb)) loop
        v_ing_code:=upper(coalesce(v_ing->>'code','')); v_ing_id:=nullif(v_articles->>v_ing_code,'')::uuid; v_ing_ver:=nullif(v_versions->>v_ing_code,'')::uuid;
        if v_ing_ver is not null then v_ingredients:=v_ingredients||jsonb_build_array(jsonb_build_object('subVersionId',v_ing_ver,'code',v_ing_code,'q',coalesce((v_ing->>'qty')::numeric,0),'u',coalesce(v_ing->>'unit','kg')));
        elsif v_ing_id is not null then v_ingredients:=v_ingredients||jsonb_build_array(jsonb_build_object('articleId',v_ing_id,'code',v_ing_code,'q',coalesce((v_ing->>'qty')::numeric,0),'u',coalesce(v_ing->>'unit','kg'),'parage',0)); end if;
      end loop;
      insert into public.recette_versions(client_id,famille_id,version,rendement_qte,rendement_unite,ingredients,notes,active) values(v_client,v_fam,1,greatest(coalesce((v_item->>'yieldQty')::numeric,1),0.001),coalesce(v_item->>'yieldUnit','kg'),v_ingredients,'Catalogue Maître DZ 2026 — base modifiable',true) returning id into v_ver;
      v_versions:=v_versions||jsonb_build_object(v_code,v_ver::text); v_recipes:=v_recipes+1;
    else select rv.id into v_ver from public.recette_versions rv where rv.client_id=v_client and rv.famille_id=v_fam order by rv.active desc,rv.version desc limit 1; v_versions:=v_versions||jsonb_build_object(v_code,v_ver::text); end if;
    if coalesce(p_init_stock,false) and v_labo is not null and not exists(select 1 from public.lots where client_id=v_client and article_id=v_art) then
      v_qty:=greatest(coalesce((v_item->>'yieldQty')::numeric,1),1); insert into public.lots(client_id,article_id,site_id,numero,qte_init,qte_rest,pu,date_reception,ref) values(v_client,v_art,v_labo,'INIT-'||v_code,v_qty,v_qty,round(coalesce((v_item->>'estimatedUnitCostDa')::numeric,0),2),v_today,'stock-depart-catalogue-dz'); v_lots:=v_lots+1;
    end if;
  end loop;

  for v_item in select value from jsonb_array_elements(case when jsonb_typeof(p_payload->'products')='array' then p_payload->'products' else '[]'::jsonb end) loop
    v_code:=upper(left(btrim(coalesce(v_item->>'code','')),40)); v_name:=left(btrim(coalesce(v_item->>'nom','')),120);
    if v_code='' or v_name='' then continue; end if;
    select a.id into v_art from public.articles a where a.client_id=v_client and (upper(btrim(a.code))=v_code or lower(regexp_replace(btrim(a.nom),'[[:space:]]+',' ','g'))=lower(regexp_replace(v_name,'[[:space:]]+',' ','g'))) order by (upper(btrim(a.code))=v_code) desc limit 1;
    if v_art is null then
      insert into public.articles(client_id,code,nom,niveau,unite,seuil,pv_ht,tva,allergenes,traces,origine,dernier_pu_achat,prix_indicatif_dz,famille_catalogue,packs_catalogue) values(v_client,v_code,v_name,'produit',coalesce(v_item->>'sellUnit','u'),greatest(0,coalesce((v_item->>'seuil')::numeric,4)),greatest(0,coalesce((v_item->>'pvHt')::numeric,0)),greatest(0,least(100,coalesce((v_item->>'tva')::numeric,0))),'{}','{}','recette',coalesce((v_item->>'estimatedUnitCostDa')::numeric,0),true,nullif(v_item->>'family',''),array[coalesce(v_item->>'pack','PM')]) returning id into v_art; v_products:=v_products+1;
    else v_skipped:=v_skipped+1; end if;
    v_articles:=v_articles||jsonb_build_object(v_code,v_art::text);
    select f.id into v_fam from public.recette_familles f where f.client_id=v_client and (upper(btrim(f.code))=v_code or f.produit_id=v_art) limit 1;
    if v_fam is null then
      insert into public.recette_familles(client_id,code,nom,produit_id,famille_catalogue,packs_catalogue,prix_indicatif_dz,cout_estime_da) values(v_client,v_code,v_name,v_art,nullif(v_item->>'family',''),array[coalesce(v_item->>'pack','PM')],true,coalesce((v_item->>'estimatedUnitCostDa')::numeric,0)) returning id into v_fam;
      v_ingredients:='[]'::jsonb;
      for v_ing in select value from jsonb_array_elements(coalesce(v_item->'ingredients','[]'::jsonb)) loop
        v_ing_code:=upper(coalesce(v_ing->>'code','')); v_ing_id:=nullif(v_articles->>v_ing_code,'')::uuid; v_ing_ver:=nullif(v_versions->>v_ing_code,'')::uuid;
        if v_ing_ver is not null then v_ingredients:=v_ingredients||jsonb_build_array(jsonb_build_object('subVersionId',v_ing_ver,'code',v_ing_code,'q',coalesce((v_ing->>'qty')::numeric,0),'u',coalesce(v_ing->>'unit','kg')));
        elsif v_ing_id is not null then v_ingredients:=v_ingredients||jsonb_build_array(jsonb_build_object('articleId',v_ing_id,'code',v_ing_code,'q',coalesce((v_ing->>'qty')::numeric,0),'u',coalesce(v_ing->>'unit','kg'),'parage',0)); end if;
      end loop;
      insert into public.recette_versions(client_id,famille_id,version,rendement_qte,rendement_unite,ingredients,notes,active) values(v_client,v_fam,1,greatest(coalesce((v_item->>'yieldQty')::numeric,1),0.001),coalesce(v_item->>'sellUnit','u'),v_ingredients,'Catalogue Maître DZ 2026 — fiche modifiable',true) returning id into v_ver; v_recipes:=v_recipes+1;
    end if;
    if coalesce(p_init_stock,false) and v_boutique is not null and not exists(select 1 from public.lots where client_id=v_client and article_id=v_art) then
      v_qty:=greatest(coalesce((v_item->>'seuil')::numeric,4),1); insert into public.lots(client_id,article_id,site_id,numero,qte_init,qte_rest,pu,date_reception,ref) values(v_client,v_art,v_boutique,'INIT-'||v_code,v_qty,v_qty,round(coalesce((v_item->>'estimatedUnitCostDa')::numeric,0),2),v_today,'stock-depart-catalogue-dz'); v_lots:=v_lots+1;
    end if;
  end loop;
  if coalesce(p_init_stock,false) then update public.clients set stock_initialise=true where id=v_client; end if;
  return jsonb_build_object('ok',true,'tva',v_tva,'insertedMaterials',v_materials,'insertedBases',v_bases,'insertedProducts',v_products,'insertedRecipes',v_recipes,'skippedExisting',v_skipped,'lotsCreated',v_lots);
end $fn$;
revoke all on function public.importer_catalogue_maitre_dz(jsonb,boolean) from public,anon,authenticated;
grant execute on function public.importer_catalogue_maitre_dz(jsonb,boolean) to authenticated,service_role;

insert into public.app_schema_version(id,version) values(1,77)
on conflict(id) do update set version=greatest(public.app_schema_version.version,excluded.version),applique_le=now();

-- ===== 78-onboarding-oauth-et-profil-shop.sql =====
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
