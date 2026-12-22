-- ===========================================================================
-- 80-phase3-m8-m9-m11-m14-m15-unification.sql
-- Phase 3 : Unification & durcissement M8 (Cake Design -> Labo),
--           M9 (Capacité journalière vitrine), M11 (SIG mensuel SQL).
-- Migration 100 % idempotente. Conserve intégralement les acquis v78 & v79.
-- ===========================================================================

begin;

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

commit;
