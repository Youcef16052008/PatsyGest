-- =============================================================================
-- Migration 79 — PHASE 2 : UNIFICATION & DURCISSEMENT MATHÉMATIQUE AMONT
-- (M4 Achats/Unités · M5 Stock FEFO/CUMP · M6 Recettes/Coûts · M7 Production/OF)
--
-- Idempotente : peut être rejouée sans erreur sur une base déjà en v79.
-- Préserve strictement :
--   - la confidentialité du rôle `labo` (0 prix/coût/marge exposés),
--   - la conservation historique de `lots.pu` lors de `maj_prix_achat_matiere`,
--   - la RLS et l'ensemble des triggers SHA-256 existants.
-- =============================================================================

begin;

-- ---------------------------------------------------------------------------
-- 1. M4 — Noyau SQL unique de conversion d'unités (mg/g/kg, ml/cl/L, u/pce/pcs)
--    Rejette explicitement toute dimension incompatible (ex. kg <-> L, g <-> u).
-- ---------------------------------------------------------------------------
create or replace function public.suite_conversion_unite(
  p_de text,
  p_vers text
)
returns numeric
language plpgsql
immutable
set search_path = ''
as $fn$
declare
  v_a text := lower(btrim(coalesce(p_de, '')));
  v_b text := lower(btrim(coalesce(p_vers, '')));
  v_ga text;
  v_gb text;
  v_fa numeric;
  v_fb numeric;
begin
  v_a := case
    when v_a in ('mg','milligramme','milligrammes') then 'mg'
    when v_a in ('g','gr','gramme','grammes') then 'g'
    when v_a in ('kg','kilo','kilos','kilogramme','kilogrammes') then 'kg'
    when v_a in ('ml','millilitre','millilitres') then 'ml'
    when v_a in ('cl','centilitre','centilitres') then 'cl'
    when v_a in ('l','lt','litre','litres') then 'l'
    when v_a in ('u','pce','pcs','pc','piece','pieces','pièce','pièces','part','parts','unite','unites','unité','unités') then 'pcs'
    else v_a
  end;
  v_b := case
    when v_b in ('mg','milligramme','milligrammes') then 'mg'
    when v_b in ('g','gr','gramme','grammes') then 'g'
    when v_b in ('kg','kilo','kilos','kilogramme','kilogrammes') then 'kg'
    when v_b in ('ml','millilitre','millilitres') then 'ml'
    when v_b in ('cl','centilitre','centilitres') then 'cl'
    when v_b in ('l','lt','litre','litres') then 'l'
    when v_b in ('u','pce','pcs','pc','piece','pieces','pièce','pièces','part','parts','unite','unites','unité','unités') then 'pcs'
    else v_b
  end;

  v_ga := case when v_a in ('mg','g','kg') then 'm' when v_a in ('ml','cl','l') then 'v' when v_a = 'pcs' then 'c' end;
  v_gb := case when v_b in ('mg','g','kg') then 'm' when v_b in ('ml','cl','l') then 'v' when v_b = 'pcs' then 'c' end;

  if v_ga is null or v_gb is null or v_ga <> v_gb then
    raise exception 'Unites de sous-recette incompatibles (% -> %)', p_de, p_vers using errcode = 'P0001';
  end if;

  v_fa := case v_a
    when 'mg' then 0.001::numeric
    when 'g'  then 1::numeric
    when 'kg' then 1000::numeric
    when 'ml' then 1::numeric
    when 'cl' then 10::numeric
    when 'l'  then 1000::numeric
    else 1::numeric
  end;
  v_fb := case v_b
    when 'mg' then 0.001::numeric
    when 'g'  then 1::numeric
    when 'kg' then 1000::numeric
    when 'ml' then 1::numeric
    when 'cl' then 10::numeric
    when 'l'  then 1000::numeric
    else 1::numeric
  end;

  return round((v_fa / v_fb)::numeric, 6)::numeric(14,6);
end
$fn$;
revoke all on function public.suite_conversion_unite(text, text) from public, anon, authenticated;

-- Interne uniquement (aucun grant aux clients) : aligné sur units-dz.ts
-- Priorité :
--   1. Conversion métrique/volume/pièce canonique si même dimension physique.
--   2. Table personnalisée public.conversions (directe puis inverse).
--   3. NULL si incompatible ou inconnue (jamais de repli silencieux).
create or replace function public.patisgest_convertir(
  p_client uuid,
  p_qte numeric,
  p_from text,
  p_to text
)
returns numeric
language plpgsql
stable
security definer
set search_path = ''
as $fn$
declare
  v_a text := lower(btrim(coalesce(p_from, '')));
  v_b text := lower(btrim(coalesce(p_to, '')));
  v_ga text;
  v_gb text;
  v_fa numeric;
  v_fb numeric;
  v_f numeric;
begin
  if p_qte is null then return null; end if;

  v_a := case
    when v_a in ('mg','milligramme','milligrammes') then 'mg'
    when v_a in ('g','gr','gramme','grammes') then 'g'
    when v_a in ('kg','kilo','kilos','kilogramme','kilogrammes') then 'kg'
    when v_a in ('ml','millilitre','millilitres') then 'ml'
    when v_a in ('cl','centilitre','centilitres') then 'cl'
    when v_a in ('l','lt','litre','litres') then 'l'
    when v_a in ('u','pce','pcs','pc','piece','pieces','pièce','pièces','part','parts','unite','unites','unité','unités') then 'pcs'
    else v_a
  end;
  v_b := case
    when v_b in ('mg','milligramme','milligrammes') then 'mg'
    when v_b in ('g','gr','gramme','grammes') then 'g'
    when v_b in ('kg','kilo','kilos','kilogramme','kilogrammes') then 'kg'
    when v_b in ('ml','millilitre','millilitres') then 'ml'
    when v_b in ('cl','centilitre','centilitres') then 'cl'
    when v_b in ('l','lt','litre','litres') then 'l'
    when v_b in ('u','pce','pcs','pc','piece','pieces','pièce','pièces','part','parts','unite','unites','unité','unités') then 'pcs'
    else v_b
  end;

  if v_a = v_b and v_a <> '' then
    return round(p_qte::numeric, 6);
  end if;

  v_ga := case when v_a in ('mg','g','kg') then 'm' when v_a in ('ml','cl','l') then 'v' when v_a = 'pcs' then 'c' end;
  v_gb := case when v_b in ('mg','g','kg') then 'm' when v_b in ('ml','cl','l') then 'v' when v_b = 'pcs' then 'c' end;

  if v_ga is not null and v_gb is not null and v_ga = v_gb then
    v_fa := case v_a
      when 'mg' then 0.001::numeric
      when 'g'  then 1::numeric
      when 'kg' then 1000::numeric
      when 'ml' then 1::numeric
      when 'cl' then 10::numeric
      when 'l'  then 1000::numeric
      else 1::numeric
    end;
    v_fb := case v_b
      when 'mg' then 0.001::numeric
      when 'g'  then 1::numeric
      when 'kg' then 1000::numeric
      when 'ml' then 1::numeric
      when 'cl' then 10::numeric
      when 'l'  then 1000::numeric
      else 1::numeric
    end;
    return round((p_qte * v_fa / v_fb)::numeric, 6);
  end if;

  -- Table personnalisée explicite (ex. densité ou colisage spécifique client)
  select c.facteur into v_f
    from public.conversions c
   where c.client_id = p_client
     and c.unite_from = p_from
     and c.unite_to = p_to
     and c.facteur > 0
   limit 1;
  if v_f is not null then
    return round((p_qte * v_f)::numeric, 6);
  end if;

  select c.facteur into v_f
    from public.conversions c
   where c.client_id = p_client
     and c.unite_from = p_to
     and c.unite_to = p_from
     and c.facteur > 0
   limit 1;
  if v_f is not null then
    return round((p_qte / v_f)::numeric, 6);
  end if;

  return null;
end
$fn$;
revoke all on function public.patisgest_convertir(uuid, numeric, text, text) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 2. M5 — Fonction canonique de coût unitaire article (CUMP actif -> dernier PU)
--    Ne retombe JAMAIS sur articles.pv_ht.
--    Interne / service_role uniquement : aucune exposition directe au rôle `labo`.
-- ---------------------------------------------------------------------------
create or replace function public.patisgest_cout_unitaire_article(
  p_client_id uuid,
  p_article_id uuid,
  p_site_id uuid default null
)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $fn$
declare
  v_today date := (now() at time zone 'Africa/Algiers')::date;
  v_wsum numeric := 0;
  v_qsum numeric := 0;
  v_cnt integer := 0;
  v_pu numeric := 0;
  v_source text := 'inconnu';
begin
  if p_client_id is null or p_article_id is null then
    return jsonb_build_object('pu_da', 0, 'source', 'inconnu', 'lot_count', 0, 'stock_total', 0);
  end if;

  -- Priorité 1 : CUMP des lots actifs éligibles (site demandé si précisé)
  select coalesce(sum(l.qte_rest * l.pu), 0),
         coalesce(sum(l.qte_rest), 0),
         count(*)::integer
    into v_wsum, v_qsum, v_cnt
    from public.lots l
   where l.client_id = p_client_id
     and l.article_id = p_article_id
     and (p_site_id is null or l.site_id = p_site_id)
     and not coalesce(l.bloque, false)
     and l.qte_rest > 0
     and l.pu > 0
     and (l.dlc is null or l.dlc >= v_today);

  -- Si aucun lot éligible sur le site demandé, repli CUMP multi-sites du même client
  if v_qsum <= 0 and p_site_id is not null then
    select coalesce(sum(l.qte_rest * l.pu), 0),
           coalesce(sum(l.qte_rest), 0),
           count(*)::integer
      into v_wsum, v_qsum, v_cnt
      from public.lots l
     where l.client_id = p_client_id
       and l.article_id = p_article_id
       and not coalesce(l.bloque, false)
       and l.qte_rest > 0
       and l.pu > 0
       and (l.dlc is null or l.dlc >= v_today);
  end if;

  if v_qsum > 0 and v_wsum > 0 then
    v_pu := round((v_wsum / v_qsum)::numeric, 4);
    v_source := 'cump_lots';
  else
    -- Priorité 2 : dernier prix d'achat connu > 0 (historique_prix -> lots -> articles.dernier_pu_achat)
    -- JAMAIS articles.pv_ht !
    v_pu := round(coalesce(public.patisgest_dernier_pu_connu(p_client_id, p_article_id, null), 0)::numeric, 4);
    if v_pu > 0 then
      v_source := 'dernier_pu_connu';
    else
      v_pu := 0;
      v_source := 'inconnu';
    end if;
  end if;

  return jsonb_build_object(
    'pu_da', v_pu,
    'source', v_source,
    'lot_count', v_cnt,
    'stock_total', round(coalesce(v_qsum, 0)::numeric, 6)
  );
end
$fn$;
revoke all on function public.patisgest_cout_unitaire_article(uuid, uuid, uuid) from public, anon, authenticated;
grant execute on function public.patisgest_cout_unitaire_article(uuid, uuid, uuid) to service_role;

-- ---------------------------------------------------------------------------
-- 3. M7 — patisgest_terminer_of_core : loi exacte de conservation + sur-rendement
--    - qte_realisee <= qte_prevue : v_pu = round(v_total / qte_prevue, 4),
--      perte = qte_prevue - qte_realisee -> qte_real*pu + perte*pu === v_total (±0,05 DA).
--    - qte_realisee > qte_prevue (sur-rendement) : AUTORISÉ (blocage supprimé !),
--      v_pu = round(v_total / v_new_real, 4), perte = 0.
--    - Exclut les coûts pour le rôle `labo` via les wrappers terminer_of / terminer_of_final.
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
  v_known numeric := 0;
  v_pu_estime boolean := false;
  v_manquants_cout numeric := 0;
  v_has_manquants boolean := false;
  v_manquant_valorise boolean := false;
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

  -- Phase 2 : sur-rendement AUTORISÉ (plus de blocage if p_qte > v_rest).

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
        v_manquant_valorise := true;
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

  -- Loi exacte de conservation (4 décimales pour 12000/110 = 109.0909) :
  --   - qte_realisee <= qte_prevue : denom = qte_prevue, perte = qte_prevue - v_new_real
  --   - qte_realisee >  qte_prevue : denom = v_new_real, perte = 0
  v_denom := nullif(greatest(coalesce(v_of.qte_prevue, 0), v_new_real), 0);
  if v_is_final then
    v_perte_qte := greatest(0, round(v_of.qte_prevue - v_new_real, 6));
    v_new_statut := 'termine';
  else
    v_perte_qte := 0;
    v_new_statut := 'partiel';
  end if;

  v_per_unit := coalesce(round((v_total_batch_cost / v_denom)::numeric, 4), 0);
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
    'sur_rendement', (v_new_real > v_of.qte_prevue),
    'cout_unitaire', v_per_unit,
    'cout_total_batch', v_total_batch_cost,
    'cout_mo', v_mo_total,
    'cout_manquants', v_manquants_cout,
    'manquant_valorise', v_manquant_valorise,
    'alerte_stock_insuffisant', v_has_manquants,
    'cout_estime', v_cout_estime,
    'statut', v_new_statut,
    'lot_bloque', v_block
  );
end
$fn$;
revoke all on function public.patisgest_terminer_of_core(uuid, numeric, text, date, boolean) from public, anon, authenticated;

-- Garantir le masquage strict de `manquant_valorise` et des coûts pour le rôle `labo`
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
    r := r - 'cout_unitaire' - 'cout_estime' - 'cout_total_batch' - 'cout_mo' - 'cout_manquants' - 'manquant_valorise';
  end if;
  return r;
end
$fn$;
revoke all on function public.terminer_of(uuid, numeric, text, date) from public, anon;
grant execute on function public.terminer_of(uuid, numeric, text, date) to authenticated, service_role;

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
    r := r - 'cout_unitaire' - 'cout_estime' - 'cout_total_batch' - 'cout_mo' - 'cout_manquants' - 'manquant_valorise';
  end if;
  return r;
end
$fn$;
revoke all on function public.terminer_of_final(uuid, numeric, text, date, boolean) from public, anon, authenticated;
grant execute on function public.terminer_of_final(uuid, numeric, text, date, boolean) to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 4. M7 — produire_lot_du_jour : routage automatique via OF atomique dès qu'une
--    recette active est liée à l'article (même sans cocher p_deduire_matieres).
--    Conserve le refus atomique si p_deduire_matieres = true sans recette active.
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

  -- Détection systématique d'une recette active liée à l'article
  select rv.id into v_ver_id
    from public.recette_familles rf
    join public.recette_versions rv on rv.famille_id = rf.id and rv.client_id = rf.client_id
   where rf.client_id = v_client
     and rf.produit_id = p_article_id
     and rv.active = true
   order by rv.version desc
   limit 1;

  if v_ver_id is not null then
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
      'dlc', v_dlc,
      'deduit_matieres', true,
      'via_of', true,
      'wave_slot', v_wave
    );
  end if;

  if coalesce(p_deduire_matieres, false) then
    raise exception 'Aucune recette active trouvee pour deduire les matieres premieres.' using errcode = 'P0001';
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
    'dlc', v_dlc,
    'deduit_matieres', false,
    'via_of', false,
    'wave_slot', v_wave
  );
end
$fn$;
revoke all on function public.produire_lot_du_jour(uuid, uuid, numeric, date, date, boolean, text, text) from public, anon, authenticated;
grant execute on function public.produire_lot_du_jour(uuid, uuid, numeric, date, date, boolean, text, text) to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 5. Marqueur de version de schéma -> 79
-- ---------------------------------------------------------------------------
insert into public.app_schema_version (id, version, applique_le)
values (1, 80, now())
on conflict (id) do update
  set version = greatest(public.app_schema_version.version, excluded.version),
      applique_le = now();

commit;
