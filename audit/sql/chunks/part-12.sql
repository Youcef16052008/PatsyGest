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

-- ===== 85-ticket2-antivol-fefo-security.sql =====
-- Migration 85 — ticket 2 : anti-vol sorties_tiroir, FEFO created_at,
-- autorisation sites des transferts et security_barrier sur les vues.
do $schema_guard$
declare v integer;
begin
  select version into v from public.app_schema_version where id = 1;
  if v is null or v < 84 then
    raise exception 'Migration 85 refusee : schema 84 requis, schema courant %', coalesce(v, -1);
  end if;
end
$schema_guard$;

-- F-002 : les sorties tiroir ne peuvent plus etre modifiees/supprimees par un vendeur.
drop policy if exists sorties_tiroir_update_shop on public.sorties_tiroir;
drop policy if exists sorties_tiroir_update_owner_only on public.sorties_tiroir;
create policy sorties_tiroir_update_owner_only on public.sorties_tiroir
  for update
  using (
    client_id = public.patisgest_mon_client()
    and public.patisgest_mon_role() = 'proprietaire'
  )
  with check (
    client_id = public.patisgest_mon_client()
    and public.patisgest_mon_role() = 'proprietaire'
  );

drop policy if exists sorties_tiroir_delete_shop on public.sorties_tiroir;
drop policy if exists sorties_tiroir_delete_owner_only on public.sorties_tiroir;
create policy sorties_tiroir_delete_owner_only on public.sorties_tiroir
  for delete
  using (
    client_id = public.patisgest_mon_client()
    and public.patisgest_mon_role() = 'proprietaire'
  );

-- Le trigger refuse explicitement UPDATE/DELETE non-proprietaire (42501).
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

  if tg_op in ('UPDATE', 'DELETE') and v_role is distinct from 'proprietaire' then
    raise exception 'Modification ou suppression des sorties tiroir réservée au propriétaire.' using errcode = '42501';
  end if;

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
$fn$;revoke all on function public.patisgest_guard_sorties_tiroir() from public, anon, authenticated;

-- F-012 : FEFO déterministe — created_at avant id en cas d'égalité date_reception.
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
       order by l.congele asc, l.dlc asc nulls last, l.date_reception asc, l.created_at asc, l.id asc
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
create or replace function public.demarrer_of(p_of_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_auth uuid := auth.uid();
  v_client uuid;
  v_role text;
  v_of record;
  b jsonb;
  v_article uuid;
  v_code text;
  v_remaining numeric;
  v_take numeric;
  v_lot record;
  v_consommations jsonb := '[]'::jsonb;
  v_manquants jsonb := '[]'::jsonb;
begin
  if v_auth is null then raise exception 'Non authentifie.'; end if;
  if p_of_id is null then raise exception 'OF obligatoire.'; end if;

  select u.client_id, u.role::text into v_client, v_role
    from public.utilisateurs u where u.auth_user_id = v_auth limit 1;
  if v_client is null then raise exception 'Compte introuvable.'; end if;
  if v_role not in ('proprietaire', 'labo') then raise exception 'Role non autorise.'; end if;

  select o.* into v_of from public.ordres_fabrication o where o.id = p_of_id for update;
  if not found then raise exception 'OF introuvable.'; end if;
  if v_of.client_id <> v_client then raise exception 'OF hors perimetre.'; end if;
  if v_of.statut <> 'planifie' then raise exception 'OF non planifie.'; end if;
  if v_of.besoins is null or jsonb_typeof(v_of.besoins) <> 'array'
     or jsonb_array_length(v_of.besoins) = 0 then
    raise exception 'OF sans besoins.';
  end if;

  for b in select value from jsonb_array_elements(v_of.besoins) loop
    begin
      v_article := (b->>'articleId')::uuid;
    exception when invalid_text_representation then
      raise exception 'Article ingredient invalide.';
    end;
    if v_article is null then raise exception 'Article ingredient manquant.'; end if;
    select a.id, a.code into v_article, v_code from public.articles a
     where a.id = v_article and a.client_id = v_client limit 1;
    if not found then raise exception 'Article ingredient introuvable.'; end if;

    v_remaining := (b->>'qty')::numeric;
    if v_remaining is null or v_remaining <= 0 then raise exception 'Besoin invalide.'; end if;

    -- FEFO éligible : exclut les lots bloqués ET les lots dont la DLC est dépassée.
    for v_lot in
      select l.id, l.numero, l.qte_rest, l.pu
        from public.lots l
       where l.client_id = v_client
         and l.article_id = v_article
         and l.site_id = v_of.site_id
         and not l.bloque
         and l.qte_rest > 0
         and (l.dlc is null or l.dlc >= current_date)
       order by l.congele asc, l.dlc asc nulls last, l.date_reception asc, l.created_at asc, l.id asc
         for update
    loop
      exit when v_remaining <= 0;
      v_take := least(v_lot.qte_rest, v_remaining);
      update public.lots l set qte_rest = l.qte_rest - v_take where l.id = v_lot.id;
      v_remaining := round(v_remaining - v_take, 4);
      v_consommations := v_consommations || jsonb_build_object(
        'articleId', v_article,
        'code', v_code,
        'lotId', v_lot.id,
        'numero', v_lot.numero,
        'qty', v_take,
        'pu', coalesce(v_lot.pu, 0),
        'puEstime', coalesce(v_lot.pu, 0) <= 0
      );
      insert into public.mouvements (client_id, article_id, lot_id, site_id, type, qte, pu, ref, motif)
      values (v_client, v_article, v_lot.id, v_of.site_id, 'production', -v_take, coalesce(v_lot.pu, 0), v_of.numero, 'Production');
    end loop;

    if v_remaining > 0 then
      v_manquants := v_manquants || jsonb_build_object('articleId', v_article, 'code', v_code, 'qty', v_remaining);
      insert into public.mouvements (client_id, article_id, lot_id, site_id, type, qte, pu, ref, motif)
      values (v_client, v_article, null, v_of.site_id, 'production', -v_remaining, 0, v_of.numero, 'Production sans stock');
    end if;
  end loop;

  update public.ordres_fabrication o
     set statut = 'encours',
         date_lancement = coalesce(o.date_lancement, current_date),
         consommations = v_consommations,
         manquants = v_manquants
   where o.id = p_of_id;

  return jsonb_build_object(
    'of_id', p_of_id,
    'numero', v_of.numero,
    'consommations', jsonb_array_length(v_consommations),
    'manquants', jsonb_array_length(v_manquants)
  );
end;
$$;
create or replace function public.importer_z(
  p_date date,
  p_site_id uuid,
  p_caisse text,
  p_numero_z text,
  p_csv text,
  p_confirm boolean default false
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
  v_caisse text := trim(coalesce(p_caisse, ''));
  v_numero text := trim(coalesce(p_numero_z, ''));
  v_rows text[];
  v_row text;
  v_parts text[];
  v_idx int := 0;
  v_code text;
  v_qty numeric;
  v_pu numeric;
  v_cnt int;
  v_article record;
  v_line_ht numeric;
  v_line_ttc numeric;
  v_total_ht numeric := 0;
  v_total_ttc numeric := 0;
  v_lines jsonb := '[]'::jsonb;
  v_z_id uuid;
  v_similar int;
  v_ticket text;
  v_numero_vente text;
  v_sale_id uuid;
  v_remaining numeric;
  v_take numeric;
  v_consumed jsonb;
  v_line_missing numeric;
  v_missing_total numeric := 0;
  v_lignes_out jsonb := '[]'::jsonb;
  v_manquants jsonb := '[]'::jsonb;
  r record;
begin
  if v_auth is null then raise exception 'Non authentifie.'; end if;
  select u.client_id, u.role::text into v_client, v_role
    from public.utilisateurs u where u.auth_user_id = v_auth limit 1;
  if v_client is null then raise exception 'Compte introuvable.'; end if;
  if v_role not in ('proprietaire', 'labo', 'vendeur') then raise exception 'Role non autorise.'; end if;
  if p_date is null or p_date > current_date then raise exception 'Date Z invalide.'; end if;
  if p_site_id is null then raise exception 'Site obligatoire.'; end if;
  select s.client_id into v_site_client from public.sites s where s.id = p_site_id;
  if v_site_client is distinct from v_client then raise exception 'Site introuvable ou hors perimetre.'; end if;
  if length(v_caisse) < 1 or length(v_caisse) > 80 or length(v_numero) < 1 or length(v_numero) > 80 then
    raise exception 'Caisse et numero Z obligatoires (80 caracteres max).';
  end if;
  if p_csv is null or length(trim(p_csv)) < 1 or length(p_csv) > 50000 then
    raise exception 'Contenu Z invalide.';
  end if;

  v_rows := regexp_split_to_array(trim(p_csv), E'\\r?\\n');
  foreach v_row in array v_rows loop
    v_row := trim(v_row);
    if v_row = '' then continue; end if;
    v_idx := v_idx + 1;
    if v_idx > 100 then raise exception 'Trop de lignes (100 maximum).'; end if;
    v_parts := regexp_split_to_array(v_row, ';');
    if coalesce(array_length(v_parts, 1), 0) <> 3 then
      raise exception '%', 'Ligne ' || v_idx || ' invalide : utilisez code;quantite;prix HT (sans en-tete).';
    end if;
    v_code := trim(v_parts[1]);
    if v_code = '' or v_code !~ '^[0-9A-Za-z._-]+$' then
      raise exception '%', 'Ligne ' || v_idx || ' invalide : code produit.';
    end if;
    if v_parts[2] !~ '^[0-9]+([.,][0-9]{1,4})?$' or v_parts[3] !~ '^[0-9]+([.,][0-9]{1,2})?$' then
      raise exception '%', 'Ligne ' || v_idx || ' invalide : utilisez code;quantite;prix HT (sans en-tete).';
    end if;
    v_qty := replace(v_parts[2], ',', '.')::numeric;
    v_pu := replace(v_parts[3], ',', '.')::numeric;
    if v_qty is null or v_qty <= 0 or v_qty > 1000000 or v_pu is null or v_pu < 0 or v_pu > 1000000000 then
      raise exception '%', 'Quantite ou prix invalide a la ligne ' || v_idx || '.';
    end if;

    select count(*) into v_cnt from public.articles a
     where a.client_id = v_client and upper(a.code) = upper(v_code) and a.niveau = 'produit';
    if v_cnt = 0 then
      raise exception '%', 'Code produit inconnu a la ligne ' || v_idx || ' : ' || v_code || '. Aucun import n''a ete effectue.';
    end if;
    if v_cnt > 1 then
      raise exception '%', 'Code produit ambigu a la ligne ' || v_idx || ' : ' || v_code || '.';
    end if;
    select a.id, a.code, a.tva into v_article from public.articles a
     where a.client_id = v_client and upper(a.code) = upper(v_code) and a.niveau = 'produit';
    if v_article.tva is null or v_article.tva < 0 or v_article.tva > 100 then
      raise exception '%', 'TVA invalide pour ' || v_article.code || '.';
    end if;

    v_line_ht := round(v_qty * v_pu, 2);
    v_line_ttc := round(v_qty * v_pu * (1 + v_article.tva / 100), 2);
    v_total_ht := v_total_ht + v_line_ht;
    v_total_ttc := v_total_ttc + v_line_ttc;
    v_lines := v_lines || jsonb_build_object(
      'articleId', v_article.id, 'code', v_article.code, 'qty', v_qty, 'pu', v_pu,
      'tva', v_article.tva, 'totalHT', v_line_ht, 'totalTTC', v_line_ttc);
  end loop;
  if v_idx < 1 then raise exception 'Ajoutez entre 1 et 100 lignes.'; end if;

  begin
    insert into public.z_imports (client_id, site_id, date_z, caisse, numero_z, lignes, total_ht, total_ttc, imported_by)
    values (v_client, p_site_id, p_date, v_caisse, v_numero, v_lines, v_total_ht, v_total_ttc, v_auth)
    returning id into v_z_id;
  exception when unique_violation then
    select z.id into v_z_id from public.z_imports z
     where z.client_id = v_client and z.date_z = p_date and z.site_id = p_site_id
       and z.caisse = v_caisse and z.numero_z = v_numero;
    return jsonb_build_object('z_import_id', v_z_id, 'sale_id', null, 'duplicate', true,
      'lines', jsonb_array_length(v_lines), 'totalHT', v_total_ht, 'totalTTC', v_total_ttc, 'missing', 0);
  end;

  select count(*) into v_similar from public.z_imports z
   where z.client_id = v_client and z.date_z = p_date and z.site_id = p_site_id
     and z.id <> v_z_id and abs(z.total_ht - v_total_ht) < 0.005;
  if v_similar > 0 and not coalesce(p_confirm, false) then
    raise exception 'Un autre Z du meme jour a le meme total HT. Verifiez et confirmez cet import distinct.';
  end if;

  v_ticket := 'Z-' || v_numero || '-' || to_char(p_date, 'YYMMDD') || '-' || substr(md5(v_caisse), 1, 4);
  v_numero_vente := 'Z-' || to_char(current_timestamp, 'YYMMDDHH24MISS') || '-' || substr(md5(v_auth::text || clock_timestamp()::text), 1, 6);
  insert into public.ventes (client_id, site_id, numero, ticket, date_vente, source, lignes, manquants, total_ht, total_ttc)
  values (v_client, p_site_id, v_numero_vente, v_ticket, p_date, 'z-import', '[]'::jsonb, '[]'::jsonb, 0, 0)
  returning id into v_sale_id;

  for i in 0 .. jsonb_array_length(v_lines) - 1 loop
    v_remaining := (v_lines->i->>'qty')::numeric;
    v_consumed := '[]'::jsonb;
    v_line_missing := 0;
    for r in
      select l.id, l.qte_rest, l.numero from public.lots l
       where l.client_id = v_client
         and l.article_id = (v_lines->i->>'articleId')::uuid
         and l.site_id = p_site_id
         and not l.bloque
         and l.qte_rest > 0
         and (l.dlc is null or l.dlc >= p_date)
       order by l.congele asc, l.dlc asc nulls last, l.date_reception asc, l.created_at asc, l.id asc
         for update
    loop
      exit when v_remaining <= 0;
      v_take := least(r.qte_rest, v_remaining);
      update public.lots l set qte_rest = l.qte_rest - v_take where l.id = r.id;
      v_remaining := round(v_remaining - v_take, 4);
      v_consumed := v_consumed || jsonb_build_object('lotId', r.id, 'numero', r.numero, 'qty', v_take);
      insert into public.mouvements (client_id, article_id, lot_id, site_id, type, qte, pu, ref, motif)
      values (v_client, (v_lines->i->>'articleId')::uuid, r.id, p_site_id, 'vente', -v_take,
              (v_lines->i->>'pu')::numeric, v_ticket, 'Vente Z');
    end loop;
    if v_remaining > 0 then
      v_line_missing := v_remaining;
      insert into public.mouvements (client_id, article_id, lot_id, site_id, type, qte, pu, ref, motif)
      values (v_client, (v_lines->i->>'articleId')::uuid, null, p_site_id, 'vente', -v_remaining,
              (v_lines->i->>'pu')::numeric, v_ticket, 'Vente Z sans stock');
      v_manquants := v_manquants || jsonb_build_object('articleId', (v_lines->i->>'articleId')::uuid, 'qty', v_remaining);
      v_missing_total := v_missing_total + v_remaining;
    end if;
    v_lignes_out := v_lignes_out || ((v_lines->i) || jsonb_build_object('lots', v_consumed, 'missing', v_line_missing));
  end loop;

  update public.ventes v
     set lignes = v_lignes_out, manquants = v_manquants,
         total_ht = v_total_ht, total_ttc = v_total_ttc
   where v.id = v_sale_id;
  update public.z_imports z set vente_id = v_sale_id where z.id = v_z_id;

  return jsonb_build_object(
    'z_import_id', v_z_id, 'sale_id', v_sale_id, 'duplicate', false,
    'lines', jsonb_array_length(v_lines), 'totalHT', v_total_ht,
    'totalTTC', v_total_ttc, 'missing', v_missing_total);
end;
$$;
CREATE OR REPLACE FUNCTION public.transferer_article(p_article_id uuid, p_from_site_id uuid, p_to_site_id uuid, p_qte numeric, p_motif text, p_responsable text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_auth uuid := auth.uid();
  v_client uuid;
  v_role text;
  v_article_client uuid;
  v_from_client uuid;
  v_to_client uuid;
  v_available numeric;
  v_expired numeric;
  v_remaining numeric;
  v_take numeric;
  v_transfert_id uuid;
  v_ref text;
  v_lignes jsonb := '[]'::jsonb;
  v_lot record;
  v_dest_id uuid;
  v_motif text := nullif(trim(coalesce(p_motif, '')), '');
  v_resp text := nullif(trim(coalesce(p_responsable, '')), '');
begin perform public.patisgest_exiger_modules(string_to_array('transferts', '|'));
  if v_auth is null then raise exception 'Non authentifie.'; end if;
  if p_article_id is null or p_from_site_id is null or p_to_site_id is null then
    raise exception 'Article et sites obligatoires.';
  end if;
  if p_from_site_id = p_to_site_id then
    raise exception 'Sites de depart et d arrivee distincts requis.';
  end if;
  if p_qte is null or p_qte <= 0 or p_qte > 100000000 then
    raise exception 'Quantite invalide.';
  end if;
  if v_motif is not null and length(v_motif) > 120 then
    raise exception 'Motif trop long (120 caractères maximum).';
  end if;
  if v_resp is not null and length(v_resp) > 80 then
    raise exception 'Responsable trop long (80 caractères maximum).';
  end if;

  select u.client_id, u.role::text into v_client, v_role
    from public.utilisateurs u where u.auth_user_id = v_auth limit 1;
  if v_client is null then raise exception 'Compte introuvable.'; end if;
  if v_role not in ('proprietaire', 'labo') then
    raise exception 'Role non autorise a transférer.';
  end if;

  select a.client_id into v_article_client from public.articles a where a.id = p_article_id;
  if v_article_client is distinct from v_client then raise exception 'Article introuvable ou hors perimetre.'; end if;
  select s.client_id into v_from_client from public.sites s where s.id = p_from_site_id;
  if v_from_client is distinct from v_client then raise exception 'Site de depart introuvable ou hors perimetre.'; end if;
  select s.client_id into v_to_client from public.sites s where s.id = p_to_site_id;
  if v_to_client is distinct from v_client then raise exception 'Site d arrivee introuvable ou hors perimetre.'; end if;

  if not public.patisgest_site_autorise(p_from_site_id) then
    raise exception 'Site de depart non autorise.' using errcode = '42501';
  end if;
  if not public.patisgest_site_autorise(p_to_site_id) then
    raise exception 'Site d arrivee non autorise.' using errcode = '42501';
  end if;

  -- Stock éligible au départ : ni lot bloqué, ni lot périmé.
  select
    coalesce(sum(l.qte_rest) filter (where l.dlc is null or l.dlc >= (now() at time zone 'Africa/Algiers')::date), 0),
    coalesce(sum(l.qte_rest) filter (where l.dlc is not null and l.dlc < (now() at time zone 'Africa/Algiers')::date), 0)
    into v_available, v_expired
    from public.lots l
   where l.client_id = v_client
     and l.article_id = p_article_id
     and l.site_id = p_from_site_id
     and not l.bloque
     and l.qte_rest > 0;

  if p_qte > v_available then
    raise exception '%',
      'Stock eligible insuffisant pour ce transfert (disponible : ' || v_available
      || case when v_expired > 0 then ', dont ' || v_expired || ' exclu(s) pour DLC depassee' else '' end || ').';
  end if;

  v_remaining := round(p_qte, 4);
  v_ref := 'TR-' || upper(substr(md5(gen_random_uuid()::text), 1, 8));

  for v_lot in
    select l.id, l.numero, l.qte_rest, l.pu, l.dlc, l.congele, l.date_reception, l.fournisseur_id
      from public.lots l
     where l.client_id = v_client
       and l.article_id = p_article_id
       and l.site_id = p_from_site_id
       and not l.bloque
       and l.qte_rest > 0
       and (l.dlc is null or l.dlc >= (now() at time zone 'Africa/Algiers')::date)
     order by l.congele asc, l.dlc asc nulls last, l.date_reception asc, l.created_at asc, l.id asc
       for update
  loop
    exit when v_remaining <= 0;
    v_take := least(v_lot.qte_rest, v_remaining);
    update public.lots l set qte_rest = l.qte_rest - v_take where l.id = v_lot.id;
    v_remaining := round(v_remaining - v_take, 4);

    -- Migration 59 (S08-F001) : le miroir est marque explicitement. L'unicite
    -- des receptions ne depend plus du prefixe de la reference fournisseur.
    insert into public.lots
      (client_id, article_id, site_id, fournisseur_id, numero, qte_init, qte_rest, pu, dlc, date_reception, ref, congele, bloque, miroir_transfert)
    values
      (v_client, p_article_id, p_to_site_id, v_lot.fournisseur_id, v_lot.numero, v_take, v_take,
       v_lot.pu, v_lot.dlc, v_lot.date_reception, v_ref, v_lot.congele, false, true)
    returning id into v_dest_id;

    insert into public.mouvements (client_id, article_id, lot_id, site_id, type, qte, pu, ref, motif)
    values (v_client, p_article_id, v_lot.id, p_from_site_id, 'transfert', -v_take, v_lot.pu, v_ref,
            coalesce('Transfert · ' || v_resp, 'Transfert'));
    insert into public.mouvements (client_id, article_id, lot_id, site_id, type, qte, pu, ref, motif)
    values (v_client, p_article_id, v_dest_id, p_to_site_id, 'transfert', v_take, v_lot.pu, v_ref,
            coalesce('Transfert · ' || v_resp, 'Transfert'));

    v_lignes := v_lignes || jsonb_build_object(
      'articleId', p_article_id,
      'fromLotId', v_lot.id,
      'toLotId', v_dest_id,
      'numero', v_lot.numero,
      'dlc', v_lot.dlc,
      'qty', v_take
    );
  end loop;

  if v_remaining > 0 then
    raise exception 'Stock eligible insuffisant pour ce transfert.';
  end if;

  insert into public.transferts
    (client_id, date_transfert, from_site_id, to_site_id, ref, responsable, motif, lignes)
  values
    (v_client, (now() at time zone 'Africa/Algiers')::date, p_from_site_id, p_to_site_id, v_ref, v_resp, v_motif, v_lignes)
  returning id into v_transfert_id;

  return jsonb_build_object(
    'transfert_id', v_transfert_id,
    'ref', v_ref,
    'responsable', v_resp,
    'lots', jsonb_array_length(v_lignes),
    'qte', p_qte
  );
end;
$function$;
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

  if not public.patisgest_site_autorise(p_from_site_id) then
    raise exception 'Site de depart non autorise.' using errcode = '42501';
  end if;
  if not public.patisgest_site_autorise(p_to_site_id) then
    raise exception 'Site d arrivee non autorise.' using errcode = '42501';
  end if;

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
     order by l.congele asc, l.dlc asc nulls last, l.date_reception asc, l.created_at asc, l.id asc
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
       order by l.congele asc, l.dlc asc nulls last, l.date_reception asc, l.created_at asc, l.id asc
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
-- F-019 : barrière de sécurité sur les vues de lecture.
alter view public.recettes_libres_visibles set (security_barrier = true);
alter view public.vitrine_catalogue set (security_barrier = true);

update public.app_schema_version set version = 85 where id = 1;
