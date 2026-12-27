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
