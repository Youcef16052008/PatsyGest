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
  dg.date_echeance as date_echeance,
  dg.note as note,
  dg.statut as statut,
  dg.reglements as reglements,
  dg.created_at as created_at,
  dg.updated_at as updated_at
from public.dettes_grossistes dg
union all
select
  df.id::text as id,
  df.client_id as client_id,
  'legacy_suite_pro'::text as source,
  coalesce(nullif(btrim(df.data->>'fournisseurNom'), ''), nullif(btrim(df.data->>'supplier'), ''), 'Fournisseur') as fournisseur_nom,
  coalesce(df.data->>'telephone', '') as telephone,
  coalesce(df.data->>'categorie', 'matieres') as categorie,
  round(greatest(0, coalesce(nullif(df.data->>'montantTotalDa', '')::numeric, nullif(df.data->>'totalDa', '')::numeric, 0)), 2) as montant_total_da,
  round(greatest(0, coalesce(nullif(df.data->>'montantRegleDa', '')::numeric, nullif(df.data->>'paidDa', '')::numeric, 0)), 2) as montant_regle_da,
  round(greatest(
    0,
    coalesce(nullif(df.data->>'montantTotalDa', '')::numeric, nullif(df.data->>'totalDa', '')::numeric, 0)
    - coalesce(nullif(df.data->>'montantRegleDa', '')::numeric, nullif(df.data->>'paidDa', '')::numeric, 0)
  ), 2) as reste_da,
  case
    when coalesce(df.data->>'dateEcheance', df.data->>'dueDate', '') ~ '^\d{4}-\d{2}-\d{2}$'
    then coalesce(df.data->>'dateEcheance', df.data->>'dueDate')::date
    else null
  end as date_echeance,
  coalesce(df.data->>'note', '') as note,
  case
    when df.data->>'statut' in ('ouvert', 'solde', 'annule') then df.data->>'statut'
    else 'ouvert'
  end as statut,
  case
    when jsonb_typeof(df.data->'reglements') = 'array' then df.data->'reglements'
    else '[]'::jsonb
  end as reglements,
  df.updated_at as created_at,
  df.updated_at as updated_at
from public.dettes_fournisseurs df
where not exists (
  select 1 from public.dettes_grossistes g
   where g.client_id = df.client_id and g.id = df.id::text
);

revoke all on public.vue_dettes_fournisseurs_unifiee from public, anon;
grant select on public.vue_dettes_fournisseurs_unifiee to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 7. M12 — TRANSFERTS 2 TEMPS `en_transit` (ZÉRO STOCK FANTÔME)
-- ---------------------------------------------------------------------------
create or replace function public.expedier_transfert_signe(
  p_article_id uuid,
  p_from_site_id uuid,
  p_to_site_id uuid,
  p_qte numeric,
  p_motif text default 'Bon de transfert signe',
  p_responsable text default null,
  p_client_ref text default null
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
  v_art record;
  v_from_nom text;
  v_to_nom text;
  v_cle text := nullif(btrim(coalesce(p_client_ref, '')), '');
  v_existant record;
  v_bon_id uuid;
  v_available numeric;
  v_expired numeric;
  v_remaining numeric;
  v_take numeric;
  v_transfert_id uuid;
  v_ref text;
  v_lignes jsonb := '[]'::jsonb;
  v_lot record;
  v_dest_id uuid;
  v_motif text := left(nullif(btrim(coalesce(p_motif, '')), ''), 120);
  v_resp text := left(coalesce(nullif(btrim(coalesce(p_responsable, '')), ''), 'Laboratoire'), 80);
  v_bon_data jsonb;
begin
  if v_auth is null then raise exception 'Non authentifie.' using errcode = '42501'; end if;
  select u.client_id, u.role::text into v_client, v_role
    from public.utilisateurs u where u.auth_user_id = v_auth limit 1;
  if v_client is null then raise exception 'Compte introuvable.' using errcode = '42501'; end if;
  if v_role not in ('proprietaire', 'labo') then
    raise exception 'Expedition reservee au proprietaire ou au laboratoire.' using errcode = '42501';
  end if;
  if not coalesce((public.patisgest_verifier_acces_equipe()->>'autorise')::boolean, false) then
    raise exception 'Acces equipe suspendu.' using errcode = '42501';
  end if;
  perform public.patisgest_exiger_modules(array['transferts']);

  if p_article_id is null or p_from_site_id is null or p_to_site_id is null then
    raise exception 'Article et sites obligatoires.';
  end if;
  if p_from_site_id = p_to_site_id then
    raise exception 'Sites de depart et d''arrivee distincts requis.';
  end if;
  if p_qte is null or p_qte <= 0 or p_qte > 100000000 then
    raise exception 'Quantite invalide.';
  end if;
  if v_cle is not null and length(v_cle) > 64 then
    raise exception 'Reference de transfert trop longue (64 caracteres max).';
  end if;

  select a.id, a.client_id, a.nom, a.unite into v_art from public.articles a where a.id = p_article_id;
  if v_art.client_id is distinct from v_client then raise exception 'Article introuvable ou hors perimetre.' using errcode = '42501'; end if;
  select s.nom into v_from_nom from public.sites s where s.id = p_from_site_id and s.client_id = v_client;
  if v_from_nom is null then raise exception 'Site de depart introuvable ou hors perimetre.' using errcode = '42501'; end if;
  select s.nom into v_to_nom from public.sites s where s.id = p_to_site_id and s.client_id = v_client;
  if v_to_nom is null then raise exception 'Site d''arrivee introuvable ou hors perimetre.' using errcode = '42501'; end if;

  if v_cle is not null then
    perform pg_advisory_xact_lock(hashtextextended(v_client::text || ':tr_signe:' || v_cle, 0));
    select t.id, t.ref, t.lignes into v_existant
      from public.transferts t
     where t.client_id = v_client and t.client_ref = v_cle;
    if found then
      select b.id into v_bon_id
        from public.bons_transfert_signes b
       where b.client_id = v_client and (b.data->>'transfertId') = v_existant.id::text
       limit 1;
      return jsonb_build_object(
        'transfert_id', v_existant.id,
        'bon_id', v_bon_id,
        'ref', v_existant.ref,
        'statut', 'en_transit',
        'qte_envoyee', round(p_qte, 4),
        'rejoue', true
      );
    end if;
  end if;

  select
    coalesce(sum(l.qte_rest) filter (where l.dlc is null or l.dlc >= v_today), 0),
    coalesce(sum(l.qte_rest) filter (where l.dlc is not null and l.dlc < v_today), 0)
    into v_available, v_expired
    from public.lots l
   where l.client_id = v_client
     and l.article_id = p_article_id
     and l.site_id = p_from_site_id
     and not l.bloque
     and l.qte_rest > 0;

  if round(p_qte, 4) > v_available then
    raise exception '%',
      'Stock eligible insuffisant pour ce transfert (disponible : ' || v_available
      || case when v_expired > 0 then ', dont ' || v_expired || ' exclu(s) pour DLC depassee' else '' end || ').';
  end if;

  v_transfert_id := gen_random_uuid();
  v_bon_id := gen_random_uuid();
  v_remaining := round(p_qte, 4);
  v_ref := 'TR-' || upper(substr(md5(v_transfert_id::text), 1, 8));

  for v_lot in
    select l.id, l.numero, l.qte_rest, l.pu, l.dlc, l.congele, l.date_reception, l.fournisseur_id
      from public.lots l
     where l.client_id = v_client
       and l.article_id = p_article_id
       and l.site_id = p_from_site_id
       and not l.bloque
       and l.qte_rest > 0
       and (l.dlc is null or l.dlc >= v_today)
     order by l.congele asc, l.dlc asc nulls last, l.date_reception asc, l.id asc
       for update
  loop
    exit when v_remaining <= 0;
    v_take := least(v_lot.qte_rest, v_remaining);
    update public.lots l set qte_rest = round((l.qte_rest - v_take)::numeric, 4) where l.id = v_lot.id;
    v_remaining := round(v_remaining - v_take, 4);

    -- Lot miroir en destination, STRICTEMENT BLOQUÉ jusqu'à réception signée !
    insert into public.lots
      (client_id, article_id, site_id, fournisseur_id, numero, qte_init, qte_rest, pu, dlc, date_reception, ref, congele, bloque, bloque_motif)
    values
      (v_client, p_article_id, p_to_site_id, v_lot.fournisseur_id, v_lot.numero, v_take, v_take,
       v_lot.pu, v_lot.dlc, v_lot.date_reception, v_ref, v_lot.congele, true, 'en_transit:' || v_transfert_id::text)
    returning id into v_dest_id;

    insert into public.mouvements (client_id, article_id, lot_id, site_id, type, qte, pu, ref, motif, date_mvt)
    values (v_client, p_article_id, v_lot.id, p_from_site_id, 'transfert', -v_take, v_lot.pu, v_ref,
            left('Expedition transit · ' || v_resp, 120), v_today);
    insert into public.mouvements (client_id, article_id, lot_id, site_id, type, qte, pu, ref, motif, date_mvt)
    values (v_client, p_article_id, v_dest_id, p_to_site_id, 'transfert', v_take, v_lot.pu, v_ref,
            left('En transit · ' || v_resp, 120), v_today);

    v_lignes := v_lignes || jsonb_build_object(
      'articleId', p_article_id,
      'fromLotId', v_lot.id,
      'toLotId', v_dest_id,
      'numero', v_lot.numero,
      'dlc', v_lot.dlc,
      'pu', v_lot.pu,
      'qty', v_take
    );
  end loop;

  if v_remaining > 0 then
    raise exception 'Stock eligible insuffisant pour ce transfert.';
  end if;

  insert into public.transferts
    (id, client_id, date_transfert, from_site_id, to_site_id, ref, responsable, motif, lignes, client_ref)
  values
    (v_transfert_id, v_client, v_today, p_from_site_id, p_to_site_id, v_ref, v_resp, v_motif, v_lignes, v_cle);

  v_bon_data := jsonb_build_object(
    'id', v_bon_id,
    'transfertId', v_transfert_id,
    'ref', v_ref,
    'date', v_today::text,
    'fromSiteId', p_from_site_id,
    'fromSiteLabel', v_from_nom,
    'toSiteId', p_to_site_id,
    'toSiteLabel', v_to_nom,
    'statut', 'en_transit',
    'signedByLabo', v_resp,
    'signedByBoutique', null,
    'createdAt', now(),
    'receivedAt', null,
    'qte_envoyee', round(p_qte, 4),
    'qte_recue', null,
    'ecart', null,
    'lines', jsonb_build_array(jsonb_build_object(
      'articleId', p_article_id,
      'articleNom', v_art.nom,
      'unite', v_art.unite,
      'qtySent', round(p_qte, 4),
      'qtyReceived', null
    )),
    'lots', v_lignes
  );

  insert into public.bons_transfert_signes
    (id, client_id, from_site_id, to_site_id, data, created_at, received_at)
  values
    (v_bon_id, v_client, p_from_site_id, p_to_site_id, v_bon_data, now(), null);

  return jsonb_build_object(
    'transfert_id', v_transfert_id,
    'bon_id', v_bon_id,
    'ref', v_ref,
    'statut', 'en_transit',
    'lots', jsonb_array_length(v_lignes),
    'qte_envoyee', round(p_qte, 4),
    'rejoue', false
  );
end
$fn$;
revoke all on function public.expedier_transfert_signe(uuid, uuid, uuid, numeric, text, text, text) from public, anon, authenticated;
grant execute on function public.expedier_transfert_signe(uuid, uuid, uuid, numeric, text, text, text) to authenticated, service_role;

create or replace function public.receptionner_transfert_signe(
  p_bon_id uuid,
  p_qte_recue numeric,
  p_motif_ecart text default null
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
  v_nom_signataire text;
  v_today date := (now() at time zone 'Africa/Algiers')::date;
  v_bon public.bons_transfert_signes%rowtype;
  v_transfert_id text;
  v_qte_envoyee numeric;
  v_qte_recue numeric := round(coalesce(p_qte_recue, -1), 4);
  v_ecart numeric;
  v_statut text;
  v_rem_release numeric;
  v_lot record;
  v_unlock numeric;
  v_loss numeric;
  v_valeur_perte numeric := 0;
  v_motif_ecart text := left(btrim(coalesce(p_motif_ecart, 'Ecart reception transfert')), 200);
  v_lines jsonb;
  v_new_data jsonb;
  v_now timestamptz := now();
begin
  if v_auth is null then raise exception 'Non authentifie.' using errcode = '42501'; end if;
  select u.client_id, u.role::text, coalesce(nullif(btrim(u.nom), ''), u.role::text)
    into v_client, v_role, v_nom_signataire
    from public.utilisateurs u where u.auth_user_id = v_auth limit 1;
  if v_client is null then raise exception 'Compte introuvable.' using errcode = '42501'; end if;
  if not coalesce((public.patisgest_verifier_acces_equipe()->>'autorise')::boolean, false) then
    raise exception 'Acces equipe suspendu.' using errcode = '42501';
  end if;

  select * into v_bon
    from public.bons_transfert_signes
   where id = p_bon_id and client_id = v_client
     for update;

  if not found then
    raise exception 'Bon de transfert introuvable.' using errcode = 'P0001';
  end if;
  if not public.patisgest_site_autorise(v_bon.to_site_id) then
    raise exception 'Boutique de destination non autorisee pour ce compte.' using errcode = '42501';
  end if;
  if v_bon.received_at is not null or coalesce(v_bon.data->>'statut', '') <> 'en_transit' then
    raise exception 'Ce bon de transfert a deja ete receptionne et signe.' using errcode = 'P0001';
  end if;

  v_transfert_id := nullif(btrim(coalesce(v_bon.data->>'transfertId', '')), '');
  v_qte_envoyee := round(coalesce(
    nullif(v_bon.data->>'qte_envoyee', '')::numeric,
    (v_bon.data->'lines'->0->>'qtySent')::numeric,
    0
  ), 4);

  if v_qte_recue < 0 or v_qte_recue > v_qte_envoyee then
    raise exception 'Quantite recue (% ) invalide : comprise entre 0 et %.', v_qte_recue, v_qte_envoyee
      using errcode = 'P0001';
  end if;

  v_ecart := round(v_qte_envoyee - v_qte_recue, 4);
  v_statut := case when v_ecart > 0 then 'ecart_signale' else 'recu_conforme' end;
  v_rem_release := v_qte_recue;

  if v_transfert_id is not null then
    for v_lot in
      select l.id, l.article_id, l.qte_rest, l.pu, l.ref
        from public.lots l
       where l.client_id = v_client
         and l.site_id = v_bon.to_site_id
         and l.bloque = true
         and l.bloque_motif = 'en_transit:' || v_transfert_id
       order by l.congele asc, l.dlc asc nulls last, l.date_reception asc, l.id asc
         for update
    loop
      v_unlock := least(v_lot.qte_rest, greatest(0, v_rem_release));
      v_loss := round(greatest(0, v_lot.qte_rest - v_unlock), 4);
      v_rem_release := round(greatest(0, v_rem_release - v_unlock), 4);

      if v_loss > 0 then
        -- L'écart manquant est comptabilisé en perte exacte (zéro stock fantôme).
        v_valeur_perte := round(v_valeur_perte + (v_loss * coalesce(v_lot.pu, 0)), 2);
        insert into public.mouvements (
          client_id, article_id, lot_id, site_id, type, qte, pu, ref, motif, date_mvt
        ) values (
          v_client, v_lot.article_id, v_lot.id, v_bon.to_site_id, 'perte',
          -v_loss, coalesce(v_lot.pu, 0), v_lot.ref,
          left('ecart_transfert · ' || v_motif_ecart, 120), v_today
        );
      end if;

      update public.lots l
         set qte_rest = v_unlock,
             bloque = (v_unlock <= 0),
             bloque_motif = case when v_unlock <= 0 then 'ecart_transfert:' || v_transfert_id else null end
       where l.id = v_lot.id;
    end loop;
  end if;

  if jsonb_typeof(v_bon.data->'lines') = 'array' and jsonb_array_length(v_bon.data->'lines') > 0 then
    v_lines := jsonb_build_array(
      (v_bon.data->'lines'->0) || jsonb_build_object('qtyReceived', v_qte_recue)
    );
  else
    v_lines := '[]'::jsonb;
  end if;

  v_new_data := v_bon.data || jsonb_build_object(
    'statut', v_statut,
    'signedByBoutique', v_nom_signataire,
    'receivedAt', v_now,
    'qte_recue', v_qte_recue,
    'ecart', v_ecart,
    'valeur_perte_da', v_valeur_perte,
    'motif_ecart', case when v_ecart > 0 then v_motif_ecart else null end,
    'lines', v_lines
  );

  update public.bons_transfert_signes
     set data = v_new_data,
         received_at = v_now
   where id = v_bon.id and client_id = v_client;

  return jsonb_build_object(
    'bon_id', v_bon.id,
    'transfert_id', v_transfert_id,
    'statut', v_statut,
    'qte_envoyee', v_qte_envoyee,
    'qte_recue', v_qte_recue,
    'ecart', v_ecart,
    'valeur_perte_da', v_valeur_perte
  );
end
$fn$;
revoke all on function public.receptionner_transfert_signe(uuid, numeric, text) from public, anon, authenticated;
grant execute on function public.receptionner_transfert_signe(uuid, numeric, text) to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 8. M13 — `patisgest_assistant_cockpit_snapshot` : cockpit SQL unique
-- ---------------------------------------------------------------------------
create or replace function public.patisgest_assistant_cockpit_snapshot(
  p_site_id uuid default null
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
  v_today date := (now() at time zone 'Africa/Algiers')::date;
  v_tomorrow date := ((now() at time zone 'Africa/Algiers')::date + 1);
  v_caisse_on boolean := public.patisgest_module_autorise('caisse');
  v_stocks_on boolean := public.patisgest_module_autorise('stocks');
  v_cakes_on boolean := public.patisgest_module_autorise('cake-design');
  v_synthese jsonb := null;
  v_stock_alerts jsonb := '[]'::jsonb;
  v_credits_count int := 0;
  v_credits_total numeric := 0;
  v_cakes_count int := 0;
  v_cakes_list jsonb := '[]'::jsonb;
  v_notifs_pending int := 0;
  v_disabled text[] := coalesce(public.mes_modules_desactives(), array[]::text[]);
begin
  if v_auth is null or v_client is null then
    raise exception 'Non authentifie.' using errcode = '42501';
  end if;
  if v_role is distinct from 'proprietaire' then
    raise exception 'Cockpit assistant reserve au proprietaire.' using errcode = '42501';
  end if;
  if p_site_id is not null and not exists (
    select 1 from public.sites s where s.id = p_site_id and s.client_id = v_client
  ) then
    raise exception 'Site hors perimetre.' using errcode = '42501';
  end if;

  -- Synthèse caisse STRICTEMENT issue du noyau unique `patisgest_synthese_jour_caisse`
  if v_caisse_on then
    v_synthese := public.patisgest_synthese_jour_caisse(v_client, p_site_id, v_today, 0, null);

    select count(*)::int,
           round(coalesce(sum(greatest(0, cc.montant_total_da - cc.montant_regle_da)), 0), 2)
      into v_credits_count, v_credits_total
      from public.credits_clients cc
     where cc.client_id = v_client
       and cc.statut = 'ouvert'
       and cc.montant_regle_da < cc.montant_total_da
       and (p_site_id is null or cc.site_id is null or cc.site_id = p_site_id);
  end if;

  -- Top 20 alertes stock bas / rupture / DLC proche (hors lots bloqués / en transit)
  if v_stocks_on then
    with dispo as (
      select
        a.id,
        a.nom,
        a.unite,
        a.seuil,
        coalesce(a.alerte_jours, 3) as alerte_jours,
        coalesce(sum(l.qte_rest) filter (where not l.bloque and l.qte_rest > 0 and (l.dlc is null or l.dlc >= v_today)), 0) as qte_dispo,
        min(l.dlc) filter (where not l.bloque and l.qte_rest > 0 and l.dlc is not null) as next_dlc
      from public.articles a
      left join public.lots l
        on l.client_id = a.client_id
       and l.article_id = a.id
       and (p_site_id is null or l.site_id = p_site_id)
      where a.client_id = v_client
      group by a.id, a.nom, a.unite, a.seuil, a.alerte_jours
    ),
    alertes as (
      select
        d.id as article_id,
        d.nom,
        d.unite,
        round(d.qte_dispo, 4) as qte_dispo,
        round(d.seuil, 4) as seuil,
        d.next_dlc,
        case
          when d.next_dlc is not null and d.next_dlc < v_today then 'dlc_depassee'
          when d.next_dlc is not null and d.next_dlc <= (v_today + d.alerte_jours) then 'dlc_proche'
          when d.qte_dispo <= 0 then 'rupture'
          when d.seuil > 0 and d.qte_dispo <= d.seuil then 'stock_bas'
          else null
        end as type_alerte,
        case
          when d.next_dlc is not null and d.next_dlc < v_today then 1
          when d.qte_dispo <= 0 then 2
          when d.next_dlc is not null and d.next_dlc <= (v_today + d.alerte_jours) then 3
          else 4
        end as priorite
      from dispo d
    )
    select coalesce(jsonb_agg(jsonb_build_object(
      'article_id', x.article_id,
      'nom', x.nom,
      'unite', x.unite,
      'qte_dispo', x.qte_dispo,
      'seuil', x.seuil,
      'next_dlc', x.next_dlc,
      'type_alerte', x.type_alerte
    ) order by x.priorite asc, x.qte_dispo asc, x.nom asc), '[]'::jsonb)
      into v_stock_alerts
      from (
        select * from alertes where type_alerte is not null
        order by priorite asc, qte_dispo asc, nom asc
        limit 20
      ) x;
  end if;

  -- Gâteaux J0 / J+1
  if v_cakes_on and to_regclass('public.cakes') is not null then
    select count(*)::int,
           coalesce(jsonb_agg(jsonb_build_object(
             'id', k.id,
             'numero', k.numero,
             'client_nom', k.client_nom,
             'date_event', k.date_event,
             'statut', k.statut,
             'nb_parts', k.nb_parts
           ) order by k.date_event asc, k.created_at asc), '[]'::jsonb)
      into v_cakes_count, v_cakes_list
      from public.cakes k
     where k.client_id = v_client
       and k.statut not in ('livre', 'annule')
       and k.date_event >= v_today
       and k.date_event <= v_tomorrow
       and (p_site_id is null or k.site_id is null or k.site_id = p_site_id);
  end if;

  -- Alertes prix / notifications patron en attente
  if to_regclass('public.notifications_patron') is not null then
    select count(*)::int
      into v_notifs_pending
      from public.notifications_patron n
     where n.client_id = v_client
       and coalesce(n.traite_statut, 'en_attente') = 'en_attente';
  end if;

  return jsonb_build_object(
    'date', v_today,
    'site_id', p_site_id,
    'modules_desactives', to_jsonb(v_disabled),
    'synthese_caisse', v_synthese,
    'stock_alerts', v_stock_alerts,
    'credits_ouverts', jsonb_build_object(
      'count', v_credits_count,
      'total_da', v_credits_total
    ),
    'cakes_j0_j1', jsonb_build_object(
      'count', v_cakes_count,
      'items', v_cakes_list
    ),
    'notifications_en_attente', v_notifs_pending
  );
end
$fn$;
revoke all on function public.patisgest_assistant_cockpit_snapshot(uuid) from public, anon, authenticated;
grant execute on function public.patisgest_assistant_cockpit_snapshot(uuid) to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 9. Version de schéma applicative -> 81
-- ---------------------------------------------------------------------------
insert into public.app_schema_version (id, version)
values (1, 82)
on conflict (id) do update
  set version = greatest(public.app_schema_version.version, excluded.version),
      applique_le = now();

-- ===== 83-phase5-m16-qodra-flow-unification.sql =====
-- =====================================================================
-- Migration 82 — Phase 5 (FINALE) : Unification M16 (Qodra Flow Engine)
--
-- Additive, idempotente et strictement réservée au propriétaire (RLS + 42501) :
--   1. Extension idempotente de `public.flow_decision_audit` :
--        - `site_id` (isolation multi-boutiques)
--        - `decision_key` (idempotence stricte par jour/site/clé)
--        - `estimated_impact_cents` / `realized_impact_cents` (entiers centimes)
--        - `confidence_level` ('reliable' | 'cold_start' | 'missing_data')
--        - `reconciled_at`
--   2. `public.patisgest_flow_context_snapshot(p_site_id uuid)` :
--        - Stock utile réel (hors lots bloqués, hors `en_transit:%`, hors périmés)
--        - Quantités en commande ouverte (`bons_commande` statut commande/partiel)
--        - Coûts unitaires réels via `patisgest_cout_unitaire_article` (jamais pv_ht)
--        - Commandes fermes J..J+3 (cakes confirmés/en_production & OF planifiés)
--        - `sales_history_days` (mode démarrage < 21 j vs historique >= 21 j)
--        - Respect strict des modules autorisés (`acces_modules`).
--   3. `public.patisgest_flow_roi_mensuel(p_mois text, p_site_id uuid)` :
--        - Réconciliation mensuelle ROI estimé vs réalisé, pertes évitées,
--          taux d'application & rapprochement avec `patisgest_sig_mensuel`.
--        - Zéro division par zéro, zéro NaN, zéro fuite inter-tenant/rôle.
--   4. Bump `app_schema_version` -> 82.
-- =====================================================================

-- ---------------------------------------------------------------------------
-- 1. Extension idempotente de `public.flow_decision_audit` + RLS stricte
-- ---------------------------------------------------------------------------
alter table public.flow_decision_audit
  add column if not exists site_id uuid references public.sites(id) on delete set null;

alter table public.flow_decision_audit
  add column if not exists decision_key text;

alter table public.flow_decision_audit
  add column if not exists estimated_impact_cents bigint;

alter table public.flow_decision_audit
  add column if not exists realized_impact_cents bigint;

alter table public.flow_decision_audit
  add column if not exists confidence_level text;

alter table public.flow_decision_audit
  add column if not exists reconciled_at timestamptz;

do $blk$
begin
  if not exists (
    select 1 from pg_constraint
     where conname = 'flow_decision_audit_decision_key_len'
       and conrelid = 'public.flow_decision_audit'::regclass
  ) then
    alter table public.flow_decision_audit
      add constraint flow_decision_audit_decision_key_len
      check (decision_key is null or length(btrim(decision_key)) between 1 and 160);
  end if;

  if not exists (
    select 1 from pg_constraint
     where conname = 'flow_decision_audit_est_cents_nonneg'
       and conrelid = 'public.flow_decision_audit'::regclass
  ) then
    alter table public.flow_decision_audit
      add constraint flow_decision_audit_est_cents_nonneg
      check (estimated_impact_cents is null or (estimated_impact_cents >= 0 and estimated_impact_cents <= 10000000000));
  end if;

  if not exists (
    select 1 from pg_constraint
     where conname = 'flow_decision_audit_real_cents_nonneg'
       and conrelid = 'public.flow_decision_audit'::regclass
  ) then
    alter table public.flow_decision_audit
      add constraint flow_decision_audit_real_cents_nonneg
      check (realized_impact_cents is null or (realized_impact_cents >= 0 and realized_impact_cents <= 10000000000));
  end if;

  if not exists (
    select 1 from pg_constraint
     where conname = 'flow_decision_audit_confidence_valid'
       and conrelid = 'public.flow_decision_audit'::regclass
  ) then
    alter table public.flow_decision_audit
      add constraint flow_decision_audit_confidence_valid
      check (confidence_level is null or confidence_level in ('reliable', 'cold_start', 'missing_data'));
  end if;
end
$blk$;

-- Index d'idempotence strict : une seule décision logique par (client, site, date, decision_key)
create unique index if not exists idx_flow_decision_audit_idem_key
  on public.flow_decision_audit (
    client_id,
    coalesce(site_id, '00000000-0000-0000-0000-000000000000'::uuid),
    decision_date,
    decision_key
  )
  where decision_key is not null;

-- Backfill idempotent des colonnes centimes à partir des valeurs DA historiques
update public.flow_decision_audit
   set estimated_impact_cents = round(impact_da * 100)::bigint
 where estimated_impact_cents is null
   and impact_da is not null;

update public.flow_decision_audit
   set realized_impact_cents = round(realized_da * 100)::bigint
 where realized_impact_cents is null
   and realized_da is not null;

-- Ré-affirmation RLS & ACL propriétaires strictes
alter table public.flow_decision_audit enable row level security;
alter table public.flow_strategy_configs enable row level security;

revoke all on public.flow_decision_audit from public, anon;
grant select, insert, update, delete on public.flow_decision_audit to authenticated, service_role;

revoke all on public.flow_strategy_configs from public, anon;
grant select, insert, update, delete on public.flow_strategy_configs to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 2. RPC `public.patisgest_flow_context_snapshot(p_site_id uuid)`
--    Source serveur unique pour Qodra Flow (propriétaire uniquement, 42501).
-- ---------------------------------------------------------------------------
create or replace function public.patisgest_flow_context_snapshot(
  p_site_id uuid default null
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
  v_today date := (now() at time zone 'Africa/Algiers')::date;
  v_horizon date := ((now() at time zone 'Africa/Algiers')::date + 3);
  v_caisse_on boolean := public.patisgest_module_autorise('caisse');
  v_stocks_on boolean := public.patisgest_module_autorise('stocks');
  v_cakes_on boolean := public.patisgest_module_autorise('cake-design');
  v_prod_on boolean := public.patisgest_module_autorise('production');
  v_achats_on boolean := public.patisgest_module_autorise('achats');
  v_disabled text[] := coalesce(public.mes_modules_desactives(), array[]::text[]);
  v_sales_history_days integer := 0;
  v_ingredients jsonb := '[]'::jsonb;
  v_firm_cakes jsonb := '[]'::jsonb;
  v_firm_of jsonb := '[]'::jsonb;
  v_showcase jsonb := '[]'::jsonb;
  v_pending_decisions integer := 0;
begin
  if v_auth is null or v_client is null then
    raise exception 'Non authentifie.' using errcode = '42501';
  end if;
  if v_role is distinct from 'proprietaire' then
    raise exception 'Contexte Qodra Flow reserve au proprietaire.' using errcode = '42501';
  end if;
  if p_site_id is not null and not exists (
    select 1 from public.sites s where s.id = p_site_id and s.client_id = v_client
  ) then
    raise exception 'Site hors perimetre.' using errcode = '42501';
  end if;

  -- Historique de ventes (distinct days sur les 90 derniers jours) pour mode démarrage (< 21 j)
  if v_caisse_on then
    select count(distinct v.date_vente)::integer
      into v_sales_history_days
      from public.ventes v
     where v.client_id = v_client
       and v.date_vente >= (v_today - 90)
       and v.date_vente <= v_today
       and (p_site_id is null or v.site_id = p_site_id);
  end if;

  -- Ingrédients & matières : stock utile (hors bloqués, hors en_transit, hors périmés)
  -- + quantités en commande ouverte (`bons_commande` commande/partiel)
  -- + coût unitaire réel via `patisgest_cout_unitaire_article` (jamais articles.pv_ht).
  if v_stocks_on then
    with on_order as (
      select
        case
          when coalesce(elem->>'articleId', elem->>'article_id', '') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
            then coalesce(elem->>'articleId', elem->>'article_id')::uuid
          else null
        end as article_id,
        greatest(
          0,
          coalesce(nullif(elem->>'qte', '')::numeric, nullif(elem->>'qty', '')::numeric, 0)
          - coalesce(nullif(elem->>'recu', '')::numeric, 0)
        ) as remaining_qty
      from public.bons_commande bc
      cross join lateral jsonb_array_elements(
        case when jsonb_typeof(bc.lignes) = 'array' then bc.lignes else '[]'::jsonb end
      ) as elem
      where v_achats_on
        and bc.client_id = v_client
        and bc.statut in ('commande', 'partiel')
    ),
    on_order_agg as (
      select article_id, round(sum(remaining_qty)::numeric, 4) as on_order_qty
        from on_order
       where article_id is not null
       group by article_id
    ),
    usable_lots as (
      select
        l.article_id,
        round(sum(l.qte_rest)::numeric, 4) as usable_qty
      from public.lots l
      where l.client_id = v_client
        and (p_site_id is null or l.site_id = p_site_id)
        and l.qte_rest > 0
        and not coalesce(l.bloque, false)
        and coalesce(l.bloque_motif, '') not like 'en_transit:%'
        and (l.dlc is null or l.dlc >= v_today)
      group by l.article_id
    )
    select coalesce(
      jsonb_agg(
        jsonb_build_object(
          'article_id', a.id,
          'code', a.code,
          'nom', a.nom,
          'unite', a.unite,
          'seuil', coalesce(a.seuil, 0),
          'usable_stock', coalesce(ul.usable_qty, 0),
          'on_order_qty', coalesce(oo.on_order_qty, 0),
          'unit_cost_da', coalesce((cost.info->>'pu_da')::numeric, 0),
          'unit_cost_source', coalesce(cost.info->>'source', 'inconnu')
        )
        order by a.nom
      ),
      '[]'::jsonb
    )
      into v_ingredients
      from public.articles a
      left join usable_lots ul on ul.article_id = a.id
      left join on_order_agg oo on oo.article_id = a.id
      cross join lateral (
        select public.patisgest_cout_unitaire_article(v_client, a.id, p_site_id) as info
      ) cost
     where a.client_id = v_client
       and a.niveau <> 'produit';

    -- Produits finis vitrine : stock disponible aujourd'hui + prix & coût réel
    with prod_stock as (
      select
        l.article_id,
        round(sum(l.qte_rest)::numeric, 4) as usable_qty
      from public.lots l
      where l.client_id = v_client
        and (p_site_id is null or l.site_id = p_site_id)
        and l.qte_rest > 0
        and not coalesce(l.bloque, false)
        and coalesce(l.bloque_motif, '') not like 'en_transit:%'
        and (l.dlc is null or l.dlc >= v_today)
      group by l.article_id
    )
    select coalesce(
      jsonb_agg(
        jsonb_build_object(
          'article_id', a.id,
          'code', a.code,
          'nom', a.nom,
          'unite', a.unite,
          'usable_stock', coalesce(ps.usable_qty, 0),
          'pv_ht_da', coalesce(a.pv_ht, 0),
          'tva_pct', coalesce(a.tva, 0),
          'selling_price_ttc_da', round(coalesce(a.pv_ht, 0) * (1 + coalesce(a.tva, 0) / 100.0), 2),
          'unit_cost_da', coalesce((cost.info->>'pu_da')::numeric, 0),
          'unit_cost_source', coalesce(cost.info->>'source', 'inconnu')
        )
        order by a.nom
      ),
      '[]'::jsonb
    )
      into v_showcase
      from public.articles a
      left join prod_stock ps on ps.article_id = a.id
      cross join lateral (
        select public.patisgest_cout_unitaire_article(v_client, a.id, p_site_id) as info
      ) cost
     where a.client_id = v_client
       and a.niveau = 'produit';
  end if;

  -- Commandes fermes J..J+3 : gâteaux confirmés/en production
  if v_cakes_on then
    select coalesce(
      jsonb_agg(
        jsonb_build_object(
          'id', c.id,
          'numero', c.numero,
          'client_nom', c.client_nom,
          'date_event', c.date_event,
          'nb_parts', coalesce(c.nb_parts, 0),
          'statut', c.statut
        )
        order by c.date_event, c.numero
      ),
      '[]'::jsonb
    )
      into v_firm_cakes
      from public.cakes c
     where c.client_id = v_client
       and c.statut in ('confirme', 'en_production')
       and c.date_event >= v_today
       and c.date_event <= v_horizon;
  end if;

  -- Commandes / fabrications planifiées J..J+3
  if v_prod_on then
    select coalesce(
      jsonb_agg(
        jsonb_build_object(
          'id', o.id,
          'numero', o.numero,
          'date_prevue', o.date_prevue,
          'qte_prevue', coalesce(o.qte_prevue, 0),
          'statut', o.statut,
          'site_id', o.site_id,
          'besoins', coalesce(o.besoins, '[]'::jsonb)
        )
        order by o.date_prevue, o.numero
      ),
      '[]'::jsonb
    )
      into v_firm_of
      from public.ordres_fabrication o
     where o.client_id = v_client
       and o.statut in ('planifie', 'en_cours')
       and o.date_prevue >= v_today
       and o.date_prevue <= v_horizon
       and (p_site_id is null or o.site_id = p_site_id);
  end if;

  select count(*)::integer
    into v_pending_decisions
    from public.flow_decision_audit f
   where f.client_id = v_client
     and f.decision_date = v_today
     and (p_site_id is null or f.site_id is null or f.site_id = p_site_id);

  return jsonb_build_object(
    'as_of', v_today,
    'horizon_end', v_horizon,
    'site_id', p_site_id,
    'sales_history_days', coalesce(v_sales_history_days, 0),
    'confidence_mode', case when coalesce(v_sales_history_days, 0) >= 21 then 'reliable' else 'cold_start' end,
    'modules_desactives', v_disabled,
    'ingredients', v_ingredients,
    'showcase_remaining', v_showcase,
    'firm_orders', jsonb_build_object(
      'cakes', v_firm_cakes,
      'productions', v_firm_of
    ),
    'decisions_recorded_today', coalesce(v_pending_decisions, 0)
  );
end
$fn$;

revoke all on function public.patisgest_flow_context_snapshot(uuid) from public, anon, authenticated;
grant execute on function public.patisgest_flow_context_snapshot(uuid) to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 3. RPC `public.patisgest_flow_roi_mensuel(p_mois text, p_site_id uuid)`
--    Preuve mensuelle ROI (estimé vs réalisé, pertes évitées, SIG).
--    Propriétaire uniquement (42501), zéro NaN, zéro division par zéro.
-- ---------------------------------------------------------------------------
create or replace function public.patisgest_flow_roi_mensuel(
  p_mois text,
  p_site_id uuid default null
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
  v_mois text := btrim(coalesce(p_mois, ''));
  v_debut date;
  v_fin date;
  v_total integer := 0;
  v_appliquees integer := 0;
  v_ignorees integer := 0;
  v_estime_cents bigint := 0;
  v_realise_cents bigint := 0;
  v_rescue_realise_cents bigint := 0;
  v_pertes_mvt_da numeric := 0;
  v_pertes_evitees_da numeric := 0;
  v_ca_net_da numeric := 0;
  v_ebe_da numeric := 0;
  v_sig jsonb := null;
  v_taux_application numeric := null;
  v_taux_realisation numeric := null;
begin
  if v_auth is null or v_client is null then
    raise exception 'Non authentifie.' using errcode = '42501';
  end if;
  if v_role is distinct from 'proprietaire' then
    raise exception 'ROI Qodra Flow reserve au proprietaire.' using errcode = '42501';
  end if;
  if v_mois !~ '^[0-9]{4}-(0[1-9]|1[0-2])$' then
    raise exception 'Format mois invalide (AAAA-MM attendu).' using errcode = '22023';
  end if;
  if p_site_id is not null and not exists (
    select 1 from public.sites s where s.id = p_site_id and s.client_id = v_client
  ) then
    raise exception 'Site hors perimetre.' using errcode = '42501';
  end if;

  v_debut := to_date(v_mois || '-01', 'YYYY-MM-DD');
  v_fin := (v_debut + interval '1 month')::date;

  select
    count(*)::integer,
    count(*) filter (where f.status in ('valide', 'ajuste'))::integer,
    count(*) filter (where f.status = 'ignore')::integer,
    coalesce(
      sum(
        case
          when f.status = 'valide' then coalesce(f.estimated_impact_cents, round(f.impact_da * 100)::bigint)
          when f.status = 'ajuste' then coalesce(f.estimated_impact_cents, round(f.impact_da * 100)::bigint)
          else 0
        end
      ),
      0
    )::bigint,
    coalesce(
      sum(
        case
          when f.status in ('valide', 'ajuste') then
            coalesce(
              f.realized_impact_cents,
              case when f.realized_da is not null then round(f.realized_da * 100)::bigint else 0 end
            )
          else 0
        end
      ),
      0
    )::bigint,
    coalesce(
      sum(
        case
          when f.source = 'rescue_f3' and f.status in ('valide', 'ajuste') then
            coalesce(
              f.realized_impact_cents,
              case when f.realized_da is not null then round(f.realized_da * 100)::bigint else 0 end
            )
          else 0
        end
      ),
      0
    )::bigint
    into v_total, v_appliquees, v_ignorees, v_estime_cents, v_realise_cents, v_rescue_realise_cents
    from public.flow_decision_audit f
   where f.client_id = v_client
     and f.decision_date >= v_debut
     and f.decision_date < v_fin
     and (p_site_id is null or f.site_id is null or f.site_id = p_site_id);

  -- Pertes réelles enregistrées dans mouvements sur le mois
  select coalesce(sum(abs(m.qte) * greatest(0, coalesce(m.pu, 0))), 0)
    into v_pertes_mvt_da
    from public.mouvements m
   where m.client_id = v_client
     and m.type = 'perte'
     and m.date_mvt >= v_debut
     and m.date_mvt < v_fin
     and (p_site_id is null or m.site_id = p_site_id);

  v_pertes_evitees_da := round(greatest(0::numeric, (v_rescue_realise_cents::numeric / 100.0)), 2);

  if public.patisgest_module_autorise('caisse') then
    begin
      v_sig := public.patisgest_sig_mensuel(v_mois, p_site_id);
      v_ca_net_da := coalesce((v_sig->>'ca_net_ttc')::numeric, 0);
      v_ebe_da := coalesce((v_sig->>'ebe_da')::numeric, 0);
    exception when others then
      v_ca_net_da := 0;
      v_ebe_da := 0;
    end;
  end if;

  if v_total > 0 then
    v_taux_application := round((v_appliquees::numeric / v_total::numeric) * 100, 1);
  end if;
  if v_estime_cents > 0 and v_realise_cents > 0 then
    v_taux_realisation := round((v_realise_cents::numeric / v_estime_cents::numeric) * 100, 1);
  end if;

  return jsonb_build_object(
    'mois', v_mois,
    'site_id', p_site_id,
    'decisions_total', coalesce(v_total, 0),
    'decisions_appliquees', coalesce(v_appliquees, 0),
    'decisions_ignorees', coalesce(v_ignorees, 0),
    'impact_estime_da', round(v_estime_cents::numeric / 100.0, 2),
    'impact_realise_da', round(v_realise_cents::numeric / 100.0, 2),
    'pertes_evitees_da', v_pertes_evitees_da,
    'pertes_reelles_mois_da', round(v_pertes_mvt_da, 2),
    'ca_net_mois_da', round(v_ca_net_da, 2),
    'ebe_mois_da', round(v_ebe_da, 2),
    'taux_application_pct', v_taux_application,
    'taux_realisation_pct', v_taux_realisation
  );
end
$fn$;

revoke all on function public.patisgest_flow_roi_mensuel(text, uuid) from public, anon, authenticated;
grant execute on function public.patisgest_flow_roi_mensuel(text, uuid) to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 4. Marqueur de version de schéma -> 82
-- ---------------------------------------------------------------------------
insert into public.app_schema_version (id, version, applique_le)
values (1, 83, now())
on conflict (id) do update
  set version = greatest(public.app_schema_version.version, excluded.version),
      applique_le = now();

-- ===== 84-verrouillage-pilote-pin-flow-export.sql =====
-- Migration 84 — verrouillage PIN pré-pilote, isolé du modèle clients.
-- La migration 83 existante est conservée : ce numéro est donc réservé ici au PIN.

do $schema_guard$
declare v integer;
begin
  select version into v from public.app_schema_version where id = 1;
  if v is null or v not in (83, 84, 85) then
    raise exception 'Migration 84 refusee : schema 83 requis, schema courant %', coalesce(v, -1);
  end if;
end
$schema_guard$;

create schema if not exists extensions;
create extension if not exists pgcrypto with schema extensions;
grant usage on schema extensions to authenticated, service_role;

create table if not exists public.caisse_secrets (
  client_id uuid primary key references public.clients(id) on delete cascade,
  pin_patron_hash text,
  pin_tentatives_echec integer not null default 0 check (pin_tentatives_echec >= 0),
  pin_verrouille_jusqua timestamptz,
  updated_at timestamptz not null default now()
);
alter table public.caisse_secrets enable row level security;
do $policies$
declare p record;
begin
  for p in select policyname from pg_policies where schemaname='public' and tablename='caisse_secrets' loop
    execute format('drop policy if exists %I on public.caisse_secrets', p.policyname);
  end loop;
end
$policies$;
revoke all on table public.caisse_secrets from public, anon, authenticated;
-- Révocation explicite colonne par colonne : le hash PIN du patron ne doit
-- jamais être selectable, même si un grant table futur était ajouté.
revoke select (pin_patron_hash) on table public.caisse_secrets from public, anon, authenticated;
grant select, insert, update, delete on table public.caisse_secrets to service_role;

-- Déplacer les hashes avant de retirer les droits de lecture historiques.
insert into public.caisse_secrets(client_id, pin_patron_hash)
select id, pin_patron_hash from public.clients
where pin_patron_hash is not null and btrim(pin_patron_hash) <> ''
on conflict (client_id) do update set
  pin_patron_hash = coalesce(public.caisse_secrets.pin_patron_hash, excluded.pin_patron_hash),
  updated_at = now();
update public.clients set pin_patron_hash = null where pin_patron_hash is not null;

do $acl$
declare cols text;
begin
  select string_agg(quote_ident(column_name), ', ' order by ordinal_position) into cols
  from information_schema.columns
  where table_schema='public' and table_name='clients' and column_name <> 'pin_patron_hash';
  revoke select on table public.clients from public, anon, authenticated;
  if cols is not null then execute format('grant select (%s) on table public.clients to authenticated', cols); end if;
  grant select on table public.clients to service_role;
end
$acl$;

create or replace function public.patisgest_pin_patron_configure()
returns boolean language plpgsql stable security definer set search_path = '' as $fn$
declare a uuid := auth.uid(); c uuid; r text;
begin
  if a is null then return false; end if;
  select u.client_id, u.role::text into c, r from public.utilisateurs u where u.auth_user_id=a limit 1;
  if c is null or r <> 'proprietaire' then return false; end if;
  return exists(select 1 from public.caisse_secrets s where s.client_id=c and nullif(btrim(s.pin_patron_hash),'') is not null);
end
$fn$;
revoke all on function public.patisgest_pin_patron_configure() from public, anon, authenticated;
grant execute on function public.patisgest_pin_patron_configure() to authenticated, service_role;

create or replace function public.patisgest_verifier_pin_patron(p_client uuid, p_pin text)
returns boolean language plpgsql volatile security definer set search_path = '' as $fn$
declare
  pin text := btrim(coalesce(p_pin,'')); s public.caisse_secrets%rowtype;
  parts text[]; ok boolean := false; legacy boolean := false; fails integer;
begin
  if p_client is null or length(pin) < 4 or length(pin) > 32 or auth.uid() is null then return false; end if;
  if not exists (
    select 1 from public.utilisateurs u
     where u.auth_user_id=auth.uid() and u.client_id=p_client
  ) then return false; end if;
  select * into s from public.caisse_secrets where client_id=p_client for update;
  if not found then return false; end if;
  if s.pin_verrouille_jusqua is not null and s.pin_verrouille_jusqua > now() then return false; end if;
  if s.pin_patron_hash is null or btrim(s.pin_patron_hash)='' then return false; end if;
  if s.pin_patron_hash like '$2%$%' then
    ok := extensions.crypt(pin, s.pin_patron_hash) = s.pin_patron_hash;
  elsif left(s.pin_patron_hash,7)='sha256$' then
    legacy := true; parts := string_to_array(s.pin_patron_hash,'$');
    if array_length(parts,1)=3 and parts[1]='sha256' then
      ok := public.patisgest_sha256_hex(parts[2] || ':' || p_client::text || ':' || pin)=parts[3];
    end if;
  end if;
  if ok then
    update public.caisse_secrets set pin_tentatives_echec=0, pin_verrouille_jusqua=null,
      pin_patron_hash=case when legacy then extensions.crypt(pin,extensions.gen_salt('bf'::text,10)) else pin_patron_hash end,
      updated_at=now() where client_id=p_client;
    return true;
  end if;
  fails := case when s.pin_verrouille_jusqua is not null and s.pin_verrouille_jusqua <= now() then 1 else s.pin_tentatives_echec+1 end;
  update public.caisse_secrets set pin_tentatives_echec=fails,
    pin_verrouille_jusqua=case when fails>=5 then now()+interval '15 minutes' else null end,
    updated_at=now() where client_id=p_client;
  return false;
end
$fn$;
revoke all on function public.patisgest_verifier_pin_patron(uuid,text) from public, anon, authenticated;
grant execute on function public.patisgest_verifier_pin_patron(uuid,text) to authenticated, service_role;

drop function if exists public.configurer_securite_caisse(text,numeric,numeric,numeric,boolean,numeric);
drop function if exists public.configurer_securite_caisse(text,numeric,numeric,numeric,boolean);
create function public.configurer_securite_caisse(
  p_pin_patron text default null,
  p_plafond_remise_vendeur_pct numeric default null,
  p_plafond_sortie_vendeur_da numeric default null,
  p_plafond_sorties_jour_vendeur_da numeric default null,
  p_encaisser_timbre_fiscal boolean default null,
  p_plafond_credit_vendeur_da numeric default null
) returns jsonb language plpgsql security definer set search_path = '' as $fn$
declare a uuid:=auth.uid(); c uuid; r text; pin text:=nullif(btrim(coalesce(p_pin_patron,'')),''); row_data record; configured boolean;
begin
  if a is null then raise exception 'Non authentifie.' using errcode='42501'; end if;
  select u.client_id,u.role::text into c,r from public.utilisateurs u where u.auth_user_id=a limit 1;
  if c is null or r <> 'proprietaire' then raise exception 'Configuration securite caisse reservee au proprietaire.' using errcode='42501'; end if;
  if p_plafond_remise_vendeur_pct is not null and (p_plafond_remise_vendeur_pct<0 or p_plafond_remise_vendeur_pct>100) then raise exception 'Plafond remise vendeur invalide.'; end if;
  if p_plafond_sortie_vendeur_da is not null and (p_plafond_sortie_vendeur_da<0 or p_plafond_sortie_vendeur_da>10000000) then raise exception 'Plafond sortie vendeur invalide.'; end if;
  if p_plafond_sorties_jour_vendeur_da is not null and (p_plafond_sorties_jour_vendeur_da<0 or p_plafond_sorties_jour_vendeur_da>50000000) then raise exception 'Plafond journalier sorties vendeur invalide.'; end if;
  if p_plafond_credit_vendeur_da is not null and (p_plafond_credit_vendeur_da<0 or p_plafond_credit_vendeur_da>50000000) then raise exception 'Plafond credit vendeur invalide.'; end if;
  if pin is not null then
    if length(pin)<4 or length(pin)>32 then raise exception 'Le code PIN patron doit contenir entre 4 et 32 caracteres.'; end if;
    insert into public.caisse_secrets(client_id,pin_patron_hash,pin_tentatives_echec,pin_verrouille_jusqua,updated_at)
      values(c,extensions.crypt(pin,extensions.gen_salt('bf'::text,10)),0,null,now())
      on conflict(client_id) do update set pin_patron_hash=excluded.pin_patron_hash,pin_tentatives_echec=0,pin_verrouille_jusqua=null,updated_at=now();
  end if;
  update public.clients set pin_patron_hash=null,
    plafond_remise_vendeur_pct=coalesce(round(p_plafond_remise_vendeur_pct,2),plafond_remise_vendeur_pct),
    plafond_sortie_vendeur_da=coalesce(round(p_plafond_sortie_vendeur_da,2),plafond_sortie_vendeur_da),
    plafond_sorties_jour_vendeur_da=coalesce(round(p_plafond_sorties_jour_vendeur_da,2),plafond_sorties_jour_vendeur_da),
    plafond_credit_vendeur_da=coalesce(round(p_plafond_credit_vendeur_da,2),plafond_credit_vendeur_da),
    encaisser_timbre_fiscal=coalesce(p_encaisser_timbre_fiscal,encaisser_timbre_fiscal)
    where id=c returning plafond_remise_vendeur_pct,plafond_sortie_vendeur_da,plafond_sorties_jour_vendeur_da,plafond_credit_vendeur_da,encaisser_timbre_fiscal into row_data;
  select exists(select 1 from public.caisse_secrets where client_id=c and nullif(btrim(pin_patron_hash),'') is not null) into configured;
  return jsonb_build_object('plafond_remise_vendeur_pct',row_data.plafond_remise_vendeur_pct,'plafond_sortie_vendeur_da',row_data.plafond_sortie_vendeur_da,
    'plafond_sorties_jour_vendeur_da',row_data.plafond_sorties_jour_vendeur_da,'plafond_credit_vendeur_da',row_data.plafond_credit_vendeur_da,
    'encaisser_timbre_fiscal',row_data.encaisser_timbre_fiscal,'pin_configure',configured);
end
$fn$;
revoke all on function public.configurer_securite_caisse(text,numeric,numeric,numeric,boolean,numeric) from public,anon,authenticated;
grant execute on function public.configurer_securite_caisse(text,numeric,numeric,numeric,boolean,numeric) to authenticated,service_role;

insert into public.app_schema_version(id,version,applique_le) values(1,84,now())
on conflict(id) do update set version=greatest(public.app_schema_version.version,excluded.version),applique_le=now();

-- ===== 85-fefo-determinisme-ports.sql =====
-- Migration 85 — Determinisme FEFO : tiebreak `l.created_at` (porté de l'audit 83)
--
-- Ajoute le tiebreak `l.created_at asc` au `order by` FEFO de toutes les fonctions
-- actives de `public` (`demarrer_of`, `importer_z`, `transferer_article`,
-- `vendre_panier_complet`, `expedier_transfert_signe`, `receptionner_transfert_signe`,
-- etc.), pour que deux lots partageant même `date_reception` soient consommés dans
-- un ordre stable et rejouable. Additive, idempotente, rejouable.
--
-- NB : le durcissement anti-vol F-002 (`sorties_tiroir_update_owner_only`), l'isolation
-- des sites de transfert F-015 et `security_barrier` sur les vues F-019 sont DÉJÀ en
-- place dans le dépôt (migrations 68 / 69 / 72 / 76) — cette migration porte
-- uniquement le gap réel F-012.

do $blk$
declare
  v_rec record;
  v_def text;
  v_new text;
  v_patched integer := 0;
  v_already integer := 0;
begin
  for v_rec in
    select p.oid, n.nspname, p.proname
      from pg_proc p
      join pg_namespace n on n.oid = p.pronamespace
     where n.nspname = 'public'
       and p.prokind = 'f'
     order by p.proname, p.oid
  loop
    v_def := pg_get_functiondef(v_rec.oid);
    if v_def ~* 'order\s+by\s+l\.congele\s+asc,\s*l\.dlc\s+asc\s+nulls\s+last,\s*l\.date_reception\s+asc,\s*l\.id\s+asc' then
      v_new := regexp_replace(
        v_def,
        'order\s+by\s+l\.congele\s+asc,\s*l\.dlc\s+asc\s+nulls\s+last,\s*l\.date_reception\s+asc,\s*l\.id\s+asc',
        'order by l.congele asc, l.dlc asc nulls last, l.date_reception asc, l.created_at asc, l.id asc',
        'gi'
      );
      execute v_new;
      v_patched := v_patched + 1;
    elsif v_def ~* 'order\s+by\s+l\.congele\s+asc,\s*l\.dlc\s+asc\s+nulls\s+last,\s*l\.date_reception\s+asc,\s*l\.created_at\s+asc,\s*l\.id\s+asc' then
      v_already := v_already + 1;
    end if;
  end loop;

  -- Garde-fou tolérant : on n'impose pas un minimum, car le nombre de fonctions FEFO
  -- actives dépend de la version du dépôt. On journalise seulement.
  raise notice 'Migration 85 (FEFO determinisme) : % fonctions mises a jour, % deja a jour.',
    v_patched, v_already;
end
$blk$;

insert into public.app_schema_version (id, version, applique_le)
values (1, 85, now())
on conflict (id) do update set version = excluded.version, applique_le = excluded.applique_le;

-- ===== 87-anonymisation-18-07-continuite.sql =====
-- Migration 85 — Loi 18-07 : continuité de l'anonymisation (tables post-42) et
-- compteur d'incidents du journal d'audit.
--
-- Constat d'audit (S19-F003 / S19-F004) :
--   * `anonymiser_client` (42) couvre UNIQUEMENT `cakes` (commandes comptoir et
--     vitrine — la vitrine 27 écrit dans `cakes`). Les tables ajoutées après
--     la 42 (62, 65 : suite pro / terrain DZ) portent des données personnelles
--     structurées jamais couvertes : contacts CRM (téléphone/nom), pointages
--     (noms d'employés), dettes grossistes (fournisseur/téléphone). Une
--     « anonymisation réussie » laissait donc des PII en base → non-conformité
--     loi 18-07 (effacement réel).
--   * `patisgest_journaliser` (40) avale les échecs d'écriture avec
--     `raise warning` (invariant RG-01.1 « alerte, jamais blocage ») mais rien
--     ne comptabilisait ces pertes : l'exploitation ignore la dégradation.
--
-- Décisions structurantes (alignées sur 42) :
--   * on anonymise, on ne supprime pas : montants, dates, liens conservés ;
--   * remplacement déterministe par ligne : `md5(id || référence)` évite les
--     collisions sur les index uniques (deux employés homonymes anonymés le
--     même jour gardent deux lignes distinctes) ;
--   * `crm_clients.telephone` est NOT NULL avec contrainte de format
--     `^213[567][0-9]{8}$` et `unique(client_id, telephone)` : le remplacement
--     est un pseudo-numéro dérivé du même md5 (12 chiffres, format valide) —
--     il ne reste aucune correspondance avec le vrai numéro ;
--   * les tables à `jsonb` opaque (`dettes_fournisseurs.data`,
--     `bons_transfert_signes.data` — signatures image) ne sont PAS réécrites
--     à l'aveugle : réécriture sans schéma = corruption. Elles sont listées
--     dans la réponse sous `reserves` pour rester visibles de l'exploitation ;
--   * le compteur d'incidents est une table technique DENY-ALL (aucune policy)
--     écrite par la fonction DEFINER, jamais lisible par anon/authenticated :
--     c'est un instrument d'exploitation, pas une donnée métier.
--
-- Ce qui n'est jamais touché : `journal_audit` (immuable, RI-06), les
-- montants, dates, quantités, `ventes.lignes` (anonymes par construction).

-- ---------------------------------------------------------------- compteur d'incidents d'audit
create table if not exists public.journal_incidents (
  jour date primary key default (now() at time zone 'Africa/Algiers')::date,
  perdus bigint not null default 0 check (perdus >= 0),
  dernier_sqlerrm text not null default '',
  updated_at timestamptz not null default now()
);

alter table public.journal_incidents enable row level security;
-- DENY-ALL : aucun accès direct ; seule la fonction DEFINER écrit/ lit.
revoke all on public.journal_incidents from public, anon, authenticated;

-- Version du journaliser avec comptabilisation des pertes (S19-F004).
-- Corps identique à la migration 40, + upsert borné dans le bloc exception,
-- avec un sous-bloc protégé : une panne du compteur ne transforme JAMAIS un
-- incident en blocage métier.
create or replace function public.patisgest_journaliser(
  p_client_id uuid,
  p_action text,
  p_table text,
  p_ligne_id uuid default null,
  p_details jsonb default '{}'::jsonb
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_email text := 'inconnu';
  v_uid   uuid := auth.uid();
begin
  if p_client_id is null then
    return; -- rien à rattacher (contexte de service) : on n'écrit pas de ligne orpheline
  end if;
  if v_uid is not null then
    select u.email into v_email from public.utilisateurs u where u.auth_user_id = v_uid limit 1;
  end if;
  insert into public.journal_audit (client_id, acteur_id, acteur_email, action, table_cible, ligne_id, details)
  values (p_client_id, v_uid, coalesce(v_email, 'inconnu'), p_action, p_table, p_ligne_id, coalesce(p_details, '{}'::jsonb));
exception
  when others then
    -- Invariant produit « alerte, jamais blocage » (RG-01.1) : une panne du
    -- journal ne doit pas annuler une vente. On journalise l'échec dans les
    -- journaux PostgreSQL ET on comptabilise la perte (S19-F004) pour que la
    -- dégradation soit observable, pas seulement silencieuse.
    begin
      insert into public.journal_incidents (jour, perdus, dernier_sqlerrm)
      values ((now() at time zone 'Africa/Algiers')::date, 1, left(sqlerrm, 500))
      on conflict (jour) do update
        set perdus = public.journal_incidents.perdus + 1,
            dernier_sqlerrm = left(excluded.dernier_sqlerrm, 500),
            updated_at = now();
    exception when others then
      null; -- le compteur ne doit jamais aggraver l'incident
    end;
    raise warning 'journal_audit : écriture impossible pour %.% (action %) : %',
      p_table, coalesce(p_ligne_id::text, '-'), p_action, sqlerrm;
end
$$;

revoke all on function public.patisgest_journaliser(uuid, text, text, uuid, jsonb) from public, anon, authenticated;
grant execute on function public.patisgest_journaliser(uuid, text, text, uuid, jsonb) to authenticated, service_role;

-- ---------------------------------------------------- anonymisation d'une personne (toutes tables)
-- Étend `anonymiser_client` (42, par commande cakes) à TOUTES les données
-- personnelles structurées du tenant : contacts CRM, pointages, dettes
-- grossistes. L'appariement se fait par nom (insensible à la casse, espaces
-- tronqués) et/ou téléphone exact.
create or replace function public.anonymiser_personne(
  p_nom text,
  p_telephone text,
  p_motif text,
  p_reference text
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
  v_motif text := btrim(coalesce(p_motif, ''));
  v_ref text := btrim(coalesce(p_reference, ''));
  v_nom text := btrim(coalesce(p_nom, ''));
  v_tel text := btrim(coalesce(p_telephone, ''));
  v_crm integer := 0;
  v_pointages integer := 0;
  v_express integer := 0;
  v_grossistes integer := 0;
  v_demande uuid;
begin
  if v_auth is null then
    raise exception 'Non authentifie.';
  end if;
  select u.client_id, u.role::text into v_client, v_role
    from public.utilisateurs u where u.auth_user_id = v_auth limit 1;
  if v_client is null then
    raise exception 'Compte introuvable.';
  end if;
  if v_role <> 'proprietaire' then
    raise exception 'Anonymisation reservee au proprietaire.';
  end if;
  if length(v_motif) < 3 then
    raise exception 'Motif obligatoire.';
  end if;
  if length(v_ref) < 3 then
    raise exception 'Reference de la demande obligatoire.';
  end if;
  if v_nom = '' and v_tel = '' then
    raise exception 'Fournir au moins un nom ou un telephone a anonymiser.';
  end if;

  -- Contacts CRM (62) : nom + téléphone (pseudo-numéro dérivé, format imposé
  -- par la contrainte `~ '^213[567][0-9]{8}$'` et l'unicité par tenant).
  update public.crm_clients c
     set nom = 'Client anonymise ' || substr(md5(c.id::text || v_ref), 1, 8),
         telephone = '2135' || lpad(((('x' || substr(md5(c.id::text || v_ref), 1, 8))::bit(32)::bigint) % 100000000)::text, 8, '0'),
         updated_at = now()
   where c.client_id = v_client
     and ((v_tel <> '' and c.telephone = v_tel)
          or (v_nom <> '' and lower(btrim(c.nom)) = lower(v_nom)));
  get diagnostics v_crm = row_count;

  -- Pointages employés (62) : nom d'employé. Suffixe par ligne : deux employés
  -- homonymes anonymés le même jour restent deux lignes distinctes (index
  -- unique pointages_employe_jour).
  update public.pointages_avances p
     set employe_nom = 'Employe anonymise ' || substr(md5(p.id::text || v_ref), 1, 8),
         updated_at = now()
   where p.client_id = v_client
     and v_nom <> ''
     and lower(btrim(p.employe_nom)) = lower(v_nom);
  get diagnostics v_pointages = row_count;

  -- Pointages express (65) : worker_name. `worker_key` est une clé stable
  -- d'appariement du poste, pas un identifiant de personne : conservé.
  update public.pointages_express p
     set worker_name = 'Employe anonymise ' || substr(md5(p.id::text || v_ref), 1, 8),
         updated_at = now()
   where p.client_id = v_client
     and v_nom <> ''
     and lower(btrim(p.worker_name)) = lower(v_nom);
  get diagnostics v_express = row_count;

  -- Dettes grossistes (65) : fournisseur + téléphone (téléphone ici accepte '').
  update public.dettes_grossistes d
     set fournisseur_nom = 'Fournisseur anonymise ' || substr(md5(d.id::text || v_ref), 1, 8),
         telephone = '',
         updated_at = now()
   where d.client_id = v_client
     and ((v_tel <> '' and d.telephone = v_tel)
          or (v_nom <> '' and lower(btrim(d.fournisseur_nom)) = lower(v_nom)));
  get diagnostics v_grossistes = row_count;

  if v_crm + v_pointages + v_express + v_grossistes = 0 then
    raise exception 'Aucune donnee personnelle trouvee pour cette personne.';
  end if;

  insert into public.demandes_donnees (client_id, reference, type, motif, cible, lignes_affectees, acteur_id)
  values (v_client, v_ref, 'anonymisation', v_motif, 'personne', v_crm + v_pointages + v_express + v_grossistes, v_auth)
  on conflict (client_id, reference) do update set lignes_affectees = excluded.lignes_affectees
  returning id into v_demande;

  -- Trace de l'INTENTION (même garde que 42 : si 40 n'est pas appliquée,
  -- l'anonymisation fonctionne sans échec de compilation).
  if exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
              where n.nspname = 'public' and p.proname = 'patisgest_journaliser') then
    execute $trace$
      select public.patisgest_journaliser($1, $2, $3, $4, $5)
    $trace$ using v_client, 'donnees_personnelles.anonymisation', 'demandes_donnees',
                 v_demande, jsonb_build_object('operation', 'ANONYMIZATION_PERSONNE',
                   'crm', v_crm, 'pointages', v_pointages, 'express', v_express, 'grossistes', v_grossistes);
  end if;

  return jsonb_build_object(
    'demande_id', v_demande,
    'reference', v_ref,
    'lignes_affectees', v_crm + v_pointages + v_express + v_grossistes,
    'crm_clients', v_crm,
    'pointages_avances', v_pointages,
    'pointages_express', v_express,
    'dettes_grossistes', v_grossistes,
    -- jsonb opaques volontairement non réécrits (voir en-tête).
    'reserves', jsonb_build_array('dettes_fournisseurs.data', 'bons_transfert_signes.data')
  );
end;
$fn$;

revoke all on function public.anonymiser_personne(text, text, text, text) from public, anon, authenticated;
grant execute on function public.anonymiser_personne(text, text, text, text) to authenticated;

-- -------------------------------------------------- garde de test « qui mord » (S19-F003)
-- Compteur de PII résiduelle pour une personne donnée : le test d'intégration
-- anonymise puis DOIT obtenir des zéros partout. Réservé au propriétaire.
create or replace function public.patisgest_compter_pii_personne(
  p_nom text,
  p_telephone text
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
  v_nom text := btrim(coalesce(p_nom, ''));
  v_tel text := btrim(coalesce(p_telephone, ''));
begin
  if v_auth is null then
    raise exception 'Non authentifie.';
  end if;
  select u.client_id, u.role::text into v_client, v_role
    from public.utilisateurs u where u.auth_user_id = v_auth limit 1;
  if v_client is null then
    raise exception 'Compte introuvable.';
  end if;
  if v_role <> 'proprietaire' then
    raise exception 'Comptage reserve au proprietaire.';
  end if;
  if v_nom = '' and v_tel = '' then
    raise exception 'Fournir un nom ou un telephone.';
  end if;

  return jsonb_build_object(
    'crm_clients', (select count(*) from public.crm_clients c
                     where c.client_id = v_client
                       and ((v_tel <> '' and c.telephone = v_tel)
                            or (v_nom <> '' and lower(btrim(c.nom)) = lower(v_nom)))),
    'pointages_avances', (select count(*) from public.pointages_avances p
                           where p.client_id = v_client and v_nom <> ''
                             and lower(btrim(p.employe_nom)) = lower(v_nom)),
    'pointages_express', (select count(*) from public.pointages_express p
                           where p.client_id = v_client and v_nom <> ''
                             and lower(btrim(p.worker_name)) = lower(v_nom)),
    'dettes_grossistes', (select count(*) from public.dettes_grossistes d
                           where d.client_id = v_client
                             and ((v_tel <> '' and d.telephone = v_tel)
                                  or (v_nom <> '' and lower(btrim(d.fournisseur_nom)) = lower(v_nom))))
  );
end;
$fn$;

revoke all on function public.patisgest_compter_pii_personne(text, text) from public, anon, authenticated;
grant execute on function public.patisgest_compter_pii_personne(text, text) to authenticated;

insert into public.app_schema_version(id,version,applique_le) values(1,87,now())
on conflict(id) do update set version=greatest(public.app_schema_version.version,excluded.version),applique_le=now();

-- ===== 88-hygiene-post-audit.sql =====
-- Migration 86 — hygiène post-audit (P2-3, P2-4 du backlog de consolidation).
--
-- P2-3 (S08-F011) : `lots.numero` doit toujours être présent — tous les
-- writers SQL (05, 07, 08, 10, 18) fournissent déjà le numéro ; on comble les
-- lignes historiques vides puis on verrouille en NOT NULL, avec un index de
-- recherche par tenant. La numérotation d'origine est conservée quand elle
-- existe : un backfill ne touche que `numero IS NULL` ou vide, dérivé de
-- md5(id) (déterministe, rejouable, aucune collision pratique).
--
-- P2-4 (S15-F005) : `offline_operations` croît sans borne — index
-- (client_id, created_at) pour les lectures de la file + extension de
-- `patisgest_purger_tables_techniques` (déjà appelée par la maintenance)
-- pour purger les opérations de plus de 30 jours.

-- ------------------------------------------------------------- P2-3 : lots.numero
update public.lots
   set numero = 'RECYCLE-' || lpad(md5(id::text), 12, '0')
 where numero is null or btrim(numero) = '';

alter table public.lots alter column numero set not null;

create index if not exists lots_recherche_numero on public.lots(client_id, numero);

-- --------------------------------------------------- P2-4 : offline_operations
create index if not exists idx_offline_operations_client_created
  on public.offline_operations(client_id, created_at);

create or replace function public.patisgest_purger_tables_techniques()
returns jsonb
language plpgsql
security definer
set search_path = ''
as $fn$
declare
  v_rl int := 0;
  v_ai int := 0;
  v_oo int := 0;
begin
  delete from public.patisgest_rate_limits where window_reset_at < now() - interval '1 hour';
  get diagnostics v_rl = row_count;
  delete from public.assistant_idempotency where expires_at < now();
  get diagnostics v_ai = row_count;
  -- S15-F005 : la file hors-ligne ne grossit plus à l'infini (30 jours).
  delete from public.offline_operations where created_at < now() - interval '30 days';
  get diagnostics v_oo = row_count;
  return jsonb_build_object(
    'rate_limits_deleted', v_rl,
    'assistant_idempotency_deleted', v_ai,
    'offline_operations_deleted', v_oo
  );
end
$fn$;

revoke all on function public.patisgest_purger_tables_techniques() from public, anon, authenticated;
grant execute on function public.patisgest_purger_tables_techniques() to service_role;

insert into public.app_schema_version(id,version,applique_le) values(1,88,now())
on conflict(id) do update set version=greatest(public.app_schema_version.version,excluded.version),applique_le=now();

-- ===== 89-garde-kind-offline.sql =====
-- Migration 89 — garde de domaine : `offline_operations.kind` énuméré (P2-15, S08-F005).
--
-- La file hors-ligne serveur acceptait n'importe quel `kind` (texte libre) :
-- un faute de frappe côté client créait une opération jamais synchoronisable,
-- invisible des compteurs par type. La source de vérité est
-- `OFFLINE_OP_KINDS` (offline-outbox.ts) : cloture, transfert, reception,
-- alerte_vitrine, sig_config, sig_snapshot, pointage, dette, crm.
--
-- CHECK ... NOT VALID : les lignes historiques ne sont pas revalidées (aucun
-- verrou long), mais TOUTE nouvelle écriture est contrainte. Les `kind`
-- présents en production (sig_config, reception, cloture, transfert,
-- inventaire_physique 76, auto_stocker_document 73) sont
-- tous dans l'énumération — vérifié avant application.

alter table public.offline_operations
  add constraint offline_operations_kind_enum
  check (kind in ('cloture','transfert','reception','alerte_vitrine','sig_config','sig_snapshot','pointage','dette','crm','inventaire_physique','auto_stocker_document'))
  not valid;

insert into public.app_schema_version(id,version,applique_le) values(1,89,now())
on conflict(id) do update set version=greatest(public.app_schema_version.version,excluded.version),applique_le=now();

-- ===== 90-idempotence-of-cloture.sql =====
-- =====================================================================
-- Migration 90 — Idempotence totale de `creer_of` + verrou de clôture
-- (P2-1 : S07-F001 hash payload 409 sur divergence · S07-F003 advisory
--  lock de clôture par tenant/site/jour).
--
-- État avant : `creer_of` (16) déduplique déjà par `client_ref` (retour
-- `duplicate:true`), mais un REPLAY du même client_ref avec un payload
-- DIFFÉRENT (autre recette, autre quantité, autre date) renvoyait
-- silencieusement le premier OF : divergence invisible. Et deux clôtures
-- soumises en concurrence couraient ensemble entre le `select max(revision)`
-- et l'insert (l'index unique clotures_revision_unique rejetait la seconde
-- avec une erreur brute de séquence).
--
-- Cette migration :
--   * `ordres_fabrication.payload_hash` : md5(version|site|qte|date) figé à
--     la création ; au replay, divergence => exception `OF409` (le client
--     sait qu'il doit créer un NOUVEAU client_ref) ; les lignes historiques
--     (hash NULL) restent tolérantes (`duplicate:true`) ;
--   * `pg_advisory_xact_lock` sur `client:creer_of:<ref>` : deux replays
--     concurrents du même client_ref sont sérialisés (plus de course
--     insert/insert autour de l'index unique) ;
--   * `pg_advisory_xact_lock` sur `client:cloture:site:date` dans
--     `saisir_cloture` : la seconde clôture concurrente attend, puis voit la
--     révision existante et suit le chemin propre (refus, ou révision n+1).
--
-- Corps complets repris de 16 (creer_of) et 21 (saisir_cloture) — derniers
-- états de la chaîne — avec uniquement les additions documentées ci-dessus.
-- Rejouable.
-- =====================================================================

alter table public.ordres_fabrication add column if not exists payload_hash text;

-- ---------------------------------------------------------------- creer_of (v3)
create or replace function public.creer_of(
  p_version_id uuid,
  p_site_id uuid,
  p_qte_prevue numeric,
  p_date_prevue date,
  p_client_ref text default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_auth uuid := auth.uid();
  v_client uuid;
  v_role text;
  v_famille uuid;
  v_fam_client_check uuid;
  v_produit uuid;
  v_fam_nom text;
  v_ver_client uuid;
  v_version integer;
  v_rendement numeric;
  v_ingredients jsonb;
  v_site_client uuid;
  v_scale numeric;
  v_besoins jsonb := '[]'::jsonb;
  v_snapshot jsonb;
  v_numero text;
  v_of_id uuid;
  v_code text;
  v_qty numeric;
  v_article uuid;
  b jsonb;
  v_ref text := nullif(trim(coalesce(p_client_ref, '')), '');
  v_payload_hash text;
  v_hash_existant text;
begin
  if v_auth is null then
    raise exception 'Non authentifie.';
  end if;
  if p_version_id is null or p_site_id is null then
    raise exception 'Recette et site obligatoires.';
  end if;
  if p_qte_prevue is null or p_qte_prevue <= 0 or p_qte_prevue > 100000000 then
    raise exception 'Quantite prevue invalide.';
  end if;
  if p_date_prevue is null then
    raise exception 'Date prevue obligatoire.';
  end if;

  select u.client_id, u.role::text into v_client, v_role
    from public.utilisateurs u
   where u.auth_user_id = v_auth
   limit 1;
  if v_client is null then
    raise exception 'Compte introuvable.';
  end if;
  if v_role not in ('proprietaire', 'labo') then
    raise exception 'Role non autorise a creer des OF.';
  end if;

  -- Idempotence hors-ligne : un même client_ref ne crée jamais 2 OF.
  -- P2-1 : verrou advisory (sérialise deux replays concurrents de la même
  -- référence) + empreinte du payload — une divergence est une ERREUR 409
  -- (`OF409`), jamais un silence.
  if v_ref is not null then
    perform pg_advisory_xact_lock(hashtextextended(v_client::text || ':creer_of:' || v_ref, 0));

    v_payload_hash := md5(concat_ws('|',
      p_version_id::text, p_site_id::text, p_qte_prevue::text, p_date_prevue::text));

    select o.id, o.numero, o.besoins, o.payload_hash
      into v_of_id, v_numero, v_besoins, v_hash_existant
      from public.ordres_fabrication o
     where o.client_id = v_client and o.client_ref = v_ref
     limit 1;
    if v_of_id is not null then
      if v_hash_existant is not null and v_hash_existant <> v_payload_hash then
        raise exception
          'Client_ref deja utilise avec un payload different (divergence 409) : creez une nouvelle reference.'
          using errcode = 'OF409';
      end if;
      return jsonb_build_object('of_id', v_of_id, 'numero', v_numero,
        'besoins', coalesce(v_besoins, '[]'::jsonb), 'duplicate', true);
    end if;
  end if;

  select s.client_id into v_site_client from public.sites s where s.id = p_site_id;
  if v_site_client is null then
    raise exception 'Site introuvable.';
  end if;
  if v_site_client <> v_client then
    raise exception 'Site hors perimetre.';
  end if;

  select rv.client_id, rv.famille_id, rv.version, rv.rendement_qte, rv.ingredients
    into v_ver_client, v_famille, v_version, v_rendement, v_ingredients
    from public.recette_versions rv where rv.id = p_version_id;
  if v_ver_client is null then
    raise exception 'Version de recette introuvable.';
  end if;
  if v_ver_client <> v_client then
    raise exception 'Version hors perimetre.';
  end if;

  select rf.client_id, rf.produit_id, rf.nom into v_fam_client_check, v_produit, v_fam_nom
    from public.recette_familles rf where rf.id = v_famille;
  if not found then
    raise exception 'Famille de recette introuvable.';
  end if;
  if v_fam_client_check <> v_client then
    raise exception 'Famille hors perimetre.';
  end if;
  -- Clause de la 61 (recettes « coût seul » liées à une fiche libre) : les
  -- versions actives d'une famille issue de `recettes_libres` acceptent un
  -- tableau d'ingrédients vide — les recettes classiques vides restent
  -- refusées. (La 61 patchait le corps installé par substitution ; la 90
  -- réémet le corps complet et intègre donc la clause directement.)
  if v_ingredients is null or jsonb_typeof(v_ingredients) <> 'array'
     or (jsonb_array_length(v_ingredients) = 0 and not exists(
       select 1 from public.recettes_libres fr
       join public.recette_versions vr
         on vr.famille_id = fr.linked_recipe_id and vr.client_id = fr.client_id
      where vr.id = p_version_id and vr.active and fr.client_id = v_client)) then
    raise exception 'Recette sans ingredients.';
  end if;
  if v_produit is null then
    raise exception 'Produit de la famille introuvable.';
  end if;

  v_scale := case when coalesce(v_rendement, 0) > 0 then p_qte_prevue / v_rendement else 1 end;

  v_besoins := public.patisgest_besoins_de_version(v_client, p_version_id, v_scale, 0);

  v_numero := 'OF-' || upper(substr(md5(gen_random_uuid()::text), 1, 8));
  v_snapshot := jsonb_build_object(
    'recette', v_fam_nom,
    'version', v_version,
    'produitId', v_produit,
    'scale', v_scale
  );

  insert into public.ordres_fabrication
    (client_id, famille_id, version_id, site_id, numero, qte_prevue,
     qte_realisee, date_prevue, date_lancement, statut, snapshot, besoins,
     consommations, manquants, lots_produits, cout_reel, client_ref, payload_hash)
  values
    (v_client, v_famille, p_version_id, p_site_id, v_numero, p_qte_prevue,
     0, p_date_prevue, null, 'planifie', v_snapshot, v_besoins,
     '[]'::jsonb, '[]'::jsonb, '[]'::jsonb, 0,
     v_ref, v_payload_hash)
  returning id into v_of_id;

  return jsonb_build_object('of_id', v_of_id, 'numero', v_numero,
    'besoins', v_besoins, 'duplicate', false);
end;
$$;

-- ---------------------------------------------------------------- saisir_cloture (v3)
create or replace function public.saisir_cloture(
  p_date date,
  p_site_id uuid,
  p_lignes jsonb,
  p_revise boolean default false,
  p_caisse_bilan jsonb default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_auth uuid := auth.uid();
  v_client uuid;
  v_role text;
  v_site_client uuid;
  v_existing int;
  v_revision int := 1;
  l jsonb;
  v_article uuid;
  v_seen uuid[] := '{}';
  v_enriched jsonb := '[]'::jsonb;
  v_art record;
  v_produit numeric;
  v_vendu numeric;
  v_reporte numeric;
  v_jete numeric;
  v_casse numeric;
  v_offert numeric;
  v_caisse jsonb := null;
  v_fond numeric;
  v_sorties numeric;
  v_comptees numeric;
  v_motif_s text;
  v_id uuid;
begin
  if v_auth is null then raise exception 'Non authentifie.'; end if;
  select u.client_id, u.role::text into v_client, v_role
    from public.utilisateurs u where u.auth_user_id = v_auth limit 1;
  if v_client is null then raise exception 'Compte introuvable.'; end if;
  if v_role not in ('proprietaire', 'labo') then raise exception 'Role non autorise.'; end if;
  if p_date is null or p_date > (now() at time zone 'Africa/Algiers')::date then raise exception 'Date invalide.'; end if;
  if p_site_id is null then raise exception 'Site obligatoire.'; end if;

  select s.client_id into v_site_client from public.sites s where s.id = p_site_id;
  if v_site_client is distinct from v_client then raise exception 'Site introuvable ou hors perimetre.'; end if;

  -- P2-1 (S07-F003) : sérialise les clôtures concurrentes du même
  -- tenant/site/jour — la seconde attend, puis suit le chemin propre
  -- (refus sans `p_revise`, ou révision n+1 avec).
  perform pg_advisory_xact_lock(
    hashtextextended(v_client::text || ':cloture:' || p_site_id::text || ':' || p_date::text, 0));

  if p_lignes is null or jsonb_typeof(p_lignes) <> 'array'
     or jsonb_array_length(p_lignes) < 1 or jsonb_array_length(p_lignes) > 100 then
    raise exception 'Liste de produits invalide (1 a 100).';
  end if;

  select coalesce(max(c.revision), 0) into v_existing
    from public.clotures c
   where c.client_id = v_client and c.site_id = p_site_id and c.date_cloture = p_date;
  if v_existing > 0 and not coalesce(p_revise, false) then
    raise exception 'Une cloture existe deja pour ce site et cette date. Cochez la correction pour creer une nouvelle revision.';
  end if;
  v_revision := v_existing + 1;

  for l in select value from jsonb_array_elements(p_lignes) loop
    v_article := (l->>'articleId')::uuid;
    if v_article is null or v_article = any(v_seen) then
      raise exception 'Produit invalide ou en double.';
    end if;
    v_seen := array_append(v_seen, v_article);

    select a.id, a.code, a.nom, a.unite, a.pv_ht, a.niveau into v_art
      from public.articles a where a.id = v_article and a.client_id = v_client;
    if not found or v_art.niveau <> 'produit' then
      raise exception 'Produit fini introuvable ou hors perimetre.';
    end if;

    v_produit := round(coalesce((l->>'produit')::numeric, 0), 4);
    v_vendu   := round(coalesce((l->>'vendu')::numeric, 0), 4);
    v_reporte := round(coalesce((l->>'reporte')::numeric, 0), 4);
    v_jete    := round(coalesce((l->>'jete')::numeric, 0), 4);
    v_casse   := round(coalesce((l->>'casse')::numeric, 0), 4);
    v_offert  := round(coalesce((l->>'offert')::numeric, 0), 4);
    if least(v_produit, v_vendu, v_reporte, v_jete, v_casse, v_offert) < 0 then
      raise exception 'Quantite negative interdite en cloture.';
    end if;

    v_enriched := v_enriched || jsonb_build_object(
      'articleId', v_art.id,
      'code', v_art.code,
      'name', v_art.nom,
      'unit', v_art.unite,
      'priceHT', coalesce(v_art.pv_ht, 0),
      'produit', v_produit,
      'vendu', v_vendu,
      'reporte', v_reporte,
      'jete', v_jete,
      'casse', v_casse,
      'offert', v_offert
    );
  end loop;

  if p_caisse_bilan is not null and jsonb_typeof(p_caisse_bilan) = 'object'
     and (p_caisse_bilan ? 'especesComptees') then
    v_fond     := round(coalesce((p_caisse_bilan->>'fondInitial')::numeric, 0), 2);
    v_sorties  := round(coalesce((p_caisse_bilan->>'sortiesEspeces')::numeric, 0), 2);
    v_comptees := round((p_caisse_bilan->>'especesComptees')::numeric, 2);
    v_motif_s  := trim(coalesce(p_caisse_bilan->>'motifSortie', ''));
    if v_comptees is null or least(v_fond, v_sorties, v_comptees) < 0
       or greatest(v_fond, v_sorties, v_comptees) > 1000000000 then
      raise exception 'Bilan especes : montant invalide.';
    end if;
    if length(v_motif_s) > 160 then
      raise exception 'Motif de sortie trop long (160 caracteres maximum).';
    end if;
    v_caisse := jsonb_build_object(
      'fondInitial', v_fond,
      'sortiesEspeces', v_sorties,
      'especesComptees', v_comptees,
      'motifSortie', v_motif_s
    );
  end if;

  -- shift_label : conservé depuis le patch exact de la 66 (la réémission
  -- complète ici intègre le créneau, sinon la 90 le ferait disparaître).
  insert into public.clotures (client_id, site_id, date_cloture, revision, lignes, caisse_bilan, shift_label)
  values (v_client, p_site_id, p_date, v_revision, v_enriched, v_caisse,
          case
            when extract(hour from (now() at time zone 'Africa/Algiers')) < 12 then 'matin'
            when extract(hour from (now() at time zone 'Africa/Algiers')) < 20 then 'soir'
            else 'ramadan_nuit'
          end)
  returning id into v_id;

  return jsonb_build_object('id', v_id, 'revision', v_revision, 'caisse_bilan', v_caisse is not null);
end;
$$;

-- ---------------------------------------------------------------- ACL
revoke all on function public.creer_of(uuid, uuid, numeric, date, text) from public, anon, authenticated;
grant execute on function public.creer_of(uuid, uuid, numeric, date, text) to authenticated, service_role;
revoke all on function public.saisir_cloture(date, uuid, jsonb, boolean, jsonb) from public, anon, authenticated;
grant execute on function public.saisir_cloture(date, uuid, jsonb, boolean, jsonb) to authenticated, service_role;

insert into public.app_schema_version(id,version,applique_le) values(1,90,now())
on conflict(id) do update set version=greatest(public.app_schema_version.version,excluded.version),applique_le=now();

-- ===== 91-p11-bons-horaires-vitrine.sql =====
-- =====================================================================
-- Migration 91 — P2-11 : double signature des bons de transfert (S06-F006)
-- et garde horaire de la vitrine EN RPC.
--
-- Relecture métier :
--   * bons_transfert_signes (62) : l'unicité du bon est portée par sa clé
--     primaire et la double réception est déjà refusée (`Bon deja
--     receptionne`, + verrou de ligne). Le trou réel : deux appareils
--     hors-ligne peuvent signer LE MÊME bon en concurrence — le verrou
--     advisory ne couvrait que l'identifiant d'opération. 91 ajoute un
--     verrou `client:bon:<id>` sur l'émission ET la réception : la seconde
--     opération attend, puis se heurte à l'unicité (jamais de double
--     mouvement de stock).
--   * horaires vitrine : jusqu'ici AUCUNE garde serveur (aucune colonne, le
--     front seul pouvait masquer le formulaire). 91 ajoute
--     `sites.horaire_vitrine_debut/fin` (NULL = 24h/24, rétrocompatible),
--     la vérification dans `patisgest_demander_commande` (heure d'Algérie,
--     fenêtre franchissant minuit autorisée) et la RPC propriétaire
--     `patisgest_configurer_horaires_vitrine` (39 limite le UPDATE de
--     `sites` à nom/type/adresse : sans RPC dédiée, l'horaire serait
--     inconfigurable).
-- Rejouable.
-- =====================================================================

alter table public.sites
  add column if not exists horaire_vitrine_debut text,
  add column if not exists horaire_vitrine_fin text;

do $chk$ begin
  if not exists (
    select 1 from pg_constraint where conname = 'sites_horaire_vitrine_format'
  ) then
    alter table public.sites add constraint sites_horaire_vitrine_format check (
      (horaire_vitrine_debut is null and horaire_vitrine_fin is null)
      or (horaire_vitrine_debut is not null and horaire_vitrine_fin is not null
          and horaire_vitrine_debut ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'
          and horaire_vitrine_fin ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'
          and horaire_vitrine_debut <> horaire_vitrine_fin)
    );
  end if;
end $chk$;

-- ---------------- patisgest_configurer_horaires_vitrine (nouvelle, P2-11)
create or replace function public.patisgest_configurer_horaires_vitrine(
  p_site_id uuid,
  p_debut text,
  p_fin text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $horaire$
declare
  v_auth uuid := auth.uid();
  v_client uuid;
  v_role text;
  v_site_client uuid;
  v_debut text := nullif(trim(coalesce(p_debut, '')), '');
  v_fin text := nullif(trim(coalesce(p_fin, '')), '');
begin
  if v_auth is null then raise exception 'Non authentifié.'; end if;
  select u.client_id, u.role::text into v_client, v_role
    from public.utilisateurs u where u.auth_user_id = v_auth limit 1;
  if v_client is null then raise exception 'Compte introuvable.'; end if;
  if v_role is distinct from 'proprietaire' then
    raise exception 'Les horaires de la vitrine sont réservés au propriétaire.';
  end if;
  select s.client_id into v_site_client from public.sites s where s.id = p_site_id;
  if v_site_client is distinct from v_client then
    raise exception 'Site hors périmètre.';
  end if;

  -- Fenêtre vide = retour à « commandes 24h/24 » (deux NULL).
  if (v_debut is null) <> (v_fin is null) then
    raise exception 'Indiquez les DEUX bornes de l''horaire, ou aucune pour rétablir 24h/24.';
  end if;
  if v_debut is not null then
    if v_debut !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' or v_fin !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' then
      raise exception 'Horaires attendus au format HH:MM.';
    end if;
    if v_debut = v_fin then
      raise exception 'Début et fin de la fenêtre doivent être distincts.';
    end if;
  end if;

  update public.sites
     set horaire_vitrine_debut = v_debut,
         horaire_vitrine_fin = v_fin
   where id = p_site_id;

  return jsonb_build_object('ok', true, 'horaire_vitrine_debut', v_debut, 'horaire_vitrine_fin', v_fin);
end;
$horaire$;

revoke all on function public.patisgest_configurer_horaires_vitrine(uuid, text, text) from public, anon, authenticated;
grant execute on function public.patisgest_configurer_horaires_vitrine(uuid, text, text) to authenticated, service_role;

create or replace function public.suite_pro_appliquer_operation(
 p_operation_id uuid,p_kind text,p_payload jsonb,p_expected_client uuid,p_expected_user uuid
) returns jsonb
language plpgsql security definer set search_path='' as $$
declare c uuid; r text:=public.patisgest_mon_role(); oldop public.offline_operations%rowtype;
  idv uuid; site uuid; fromsite uuid; tosite uuid; article uuid; d date; a numeric; q numeric;
  v jsonb; l jsonb; stored jsonb; lines jsonb:='[]'; result jsonb:='{}'; slip public.bons_transfert_signes%rowtype;
  phone text; nom text; received numeric; discrepancy boolean:=false; seen uuid[]:='{}';
begin
 c:=public.suite_exiger(array['proprietaire','labo','vendeur']);
 if c is distinct from p_expected_client or auth.uid() is distinct from p_expected_user then raise exception 'La session a change' using errcode='42501'; end if;
 if p_operation_id is null or p_payload is null or jsonb_typeof(p_payload)<>'object' or octet_length(p_payload::text)>200000 then raise exception 'Operation invalide'; end if;
 case
   when p_kind in ('sig_config','sig_snapshot','pointage','dette') then perform public.suite_exiger(array['proprietaire']);
   when p_kind='crm' then perform public.suite_exiger(array['proprietaire'],array['caisse']);
   when p_kind='transfert' then perform public.suite_exiger(array['proprietaire','labo'],array['transferts']);
   when p_kind='cloture' then
     perform public.suite_exiger(case when p_payload->>'type'='produits' then array['proprietaire'] else array['proprietaire','vendeur'] end,array['cloture']);
   when p_kind='reception' and p_payload->>'type'='achat' then perform public.suite_exiger(array['proprietaire','labo'],array['achats']);
   when p_kind='reception' then perform public.suite_exiger(array['proprietaire','labo','vendeur'],case when r='vendeur' then array['stocks'] else array['transferts'] end);
   when p_kind='alerte_vitrine' and p_payload->>'action'='statut' then perform public.suite_exiger(array['proprietaire','labo'],array['production']);
   when p_kind='alerte_vitrine' then perform public.suite_exiger(array['proprietaire','vendeur'],array['caisse']);
   else raise exception 'Operation inconnue';
 end case;
 perform pg_advisory_xact_lock(hashtextextended(c::text||':suite:'||p_operation_id::text,0));
 select * into oldop from public.offline_operations where client_id=c and id=p_operation_id;
 if found then
   if oldop.auth_user_id<>auth.uid() or oldop.kind<>p_kind or oldop.payload<>p_payload then raise exception 'Reference deja utilisee pour une autre operation'; end if;
   return oldop.resultat;
 end if;
 idv:=coalesce(nullif(p_payload->>'id','')::uuid,p_operation_id);
 site:=nullif(p_payload->>'siteId','')::uuid;
 if site is not null and (not exists(select 1 from public.sites where id=site and client_id=c) or not public.patisgest_site_autorise(site)) then raise exception 'Site non autorise' using errcode='42501'; end if;
 if p_kind in ('sig_config','sig_snapshot','pointage','dette') and r<>'proprietaire' then raise exception 'Reserve au proprietaire' using errcode='42501'; end if;
 case p_kind
 when 'sig_config' then
   if p_payload ? 'config' and jsonb_typeof(p_payload->'config')<>'object' then raise exception 'Configuration invalide'; end if;
   if p_payload ? 'objectifs' and jsonb_typeof(p_payload->'objectifs')<>'object' then raise exception 'Objectifs invalides'; end if;
   insert into public.sig_configurations(client_id) values(c) on conflict do nothing;
   update public.sig_configurations set config=coalesce(p_payload->'config',config),objectifs=coalesce(p_payload->'objectifs',objectifs),
     solde_banque_da=case when p_payload ? 'bankBalanceDa' then public.suite_num(p_payload->'bankBalanceDa',-1000000000,1000000000) else solde_banque_da end,updated_at=now() where client_id=c;
 when 'sig_snapshot' then
   d:=((p_payload->>'moisIso')||'-01')::date;
   if d>date_trunc('month',now() at time zone 'Africa/Algiers')::date then raise exception 'Mois futur interdit'; end if;
   insert into public.sig_snapshots(client_id,mois,data) values(c,d,p_payload) on conflict(client_id,mois) do update set data=excluded.data,frozen_at=now();
   delete from public.sig_snapshots where client_id=c and mois<date_trunc('month',now() at time zone 'Africa/Algiers')::date-interval '11 months';
 when 'pointage' then
   d:=(p_payload->>'date')::date; nom:=btrim(p_payload->>'employeNom');
   if d is null or d>(now() at time zone 'Africa/Algiers')::date or site is null or nom is null or length(nom) not between 1 and 100 then raise exception 'Pointage incomplet ou futur'; end if;
   perform pg_advisory_xact_lock(hashtextextended(c::text||':tiroir:'||site::text||':'||d::text,0));
   if exists(select 1 from public.clotures where client_id=c and site_id=site and date_cloture=d and caisse_bilan is not null) then raise exception 'Tiroir deja cloture : corrigez la cloture avant le pointage'; end if;
   insert into public.pointages_avances(id,client_id,site_id,date_pointage,employe_nom,role_employe,statut,salaire_jour_da,avance_da,pris_au_tiroir,note)
    values(idv,c,site,d,nom,p_payload->>'role',p_payload->>'statut',public.suite_num(p_payload->'salaireJourDa',0,1000000),public.suite_num(p_payload->'avanceDa',0,1000000),coalesce((p_payload->>'prisAuTiroir')::boolean,true),left(coalesce(p_payload->>'note',''),500))
    on conflict(id) do update set statut=excluded.statut,salaire_jour_da=excluded.salaire_jour_da,avance_da=excluded.avance_da,pris_au_tiroir=excluded.pris_au_tiroir,note=excluded.note,updated_at=now()
    where pointages_avances.client_id=c and pointages_avances.site_id=site and pointages_avances.date_pointage=d and lower(btrim(pointages_avances.employe_nom))=lower(nom);
   if not found then raise exception 'Identite du pointage invalide'; end if;
 when 'dette' then
   nom:=btrim(p_payload->>'fournisseurNom');
   if nom is null or length(nom) not between 1 and 160 or p_payload->>'statut' not in ('ouvert','solde') then raise exception 'Dette incomplete'; end if;
   a:=public.suite_num(p_payload->'montantTotalDa'); q:=public.suite_num(p_payload->'montantRegleDa',0,a);
   if p_payload->>'statut'='solde' and q<a then raise exception 'Dette non entierement reglee'; end if;
   insert into public.dettes_fournisseurs(id,client_id,data) values(idv,c,p_payload||jsonb_build_object('id',idv)) on conflict(id) do update set data=excluded.data,updated_at=now() where dettes_fournisseurs.client_id=c;
   if not found then raise exception 'Dette hors perimetre'; end if;
 when 'alerte_vitrine' then
   if p_payload->>'action'='statut' then
     perform public.suite_exiger(array['proprietaire','labo'],array['production']);
     if p_payload->>'statut' not in ('en_attente','en_preparation','envoye') then raise exception 'Statut invalide'; end if;
     update public.alertes_vitrine set statut=p_payload->>'statut' where id=idv and client_id=c;
     if not found then raise exception 'Alerte introuvable'; end if;
   else
     perform public.suite_exiger(array['proprietaire','vendeur'],array['caisse']);
     article:=(p_payload->>'articleId')::uuid;
     if site is null or not exists(select 1 from public.articles where id=article and client_id=c and niveau='produit') then raise exception 'Produit ou boutique introuvable'; end if;
     insert into public.alertes_vitrine(id,client_id,site_id,article_id,quantite,stock_signale,cree_par)
      values(idv,c,site,article,public.suite_num(p_payload->'qtyRequested',0.001,1000000),public.suite_num(p_payload->'currentStock',0,1000000),auth.uid());
   end if;
 when 'transfert' then
   perform public.suite_exiger(array['proprietaire','labo'],array['transferts']);
   -- P2-11 (S06-F006) : sérialise les opérations concurrentes portant sur le
-- même bon (double signature depuis deux appareils hors-ligne) — la
-- seconde attend, puis se heurte à l'unicité du bon au lieu de doubler
-- le mouvement de stock.
   perform pg_advisory_xact_lock(hashtextextended(c::text||':bon:'||idv::text,0));
   fromsite:=(p_payload->>'fromSiteId')::uuid; tosite:=(p_payload->>'toSiteId')::uuid;
   if fromsite is null or tosite is null or fromsite=tosite or not exists(select 1 from public.sites where id=fromsite and client_id=c) or not exists(select 1 from public.sites where id=tosite and client_id=c) or not public.patisgest_site_autorise(fromsite) or not public.patisgest_site_autorise(tosite) then raise exception 'Sites non autorises' using errcode='42501'; end if;
   nom:=btrim(coalesce(p_payload->>'signedByLabo',''));
   if length(nom) not between 1 and 100 or jsonb_typeof(p_payload->'lines') is distinct from 'array' or jsonb_array_length(p_payload->'lines') not between 1 and 50 then raise exception 'Signature et lignes requises'; end if;
   for l in select value from jsonb_array_elements(p_payload->'lines') loop
     article:=(l->>'articleId')::uuid; q:=public.suite_num(l->'qtySent',0.0001,1000000);
     if article=any(seen) then raise exception 'Article en double sur le bon'; end if; seen:=array_append(seen,article);
     perform public.transferer_article_ref(article,fromsite,tosite,q,'Bon signe Suite Pro',nom,idv::text||':'||(jsonb_array_length(lines)+1)::text);
     lines:=lines||jsonb_build_array(jsonb_build_object('articleId',article,'articleNom',(select a.nom from public.articles a where a.id=article and a.client_id=c),'unite',(select a.unite from public.articles a where a.id=article and a.client_id=c),'qtySent',q,'qtyReceived',null));
   end loop;
   stored:=jsonb_build_object('id',idv,'date',(now() at time zone 'Africa/Algiers')::date,'fromSiteId',fromsite,'fromSiteLabel',(select s.nom from public.sites s where s.id=fromsite),'toSiteId',tosite,'toSiteLabel',(select s.nom from public.sites s where s.id=tosite),'statut','envoye_labo','signedByLabo',nom,'signedByBoutique',null,'createdAt',now(),'receivedAt',null,'lines',lines);
   insert into public.bons_transfert_signes(id,client_id,from_site_id,to_site_id,data) values(idv,c,fromsite,tosite,stored);
   result:=jsonb_build_object('data',stored);
 when 'reception' then
   if p_payload->>'type'='achat' then
     perform public.suite_exiger(array['proprietaire','labo'],array['achats']);
     result:=public.recevoir_commande((p_payload->>'commandeId')::uuid,site,p_payload->'receptions');
   else
     if r='vendeur' then perform public.patisgest_exiger_modules(array['stocks']); else perform public.patisgest_exiger_modules(array['transferts']); end if;
     perform pg_advisory_xact_lock(hashtextextended(c::text||':bon:'||idv::text,0));
     select * into slip from public.bons_transfert_signes where id=idv and client_id=c for update;
     if not found or not public.patisgest_site_autorise(slip.to_site_id) then raise exception 'Bon non autorise' using errcode='42501'; end if;
     if slip.received_at is not null then raise exception 'Bon deja receptionne'; end if;
     nom:=btrim(coalesce(p_payload->>'signedByBoutique',''));
     if length(nom) not between 1 and 100 or jsonb_typeof(p_payload->'lines') is distinct from 'array' or jsonb_array_length(p_payload->'lines')<>jsonb_array_length(slip.data->'lines') then raise exception 'Signature ou lignes manquantes'; end if;
     for l in select value from jsonb_array_elements(slip.data->'lines') loop
       if (select count(*) from jsonb_array_elements(p_payload->'lines') where value->>'articleId'=l->>'articleId')<>1 then raise exception 'Ligne recue absente ou en double'; end if;
       select value into v from jsonb_array_elements(p_payload->'lines') where value->>'articleId'=l->>'articleId';
       received:=public.suite_num(v->'qtyReceived',0,1000000);
       if received<>(l->>'qtySent')::numeric then discrepancy:=true; end if;
       lines:=lines||jsonb_build_array(l||jsonb_build_object('qtyReceived',received));
     end loop;
     -- Le stock a deja ete transfere par FEFO : une reception ne le deplace jamais une deuxieme fois.
     stored:=slip.data||jsonb_build_object('lines',lines,'receivedAt',now(),'signedByBoutique',nom,'statut',case when discrepancy then 'ecart_signale' else 'recu_conforme' end);
     update public.bons_transfert_signes set data=stored,received_at=now() where id=idv and client_id=c;
     result:=jsonb_build_object('data',stored);
   end if;
 when 'cloture' then
   perform public.suite_exiger(array['proprietaire','vendeur'],array['cloture']);
   if site is null then raise exception 'Boutique obligatoire'; end if;
   if p_payload->>'type'='produits' then
     if r<>'proprietaire' then raise exception 'Reserve au proprietaire' using errcode='42501'; end if;
     result:=public.saisir_cloture((p_payload->>'date')::date,site,p_payload->'lignes',coalesce((p_payload->>'revise')::boolean,false),p_payload->'caisseBilan');
   else
     result:=public.valider_tiroir_jour((p_payload->>'date')::date,site,public.suite_num(p_payload->'fondInitial'),public.suite_num(p_payload->'especesComptees'),case when r='proprietaire' then public.suite_num(coalesce(p_payload->'attendu','0'::jsonb),-100000000,100000000) else 0 end,left(coalesce(p_payload->>'note',''),250));
   end if;
 when 'crm' then
   perform public.suite_exiger(array['proprietaire'],array['caisse']);
   phone:=regexp_replace(coalesce(p_payload->>'telephone',''),'[^0-9]','','g');
   if phone ~ '^0[567][0-9]{8}$' then phone:='213'||substr(phone,2); end if;
   if phone ~ '^00213' then phone:=substr(phone,3); end if;
   if phone !~ '^213[567][0-9]{8}$' then raise exception 'Telephone mobile algerien invalide'; end if;
   nom:=btrim(coalesce(p_payload->>'nom',''));
   if length(nom) not between 1 and 100 then raise exception 'Nom requis'; end if;
   insert into public.crm_clients(client_id,telephone,nom,evenement_label,evenement_date) values(c,phone,nom,left(coalesce(p_payload->>'evenementLabel',''),120),nullif(p_payload->>'evenementDate','')::date)
   on conflict(client_id,telephone) do update set nom=excluded.nom,evenement_label=excluded.evenement_label,evenement_date=excluded.evenement_date,updated_at=now();
 else raise exception 'Operation inconnue';
 end case;
 result:=result||jsonb_build_object('ok',true,'operationId',p_operation_id);
 insert into public.offline_operations(client_id,id,auth_user_id,kind,payload,resultat) values(c,p_operation_id,auth.uid(),p_kind,p_payload,result);
 return result;
end $$;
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
  select s.id, s.client_id, s.nom, s.subdomain, s.horaire_vitrine_debut, s.horaire_vitrine_fin
    into v_site
    from public.sites s
   where lower(s.subdomain) = lower(trim(coalesce(p_sous_domaine, '')))
     and s.publication = 'publiee'
   limit 1;
  if v_site.id is null then
    raise exception 'Vitrine introuvable ou non publiée.';
  end if;

  -- ---- P2-11 : garde horaire EN RPC (heure d'Algérie). Fenêtre vide (les
  -- deux bornes NULL) = commandes acceptées 24 h/24 — rétrocompatible.
  -- Fenêtre franchissant minuit autorisée (ex. 20:00 → 05:00).
  if v_site.horaire_vitrine_debut is not null and v_site.horaire_vitrine_fin is not null then
    if not (
      (v_site.horaire_vitrine_debut <= v_site.horaire_vitrine_fin
        and (now() at time zone 'Africa/Algiers')::time
              between v_site.horaire_vitrine_debut::time
                  and v_site.horaire_vitrine_fin::time)
      or (v_site.horaire_vitrine_debut > v_site.horaire_vitrine_fin
        and ((now() at time zone 'Africa/Algiers')::time >= v_site.horaire_vitrine_debut::time
          or (now() at time zone 'Africa/Algiers')::time <= v_site.horaire_vitrine_fin::time))
    ) then
      raise exception 'La vitrine n''accepte les commandes qu''entre % et % (heure d''Algérie).',
        v_site.horaire_vitrine_debut, v_site.horaire_vitrine_fin;
    end if;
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

-- ACL alignée sur l'état le plus récent (81) : la commande vitrine passe par
-- les routes serveur (service_role) — l'anon n'appelle plus la RPC directement.
revoke all on function public.patisgest_demander_commande(text, text, text, text, date, integer, text, text) from public, anon, authenticated;
grant execute on function public.patisgest_demander_commande(text, text, text, text, date, integer, text, text) to service_role;

insert into public.app_schema_version(id,version,applique_le) values(1,91,now())
on conflict(id) do update set version=greatest(public.app_schema_version.version,excluded.version),applique_le=now();

-- ===== 92-p15-antispam-journal-partitionne.sql =====
-- =====================================================================
-- Migration 92 — P2-15 (résidus) : anti-spam des notifications patron,
-- compteur des événements d'audit perdus (S19-F004), partitionnement
-- annuel du journal d'audit (S15-F004).
--
--   * Anti-spam notifications_patron : le scénario d'audit (« boutique
--     fermée chaque soir → 8 SMS ») est fermé par un déclencheur BEFORE
--     INSERT : déduplication 12 h par (client, type, cible) non traitée,
--     puis plafond dur de 20 par (client, type) et par jour (heure
--     d'Algérie) — au-delà, c'est une boucle, on écrête.
--   * S19-F004 : DÉJÀ couvert par la 87 (`journal_incidents`, compteur
--     journalier best-effort). La 92 ne duplique pas le mécanisme — un
--     premier projet de compteur redondant a été retiré après que le drill
--     (test 87) a montré l'écrasement du corps de 87.
--   * S15-F004 : la non-purge du journal est imposée (RI-06, 10 ans) ; le
--     résidu était le confort opérationnel. `journal_audit` devient une
--     table PARTITIONNÉE par année (range sur `cree_le`, partitions
--     2025→2031 + défaut) : les futures purges légales se feront par
--     DETACH/DROP de partition, jamais par DELETE. Immuabilité, RLS, FK,
--     index et commentaires recréés à l'identique de 40.
-- Rejouable (garde : ne s'exécute que si `journal_audit` n'est pas déjà
-- partitionnée).
-- =====================================================================

-- ---------------------------------------------------------------- anti-spam
create or replace function public.patisgest_antispam_notifications_patron()
returns trigger
language plpgsql
security definer
set search_path = ''
as $anti$
begin
  -- 1) Déduplication : une alerte non traitée pour la même cible < 12 h
  --    existe déjà — on ne rajoute pas un doublon que le patron devra
  --    traiter deux fois.
  if exists (
    select 1 from public.notifications_patron n
     where n.client_id = new.client_id
       and n.type = new.type
       and n.cible_type = new.cible_type
       and coalesce(n.cible_id, '') = coalesce(new.cible_id, '')
       and n.nom_produit = new.nom_produit
       and n.traite_statut = 'en_attente'
       and n.created_at > now() - interval '12 hours'
  ) then
    return null;
  end if;

  -- 2) Plafond dur : 20 notifications du même type par jour (heure
  --    d'Algérie). Au-delà c'est une boucle applicative, pas de l'info.
  if (select count(*) from public.notifications_patron n
       where n.client_id = new.client_id
         and n.type = new.type
         and (n.created_at at time zone 'Africa/Algiers')::date
             = (now() at time zone 'Africa/Algiers')::date) >= 20 then
    return null;
  end if;

  return new;
end;
$anti$;

revoke all on function public.patisgest_antispam_notifications_patron() from public, anon, authenticated;

drop trigger if exists a_notifications_patron_antispam on public.notifications_patron;
create trigger a_notifications_patron_antispam
  before insert on public.notifications_patron
  for each row execute function public.patisgest_antispam_notifications_patron();

-- ------------------------------------------------- compteur d'audit perdu
-- S19-F004 est DÉJÀ porté par la migration 87 (`journal_incidents`,
-- agrégat journalier + `patisgest_journaliser` v2). La 92 ne duplique PAS
-- le mécanisme : toute réémission ici écraserait le corps de 87.

-- ------------------------------------------ partitionnement annuel du journal
do $part$
declare
  v_partitionnee boolean;
  v_part record;
begin
  select exists (
    select 1
      from pg_partitioned_table pt
      join pg_class c on c.oid = pt.partrelid
      join pg_namespace n on n.oid = c.relnamespace
     where n.nspname = 'public' and c.relname = 'journal_audit'
  ) into v_partitionnee;

  if v_partitionnee then
    return; -- déjà partitionnée (rejeu) : rien à faire
  end if;

  -- 1) libérer les noms (table + index)
  alter table public.journal_audit rename to journal_audit_v1;
  alter index public.journal_audit_client_date_idx rename to journal_audit_v1_client_date_idx;
  alter index public.journal_audit_cible_idx rename to journal_audit_v1_cible_idx;
  alter index public.journal_audit_acteur_idx rename to journal_audit_v1_acteur_idx;

  -- 2) la table partitionnée (LIKE apporte defaults + NOT NULL, PAS la FK ni la PK)
  create table public.journal_audit (
    like public.journal_audit_v1 including defaults including constraints
  ) partition by range (cree_le);

  alter table public.journal_audit
    add constraint journal_audit_pk primary key (id, cree_le);
  alter table public.journal_audit
    add constraint journal_audit_client_fk foreign key (client_id) references public.clients (id);

  create index journal_audit_client_date_idx on public.journal_audit (client_id, cree_le desc);
  create index journal_audit_cible_idx on public.journal_audit (client_id, table_cible, ligne_id, cree_le desc);
  create index journal_audit_acteur_idx on public.journal_audit (client_id, acteur_id, cree_le desc);

  -- 3) partitions annuelles + défaut (les années hors bornes y atterrissent)
  create table journal_audit_2025 partition of public.journal_audit for values from ('2025-01-01') to ('2026-01-01');
  create table journal_audit_2026 partition of public.journal_audit for values from ('2026-01-01') to ('2027-01-01');
  create table journal_audit_2027 partition of public.journal_audit for values from ('2027-01-01') to ('2028-01-01');
  create table journal_audit_2028 partition of public.journal_audit for values from ('2028-01-01') to ('2029-01-01');
  create table journal_audit_2029 partition of public.journal_audit for values from ('2029-01-01') to ('2030-01-01');
  create table journal_audit_2030 partition of public.journal_audit for values from ('2030-01-01') to ('2031-01-01');
  create table journal_audit_2031 partition of public.journal_audit for values from ('2031-01-01') to ('2032-01-01');
  create table journal_audit_defaut partition of public.journal_audit default;

  -- Chaque partition est une table à part entière : interrogée DIRECTEMENT,
  -- elle n'applique PAS la RLS du parent. Sans ce durcissement, les droits par
  -- défaut (Supabase accorde tout à anon/authenticated sur les nouvelles
  -- tables) rendraient chaque partition lisible par anon en contournant la
  -- politique du parent.
  for v_part in
    select enfant.relname
      from pg_inherits i
      join pg_class enfant on enfant.oid = i.inhrelid
      join pg_class parent on parent.oid = i.inhparent
      join pg_namespace n on n.oid = parent.relnamespace
     where n.nspname = 'public' and parent.relname = 'journal_audit'
  loop
    execute format('revoke all on public.%I from public, anon, authenticated', v_part.relname);
    execute format('alter table public.%I enable row level security', v_part.relname);
  end loop;

  -- 4) reprise des données historiques, puis retrait de l'ancienne table
  insert into public.journal_audit select * from public.journal_audit_v1;
  drop table public.journal_audit_v1;

  -- 5) immuabilité, RLS et droits recréés à l'identique de 40
  drop trigger if exists journal_audit_immuable on public.journal_audit;
  create trigger journal_audit_immuable
    before update or delete on public.journal_audit
    for each row execute function public.patisgest_journal_audit_immuable();

  alter table public.journal_audit enable row level security;
  revoke all on public.journal_audit from public, anon, authenticated;
  grant select on public.journal_audit to authenticated;

  drop policy if exists journal_audit_lecture_proprietaire on public.journal_audit;
  create policy journal_audit_lecture_proprietaire on public.journal_audit
    for select to authenticated
    using (
      client_id = public.patisgest_mon_client()
      and public.patisgest_mon_role() = 'proprietaire'
    );

  comment on table public.journal_audit is
    'Journal d''audit NF-10 : qui, quoi, quand. Immuable, isolation par tenant, conservation 10 ans (RI-06). Partitionné par année (92) : les purges légales futures se font par DETACH/DROP de partition.';
end
$part$;

insert into public.app_schema_version(id,version,applique_le) values(1,92,now())
on conflict(id) do update set version=greatest(public.app_schema_version.version,excluded.version),applique_le=now();
