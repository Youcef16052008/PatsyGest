    for r in
      select l.id, l.qte_rest, l.numero
        from public.lots l
       where l.client_id = v_client
         and l.article_id = v_art.id
         and l.site_id = p_site_id
         and not l.bloque
         and l.qte_rest > 0
         and (l.dlc is null or l.dlc >= (now() at time zone 'Africa/Algiers')::date)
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
    v_total_ht := v_total_ht + v_line_ht;
    v_total_ttc := v_total_ttc + v_line_ttc;

    v_lignes_out := v_lignes_out || jsonb_build_object(
      'articleId', v_art.id,
      'code', v_art.code,
      'nom', v_art.nom,
      'qty', v_item.qte,
      'pu', v_art.pv_ht,
      'tva', v_art.tva,
      'totalHT', v_line_ht,
      'totalTTC', v_line_ttc,
      'lots', v_consumed,
      'missing', v_line_missing
    );
  end loop;

  update public.ventes v
     set lignes = v_lignes_out,
         manquants = v_manquants,
         total_ht = round(v_total_ht, 2),
         total_ttc = round(v_total_ttc, 2)
   where v.id = v_sale_id;

  return jsonb_build_object(
    'sale_id', v_sale_id,
    'numero', v_numero,
    'duplicate', false,
    'missing', v_missing_total,
    'totalHT', round(v_total_ht, 2),
    'totalTTC', round(v_total_ttc, 2),
    'modePaiement', v_mode,
    'lines', jsonb_array_length(v_lignes_out),
    'lots', v_all_lots
  );

end;
$function$;
revoke all on function public.vendre_panier(uuid, jsonb, text, text) from public, anon, authenticated;
grant execute on function public.vendre_panier(uuid, jsonb, text, text) to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 8. `enregistrer_avoir_article` : site autorisé + jamais de remise en stock
--    dans un lot bloqué ou périmé.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.enregistrer_avoir_article(p_vente_id uuid, p_mode text, p_motif text, p_qte numeric, p_article_id uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_auth uuid := auth.uid();
  v_client uuid;
  v_role text;
  v_email text;
  v_vente record;
  v_article record;
  v_article_cible uuid;
  v_vendu numeric := 0;
  v_deja numeric := 0;
  v_qte numeric := round(coalesce(p_qte, 0), 4);
  v_motif text := btrim(coalesce(p_motif, ''));
  v_lot_id uuid;
  v_pu numeric := 0;
  v_tva numeric := 0;
  v_ht numeric := 0;
  v_ttc numeric := 0;
  v_lot_cree boolean := false;
  v_numero text;
  v_avoir uuid;
  v_today date := (now() at time zone 'Africa/Algiers')::date;
begin
  if v_auth is null then
    raise exception 'Non authentifie.';
  end if;

  if public.patisgest_mon_role() = 'labo' then
    raise exception 'Reserve au comptoir.' using errcode = '42501';
  end if;
  perform public.patisgest_exiger_modules(array['caisse']);

  select u.client_id, u.role::text, u.email into v_client, v_role, v_email
    from public.utilisateurs u
   where u.auth_user_id = v_auth
   limit 1;
  if v_client is null then
    raise exception 'Compte introuvable.';
  end if;
  if v_role not in ('proprietaire', 'vendeur') then
    raise exception 'Role non autorise a enregistrer un avoir.' using errcode = '42501';
  end if;

  if p_mode is null or p_mode not in ('remise_en_stock', 'destruction') then
    raise exception 'Mode d''avoir invalide : remise en stock ou destruction.';
  end if;
  if length(v_motif) < 3 or length(v_motif) > 500 then
    raise exception 'Motif obligatoire (3 a 500 caracteres).';
  end if;
  if v_qte <= 0 or v_qte > 100000000 then
    raise exception 'Quantite d''avoir invalide.';
  end if;
  if p_vente_id is null then
    raise exception 'Vente obligatoire.';
  end if;

  -- Verrou de ligne sur la vente : sérialise les avoirs concurrents sur un même ticket.
  select v.id, v.client_id, v.site_id, v.lignes into v_vente
    from public.ventes v
   where v.id = p_vente_id
   for update;
  if v_vente.id is null then
    raise exception 'Vente introuvable.';
  end if;
  if v_vente.client_id <> v_client then
    raise exception 'Vente hors perimetre.';
  end if;
  -- Migration 59 : un avoir ne peut porter que sur une vente d'un site autorise.
  if not public.patisgest_site_autorise(v_vente.site_id) then
    raise exception 'Site non autorise pour ce compte.' using errcode = '42501';
  end if;

  if p_article_id is not null then
    select (l->>'articleId')::uuid into v_article_cible
      from jsonb_array_elements(v_vente.lignes) l
     where (l->>'articleId')::uuid = p_article_id
     limit 1;
    if v_article_cible is null then
      raise exception 'Article absent de cette vente.';
    end if;
  else
    select (l->>'articleId')::uuid into v_article_cible
      from jsonb_array_elements(v_vente.lignes) l
     limit 1;
    if v_article_cible is null then
      raise exception 'Vente sans ligne : avoir impossible.';
    end if;
  end if;

  select a.id, a.client_id, a.nom into v_article
    from public.articles a
   where a.id = v_article_cible;
  if v_article.client_id is null or v_article.client_id <> v_client then
    raise exception 'Article de la vente hors perimetre.';
  end if;

  select coalesce(sum((l->>'qty')::numeric), 0) into v_vendu
    from jsonb_array_elements(v_vente.lignes) l
   where (l->>'articleId')::uuid = v_article.id;

  select coalesce(sum(a.qte), 0) into v_deja
    from public.avoirs a
   where a.vente_id = v_vente.id and a.article_id = v_article.id;

  if v_deja + v_qte > v_vendu then
    raise exception 'Quantite d''avoir superieure a la quantite vendue (% vendu, % deja rendu).',
      v_vendu, v_deja;
  end if;

  if p_mode = 'remise_en_stock' then
    select (lot->>'lotId')::uuid into v_lot_id
      from jsonb_array_elements(v_vente.lignes) l,
           lateral jsonb_array_elements(coalesce(l->'lots', '[]'::jsonb)) lot
     where (l->>'articleId')::uuid = v_article.id
     limit 1;

    if v_lot_id is not null then
      perform 1 from public.lots l
       where l.id = v_lot_id and l.client_id = v_client and l.site_id = v_vente.site_id
         and not l.bloque
         and (l.dlc is null or l.dlc >= (now() at time zone 'Africa/Algiers')::date)
       for update;
      if not found then
        v_lot_id := null;
      end if;
    end if;

    if v_lot_id is not null then
      update public.lots l
         set qte_rest = l.qte_rest + v_qte
       where l.id = v_lot_id;
    else
      v_numero := 'RET-' || to_char(now() at time zone 'Africa/Algiers', 'YYMMDDHH24MISS') || '-' ||
                  substr(md5(v_auth::text || clock_timestamp()::text || gen_random_uuid()::text), 1, 6);
      insert into public.lots (client_id, article_id, site_id, numero, qte_init, qte_rest, pu, date_reception, ref)
      values (v_client, v_article.id, v_vente.site_id, v_numero, v_qte, v_qte, 0, v_today, 'Retour client')
      returning id into v_lot_id;
      v_lot_cree := true;
    end if;

    insert into public.mouvements (client_id, article_id, lot_id, site_id, type, qte, pu, ref, motif)
    values (v_client, v_article.id, v_lot_id, v_vente.site_id, 'avoir_remise', v_qte, 0,
            p_vente_id::text, 'Retour client : ' || v_motif);
  else
    insert into public.mouvements (client_id, article_id, lot_id, site_id, type, qte, pu, ref, motif)
    values (v_client, v_article.id, null, v_vente.site_id, 'avoir_destruction', -v_qte, 0,
            p_vente_id::text, 'Destruction : ' || v_motif);
  end if;

  select coalesce((l->>'pu')::numeric, 0), coalesce((l->>'tva')::numeric, 0)
    into v_pu, v_tva
    from jsonb_array_elements(v_vente.lignes) l
   where (l->>'articleId')::uuid = v_article.id
   limit 1;
  v_pu := coalesce(v_pu, 0);
  v_tva := coalesce(v_tva, 0);
  -- Aligné sur `vendre_panier` (migration 53) : arrondi direct sur qte * pu * (1 + tva/100).
  v_ht := round(v_qte * v_pu, 2);
  v_ttc := round(v_qte * v_pu * (1 + v_tva / 100), 2);

  v_numero := 'AV-' || to_char(now() at time zone 'Africa/Algiers', 'YYMMDDHH24MISS') || '-' ||
              substr(md5(v_auth::text || clock_timestamp()::text || gen_random_uuid()::text), 1, 6);
  insert into public.avoirs (client_id, vente_id, site_id, article_id, numero, qte, mode, motif,
                             pu_ht, tva_pct, total_ht, total_ttc,
                             lot_id, lot_retour_cree, acteur_id, acteur_email)
  values (v_client, v_vente.id, v_vente.site_id, v_article.id, v_numero, v_qte, p_mode, v_motif,
          v_pu, v_tva, v_ht, v_ttc,
          v_lot_id, v_lot_cree, v_auth, v_email)
  returning id into v_avoir;

  return jsonb_build_object(
    'avoir_id', v_avoir,
    'numero', v_numero,
    'mode', p_mode,
    'qte', v_qte,
    'total_ht', v_ht,
    'total_ttc', v_ttc,
    'article', v_article.nom,
    'article_id', v_article.id,
    'lot_id', v_lot_id,
    'lot_retour_cree', v_lot_cree
  );
end;
$function$;
revoke all on function public.enregistrer_avoir_article(uuid, text, text, numeric, uuid) from public, anon, authenticated;
grant execute on function public.enregistrer_avoir_article(uuid, text, text, numeric, uuid) to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 9. `creer_of` : idempotence robuste et site autorisé.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.creer_of(p_version_id uuid, p_site_id uuid, p_qte_prevue numeric, p_date_prevue date, p_client_ref text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
  v_cle text;
  v_existant record;
  b jsonb;
begin perform public.patisgest_exiger_modules(string_to_array('production', '|'));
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

  -- Migration 59 : le site est verifie AVANT l'idempotence, sinon un rejeu
  -- renverrait l'identifiant d'un OF d'un site non autorise.
  select s.client_id into v_site_client from public.sites s where s.id = p_site_id;
  if v_site_client is null then
    raise exception 'Site introuvable.';
  end if;
  if v_site_client <> v_client then
    raise exception 'Site hors perimetre.';
  end if;
  if not public.patisgest_site_autorise(p_site_id) then
    raise exception 'Site non autorise pour ce compte.' using errcode = '42501';
  end if;

  -- Idempotence hors-ligne : un meme client_ref ne cree jamais 2 OF.
  -- Migration 59 : verrou consultatif + comparaison stricte du contenu.
  -- Avant, deux appels concurrents renvoyaient un 23505, et rejouer la meme
  -- reference avec une autre recette renvoyait silencieusement l'ancien OF.
  v_cle := nullif(trim(coalesce(p_client_ref, '')), '');
  if v_cle is not null and length(v_cle) between 1 and 64 then
    perform pg_catalog.pg_advisory_xact_lock(
      pg_catalog.hashtextextended(v_client::text || ':of:' || v_cle, 0)
    );
    select o.id, o.numero, o.besoins, o.version_id, o.site_id,
           o.qte_prevue, o.date_prevue
      into v_existant
      from public.ordres_fabrication o
     where o.client_id = v_client and o.client_ref = v_cle
     limit 1;
    if v_existant.id is not null then
      if v_existant.version_id is distinct from p_version_id
         or v_existant.site_id is distinct from p_site_id
         or v_existant.qte_prevue is distinct from p_qte_prevue
         or v_existant.date_prevue is distinct from p_date_prevue then
        raise exception 'Reference OF deja utilisee pour un autre ordre.' using errcode = 'P0001';
      end if;
      return jsonb_build_object('of_id', v_existant.id, 'numero', v_existant.numero,
        'besoins', coalesce(v_existant.besoins, '[]'::jsonb), 'duplicate', true);
    end if;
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
     v_cle)
  returning id into v_of_id;

  return jsonb_build_object('of_id', v_of_id, 'numero', v_numero,
    'besoins', v_besoins, 'duplicate', false);
end;
$function$;
revoke all on function public.creer_of(uuid, uuid, numeric, date, text) from public, anon, authenticated;
grant execute on function public.creer_of(uuid, uuid, numeric, date, text) to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 10. Restauration : tables manquantes + client_id obligatoire.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.patisgest_restaurer_sauvegarde_interne(p_dump jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_auth   uuid := auth.uid();
  v_client uuid;
  v_role   text;
  v_tbl    text;
  v_lignes jsonb;
  v_lu     int;
  v_n      int;
  v_insere jsonb := '{}'::jsonb;
  v_ignore jsonb := '{}'::jsonb;
  -- Liste fermée : v_tbl ne vient jamais de l'entrée utilisateur, donc %I est sûr.
  v_ordre  text[] := array[
    'sites','fournisseurs','articles','conversions','parametres_couts',
    'recette_familles','recette_versions','lots','mouvements','historique_prix',
    'bons_commande','ordres_fabrication','ventes','z_imports','clotures',
    'transferts','demandes_reassort','cakes','releve_temperatures','nettoyages',
    'non_conformites','taches_planning',
    -- Migration 59 : tables metier ajoutees par les migrations 41..51 et
    -- jusque-la perdues en silence a la restauration.
    'avoirs','credits_clients','recettes_libres','notifications_patron',
    'demandes_donnees','connectivite_alertes'
  ];
begin
  if v_auth is null then raise exception 'Non authentifie.'; end if;
  select u.client_id, u.role::text into v_client, v_role
    from public.utilisateurs u where u.auth_user_id = v_auth limit 1;
  if v_client is null then raise exception 'Compte introuvable.'; end if;
  if v_role is distinct from 'proprietaire' then
    raise exception 'Role non autorise : restauration reservee au proprietaire.';
  end if;
  if p_dump is null or jsonb_typeof(p_dump) <> 'object' then
    raise exception 'Sauvegarde illisible.';
  end if;
  if p_dump->>'version' is distinct from '1' then
    raise exception 'Version de sauvegarde non prise en charge (attendue : 1).';
  end if;
  if p_dump->>'client_id' is distinct from v_client::text then
    raise exception 'Cette sauvegarde appartient a un autre etablissement.';
  end if;
  if jsonb_typeof(p_dump->'tables') <> 'array' then
    raise exception 'Sauvegarde sans tables.';
  end if;
  if not exists (select 1 from public.clients where id = v_client) then
    raise exception 'Etablissement introuvable : creez la fiche client avant de restaurer.';
  end if;

  perform public.patisgest_verifier_references_tenant_dump(p_dump, v_client);
  foreach v_tbl in array v_ordre loop
    select t->'lignes' into v_lignes
      from jsonb_array_elements(p_dump->'tables') t
     where t->>'table' = v_tbl;
    if v_lignes is null or jsonb_typeof(v_lignes) <> 'array' or jsonb_array_length(v_lignes) = 0 then
      continue;
    end if;

    -- Migration 59 : le client_id est OBLIGATOIRE sur toute table cloisonnee.
    -- Avant, une ligne sans cle passait la garde et etait inseree telle quelle.
    if v_tbl <> 'clients' and exists (
      select 1 from jsonb_array_elements(v_lignes) l
       where coalesce(l->>'client_id', '') <> v_client::text
    ) then
      raise exception 'Ligne sans client_id valide dans la table % : restauration refusee.', v_tbl;
    end if;

    v_lu := jsonb_array_length(v_lignes);
    execute format(
      'insert into public.%I select r.* from jsonb_populate_recordset(null::public.%I, $1) r on conflict do nothing',
      v_tbl, v_tbl
    ) using v_lignes;
    get diagnostics v_n = row_count;

    v_insere := v_insere || jsonb_build_object(v_tbl, v_n);
    if v_lu - v_n > 0 then
      v_ignore := v_ignore || jsonb_build_object(v_tbl, v_lu - v_n);
    end if;
  end loop;

  return jsonb_build_object('insere', v_insere, 'ignore', v_ignore);
end;
$function$;
revoke all on function public.patisgest_restaurer_sauvegarde_interne(jsonb) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 11. Loi 18-07 : export étendu et anonymisation normalisée.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.exporter_donnees_personnelles()
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_auth uuid := auth.uid();
  v_client uuid;
  v_role text;
  v_out jsonb;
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
    raise exception 'Export reserve au proprietaire.';
  end if;

  select jsonb_build_object(
    'genere_le', now(),
    'commandes', coalesce((
      select jsonb_agg(jsonb_build_object(
        'numero', c.numero,
        'client_nom', c.client_nom,
        'telephone', c.telephone,
        'date_evenement', c.date_event,
        'parts', c.nb_parts,
        'montant_ht', c.prix_ht,
        'statut', c.statut
      ) order by c.date_event desc)
        from public.cakes c where c.client_id = v_client
    ), '[]'::jsonb),
    'credits_clients', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', cc.id,
        'nom_debiteur', cc.nom_debiteur,
        'telephone', cc.telephone,
        'type_compte', cc.type_compte,
        'montant_total_da', cc.montant_total_da,
        'montant_regle_da', cc.montant_regle_da,
        'statut', cc.statut,
        'cree_le', cc.created_at
      ) order by cc.created_at desc)
        from public.credits_clients cc where cc.client_id = v_client
    ), '[]'::jsonb),
    'comptes_utilisateurs', coalesce((
      select jsonb_agg(jsonb_build_object(
        'email', u.email,
        'role', u.role,
        'cree_le', u.created_at
      ) order by u.created_at)
        from public.utilisateurs u where u.client_id = v_client
    ), '[]'::jsonb),
    -- Migration 59 (Loi 18-07) : les alertes de connectivite et les
    -- notifications du patron contiennent des noms et des numeros de
    -- telephone ; elles manquaient au droit d'acces. (`credits_clients` y
    -- est depuis la migration 58 : ce point du rapport etait deja corrige.)
    'connectivite_alertes', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', ca.id,
        'utilisateur_nom', ca.utilisateur_nom,
        'telephone_cible', ca.telephone_cible,
        'statut', ca.statut,
        'cree_le', ca.created_at
      ) order by ca.created_at desc)
        from public.connectivite_alertes ca where ca.client_id = v_client
    ), '[]'::jsonb),
    'notifications_patron', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', n.id,
        'auteur_nom', n.auteur_nom,
        'nom_produit', n.nom_produit,
        'prix_saisi_da', n.prix_saisi_da,
        'traite_statut', n.traite_statut,
        'cree_le', n.created_at
      ) order by n.created_at desc)
        from public.notifications_patron n where n.client_id = v_client
    ), '[]'::jsonb)
  ) into v_out;

  insert into public.demandes_donnees (client_id, reference, type, motif, cible, lignes_affectees, acteur_id)
  values (v_client,
          'EXP-' || to_char(now() at time zone 'Africa/Algiers', 'YYMMDDHH24MISS') || '-' || substr(md5(gen_random_uuid()::text), 1, 6),
          'export',
          'Export des donnees personnelles de l etablissement', 'etablissement',
          jsonb_array_length(coalesce(v_out->'commandes', '[]'::jsonb))
            + jsonb_array_length(coalesce(v_out->'credits_clients', '[]'::jsonb)),
          v_auth)
  on conflict (client_id, reference) do nothing;

  return v_out;
end;
$function$;
revoke all on function public.exporter_donnees_personnelles() from public, anon;
grant execute on function public.exporter_donnees_personnelles() to authenticated;

CREATE OR REPLACE FUNCTION public.anonymiser_client(p_numero_commande text, p_motif text, p_reference text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_auth uuid := auth.uid();
  v_client uuid;
  v_role text;
  v_motif text := btrim(coalesce(p_motif, ''));
  v_ref text := btrim(coalesce(p_reference, ''));
  v_numero text := btrim(coalesce(p_numero_commande, ''));
  v_tel text;
  v_touche integer := 0;
  v_n integer := 0;
  v_credits_n integer := 0;
  v_demande uuid;
begin
  if v_auth is null then raise exception 'Non authentifie.'; end if;
  select u.client_id, u.role::text into v_client, v_role
    from public.utilisateurs u where u.auth_user_id = v_auth limit 1;
  if v_client is null then raise exception 'Compte introuvable.'; end if;
  if v_role <> 'proprietaire' then raise exception 'Anonymisation reservee au proprietaire.'; end if;
  if length(v_motif) < 3 then raise exception 'Motif obligatoire.'; end if;
  if length(v_ref) < 3 then raise exception 'Reference de la demande obligatoire.'; end if;
  if v_numero = '' then raise exception 'Commande a anonymiser obligatoire.'; end if;

  select nullif(regexp_replace(coalesce(c.telephone, ''), '\D', '', 'g'), '') into v_tel
    from public.cakes c
   where c.client_id = v_client and c.numero = v_numero
   limit 1;

  update public.cakes c
     set client_nom = 'Client anonymise (' || v_ref || ')',
         telephone = null
   where c.client_id = v_client and c.numero = v_numero;
  get diagnostics v_n = row_count;
  v_touche := v_touche + v_n;
  if v_n = 0 then
    raise exception 'Commande introuvable.';
  end if;

  -- Migration 59 : comparer les 9 derniers chiffres. Avant, un numero saisi
  -- 0550123456 d'un cote et +213550123456 de l'autre ne correspondait pas
  -- et le credit restait nominatif (echec silencieux du droit a l'effacement).
  v_tel := right(v_tel, 9);
  if v_tel is not null and length(v_tel) = 9 then
    update public.credits_clients cc
       set nom_debiteur = 'Client anonymise (' || v_ref || ')',
           telephone = '',
           updated_at = now()
     where cc.client_id = v_client
       and right(regexp_replace(coalesce(cc.telephone, ''), '\D', '', 'g'), 9) = v_tel;
    get diagnostics v_credits_n = row_count;
    v_touche := v_touche + v_credits_n;
  end if;

  insert into public.demandes_donnees (client_id, reference, type, motif, cible, lignes_affectees, acteur_id)
  values (v_client, v_ref, 'anonymisation', v_motif, v_numero, v_touche, v_auth)
  on conflict (client_id, reference) do update set lignes_affectees = excluded.lignes_affectees
  returning id into v_demande;

  if exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
              where n.nspname = 'public' and p.proname = 'patisgest_journaliser') then
    execute $trace$
      select public.patisgest_journaliser($1, $2, $3, $4, $5)
    $trace$ using v_client, 'donnees_personnelles.anonymisation', 'demandes_donnees',
                 v_demande, jsonb_build_object('operation', 'ANONYMIZATION', 'credits_touches', v_credits_n);
  end if;

  return jsonb_build_object(
    'demande_id', v_demande,
    'reference', v_ref,
    'lignes_affectees', v_touche,
    'credits_anonymises', v_credits_n,
    'commandes_conservees', (select count(*) from public.cakes where client_id = v_client),
    'ventes_conservees', (select count(*) from public.ventes where client_id = v_client)
  );
end;
$function$;
revoke all on function public.anonymiser_client(text, text, text) from public, anon;
grant execute on function public.anonymiser_client(text, text, text) to authenticated;

-- ---------------------------------------------------------------------------
-- 11 bis. Accès de l'équipe : la décision quitte le localStorage.
--
-- S02-F001 : `actif`, `premiere_connexion_approuvee` et les horaires vivaient
-- dans le navigateur. Le garde échouait ouvert quand la clé manquait : vider
-- le localStorage suffisait à rouvrir un compte suspendu. La table ci-dessous
-- est la seule source de vérité, lue côté serveur par le layout.
-- ---------------------------------------------------------------------------
create table if not exists public.acces_equipe (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references public.clients(id) on delete cascade,
  email text not null,
  nom text not null default '',
  role text not null,
  site_id uuid references public.sites(id) on delete set null,
  boutique_nom text not null default '',
  actif boolean not null default false,
  premiere_connexion_approuvee boolean not null default false,
  horaire_actif boolean not null default true,
  horaire_debut text not null default '08:00',
  horaire_fin text not null default '19:00',
  acces_temporaire_jusqu timestamptz,
  cree_le timestamptz not null default now(),
  maj_le timestamptz not null default now(),
  constraint acces_equipe_role_check check (role in ('labo', 'vendeur')),
  constraint acces_equipe_horaire_check check (
    horaire_debut ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'
    and horaire_fin ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'
  )
);
create unique index if not exists acces_equipe_email_uniq
  on public.acces_equipe (client_id, lower(btrim(email)));
alter table public.acces_equipe enable row level security;
revoke all on public.acces_equipe from public, anon, authenticated;
grant select, insert, update, delete on public.acces_equipe to authenticated;

drop policy if exists acces_equipe_patron on public.acces_equipe;
create policy acces_equipe_patron on public.acces_equipe
  for all to authenticated
  using (client_id = public.patisgest_mon_client() and public.patisgest_mon_role() = 'proprietaire')
  with check (client_id = public.patisgest_mon_client() and public.patisgest_mon_role() = 'proprietaire');

drop policy if exists acces_equipe_lecture_propre on public.acces_equipe;
create policy acces_equipe_lecture_propre on public.acces_equipe
  for select to authenticated
  using (
    client_id = public.patisgest_mon_client()
    and exists (
      select 1 from public.utilisateurs u
       where u.auth_user_id = auth.uid()
         and lower(u.email) = lower(public.acces_equipe.email)
    )
  );

-- Verdict d'accès pour l'utilisateur courant, évalué PAR LE SERVEUR.
create or replace function public.patisgest_verifier_acces_equipe()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $fn$
declare
  v_role text := public.patisgest_mon_role();
  v_client uuid := public.patisgest_mon_client();
  v_email text;
  v_ligne public.acces_equipe;
  v_min int;
  v_debut int;
  v_fin int;
begin
  if auth.uid() is null then
    return jsonb_build_object('autorise', false, 'raison', 'anonyme',
      'message', 'Session absente.');
  end if;
  if v_role = 'proprietaire' then
    return jsonb_build_object('autorise', true, 'raison', 'patron', 'message', '');
  end if;

  select lower(u.email) into v_email
    from public.utilisateurs u
   where u.auth_user_id = auth.uid()
   limit 1;

  select a.* into v_ligne
    from public.acces_equipe a
   where a.client_id = v_client
     and lower(btrim(a.email)) = v_email
   limit 1;

  if v_ligne.id is null then
    return jsonb_build_object('autorise', true, 'raison', 'non_configure',
      'message', 'Aucune restriction d''équipe enregistrée pour ce compte.');
  end if;
  if not v_ligne.actif then
    return jsonb_build_object('autorise', false, 'raison', 'inactif',
      'message', 'Ce compte a été désactivé par le propriétaire.');
  end if;
  if not v_ligne.premiere_connexion_approuvee then
    return jsonb_build_object('autorise', false, 'raison', 'premiere_connexion',
      'message', 'Première connexion : votre accès doit être approuvé par le propriétaire avant d''utiliser l''application.');
  end if;
  if v_ligne.acces_temporaire_jusqu is not null and v_ligne.acces_temporaire_jusqu > now() then
    return jsonb_build_object('autorise', true, 'raison', 'temporaire', 'message', '');
  end if;
  if v_ligne.horaire_actif then
    v_min := extract(hour from (now() at time zone 'Africa/Algiers'))::int * 60
           + extract(minute from (now() at time zone 'Africa/Algiers'))::int;
    v_debut := split_part(v_ligne.horaire_debut, ':', 1)::int * 60
             + split_part(v_ligne.horaire_debut, ':', 2)::int;
    v_fin := split_part(v_ligne.horaire_fin, ':', 1)::int * 60
           + split_part(v_ligne.horaire_fin, ':', 2)::int;
    if v_debut <> v_fin and not (
      case
        when v_debut < v_fin then v_min >= v_debut and v_min <= v_fin
        else v_min >= v_debut or v_min <= v_fin
      end
    ) then
      return jsonb_build_object('autorise', false, 'raison', 'hors_horaires',
        'message', format('Accès interdit hors horaires autorisés (%s – %s). Demandez l''autorisation au propriétaire.',
                          v_ligne.horaire_debut, v_ligne.horaire_fin));
    end if;
  end if;
  return jsonb_build_object('autorise', true, 'raison', 'ok', 'message', '');
end
$fn$;
revoke all on function public.patisgest_verifier_acces_equipe() from public, anon;
grant execute on function public.patisgest_verifier_acces_equipe() to authenticated, service_role;

-- Enregistrement par le propriétaire (l'écran Équipe & horaires).
create or replace function public.patisgest_enregistrer_acces_equipe(p_comptes jsonb)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $fn$
declare
  v_client uuid := public.patisgest_mon_client();
  e jsonb;
  v_site uuid;
  v_email text;
  v_nb int := 0;
begin
  if public.patisgest_mon_role() is distinct from 'proprietaire' then
    raise exception 'Reserve au proprietaire.' using errcode = '42501';
  end if;
  if v_client is null then
    raise exception 'Client introuvable.' using errcode = '42501';
  end if;
  if p_comptes is null or jsonb_typeof(p_comptes) <> 'array' then
    raise exception 'Liste de comptes invalide.' using errcode = 'P0001';
  end if;

  for e in select * from jsonb_array_elements(p_comptes) loop
    v_email := lower(btrim(coalesce(e->>'email', '')));
    if v_email = '' or position('@' in v_email) = 0 then
      raise exception 'Email invalide dans la liste.' using errcode = 'P0001';
    end if;
    if coalesce(e->>'role', '') not in ('labo', 'vendeur') then
      raise exception 'Role invalide pour %.', v_email using errcode = 'P0001';
    end if;
    v_site := null;
    if coalesce(e->>'site_id', '') ~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$' then
      select s.id into v_site
        from public.sites s
       where s.id = (e->>'site_id')::uuid and s.client_id = v_client;
    end if;

    insert into public.acces_equipe as ae (
      client_id, email, nom, role, site_id, boutique_nom, actif,
      premiere_connexion_approuvee, horaire_actif, horaire_debut, horaire_fin,
      acces_temporaire_jusqu, maj_le
    ) values (
      v_client, v_email, coalesce(e->>'nom', ''), e->>'role', v_site,
      coalesce(e->>'boutique_nom', ''), coalesce((e->>'actif')::boolean, false),
      coalesce((e->>'premiere_connexion_approuvee')::boolean, false),
      coalesce((e->>'horaire_actif')::boolean, true),
      coalesce(nullif(e->>'horaire_debut', ''), '08:00'),
      coalesce(nullif(e->>'horaire_fin', ''), '19:00'),
      nullif(e->>'acces_temporaire_jusqu', '')::timestamptz,
      now()
    )
    on conflict (client_id, lower(btrim(email))) do update set
      nom = excluded.nom,
      role = excluded.role,
      site_id = excluded.site_id,
      boutique_nom = excluded.boutique_nom,
      actif = excluded.actif,
      premiere_connexion_approuvee = excluded.premiere_connexion_approuvee,
      horaire_actif = excluded.horaire_actif,
      horaire_debut = excluded.horaire_debut,
      horaire_fin = excluded.horaire_fin,
      acces_temporaire_jusqu = excluded.acces_temporaire_jusqu,
      maj_le = now();
    v_nb := v_nb + 1;
  end loop;

  return jsonb_build_object('enregistres', v_nb);
end
$fn$;
revoke all on function public.patisgest_enregistrer_acces_equipe(jsonb) from public, anon;
grant execute on function public.patisgest_enregistrer_acces_equipe(jsonb) to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 13. `transferer_article` marque ses miroirs (suite de S08-F001).
-- ---------------------------------------------------------------------------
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
     order by l.congele asc, l.dlc asc nulls last, l.date_reception asc, l.id asc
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
revoke all on function public.transferer_article(uuid, uuid, uuid, numeric, text, text) from public, anon, authenticated;
grant execute on function public.transferer_article(uuid, uuid, uuid, numeric, text, text) to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 14. Recettes libres : le laboratoire ne lit plus les prix (S03-F003).
--
-- Une politique RLS ne masque pas de COLONNES. Le seul moyen honnête est de
-- retirer la lecture directe de la table et d'exposer une vue qui applique le
-- masquage selon le rôle, tout en n'accordant plus que `id` en colonne pour
-- les `RETURNING id` des écritures.
-- ---------------------------------------------------------------------------
create or replace view public.recettes_libres_visibles as
select
  r.id,
  r.client_id,
  r.nom,
  r.categorie,
  r.parts,
  case when public.patisgest_mon_role() = 'labo' then null else r.frais_fixes_da end as frais_fixes_da,
  case when public.patisgest_mon_role() = 'labo' then null else r.prix_vente_da end as prix_vente_da,
  r.ingredients,
  r.statut_prix,
  r.cree_par,
  r.modifie_par,
  r.created_at,
  r.updated_at,
  r.photo_url
from public.recettes_libres r
where r.client_id = public.patisgest_mon_client()
  and public.patisgest_mon_role() in ('proprietaire', 'labo', 'vendeur');

revoke all on public.recettes_libres_visibles from public, anon;
grant select on public.recettes_libres_visibles to authenticated, service_role;
comment on view public.recettes_libres_visibles is
  'S03-F003 : lecture des recettes libres avec frais fixes et prix de vente masqués pour le laboratoire.';

revoke select on public.recettes_libres from authenticated;
grant select (id) on public.recettes_libres to authenticated;

-- ---------------------------------------------------------------------------
-- 12. Version de schéma.
-- ---------------------------------------------------------------------------
insert into public.app_schema_version (id, version) values (1, 59)
on conflict (id) do update
  set version = greatest(public.app_schema_version.version, excluded.version),
      applique_le = now();

-- ===== 60-recettes-catalogue-liaison.sql =====
-- Liaison atomique : fiche libre -> catalogue/version. Historique conservé à la suppression.

alter table public.articles add column if not exists origine text check (origine in ('recette','revente'));
update public.articles a set origine=case when exists(select 1 from public.recette_familles f where f.client_id=a.client_id and f.produit_id=a.id) then 'recette' else 'revente' end where a.niveau='produit' and a.origine is null;
alter table public.articles alter column origine drop default;
alter table public.recettes_libres add column if not exists cout_unitaire_da numeric;
alter table public.recettes_libres add column if not exists linked_article_id uuid references public.articles(id);
alter table public.recettes_libres add column if not exists linked_recipe_id uuid references public.recette_familles(id);
create unique index if not exists recettes_libres_article_unique on public.recettes_libres(linked_article_id);
create unique index if not exists recettes_libres_famille_unique on public.recettes_libres(linked_recipe_id);

-- Les anciens ecrans de fiches techniques peuvent encore lier un article non classe.
create or replace function public.classer_article_recette() returns trigger
language plpgsql security definer set search_path='' as $$
begin
 if new.produit_id is not null then
   perform 1 from public.articles where id=new.produit_id and client_id=new.client_id and origine is distinct from 'revente' for update;
   if not found then raise exception 'Un achat-revente ne peut pas etre produit au laboratoire'; end if;
   update public.articles set origine='recette' where id=new.produit_id and client_id=new.client_id and origine is null;
 end if;
 return new;
end $$;
revoke all on function public.classer_article_recette() from public,anon,authenticated;
drop trigger if exists familles_origine on public.recette_familles;
create trigger familles_origine before insert or update of produit_id on public.recette_familles for each row execute function public.classer_article_recette();

create or replace function public.lier_recette_catalogue() returns trigger
language plpgsql security definer set search_path='' as $$
declare a uuid; f uuid; n integer; l jsonb; q numeric; p numeric; c numeric:=0; total numeric:=0; ings jsonb:='[]'; mat public.articles%rowtype;
begin
  if auth.uid() is not null and (public.patisgest_mon_client() is distinct from coalesce(new.client_id,old.client_id) or public.patisgest_mon_role() not in ('proprietaire','labo')) then raise exception 'Acces refuse' using errcode='42501'; end if;
  if tg_op='DELETE' then
    if auth.uid() is not null and public.patisgest_mon_role()<>'proprietaire' then raise exception 'Suppression reservee au proprietaire' using errcode='42501'; end if;
    update public.recette_versions set active=false where famille_id=old.linked_recipe_id and client_id=old.client_id;
    update public.recette_familles set produit_id=null,visible_vitrine=false where id=old.linked_recipe_id and client_id=old.client_id;
    return old;
  end if;
  if tg_op='UPDATE' and (new.client_id<>old.client_id or new.id<>old.id) then raise exception 'Identite immuable'; end if;
  -- Les liens ne sont jamais choisis par le navigateur.
  a:=case when tg_op='UPDATE' then old.linked_article_id else null end;
  f:=case when tg_op='UPDATE' then old.linked_recipe_id else null end;
  if a is null then
    insert into public.articles(client_id,code,nom,niveau,unite,tva,origine) values(new.client_id,'REC-'||new.id::text,new.nom,'produit','pcs',0,'recette') returning id into a;
  end if;
  if not exists(select 1 from public.articles where id=a and client_id=new.client_id and origine='recette') then raise exception 'Lien article invalide'; end if;
  if f is null then
    insert into public.recette_familles(client_id,code,nom,produit_id) values(new.client_id,'REC-'||new.id::text,new.nom,a) returning id into f;
  end if;
  if not exists(select 1 from public.recette_familles where id=f and client_id=new.client_id and produit_id=a) then raise exception 'Lien recette invalide'; end if;
  update public.articles set nom=new.nom,photo_url=new.photo_url,
    pv_ht=case when auth.uid() is null or public.patisgest_mon_role()='proprietaire' then round(coalesce(new.prix_vente_da,0)/(1+tva/100),2) else pv_ht end where id=a and client_id=new.client_id;
  update public.recette_familles set nom=new.nom where id=f and client_id=new.client_id;
  if jsonb_array_length(new.ingredients)>200 then raise exception 'Trop ingredients'; end if;
  for l in select value from jsonb_array_elements(new.ingredients) loop
    q:=coalesce((l->>'qty')::numeric,0); p:=coalesce((l->>'prix')::numeric,0);
    if q<0 or p<0 or q>100000000 or p>100000000 or q::text='NaN' or p::text='NaN' then raise exception 'Ingredient invalide'; end if;
    total:=total+round(case l->>'basePrix' when 'total' then p when 'par_kg' then p*q/(case when l->>'unite'='g' then 1000 else 1 end) when 'par_L' then p*q/(case l->>'unite' when 'ml' then 1000 when 'cl' then 100 else 1 end) else p*q end,2);
    select * into mat from public.articles where id=nullif(l->>'stockArticleId','')::uuid and client_id=new.client_id and niveau in ('matiere','sous_recette');
    if nullif(l->>'stockArticleId','') is not null and not found then raise exception 'Ingredient hors etablissement'; end if;
    if mat.id is not null and q>0 then
      ings:=ings||jsonb_build_array(jsonb_build_object('articleId',mat.id,'code',mat.code,'q',q,'u',coalesce(l->>'unite',mat.unite),'parage',0));
    else
      c:=c+round(case l->>'basePrix' when 'total' then p when 'par_kg' then p*q/(case when l->>'unite'='g' then 1000 else 1 end) when 'par_L' then p*q/(case l->>'unite' when 'ml' then 1000 when 'cl' then 100 else 1 end) else p*q end,2);
    end if;
  end loop;
  select coalesce(max(version),0)+1 into n from public.recette_versions where famille_id=f;
  update public.recette_versions set active=false where famille_id=f and client_id=new.client_id;
  insert into public.recette_versions(client_id,famille_id,version,rendement_qte,rendement_unite,frais_generaux,ingredients,notes)
    values(new.client_id,f,n,new.parts,'pcs',new.frais_fixes_da+c,ings,'Recette libre synchronisee');
  new.cout_unitaire_da:=round((total+new.frais_fixes_da)/new.parts,2);
  new.linked_article_id:=a; new.linked_recipe_id:=f;
  return new;
end $$;
revoke all on function public.lier_recette_catalogue() from public,anon,authenticated;
drop trigger if exists recettes_libres_catalogue on public.recettes_libres;
create trigger recettes_libres_catalogue before insert or update or delete on public.recettes_libres for each row execute function public.lier_recette_catalogue();

-- Migration des fiches existantes, atomique et rejouable, sans fabriquer de stock.
update public.recettes_libres set updated_at=updated_at where linked_article_id is null;

create or replace function public.article_maison_actif(p_client uuid,p_article uuid) returns boolean
language sql stable security definer set search_path='' as $$
 select exists(select 1 from public.articles a join public.recette_familles f on f.produit_id=a.id and f.client_id=a.client_id join public.recette_versions v on v.famille_id=f.id and v.client_id=f.client_id and v.active where a.client_id=p_client and a.id=p_article and a.origine='recette');
$$;
revoke all on function public.article_maison_actif(uuid,uuid) from public,anon,authenticated;

create or replace function public.garder_liaison_metier() returns trigger
language plpgsql security definer set search_path='' as $$
declare l jsonb; a public.articles%rowtype; pid uuid;
begin
 if tg_table_name='ventes' then
   for l in select value from jsonb_array_elements(new.lignes) loop
     select * into a from public.articles where id=coalesce(l->>'articleId',l->>'article_id')::uuid and client_id=new.client_id for share;
     if a.id is null or (a.origine='recette' and not public.article_maison_actif(new.client_id,a.id)) then raise exception 'Produit maison sans recette active'; end if;
   end loop;
 elsif tg_table_name='lots' then
   if coalesce(new.ref,'') like 'Production du jour%' or coalesce(new.numero,'') like 'PROD-%' then
     perform 1 from public.articles where id=new.article_id and client_id=new.client_id for share;
     if not public.article_maison_actif(new.client_id,new.article_id) then raise exception 'Production reservee aux recettes maison actives'; end if;
   end if;
 else
   if tg_op='UPDATE' and new.version_id is not distinct from old.version_id then return new; end if;
   select f.produit_id into pid from public.recette_versions v join public.recette_familles f on f.id=v.famille_id and f.client_id=v.client_id where v.id=new.version_id and v.client_id=new.client_id and v.active;
   if pid is null or not public.article_maison_actif(new.client_id,pid) then raise exception 'Recette maison active requise'; end if;
 end if;
 return new;
end $$;
revoke all on function public.garder_liaison_metier() from public,anon,authenticated;
drop trigger if exists ventes_liaison on public.ventes;
create trigger ventes_liaison before insert on public.ventes for each row execute function public.garder_liaison_metier();
drop trigger if exists lots_production_liaison on public.lots;
create trigger lots_production_liaison before insert on public.lots for each row execute function public.garder_liaison_metier();
drop trigger if exists of_liaison on public.ordres_fabrication;
create trigger of_liaison before insert on public.ordres_fabrication for each row execute function public.garder_liaison_metier();
drop trigger if exists cakes_liaison on public.cakes;
-- La RPC cree_cake_production cree d'abord le devis puis affecte sa version dans la meme transaction.
create trigger cakes_liaison before update of version_id on public.cakes for each row execute function public.garder_liaison_metier();

-- Ajouter l'origine a la fin preserve les colonnes des vues confidentielles existantes.
create or replace view public.labo_articles with (security_barrier=true) as
 select id,client_id,code,nom,niveau,unite,seuil,allergenes,traces,created_at,origine from public.articles
 where client_id=public.patisgest_mon_client() and public.patisgest_mon_role()='labo' and (public.patisgest_module_autorise('stocks') or public.patisgest_module_autorise('recettes') or public.patisgest_module_autorise('production') or public.patisgest_module_autorise('planning') or public.patisgest_module_autorise('transferts') or public.patisgest_module_autorise('tracabilite') or public.patisgest_module_autorise('achats') or public.patisgest_module_autorise('cake-design') or public.patisgest_module_autorise('qualite'));
-- Etat minimal du catalogue : aucun prix de revient pour laboratoire/vendeur.
create or replace function public.catalogue_liaison() returns table(article_id uuid, recette_active boolean)
language sql stable security definer set search_path='' as $$
 select a.id, public.article_maison_actif(a.client_id,a.id) from public.articles a
 where a.client_id=public.patisgest_mon_client() and public.patisgest_mon_role() in ('proprietaire','labo','vendeur') and a.niveau='produit';
$$;
revoke all on function public.catalogue_liaison() from public,anon;
grant execute on function public.catalogue_liaison() to authenticated;
create or replace view public.recettes_libres_visibles as
select
  r.id,
  r.client_id,
  r.nom,
  r.categorie,
  r.parts,
  case when public.patisgest_mon_role() = 'labo' then null else r.frais_fixes_da end as frais_fixes_da,
  case when public.patisgest_mon_role() = 'labo' then null else r.prix_vente_da end as prix_vente_da,
  r.ingredients,
  r.statut_prix,
  r.cree_par,
  r.modifie_par,
  r.created_at,
  r.updated_at,
  r.photo_url,
  r.linked_article_id, r.linked_recipe_id,
  case when public.patisgest_mon_role() = 'proprietaire' then r.cout_unitaire_da else null end as cout_unitaire_da
from public.recettes_libres r
where r.client_id = public.patisgest_mon_client()
  and public.patisgest_mon_role() in ('proprietaire', 'labo', 'vendeur');


insert into public.app_schema_version(id,version) values(1,60) on conflict(id) do update set version=greatest(public.app_schema_version.version,excluded.version);

-- ===== 61-recettes-couts-sans-stock.sql =====
-- Les recettes saisies sans liens matiere ont un cout, mais n'inventent jamais un stock.

-- Une suppression prend le meme verrou article que la vente avant de modifier les liens.
create or replace function public.verrouiller_suppression_recette() returns trigger
language plpgsql security definer set search_path='' as $$
begin
 perform 1 from public.articles where id=old.linked_article_id and client_id=old.client_id for update;
 return old;
end $$;
revoke all on function public.verrouiller_suppression_recette() from public,anon,authenticated;
drop trigger if exists a_recettes_libres_verrou on public.recettes_libres;
create trigger a_recettes_libres_verrou before delete on public.recettes_libres for each row execute function public.verrouiller_suppression_recette();
alter function public.article_maison_actif(uuid,uuid) volatile;

-- Autorisation limitee aux versions actives explicitement liees a une fiche libre.
-- Les recettes classiques vides restent refusees.
do $$ declare src text; cible regprocedure; avant text; apres text; begin
 cible:='public.creer_of(uuid,uuid,numeric,date,text)'::regprocedure;
 select pg_get_functiondef(cible) into src;
 avant:='or jsonb_array_length(v_ingredients) = 0 then';
 apres:='or (jsonb_array_length(v_ingredients) = 0 and not exists(select 1 from public.recettes_libres fr join public.recette_versions vr on vr.famille_id=fr.linked_recipe_id and vr.client_id=fr.client_id where vr.id=p_version_id and vr.active and fr.client_id=v_client)) then';
 if position(avant in src)>0 then execute replace(src,avant,apres);
 elsif position(apres in src)=0 then raise exception 'Corps creer_of inattendu'; end if;
 cible:='public.patisgest_besoins_de_version(uuid,uuid,numeric,integer)'::regprocedure;
 select pg_get_functiondef(cible) into src;
 avant:='or jsonb_array_length(v_rec.ingredients) = 0 then';
 apres:='or (jsonb_array_length(v_rec.ingredients) = 0 and not exists(select 1 from public.recettes_libres fr join public.recette_versions vr on vr.famille_id=fr.linked_recipe_id and vr.client_id=fr.client_id where vr.id=p_version_id and vr.active and fr.client_id=p_client)) then';
 if position(avant in src)>0 then execute replace(src,avant,apres);
 elsif position(apres in src)=0 then raise exception 'Corps besoins de version inattendu'; end if;
end $$;

create or replace function public.cake_options_production()
returns table(version_id uuid,nom text,version integer,rendement_qte numeric,rendement_unite text)
language plpgsql security definer set search_path='' as $$
declare c uuid:=public.patisgest_mon_client(); r text:=public.patisgest_mon_role();
begin
 if c is null or r not in ('proprietaire','labo','vendeur') then raise exception 'Role non autorise'; end if;
 return query select v.id,f.nom::text,v.version,v.rendement_qte::numeric,v.rendement_unite::text
 from public.recette_versions v join public.recette_familles f on f.id=v.famille_id and f.client_id=v.client_id
 join public.articles a on a.id=f.produit_id and a.client_id=f.client_id
 where v.client_id=c and v.active and a.origine='recette'
 and (jsonb_array_length(v.ingredients)>0 or exists(select 1 from public.recettes_libres fr where fr.client_id=c and fr.linked_recipe_id=f.id))
 order by f.nom,v.version desc;
end $$;
revoke all on function public.cake_options_production() from public,anon;
grant execute on function public.cake_options_production() to authenticated,service_role;
insert into public.app_schema_version(id,version) values(1,61) on conflict(id) do update set version=greatest(public.app_schema_version.version,excluded.version);

-- ===== 62-suite-pro-dz.sql =====
-- Suite Pro DZ. Additive et rejouable ; 59..61 restent immuables.
-- Les nouvelles écritures passent par des RPC transactionnelles, jamais par une clé service.

create table if not exists public.sig_configurations (
  client_id uuid primary key references public.clients(id) on delete cascade,
  config jsonb not null default '{}' check (jsonb_typeof(config)='object'),
  objectifs jsonb not null default '{}' check (jsonb_typeof(objectifs)='object'),
  solde_banque_da numeric(16,2) not null default 0,
  updated_at timestamptz not null default now()
);
create table if not exists public.sig_snapshots (
  client_id uuid not null references public.clients(id) on delete cascade,
  mois date not null check (extract(day from mois)=1),
  data jsonb not null check (jsonb_typeof(data)='object'),
  frozen_at timestamptz not null default now(),
  primary key(client_id,mois)
);
create table if not exists public.pointages_avances (
  id uuid primary key,
  client_id uuid not null references public.clients(id) on delete cascade,
  site_id uuid not null references public.sites(id),
  date_pointage date not null,
  employe_nom text not null check(length(btrim(employe_nom)) between 1 and 100),
  role_employe text not null check(role_employe in ('labo','vendeur','autre')),
  statut text not null check(statut in ('present','demi_journee','absent')),
  salaire_jour_da numeric(12,2) not null check(salaire_jour_da between 0 and 1000000),
  avance_da numeric(12,2) not null default 0 check(avance_da between 0 and 1000000),
  pris_au_tiroir boolean not null default true,
  note text not null default '',
  updated_at timestamptz not null default now()
);
create unique index if not exists pointages_employe_jour on public.pointages_avances(client_id,site_id,date_pointage,lower(btrim(employe_nom)));
create index if not exists pointages_tiroir on public.pointages_avances(client_id,site_id,date_pointage) where pris_au_tiroir;
create table if not exists public.dettes_fournisseurs (
  id uuid primary key,
  client_id uuid not null references public.clients(id) on delete cascade,
  data jsonb not null check(jsonb_typeof(data)='object'),
  updated_at timestamptz not null default now()
);
create table if not exists public.alertes_vitrine (
  id uuid primary key,
  client_id uuid not null references public.clients(id) on delete cascade,
  site_id uuid not null references public.sites(id),
  article_id uuid not null references public.articles(id),
  quantite numeric(12,3) not null check(quantite>0 and quantite<=1000000),
  stock_signale numeric(12,3) not null default 0,
  statut text not null default 'en_attente' check(statut in ('en_attente','en_preparation','envoye')),
  cree_par uuid not null,
  created_at timestamptz not null default now()
);
create index if not exists alertes_vitrine_attente on public.alertes_vitrine(client_id,statut,created_at);
create table if not exists public.bons_transfert_signes (
  id uuid primary key,
  client_id uuid not null references public.clients(id) on delete cascade,
  from_site_id uuid not null references public.sites(id),
  to_site_id uuid not null references public.sites(id),
  data jsonb not null check(jsonb_typeof(data)='object'),
  created_at timestamptz not null default now(),
  received_at timestamptz,
  check(from_site_id<>to_site_id)
);
create table if not exists public.crm_clients (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references public.clients(id) on delete cascade,
  telephone text not null check(telephone ~ '^213[567][0-9]{8}$'),
  nom text not null default 'Client boutique',
  visites integer not null default 0 check(visites>=0),
  total_depense_da numeric(16,2) not null default 0 check(total_depense_da>=0),
  points integer not null default 0 check(points>=0),
  evenement_label text not null default '',
  evenement_date date,
  dernier_achat date,
  updated_at timestamptz not null default now(),
  unique(client_id,telephone)
);
create table if not exists public.crm_ventes (
  vente_id uuid primary key references public.ventes(id),
  client_id uuid not null references public.clients(id) on delete cascade,
  crm_id uuid not null references public.crm_clients(id),
  montant_da numeric(16,2) not null,
  created_at timestamptz not null default now()
);
create table if not exists public.offline_operations (
  client_id uuid not null references public.clients(id) on delete cascade,
  id uuid not null,
  auth_user_id uuid not null,
  kind text not null,
  payload jsonb not null,
  resultat jsonb not null,
  created_at timestamptz not null default now(),
  primary key(client_id,id)
);

-- Aucune permission implicite héritée des default privileges Supabase.
do $$ declare t text; begin
  foreach t in array array['sig_configurations','sig_snapshots','pointages_avances','dettes_fournisseurs','alertes_vitrine','bons_transfert_signes','crm_clients','crm_ventes','offline_operations'] loop
    execute format('alter table public.%I enable row level security',t);
    execute format('revoke all on public.%I from public,anon,authenticated',t);
    execute format('grant select on public.%I to authenticated',t);
    execute format('drop policy if exists suite_lecture on public.%I',t);
  end loop;
end $$;
create policy suite_lecture on public.sig_configurations for select to authenticated using(client_id=public.patisgest_mon_client() and public.patisgest_mon_role()='proprietaire');
create policy suite_lecture on public.sig_snapshots for select to authenticated using(client_id=public.patisgest_mon_client() and public.patisgest_mon_role()='proprietaire');
create policy suite_lecture on public.pointages_avances for select to authenticated using(client_id=public.patisgest_mon_client() and public.patisgest_mon_role()='proprietaire');
create policy suite_lecture on public.dettes_fournisseurs for select to authenticated using(client_id=public.patisgest_mon_client() and public.patisgest_mon_role()='proprietaire');
create policy suite_lecture on public.crm_clients for select to authenticated using(client_id=public.patisgest_mon_client() and public.patisgest_mon_role()='proprietaire' and public.patisgest_module_autorise('caisse'));
create policy suite_lecture on public.crm_ventes for select to authenticated using(client_id=public.patisgest_mon_client() and public.patisgest_mon_role()='proprietaire' and public.patisgest_module_autorise('caisse'));
-- Les payloads de clôture contiennent des attendus privés : aucune lecture directe,
-- même pour l'auteur si son rôle change ensuite. Le RPC rend seulement l'accusé.
revoke select on public.offline_operations from authenticated;
create policy suite_lecture on public.alertes_vitrine for select to authenticated using(client_id=public.patisgest_mon_client() and ((public.patisgest_mon_role() in ('proprietaire','labo') and public.patisgest_module_autorise('production')) or (public.patisgest_mon_role()='vendeur' and public.patisgest_site_autorise(site_id) and public.patisgest_module_autorise('caisse'))));
create policy suite_lecture on public.bons_transfert_signes for select to authenticated using(client_id=public.patisgest_mon_client() and ((public.patisgest_mon_role() in ('proprietaire','labo') and public.patisgest_module_autorise('transferts') and public.patisgest_site_autorise(from_site_id) and public.patisgest_site_autorise(to_site_id)) or (public.patisgest_mon_role()='vendeur' and public.patisgest_site_autorise(to_site_id) and public.patisgest_module_autorise('stocks'))));

create or replace function public.suite_num(p_value jsonb, p_min numeric default 0, p_max numeric default 100000000) returns numeric
language plpgsql immutable set search_path='' as $$
declare n numeric;
begin
  if p_value is null or jsonb_typeof(p_value)<>'number' then raise exception 'Montant ou quantite manquant'; end if;
  n:=p_value::text::numeric;
  if n::text in ('NaN','Infinity','-Infinity') or n<p_min or n>p_max then raise exception 'Montant ou quantite hors limites'; end if;
  return n;
end $$;
revoke all on function public.suite_num(jsonb,numeric,numeric) from public,anon,authenticated;
create or replace function public.suite_exiger(p_roles text[],p_modules text[] default '{}') returns uuid
language plpgsql stable security definer set search_path='' as $$
declare c uuid:=public.patisgest_mon_client();
begin
  if auth.uid() is null or c is null or not(public.patisgest_mon_role()=any(p_roles)) then raise exception 'Acces refuse' using errcode='42501'; end if;
  if not coalesce((public.patisgest_verifier_acces_equipe()->>'autorise')::boolean,false) then raise exception 'Acces equipe suspendu' using errcode='42501'; end if;
  if cardinality(p_modules)>0 then perform public.patisgest_exiger_modules(p_modules); end if;
  return c;
end $$;
revoke all on function public.suite_exiger(text[],text[]) from public,anon,authenticated;

-- Les avances sont une sortie de cash, pas une deuxieme charge salariale.
create or replace function public.avances_tiroir_jour(p_site_id uuid,p_date date) returns numeric
language plpgsql stable security definer set search_path='' as $$
declare c uuid;
begin
  c:=public.suite_exiger(array['proprietaire','vendeur'],array['cloture']);
  if not exists(select 1 from public.sites where id=p_site_id and client_id=c) or not public.patisgest_site_autorise(p_site_id) then raise exception 'Site non autorise' using errcode='42501'; end if;
  return (select coalesce(sum(avance_da),0) from public.pointages_avances where client_id=c and site_id=p_site_id and date_pointage=p_date and pris_au_tiroir);
end $$;
revoke all on function public.avances_tiroir_jour(uuid,date) from public,anon;
grant execute on function public.avances_tiroir_jour(uuid,date) to authenticated;

-- Patch garde : reprend le corps ACTIF (58/59) avec ses verrous, controles et remboursements.
-- Rejouable : verification des deux formes, aucune supposition silencieuse sur la definition.
do $$ declare src text; target regprocedure; before_text text; after_text text; begin
  target:='public.valider_tiroir_jour(date,uuid,numeric,numeric,numeric,text)'::regprocedure;
  select pg_get_functiondef(target) into src;
  before_text:='''source'', case when v_role';
  after_text:='''avances_salariales_da'', public.avances_tiroir_jour(p_site_id,p_date), ''source'', case when v_role';
  -- Idempotence : la migration 66 réinstalle un corps qui déduit déjà les avances
  -- (`v_avances_salaires`). Un rejeu de 62 après 66 ne doit donc pas soustraire
  -- une seconde fois le même montant.
  if position(after_text in src)=0 and position('v_avances_salaires' in src)=0 then
    if position(before_text in src)=0 then raise exception 'Corps valider_tiroir_jour inattendu'; end if;
    src:=replace(src,before_text,after_text);
    -- Le patron et le vendeur rapprochent le même tiroir depuis les ventes/avoirs,
    -- jamais depuis un montant attendu envoyé par un navigateur possiblement périmé.
    src:=replace(src,'if v_role = ''vendeur'' then' || chr(10) || '    select coalesce(sum(v.total_ttc)',
      'if v_role in (''vendeur'',''proprietaire'') then' || chr(10) || '    select coalesce(sum(v.total_ttc)');
    src:=replace(src,'select coalesce(max(c.revision), 0) into v_existing',
      'v_attendu_effectif := v_attendu_effectif - public.avances_tiroir_jour(p_site_id,p_date); select coalesce(max(c.revision), 0) into v_existing');
    execute src;
  end if;
end $$;

-- Les deux parcours partagent le verrou des pointages (pas de course avec une avance).
do $$ declare src text; marker text := 'select coalesce(max(c.revision), 0) into v_existing'; begin
  select pg_get_functiondef('public.saisir_cloture(date,uuid,jsonb,boolean,jsonb)'::regprocedure) into src;
  if position(':tiroir:' in src)=0 then
    if position(marker in src)=0 then raise exception 'Corps saisir_cloture inattendu'; end if;
    src:=replace(src,marker,'perform pg_advisory_xact_lock(hashtextextended(v_client::text||'':tiroir:''||p_site_id::text||'':''||p_date::text,0)); '||marker);
    execute src;
  end if;
end $$;
-- Cloture produits : sorties manuelles et avances restent DISTINCTES. Recalculer
-- depuis les ventes, jamais soustraire une seconde fois à un bilan déjà enrichi.
create or replace function public.suite_cloture_avances() returns trigger
language plpgsql security definer set search_path='' as $$
declare a numeric; sales numeric; refunds numeric; fond numeric; counted numeric; withdrawals numeric; expected numeric;
begin
  if new.caisse_bilan is null then return new; end if;
  perform pg_advisory_xact_lock(hashtextextended(new.client_id::text||':tiroir:'||new.site_id::text||':'||new.date_cloture::text,0));
  select coalesce(sum(avance_da),0) into a from public.pointages_avances where client_id=new.client_id and site_id=new.site_id and date_pointage=new.date_cloture and pris_au_tiroir;
  new.caisse_bilan:=new.caisse_bilan || jsonb_build_object('avances_salariales_da',a);
  if new.caisse_bilan ? 'especesComptees' then
    fond:=public.suite_num(coalesce(new.caisse_bilan->'fondInitial','0'));
    counted:=public.suite_num(new.caisse_bilan->'especesComptees');
    withdrawals:=public.suite_num(coalesce(new.caisse_bilan->'sortiesEspeces','0'));
    select coalesce(sum(total_ttc),0) into sales from public.ventes where client_id=new.client_id and site_id=new.site_id and date_vente=new.date_cloture and coalesce(mode_paiement,'especes')='especes';
    select coalesce(sum(av.total_ttc),0) into refunds from public.avoirs av join public.ventes v on v.id=av.vente_id and v.client_id=av.client_id where av.client_id=new.client_id and av.site_id=new.site_id and (av.cree_le at time zone 'Africa/Algiers')::date=new.date_cloture and coalesce(v.mode_paiement,'especes')='especes';
    expected:=round(sales-refunds-withdrawals-a,2);
    new.caisse_bilan:=new.caisse_bilan||jsonb_build_object('fond_ouverture',fond,'especes_comptees',counted,'especes_attendues',expected,'remboursements_especes_da',refunds,'ecart',round(counted-(fond+expected),2));
  end if;
  return new;
end $$;
revoke all on function public.suite_cloture_avances() from public,anon,authenticated;
drop trigger if exists suite_cloture_avances on public.clotures;
create trigger suite_cloture_avances before insert or update on public.clotures for each row execute function public.suite_cloture_avances();

-- Le carnet n'est pas un virement encaissé (projection de paiement distincte).
alter table public.ventes add column if not exists vente_a_credit boolean not null default false;

-- Projection sans plafond de tickets. Ne jamais faire un SUM du CA apres expansion des lignes.
create index if not exists ventes_suite_resume on public.ventes(client_id,date_vente,site_id,mode_paiement);
create or replace function public.dashboard_multi_boutiques_resume(p_depuis date,p_jusqua date) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare c uuid; result jsonb;
begin
  c:=public.suite_exiger(array['proprietaire'],array['caisse']);
  if p_depuis is null or p_jusqua is null or p_jusqua<p_depuis or p_jusqua-p_depuis>366 then raise exception 'Periode invalide (maximum 367 jours)'; end if;
  with source as materialized (
    select site_id,date_vente,case when vente_a_credit then 'credit' else mode_paiement end as mode_paiement,total_ttc,lignes,case when source='caisse' then case when extract(hour from created_at at time zone 'Africa/Algiers')<14 then 'matin' else 'soir' end else null end as shift from public.ventes where client_id=c and date_vente between p_depuis and p_jusqua
  ), daily as (
    select site_id,date_vente,shift,coalesce(mode_paiement,'especes') as mode_paiement,count(*)::bigint as tickets,sum(total_ttc) as total_ttc
    from source group by site_id,date_vente,shift,coalesce(mode_paiement,'especes')
  ), products as (
    select s.site_id,s.date_vente,l->>'articleId' as article_id,
      sum(coalesce((l->>'qty')::numeric,0)) as qty,
      sum(coalesce((l->>'totalTTC')::numeric,(l->>'total_ttc')::numeric,
        case when q.subtotal>0 then s.total_ttc*coalesce((l->>'totalHT')::numeric,0)/q.subtotal else 0 end)) as total_ttc
    from source s cross join lateral jsonb_array_elements(s.lignes) l
    cross join lateral (select sum(coalesce((li->>'totalHT')::numeric,0)) as subtotal from jsonb_array_elements(s.lignes) li) q
    where l->>'articleId' is not null group by s.site_id,s.date_vente,l->>'articleId'
  ) select jsonb_build_object('version',1,'total_tickets',(select count(*) from source),
    'daily',coalesce((select jsonb_agg(to_jsonb(d) order by date_vente,site_id,mode_paiement) from daily d),'[]'::jsonb),
    'products',coalesce((select jsonb_agg(to_jsonb(p) order by date_vente,site_id,article_id) from products p),'[]'::jsonb)) into result;
  return result;
end $$;
revoke all on function public.dashboard_multi_boutiques_resume(date,date) from public,anon;
grant execute on function public.dashboard_multi_boutiques_resume(date,date) to authenticated;

-- Achats = mouvements de RECEPTION valorises. Aucun lot produit ou miroir de transfert.
create or replace function public.achats_reels_30_jours(p_jusqua date) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare c uuid;
begin
 c:=public.suite_exiger(array['proprietaire'],array['achats']);
 if p_jusqua is null or p_jusqua>(now() at time zone 'Africa/Algiers')::date then raise exception 'Date invalide'; end if;
 return coalesce((select jsonb_agg(to_jsonb(x)) from (
   select m.site_id,round(sum(m.qte*m.pu),2) as montant_da,count(*) as receptions
   from public.mouvements m join public.lots l on l.id=m.lot_id and l.client_id=m.client_id
   where m.client_id=c and m.type='reception' and m.qte>0 and not coalesce(l.miroir_transfert,false)
     and m.date_mvt between p_jusqua-29 and p_jusqua
   group by m.site_id
 ) x),'[]'::jsonb);
end $$;
revoke all on function public.achats_reels_30_jours(date) from public,anon;
grant execute on function public.achats_reels_30_jours(date) to authenticated;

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
revoke all on function public.suite_pro_appliquer_operation(uuid,text,jsonb,uuid,uuid) from public,anon;
grant execute on function public.suite_pro_appliquer_operation(uuid,text,jsonb,uuid,uuid) to authenticated;

-- Fidélité atomique avec la vente FEFO existante ; le rejeu d'un ticket ne donne jamais de points en double.
create or replace function public.vendre_panier_fidelite(p_site_id uuid,p_lignes jsonb,p_ticket text,p_mode_paiement text,p_telephone text) returns jsonb
language plpgsql security definer set search_path='' as $$
declare c uuid; phone text; result jsonb; sale public.ventes%rowtype; customer uuid; awarded uuid;
begin
 c:=public.suite_exiger(array['proprietaire','vendeur'],array['caisse']);
 phone:=regexp_replace(coalesce(p_telephone,''),'[^0-9]','','g');
 if phone ~ '^0[567][0-9]{8}$' then phone:='213'||substr(phone,2); end if;
 if phone ~ '^00213' then phone:=substr(phone,3); end if;
 if phone !~ '^213[567][0-9]{8}$' then raise exception 'Telephone mobile algerien invalide'; end if;
 result:=public.vendre_panier(p_site_id,p_lignes,p_ticket,p_mode_paiement);
 select * into sale from public.ventes where id=(result->>'sale_id')::uuid and client_id=c and site_id=p_site_id and ticket=p_ticket;
 if not found then raise exception 'Vente non confirmee'; end if;
 -- Lier un ticket à un autre numéro au rejeu est interdit.
 if exists(select 1 from public.crm_ventes v join public.crm_clients cl on cl.id=v.crm_id where v.vente_id=sale.id and cl.telephone<>phone) then raise exception 'Ticket deja attribue a un autre client'; end if;
 insert into public.crm_clients(client_id,telephone) values(c,phone) on conflict(client_id,telephone) do nothing;
 select id into customer from public.crm_clients where client_id=c and telephone=phone for update;
 insert into public.crm_ventes(vente_id,client_id,crm_id,montant_da) values(sale.id,c,customer,sale.total_ttc) on conflict(vente_id) do nothing returning vente_id into awarded;
 if awarded is not null then
   update public.crm_clients set visites=visites+1,total_depense_da=total_depense_da+sale.total_ttc,
     points=floor((total_depense_da+sale.total_ttc)/200),dernier_achat=sale.date_vente,updated_at=now() where id=customer and client_id=c;
 end if;
 return result;
end $$;
revoke all on function public.vendre_panier_fidelite(uuid,jsonb,text,text,text) from public,anon;
grant execute on function public.vendre_panier_fidelite(uuid,jsonb,text,text,text) to authenticated;

-- Vente au carnet atomique : la dette, la sortie FEFO et les points sont une
-- seule transaction. Le même ticket reprend la même dette après une coupure.
create index if not exists credits_clients_vente on public.credits_clients(client_id,vente_id) where vente_id is not null;
create or replace function public.vendre_panier_carnet(p_site_id uuid,p_lignes jsonb,p_ticket text,p_credit jsonb,p_telephone text default null) returns jsonb
language plpgsql security definer set search_path='' as $$
declare c uuid; result jsonb; sale public.ventes%rowtype; debt public.credits_clients%rowtype; debtor text; phone text; account text;
begin
 c:=public.suite_exiger(array['proprietaire','vendeur'],array['caisse']);
 if p_credit is null or jsonb_typeof(p_credit)<>'object' then raise exception 'Fiche carnet requise'; end if;
 debtor:=btrim(p_credit->>'nomDebiteur'); phone:=btrim(coalesce(p_credit->>'telephone','')); account:=p_credit->>'typeCompte';
 if debtor is null or length(debtor) not between 1 and 140 or length(phone)>40 or account is null or account not in ('particulier','cafe_entreprise') then raise exception 'Fiche carnet invalide'; end if;
 if nullif(p_telephone,'') is not null then
   result:=public.vendre_panier_fidelite(p_site_id,p_lignes,p_ticket,'cheque_virement',p_telephone);
 else result:=public.vendre_panier(p_site_id,p_lignes,p_ticket,'cheque_virement'); end if;
 select * into sale from public.ventes where id=(result->>'sale_id')::uuid and client_id=c and site_id=p_site_id for update;
 if not found or ((result->>'duplicate')::boolean and not sale.vente_a_credit) then raise exception 'Ticket deja utilise hors carnet'; end if;
 select * into debt from public.credits_clients where client_id=c and vente_id=sale.id order by created_at limit 1 for update;
 if found then
   if debt.nom_debiteur<>debtor or debt.telephone<>phone or debt.type_compte<>account then raise exception 'Ticket deja attribue a un autre debiteur'; end if;
 else
   insert into public.credits_clients(client_id,vente_id,nom_debiteur,telephone,type_compte,montant_total_da,note,cree_par)
     values(c,sale.id,debtor,phone,account,sale.total_ttc,'Caisse '||sale.numero,auth.uid()) returning * into debt;
 end if;
 update public.ventes set vente_a_credit=true where id=sale.id and client_id=c;
 return result||jsonb_build_object('creditId',debt.id);
end $$;
revoke all on function public.vendre_panier_carnet(uuid,jsonb,text,jsonb,text) from public,anon;
grant execute on function public.vendre_panier_carnet(uuid,jsonb,text,jsonb,text) to authenticated;

-- Suivi public : jeton non devinable, projection blanche sans nom, téléphone, notes ou montant.
alter table public.cakes add column if not exists code_suivi text not null default replace(gen_random_uuid()::text,'-','');
create unique index if not exists cakes_code_suivi_unique on public.cakes(code_suivi);
create or replace function public.suivi_gateaux_public(p_code text) returns jsonb
language plpgsql stable security definer set search_path='' as $$
begin
 if p_code is null or p_code !~ '^[a-f0-9]{32}$' then return null; end if;
 return (select jsonb_build_object('statut',k.statut,'dateEvent',k.date_event,'nbParts',k.nb_parts) from public.cakes k where k.code_suivi=p_code);
end $$;
-- Conserver le durcissement 59 : aucun RPC directement ouvert à anon.
-- Seule la page publique Next appelle cette projection minimale avec la clé
-- serveur ; aucun client navigateur ni session d'équipe ne lit la table cakes.
revoke all on function public.suivi_gateaux_public(text) from public,anon,authenticated;
grant execute on function public.suivi_gateaux_public(text) to service_role;

-- Sous-recettes : rendement fractionnaire + coûts séparés, round-trip sans perte.
alter table public.recettes_libres add column if not exists rendement_qte numeric(14,4);
alter table public.recettes_libres add column if not exists unite_portion text not null default 'parts';
alter table public.recettes_libres add column if not exists emballage_da numeric(14,2);
alter table public.recettes_libres add column if not exists cuisson_mo_da numeric(14,2);
alter table public.recettes_libres add column if not exists notes text not null default '';
create or replace function public.suite_conversion_unite(p_de text,p_vers text) returns numeric
language plpgsql immutable set search_path='' as $$
declare a text:=lower(p_de); b text:=lower(p_vers); ga text; gb text; fa numeric; fb numeric;
begin
 if a in ('parts','part','pcs','pièce','pièces','piece','pieces','pce','unite','unites','unité','unités') then a:='pcs'; end if;
 if b in ('parts','part','pcs','pièce','pièces','piece','pieces','pce','unite','unites','unité','unités') then b:='pcs'; end if;
 ga:=case when a in ('g','kg') then 'm' when a in ('l','ml','cl') then 'v' when a='pcs' then 'c' end;
 gb:=case when b in ('g','kg') then 'm' when b in ('l','ml','cl') then 'v' when b='pcs' then 'c' end;
 if ga is null or gb is null or ga<>gb then raise exception 'Unites de sous-recette incompatibles'; end if;
 fa:=case a when 'kg' then 1000 when 'l' then 1000 when 'cl' then 10 else 1 end;
 fb:=case b when 'kg' then 1000 when 'l' then 1000 when 'cl' then 10 else 1 end;
 return fa/fb;
end $$;
revoke all on function public.suite_conversion_unite(text,text) from public,anon,authenticated;
create or replace function public.suite_aplatir_ingredients(p_client uuid,p_lignes jsonb,p_path uuid[] default '{}',p_facteur numeric default 1) returns jsonb
language plpgsql volatile security definer set search_path='' as $$
declare l jsonb; sub public.recettes_libres%rowtype; ratio numeric; result jsonb:='[]'; sid uuid; fixed numeric;
begin
 if cardinality(p_path)>20 then raise exception 'Sous-recettes trop profondes (20 niveaux)'; end if;
 if jsonb_typeof(p_lignes) is distinct from 'array' or jsonb_array_length(p_lignes)>200 then raise exception 'Ingredients invalides'; end if;
 for l in select value from jsonb_array_elements(p_lignes) loop
   if nullif(l->>'subRecipeId','') is null then
     result:=result||jsonb_build_array(l||jsonb_build_object('qty',public.suite_num(l->'qty')*p_facteur,'prix',public.suite_num(l->'prix')*case when l->>'basePrix'='total' then p_facteur else 1 end));
   else
     sid:=(l->>'subRecipeId')::uuid;
     if sid=any(p_path) then raise exception 'Cycle de sous-recettes interdit'; end if;
     if nullif(l->>'stockArticleId','') is not null then raise exception 'Choisir un lien stock OU une sous-recette'; end if;
     select * into sub from public.recettes_libres where id=sid and client_id=p_client;
     if not found then raise exception 'Sous-recette absente ou hors etablissement'; end if;
     ratio:=p_facteur*public.suite_num(l->'qty')*public.suite_conversion_unite(l->>'unite',sub.unite_portion)/coalesce(sub.rendement_qte,sub.parts);
     result:=result||public.suite_aplatir_ingredients(p_client,sub.ingredients,array_append(p_path,sid),ratio);
     fixed:=sub.frais_fixes_da*ratio;
     if fixed>0 then result:=result||jsonb_build_array(jsonb_build_object('nom','Frais de base','qty',1,'unite','pcs','prix',fixed,'basePrix','total')); end if;
   end if;
   if jsonb_array_length(result)>2000 then raise exception 'Trop de lignes apres resolution des bases'; end if;
 end loop;
 return result;
end $$;
revoke all on function public.suite_aplatir_ingredients(uuid,jsonb,uuid[],numeric) from public,anon,authenticated;
create or replace function public.suite_valider_recette() returns trigger
language plpgsql security definer set search_path='' as $$
declare leaf jsonb;
begin
 perform pg_advisory_xact_lock(hashtextextended(coalesce(new.client_id,old.client_id)::text||':recettes-bases',0));
 if tg_op='DELETE' then
   if exists(select 1 from public.recettes_libres r cross join lateral jsonb_array_elements(r.ingredients) l where r.client_id=old.client_id and l->>'subRecipeId'=old.id::text) then raise exception 'Base utilisee : retirez-la des recettes parentes avant suppression'; end if;
   return old;
 end if;
 if auth.uid() is not null then perform public.suite_exiger(array['proprietaire','labo'],array['recettes']); end if;
 if public.patisgest_mon_role()='labo' then
   -- Modifier un grammage ne remet jamais à zéro les coûts masqués par la vue.
   new.ingredients:=(select coalesce(jsonb_agg(l||jsonb_build_object('prix',coalesce((select prev->'prix' from jsonb_array_elements(case when tg_op='UPDATE' then old.ingredients else '[]'::jsonb end) prev where prev->>'id'=l->>'id' limit 1),'0'::jsonb))),'[]'::jsonb) from jsonb_array_elements(new.ingredients) l);
   new.frais_fixes_da:=case when tg_op='UPDATE' then old.frais_fixes_da else 0 end;
   new.emballage_da:=case when tg_op='UPDATE' then old.emballage_da else 0 end;
   new.cuisson_mo_da:=case when tg_op='UPDATE' then old.cuisson_mo_da else 0 end;
   new.prix_vente_da:=case when tg_op='UPDATE' then old.prix_vente_da else 0 end;
 end if;
 for leaf in select value from jsonb_array_elements(new.ingredients) loop
   if nullif(leaf->>'subRecipeId','') is null and (
     (leaf->>'basePrix'='par_kg' and leaf->>'unite' not in ('g','kg')) or
     (leaf->>'basePrix'='par_L' and leaf->>'unite' not in ('ml','cl','L','l')) or
     (leaf->>'basePrix'='par_unite' and leaf->>'unite' not in ('pcs','pce','piece','pieces','pièce','pièces','parts','part','unite','unites','unité','unités'))
   ) then raise exception 'Unite incompatible avec la base de prix'; end if;
 end loop;
 if coalesce(new.rendement_qte,new.parts)<=0 or coalesce(new.rendement_qte,new.parts)>100000000 then raise exception 'Rendement invalide'; end if;
 if new.emballage_da is not null and new.cuisson_mo_da is not null then new.frais_fixes_da:=new.emballage_da+new.cuisson_mo_da; end if;
 if new.frais_fixes_da<0 then raise exception 'Frais invalides'; end if;
 perform public.suite_aplatir_ingredients(new.client_id,new.ingredients,array[new.id]);
 return new;
end $$;
revoke all on function public.suite_valider_recette() from public,anon,authenticated;
drop trigger if exists b_suite_valider_recette on public.recettes_libres;
create trigger b_suite_valider_recette before insert or update or delete on public.recettes_libres for each row execute function public.suite_valider_recette();

-- Conserve les gardes de la migration 60 et sa liaison FEFO. Les bases sont aplaties
-- uniquement dans la version de production, la fiche libre conserve ses liens réutilisables.
do $$ declare src text; before_text text; after_text text; begin
 select pg_get_functiondef('public.lier_recette_catalogue()'::regprocedure) into src;
 before_text:='for l in select value from jsonb_array_elements(new.ingredients) loop';
 after_text:='for l in select value from jsonb_array_elements(public.suite_aplatir_ingredients(new.client_id,new.ingredients,array[new.id])) loop';
 if position(after_text in src)=0 then
   if position(before_text in src)=0 then raise exception 'Corps liaison catalogue inattendu'; end if;
   src:=replace(src,before_text,after_text);
   src:=replace(src,'''produit'',''pcs'',0,''recette''','''produit'',new.unite_portion,0,''recette''');
   src:=replace(src,'set nom=new.nom,photo_url=new.photo_url,','set nom=new.nom,unite=new.unite_portion,photo_url=new.photo_url,');
   src:=replace(src,'values(new.client_id,f,n,new.parts,''pcs'',','values(new.client_id,f,n,coalesce(new.rendement_qte,new.parts),new.unite_portion,');
   src:=replace(src,'/new.parts,2)','/coalesce(new.rendement_qte,new.parts),2)');
   src:=replace(src,'''q'',q,''u'',coalesce(l->>''unite'',mat.unite)',
     '''q'',q*public.suite_conversion_unite(coalesce(l->>''unite'',mat.unite),mat.unite),''u'',mat.unite');
   -- Deux bases peuvent utiliser la même matière : grouper avant les besoins FEFO.
   src:=replace(src,'select coalesce(max(version),0)+1 into n',
     'select coalesce(jsonb_agg(jsonb_build_object(''articleId'',aid,''code'',code,''q'',qty,''u'',unit,''parage'',0)),''[]''::jsonb) into ings from (select x->>''articleId'' aid,x->>''code'' code,x->>''u'' unit,sum((x->>''q'')::numeric) qty from jsonb_array_elements(ings) x group by x->>''articleId'',x->>''code'',x->>''u'') g; select coalesce(max(version),0)+1 into n');
   execute src;
 end if;
end $$;
create or replace function public.suite_cascade_recettes() returns trigger
language plpgsql security definer set search_path='' as $$
begin
 if (new.ingredients,new.parts,new.rendement_qte,new.unite_portion,new.frais_fixes_da) is distinct from (old.ingredients,old.parts,old.rendement_qte,old.unite_portion,old.frais_fixes_da) then
   update public.recettes_libres r set updated_at=now() where r.client_id=new.client_id and exists(select 1 from jsonb_array_elements(r.ingredients) l where l->>'subRecipeId'=new.id::text);
 elsif pg_trigger_depth()>1 then
   update public.recettes_libres r set updated_at=now() where r.client_id=new.client_id and exists(select 1 from jsonb_array_elements(r.ingredients) l where l->>'subRecipeId'=new.id::text);
 end if;
 return new;
end $$;
revoke all on function public.suite_cascade_recettes() from public,anon,authenticated;
drop trigger if exists suite_cascade_recettes on public.recettes_libres;
create trigger suite_cascade_recettes after update on public.recettes_libres for each row execute function public.suite_cascade_recettes();

-- Vue de lecture : aucun coût d'ingrédient ne fuit vers le labo ou le vendeur.
create or replace view public.recettes_libres_visibles as
select r.id,r.client_id,r.nom,r.categorie,r.parts,
 case when public.patisgest_mon_role()='proprietaire' then r.frais_fixes_da else null end as frais_fixes_da,
 case when public.patisgest_mon_role()='proprietaire' then r.prix_vente_da else null end as prix_vente_da,
 case when public.patisgest_mon_role()='proprietaire' then r.ingredients else
   (select coalesce(jsonb_agg(l-'prix'-'coutDa'-'resolvedCostDa'),'[]'::jsonb) from jsonb_array_elements(r.ingredients) l) end as ingredients,
 r.statut_prix,r.cree_par,r.modifie_par,r.created_at,r.updated_at,r.photo_url,r.linked_article_id,r.linked_recipe_id,
 case when public.patisgest_mon_role()='proprietaire' then r.cout_unitaire_da else null end as cout_unitaire_da,
 r.rendement_qte,r.unite_portion,
 case when public.patisgest_mon_role()='proprietaire' then r.emballage_da else null end as emballage_da,
 case when public.patisgest_mon_role()='proprietaire' then r.cuisson_mo_da else null end as cuisson_mo_da,r.notes
from public.recettes_libres r
where r.client_id=public.patisgest_mon_client() and public.patisgest_mon_role() in ('proprietaire','labo') and public.patisgest_module_autorise('recettes');
revoke all on public.recettes_libres_visibles from public,anon;
grant select on public.recettes_libres_visibles to authenticated;

insert into public.app_schema_version(id,version) values(1,62) on conflict(id) do update set version=greatest(public.app_schema_version.version,excluded.version);

-- ===== 63-cohesion-sauvegarde-et-liaisons.sql =====
-- =====================================================================
-- Migration 63 — Cohésion sauvegarde/restauration & liaisons UI <-> Base.
--
-- Additive et rejouable (ne modifie aucune migration 01..62 ni Loi 18-07) :
--   1. Colonne `articles.alerte_jours` (0..365, défaut 7) + exposition sur
--      la vue `labo_articles` (aucune donnée financière).
--   2. RPC `retirer_stock_boutique_perte` : verrouille les lots actifs
--      FOR UPDATE, met qte_rest = 0, bloque = true, inscrit un mouvement
--      `perte` traçable (visible dans les pertes SIG) et une trace audit.
--   3. Liaison bidirectionnelle Équipe & horaires :
--        - `clients.telephone_contact_equipe`
--        - `patisgest_lister_acces_equipe()` (propriétaire)
--        - `patisgest_definir_telephone_equipe(text)` (propriétaire)
--        - `patisgest_contact_acces_equipe()` (membre du tenant, numéro seul)
--   4. Sauvegarde / Restauration étendue à toutes les tables métier 01..62
--      (37 tables enfants, dont `acces_equipe` et les 8 tables métier
--      Suite Pro DZ), prévalidation inter-tenant étendue et verrou de
--      restauration non forgeable pour éviter les doublons de `recettes_libres`.
--   5. Version de schéma -> 63.
-- =====================================================================

do $$ begin
  if to_regclass('public.app_schema_version') is null then
    raise exception 'Migration 63 : table app_schema_version absente (migrations 35..62 requises).';
  end if;
end $$;

-- ---------------------------------------------------------------------------
-- 1. Délai d'alerte DLC par article (partagé entre appareils et rôles)
-- ---------------------------------------------------------------------------
alter table public.articles
  add column if not exists alerte_jours integer not null default 7;

do $$ begin
  if not exists (
    select 1 from pg_constraint
     where conrelid = 'public.articles'::regclass
       and conname = 'articles_alerte_jours_check'
  ) then
    alter table public.articles
      add constraint articles_alerte_jours_check
      check (alerte_jours between 0 and 365);
  end if;
end $$;

-- Ajout en fin de vue pour préserver strictement les colonnes existantes.
create or replace view public.labo_articles with (security_barrier = true) as
  select id, client_id, code, nom, niveau, unite, seuil, allergenes, traces, created_at, origine, alerte_jours
    from public.articles
   where client_id = public.patisgest_mon_client()
     and public.patisgest_mon_role() = 'labo'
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

revoke all on public.labo_articles from public, anon;
grant select on public.labo_articles to authenticated, service_role;

-- RPC dédiée pour régler seuil + alerte_jours depuis propriétaire ET labo :
-- la politique restrictive `labo_sans_finance` interdit au labo tout SELECT
-- direct sur `public.articles` (afin de masquer pv_ht/tva), ce qui empêchait
-- un UPDATE direct côté labo. Cette RPC ne modifie et n'expose aucun prix.
create or replace function public.definir_alerte_article(
  p_article_id uuid,
  p_seuil numeric,
  p_alerte_jours integer default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $fn$
declare
  v_client uuid := public.patisgest_mon_client();
  v_role text := public.patisgest_mon_role();
  v_seuil numeric;
  v_jours integer;
begin
  if auth.uid() is null or v_client is null then
    raise exception 'Non authentifie.' using errcode = '42501';
  end if;
  if v_role not in ('proprietaire', 'labo') then
    raise exception 'Acces refuse : role proprietaire ou laboratoire requis.' using errcode = '42501';
  end if;
  if not (public.patisgest_module_autorise('stocks') or public.patisgest_module_autorise('achats')) then
    raise exception 'Module stocks ou achats desactive.' using errcode = '42501';
  end if;
  if p_article_id is null then
    raise exception 'Article obligatoire.' using errcode = 'P0001';
  end if;
  if p_seuil is null or p_seuil < 0 or p_seuil > 100000000 then
    raise exception 'Seuil minimum invalide.' using errcode = 'P0001';
  end if;
  if p_alerte_jours is not null and (p_alerte_jours < 0 or p_alerte_jours > 365) then
    raise exception 'Delai d''alerte DLC invalide (0 a 365 jours).' using errcode = 'P0001';
  end if;

  update public.articles
     set seuil = round(p_seuil, 4),
         alerte_jours = coalesce(p_alerte_jours, alerte_jours)
   where id = p_article_id
     and client_id = v_client
   returning seuil, alerte_jours into v_seuil, v_jours;

  if not found then
    raise exception 'Article introuvable pour cet etablissement.' using errcode = 'P0001';
  end if;

  return jsonb_build_object('article_id', p_article_id, 'seuil', v_seuil, 'alerte_jours', v_jours);
end
$fn$;

revoke all on function public.definir_alerte_article(uuid, numeric, integer) from public, anon, authenticated;
grant execute on function public.definir_alerte_article(uuid, numeric, integer) to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 2. Retrait comptoir / invendus -> mouvement `perte` + audit immuable
-- ---------------------------------------------------------------------------
create or replace function public.retirer_stock_boutique_perte(
  p_article_id uuid,
  p_site_id uuid default null,
  p_motif text default 'Invendus / retrait comptoir'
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
  v_article_nom text;
  v_today date := (now() at time zone 'Africa/Algiers')::date;
  v_motif text := coalesce(nullif(left(btrim(coalesce(p_motif, '')), 120), ''), 'Invendus / retrait comptoir');
  v_lot record;
  v_lots_count integer := 0;
  v_total_qte numeric := 0;
  v_total_val numeric := 0;
begin
  perform public.patisgest_exiger_modules(string_to_array('stocks', '|'));
  if v_auth is null then
    raise exception 'Non authentifie.' using errcode = '42501';
  end if;
  if p_article_id is null then
    raise exception 'Article obligatoire.' using errcode = 'P0001';
  end if;

  select u.client_id, u.role::text, coalesce(u.email, 'inconnu')
    into v_client, v_role, v_email
    from public.utilisateurs u
   where u.auth_user_id = v_auth
   limit 1;

  if v_client is null then
    raise exception 'Compte introuvable.' using errcode = '42501';
  end if;
  if v_role not in ('proprietaire', 'labo') then
    raise exception 'Role non autorise a retirer des produits du comptoir.' using errcode = '42501';
  end if;
  if not coalesce((public.patisgest_verifier_acces_equipe()->>'autorise')::boolean, false) then
    raise exception 'Acces equipe suspendu.' using errcode = '42501';
  end if;

  select a.nom into v_article_nom
    from public.articles a
   where a.id = p_article_id and a.client_id = v_client;
  if v_article_nom is null then
    raise exception 'Article introuvable ou hors perimetre.' using errcode = 'P0001';
  end if;

  if p_site_id is not null then
    if not exists (select 1 from public.sites s where s.id = p_site_id and s.client_id = v_client) then
      raise exception 'Site introuvable ou hors perimetre.' using errcode = 'P0001';
    end if;
    if not public.patisgest_site_autorise(p_site_id) then
      raise exception 'Site non autorise pour ce compte.' using errcode = '42501';
    end if;
  end if;

  for v_lot in
    select l.id, l.site_id, l.numero, l.qte_rest, l.pu
      from public.lots l
     where l.client_id = v_client
       and l.article_id = p_article_id
       and l.qte_rest > 0
       and (p_site_id is null or l.site_id = p_site_id)
       and public.patisgest_site_autorise(l.site_id)
     order by l.id
       for update
  loop
    update public.lots
       set qte_rest = 0,
           bloque = true,
           bloque_motif = v_motif
     where id = v_lot.id;

    insert into public.mouvements (
      client_id, article_id, lot_id, site_id, type, qte, pu, ref, motif, date_mvt
    ) values (
      v_client, p_article_id, v_lot.id, v_lot.site_id, 'perte',
      -v_lot.qte_rest, coalesce(v_lot.pu, 0),
      'RETRAIT-' || left(v_lot.numero, 40), v_motif, v_today
    );

    v_lots_count := v_lots_count + 1;
    v_total_qte := v_total_qte + v_lot.qte_rest;
    v_total_val := v_total_val + round(v_lot.qte_rest * coalesce(v_lot.pu, 0), 2);
  end loop;

  if v_lots_count > 0 and to_regclass('public.journal_audit') is not null then
    insert into public.journal_audit (
      client_id, acteur_id, acteur_email, action, table_cible, ligne_id, details
    ) values (
      v_client, v_auth, v_email, 'retrait_comptoir_perte', 'lots', p_article_id,
      jsonb_build_object(
        'article_nom', v_article_nom,
        'site_id', p_site_id,
        'lots', v_lots_count,
        'quantite_retiree', v_total_qte,
        'motif', v_motif
      )
    );
  end if;

  return jsonb_build_object(
    'lots', v_lots_count,
    'quantite_retiree', v_total_qte,
    'valeur_perte_da', case when v_role = 'proprietaire' then v_total_val else null end
  );
end
$fn$;

revoke all on function public.retirer_stock_boutique_perte(uuid, uuid, text) from public, anon, authenticated;
grant execute on function public.retirer_stock_boutique_perte(uuid, uuid, text) to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 3. Accès équipe : lecture multi-appareils & téléphone contact patron en base
-- ---------------------------------------------------------------------------
alter table public.clients
  add column if not exists telephone_contact_equipe text;

create or replace function public.patisgest_definir_telephone_equipe(p_telephone text)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $fn$
declare
  v_client uuid := public.patisgest_mon_client();
  v_tel text := left(btrim(coalesce(p_telephone, '')), 30);
begin
  if public.patisgest_mon_role() is distinct from 'proprietaire' then
    raise exception 'Reserve au proprietaire.' using errcode = '42501';
  end if;
  if v_client is null then
    raise exception 'Client introuvable.' using errcode = '42501';
  end if;
  if v_tel <> '' and v_tel !~ '^[0-9+\s().-]{6,30}$' then
    raise exception 'Numero de telephone invalide.' using errcode = 'P0001';
  end if;

  update public.clients
     set telephone_contact_equipe = nullif(v_tel, '')
   where id = v_client;

  return jsonb_build_object('owner_phone', coalesce(nullif(v_tel, ''), ''));
end
$fn$;

revoke all on function public.patisgest_definir_telephone_equipe(text) from public, anon, authenticated;
grant execute on function public.patisgest_definir_telephone_equipe(text) to authenticated, service_role;

create or replace function public.patisgest_lister_acces_equipe()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $fn$
declare
  v_client uuid := public.patisgest_mon_client();
  v_owner_phone text;
  v_accounts jsonb;
begin
  if public.patisgest_mon_role() is distinct from 'proprietaire' then
    raise exception 'Reserve au proprietaire.' using errcode = '42501';
  end if;
  if v_client is null then
    raise exception 'Client introuvable.' using errcode = '42501';
  end if;

  select coalesce(
    nullif(btrim(c.telephone_contact_equipe), ''),
    nullif(btrim((
      select u.telephone from public.utilisateurs u
       where u.client_id = v_client and u.role = 'proprietaire'
         and nullif(btrim(u.telephone), '') is not null
       order by u.created_at asc limit 1
    )), ''),
    nullif(btrim(c.telephone), ''),
    ''
  )
    into v_owner_phone
    from public.clients c
   where c.id = v_client;

  select coalesce(jsonb_agg(jsonb_build_object(
    'id', ae.id,
    'nom', ae.nom,
    'email', ae.email,
    'role', ae.role,
    'site_id', ae.site_id,
    'boutique_nom', ae.boutique_nom,
    'actif', ae.actif,
    'premiere_connexion_approuvee', ae.premiere_connexion_approuvee,
    'horaire_actif', ae.horaire_actif,
    'horaire_debut', ae.horaire_debut,
    'horaire_fin', ae.horaire_fin,
    'acces_temporaire_jusqu', ae.acces_temporaire_jusqu,
    'cree_le', ae.cree_le
  ) order by ae.cree_le asc, ae.email asc), '[]'::jsonb)
    into v_accounts
    from public.acces_equipe ae
   where ae.client_id = v_client;

  return jsonb_build_object(
    'owner_phone', coalesce(v_owner_phone, ''),
    'accounts', v_accounts
  );
end
$fn$;

revoke all on function public.patisgest_lister_acces_equipe() from public, anon, authenticated;
grant execute on function public.patisgest_lister_acces_equipe() to authenticated, service_role;
