  v_role text;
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
  v_net_ht numeric := 0;
  v_net_ttc numeric := 0;
  v_tva_distinct_count int := 0;
  v_tva_single numeric := 0;
  v_remise_tva numeric := 0;
  v_remise_ht numeric := 0;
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
  select u.role::text into v_role from public.utilisateurs u where u.auth_user_id = v_auth limit 1;

  if p_site_id is null then raise exception 'Site obligatoire.'; end if;
  if length(v_ticket) < 1 or length(v_ticket) > 80 then
    raise exception 'Ticket invalide.';
  end if;
  if v_is_credit then
    v_mode := 'cheque_virement';
  elsif v_mode not in ('especes', 'carte', 'mobile', 'cheque_virement') then
    raise exception 'Mode de reglement invalide.';
  end if;
  if v_remise_da < 0 or v_remise_da > 100000000 then
    raise exception 'Remise invalide.';
  end if;
  if v_emballage_da < 0 or v_emballage_da > 100000000 then
    raise exception 'Montant emballage invalide.';
  end if;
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
    if v_phone !~ '^213[567][0-9]{8}$' then
      raise exception 'Telephone mobile algerien invalide.';
    end if;
  end if;

  if not v_is_credit and p_paiements_detail is not null
     and jsonb_typeof(p_paiements_detail) = 'array'
     and jsonb_array_length(p_paiements_detail) > 0 then
    if jsonb_array_length(p_paiements_detail) > 6 then
      raise exception 'Trop de lignes de paiement mixte.';
    end if;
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

  select s.client_id into v_site_client from public.sites s where s.id = p_site_id;
  if v_site_client is null then raise exception 'Site introuvable.'; end if;
  if v_site_client <> v_client then raise exception 'Site hors perimetre.'; end if;
  if not public.patisgest_site_autorise(p_site_id) then
    raise exception 'Site non autorise pour ce compte.' using errcode = '42501';
  end if;
  -- Sérialise les tentatives concurrentes portant sur le même ticket.
  perform pg_advisory_xact_lock(hashtextextended(v_client::text || ':' || v_ticket, 0));

  -- Idempotence stricte avant toute écriture
  select v.id, v.numero, v.total_ht, v.total_ttc, v.mode_paiement, v.site_id, v.source,
         v.lignes, v.remise_da, v.emballage_da, v.emballage_libelle, v.vente_a_credit, v.paiements_detail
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
       or nullif(v_existing.emballage_libelle, '') is distinct from v_emb_label
       or coalesce(v_existing.paiements_detail, '[]'::jsonb) is distinct from v_splits
       or coalesce(v_existing.vente_a_credit, false) is distinct from v_is_credit then
      raise exception 'Ticket deja utilise pour une autre vente.' using errcode = '23505';
    end if;
    if (select cl.telephone from public.crm_ventes cv
        join public.crm_clients cl on cl.id = cv.crm_id
        where cv.vente_id = v_existing.id limit 1) is distinct from v_phone then
      raise exception 'Ticket deja attribue a un autre client.' using errcode = '23505';
    end if;
    if v_is_credit then
      select * into v_debt from public.credits_clients
       where client_id = v_client and vente_id = v_existing.id
       order by created_at asc limit 1;
      if not found or v_debt.nom_debiteur <> v_debtor or v_debt.telephone <> v_debt_phone or v_debt.type_compte <> v_debt_account then
        raise exception 'Ticket deja attribue a un autre debiteur.' using errcode = '23505';
      end if;
    end if;
    return jsonb_build_object(
      'sale_id', v_existing.id,
      'numero', v_existing.numero,
      'duplicate', true,
      'missing', 0,
      'totalHT', v_existing.total_ht,
      'totalTTC', v_existing.total_ttc,
      'remiseDa', v_existing.remise_da,
      'emballageDa', v_existing.emballage_da,
      'modePaiement', v_existing.mode_paiement,
      'lots', '[]'::jsonb,
      'creditId', v_debt.id
    );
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
    -- Une autre voie d'écriture ne partage pas forcément le verrou du ticket.
    -- Ne jamais confirmer un doublon sans vérifier ses données complètes.
    raise exception 'Conflit de ticket : vérifiez l’historique avant de reprendre.' using errcode = '23505';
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

    v_lignes_out := v_lignes_out || jsonb_build_object(
      'articleId', v_art.id,
      'code', v_art.code,
      'nom', v_art.nom,
      'qty', v_item.qte,
      'pu', v_art.pv_ht,
      'tva', v_art.tva,
      'totalHT', v_line_ht,
      'totalTTC', v_line_ttc,
      'ht', v_line_ht,
      'ttc', v_line_ttc,
      'lots', v_consumed,
      'missing', v_line_missing
    );
  end loop;

  -- Ligne d'emballage équilibrée (TVA 0 %, HT = TTC = emballage_da)
  if v_emballage_da > 0 then
    v_total_ht := round(v_total_ht + v_emballage_da, 2);
    v_total_ttc := round(v_total_ttc + v_emballage_da, 2);
    v_lignes_out := v_lignes_out || jsonb_build_object(
      'type', 'emballage',
      'nom', coalesce(v_emb_label, 'Emballage / Boite'),
      'tva', 0,
      'totalHT', v_emballage_da,
      'totalTTC', v_emballage_da,
      'ht', v_emballage_da,
      'ttc', v_emballage_da
    );
  end if;

  if v_remise_da > v_total_ttc then
    raise exception 'Remise superieure au montant du panier.';
  end if;

  -- Ligne de remise équilibrée : préserve Σ HT + Σ TVA = Σ TTC au centime
  v_net_ht := v_total_ht;
  v_net_ttc := v_total_ttc;
  if v_remise_da > 0 then
    select count(distinct (x->>'tva')::numeric), min((x->>'tva')::numeric)
      into v_tva_distinct_count, v_tva_single
      from jsonb_array_elements(v_lignes_out) x
     where x ? 'tva';

    v_net_ttc := round(v_total_ttc - v_remise_da, 2);
    if v_tva_distinct_count = 1 then
      v_remise_tva := coalesce(v_tva_single, 0);
      v_net_ht := round(v_net_ttc / (1 + v_remise_tva / 100), 2);
      v_remise_ht := round(v_total_ht - v_net_ht, 2);
    else
      v_remise_ht := case when v_total_ttc > 0 then round(v_remise_da * (v_total_ht / v_total_ttc), 2) else v_remise_da end;
      v_remise_tva := case when v_remise_ht > 0 then round(((v_remise_da - v_remise_ht) / v_remise_ht) * 100, 2) else 0 end;
      v_net_ht := round(v_total_ht - v_remise_ht, 2);
    end if;

    v_lignes_out := v_lignes_out || jsonb_build_object(
      'type', 'remise',
      'nom', 'Remise caisse',
      'tva', v_remise_tva,
      'totalHT', -v_remise_ht,
      'totalTTC', -v_remise_da,
      'ht', -v_remise_ht,
      'ttc', -v_remise_da
    );
  end if;

  -- Contrôle d'équilibre des paiements mixtes contre le net TTC encaissé
  if not v_is_credit and jsonb_array_length(v_splits) > 0 then
    if abs(v_split_sum - v_net_ttc) > 0.05 then
      raise exception 'La somme des paiements mixtes (%) ne correspond pas au net TTC (%).', v_split_sum, v_net_ttc;
    end if;
  end if;

  update public.ventes v
     set lignes = v_lignes_out,
         manquants = v_manquants,
         total_ht = round(v_net_ht, 2),
         total_ttc = round(v_net_ttc, 2),
         remise_da = v_remise_da,
         emballage_da = v_emballage_da,
         emballage_libelle = v_emb_label,
         paiements_detail = v_splits,
         vente_a_credit = v_is_credit
   where v.id = v_sale_id;

  -- Fidélité CRM atomique sur le montant NET réellement encaissé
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
             dernier_achat = v_today,
             updated_at = now()
       where id = v_customer and client_id = v_client;
    end if;
  end if;

  -- Carnet crédit atomique sur le montant NET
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
    'sale_id', v_sale_id,
    'numero', v_numero,
    'duplicate', false,
    'missing', v_missing_total,
    'totalHT', round(v_net_ht, 2),
    'totalTTC', round(v_net_ttc, 2),
    'remiseDa', v_remise_da,
    'emballageDa', v_emballage_da,
    'modePaiement', v_mode,
    'lines', jsonb_array_length(v_lignes_out),
    'lots', v_all_lots,
    'creditId', v_debt.id
  );
end;
$function$;

revoke all on function public.vendre_panier_complet(uuid, jsonb, text, text, numeric, numeric, text, jsonb, jsonb, text) from public, anon, authenticated;
grant execute on function public.vendre_panier_complet(uuid, jsonb, text, text, numeric, numeric, text, jsonb, jsonb, text) to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 7. Durcissement `enregistrer_ajustement_inventaire`
--    - Vérifie que `p_article_id` appartient bien au tenant (`articles.client_id`)
--    - Vérifie `patisgest_verifier_acces_equipe()`
--    - Force `v_pu := 0` pour le rôle `labo` (étanchéité financière)
--    - Numéro de lot unique anti-collision (microsecondes + 4 hex aléatoires)
--    - Paramètre optionnel `p_dlc date default null`
-- ---------------------------------------------------------------------------
drop function if exists public.enregistrer_ajustement_inventaire(uuid, uuid, numeric, numeric, text);

create or replace function public.enregistrer_ajustement_inventaire(
  p_article_id uuid,
  p_site_id uuid,
  p_delta numeric,
  p_pu numeric default 0,
  p_motif text default 'Inventaire physique',
  p_dlc date default null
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
  v_art_client uuid;
  v_dlc date;
  v_lot_num text;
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
  if not coalesce((public.patisgest_verifier_acces_equipe()->>'autorise')::boolean, false) then
    raise exception 'Acces equipe suspendu.' using errcode = '42501';
  end if;
  if not public.patisgest_site_autorise(p_site_id) then
    raise exception 'Site non autorise.' using errcode = '42501';
  end if;

  select a.client_id into v_art_client
    from public.articles a
   where a.id = p_article_id;
  if v_art_client is null then
    raise exception 'Article introuvable.' using errcode = 'P0001';
  end if;
  if v_art_client <> v_client then
    raise exception 'Article hors perimetre.' using errcode = '42501';
  end if;

  -- Le laboratoire ne manipule jamais de valorisation financière
  if v_role = 'labo' then
    v_pu := 0;
  end if;

  if v_delta = 0 then
    return jsonb_build_object('delta', 0, 'lots_modifies', 0);
  end if;

  if v_delta > 0 then
    v_dlc := coalesce(p_dlc, v_today + 30);
    v_lot_num := 'INV-' || to_char(clock_timestamp() at time zone 'Africa/Algiers', 'YYYYMMDD-HH24MISS-US')
                 || '-' || substr(md5(p_article_id::text || clock_timestamp()::text || random()::text), 1, 4);

    insert into public.lots (
      client_id, article_id, site_id, numero, qte_init, qte_rest, pu, dlc
    ) values (
      v_client, p_article_id, p_site_id,
      v_lot_num,
      v_delta, v_delta, v_pu, v_dlc
    )
    returning id into v_new_lot_id;

    insert into public.mouvements (
      client_id, article_id, lot_id, site_id, type, qte, pu, ref, motif, date_mvt
    ) values (
      v_client, p_article_id, v_new_lot_id, p_site_id, 'entree',
      v_delta, v_pu, 'INV-PLUS', v_motif, v_today
    );

    return jsonb_build_object('delta', v_delta, 'lot_id', v_new_lot_id, 'numero', v_lot_num);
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
        -v_take, case when v_role = 'labo' then 0 else coalesce(nullif(v_lot.pu, 0), v_pu) end,
        'INV-' || left(v_lot.numero, 36), v_motif, v_today
      );

      v_reste := round(v_reste - v_take, 4);
    end loop;

    return jsonb_build_object('delta', v_delta, 'non_couvert', v_reste);
  end if;
end
$fn$;

revoke all on function public.enregistrer_ajustement_inventaire(uuid, uuid, numeric, numeric, text, date) from public, anon, authenticated;
grant execute on function public.enregistrer_ajustement_inventaire(uuid, uuid, numeric, numeric, text, date) to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 8. Affectation atomique des sites équipe (service_role uniquement)
-- ---------------------------------------------------------------------------
create or replace function public.equipe_definir_sites_admin(
  p_client_id uuid,
  p_utilisateur_id uuid,
  p_site_ids uuid[]
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $fn$
declare
  v_user_role text;
  v_valid_ids uuid[];
  v_sid uuid;
begin
  if p_client_id is null or p_utilisateur_id is null then
    raise exception 'Parametres invalides.' using errcode = '22023';
  end if;

  select u.role::text into v_user_role
    from public.utilisateurs u
   where u.id = p_utilisateur_id
     and u.client_id = p_client_id
     for update;
  if not found then
    raise exception 'Membre introuvable.' using errcode = 'P0001';
  end if;
  if v_user_role not in ('labo', 'vendeur') then
    raise exception 'Affectation de sites reservee aux comptes labo et vendeur.' using errcode = '42501';
  end if;

  select coalesce(array_agg(distinct s.id), '{}'::uuid[])
    into v_valid_ids
    from public.sites s
   where s.client_id = p_client_id
     and s.id = any(coalesce(p_site_ids, '{}'::uuid[]))
     and (v_user_role <> 'vendeur' or s.type = 'boutique');

  if coalesce(array_length(v_valid_ids, 1), 0) = 0 then
    raise exception 'Au moins un site autorise est obligatoire.' using errcode = 'P0001';
  end if;

  delete from public.equipe_sites
   where utilisateur_id = p_utilisateur_id;

  foreach v_sid in array v_valid_ids loop
    insert into public.equipe_sites (utilisateur_id, site_id)
    values (p_utilisateur_id, v_sid)
    on conflict do nothing;
  end loop;

  return jsonb_build_object('utilisateur_id', p_utilisateur_id, 'site_ids', to_jsonb(v_valid_ids));
end
$fn$;

revoke all on function public.equipe_definir_sites_admin(uuid, uuid, uuid[]) from public, anon, authenticated;
grant execute on function public.equipe_definir_sites_admin(uuid, uuid, uuid[]) to service_role;

-- ---------------------------------------------------------------------------
-- 9. Limitation de débit durable (anti brute-force multi-instances) &
--    Idempotence persistante PâtiAssistant
-- ---------------------------------------------------------------------------
create table if not exists public.patisgest_rate_limits (
  bucket text primary key check (length(btrim(bucket)) between 1 and 180),
  hits integer not null default 0 check (hits >= 0),
  window_reset_at timestamptz not null,
  updated_at timestamptz not null default now()
);

alter table public.patisgest_rate_limits enable row level security;
revoke all on public.patisgest_rate_limits from public, anon, authenticated;
grant select, insert, update, delete on public.patisgest_rate_limits to service_role;

create or replace function public.patisgest_rate_limit_check(
  p_bucket text,
  p_limit integer,
  p_window_seconds integer
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $fn$
declare
  v_bucket text := left(btrim(coalesce(p_bucket, '')), 180);
  v_limit integer := greatest(1, coalesce(p_limit, 10));
  v_win integer := greatest(1, coalesce(p_window_seconds, 60));
  v_now timestamptz := now();
  v_row public.patisgest_rate_limits%rowtype;
  v_hits integer;
  v_reset timestamptz;
begin
  if length(v_bucket) = 0 then
    return jsonb_build_object('ok', true, 'remaining', v_limit, 'retry_after_sec', 0);
  end if;

  insert into public.patisgest_rate_limits (bucket, hits, window_reset_at, updated_at)
  values (v_bucket, 1, v_now + make_interval(secs => v_win), v_now)
  on conflict (bucket) do update
    set hits = case
                 when public.patisgest_rate_limits.window_reset_at <= v_now then 1
                 else public.patisgest_rate_limits.hits + 1
               end,
        window_reset_at = case
                            when public.patisgest_rate_limits.window_reset_at <= v_now
                            then v_now + make_interval(secs => v_win)
                            else public.patisgest_rate_limits.window_reset_at
                          end,
        updated_at = v_now
  returning * into v_row;

  v_hits := v_row.hits;
  v_reset := v_row.window_reset_at;

  if v_hits > v_limit then
    return jsonb_build_object(
      'ok', false,
      'remaining', 0,
      'retry_after_sec', greatest(1, ceil(extract(epoch from (v_reset - v_now)))::integer)
    );
  end if;

  return jsonb_build_object(
    'ok', true,
    'remaining', greatest(0, v_limit - v_hits),
    'retry_after_sec', 0
  );
end
$fn$;

revoke all on function public.patisgest_rate_limit_check(text, integer, integer) from public, anon, authenticated;
grant execute on function public.patisgest_rate_limit_check(text, integer, integer) to service_role;

create or replace function public.patisgest_rate_limit_reset(p_bucket text)
returns void
language plpgsql
security definer
set search_path = ''
as $fn$
begin
  delete from public.patisgest_rate_limits
   where bucket = left(btrim(coalesce(p_bucket, '')), 180);
end
$fn$;

revoke all on function public.patisgest_rate_limit_reset(text) from public, anon, authenticated;
grant execute on function public.patisgest_rate_limit_reset(text) to service_role;

create table if not exists public.assistant_idempotency (
  client_id uuid not null references public.clients(id) on delete cascade,
  auth_user_id uuid not null,
  token text not null check (length(btrim(token)) between 1 and 120),
  result_json jsonb not null,
  expires_at timestamptz not null default (now() + interval '15 minutes'),
  created_at timestamptz not null default now(),
  primary key (client_id, auth_user_id, token)
);

create index if not exists idx_assistant_idempotency_expires
  on public.assistant_idempotency (expires_at);

alter table public.assistant_idempotency enable row level security;
revoke all on public.assistant_idempotency from public, anon, authenticated;
grant select, insert, update, delete on public.assistant_idempotency to service_role;

create or replace function public.assistant_idempotency_lire(p_token text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $fn$
declare
  v_auth uuid := auth.uid();
  v_client uuid := public.patisgest_mon_client();
  v_token text := left(btrim(coalesce(p_token, '')), 120);
  v_res jsonb;
begin
  if v_auth is null or v_client is null or length(v_token) = 0 then
    return null;
  end if;

  select ai.result_json into v_res
    from public.assistant_idempotency ai
   where ai.client_id = v_client
     and ai.auth_user_id = v_auth
     and ai.token = v_token
     and ai.expires_at > now()
   limit 1;

  return v_res;
end
$fn$;

revoke all on function public.assistant_idempotency_lire(text) from public, anon, authenticated;
grant execute on function public.assistant_idempotency_lire(text) to authenticated, service_role;

create or replace function public.assistant_idempotency_ecrire(
  p_token text,
  p_result jsonb,
  p_ttl_seconds integer default 600
)
returns void
language plpgsql
security definer
set search_path = ''
as $fn$
declare
  v_auth uuid := auth.uid();
  v_client uuid := public.patisgest_mon_client();
  v_token text := left(btrim(coalesce(p_token, '')), 120);
  v_ttl integer := greatest(60, least(3600, coalesce(p_ttl_seconds, 600)));
begin
  if v_auth is null or v_client is null or length(v_token) = 0 or p_result is null then
    return;
  end if;

  delete from public.assistant_idempotency
   where client_id = v_client
     and expires_at <= now();

  insert into public.assistant_idempotency (
    client_id, auth_user_id, token, result_json, expires_at
  ) values (
    v_client, v_auth, v_token, p_result, now() + make_interval(secs => v_ttl)
  )
  on conflict (client_id, auth_user_id, token) do update
    set result_json = excluded.result_json,
        expires_at = excluded.expires_at;
end
$fn$;

revoke all on function public.assistant_idempotency_ecrire(text, jsonb, integer) from public, anon, authenticated;
grant execute on function public.assistant_idempotency_ecrire(text, jsonb, integer) to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 10. Synchronisation du pack de démarrage algérien (35 articles + viennoiserie)
-- ---------------------------------------------------------------------------
create or replace function public.importer_pack_patisserie_dz(
  p_activite text default 'mixte',
  p_tva text default 'ifu_0'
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
  v_total integer := 0;
  v_imported integer := 0;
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
  if p_activite not in ('mixte', 'boulangerie', 'viennoiserie', 'patisserie', 'cake_shop') then
    raise exception 'Activite invalide.';
  end if;
  if p_tva not in ('ifu_0', 'reel_dz') then
    raise exception 'Regime TVA invalide.';
  end if;

  with pack(code, nom, niveau, unite, seuil, prix_da, tva_reel, secteur) as (
    values
    ('PF-BGO', 'Baguette ordinaire (subventionnée)', 'produit', 'pcs', 100, 10, 0, 'boulangerie'),
    ('PF-BAG', 'Baguette traditionnelle', 'produit', 'pcs', 40, 10, 0, 'boulangerie'),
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
    ('MP-FAR', 'Farine pâtissière / boulangère', 'matiere', 'kg', 25, 20, 0, 'commun'),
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
        when p_tva = 'ifu_0' then prix_da::numeric
        else round((prix_da::numeric / (1 + tva_reel::numeric / 100))::numeric, 2)
      end as pv_ht,
      case when p_tva = 'ifu_0' then 0 else tva_reel end::numeric(5,2) as tva
    from pack
    where p_activite = 'mixte' or secteur = 'commun' or secteur = p_activite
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
  select (select count(*)::int from selection), (select count(*)::int from insere)
    into v_total, v_imported;

  return jsonb_build_object(
    'ok', true,
    'imported', v_imported,
    'total', v_total,
    'client_id', v_client,
    'activite', p_activite,
    'tva', p_tva
  );
end;
$fn$;

revoke all on function public.importer_pack_patisserie_dz(text, text) from public, anon, authenticated;
grant execute on function public.importer_pack_patisserie_dz(text, text) to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- Fabrication rapide : les trois étapes doivent réussir ou être toutes annulées.
create or replace function public.produire_fournee_rapide(
  p_version_id uuid, p_site_id uuid, p_qte numeric, p_date date,
  p_numero_lot text, p_dlc date default null
) returns jsonb
language plpgsql
security invoker
set search_path = ''
as $fn$
declare
  v_created jsonb;
  v_id uuid;
  v_result jsonb;
begin
  v_created := public.creer_of(p_version_id, p_site_id, p_qte, p_date, null);
  v_id := (v_created->>'of_id')::uuid;
  if v_id is null then raise exception 'Ordre de fabrication non confirmé.'; end if;
  perform public.demarrer_of(v_id);
  v_result := public.terminer_of(v_id, p_qte, p_numero_lot, p_dlc);
  return v_result;
end
$fn$;
revoke all on function public.produire_fournee_rapide(uuid, uuid, numeric, date, text, date) from public, anon, authenticated;
grant execute on function public.produire_fournee_rapide(uuid, uuid, numeric, date, text, date) to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- PâtiAssistant : règlement de crédit, mutation et reçu dans UNE transaction.
-- Les reçus n'expirent pas : une réponse réseau perdue peut être rejouée plus
-- tard sans payer deux fois. Ils sont isolés et ne sont pas modifiables par le
-- navigateur, contrairement au cache générique assistant_idempotency.
create table if not exists public.pati_reglements_requetes (
  client_id uuid not null references public.clients(id) on delete cascade,
  cle uuid not null,
  auth_user_id uuid not null,
  credit_id uuid not null,
  montant_da numeric not null,
  resultat jsonb not null,
  cree_le timestamptz not null default now(),
  primary key (client_id, cle)
);
alter table public.pati_reglements_requetes enable row level security;
revoke all on public.pati_reglements_requetes from public, anon, authenticated;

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
  -- La fonction métier verrouille le crédit, contrôle le solde et l'appartenance.
  v_resultat := public.enregistrer_reglement_credit(p_credit_id, p_montant_da, 'PâtiAssistant');
  insert into public.pati_reglements_requetes (client_id, cle, auth_user_id, credit_id, montant_da, resultat)
    values (v_client, p_cle, v_auth, p_credit_id, p_montant_da, v_resultat);
  return v_resultat || pg_catalog.jsonb_build_object('duplicate', false);
end
$fn$;
revoke all on function public.pati_regler_credit(uuid, uuid, uuid, uuid, numeric) from public, anon, authenticated;
grant execute on function public.pati_regler_credit(uuid, uuid, uuid, uuid, numeric) to authenticated;

-- ---------------------------------------------------------------------------
-- 11. Version de schéma -> 68
-- ---------------------------------------------------------------------------
insert into public.app_schema_version (id, version) values (1, 68)
on conflict (id) do update
  set version = greatest(public.app_schema_version.version, excluded.version),
      applique_le = now();

-- ===== 69-solidification-integrite-complete.sql =====
-- =============================================================================
-- Migration 69 — Solidification intégrité complète (vues, restauration, tiroir)
--
-- Additive et 100 % rejouable. Aucune migration 01..68 n'est modifiée.
-- Contenu :
--   1. Owner-Switch : `proprietaire` lit les 10 vues de rôles, rédaction
--      financière et isolation tenant/site inchangées pour `labo`/`vendeur`.
--   2. Restauration : `patisgest_en_restauration` + silence de
--      `patisgest_audit_ligne`/`patisgest_audit_terrain_dz` pendant la
--      transaction, gardes des triggers métier, et UNE seule trace
--      `restauration_sauvegarde` (Loi 18-07 renforcée, pas affaiblie).
--   3. Garde anti-fraude `sorties_tiroir` + verrou après clôture.
--   4. Avoirs espèces plafonnés aux espèces réellement encaissées, et
--      règlements de crédits ESPÈCES agrégés au tiroir.
--   5. `vendre_panier_complet` : prorata TVA exact par taux sur les remises.
--   6. RPC atomiques labo-safe et administratives.
--
-- Invariants : zéro `current_date` (Africa/Algiers uniquement), zéro grant
-- EXECUTE à PUBLIC/anon, version de schéma -> 69.
-- =============================================================================

do $guard$
begin
  if to_regclass('public.app_schema_version') is null then
    raise exception 'Migration 69 : table app_schema_version absente (migrations 35..68 requises).';
  end if;
  if to_regprocedure('public.patisgest_restaurer_sauvegarde_interne(jsonb)') is null then
    raise exception 'Migration 69 : patisgest_restaurer_sauvegarde_interne absente (migrations 18..68 requises).';
  end if;
end
$guard$;

-- ---------------------------------------------------------------------------
-- 1. Verrou de restauration et garde de rôle par vue
-- ---------------------------------------------------------------------------
create table if not exists public.patisgest_restauration_lock (
  txid bigint primary key,
  client_id uuid not null,
  cree_le timestamptz not null default now()
);
alter table public.patisgest_restauration_lock enable row level security;
revoke all on public.patisgest_restauration_lock from public, anon, authenticated;

-- Vrai pendant la seule transaction de restauration du tenant. Utilisé par les
-- triggers pour ne pas rejouer la logique métier sur des lignes réinsérées.
create or replace function public.patisgest_en_restauration(p_client uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
      from public.patisgest_restauration_lock l
     where l.txid = txid_current()
       and l.client_id = p_client
  );
$$;
revoke all on function public.patisgest_en_restauration(uuid) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 2. Vues par rôle : `proprietaire` autorisé (Owner-Switch).
--    Colonnes, projections financières et portée par site strictement
--    identiques aux définitions 50/63/68 remplacées ici.
-- ---------------------------------------------------------------------------
create or replace view public.labo_articles with (security_barrier = true) as
  select id, client_id, code, nom, niveau, unite, seuil, allergenes, traces, created_at, origine, alerte_jours
    from public.articles
   where client_id = public.patisgest_mon_client()
     and public.patisgest_mon_role() in ('labo', 'proprietaire')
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

create or replace view public.labo_recette_versions with (security_barrier = true) as
  select v.id, v.client_id, v.famille_id, v.version, v.rendement_qte, v.rendement_unite,
         v.cuisson_perte_pct, v.mo_min, v.active, v.created_at,
         coalesce((
           select jsonb_agg(
             jsonb_strip_nulls(jsonb_build_object(
               'articleId', case when jsonb_typeof(x.val->'articleId') = 'string' then x.val->>'articleId' end,
               'code', case when jsonb_typeof(x.val->'code') = 'string' and length(x.val->>'code') <= 40 then x.val->>'code' end,
               'subVersionId', case when jsonb_typeof(x.val->'subVersionId') = 'string' then x.val->>'subVersionId' end,
               'q', case when jsonb_typeof(x.val->'q') = 'number' then x.val->'q' end,
               'u', case when jsonb_typeof(x.val->'u') = 'string' then x.val->>'u' end,
               'parage', case when jsonb_typeof(x.val->'parage') = 'number' then x.val->'parage' end
             ))
             order by x.pos
           )
           from jsonb_array_elements(case when jsonb_typeof(v.ingredients) = 'array' then v.ingredients else '[]'::jsonb end) with ordinality x(val, pos)
         ), '[]'::jsonb) as ingredients
    from public.recette_versions v
   where v.client_id = public.patisgest_mon_client()
     and public.patisgest_mon_role() in ('labo', 'proprietaire')
     and (
       public.patisgest_module_autorise('recettes')
       or public.patisgest_module_autorise('production')
       or public.patisgest_module_autorise('planning')
     );

create or replace view public.labo_ventes_quantites with (security_barrier = true) as
  select v.id, v.client_id, v.site_id, v.date_vente, v.source,
         coalesce((
           select jsonb_agg(
             jsonb_build_object(
               'articleId', case when jsonb_typeof(x.val->'articleId') = 'string' and x.val->>'articleId' ~* '^[0-9a-f-]{36}$' then x.val->>'articleId' end,
               'qty', case when jsonb_typeof(x.val->'qty') = 'number' then x.val->'qty' end
             )
             order by x.pos
           )
           from jsonb_array_elements(case when jsonb_typeof(v.lignes) = 'array' then v.lignes else '[]'::jsonb end) with ordinality x(val, pos)
         ), '[]'::jsonb) as lignes
    from public.ventes v
   where v.client_id = public.patisgest_mon_client()
     and public.patisgest_mon_role() in ('labo', 'proprietaire')
     and public.patisgest_site_autorise(v.site_id)
     and public.patisgest_module_autorise('planning');

create or replace view public.labo_ordres_fabrication with (security_barrier = true) as
  select id, client_id, famille_id, version_id, site_id, numero, qte_prevue, qte_realisee,
         date_prevue, date_lancement, statut, client_ref,
         jsonb_build_object('recette', snapshot->>'recette', 'version', snapshot->>'version', 'devis', snapshot->>'devis') as snapshot,
         created_at
    from public.ordres_fabrication
   where client_id = public.patisgest_mon_client()
     and public.patisgest_mon_role() in ('labo', 'proprietaire')
     and public.patisgest_site_autorise(site_id)
     and (public.patisgest_module_autorise('production') or public.patisgest_module_autorise('planning'));

create or replace view public.labo_cakes with (security_barrier = true) as
  select id, client_id, numero, client_nom, telephone, date_event, nb_parts, statut,
         cgv, version_id, site_id, qte_fabrication, of_id, created_at
    from public.cakes
   where client_id = public.patisgest_mon_client()
     and public.patisgest_mon_role() in ('labo', 'proprietaire')
     and public.patisgest_site_autorise(site_id)
     and (public.patisgest_module_autorise('cake-design') or public.patisgest_module_autorise('planning'));

create or replace view public.labo_bons_commande with (security_barrier = true) as
  select b.id, b.client_id, b.fournisseur_id, b.numero, b.date_bc, b.statut, b.created_at,
         coalesce((
           select jsonb_agg(
             jsonb_build_object(
               'articleId', case when jsonb_typeof(l.v->'articleId') = 'string' and l.v->>'articleId' ~* '^[0-9a-f-]{36}$' then l.v->>'articleId' else null end,
               'qte', case when jsonb_typeof(l.v->'qte') = 'number' then l.v->'qte' else null end,
               'recu', case when jsonb_typeof(l.v->'recu') = 'number' then l.v->'recu' else null end
             )
             order by l.ord
           )
           from jsonb_array_elements(case when jsonb_typeof(b.lignes) = 'array' then b.lignes else '[]'::jsonb end) with ordinality as l(v, ord)
         ), '[]'::jsonb) as lignes
    from public.bons_commande b
   where b.client_id = public.patisgest_mon_client()
     and public.patisgest_mon_role() in ('labo', 'proprietaire')
     and public.patisgest_tous_sites_autorises()
     and public.patisgest_module_autorise('achats');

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

create or replace view public.vendeur_ordres_fabrication with (security_barrier = true) as
  select o.id, o.client_id, o.site_id, o.numero, o.qte_prevue, o.qte_realisee,
         o.date_prevue, o.date_lancement, o.statut, o.created_at,
         jsonb_strip_nulls(jsonb_build_object(
           'recette', case when jsonb_typeof(o.snapshot->'recette') = 'string' then o.snapshot->'recette' end,
           'version', case when jsonb_typeof(o.snapshot->'version') = 'number' then o.snapshot->'version' end,
           'devis', case when jsonb_typeof(o.snapshot->'devis') = 'string' then o.snapshot->'devis' end
         )) as snapshot
    from public.ordres_fabrication o
   where o.client_id = public.patisgest_mon_client()
     and public.patisgest_mon_role() in ('vendeur', 'proprietaire')
     and public.patisgest_site_autorise(o.site_id)
     and (
       public.patisgest_module_autorise('production')
       or public.patisgest_module_autorise('planning')
       or public.patisgest_module_autorise('cake-design')
     );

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
   and public.patisgest_mon_role() in ('vendeur', 'proprietaire')
   and public.patisgest_site_autorise(v.site_id)
   and public.patisgest_module_autorise('caisse')
   and coalesce((public.patisgest_verifier_acces_equipe()->>'autorise')::boolean, false);

revoke all on public.labo_articles, public.labo_lots, public.labo_recette_versions,
  public.labo_ventes_quantites, public.labo_ordres_fabrication, public.labo_cakes,
  public.labo_bons_commande, public.vendeur_lots, public.vendeur_ordres_fabrication,
  public.vendeur_ventes from public, anon;
grant select on public.labo_articles, public.labo_lots, public.labo_recette_versions,
  public.labo_ventes_quantites, public.labo_ordres_fabrication, public.labo_cakes,
  public.labo_bons_commande, public.vendeur_lots, public.vendeur_ordres_fabrication,
  public.vendeur_ventes to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 3. Tiroir : avoirs espèces plafonnés au cash encaissé + règlements crédits
-- ---------------------------------------------------------------------------

-- Un avoir ne peut retirer du tiroir plus d'espèces que la vente n'en a
-- réellement encaissées (ventes crédit exclues, paiements mixtes ventilés).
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
      case
        when coalesce(v.vente_a_credit, false) then 0::numeric
        when jsonb_typeof(v.paiements_detail) = 'array' and jsonb_array_length(v.paiements_detail) > 0 then
          coalesce((
            select sum(coalesce((p->>'amountDa')::numeric, 0))
              from jsonb_array_elements(v.paiements_detail) p
             where p->>'mode' = 'especes'
          ), 0::numeric)
        when coalesce(v.mode_paiement, 'especes') = 'especes' then coalesce(v.total_ttc, 0)
        else 0::numeric
      end as cash_paye
    from public.avoirs a
    join public.ventes v on v.id = a.vente_id and v.client_id = a.client_id
   where a.client_id = p_client
     and a.site_id = p_site_id
     and (a.cree_le at time zone 'Africa/Algiers')::date = p_date
   group by a.vente_id, v.vente_a_credit, v.paiements_detail, v.mode_paiement, v.total_ttc
  )
  select coalesce(sum(least(sum_avoirs, cash_paye)), 0)
    from par_vente
   where cash_paye > 0;
$$;
revoke all on function public.patisgest_avoirs_especes_jour(uuid, uuid, date) from public, anon, authenticated;

-- Règlements de crédits encaissés en espèces pour ce site et cette journée.
create or replace function public.patisgest_reglements_credits_especes_jour(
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
  select coalesce(sum(coalesce((r->>'montant_da')::numeric, 0)), 0)
    from public.credits_clients cc
    cross join lateral jsonb_array_elements(
      case when jsonb_typeof(cc.reglements) = 'array' then cc.reglements else '[]'::jsonb end
    ) r
   where cc.client_id = p_client
     and coalesce(r->>'mode', '') = 'especes'
     and r->>'site_id' = p_site_id::text
     and nullif(r->>'at', '') is not null
     and ((r->>'at')::timestamptz at time zone 'Africa/Algiers')::date = p_date;
$$;
revoke all on function public.patisgest_reglements_credits_especes_jour(uuid, uuid, date) from public, anon, authenticated;

-- `enregistrer_reglement_credit` : ajout de `p_mode` et `p_site_id`.
-- L'ancienne surcharge (uuid, numeric, text) est SUPPRIMÉE pour que la fonction
-- appelante historique `pati_regler_credit` (créée par la migration 68) soit
-- re-résolue vers la nouvelle signature via ses valeurs par défaut. Sans ce
-- drop, un appel à 3 arguments resterait ambigu (42725).
drop function if exists public.enregistrer_reglement_credit(uuid, numeric, text);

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
  v_new_regle numeric(12,2);
  v_new_statut text;
  v_mode text := case when p_mode in ('especes', 'carte', 'mobile', 'cheque_virement') then p_mode else 'especes' end;
  v_entry jsonb;
begin
  if v_auth is null then raise exception 'Non authentifie.'; end if;
  select u.client_id, u.role::text into v_client, v_role
    from public.utilisateurs u where u.auth_user_id = v_auth limit 1;
  if v_client is null then raise exception 'Compte introuvable.'; end if;
  if v_role not in ('proprietaire', 'vendeur') then
    raise exception 'Role non autorise.' using errcode = '42501';
  end if;
  if not coalesce((public.patisgest_verifier_acces_equipe()->>'autorise')::boolean, false) then
    raise exception 'Acces equipe suspendu.' using errcode = '42501';
  end if;
  perform public.patisgest_exiger_modules(array['caisse']);
  if p_montant_da is null or p_montant_da <= 0 or p_montant_da > 100000000 then
    raise exception 'Montant invalide.' using errcode = 'P0001';
  end if;
  if p_site_id is not null then
    if not exists (select 1 from public.sites s where s.id = p_site_id and s.client_id = v_client)
       or not public.patisgest_site_autorise(p_site_id) then
      raise exception 'Site non autorise.' using errcode = '42501';
    end if;
  end if;

  select * into v_row
    from public.credits_clients
   where id = p_credit_id and client_id = v_client
   for update;

  if not found then raise exception 'Credit introuvable.' using errcode = 'P0001'; end if;
  if v_row.statut <> 'ouvert' then
    raise exception 'Ce credit est deja solde ou annule.' using errcode = 'P0001';
  end if;

  v_new_regle := round((v_row.montant_regle_da + p_montant_da)::numeric, 2);
  if v_new_regle > v_row.montant_total_da then
    raise exception 'Le montant depasse le reste a payer.' using errcode = 'P0001';
  end if;

  v_new_statut := case when v_new_regle >= v_row.montant_total_da then 'solde' else 'ouvert' end;
  v_entry := jsonb_strip_nulls(jsonb_build_object(
    'montant_da', round(p_montant_da::numeric, 2),
    'mode', v_mode,
    'site_id', case when p_site_id is not null then p_site_id::text else null end,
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

-- Clôture du tiroir : avoirs plafonnés + règlements de crédits espèces inclus.
-- Clés de bilan existantes préservées (dont `remboursements_especes_da`).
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
  v_credits_especes numeric := 0;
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

  -- Sérialise les validations simultanées pour (tenant, site, date).
  perform pg_advisory_xact_lock(
    hashtextextended(v_client::text || ':tiroir:' || p_site_id::text || ':' || p_date::text, 0)
  );

  v_ventes_especes := public.patisgest_ventes_especes_jour(v_client, p_site_id, p_date);
  v_avoirs_especes := public.patisgest_avoirs_especes_jour(v_client, p_site_id, p_date);
  v_credits_especes := public.patisgest_reglements_credits_especes_jour(v_client, p_site_id, p_date);
  v_avances := public.avances_tiroir_jour(p_site_id, p_date);
  v_sorties_tiroir := public.patisgest_sorties_tiroir_jour(v_client, p_site_id, p_date);

  v_attendu_effectif := round((v_ventes_especes - v_avoirs_especes + v_credits_especes - v_avances - v_sorties_tiroir)::numeric, 2);

  select coalesce(max(c.revision), 0) into v_existing
    from public.clotures c
   where c.client_id = v_client and c.site_id = p_site_id and c.date_cloture = p_date;
  v_revision := v_existing + 1;

  v_bilan := jsonb_build_object(
    'fond_ouverture', round(p_fond_initial::numeric, 2),
    'ventes_especes_da', round(v_ventes_especes::numeric, 2),
    'avoirs_especes_da', round(v_avoirs_especes::numeric, 2),
    'remboursements_especes_da', round(v_avoirs_especes::numeric, 2),
    'reglements_credits_especes_da', round(v_credits_especes::numeric, 2),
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

-- Alignement du trigger de clôture produits : mêmes montants, mêmes clés.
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
  credits_cash numeric;
  fond numeric;
  counted numeric;
  withdrawals numeric;
  expected numeric;
begin
  if new.caisse_bilan is null then return new; end if;
  if public.patisgest_en_restauration(new.client_id) then
    return new;
  end if;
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
  credits_cash := public.patisgest_reglements_credits_especes_jour(new.client_id, new.site_id, new.date_cloture);
  new.caisse_bilan := new.caisse_bilan || jsonb_build_object(
    'avances_salariales_da', round(a, 2),
    'sorties_tiroir_da', round(sorties, 2),
    'reglements_credits_especes_da', round(credits_cash, 2)
  );
  if new.caisse_bilan ? 'especesComptees' then
    fond := public.suite_num(coalesce(new.caisse_bilan->'fondInitial', '0'));
    counted := public.suite_num(new.caisse_bilan->'especesComptees');
    withdrawals := public.suite_num(coalesce(new.caisse_bilan->'sortiesEspeces', '0'));
    sales := public.patisgest_ventes_especes_jour(new.client_id, new.site_id, new.date_cloture);
    refunds := public.patisgest_avoirs_especes_jour(new.client_id, new.site_id, new.date_cloture);
    expected := round(sales - refunds + credits_cash - withdrawals - a - sorties, 2);
    new.caisse_bilan := new.caisse_bilan || jsonb_build_object(
      'fond_ouverture', fond,
      'ventes_especes_da', round(sales, 2),
      'avoirs_especes_da', round(refunds, 2),
      'remboursements_especes_da', round(refunds, 2),
      'especes_comptees', counted,
      'especes_attendues', expected,
      'ecart', round(counted - (fond + expected), 2)
    );
  end if;
  return new;
end
$fn$;
revoke all on function public.suite_cloture_avances() from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 4. Garde anti-fraude `sorties_tiroir` et verrou après clôture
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
  v_today date := (now() at time zone 'Africa/Algiers')::date;
  v_site_txt text;
  v_site_uuid uuid;
  v_date date;
begin
  if v_client is not null and public.patisgest_en_restauration(v_client) then
    return coalesce(new, old);
  end if;
  if v_auth is null then
    return coalesce(new, old);
  end if;

  v_role := public.patisgest_mon_role();
  if v_role not in ('proprietaire', 'vendeur') then
    raise exception 'Acces refuse sur sorties_tiroir.' using errcode = '42501';
  end if;

  v_site_txt := case when tg_op = 'DELETE' then old.site_id else new.site_id end;
  v_date := case when tg_op = 'DELETE' then old.date_sortie else new.date_sortie end;

  -- Restrictions propres au vendeur : il ne réserve pas la catégorie
  -- patronale et ne saisit que pour le jour même.
  if v_role = 'vendeur' then
    if not coalesce((public.patisgest_verifier_acces_equipe()->>'autorise')::boolean, false) then
      raise exception 'Acces equipe suspendu.' using errcode = '42501';
    end if;
    if tg_op in ('INSERT', 'UPDATE') then
      if new.categorie = 'retrait_patron' then
        raise exception 'Categorie retrait_patron reservee au proprietaire.' using errcode = '42501';
      end if;
      if new.date_sortie is distinct from v_today then
        raise exception 'Le vendeur ne peut saisir une sortie que pour la date du jour.' using errcode = '42501';
      end if;
    end if;
  end if;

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

  return coalesce(new, old);
end
$fn$;
revoke all on function public.patisgest_guard_sorties_tiroir() from public, anon, authenticated;

drop trigger if exists a_patisgest_guard_sorties_tiroir on public.sorties_tiroir;
create trigger a_patisgest_guard_sorties_tiroir
  before insert or update or delete on public.sorties_tiroir
  for each row execute function public.patisgest_guard_sorties_tiroir();

-- ---------------------------------------------------------------------------
-- 5. Encaissement POS : prorata TVA exact par taux sur les remises
--    Remplace le taux synthétique « blendé » de la migration 68 (qui déclarait
--    une TVA 9,50 % pour une remise sur un article à 19 %). Produits d'abord,
--    puis emballage 0 % si la remise excède le panier produits.
-- ---------------------------------------------------------------------------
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
  v_role text;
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
  select u.role::text into v_role from public.utilisateurs u where u.auth_user_id = v_auth limit 1;

  if p_site_id is null then raise exception 'Site obligatoire.'; end if;
  if length(v_ticket) < 1 or length(v_ticket) > 80 then
    raise exception 'Ticket invalide.';
  end if;
  if v_is_credit then
    v_mode := 'cheque_virement';
  elsif v_mode not in ('especes', 'carte', 'mobile', 'cheque_virement') then
    raise exception 'Mode de reglement invalide.';
  end if;
  if v_remise_da < 0 or v_remise_da > 100000000 then
    raise exception 'Remise invalide.';
  end if;
  if v_emballage_da < 0 or v_emballage_da > 100000000 then
    raise exception 'Montant emballage invalide.';
  end if;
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
    if jsonb_array_length(p_paiements_detail) > 6 then
      raise exception 'Trop de lignes de paiement mixte.';
    end if;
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

  -- Le verrou du ticket est pris AVANT de lire l'existant : sans lui, deux
  -- ventes simultanées du même ticket lisaient toutes deux « pas de vente »
  -- puis se heurtaient à la contrainte d'unicité — l'une des deux mourait en
  -- erreur au lieu de renvoyer le rejeu `duplicate`. Ordre identique à la 68.
  perform pg_advisory_xact_lock(hashtextextended(v_client::text || ':' || v_ticket, 0));

  select jsonb_agg(jsonb_build_array(d.article_id, d.qte) order by d.article_id)
    into v_demande
    from (
      select (coalesce(x->>'articleId', x->>'article_id'))::uuid as article_id,
             round(sum((x->>'qte')::numeric), 4) as qte
        from jsonb_array_elements(p_lignes) x
       group by (coalesce(x->>'articleId', x->>'article_id'))::uuid
    ) d;

  -- Idempotence stricte : un ticket déjà écrit n'est rejoué que si TOUT
  -- correspond (site, source, mode, panier, remise, emballage, crédit).
  select v.id, v.numero, v.total_ht, v.total_ttc, v.mode_paiement, v.site_id, v.source,
         v.lignes, v.remise_da, v.emballage_da, v.vente_a_credit, v.paiements_detail,
         v.emballage_libelle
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
    /* Comparaison complète du panier rejoué (ordre de la 68 conservé) : sans
       le libellé d'emballage ni les paiements détaillés, un rejeu avec une
       remise différemment répartie (espèces/carte) passait pour identique. */
    if v_existing.mode_paiement is distinct from v_mode
       or v_stocke is distinct from v_demande
       or coalesce(v_existing.remise_da, 0) is distinct from v_remise_da
       or coalesce(v_existing.emballage_da, 0) is distinct from v_emballage_da
       or nullif(v_existing.emballage_libelle, '') is distinct from v_emb_label
       or coalesce(v_existing.paiements_detail, '[]'::jsonb) is distinct from v_splits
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
      'sale_id', v_existing.id,
      'numero', v_existing.numero,
      'duplicate', true,
      'missing', 0,
      'totalHT', v_existing.total_ht,
      'totalTTC', v_existing.total_ttc,
      'remiseDa', v_existing.remise_da,
      'emballageDa', v_existing.emballage_da,
      'modePaiement', v_existing.mode_paiement,
      'lots', '[]'::jsonb,
      'creditId', v_debt.id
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
    raise exception 'Conflit de ticket : vérifiez l’historique avant de reprendre.' using errcode = '23505';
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
      'articleId', v_art.id,
      'code', v_art.code,
      'nom', v_art.nom,
      'qty', v_item.qte,
      'pu', v_art.pv_ht,
      'tva', v_art.tva,
      'totalHT', v_line_ht,
      'totalTTC', v_line_ttc,
      'ht', v_line_ht,
      'ttc', v_line_ttc,
      'lots', v_consumed,
      'missing', v_line_missing
    );
  end loop;

  if v_emballage_da > 0 then
    v_total_ht := round(v_total_ht + v_emballage_da, 2);
    v_total_ttc := round(v_total_ttc + v_emballage_da, 2);
    v_lignes_out := v_lignes_out || jsonb_build_object(
      'type', 'emballage',
      'nom', coalesce(v_emb_label, 'Emballage / Boite'),
      'tva', 0,
      'totalHT', v_emballage_da,
      'totalTTC', v_emballage_da,
      'ht', v_emballage_da,
      'ttc', v_emballage_da
    );
  end if;

  if v_remise_da > v_total_ttc then
    raise exception 'Remise superieure au montant du panier.';
  end if;

  -- Prorata EXACT par taux de TVA réel : produits d'abord (par taux décroissant,
  -- la dernière tranche absorbe l'arrondi), puis emballage 0 % si surplus.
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
          'nom', case when v_b_count > 1
                      then 'Remise caisse (TVA ' || v_bucket.tva_rate::text || '%)'
                      else 'Remise caisse' end,
          'tva', v_bucket.tva_rate,
          'totalHT', -v_b_ht,
          'totalTTC', -v_b_ttc,
          'ht', -v_b_ht,
          'ttc', -v_b_ttc
        );
      end if;
    end loop;

    if v_rem_on_emb > 0 then
      v_net_ht := round(v_net_ht - v_rem_on_emb, 2);
      v_net_ttc := round(v_net_ttc - v_rem_on_emb, 2);
      v_lignes_out := v_lignes_out || jsonb_build_object(
        'type', 'remise',
        'nom', 'Remise emballage',
        'tva', 0,
        'totalHT', -v_rem_on_emb,
        'totalTTC', -v_rem_on_emb,
        'ht', -v_rem_on_emb,
        'ttc', -v_rem_on_emb
      );
    end if;
  end if;

  if not v_is_credit and jsonb_array_length(v_splits) > 0 then
    if abs(v_split_sum - v_net_ttc) > 0.05 then
      raise exception 'La somme des paiements mixtes (%) ne correspond pas au net TTC (%).', v_split_sum, v_net_ttc;
    end if;
  end if;

  update public.ventes v
     set lignes = v_lignes_out,
         manquants = v_manquants,
         total_ht = round(v_net_ht, 2),
         total_ttc = round(v_net_ttc, 2),
         remise_da = v_remise_da,
         emballage_da = v_emballage_da,
         emballage_libelle = v_emb_label,
         paiements_detail = v_splits,
         vente_a_credit = v_is_credit
   where v.id = v_sale_id;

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
             dernier_achat = v_today,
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
    'sale_id', v_sale_id,
    'numero', v_numero,
    'duplicate', false,
    'missing', v_missing_total,
    'totalHT', round(v_net_ht, 2),
    'totalTTC', round(v_net_ttc, 2),
    'remiseDa', v_remise_da,
    'emballageDa', v_emballage_da,
    'modePaiement', v_mode,
    'lines', jsonb_array_length(v_lignes_out),
    'lots', v_all_lots,
    'creditId', v_debt.id
  );
end
$function$;
revoke all on function public.vendre_panier_complet(uuid, jsonb, text, text, numeric, numeric, text, jsonb, jsonb, text) from public, anon, authenticated;
grant execute on function public.vendre_panier_complet(uuid, jsonb, text, text, numeric, numeric, text, jsonb, jsonb, text) to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 6. RPC atomiques labo-safe et administratives
-- ---------------------------------------------------------------------------

-- Création d'article sans SELECT (labo_sans_finance interdit la lecture
-- financière au laboratoire) : `RETURNING id` seul, prix forcés à 0 pour labo.
create or replace function public.creer_article_catalogue(
  p_code text,
  p_nom text,
  p_niveau text,
  p_unite text,
  p_seuil numeric default 0,
  p_pv_ht numeric default 0,
  p_tva numeric default 0,
  p_allergenes text[] default '{}',
  p_traces text[] default '{}',
  p_origine text default null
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
  v_code text := upper(left(btrim(coalesce(p_code, '')), 40));
  v_nom text := left(btrim(coalesce(p_nom, '')), 120);
  v_niveau text := btrim(coalesce(p_niveau, ''));
  v_unite text := left(btrim(coalesce(p_unite, 'pcs')), 20);
  v_seuil numeric := greatest(0, round(coalesce(p_seuil, 0), 3));
  v_pv_ht numeric;
  v_tva numeric;
  v_origine text;
  v_id uuid;
begin
  if v_auth is null then raise exception 'Non authentifie.' using errcode = '42501'; end if;
  select u.client_id, u.role::text into v_client, v_role
    from public.utilisateurs u where u.auth_user_id = v_auth limit 1;
  if v_client is null then raise exception 'Compte introuvable.' using errcode = '42501'; end if;
  if v_role not in ('proprietaire', 'labo') then
    raise exception 'Role non autorise pour creer un article.' using errcode = '42501';
  end if;
  if not coalesce((public.patisgest_verifier_acces_equipe()->>'autorise')::boolean, false) then
    raise exception 'Acces equipe suspendu.' using errcode = '42501';
  end if;
  perform public.patisgest_exiger_modules(array['stocks']);

  if length(v_code) < 1 or length(v_nom) < 1 then
    raise exception 'Code et nom d''article obligatoires.' using errcode = 'P0001';
  end if;
  if v_niveau not in ('matiere', 'semi', 'produit') then
    raise exception 'Niveau d''article invalide.' using errcode = 'P0001';
  end if;
  if v_role = 'proprietaire' then
    v_pv_ht := greatest(0, round(coalesce(p_pv_ht, 0), 2));
    v_tva := greatest(0, least(100, round(coalesce(p_tva, 0), 2)));
  else
    v_pv_ht := 0;
    v_tva := 0;
  end if;
  v_origine := case when p_origine in ('recette', 'revente') then p_origine else null end;

  insert into public.articles (
    client_id, code, nom, niveau, unite, seuil, pv_ht, tva, allergenes, traces, origine
  ) values (
    v_client, v_code, v_nom, v_niveau, v_unite, v_seuil, v_pv_ht, v_tva,
    coalesce(p_allergenes, '{}'::text[]), coalesce(p_traces, '{}'::text[]), v_origine
  )
  returning id into v_id;

  return jsonb_build_object('id', v_id, 'code', v_code);
end
$fn$;
revoke all on function public.creer_article_catalogue(text, text, text, text, numeric, numeric, numeric, text[], text[], text) from public, anon, authenticated;
grant execute on function public.creer_article_catalogue(text, text, text, text, numeric, numeric, numeric, text[], text[], text) to authenticated, service_role;

-- Saisie de facture de charge sans SELECT (charges_factures est fermée au labo).
create or replace function public.creer_charge_facture(
  p_site_id uuid,
  p_date_facture date,
  p_categorie text,
  p_organisme text,
  p_reference text default '',
  p_periode text default '',
  p_montant_da numeric default 0,
  p_note text default null,
  p_source text default 'manuel'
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
  v_util_id uuid;
  v_cat text := btrim(coalesce(p_categorie, ''));
  v_org text := left(btrim(coalesce(p_organisme, '')), 120);
  v_ref text := left(btrim(coalesce(p_reference, '')), 80);
  v_per text := left(btrim(coalesce(p_periode, '')), 80);
  v_note text := nullif(left(btrim(coalesce(p_note, '')), 500), '');
  v_source text := case when p_source in ('photo_ia', 'manuel') then p_source else 'manuel' end;
  v_montant numeric := round(coalesce(p_montant_da, 0), 2);
  v_date date := coalesce(p_date_facture, (now() at time zone 'Africa/Algiers')::date);
  v_id uuid;
begin
  if v_auth is null then raise exception 'Non authentifie.' using errcode = '42501'; end if;
  select u.id, u.client_id, u.role::text into v_util_id, v_client, v_role
    from public.utilisateurs u where u.auth_user_id = v_auth limit 1;
  if v_client is null then raise exception 'Compte introuvable.' using errcode = '42501'; end if;
  if v_role not in ('proprietaire', 'labo') then
    raise exception 'Role non autorise pour saisir une facture.' using errcode = '42501';
  end if;
  if not coalesce((public.patisgest_verifier_acces_equipe()->>'autorise')::boolean, false) then
    raise exception 'Acces equipe suspendu.' using errcode = '42501';
  end if;
  if v_cat not in ('gaz', 'electricite', 'eau', 'loyer', 'autre') then
    raise exception 'Categorie de charge invalide.' using errcode = 'P0001';
  end if;
  if length(v_org) < 1 then raise exception 'Organisme obligatoire.' using errcode = 'P0001'; end if;
  if v_montant <= 0 or v_montant > 100000000 then
    raise exception 'Montant de facture invalide.' using errcode = 'P0001';
  end if;
  -- `is distinct from true` et non `p_site_id is not null and not exists` :
  -- un site absent (NULL) passait le contrôle et la facture se retrouvait sans
  -- site, donc rattachée à aucune caisse. Le site est aussi soumis à
  -- l'affectation du membre (`patisgest_site_autorise`), pas seulement au tenant.
  if p_site_id is null
     or not exists (select 1 from public.sites s where s.id = p_site_id and s.client_id = v_client)
     or not public.patisgest_site_autorise(p_site_id) then
    raise exception 'Site hors perimetre.' using errcode = '42501';
  end if;

  insert into public.charges_factures (
    client_id, site_id, date_facture, categorie, organisme, reference, periode,
    montant_da, note, source, auteur_id
  ) values (
    v_client, p_site_id, v_date, v_cat, v_org, v_ref, v_per,
    v_montant, v_note, v_source, v_util_id
  )
  returning id into v_id;

  return jsonb_build_object('id', v_id);
end
$fn$;
revoke all on function public.creer_charge_facture(uuid, date, text, text, text, text, numeric, text, text) from public, anon, authenticated;
grant execute on function public.creer_charge_facture(uuid, date, text, text, text, text, numeric, text, text) to authenticated, service_role;

-- Administration des crédits clients (propriétaire uniquement, FOR UPDATE).
create or replace function public.modifier_total_credit_client(
  p_credit_id uuid,
  p_nouveau_total_da numeric,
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
  v_row public.credits_clients%rowtype;
  v_total numeric := round(coalesce(p_nouveau_total_da, 0), 2);
  v_statut text;
begin
  if v_auth is null then raise exception 'Non authentifie.' using errcode = '42501'; end if;
  select u.client_id, u.role::text into v_client, v_role
    from public.utilisateurs u where u.auth_user_id = v_auth limit 1;
  if v_client is null or v_role <> 'proprietaire' then
    raise exception 'Reserve au proprietaire.' using errcode = '42501';
  end if;
  perform public.patisgest_exiger_modules(array['caisse']);
  if v_total <= 0 or v_total > 100000000 then
    raise exception 'Montant invalide.' using errcode = 'P0001';
  end if;

  select * into v_row from public.credits_clients
   where id = p_credit_id and client_id = v_client for update;
  if not found then raise exception 'Credit introuvable.' using errcode = 'P0001'; end if;
  if v_row.statut = 'annule' then raise exception 'Ce credit est annule.' using errcode = 'P0001'; end if;
  if v_total < v_row.montant_regle_da then
    raise exception 'Le montant total ne peut pas etre inferieur au deja regle (%).',
      to_char(v_row.montant_regle_da, 'FM999999990.00') using errcode = 'P0001';
  end if;

  v_statut := case when v_row.montant_regle_da >= v_total then 'solde' else 'ouvert' end;
  update public.credits_clients
     set montant_total_da = v_total,
         statut = v_statut,
         note = case when p_note is not null then left(btrim(p_note), 400) else note end,
         updated_at = now()
   where id = v_row.id;

  return jsonb_build_object(
    'id', v_row.id,
    'montant_total_da', v_total,
    'montant_regle_da', v_row.montant_regle_da,
    'statut', v_statut
  );
end
$fn$;
revoke all on function public.modifier_total_credit_client(uuid, numeric, text) from public, anon, authenticated;
grant execute on function public.modifier_total_credit_client(uuid, numeric, text) to authenticated, service_role;

create or replace function public.annuler_credit_client(p_credit_id uuid)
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
begin
  if v_auth is null then raise exception 'Non authentifie.' using errcode = '42501'; end if;
  select u.client_id, u.role::text into v_client, v_role
    from public.utilisateurs u where u.auth_user_id = v_auth limit 1;
  if v_client is null or v_role <> 'proprietaire' then
    raise exception 'Reserve au proprietaire.' using errcode = '42501';
  end if;
  perform public.patisgest_exiger_modules(array['caisse']);

  select * into v_row from public.credits_clients
   where id = p_credit_id and client_id = v_client for update;
  if not found then raise exception 'Credit introuvable.' using errcode = 'P0001'; end if;
  if v_row.statut = 'annule' then
    return jsonb_build_object('id', v_row.id, 'statut', 'annule');
  end if;
  if v_row.vente_id is not null then
    raise exception 'Impossible d''annuler un credit lie a un ticket de caisse : creez un avoir.'
      using errcode = 'P0001';
  end if;
  if coalesce(v_row.montant_regle_da, 0) > 0 then
    raise exception 'Impossible d''annuler un credit ayant deja des reglements enregistres.'
      using errcode = 'P0001';
  end if;

  update public.credits_clients set statut = 'annule', updated_at = now() where id = v_row.id;
  return jsonb_build_object('id', v_row.id, 'statut', 'annule');
end
$fn$;
revoke all on function public.annuler_credit_client(uuid) from public, anon, authenticated;
grant execute on function public.annuler_credit_client(uuid) to authenticated, service_role;

-- Upsert de dette grossiste préservant `montant_regle_da` et `reglements`.
create or replace function public.enregistrer_dette_grossiste(
  p_id text,
  p_fournisseur_nom text,
  p_telephone text default '',
  p_categorie text default 'matieres',
  p_montant_total_da numeric default 0,
  p_date_echeance date default null,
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
  v_id text := left(btrim(coalesce(p_id, '')), 64);
  v_nom text := left(btrim(coalesce(p_fournisseur_nom, '')), 120);
  v_tel text := left(btrim(coalesce(p_telephone, '')), 40);
  v_cat text := case when p_categorie in ('matieres', 'emballages', 'energie', 'materiel', 'autre')
                     then p_categorie else 'matieres' end;
  v_total numeric := round(coalesce(p_montant_total_da, 0), 2);
  v_note text := left(btrim(coalesce(p_note, '')), 300);
  v_existing public.dettes_grossistes%rowtype;
  v_statut text;
begin
  if v_auth is null then raise exception 'Non authentifie.' using errcode = '42501'; end if;
  select u.client_id, u.role::text into v_client, v_role
    from public.utilisateurs u where u.auth_user_id = v_auth limit 1;
  if v_client is null or v_role <> 'proprietaire' then
    raise exception 'Reserve au proprietaire.' using errcode = '42501';
  end if;
  if length(v_id) < 1 or length(v_nom) < 1 or v_total <= 0 or v_total > 100000000 then
    raise exception 'Donnees de dette grossiste invalides.' using errcode = 'P0001';
  end if;

  select * into v_existing from public.dettes_grossistes
   where client_id = v_client and id = v_id for update;

  if found then
    if v_total < v_existing.montant_regle_da then
      raise exception 'Le montant total ne peut pas etre inferieur au montant deja regle.'
        using errcode = 'P0001';
    end if;
    v_statut := case when v_existing.statut = 'annule' then 'annule'
                     when v_existing.montant_regle_da >= v_total then 'solde'
                     else 'ouvert' end;
    update public.dettes_grossistes
       set fournisseur_nom = v_nom,
           telephone = v_tel,
           categorie = v_cat,
           montant_total_da = v_total,
           date_echeance = p_date_echeance,
           note = v_note,
           statut = v_statut,
           updated_at = now()
     where client_id = v_client and id = v_id;
    return jsonb_build_object(
      'id', v_id,
      'montant_total_da', v_total,
      'montant_regle_da', v_existing.montant_regle_da,
      'statut', v_statut
    );
  end if;

  insert into public.dettes_grossistes (
    id, client_id, fournisseur_nom, telephone, categorie,
    montant_total_da, montant_regle_da, date_echeance, note, statut, reglements, auteur_id
  ) values (
    v_id, v_client, v_nom, v_tel, v_cat,
    v_total, 0, p_date_echeance, v_note, 'ouvert', '[]'::jsonb, v_auth
  );
  return jsonb_build_object('id', v_id, 'montant_total_da', v_total, 'montant_regle_da', 0, 'statut', 'ouvert');
end
$fn$;
revoke all on function public.enregistrer_dette_grossiste(text, text, text, text, numeric, date, text) from public, anon, authenticated;
grant execute on function public.enregistrer_dette_grossiste(text, text, text, text, numeric, date, text) to authenticated, service_role;

-- Prix d'achat matière : lots actifs + historique_prix, une seule transaction.
create or replace function public.maj_prix_achat_matiere(
  p_article_id uuid,
  p_nouveau_pu numeric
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
  v_pu numeric := round(coalesce(p_nouveau_pu, 0), 2);
  v_today date := (now() at time zone 'Africa/Algiers')::date;
  v_lots int := 0;
  v_nom text;
  v_unite text;
begin
  if v_auth is null then raise exception 'Non authentifie.' using errcode = '42501'; end if;
  select u.client_id, u.role::text into v_client, v_role
    from public.utilisateurs u where u.auth_user_id = v_auth limit 1;
  if v_client is null or v_role <> 'proprietaire' then
    raise exception 'Reserve au proprietaire.' using errcode = '42501';
  end if;
  if p_article_id is null or v_pu < 0 or v_pu > 100000000 then
    raise exception 'Article ou prix d''achat invalide.' using errcode = 'P0001';
  end if;

  select a.nom, a.unite into v_nom, v_unite
    from public.articles a where a.id = p_article_id and a.client_id = v_client;
  if v_nom is null then
    raise exception 'Article hors perimetre.' using errcode = '42501';
  end if;

  update public.lots
     set pu = v_pu
   where client_id = v_client and article_id = p_article_id and qte_rest > 0;
  get diagnostics v_lots = row_count;

  insert into public.historique_prix (client_id, article_id, date_prix, pu)
  values (v_client, p_article_id, v_today, v_pu);

  return jsonb_build_object(
    'article_id', p_article_id,
    'pu', v_pu,
    'lots_mis_a_jour', v_lots,
    'nom', v_nom,
    'unite', v_unite
  );
end
$fn$;
revoke all on function public.maj_prix_achat_matiere(uuid, numeric) from public, anon, authenticated;
grant execute on function public.maj_prix_achat_matiere(uuid, numeric) to authenticated, service_role;

-- Provisionnement d'un compte équipe : `service_role` uniquement.
create or replace function public.equipe_provisionner_membre_admin(
  p_client_id uuid,
  p_auth_user_id uuid,
  p_email text,
  p_nom text,
  p_role text,
  p_telephone text default null,
  p_site_ids uuid[] default '{}'
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $fn$
declare
  v_util_id uuid;
  v_type_attendu text;
  v_valid_sites uuid[] := '{}';
  v_sid uuid;
begin
  if p_client_id is null or p_auth_user_id is null then
    raise exception 'Client et compte Auth obligatoires.' using errcode = 'P0001';
  end if;
  if p_role not in ('labo', 'vendeur') then
    raise exception 'Role equipe invalide.' using errcode = 'P0001';
  end if;

  insert into public.utilisateurs (client_id, auth_user_id, email, nom, role, telephone)
  values (
    p_client_id, p_auth_user_id, lower(btrim(p_email)), left(btrim(p_nom), 120),
    p_role::public.role_utilisateur, nullif(left(btrim(coalesce(p_telephone, '')), 40), '')
  )
  returning id into v_util_id;

  v_type_attendu := case when p_role = 'vendeur' then 'boutique' else 'laboratoire' end;
  select coalesce(array_agg(distinct s.id), '{}'::uuid[]) into v_valid_sites
    from public.sites s
   where s.client_id = p_client_id
     and s.id = any(coalesce(p_site_ids, '{}'::uuid[]))
     and s.type::text = v_type_attendu;

  foreach v_sid in array v_valid_sites loop
    insert into public.equipe_sites (utilisateur_id, site_id)
    values (v_util_id, v_sid)
    on conflict do nothing;
  end loop;

  return jsonb_build_object('utilisateur_id', v_util_id, 'site_ids', v_valid_sites);
end
$fn$;
revoke all on function public.equipe_provisionner_membre_admin(uuid, uuid, text, text, text, text, uuid[]) from public, anon, authenticated;
grant execute on function public.equipe_provisionner_membre_admin(uuid, uuid, text, text, text, text, uuid[]) to service_role;

-- Purge des tables techniques : `service_role` uniquement.
create or replace function public.patisgest_purger_tables_techniques()
returns jsonb
language plpgsql
security definer
set search_path = ''
as $fn$
declare
  v_rl int := 0;
  v_ai int := 0;
begin
  delete from public.patisgest_rate_limits where window_reset_at < now() - interval '1 hour';
  get diagnostics v_rl = row_count;
  delete from public.assistant_idempotency where expires_at < now();
  get diagnostics v_ai = row_count;
  return jsonb_build_object('rate_limits_deleted', v_rl, 'assistant_idempotency_deleted', v_ai);
end
$fn$;
revoke all on function public.patisgest_purger_tables_techniques() from public, anon, authenticated;
grant execute on function public.patisgest_purger_tables_techniques() to service_role;

-- ---------------------------------------------------------------------------
-- 7. Restauration : silence d'audit, gardes des triggers métier, UNE trace
-- ---------------------------------------------------------------------------

-- Silence par ligne pendant la transaction de restauration (Loi 18-07 : la
-- table d'audit n'est jamais modifiable par les rôles, on n'y écrit ici qu'une
-- ligne récapitulative). Le try/catch du déclencheur reste intact.
create or replace function public.patisgest_audit_ligne()
returns trigger
language plpgsql
security definer
set search_path = ''
as $fn$
declare
  v_ligne record;
  v_client uuid;
  v_details jsonb := '{}'::jsonb;
begin
  if tg_op = 'DELETE' then
    v_ligne := old;
  else
    v_ligne := new;
  end if;
  execute format('select ($1).client_id') into v_client using v_ligne;
  if v_client is not null and public.patisgest_en_restauration(v_client) then
    return coalesce(new, old);
  end if;
  if tg_op = 'INSERT' then
    v_details := jsonb_build_object('operation', 'INSERT');
  elsif tg_op = 'UPDATE' then
    v_details := jsonb_build_object('operation', 'UPDATE');
  else
    v_details := jsonb_build_object('operation', 'DELETE');
  end if;
  perform public.patisgest_journaliser(
    v_client,
    lower(tg_table_name) || '.' || lower(tg_op),
    tg_table_name,
    v_ligne.id,
    v_details
  );
  return coalesce(new, old);
end
$fn$;
revoke all on function public.patisgest_audit_ligne() from public, anon, authenticated;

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

  v_client := nullif(v_rec->>'client_id', '')::uuid;
  if v_client is not null and public.patisgest_en_restauration(v_client) then
    return coalesce(new, old);
  end if;

  if v_auth is not null then
    select coalesce(u.email, 'inconnu') into v_email
      from public.utilisateurs u
     where u.auth_user_id = v_auth
     limit 1;
  end if;

  v_row_id_text := coalesce(nullif(v_rec->>'id', ''), nullif(v_rec->>'cake_id', ''), v_client::text);
  if v_row_id_text ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
    v_row_id := v_row_id_text::uuid;
  else
    v_row_id := null;
  end if;

  begin
    insert into public.journal_audit (
      client_id, acteur_id, acteur_email, action, table_cible, ligne_id, details
    ) values (
      v_client, v_auth, coalesce(v_email, 'inconnu'),
      lower(tg_op) || '_' || tg_table_name, tg_table_name, v_row_id,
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

create or replace function public.suite_valider_recette()
returns trigger
language plpgsql
security definer
set search_path = ''
as $fn$
declare leaf jsonb;
begin
  if public.patisgest_en_restauration(coalesce(new.client_id, old.client_id)) then
    return coalesce(new, old);
  end if;
  perform pg_advisory_xact_lock(hashtextextended(coalesce(new.client_id, old.client_id)::text || ':recettes-bases', 0));
  if tg_op = 'DELETE' then
    if exists(select 1 from public.recettes_libres r cross join lateral jsonb_array_elements(r.ingredients) l where r.client_id = old.client_id and l->>'subRecipeId' = old.id::text) then
      raise exception 'Base utilisee : retirez-la des recettes parentes avant suppression';
    end if;
    return old;
  end if;
  if auth.uid() is not null then perform public.suite_exiger(array['proprietaire', 'labo'], array['recettes']); end if;
  if public.patisgest_mon_role() = 'labo' then
    new.ingredients := (select coalesce(jsonb_agg(l || jsonb_build_object('prix', coalesce((select prev->'prix' from jsonb_array_elements(case when tg_op = 'UPDATE' then old.ingredients else '[]'::jsonb end) prev where prev->>'id' = l->>'id' limit 1), '0'::jsonb))), '[]'::jsonb) from jsonb_array_elements(new.ingredients) l);
    new.frais_fixes_da := case when tg_op = 'UPDATE' then old.frais_fixes_da else 0 end;
    new.emballage_da := case when tg_op = 'UPDATE' then old.emballage_da else 0 end;
    new.cuisson_mo_da := case when tg_op = 'UPDATE' then old.cuisson_mo_da else 0 end;
    new.prix_vente_da := case when tg_op = 'UPDATE' then old.prix_vente_da else 0 end;
  end if;
  for leaf in select value from jsonb_array_elements(new.ingredients) loop
    if nullif(leaf->>'subRecipeId', '') is null and (
      (leaf->>'basePrix' = 'par_kg' and leaf->>'unite' not in ('g', 'kg')) or
      (leaf->>'basePrix' = 'par_L' and leaf->>'unite' not in ('ml', 'cl', 'L', 'l')) or
      (leaf->>'basePrix' = 'par_unite' and leaf->>'unite' not in ('pcs', 'pce', 'piece', 'pieces', 'pièce', 'pièces', 'parts', 'part', 'unite', 'unites', 'unité', 'unités'))
    ) then raise exception 'Unite incompatible avec la base de prix'; end if;
  end loop;
  if coalesce(new.rendement_qte, new.parts) <= 0 or coalesce(new.rendement_qte, new.parts) > 100000000 then raise exception 'Rendement invalide'; end if;
  if new.emballage_da is not null and new.cuisson_mo_da is not null then new.frais_fixes_da := new.emballage_da + new.cuisson_mo_da; end if;
  if new.frais_fixes_da < 0 then raise exception 'Frais invalides'; end if;
  perform public.suite_aplatir_ingredients(new.client_id, new.ingredients, array[new.id]);
  return new;
end
$fn$;
revoke all on function public.suite_valider_recette() from public, anon, authenticated;

create or replace function public.suite_cascade_recettes()
returns trigger
language plpgsql
security definer
set search_path = ''
as $fn$
begin
  if public.patisgest_en_restauration(new.client_id) then
    return new;
  end if;
  if (new.ingredients, new.parts, new.rendement_qte, new.unite_portion, new.frais_fixes_da) is distinct from (old.ingredients, old.parts, old.rendement_qte, old.unite_portion, old.frais_fixes_da) then
    update public.recettes_libres r set updated_at = now() where r.client_id = new.client_id and exists(select 1 from jsonb_array_elements(r.ingredients) l where l->>'subRecipeId' = new.id::text);
  elsif pg_trigger_depth() > 1 then
    update public.recettes_libres r set updated_at = now() where r.client_id = new.client_id and exists(select 1 from jsonb_array_elements(r.ingredients) l where l->>'subRecipeId' = new.id::text);
  end if;
  return new;
end
$fn$;
revoke all on function public.suite_cascade_recettes() from public, anon, authenticated;

-- `lier_recette_catalogue` : neutralisé pendant la restauration pour ne pas
-- dupliquer `recette_versions` quand `recettes_libres` est réinsérée.
do $patch$
declare
  v_src text;
  v_guard text := 'if public.patisgest_en_restauration(coalesce(new.client_id, old.client_id)) then return coalesce(new, old); end if;';
begin
  select pg_get_functiondef('public.lier_recette_catalogue()'::regprocedure) into v_src;
  if position(v_guard in v_src) = 0 then
    v_src := regexp_replace(v_src, E'\\mBEGIN\\M', E'BEGIN\n  ' || v_guard, 'i');
    execute v_src;
  end if;
end
$patch$;

-- Vérification cross-tenant du dump, message historique conservé mot pour mot
-- (une régression automatisée l'assert) + garde explicite
-- `sorties_tiroir.site_id` (colonne texte sans clé étrangère SQL).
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
  if exists (
    select 1
      from jsonb_array_elements(p_dump->'tables') as t(item)
      cross join lateral jsonb_array_elements(
        case when jsonb_typeof(t.item->'lignes') = 'array' then t.item->'lignes' else '[]'::jsonb end
      ) as r(item)
     where t.item->>'table' = 'sorties_tiroir'
       and nullif(btrim(coalesce(r.item->>'site_id', '')), '') is not null
       and not exists (
         select 1 from public.sites s
          where s.id::text = r.item->>'site_id' and s.client_id = p_client
       )
       and not exists (
         select 1
           from jsonb_array_elements(p_dump->'tables') as st(item)
           cross join lateral jsonb_array_elements(
             case when jsonb_typeof(st.item->'lignes') = 'array' then st.item->'lignes' else '[]'::jsonb end
           ) as sr(item)
          where st.item->>'table' = 'sites'
            and sr.item->>'id' = r.item->>'site_id'
            and sr.item->>'client_id' = p_client::text
       )
  ) then
    raise exception 'sorties_tiroir.site_id hors perimetre : restauration refusee.';
  end if;

  for v_fk in
    select child.relname as child_table,
           child_col.attname as child_column,
           parent.relname as parent_table
      from pg_catalog.pg_constraint fk
      join pg_catalog.pg_class child on child.oid = fk.conrelid
      join pg_catalog.pg_namespace child_ns on child_ns.oid = child.relnamespace
      join pg_catalog.pg_class parent on parent.oid = fk.confrelid
      join pg_catalog.pg_namespace parent_ns on parent_ns.oid = parent.relnamespace
      join pg_catalog.pg_attribute child_col on child_col.attrelid = child.oid and child_col.attnum = fk.conkey[1]
      join pg_catalog.pg_attribute parent_col on parent_col.attrelid = parent.oid and parent_col.attnum = fk.confkey[1]
     where fk.contype = 'f'
       and child_ns.nspname = 'public' and parent_ns.nspname = 'public'
       and array_length(fk.conkey, 1) = 1 and array_length(fk.confkey, 1) = 1
       and parent_col.attname = 'id'
       and child.relname = any (v_tables) and parent.relname = any (v_tables)
       and exists (select 1 from pg_catalog.pg_attribute a where a.attrelid = child.oid and a.attname = 'client_id' and not a.attisdropped)
       and exists (select 1 from pg_catalog.pg_attribute a where a.attrelid = parent.oid and a.attname = 'client_id' and not a.attisdropped)
  loop
    execute pg_catalog.format($sql$
      select exists (
        select 1
          from jsonb_array_elements($1->'tables') as t(item)
          cross join lateral jsonb_array_elements(
            case when jsonb_typeof(t.item->'lignes') = 'array' then t.item->'lignes' else '[]'::jsonb end
          ) as child_row(item)
         where t.item->>'table' = %L
           and child_row.item->>%L is not null
           and (
             exists (select 1 from public.%I parent_row where parent_row.id::text = child_row.item->>%L and parent_row.client_id is distinct from $2)
             or (
               not exists (select 1 from public.%I parent_row where parent_row.id::text = child_row.item->>%L and parent_row.client_id = $2)
               and not exists (
                 select 1
                   from jsonb_array_elements($1->'tables') as target_table(item)
                   cross join lateral jsonb_array_elements(
                     case when jsonb_typeof(target_table.item->'lignes') = 'array' then target_table.item->'lignes' else '[]'::jsonb end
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
end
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
  v_email  text := 'proprietaire';
  v_tbl    text;
  v_lignes jsonb;
  v_lu     int;
  v_n      int;
  v_total  int := 0;
  v_insere jsonb := '{}'::jsonb;
  v_ignore jsonb := '{}'::jsonb;
  v_presentes text[];
  v_rec    record;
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
begin
  if v_auth is null then raise exception 'Non authentifie.'; end if;
  select u.client_id, u.role::text, coalesce(u.email, 'proprietaire')
    into v_client, v_role, v_email
    from public.utilisateurs u where u.auth_user_id = v_auth limit 1;
