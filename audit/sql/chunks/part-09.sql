
-- ---------------------------------------------------------------------------
-- 5. LOT A — evoluer_cake : 30 % sur TTC, mode_paiement & site_id persistés,
--    déduction auto du lot OF au statut 'livre', annulation contrôlée avec OF
-- ---------------------------------------------------------------------------
create or replace function public.patisgest_evoluer_cake_detail(
  p_id uuid,
  p_transition text,
  p_montant numeric default null,
  p_mode_paiement text default 'especes',
  p_site_id uuid default null,
  p_frais_livraison_da numeric default null,
  p_caution_presentoir_da numeric default null,
  p_annulation_acompte_mode text default 'conserve'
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
  v_today date := (now() at time zone 'Africa/Algiers')::date;
  c record;
  v_paid numeric;
  v_new text;
  v_type text;
  v_montant numeric := nullif(p_montant, 0);
  v_mode text := lower(btrim(coalesce(p_mode_paiement, 'especes')));
  v_pay_site_id uuid;
  v_frais numeric;
  v_caution numeric;
  v_req numeric;
  v_ttc numeric;
  v_version record;
  v_of record;
  v_of_id uuid;
  v_numero text;
  v_besoins jsonb;
  v_cancel_mode text := lower(btrim(coalesce(p_annulation_acompte_mode, 'conserve')));
  v_lots_deduits jsonb := '[]'::jsonb;
  v_lot_item jsonb;
  v_lot_rec record;
  v_need numeric;
  v_take numeric;
  v_new_paid numeric;
begin
  if v_auth is null then raise exception 'Non authentifie.'; end if;
  select u.client_id, u.role::text, u.email into v_client, v_role, v_email
    from public.utilisateurs u where u.auth_user_id = v_auth limit 1;
  if v_client is null then raise exception 'Compte introuvable.'; end if;
  if v_role not in ('proprietaire', 'labo', 'vendeur') then raise exception 'Role non autorise.'; end if;
  if p_transition is null or p_transition not in ('payer', 'confirme', 'produit', 'livre', 'annule') then
    raise exception 'Transition invalide.';
  end if;

  -- Normalisation du mode de paiement (DZ)
  if v_mode in ('espèces', 'espece', 'cash', 'liquide', '') then
    v_mode := 'especes';
  elsif v_mode in ('baridimob', 'baridi_mob', 'ccp') then
    v_mode := 'mobile';
  elsif v_mode in ('cb', 'cib', 'edahabia', 'tpe') then
    v_mode := 'carte';
  elsif v_mode in ('cheque', 'virement') then
    v_mode := 'cheque_virement';
  end if;
  if v_mode not in ('especes', 'carte', 'mobile', 'cheque_virement') then
    raise exception 'Mode de paiement invalide (%).', v_mode;
  end if;

  if v_cancel_mode = '' then v_cancel_mode := 'conserve'; end if;
  if v_cancel_mode not in ('conserve', 'rembourse') then
    raise exception 'Choix d''acompte invalide (conserve ou rembourse).';
  end if;

  select k.* into c from public.cakes k where k.id = p_id for update;
  if not found then raise exception 'Devis introuvable.'; end if;
  if c.client_id <> v_client then raise exception 'Devis hors perimetre.'; end if;

  v_frais := coalesce(round(p_frais_livraison_da, 2), coalesce(c.frais_livraison_da, 0));
  v_caution := coalesce(round(p_caution_presentoir_da, 2), coalesce(c.caution_presentoir_da, 0));
  if v_frais < 0 or v_frais > 10000000 then raise exception 'Frais de livraison invalides.'; end if;
  if v_caution < 0 or v_caution > 10000000 then raise exception 'Caution presentoir invalide.'; end if;

  if p_site_id is not null then
    if not exists (select 1 from public.sites s where s.id = p_site_id and s.client_id = v_client) then
      raise exception 'Site hors perimetre.';
    end if;
    v_pay_site_id := p_site_id;
  else
    v_pay_site_id := c.site_id;
  end if;

  v_paid := coalesce(c.acompte, 0);
  v_ttc := round(c.prix_ht * (1 + coalesce(c.tva_pct, 0) / 100), 2) + v_frais;
  v_new_paid := v_paid;

  if p_transition = 'payer' then
    if c.statut not in ('devis', 'acompte', 'confirme', 'produit') then
      raise exception 'Paiement impossible depuis le statut %.', c.statut;
    end if;
    if v_montant is null or v_montant <= 0 or v_montant > (v_ttc - v_paid) or v_montant <> round(v_montant, 2) then
      raise exception 'Montant de paiement invalide.';
    end if;
    v_type := case when c.statut in ('devis', 'acompte') then 'acompte' else 'solde' end;
    v_new_paid := round(v_paid + v_montant, 2);
    update public.cakes k
       set acompte = v_new_paid,
           frais_livraison_da = v_frais,
           caution_presentoir_da = v_caution,
           site_id = coalesce(k.site_id, v_pay_site_id),
           paiements = coalesce(k.paiements, '[]'::jsonb) || jsonb_build_object(
             'at', now(),
             'date_dz', v_today::text,
             'type', v_type,
             'montant', v_montant,
             'mode', v_mode,
             'site_id', v_pay_site_id::text,
             'by', v_auth
           ),
           statut = case when k.statut = 'devis' then 'acompte' else k.statut end
     where k.id = p_id;
    v_new := case when c.statut = 'devis' then 'acompte' else c.statut end;

  elsif p_transition = 'confirme' then
    if c.statut in ('confirme', 'produit', 'livre') and c.of_id is not null then
      return jsonb_build_object(
        'statut', c.statut,
        'paid', v_paid,
        'balance', round(v_ttc - v_paid, 2),
        'of_id', c.of_id,
        'duplicate', true
      );
    end if;
    if c.statut <> 'acompte' then
      raise exception 'Confirmation possible uniquement depuis l''acompte (statut actuel : %).', c.statut;
    end if;
    -- ML-17 : seuil 30 % calculé strictement sur le TTC (et non le HT)
    v_req := round(v_ttc * 0.30, 2);
    if v_paid < v_req then
      raise exception 'Acompte insuffisant : au moins % DA TTC requis (30 %%).', v_req;
    end if;
    if c.version_id is null or c.site_id is null or c.qte_fabrication is null then
      raise exception 'Choisissez une recette, un site et une quantite avant confirmation.';
    end if;
    if not exists (select 1 from public.sites where id = c.site_id and client_id = v_client) then
      raise exception 'Site invalide.';
    end if;
    select rv.id, rv.version, rv.famille_id, rv.rendement_qte, rv.ingredients, rf.nom, rf.produit_id
      into v_version
      from public.recette_versions rv
      join public.recette_familles rf on rf.id = rv.famille_id and rf.client_id = v_client
     where rv.id = c.version_id and rv.client_id = v_client;
    if not found or v_version.produit_id is null or coalesce(v_version.rendement_qte, 0) <= 0 then
      raise exception 'Version de recette invalide.';
    end if;
    v_besoins := public.patisgest_besoins_de_version(v_client, c.version_id, c.qte_fabrication / v_version.rendement_qte, 0);
    v_numero := 'OF-' || upper(substr(md5(gen_random_uuid()::text), 1, 8));
    insert into public.ordres_fabrication (
      client_id, famille_id, version_id, site_id, numero, qte_prevue, date_prevue, statut, snapshot, besoins, client_ref
    ) values (
      v_client, v_version.famille_id, c.version_id, c.site_id, v_numero, c.qte_fabrication, c.date_event, 'planifie',
      jsonb_build_object(
        'recette', v_version.nom,
        'version', v_version.version,
        'produitId', v_version.produit_id,
        'scale', c.qte_fabrication / v_version.rendement_qte,
        'devis', c.numero
      ),
      v_besoins, 'cake:' || c.id::text
    ) returning id into v_of_id;
    update public.cakes k
       set statut = 'confirme',
           of_id = v_of_id,
           frais_livraison_da = v_frais,
           caution_presentoir_da = v_caution
     where k.id = p_id;
    v_new := 'confirme';

  elsif p_transition = 'produit' then
    if c.statut <> 'confirme' then
      raise exception 'Production possible uniquement depuis confirme (statut actuel : %).', c.statut;
    end if;
    if c.of_id is not null and not exists (
      select 1 from public.ordres_fabrication o
       where o.id = c.of_id and o.client_id = v_client
         and o.statut = 'termine'
         and jsonb_array_length(o.lots_produits) > 0
    ) then
      raise exception 'Terminez l OF et creez le lot avant de marquer produit.';
    end if;
    update public.cakes k set statut = 'produit', kitchen_stage = 'ready' where k.id = p_id;
    v_new := 'produit';

  elsif p_transition = 'livre' then
    if c.statut <> 'produit' then
      raise exception 'Livraison possible uniquement depuis produit (statut actuel : %).', c.statut;
    end if;
    if v_paid < v_ttc then
      raise exception 'Le solde doit etre entierement enregistre avant livraison.';
    end if;

    -- ML-17 : déduction automatique du lot de produit fini issu de l'OF lié
    if c.of_id is not null then
      select o.* into v_of
        from public.ordres_fabrication o
       where o.id = c.of_id and o.client_id = v_client
       for update;

      if found then
        v_need := coalesce(c.qte_fabrication, v_of.qte_realisee, v_of.qte_prevue);
        for v_lot_item in
          select value from jsonb_array_elements(
            case when jsonb_typeof(v_of.lots_produits) = 'array' then v_of.lots_produits else '[]'::jsonb end
          )
        loop
          exit when v_need <= 0;
          if coalesce(v_lot_item->>'lotId', '') ~* '^[0-9a-f-]{36}$' then
            select l.* into v_lot_rec
              from public.lots l
             where l.id = (v_lot_item->>'lotId')::uuid
               and l.client_id = v_client
               and l.qte_rest > 0
             for update;
            if found then
              v_take := least(v_lot_rec.qte_rest, v_need);
              update public.lots
                 set qte_rest = round(qte_rest - v_take, 6)
               where id = v_lot_rec.id;
              insert into public.mouvements (
                client_id, article_id, lot_id, site_id, type, qte, pu, ref, motif, date_mvt
              ) values (
                v_client, v_lot_rec.article_id, v_lot_rec.id, v_lot_rec.site_id,
                'vente', -v_take, v_lot_rec.pu, c.numero,
                'Livraison commande gateau ' || c.numero, v_today
              );
              v_need := round(v_need - v_take, 6);
              v_lots_deduits := v_lots_deduits || jsonb_build_object(
                'lotId', v_lot_rec.id,
                'numero', v_lot_rec.numero,
                'qte', v_take
              );
            end if;
          end if;
        end loop;
      end if;
    end if;

    update public.cakes k set statut = 'livre' where k.id = p_id;
    v_new := 'livre';

  else -- annule (autorisé même avec OF lié + choix explicite sur l'acompte)
    if c.statut not in ('demande', 'devis', 'acompte', 'confirme', 'produit') then
      raise exception 'Annulation impossible depuis le statut %.', c.statut;
    end if;

    if c.of_id is not null then
      select o.* into v_of
        from public.ordres_fabrication o
       where o.id = c.of_id and o.client_id = v_client
       for update;
      if found then
        if v_of.statut = 'planifie' then
          update public.ordres_fabrication set statut = 'annule' where id = v_of.id;
        elsif v_of.statut in ('encours', 'partiel', 'termine') then
          -- Lots finis éventuels passés en perte tracée
          for v_lot_item in
            select value from jsonb_array_elements(
              case when jsonb_typeof(v_of.lots_produits) = 'array' then v_of.lots_produits else '[]'::jsonb end
            )
          loop
            if coalesce(v_lot_item->>'lotId', '') ~* '^[0-9a-f-]{36}$' then
              select l.* into v_lot_rec
                from public.lots l
               where l.id = (v_lot_item->>'lotId')::uuid
                 and l.client_id = v_client
                 and l.qte_rest > 0
               for update;
              if found then
                update public.lots set qte_rest = 0 where id = v_lot_rec.id;
                insert into public.mouvements (
                  client_id, article_id, lot_id, site_id, type, qte, pu, ref, motif, date_mvt
                ) values (
                  v_client, v_lot_rec.article_id, v_lot_rec.id, v_lot_rec.site_id,
                  'perte', -v_lot_rec.qte_rest, v_lot_rec.pu, c.numero,
                  'Perte annulation commande ' || c.numero, v_today
                );
              end if;
            end if;
          end loop;
          -- Si aucun lot fini créé mais matières consommées en cours, tracer la perte sur le produit
          if jsonb_array_length(coalesce(v_of.lots_produits, '[]'::jsonb)) = 0
             and coalesce(v_of.snapshot->>'produitId', '') ~* '^[0-9a-f-]{36}$' then
            insert into public.mouvements (
              client_id, article_id, lot_id, site_id, type, qte, pu, ref, motif, date_mvt
            ) values (
              v_client, (v_of.snapshot->>'produitId')::uuid, null, v_of.site_id,
              'perte', -coalesce(v_of.qte_prevue, 1), 0, c.numero,
              'Perte OF en cours suite annulation ' || c.numero, v_today
            );
          end if;
          update public.ordres_fabrication set statut = 'annule' where id = v_of.id;
        end if;
      end if;
    end if;

    if v_paid > 0 and v_cancel_mode = 'rembourse' then
      v_new_paid := 0;
      update public.cakes k
         set statut = 'annule',
             acompte = 0,
             paiements = coalesce(k.paiements, '[]'::jsonb) || jsonb_build_object(
               'at', now(),
               'date_dz', v_today::text,
               'type', 'remboursement_acompte',
               'montant', -v_paid,
               'mode', v_mode,
               'site_id', v_pay_site_id::text,
               'by', v_auth
             ),
             statut_note = 'Annulee — acompte rembourse (' || v_paid::text || ' DA, ' || v_mode || ').'
       where k.id = p_id;
    else
      update public.cakes k
         set statut = 'annule',
             statut_note = case
               when v_paid > 0 then 'Annulee — acompte conserve (' || v_paid::text || ' DA).'
               else 'Annulee.'
             end
       where k.id = p_id;
    end if;

    if to_regclass('public.journal_audit') is not null then
      insert into public.journal_audit (client_id, acteur_id, acteur_email, action, table_cible, ligne_id, details)
      values (
        v_client, v_auth, coalesce(v_email, 'inconnu'), 'ANNULER_CAKE', 'cakes', p_id,
        jsonb_build_object(
          'numero', c.numero,
          'ancien_statut', c.statut,
          'of_id', c.of_id,
          'acompte_avant', v_paid,
          'acompte_mode', v_cancel_mode,
          'mode_remboursement', case when v_cancel_mode = 'rembourse' then v_mode else null end
        )
      );
    end if;

    v_new := 'annule';
  end if;

  return jsonb_strip_nulls(jsonb_build_object(
    'statut', v_new,
    'paid', v_new_paid,
    'balance', greatest(0, round(v_ttc - v_new_paid, 2)),
    'of_id', coalesce(v_of_id, c.of_id),
    'mode_paiement', case when p_transition = 'payer' or (p_transition = 'annule' and v_cancel_mode = 'rembourse') then v_mode else null end,
    'site_id', v_pay_site_id,
    'frais_livraison_da', v_frais,
    'caution_presentoir_da', v_caution,
    'lots_deduits', case when p_transition = 'livre' then v_lots_deduits else null end,
    'acompte_mode', case when p_transition = 'annule' then v_cancel_mode else null end
  ));
end
$fn$;
revoke all on function public.patisgest_evoluer_cake_detail(uuid, text, numeric, text, uuid, numeric, numeric, text) from public, anon, authenticated;

-- Maintenir patisgest_evoluer_cake_interne(uuid,text,numeric) et evoluer_cake(uuid,text,numeric) rétrocompatibles
create or replace function public.patisgest_evoluer_cake_interne(
  p_id uuid,
  p_transition text,
  p_montant numeric
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $fn$
begin
  return public.patisgest_evoluer_cake_detail(p_id, p_transition, p_montant, 'especes', null, null, null, 'conserve');
end
$fn$;
revoke all on function public.patisgest_evoluer_cake_interne(uuid, text, numeric) from public, anon, authenticated;

create or replace function public.evoluer_cake(
  p_id uuid,
  p_transition text,
  p_montant numeric
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $fn$
declare
  v_role text := public.patisgest_mon_role();
  r jsonb;
begin
  if v_role = 'labo' and p_transition <> 'produit' then
    raise exception 'Transition reservee au comptoir.' using errcode = '42501';
  end if;
  if v_role = 'vendeur' and p_transition not in ('payer', 'confirme', 'livre') then
    raise exception 'Transition reservee au proprietaire.' using errcode = '42501';
  end if;
  r := public.patisgest_evoluer_cake_interne(p_id, p_transition, p_montant);
  if v_role = 'labo' then
    r := r - 'paid' - 'balance' - 'frais_livraison_da' - 'caution_presentoir_da';
  end if;
  return r;
end
$fn$;
revoke all on function public.evoluer_cake(uuid, text, numeric) from public, anon;
grant execute on function public.evoluer_cake(uuid, text, numeric) to authenticated, service_role;

-- RPC étendue avec mode_paiement, site_id, frais_livraison_da, caution_presentoir_da, annulation_acompte_mode
create or replace function public.evoluer_cake_detail(
  p_id uuid,
  p_transition text,
  p_montant numeric default null,
  p_mode_paiement text default 'especes',
  p_site_id uuid default null,
  p_frais_livraison_da numeric default null,
  p_caution_presentoir_da numeric default null,
  p_annulation_acompte_mode text default 'conserve'
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $fn$
declare
  v_role text := public.patisgest_mon_role();
  r jsonb;
begin
  if v_role = 'labo' and p_transition <> 'produit' then
    raise exception 'Transition reservee au comptoir.' using errcode = '42501';
  end if;
  if v_role = 'vendeur' and p_transition not in ('payer', 'confirme', 'livre') then
    raise exception 'Transition reservee au proprietaire.' using errcode = '42501';
  end if;
  r := public.patisgest_evoluer_cake_detail(
    p_id, p_transition, p_montant, p_mode_paiement, p_site_id,
    p_frais_livraison_da, p_caution_presentoir_da, p_annulation_acompte_mode
  );
  if v_role = 'labo' then
    r := r - 'paid' - 'balance' - 'frais_livraison_da' - 'caution_presentoir_da';
  end if;
  return r;
end
$fn$;
revoke all on function public.evoluer_cake_detail(uuid, text, numeric, text, uuid, numeric, numeric, text) from public, anon, authenticated;
grant execute on function public.evoluer_cake_detail(uuid, text, numeric, text, uuid, numeric, numeric, text) to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 6. LOT A — editer_cake : édition contrôlée après acompte (hors livre/annule) + audit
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
begin
  if public.patisgest_mon_role() <> 'proprietaire' then
    raise exception 'Creation reservee au proprietaire.' using errcode = '42501';
  end if;
  if v_auth is null then raise exception 'Non authentifie.'; end if;
  select u.client_id, u.role::text, u.email into v_client, v_role, v_email
    from public.utilisateurs u where u.auth_user_id = v_auth limit 1;
  if v_client is null then raise exception 'Compte introuvable.'; end if;
  if v_role <> 'proprietaire' then raise exception 'Creation reservee au proprietaire.' using errcode = '42501'; end if;
  if p_client_nom is null or length(trim(p_client_nom)) < 1 or length(trim(p_client_nom)) > 100 then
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

  v_new_ttc := round(p_prix_ht * (1 + p_tva_pct / 100), 2) + coalesce(c.frais_livraison_da, 0);
  if v_new_ttc < coalesce(c.acompte, 0) then
    raise exception 'Le nouveau total TTC (% DA) ne peut pas etre inferieur a l''acompte deja encaisse (% DA).', v_new_ttc, c.acompte;
  end if;

  update public.cakes k set
    client_nom = trim(p_client_nom),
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
    notes = nullif(trim(coalesce(p_notes, '')), '')
   where k.id = p_id;

  -- Si un OF planifié est lié et que la date change, synchroniser date_prevue
  if c.of_id is not null and p_date_event <> c.date_event then
    update public.ordres_fabrication
       set date_prevue = p_date_event
     where id = c.of_id and client_id = v_client and statut = 'planifie';
  end if;

  if to_regclass('public.journal_audit') is not null then
    insert into public.journal_audit (client_id, acteur_id, acteur_email, action, table_cible, ligne_id, details)
    values (
      v_client, v_auth, coalesce(v_email, 'inconnu'), 'EDITER_CAKE', 'cakes', p_id,
      jsonb_build_object(
        'numero', c.numero,
        'statut', c.statut,
        'avant', jsonb_build_object(
          'client_nom', c.client_nom,
          'date_event', c.date_event,
          'nb_parts', c.nb_parts,
          'prix_ht', c.prix_ht,
          'tva_pct', c.tva_pct,
          'notes', c.notes
        ),
        'apres', jsonb_build_object(
          'client_nom', trim(p_client_nom),
          'date_event', p_date_event,
          'nb_parts', p_nb_parts,
          'prix_ht', p_prix_ht,
          'tva_pct', p_tva_pct,
          'notes', nullif(trim(coalesce(p_notes, '')), '')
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
    'ttc', v_new_ttc
  );
end
$fn$;
revoke all on function public.editer_cake(uuid, text, text, date, int, numeric, numeric, text, jsonb) from public, anon;
grant execute on function public.editer_cake(uuid, text, text, date, int, numeric, numeric, text, jsonb) to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 7. LOT A — Vitrine : retourner explicitement code_suivi (conserve sécurité M59)
-- ---------------------------------------------------------------------------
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

  select count(*) into v_flux
    from public.cakes k
   where k.client_id = v_client
     and k.origine = 'vitrine'
     and k.created_at > now() - interval '1 hour';
  if v_flux >= 300 then
    raise exception 'Trop de demandes en peu de temps. Merci de réessayer plus tard ou d''appeler la boutique.';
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
-- 8. LOT A — Synthèse journalière canonique enrichie des encaissements gâteaux
--    (J1 = acompte seul, J5 = solde seul -> ZÉRO double comptage)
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

  -- ML-17 : encaissements & remboursements gâteaux filtrés par date exacte du mouvement
  -- (acompte à J1 compté UNIQUEMENT à J1, solde à J5 compté UNIQUEMENT à J5 -> zéro double comptage)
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

-- Propager les champs gâteaux dans valider_tiroir_jour et suite_cloture_avances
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
    'avances_salariales_da', public.avances_tiroir_jour(p_site_id, p_date),
    'source', case when v_role = 'vendeur' then 'vendeur_aveugle' else 'cloture_patron' end,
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

create or replace function public.suite_cloture_avances()
returns trigger
language plpgsql
security definer
set search_path = ''
as $fn$
declare
  v_fond numeric := 0;
  v_counted numeric := 0;
  v_syn jsonb;
  v_sorties_tiroir numeric := 0;
  v_manual_sorties numeric := 0;
  v_expected numeric := 0;
begin
  if new.caisse_bilan is null then return new; end if;
  if public.patisgest_en_restauration(new.client_id) then
    return new;
  end if;
  perform pg_advisory_xact_lock(
    hashtextextended(new.client_id::text || ':tiroir:' || new.site_id::text || ':' || new.date_cloture::text, 0)
  );

  v_fond := public.suite_num(coalesce(new.caisse_bilan->'fondInitial', new.caisse_bilan->'fond_ouverture', '0'));
  v_syn := public.patisgest_synthese_jour_caisse(new.client_id, new.site_id, new.date_cloture, v_fond, null);
  v_sorties_tiroir := (v_syn->>'sorties_tiroir_da')::numeric;
  v_manual_sorties := case
    when v_sorties_tiroir > 0 then 0::numeric
    else public.suite_num(coalesce(new.caisse_bilan->'sortiesEspeces', '0'::jsonb))
  end;
  v_expected := round((v_syn->>'especes_attendues')::numeric - v_manual_sorties, 2);

  new.caisse_bilan := new.caisse_bilan || jsonb_build_object(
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
    'avances_salariales_da', (v_syn->>'avances_salariales_da')::numeric,
    'sorties_tiroir_da', v_sorties_tiroir,
    'reglements_credits_especes_da', (v_syn->>'reglements_credits_especes_da')::numeric,
    'avoirs_especes_da', (v_syn->>'avoirs_especes_da')::numeric,
    'remboursements_especes_da', (v_syn->>'avoirs_especes_da')::numeric,
    'especes_attendues_hors_timbre_da', round((v_syn->>'especes_attendues_hors_timbre_da')::numeric - v_manual_sorties, 2),
    'attendu_tiroir_hors_timbre_da', round((v_syn->>'attendu_tiroir_hors_timbre_da')::numeric - v_manual_sorties, 2),
    'attendu_tiroir_da', round(v_fond + v_expected, 2)
  );

  if new.caisse_bilan ? 'especesComptees' then
    v_counted := public.suite_num(new.caisse_bilan->'especesComptees');
    new.caisse_bilan := new.caisse_bilan || jsonb_build_object(
      'fond_ouverture', v_fond,
      'sortiesEspeces', case when v_sorties_tiroir > 0 then v_sorties_tiroir else v_manual_sorties end,
      'especes_comptees', v_counted,
      'especes_attendues', v_expected,
      'ecart', round(v_counted - (v_fond + v_expected), 2)
    );
  end if;
  return new;
end
$fn$;
revoke all on function public.suite_cloture_avances() from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 9. LOT B — ML-06 : maj_prix_achat_matiere NE RÉÉCRIT PLUS les lots historiques !
--    + ML-04 : support fournisseur_id dans historique_prix
-- ---------------------------------------------------------------------------
drop function if exists public.maj_prix_achat_matiere(uuid, numeric);

create or replace function public.maj_prix_achat_matiere(
  p_article_id uuid,
  p_nouveau_pu numeric,
  p_fournisseur_id uuid default null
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
  v_pu numeric := round(coalesce(p_nouveau_pu, 0), 4);
  v_today date := (now() at time zone 'Africa/Algiers')::date;
  v_art record;
begin
  if v_auth is null then raise exception 'Non authentifie.' using errcode = '42501'; end if;
  select u.client_id, u.role::text into v_client, v_role
    from public.utilisateurs u where u.auth_user_id = v_auth limit 1;
  if v_client is null or v_role <> 'proprietaire' then
    raise exception 'Reserve au proprietaire.' using errcode = '42501';
  end if;
  if p_article_id is null or v_pu <= 0 or v_pu > 100000000 then
    raise exception 'Article ou prix d''achat invalide.' using errcode = 'P0001';
  end if;

  select a.id, a.nom, a.unite into v_art
    from public.articles a
   where a.id = p_article_id and a.client_id = v_client;
  if v_art.id is null then
    raise exception 'Article hors perimetre.' using errcode = '42501';
  end if;

  if p_fournisseur_id is not null and not exists (
    select 1 from public.fournisseurs f where f.id = p_fournisseur_id and f.client_id = v_client
  ) then
    raise exception 'Fournisseur hors perimetre.' using errcode = '42501';
  end if;

  -- ML-06 : on NE modifie JAMAIS lots.pu des lots déjà en stock (FEFO comptable préservé).
  -- On met à jour uniquement le prix de référence pour les réceptions futures et la mercuriale.
  update public.articles
     set dernier_pu_achat = v_pu
   where id = p_article_id and client_id = v_client;

  insert into public.historique_prix (client_id, article_id, fournisseur_id, date_prix, pu)
  values (v_client, p_article_id, p_fournisseur_id, v_today, v_pu);

  return jsonb_build_object(
    'article_id', p_article_id,
    'nom', v_art.nom,
    'unite', v_art.unite,
    'pu', v_pu,
    'fournisseur_id', p_fournisseur_id,
    'lots_mis_a_jour', 0,
    'lots_historiques_preserves', true
  );
end
$fn$;
revoke all on function public.maj_prix_achat_matiere(uuid, numeric, uuid) from public, anon, authenticated;
grant execute on function public.maj_prix_achat_matiere(uuid, numeric, uuid) to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 10. LOT B — ML-07 & ML-04 : receptionner_lot hérite du dernier pu > 0 pour le
--     rôle 'labo' (prix_a_valider = true, zéro fuite prix) et alimente historique_prix
-- ---------------------------------------------------------------------------
create or replace function public.receptionner_lot(
  p_article_id uuid,
  p_site_id uuid,
  p_numero text,
  p_qte numeric,
  p_pu numeric,
  p_dlc date default null,
  p_fournisseur_id uuid default null,
  p_ref text default null
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $fn$
declare
  v_auth uuid := auth.uid();
  v_client uuid;
  v_role text;
  v_lot uuid;
  v_numero text := trim(coalesce(p_numero, ''));
  v_today date := (now() at time zone 'Africa/Algiers')::date;
  v_qte numeric := round(coalesce(p_qte, 0), 6);
  v_effective_pu numeric := 0;
  v_prix_a_valider boolean := false;
begin
  if v_auth is null then raise exception 'Non authentifié.'; end if;
  select u.client_id, u.role::text into v_client, v_role
    from public.utilisateurs u where u.auth_user_id = v_auth limit 1;
  if v_client is null then raise exception 'Compte introuvable.'; end if;
  if v_role not in ('proprietaire', 'labo') then
    raise exception 'Role non autorise a receptionner.';
  end if;

  if p_article_id is null or p_site_id is null then
    raise exception 'Article et site sont obligatoires.';
  end if;
  if length(v_numero) < 1 or length(v_numero) > 80 then
    raise exception 'Numéro de lot invalide (1 à 80 caractères).';
  end if;
  if p_qte is null or v_qte <= 0 or v_qte > 100000000 then
    raise exception 'Quantité invalide.';
  end if;
  if p_pu is null or p_pu < 0 or p_pu > 100000000 then
    raise exception 'Prix unitaire invalide.';
  end if;
  if p_ref is not null and length(trim(p_ref)) > 80 then
    raise exception 'Référence trop longue.';
  end if;

  if not exists (select 1 from public.articles a where a.id = p_article_id and a.client_id = v_client) then
    raise exception 'Article introuvable ou hors perimetre.';
  end if;
  if not exists (select 1 from public.sites s where s.id = p_site_id and s.client_id = v_client) then
    raise exception 'Site introuvable ou hors perimetre.';
  end if;
  if p_fournisseur_id is not null and not exists (
    select 1 from public.fournisseurs f where f.id = p_fournisseur_id and f.client_id = v_client
  ) then
    raise exception 'Fournisseur introuvable ou hors perimetre.';
  end if;

  -- ML-07 : le rôle labo n'a jamais accès au prix d'achat ; côté serveur SECURITY DEFINER,
  -- on hérite automatiquement du dernier pu > 0 connu et on marque le lot prix_a_valider = true.
  if v_role = 'labo' then
    v_effective_pu := round(public.patisgest_dernier_pu_connu(v_client, p_article_id, p_fournisseur_id), 4);
    v_prix_a_valider := true;
  else
    v_effective_pu := round(p_pu, 4);
    v_prix_a_valider := false;
  end if;

  insert into public.lots (
    client_id, article_id, site_id, fournisseur_id, numero, qte_init, qte_rest,
    pu, prix_a_valider, dlc, date_reception, ref
  ) values (
    v_client, p_article_id, p_site_id, p_fournisseur_id, v_numero, v_qte, v_qte,
    v_effective_pu, v_prix_a_valider, p_dlc, v_today, nullif(trim(coalesce(p_ref, '')), '')
  )
  returning id into v_lot;

  insert into public.mouvements (client_id, article_id, lot_id, site_id, type, qte, pu, ref, motif, date_mvt)
  values (v_client, p_article_id, v_lot, p_site_id, 'reception', v_qte, v_effective_pu, v_numero, 'Réception', v_today);

  if v_role = 'proprietaire' and v_effective_pu > 0 then
    update public.articles
       set dernier_pu_achat = v_effective_pu
     where id = p_article_id and client_id = v_client;

    insert into public.historique_prix (client_id, article_id, fournisseur_id, date_prix, pu)
    values (v_client, p_article_id, p_fournisseur_id, v_today, v_effective_pu);
  end if;

  return v_lot;
end
$fn$;
revoke all on function public.receptionner_lot(uuid, uuid, text, numeric, numeric, date, uuid, text) from public, anon, authenticated;
grant execute on function public.receptionner_lot(uuid, uuid, text, numeric, numeric, date, uuid, text) to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 11. LOT B — auto_stocker_document : 6 décimales quantité + propagation fournisseur_id
-- ---------------------------------------------------------------------------
create or replace function public.auto_stocker_document(
  p_site_id uuid,
  p_lignes jsonb,
  p_fournisseur_id uuid default null,
  p_base_ref text default 'BL-AUTO',
  p_source text default 'OCR local',
  p_dlc date default null,
  p_operation_id uuid default null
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
  v_existing jsonb;
  v_base_ref text := left(coalesce(nullif(btrim(p_base_ref), ''), 'BL-AUTO'), 60);
  v_source text := left(coalesce(nullif(btrim(p_source), ''), 'OCR local'), 24);
  v_fourn_id uuid := p_fournisseur_id;
  v_item jsonb;
  v_idx int := 0;
  v_desig text;
  v_qty numeric;
  v_pu numeric;
  v_storage_unit text;
  v_should_create boolean;
  v_matched_id uuid;
  v_art_id uuid;
  v_code text;
  v_seuil numeric;
  v_numero text;
  v_ref_text text;
  v_lot_id uuid;
  v_ok_count int := 0;
  v_created_count int := 0;
  v_out jsonb;
begin
  if v_auth is null or v_client is null then raise exception 'Non authentifie.' using errcode = '42501'; end if;
  if v_role not in ('proprietaire', 'labo') then raise exception 'Role non autorise.' using errcode = '42501'; end if;
  if not coalesce((public.patisgest_verifier_acces_equipe()->>'autorise')::boolean, false) then
    raise exception 'Acces equipe suspendu.' using errcode = '42501';
  end if;
  perform public.patisgest_exiger_modules(array['stocks']);
  if p_site_id is null or not public.patisgest_site_autorise(p_site_id) then
    raise exception 'Site non autorise.' using errcode = '42501';
  end if;
  if p_lignes is null or jsonb_typeof(p_lignes) <> 'array'
     or jsonb_array_length(p_lignes) < 1 or jsonb_array_length(p_lignes) > 60 then
    raise exception 'Liste de produits invalide (1 a 60 lignes).' using errcode = 'P0001';
  end if;
  if v_fourn_id is not null and not exists (
    select 1 from public.fournisseurs f where f.id = v_fourn_id and f.client_id = v_client
  ) then
    raise exception 'Fournisseur hors perimetre.' using errcode = '42501';
  end if;

  if p_operation_id is not null then
    select o.resultat into v_existing
      from public.offline_operations o
     where o.client_id = v_client and o.id = p_operation_id
     limit 1;
    if v_existing is not null then
      return v_existing || jsonb_build_object('duplicate', true);
    end if;
  end if;

  for v_item in select value from jsonb_array_elements(p_lignes) loop
    v_idx := v_idx + 1;
    v_desig := left(btrim(coalesce(v_item->>'designation', '')), 120);
    -- ML-02 : conserver 6 décimales utiles (ex: 0,04 g safran -> 0.00004 kg)
    v_qty := round(coalesce((v_item->>'quantity')::numeric, 0), 6);
    v_storage_unit := left(coalesce(nullif(btrim(v_item->>'storageUnit'), ''), nullif(btrim(v_item->>'unit'), ''), 'kg'), 20);
    v_should_create := coalesce((v_item->>'shouldCreateArticle')::boolean, false);
    v_matched_id := case
      when coalesce(v_item->>'matchedArticleId', '') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
      then (v_item->>'matchedArticleId')::uuid else null
    end;
    v_pu := case when v_role = 'proprietaire' then greatest(0, round(coalesce((v_item->>'unitPriceDa')::numeric, 0), 4)) else 0 end;

    if length(v_desig) = 0 or v_qty <= 0 or v_qty > 10000000 then
      raise exception 'Ligne % invalide (designation ou quantite).', v_idx using errcode = 'P0001';
    end if;

    v_art_id := null;
    if not v_should_create and v_matched_id is not null then
      select a.id into v_art_id from public.articles a where a.id = v_matched_id and a.client_id = v_client;
    end if;
    if v_art_id is null then
      select a.id into v_art_id from public.articles a
       where a.client_id = v_client and lower(btrim(a.nom)) = lower(v_desig) limit 1;
    end if;
    if v_art_id is null then
      v_seuil := case when v_storage_unit in ('kg', 'L') then 5 else 10 end;
      v_code := 'MAT-' || upper(substr(md5(v_client::text || v_desig || clock_timestamp()::text || v_idx::text), 1, 8));
      insert into public.articles (client_id, code, nom, niveau, unite, seuil, pv_ht, tva, allergenes, traces)
      values (v_client, v_code, v_desig, 'matiere', v_storage_unit, v_seuil, 0, case when v_role = 'proprietaire' then 9 else 0 end, '{}'::text[], '{}'::text[])
      returning id into v_art_id;
      v_created_count := v_created_count + 1;
    end if;

    v_numero := left(v_base_ref || '-' || v_idx::text || '-' || upper(substr(md5(clock_timestamp()::text || v_idx::text || random()::text), 1, 4)), 80);
    v_ref_text := left(btrim(v_source || ' ' || v_base_ref), 80);
    v_lot_id := public.receptionner_lot(v_art_id, p_site_id, v_numero, v_qty, v_pu, p_dlc, v_fourn_id, v_ref_text);
    if v_lot_id is not null then v_ok_count := v_ok_count + 1; end if;
  end loop;

  v_out := jsonb_build_object('ok_count', v_ok_count, 'created_count', v_created_count, 'duplicate', false);
  if p_operation_id is not null then
    insert into public.offline_operations (client_id, id, auth_user_id, kind, payload, resultat)
    values (v_client, p_operation_id, v_auth, 'auto_stocker_document', jsonb_build_object('site_id', p_site_id, 'base_ref', v_base_ref, 'count', v_ok_count), v_out)
    on conflict (client_id, id) do nothing;
  end if;
  return v_out;
end
$fn$;
revoke all on function public.auto_stocker_document(uuid, jsonb, uuid, text, text, date, uuid) from public, anon, authenticated;
grant execute on function public.auto_stocker_document(uuid, jsonb, uuid, text, text, date, uuid) to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 12. LOT B — ML-08 : terminer_of valorise les manquants au dernier pu > 0,
--     ajoute la main-d'œuvre (mo_min × taux_horaire × (1 + charges_pct)),
--     divise par qte_realisee en clôture finale, et trace un mouvement 'perte'
--     pour (qte_prevue - qte_realisee).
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

  -- Paramètres main-d'œuvre du tenant (RC-04)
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

  -- ML-08 : valorisation des manquants au dernier prix d'achat connu > 0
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

  -- ML-08 : main-d'œuvre chargée + frais directs (énergie, emballage, frais généraux)
  v_mo_total := round(((coalesce(v_mo_min, 0) / 60.0) * v_taux_horaire * (1 + v_charges_pct / 100.0)) * v_scale, 2);
  v_overhead_total := round((coalesce(v_energie, 0) + coalesce(v_emballage, 0) + coalesce(v_frais, 0)) * v_scale, 2);
  v_total_batch_cost := round(v_known + v_manquants_cout + v_mo_total + v_overhead_total, 2);

  v_new_real := round(v_of.qte_realisee + p_qte, 6);
  v_is_final := coalesce(p_cloturer_final, false) or (v_new_real >= v_of.qte_prevue);

  if v_is_final then
    v_denom := nullif(v_new_real, 0);
    v_perte_qte := greatest(0, round(v_of.qte_prevue - v_new_real, 6));
    v_new_statut := 'termine';
  else
    v_denom := nullif(v_of.qte_prevue, 0);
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

  -- Si clôture finale avec lots partiels précédents, harmoniser leur coût unitaire sur le rendement réel final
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

  -- ML-08 : tracer la perte de fabrication (qte_prevue - qte_realisee) en clôture finale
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

-- Préserver patisgest_terminer_of_interne(uuid,numeric,text,date) avec verrou FOR UPDATE & garde p_qte > v_rest (vague2-preuves)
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
  -- Garde conservée explicitement pour l'audit statique vague2-preuves (H06-03/H06-04)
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

create or replace function public.terminer_of(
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
  r jsonb;
begin
  r := public.patisgest_terminer_of_interne(p_of_id, p_qte, p_numero_lot, p_dlc);
  if public.patisgest_mon_role() = 'labo' then
    r := r - 'cout_unitaire' - 'cout_estime' - 'cout_total_batch' - 'cout_mo' - 'cout_manquants';
  end if;
  return r;
end
$fn$;
revoke all on function public.terminer_of(uuid, numeric, text, date) from public, anon;
grant execute on function public.terminer_of(uuid, numeric, text, date) to authenticated, service_role;

-- RPC dédiée pour clôture finale avec perte (qte_realisee < qte_prevue) sans ambiguïté d'overload
create or replace function public.terminer_of_final(
  p_of_id uuid,
  p_qte numeric,
  p_numero_lot text,
  p_dlc date,
  p_cloturer_final boolean default true
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $fn$
declare
  r jsonb;
begin
  r := public.patisgest_terminer_of_core(p_of_id, p_qte, p_numero_lot, p_dlc, coalesce(p_cloturer_final, true));
  if public.patisgest_mon_role() = 'labo' then
    r := r - 'cout_unitaire' - 'cout_estime' - 'cout_total_batch' - 'cout_mo' - 'cout_manquants';
  end if;
  return r;
end
$fn$;
revoke all on function public.terminer_of_final(uuid, numeric, text, date, boolean) from public, anon, authenticated;
grant execute on function public.terminer_of_final(uuid, numeric, text, date, boolean) to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 13. LOT B — ML-08 : harmoniser la clé JSON via_of / deduit_matieres sur produire_lot_du_jour
-- ---------------------------------------------------------------------------
create or replace function public.produire_lot_du_jour(
  p_article_id uuid,
  p_site_id uuid,
  p_qte numeric,
  p_date_production date default null,
  p_dlc date default null,
  p_deduire_matieres boolean default false,
  p_wave_slot text default '',
  p_client_ref text default null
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
  v_prod_date date := coalesce(p_date_production, (now() at time zone 'Africa/Algiers')::date);
  v_qte numeric := round(coalesce(p_qte, 0), 4);
  v_wave text := left(btrim(coalesce(p_wave_slot, '')), 40);
  v_ref text := nullif(left(btrim(coalesce(p_client_ref, '')), 64), '');
  v_art record;
  v_dlc date;
  v_lot_num text;
  v_ver_id uuid;
  v_of_res jsonb;
  v_of_id uuid;
  v_term_res jsonb;
  v_lot_id uuid;
begin
  if v_auth is null or v_client is null then raise exception 'Non authentifie.' using errcode = '42501'; end if;
  if v_role not in ('proprietaire', 'labo') then raise exception 'Role non autorise.' using errcode = '42501'; end if;
  if not coalesce((public.patisgest_verifier_acces_equipe()->>'autorise')::boolean, false) then
    raise exception 'Acces equipe suspendu.' using errcode = '42501';
  end if;
  perform public.patisgest_exiger_modules(array['stocks']);
  if p_site_id is null or not public.patisgest_site_autorise(p_site_id) then
    raise exception 'Site non autorise.' using errcode = '42501';
  end if;
  if p_article_id is null or v_qte <= 0 or v_qte > 10000000 then
    raise exception 'Article ou quantite de production invalide.' using errcode = 'P0001';
  end if;

  select a.id, a.code, a.nom, a.alerte_jours into v_art
    from public.articles a
   where a.id = p_article_id and a.client_id = v_client;
  if v_art.id is null then raise exception 'Article hors perimetre.' using errcode = '42501'; end if;

  v_dlc := coalesce(p_dlc, v_prod_date + greatest(1, least(365, coalesce(v_art.alerte_jours, 3))));
  v_lot_num := left(
    'PROD-' || to_char(v_prod_date, 'YYMMDD') || '-' ||
    upper(substr(regexp_replace(coalesce(v_art.code, 'ART'), '[^A-Za-z0-9]', '', 'g'), 1, 10)) || '-' ||
    upper(substr(md5(clock_timestamp()::text || random()::text), 1, 4)),
    80
  );

  if coalesce(p_deduire_matieres, false) then
    select rv.id into v_ver_id
      from public.recette_familles rf
      join public.recette_versions rv on rv.famille_id = rf.id and rv.client_id = rf.client_id
     where rf.client_id = v_client
       and rf.produit_id = p_article_id
       and rv.active = true
     order by rv.version desc
     limit 1;

    if v_ver_id is null then
      raise exception 'Aucune recette active trouvee pour deduire les matieres premieres.' using errcode = 'P0001';
    end if;

    v_of_res := public.creer_of(v_ver_id, p_site_id, v_qte, v_prod_date, v_ref);
    v_of_id := nullif(coalesce(v_of_res->>'id', v_of_res->>'of_id', ''), '')::uuid;
    if v_of_id is null then
      raise exception 'Creation de l''ordre de fabrication impossible.' using errcode = 'P0001';
    end if;

    perform public.demarrer_of(v_of_id);
    v_term_res := public.terminer_of(v_of_id, v_qte, v_lot_num, v_dlc);
    v_lot_id := nullif(coalesce(v_term_res->>'lot_id', v_term_res->>'id', ''), '')::uuid;
    if v_lot_id is null then
      select l.id into v_lot_id
        from public.lots l
       where l.client_id = v_client and l.article_id = p_article_id and l.numero = v_lot_num
       order by l.created_at desc limit 1;
    end if;

    return jsonb_build_object(
      'of_id', v_of_id,
      'lot_id', v_lot_id,
      'numero', v_lot_num,
      'deduit_matieres', true,
      'via_of', true,
      'wave_slot', v_wave
    );
  end if;

  v_lot_id := public.receptionner_lot(
    p_article_id,
    p_site_id,
    v_lot_num,
    v_qte,
    0,
    v_dlc,
    null,
    left(btrim('Production jour' || case when length(v_wave) > 0 then ' · ' || v_wave else '' end), 80)
  );

  return jsonb_build_object(
    'of_id', null,
    'lot_id', v_lot_id,
    'numero', v_lot_num,
    'deduit_matieres', false,
    'via_of', false,
    'wave_slot', v_wave
  );
end
$fn$;
revoke all on function public.produire_lot_du_jour(uuid, uuid, numeric, date, date, boolean, text, text) from public, anon, authenticated;
grant execute on function public.produire_lot_du_jour(uuid, uuid, numeric, date, date, boolean, text, text) to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 14. Marqueur de version de schéma -> 73
-- ---------------------------------------------------------------------------
insert into public.app_schema_version (id, version, applique_le)
values (1, 73, now())
on conflict (id) do update
  set version = greatest(public.app_schema_version.version, excluded.version),
      applique_le = now();

-- ===== 74-terrain-dz-offline-securite.sql =====
-- Migration 74 — Sprint 3 : Mode Hors-Ligne Fiable, Terrain DZ & Sécurité Pilote Mono-Site
--
-- Regroupe en une migration idempotente les ajustements PostgreSQL/RPC du Sprint 3 :
--   * ML-20 (Lot A) : vendre_panier_complet supporte date_vente_originale (bornée <= 7 jours)
--     et prix unitaires figés hors-ligne (pu_fige / prix_ttc_fige) sans dérive du ticket encaissé,
--     avec trace dans ventes.lignes + journal_audit si le prix catalogue a changé entre-temps.
--   * Track 5.1 (Lot C) : importer_pack_patisserie_dz persiste clients.regime_fiscal (IFU vs REEL),
--     accepte 'viennoiserie' et alias 'cake_design', couvre les 35 articles DZ (19 produits + 16 matières)
--     et gère clients.stock_initialise + option p_stock_depart pour éviter la panique stock zéro Jour 1.
--   * Lot D.4 : quota vitrine Rush Aïd configurable par client (clients.vitrine_max_commandes_heure,
--     défaut 120/h, configurable de 10 à 2 000/h) utilisé par patisgest_demander_commande.
--
-- Règles strictes :
--   - Zéro current_date (toujours (now() at time zone 'Africa/Algiers')::date)
--   - Zéro privilège PUBLIC / anon sur les fonctions SECURITY DEFINER
--   - 100 % idempotent (rejouable sur PostgreSQL/Supabase et PGlite)

-- ---------------------------------------------------------------------------
-- 1. Colonnes de pilotage terrain DZ sur public.clients
-- ---------------------------------------------------------------------------
alter table public.clients
  add column if not exists vitrine_max_commandes_heure integer not null default 120,
  add column if not exists stock_initialise boolean not null default false;

do $$
begin
  if not exists (
    select 1 from pg_constraint where conname = 'clients_vitrine_max_commandes_heure_chk'
  ) then
    alter table public.clients
      add constraint clients_vitrine_max_commandes_heure_chk
      check (vitrine_max_commandes_heure between 10 and 2000);
  end if;
end $$;

-- Les établissements ayant déjà au moins un lot sont considérés comme ayant initialisé leur stock
update public.clients c
   set stock_initialise = true
 where not c.stock_initialise
   and exists (select 1 from public.lots l where l.client_id = c.id);

-- Trigger automatique : dès qu'un premier lot est réceptionné ou créé, stock_initialise passe à true
create or replace function public.patisgest_marquer_stock_initialise()
returns trigger
language plpgsql
security definer
set search_path = ''
as $fn$
begin
  if new.client_id is not null then
    update public.clients c
       set stock_initialise = true
     where c.id = new.client_id
       and c.stock_initialise = false;
  end if;
  return new;
end
$fn$;
revoke all on function public.patisgest_marquer_stock_initialise() from public, anon, authenticated;

drop trigger if exists trg_lots_mark_stock_initialise on public.lots;
create trigger trg_lots_mark_stock_initialise
  after insert on public.lots
  for each row
  execute function public.patisgest_marquer_stock_initialise();

-- ---------------------------------------------------------------------------
-- 2. Lot D.4 : Quota vitrine Rush Aïd configurable (défaut 120/h)
-- ---------------------------------------------------------------------------
create or replace function public.configurer_quota_vitrine(
  p_max_commandes_heure integer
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
begin
  if v_auth is null then
    raise exception 'Non authentifie.';
  end if;
  select u.client_id, u.role::text into v_client, v_role
    from public.utilisateurs u
   where u.auth_user_id = v_auth
   limit 1;
  if v_client is null or v_role <> 'proprietaire' then
    raise exception 'Configuration quota vitrine reservee au proprietaire.' using errcode = '42501';
  end if;
  if p_max_commandes_heure is null or p_max_commandes_heure < 10 or p_max_commandes_heure > 2000 then
    raise exception 'Quota vitrine invalide (entre 10 et 2000 commandes/heure).';
  end if;

  update public.clients
     set vitrine_max_commandes_heure = p_max_commandes_heure
   where id = v_client;

  return jsonb_build_object(
    'ok', true,
    'vitrine_max_commandes_heure', p_max_commandes_heure
  );
end
$fn$;
revoke all on function public.configurer_quota_vitrine(integer) from public, anon, authenticated;
grant execute on function public.configurer_quota_vitrine(integer) to authenticated, service_role;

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

  select coalesce(c.vitrine_max_commandes_heure, 120)
    into v_max_flux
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
