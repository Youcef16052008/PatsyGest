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
begin;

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

commit;
