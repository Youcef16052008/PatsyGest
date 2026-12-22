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
begin;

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

commit;
