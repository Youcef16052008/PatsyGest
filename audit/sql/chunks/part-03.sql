  if v_client is null then raise exception 'Compte introuvable.'; end if;
  if v_role not in ('proprietaire','labo') then raise exception 'Role non autorise.'; end if;
  v_code := upper(trim(coalesce(p_code, '')));
  if length(v_code) < 1 or length(v_code) > 20 then raise exception 'Code requis (20 max).'; end if;
  if p_nom is null or length(trim(p_nom)) < 1 or length(trim(p_nom)) > 100 then
    raise exception 'Nom requis (100 max).';
  end if;
  if p_produit_id is null then raise exception 'Produit obligatoire.'; end if;
  select a.id, a.client_id into v_prod from public.articles a where a.id = p_produit_id;
  if not found then raise exception 'Article introuvable.'; end if;
  if v_prod.client_id <> v_client then raise exception 'Article hors perimetre.'; end if;
  if exists (select 1 from public.recette_familles rf where rf.client_id = v_client and rf.code = v_code) then
    raise exception 'Code de recette deja utilise.';
  end if;
  insert into public.recette_familles (client_id, code, nom, produit_id)
  values (v_client, v_code, trim(p_nom), p_produit_id)
  returning id into v_id;
  return jsonb_build_object('famille_id', v_id, 'code', v_code);
end;
$fn$;
revoke execute on function public.creer_famille(text, text, uuid) from public, anon;
grant execute on function public.creer_famille(text, text, uuid) to authenticated, service_role;
-- ------------------------------------------------------------ creer_version
create or replace function public.creer_version(
  p_famille_id uuid,
  p_rendement_qte numeric,
  p_rendement_unite text,
  p_lignes jsonb,
  p_notes text,
  p_mo_min numeric,
  p_energie numeric,
  p_emballage numeric,
  p_frais_generaux numeric,
  p_cuisson_perte_pct numeric,
  p_active boolean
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
  v_fam record;
  v_version int;
  v_lignes jsonb := '[]'::jsonb;
  l jsonb;
  v_article uuid;
  v_sub uuid;
  v_art record;
  v_sub_rec record;
  v_q numeric;
  v_u text;
  v_conv numeric;
  v_id uuid;
  v_active boolean := coalesce(p_active, false);
  v_queue uuid[] := '{}';
  v_dqueue int[] := '{}';
  v_cur uuid;
  v_cur_d int;
  v_cur_fam uuid;
  v_cur_ing jsonb;
  v_next uuid;
  v_seen uuid[];
begin
  if v_auth is null then raise exception 'Non authentifie.'; end if;
  select u.client_id, u.role::text into v_client, v_role
    from public.utilisateurs u where u.auth_user_id = v_auth limit 1;
  if v_client is null then raise exception 'Compte introuvable.'; end if;
  if v_role not in ('proprietaire','labo') then raise exception 'Role non autorise.'; end if;
  if p_famille_id is null then raise exception 'Famille obligatoire.'; end if;
  if p_rendement_qte is null or p_rendement_qte <= 0 or p_rendement_qte > 100000000 then
    raise exception 'Rendement invalide.';
  end if;
  if p_rendement_unite is null or length(trim(p_rendement_unite)) < 1 or length(trim(p_rendement_unite)) > 10 then
    raise exception 'Unite de rendement requise (10 max).';
  end if;
  if p_lignes is null or jsonb_typeof(p_lignes) <> 'array' or jsonb_array_length(p_lignes) < 1
     or jsonb_array_length(p_lignes) > 100 then
    raise exception 'Ajoutez1 a 100 lignes d ingredients.';
  end if;
  if coalesce(p_notes,'') <> '' and length(p_notes) > 500 then raise exception 'Notes trop longues.'; end if;
  if coalesce(p_mo_min,0) < 0 or coalesce(p_energie,0) < 0 or coalesce(p_emballage,0) < 0
     or coalesce(p_frais_generaux,0) < 0 or coalesce(p_cuisson_perte_pct,0) < 0
     or coalesce(p_cuisson_perte_pct,0) > 100 then
    raise exception 'Cout ou perte invalide.';
  end if;

  select rf.id, rf.client_id, rf.nom, rf.produit_id into v_fam
    from public.recette_familles rf where rf.id = p_famille_id;
  if not found then raise exception 'Famille introuvable.'; end if;
  if v_fam.client_id <> v_client then raise exception 'Famille hors perimetre.'; end if;

  for l in select value from jsonb_array_elements(p_lignes) loop
    v_q := (l->>'q')::numeric;
    v_u := nullif(trim(coalesce(l->>'u','')), '');
    if v_q is null or v_q <= 0 or v_q > 100000000 then
      raise exception 'Quantite de ligne invalide.';
    end if;
    if v_u is null or length(v_u) > 10 then
      raise exception 'Unite de ligne requise (10 max).';
    end if;

    begin
      v_article := nullif(l->>'articleId','')::uuid;
      v_sub := nullif(l->>'subVersionId','')::uuid;
    exception when invalid_text_representation then
      raise exception 'Ligne invalide : identifiant non valide.';
    end;
    if v_article is not null and v_sub is not null then
      raise exception 'Ligne ambiguë : article OU sous-recette, pas les deux.';
    end if;

    if v_article is not null then
      select a.id, a.unite, a.nom, a.code into v_art from public.articles a
       where a.id = v_article and a.client_id = v_client;
      if not found then raise exception 'Article introuvable ou hors perimetre.'; end if;
      if v_u <> v_art.unite then
        v_conv := public.patisgest_convertir(v_client, 1, v_u, v_art.unite);
        if v_conv is null then
          raise exception '%', 'Conversion d unite manquante : ' || v_u || ' -> ' || v_art.unite || ' (' || v_art.code || ').';
        end if;
      end if;
      v_lignes := v_lignes || jsonb_build_object(
        'articleId', v_article, 'code', v_art.code, 'nom', v_art.nom,
        'q', v_q, 'u', v_u, 'parage', coalesce((l->>'parage')::numeric, 0));

    elsif v_sub is not null then
      select rv.id, rv.client_id, rv.famille_id, rv.rendement_qte, rv.rendement_unite, rf.nom
        into v_sub_rec
        from public.recette_versions rv
        join public.recette_familles rf on rf.id = rv.famille_id
       where rv.id = v_sub;
      if not found then raise exception 'Sous-recette introuvable.'; end if;
      if v_sub_rec.client_id <> v_client then raise exception 'Sous-recette hors perimetre.'; end if;
      if v_sub_rec.famille_id = v_fam.id then raise exception 'Auto-reference de sous-recette interdite.'; end if;
      if v_u <> v_sub_rec.rendement_unite then
        v_conv := public.patisgest_convertir(v_client, 1, v_u, v_sub_rec.rendement_unite);
        if v_conv is null then
          raise exception '%', 'Conversion d unite manquante : ' || v_u || ' -> ' || v_sub_rec.rendement_unite || ' (sous-recette).';
        end if;
      end if;
      -- anti-cycle + profondeur : parcours BFS des sous-recettes (max3 generations)
      v_queue := array[v_sub];
      v_dqueue := array[1];
      v_seen := array[v_fam.id];
      while coalesce(array_length(v_queue, 1), 0) > 0 loop
        v_cur := v_queue[1];
        v_cur_d := v_dqueue[1];
        v_queue := v_queue[2:];
        v_dqueue := v_dqueue[2:];
        if v_cur_d > 3 then
          raise exception 'Sous-recettes trop profondes (3 generations maximum).';
        end if;
        select rv.famille_id, rv.ingredients into v_cur_fam, v_cur_ing
          from public.recette_versions rv where rv.id = v_cur;
        if not found then continue; end if;
        if v_cur_fam = v_fam.id then
          raise exception 'Cycle de sous-recettes detecte.';
        end if;
        if v_cur_fam = any(v_seen) then continue; end if;
        v_seen := array_append(v_seen, v_cur_fam);
        for v_next in
          select (x->>'subVersionId')::uuid from jsonb_array_elements(coalesce(v_cur_ing,'[]'::jsonb)) x
           where nullif(x->>'subVersionId','') is not null
        loop
          v_queue := array_append(v_queue, v_next);
          v_dqueue := array_append(v_dqueue, v_cur_d + 1);
        end loop;
      end loop;

      v_lignes := v_lignes || jsonb_build_object(
        'subVersionId', v_sub, 'subFamilleId', v_sub_rec.famille_id,
        'nom', v_sub_rec.nom, 'q', v_q, 'u', v_u);
    else
      raise exception 'Ligne sans article ni sous-recette.';
    end if;
  end loop;

  select coalesce(max(rv.version), 0) + 1 into v_version
    from public.recette_versions rv where rv.famille_id = p_famille_id;

  if v_active then
    update public.recette_versions rv set active = false
     where rv.famille_id = p_famille_id and rv.active = true;
  end if;

  insert into public.recette_versions
    (client_id, famille_id, version, rendement_qte, rendement_unite,
     cuisson_perte_pct, mo_min, energie, emballage, frais_generaux,
     ingredients, notes, active)
  values
    (v_client, p_famille_id, v_version, p_rendement_qte, trim(p_rendement_unite),
     coalesce(p_cuisson_perte_pct, 0), coalesce(p_mo_min, 0), coalesce(p_energie, 0),
     coalesce(p_emballage, 0), coalesce(p_frais_generaux, 0),
     v_lignes, nullif(trim(coalesce(p_notes,'')), ''), v_active)
  returning id into v_id;

  return jsonb_build_object('version_id', v_id, 'version', v_version, 'active', v_active);
end;
$fn$;
revoke execute on function public.creer_version(uuid, numeric, text, jsonb, text, numeric, numeric, numeric, numeric, numeric, boolean) from public, anon;
grant execute on function public.creer_version(uuid, numeric, text, jsonb, text, numeric, numeric, numeric, numeric, numeric, boolean) to authenticated, service_role;

-- ------------------------------------------------------------ activer_version
create or replace function public.activer_version(p_version_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $fn$
declare
  v_auth uuid := auth.uid();
  v_client uuid;
  v_role text;
  v_rec record;
begin
  if v_auth is null then raise exception 'Non authentifie.'; end if;
  select u.client_id, u.role::text into v_client, v_role
    from public.utilisateurs u where u.auth_user_id = v_auth limit 1;
  if v_client is null then raise exception 'Compte introuvable.'; end if;
  if v_role not in ('proprietaire','labo') then raise exception 'Role non autorise.'; end if;
  if p_version_id is null then raise exception 'Version obligatoire.'; end if;
  select rv.id, rv.client_id, rv.famille_id, rv.version into v_rec
    from public.recette_versions rv where rv.id = p_version_id;
  if not found then raise exception 'Version introuvable.'; end if;
  if v_rec.client_id <> v_client then raise exception 'Version hors perimetre.'; end if;
  update public.recette_versions rv set active = false
   where rv.famille_id = v_rec.famille_id and rv.active = true and rv.id <> v_rec.id;
  update public.recette_versions rv set active = true where rv.id = v_rec.id;
  return jsonb_build_object('famille_id', v_rec.famille_id, 'version', v_rec.version);
end;
$fn$;
revoke execute on function public.activer_version(uuid) from public, anon;
grant execute on function public.activer_version(uuid) to authenticated, service_role;

-- ------------------------------------------- patisgest_besoins_de_version
-- Expansion des besoins d'une version : articles (parage + conversions
-- d'unités) OU sous-recettes (récursion, profondeur max3), puis fusion
-- des doublons. Interne uniquement (aucun grant).
create or replace function public.patisgest_besoins_de_version(
  p_client uuid, p_version_id uuid, p_scale numeric, p_depth int
)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $fn$
declare
  v_rec record;
  v_out jsonb := '[]'::jsonb;
  l jsonb;
  v_q numeric;
  v_u text;
  v_art record;
  v_conv numeric;
  v_qty numeric;
  v_sr numeric;
  v_su text;
  v_child_scale numeric;
  v_child jsonb;
  c jsonb;
begin
  if p_depth > 3 then
    raise exception 'Sous-recettes trop profondes (3 generations maximum).';
  end if;
  select rv.rendement_qte, rv.rendement_unite, rv.ingredients into v_rec
    from public.recette_versions rv
   where rv.id = p_version_id and rv.client_id = p_client;
  if not found then raise exception 'Version de recette introuvable.'; end if;
  if v_rec.ingredients is null or jsonb_typeof(v_rec.ingredients) <> 'array'
     or jsonb_array_length(v_rec.ingredients) = 0 then
    raise exception 'Recette sans ingredients.';
  end if;

  for l in select value from jsonb_array_elements(v_rec.ingredients) loop
    v_q := coalesce((l->>'q')::numeric, 0);
    v_u := nullif(l->>'u', '');
    if l->>'articleId' is not null or nullif(l->>'code','') is not null then
      if l->>'articleId' is not null then
        select a.id, a.code, a.nom, a.unite into v_art from public.articles a
         where a.id = (l->>'articleId')::uuid and a.client_id = p_client;
      else
        select a.id, a.code, a.nom, a.unite into v_art from public.articles a
         where a.client_id = p_client and a.code = nullif(l->>'code','')
         limit 1;
      end if;
      if not found then
        raise exception '%', 'Article ingredient introuvable : ' || coalesce(l->>'code', '?');
      end if;
      v_qty := v_q * (1 + coalesce((l->>'parage')::numeric, 0) / 100);
      if v_u is not null and v_u <> v_art.unite then
        v_conv := public.patisgest_convertir(p_client, v_qty, v_u, v_art.unite);
        if v_conv is null then
          raise exception '%', 'Conversion d unite manquante : ' || v_u || ' -> ' || v_art.unite || ' (' || v_art.code || ').';
        end if;
        v_qty := v_conv;
      end if;
      v_qty := round(v_qty * p_scale, 4);
      v_out := v_out || jsonb_build_object(
        'articleId', v_art.id, 'code', v_art.code, 'nom', v_art.nom,
        'qty', v_qty, 'unit', v_art.unite);

    elsif l->>'subVersionId' is not null then
      select rv.rendement_qte, rv.rendement_unite into v_sr, v_su
        from public.recette_versions rv
       where rv.id = (l->>'subVersionId')::uuid and rv.client_id = p_client;
      if not found then raise exception 'Sous-recette introuvable.'; end if;
      v_qty := v_q;
      if v_u is not null and v_u <> v_su then
        v_conv := public.patisgest_convertir(p_client, v_qty, v_u, v_su);
        if v_conv is null then
          raise exception '%', 'Conversion d unite manquante : ' || v_u || ' -> ' || v_su || ' (sous-recette).';
        end if;
        v_qty := v_conv;
      end if;
      if v_sr is null or v_sr <= 0 then raise exception 'Rendement de sous-recette invalide.'; end if;
      v_child_scale := (v_qty / v_sr) * p_scale;
      v_child := public.patisgest_besoins_de_version(p_client, (l->>'subVersionId')::uuid, v_child_scale, p_depth + 1);
      for c in select value from jsonb_array_elements(v_child) loop
        v_out := v_out || c;
      end loop;
    else
      raise exception 'Ingredient sans article ni sous-recette.';
    end if;
  end loop;

  select coalesce(jsonb_agg(sub.x), '[]'::jsonb) into v_out from (
    select jsonb_build_object(
      'articleId', x->>'articleId', 'code', x->>'code', 'nom', x->>'nom',
      'qty', round(sum((x->>'qty')::numeric), 4), 'unit', x->>'unit') as x
      from jsonb_array_elements(v_out) x
     group by x->>'articleId', x->>'code', x->>'nom', x->>'unit'
  ) sub;
  return coalesce(v_out, '[]'::jsonb);
end;
$fn$;
revoke execute on function public.patisgest_besoins_de_version(uuid, uuid, numeric, int) from public, anon, authenticated;

-- ------------------------------------------------------------ creer_of (mis à jour)
-- La boucle d'ingrédients est remplacée par l'appel ci-dessous (voir le
-- corps complet de creer_of dans07-of-production.sql ; seul ce fragment
-- change) :
--
--   v_scale := case when coalesce(v_rendement, 0) > 0 then p_qte_prevue / v_rendement else 1 end;
--   v_besoins := public.patisgest_besoins_de_version(v_client, p_version_id, v_scale, 0);
--
-- Compatibilité : les lignes seed à `code` (sans articleId) restent prises
-- en charge par le helper.

-- ===== 13-rappel-blocage-lots.sql =====
-- =====================================================================
-- Migration 13 — Traçabilité : rapport de rappel & blocage en cascade.
-- Projet : evepzygucfxarpdnflzv (appliquée à distance le 2026-11-17).
--   * lots.bloque_motif  : motif du blocage
--   * rappel_lot         : rapport en cascade (ventes, OFs consommateurs,
--                          transferts départ/arrivée, lots descendants
--                          produits ou transférés, profondeur max3,
--                          ventes des descendants) — lecture tous rôles
--   * bloquer_lot        : blocage avec motif, propagation facultative
--                          aux descendants ; déblocage jamais propagé
--                          (propriétaire + labo)
-- Rejouable.
-- =====================================================================

alter table public.lots add column if not exists bloque_motif text;

create or replace function public.bloquer_lot(
  p_lot_id uuid,
  p_bloque boolean,
  p_motif text,
  p_descendants boolean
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
  v_lot record;
  v_motif text := nullif(trim(coalesce(p_motif, '')), '');
  v_frontier uuid[] := array[p_lot_id];
  v_next uuid[];
  v_visited uuid[] := '{}';
  v_outer uuid;
  v_hit uuid;
  v_m record;
  v_depth int := 0;
  v_touches uuid[] := '{}';
  v_of record;
  v_p jsonb;
begin
  if v_auth is null then raise exception 'Non authentifie.'; end if;
  select u.client_id, u.role::text into v_client, v_role
    from public.utilisateurs u where u.auth_user_id = v_auth limit 1;
  if v_client is null then raise exception 'Compte introuvable.'; end if;
  if v_role not in ('proprietaire','labo') then raise exception 'Role non autorise.'; end if;
  if p_lot_id is null then raise exception 'Lot obligatoire.'; end if;
  if coalesce(p_bloque, false) then
    if v_motif is null or length(v_motif) < 1 or length(v_motif) > 200 then
      raise exception 'Motif de blocage requis (200 max).';
    end if;
  end if;

  select l.id, l.client_id into v_lot from public.lots l where l.id = p_lot_id;
  if not found then raise exception 'Lot introuvable.'; end if;
  if v_lot.client_id <> v_client then raise exception 'Lot hors perimetre.'; end if;

  if coalesce(p_bloque, false) and coalesce(p_descendants, false) then
    -- BFS : miroirs de transfert (source qte<0) + lots produits par les OF
    -- consommateurs, profondeur max3.
    while coalesce(array_length(v_frontier, 1), 0) > 0 and v_depth < 3 loop
      v_next := '{}';
      for v_outer in select unnest(v_frontier) loop
        if v_outer = any(v_visited) then continue; end if;
        v_visited := array_append(v_visited, v_outer);
        v_touches := array_append(v_touches, v_outer);
        for v_m in
          select m.type, m.qte, m.ref from public.mouvements m
           where m.client_id = v_client and m.lot_id = v_outer
        loop
          if v_m.type = 'transfert' and v_m.qte < 0 then
            for v_hit in
              select distinct m2.lot_id from public.mouvements m2
               where m2.client_id = v_client and m2.ref = v_m.ref
                 and m2.type = 'transfert' and m2.lot_id is not null and m2.lot_id <> v_outer
            loop
              if not (v_hit = any(v_visited)) then v_next := array_append(v_next, v_hit); end if;
            end loop;
          elsif v_m.type = 'production' and v_m.qte < 0 then
            select o.id, o.lots_produits into v_of from public.ordres_fabrication o
             where o.client_id = v_client and o.numero = v_m.ref;
            if found and v_of.lots_produits is not null then
              for v_p in select value from jsonb_array_elements(v_of.lots_produits) loop
                begin
                  v_hit := (v_p->>'lotId')::uuid;
                exception when invalid_text_representation then continue;
                end;
                if v_hit is not null and not (v_hit = any(v_visited)) then
                  v_next := array_append(v_next, v_hit);
                end if;
              end loop;
            end if;
          end if;
        end loop;
      end loop;
      v_frontier := v_next;
      v_depth := v_depth + 1;
    end loop;
  else
    v_touches := array[p_lot_id];
  end if;

  if coalesce(p_bloque, false) then
    update public.lots l set bloque = true, bloque_motif = v_motif
     where l.id = any(v_touches) and l.client_id = v_client;
  else
    -- Déblocage : uniquement le lot choisi (jamais propagé).
    update public.lots l set bloque = false, bloque_motif = null
     where l.id = p_lot_id and l.client_id = v_client;
    v_touches := array[p_lot_id];
  end if;

  return jsonb_build_object(
    'lot_id', p_lot_id,
    'bloque', coalesce(p_bloque, false),
    'touches', coalesce(array_length(v_touches, 1), 0));
end;
$$;
revoke execute on function public.bloquer_lot(uuid, boolean, text, boolean) from public, anon;
grant execute on function public.bloquer_lot(uuid, boolean, text, boolean) to authenticated, service_role;

create or replace function public.rappel_lot(p_lot_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_auth uuid := auth.uid();
  v_client uuid;
  v_role text;
  v_lot record;
  v_frontier uuid[] := array[p_lot_id];
  v_next uuid[];
  v_visited uuid[] := '{}';
  v_outer uuid;
  v_hit uuid;
  v_m record;
  v_depth int := 0;
  v_ventes jsonb := '[]'::jsonb;
  v_of_cons jsonb := '[]'::jsonb;
  v_transferts jsonb := '[]'::jsonb;
  v_desc jsonb := '[]'::jsonb;
  v_of_prod jsonb := null;
  v_of record;
  v_t record;
  v_p jsonb;
  v_dir text;
begin
  if v_auth is null then raise exception 'Non authentifie.'; end if;
  select u.client_id, u.role::text into v_client, v_role
    from public.utilisateurs u where u.auth_user_id = v_auth limit 1;
  if v_client is null then raise exception 'Compte introuvable.'; end if;
  if p_lot_id is null then raise exception 'Lot obligatoire.'; end if;

  select l.id, l.numero, l.article_id, l.site_id, l.dlc, l.bloque, l.bloque_motif,
         a.code, a.nom
    into v_lot
    from public.lots l join public.articles a on a.id = l.article_id
   where l.id = p_lot_id and l.client_id = v_client;
  if not found then raise exception 'Lot introuvable.'; end if;

  -- OF producteur du lot (contexte)
  select jsonb_build_object('numero', o.numero, 'statut', o.statut) into v_of_prod
    from public.ordres_fabrication o
   where o.client_id = v_client
     and o.lots_produits @> jsonb_build_array(jsonb_build_object('lotId', p_lot_id::text))
   limit 1;

  while coalesce(array_length(v_frontier, 1), 0) > 0 and v_depth < 3 loop
    v_next := '{}';
    for v_outer in select unnest(v_frontier) loop
      if v_outer = any(v_visited) then continue; end if;
      v_visited := array_append(v_visited, v_outer);
      if v_outer <> p_lot_id then
        v_desc := v_desc || (select coalesce(jsonb_agg(jsonb_build_object(
            'id', l.id, 'numero', l.numero, 'code', a.code, 'nom', a.nom,
            'dlc', l.dlc, 'site_id', l.site_id, 'bloque', l.bloque)), '[]'::jsonb)
          from public.lots l join public.articles a on a.id = l.article_id
         where l.id = v_outer and l.client_id = v_client);
      end if;
      for v_m in
        select m.type, m.qte, m.ref from public.mouvements m
         where m.client_id = v_client and m.lot_id = v_outer
      loop
        if v_m.type = 'vente' then
          v_ventes := v_ventes || (select coalesce(jsonb_agg(jsonb_build_object(
              'ticket', vt.ticket, 'date_vente', vt.date_vente, 'total_ht', vt.total_ht,
              'site_id', vt.site_id)), '[]'::jsonb)
            from public.ventes vt
           where vt.client_id = v_client and vt.ticket = v_m.ref);
        elsif v_m.type = 'production' and v_m.qte < 0 then
          select jsonb_build_object('numero', o.numero, 'statut', o.statut) into v_t
            from public.ordres_fabrication o
           where o.client_id = v_client and o.numero = v_m.ref;
          if found then v_of_cons := v_of_cons || to_jsonb(v_t); end if;
          select o.id, o.lots_produits into v_of from public.ordres_fabrication o
           where o.client_id = v_client and o.numero = v_m.ref;
          if found and v_of.lots_produits is not null then
            for v_p in select value from jsonb_array_elements(v_of.lots_produits) loop
              begin
                v_hit := (v_p->>'lotId')::uuid;
              exception when invalid_text_representation then continue;
              end;
              if v_hit is not null and not (v_hit = any(v_visited)) then
                v_next := array_append(v_next, v_hit);
              end if;
            end loop;
          end if;
        elsif v_m.type = 'transfert' then
          v_dir := case when v_m.qte < 0 then 'depart' else 'arrivee' end;
          if not exists (select 1 from jsonb_array_elements(v_transferts) e
                          where e->>'ref' = v_m.ref and e->>'direction' = v_dir) then
            v_transferts := v_transferts || jsonb_build_object('ref', v_m.ref, 'direction', v_dir);
          end if;
          if v_m.qte < 0 then
            for v_hit in
              select distinct m2.lot_id from public.mouvements m2
               where m2.client_id = v_client and m2.ref = v_m.ref
                 and m2.type = 'transfert' and m2.lot_id is not null and m2.lot_id <> v_outer
            loop
              if not (v_hit = any(v_visited)) then v_next := array_append(v_next, v_hit); end if;
            end loop;
          end if;
        end if;
      end loop;
    end loop;
    v_frontier := v_next;
    v_depth := v_depth + 1;
  end loop;

  -- Ventes des lots descendants (via leurs mouvements de vente)
  declare
    v_desc_ventes jsonb := '[]'::jsonb;
    v_d uuid;
  begin
    for v_d in select unnest(v_visited) loop
      if v_d = p_lot_id then continue; end if;
      v_desc_ventes := v_desc_ventes || (select coalesce(jsonb_agg(jsonb_build_object(
          'ticket', vt.ticket, 'date_vente', vt.date_vente, 'total_ht', vt.total_ht,
          'code', a.code, 'nom', a.nom)), '[]'::jsonb)
        from public.mouvements m
        join public.ventes vt on vt.client_id = m.client_id and vt.ticket = m.ref
        join public.articles a on a.id = m.article_id
       where m.client_id = v_client and m.lot_id = v_d and m.type = 'vente');
    end loop;
    return jsonb_build_object(
      'lot', jsonb_build_object(
        'id', v_lot.id, 'numero', v_lot.numero, 'code', v_lot.code, 'nom', v_lot.nom,
        'dlc', v_lot.dlc, 'site_id', v_lot.site_id,
        'bloque', v_lot.bloque, 'bloque_motif', v_lot.bloque_motif),
      'of_producteur', v_of_prod,
      'ventes', coalesce(v_ventes, '[]'::jsonb),
      'of_consigneurs', coalesce(v_of_cons, '[]'::jsonb),
      'transferts', coalesce(v_transferts, '[]'::jsonb),
      'descendants', coalesce(v_desc, '[]'::jsonb),
      'ventes_descendants', coalesce(v_desc_ventes, '[]'::jsonb));
  end;
end;
$$;
revoke execute on function public.rappel_lot(uuid) from public, anon;
grant execute on function public.rappel_lot(uuid) to authenticated, service_role;

-- ===== 14-cake-edition-cgv-ticket.sql =====
-- =====================================================================
-- Migration 14 — Cake Design complet : édition, preuve CGV, TVA, ticket.
-- Projet : evepzygucfxarpdnflzv (appliquée à distance le 2026-11-17).
--   * cakes.tva_pct / cgv_accepted_at / cgv_version : TVA configurable et
--     preuve d'acceptation des CGV horodatée + version
--   * editer_cake  : édition d'un devis (statut 'devis' uniquement —
--                    verrouillé ensuite), régénère le rétroplanning
--   * accepter_cgv : enregistre l'acceptation (tous les rôles, comme
--                    creer_cake)
--   * Paiements/transitions : déjà couverts par evoluer_cake (09).
--   * Ticket imprimable : UI (cake-ticket.tsx, format80 mm).
-- Rejouable.
-- =====================================================================

alter table public.cakes add column if not exists tva_pct numeric not null default 0;
alter table public.cakes add column if not exists cgv_accepted_at timestamptz;
alter table public.cakes add column if not exists cgv_version text;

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
as $$
declare
  v_auth uuid := auth.uid();
  v_client uuid;
  v_role text;
  c record;
  v_opts jsonb := '[]'::jsonb;
  o jsonb;
  v_nom text;
  v_cout numeric;
  v_min int;
begin
  if v_auth is null then raise exception 'Non authentifie.'; end if;
  select u.client_id, u.role::text into v_client, v_role
    from public.utilisateurs u where u.auth_user_id = v_auth limit 1;
  if v_client is null then raise exception 'Compte introuvable.'; end if;
  if v_role not in ('proprietaire','labo','vendeur') then raise exception 'Role non autorise.'; end if;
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
  if c.statut <> 'devis' then
    raise exception 'Edition possible uniquement depuis le devis (statut actuel : %).', c.statut;
  end if;

  update public.cakes k set
    client_nom = trim(p_client_nom),
    telephone = nullif(trim(coalesce(p_telephone, '')), ''),
    date_event = p_date_event,
    retro = jsonb_build_array(
      jsonb_build_object('date', p_date_event - 3, 'task', 'Valider le devis', 'done', false),
      jsonb_build_object('date', p_date_event - 1, 'task', 'Préparer structure + crémage', 'done', false),
      jsonb_build_object('date', p_date_event, 'task', 'Décorer + livrer', 'done', false)),
    nb_parts = p_nb_parts,
    prix_ht = p_prix_ht,
    tva_pct = p_tva_pct,
    options = coalesce(nullif(v_opts, '[]'::jsonb), k.options),
    notes = nullif(trim(coalesce(p_notes, '')), '')
   where k.id = p_id
   returning k.numero, k.prix_ht, k.tva_pct into c;

  return jsonb_build_object('cake_id', p_id, 'numero', c.numero, 'prix_ht', c.prix_ht, 'tva_pct', c.tva_pct);
end;
$$;
revoke execute on function public.editer_cake(uuid, text, text, date, int, numeric, numeric, text, jsonb) from public, anon;
grant execute on function public.editer_cake(uuid, text, text, date, int, numeric, numeric, text, jsonb) to authenticated, service_role;

create or replace function public.accepter_cgv(p_id uuid, p_version text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_auth uuid := auth.uid();
  v_client uuid;
  v_role text;
  c record;
begin
  if v_auth is null then raise exception 'Non authentifie.'; end if;
  select u.client_id, u.role::text into v_client, v_role
    from public.utilisateurs u where u.auth_user_id = v_auth limit 1;
  if v_client is null then raise exception 'Compte introuvable.'; end if;
  if v_role not in ('proprietaire','labo','vendeur') then raise exception 'Role non autorise.'; end if;
  if p_version is null or length(trim(p_version)) < 1 or length(trim(p_version)) > 50 then
    raise exception 'Version des CGV requise (50 max).';
  end if;
  select k.* into c from public.cakes k where k.id = p_id for update;
  if not found then raise exception 'Devis introuvable.'; end if;
  if c.client_id <> v_client then raise exception 'Devis hors perimetre.'; end if;
  update public.cakes k set
    cgv = true,
    cgv_accepted_at = now(),
    cgv_version = trim(p_version)
   where k.id = p_id;
  return jsonb_build_object('cake_id', p_id, 'cgv', true, 'version', trim(p_version));
end;
$$;
revoke execute on function public.accepter_cgv(uuid, text) from public, anon;
grant execute on function public.accepter_cgv(uuid, text) to authenticated, service_role;

-- ===== 15-parametres-couts.sql =====
-- =====================================================================
-- Migration 15 — Paramètres de coûts (Sprint3, RC-04).
-- Projet : evepzygucfxarpdnflzv (appliquée à distance le 2026-11-17).
--   * parametres_couts :1 ligne par tenant — taux horaire + charges %,
--     entrées de la MO chargée RC-04 = (min ÷ 60) × taux × (1 + charges %).
--   * Fiche de coût RC-01..RC-10 : lib cost-sheet.ts + tests (10 recettes
--     de référence au centime) — calcul côté app, aucune RPC.
--   * Caisse hors-ligne : file localStorage + idempotence par ticket
--     (vendre_article, migration06) — pas de DDL.
-- Rejouable.
-- =====================================================================

create table if not exists public.parametres_couts (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null unique references public.clients(id) on delete cascade,
  taux_horaire numeric not null default 0,
  charges_pct numeric not null default 0,
  updated_at timestamptz not null default now(),
  constraint pc_taux_positif check (taux_horaire >= 0 and taux_horaire <= 1000000),
  constraint pc_charges_positif check (charges_pct >= 0 and charges_pct <= 1000)
);
alter table public.parametres_couts enable row level security;
create policy select_pc on public.parametres_couts for select using (client_id = public.patisgest_mon_client());
create policy insert_pc on public.parametres_couts for insert to authenticated with check (client_id = public.patisgest_mon_client() and public.patisgest_mon_role() in ('proprietaire','labo'));
create policy update_pc on public.parametres_couts for update to authenticated using (client_id = public.patisgest_mon_client() and public.patisgest_mon_role() in ('proprietaire','labo')) with check (client_id = public.patisgest_mon_client() and public.patisgest_mon_role() in ('proprietaire','labo'));

-- ===== 16-creer-of-idempotent.sql =====
-- =====================================================================
-- Migration 16 — Idempotence de creer_of (Sprint4 : file OF hors-ligne).
-- Projet : evepzygucfxarpdnflzv (appliquée à distance le 2026-11-17).
--   * ordres_fabrication.client_ref : référence fournie par le client
--     (file hors-ligne) — index unique partiel par tenant : resynchroniser
--     la file ne crée jamais2 OF (réponse duplicate:true).
--   * creer_of(..., p_client_ref) : avant insertion, retourne l'OF
--     existant si le client_ref est déjà connu.
-- Rejouable. Le corps complet ci-dessous =07-of-production.sql mis à jour.
-- =====================================================================

alter table public.ordres_fabrication add column if not exists client_ref text;
create unique index if not exists ofs_client_ref_uniq
  on public.ordres_fabrication (client_id, client_ref) where client_ref is not null;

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

  -- Idempotence hors-ligne : un meme client_ref ne cre jamais2 OF
  -- (resynchronisation de la file sans reseau ->0 doublon).
  if p_client_ref is not null and length(p_client_ref) between 1 and 64 then
    select o.id, o.numero, o.besoins into v_of_id, v_numero, v_besoins
      from public.ordres_fabrication o
     where o.client_id = v_client and o.client_ref = p_client_ref
     limit 1;
    if v_of_id is not null then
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
  if v_ingredients is null or jsonb_typeof(v_ingredients) <> 'array'
     or jsonb_array_length(v_ingredients) = 0 then
    raise exception 'Recette sans ingredients.';
  end if;
  if v_produit is null then
    raise exception 'Produit de la famille introuvable.';
  end if;

  v_scale := case when coalesce(v_rendement, 0) > 0 then p_qte_prevue / v_rendement else 1 end;

  -- Besoins etendus cote serveur : articles (avec parage + conversions
  -- d'unites) OU sous-recettes en version figee (profondeur max3), doublons
  -- fusionnes. Le client ne fournit jamais les besoins.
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
     consommations, manquants, lots_produits, cout_reel, client_ref)
  values
    (v_client, v_famille, p_version_id, p_site_id, v_numero, p_qte_prevue,
     0, p_date_prevue, null, 'planifie', v_snapshot, v_besoins,
     '[]'::jsonb, '[]'::jsonb, '[]'::jsonb, 0,
     nullif(trim(coalesce(p_client_ref, '')), ''))
  returning id into v_of_id;

  return jsonb_build_object('of_id', v_of_id, 'numero', v_numero,
    'besoins', v_besoins, 'duplicate', false);
end;
$$;

-- ===== 17-confidentialite-couts-rls.sql =====
-- =====================================================================
-- Migration 17 — Confidentialité des coûts (revue indépendante 2026-11-17).
--
-- Problème mesuré avant cette migration, avec le JWT d'un compte VENDEUR :
--   select count(*) from public.parametres_couts;   -- 1  (taux horaire + charges)
--   select mo_min from public.recette_versions;     -- 30.00, energie, frais generaux
-- Les policies SELECT ne filtraient que le TENANT, jamais le ROLE : la
-- structure de coût (RC-01..RC-10) était lisible via l'API REST.
-- SPRINT2.md le signalait déjà ; « RLS3 » dans SPRINT3.md désignait
-- seulement 3 policies, pas une restriction par rôle.
--
-- Décision (cahier RG-15.2) : propriétaire + labo lisent les coûts ;
-- le vendeur encaisse et ne voit que des prix de vente.
--
-- Effets de bord traités ici :
--   * creer_of(uuid,uuid,numeric,date) — 4 args, surcharge historique
--     encore exécutable par `anon` et contournant l'idempotence client_ref
--     de la migration 16 : supprimée (l'app n'appelle que la version 5 args).
--   * rls_auto_enable() — utilitaire de DDL exposé à anon/authenticated :
--     révoqué.
-- Principe : `revoke all on function` d'abord, pour ne laisser aucun droit
-- résiduel hérité de PUBLIC.
-- Rejouable (drop policy if exists / create or replace).
-- =====================================================================

-- ---------------------------------------------------------------- RLS coûts
-- parametres_couts : taux horaire + charges % (RC-04)
drop policy if exists select_pc on public.parametres_couts;
create policy select_pc on public.parametres_couts
  for select to authenticated using (
    client_id = public.patisgest_mon_client()
    and public.patisgest_mon_role() in ('proprietaire', 'labo'));

-- recette_versions : mo_min, energie, emballage, frais_generaux, cuisson_perte_pct
drop policy if exists recette_versions_tenant_read on public.recette_versions;
create policy recette_versions_cost_read on public.recette_versions
  for select to authenticated using (
    client_id in (select u.client_id from public.utilisateurs u
                   where u.auth_user_id = auth.uid())
    and public.patisgest_mon_role() in ('proprietaire', 'labo'));

-- ------------------------------------------------- RPC simuler_recette
-- SECURITY DEFINER : elle contourne la RLS, donc elle doit vérifier le rôle
-- elle-même. Corps inchangé (relevé sur la base le 2026-11-17), + garde rôle.
create or replace function public.simuler_recette(p_produit_id uuid, p_qte numeric)
returns jsonb
language plpgsql
stable security definer
set search_path = ''
as $fn$
declare
  v_auth uuid := auth.uid();
  v_client uuid;
  v_role text;
  v_fam record;
  v_ver record;
  v_scale numeric;
begin
  if v_auth is null then raise exception 'Non authentifie.'; end if;
  select u.client_id, u.role::text into v_client, v_role
    from public.utilisateurs u where u.auth_user_id = v_auth limit 1;
  if v_client is null then raise exception 'Compte introuvable.'; end if;
  -- Simuler une recette, c'est lire sa structure de coût.
  if v_role not in ('proprietaire', 'labo') then
    raise exception 'Role non autorise : simulation reservee aux roles proprietaire et labo.';
  end if;
  if p_produit_id is null then raise exception 'Produit obligatoire.'; end if;
  if p_qte is null or p_qte <= 0 or p_qte > 100000000 then
    raise exception 'Quantite invalide.';
  end if;

  select rf.id, rf.code, rf.nom into v_fam
    from public.recette_familles rf
   where rf.client_id = v_client and rf.produit_id = p_produit_id
   limit 1;
  if not found then raise exception 'Aucune recette pour ce produit.'; end if;

  select rv.id, rv.version, rv.rendement_qte, rv.rendement_unite, rv.ingredients into v_ver
    from public.recette_versions rv
   where rv.famille_id = v_fam.id and rv.active = true
   limit 1;
  if not found then raise exception 'Aucune version active pour ce produit.'; end if;
  if v_ver.rendement_qte is null or v_ver.rendement_qte <= 0 then
    raise exception 'Rendement invalide.';
  end if;

  v_scale := p_qte / v_ver.rendement_qte;
  return jsonb_build_object(
    'famille', jsonb_build_object('code', v_fam.code, 'nom', v_fam.nom),
    'version', v_ver.version,
    'rendement_qte', v_ver.rendement_qte,
    'rendement_unite', v_ver.rendement_unite,
    'scale', round(v_scale, 6),
    'besoins', public.patisgest_besoins_de_version(v_client, v_ver.id, v_scale, 0));
end;
$fn$;
revoke all on function public.simuler_recette(uuid, numeric) from public, anon, authenticated;
grant execute on function public.simuler_recette(uuid, numeric) to authenticated, service_role;

-- ---------------------------------------- Surcharge creer_of obsolète (4 args)
-- La migration 16 a livré creer_of(...,p_client_ref). L'ancienne signature
-- restait joignable (y compris par `anon`) et créait un OF sans idempotence.
-- rejeu: surcharge 4 args absente
-- rejeu: surcharge 4 args absente

-- creer_of 5 args : n'était accordée qu'à authenticated, mais l'ACL portait
-- aussi le droit par défaut `=X` (PUBLIC), que `anon` héritait -> révoqué.
revoke execute on function public.creer_of(uuid, uuid, numeric, date, text) from public;
