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

-- --------------------------------------------------- outil DDL non exposé
revoke all on function public.rls_auto_enable() from public, anon, authenticated;

-- ===== 18-restauration-sauvegarde.sql =====
-- =====================================================================
-- Migration 18 — US-15.2 : restauration d'une sauvegarde complète.
--
-- Constat mesuré sur la base (2026-11-17), policies par table :
--   ventes, clotures, recette_versions, recette_familles,
--   ordres_fabrication, transferts, bons_commande, cakes,
--   historique_prix, fournisseurs, z_imports  → SELECT seulement.
-- Ces tables s'écrivent par des RPC SECURITY DEFINER, jamais en direct.
-- Conséquence : une restauration faite par un simple INSERT côté client
-- échouerait au milieu et laisserait une base à moitié restaurée, en
-- annonçant un succès partiel. C'est exactement le « données identiques »
-- de CA-15 que l'on veut pouvoir prouver.
--
-- Cette migration fournit public.restaurer_sauvegarde(jsonb) :
--   * SECURITY DEFINER + garde de rôle explicite (proprietaire seulement),
--     même principe que simuler_recette / creer_of en migration 17 ;
--   * une seule transaction : tout ou rien ;
--   * client_id forcé à celui de l'appelant, TOUTE autre valeur est refusée
--     (empêche un dump forgé d'écrire chez un autre tenant) ;
--   * ordre topologique imposé, insertion colonne par colonne via jsonb_populate_record ;
--   * les lignes déjà présentes (même PK) sont comptées, pas fatales.
--
-- Rejouable (create or replace + revoke/grant).
-- =====================================================================

create or replace function public.restaurer_sauvegarde(p_dump jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $fn$
declare
  v_auth   uuid := auth.uid();
  v_client uuid;
  v_role   text;
  v_tbl    text;
  v_lignes jsonb;
  v_n      int;
  v_insere jsonb := '{}'::jsonb;
  v_ignore jsonb := '{}'::jsonb;
  -- Ordre topologique : une table n'apparaît qu'après celles qu'elle référence.
  v_ordre  text[] := array[
    'sites','fournisseurs','articles','conversions','parametres_couts',
    'recette_familles','recette_versions','lots','mouvements','historique_prix',
    'bons_commande','ordres_fabrication','ventes','z_imports','clotures',
    'transferts','cakes','releve_temperatures','nettoyages','non_conformites',
    'taches_planning'
  ];
begin
  if v_auth is null then raise exception 'Non authentifie.'; end if;
  select u.client_id, u.role::text into v_client, v_role
    from public.utilisateurs u where u.auth_user_id = v_auth limit 1;
  if v_client is null then raise exception 'Compte introuvable.'; end if;
  -- Restaurer, c'est réécrire toutes les données de l'établissement.
  if v_role is distinct from 'proprietaire' then
    raise exception 'Role non autorise : restauration reservee au proprietaire.';
  end if;

  if p_dump is null or jsonb_typeof(p_dump) <> 'object' then
    raise exception 'Sauvegarde illisible.';
  end if;
  if p_dump->>'client_id' is distinct from v_client::text then
    raise exception 'Cette sauvegarde appartient a un autre etablissement.';
  end if;
  if jsonb_typeof(p_dump->'tables') <> 'array' then
    raise exception 'Sauvegarde sans tables.';
  end if;

  -- La racine doit exister : 21 cles etrangeres pointent vers clients.id.
  -- Une base vierge sans la ligne clients ne peut pas etre restauree ; on le
  -- dit explicitement au lieu d'echouer sur une violation de FK a mi-parcours.
  if not exists (select 1 from public.clients where id = v_client) then
    raise exception 'Etablissement introuvable : creez la fiche client avant de restaurer.';
  end if;

  foreach v_tbl in array v_ordre loop
    select t->'lignes' into v_lignes
      from jsonb_array_elements(p_dump->'tables') t
     where t->>'table' = v_tbl;
    if v_lignes is null or jsonb_typeof(v_lignes) <> 'array' or jsonb_array_length(v_lignes) = 0 then
      continue;
    end if;

    -- Garde multi-tenant : toute ligne portant un client_id étranger fait
    -- échouer la restauration AVANT d'écrire quoi que ce soit.
    if exists (
      select 1 from jsonb_array_elements(v_lignes) l
       where l ? 'client_id' and l->>'client_id' is distinct from v_client::text
    ) then
      raise exception 'Ligne etrangere detectee dans la table % : restauration refusee.', v_tbl;
    end if;

    begin
      if v_tbl = 'sites' then
        insert into public.sites select r.* from jsonb_populate_recordset(null::public.sites, v_lignes) r;
      elsif v_tbl = 'fournisseurs' then
        insert into public.fournisseurs select r.* from jsonb_populate_recordset(null::public.fournisseurs, v_lignes) r;
      elsif v_tbl = 'articles' then
        insert into public.articles select r.* from jsonb_populate_recordset(null::public.articles, v_lignes) r;
      elsif v_tbl = 'conversions' then
        insert into public.conversions select r.* from jsonb_populate_recordset(null::public.conversions, v_lignes) r;
      elsif v_tbl = 'parametres_couts' then
        insert into public.parametres_couts select r.* from jsonb_populate_recordset(null::public.parametres_couts, v_lignes) r;
      elsif v_tbl = 'recette_familles' then
        insert into public.recette_familles select r.* from jsonb_populate_recordset(null::public.recette_familles, v_lignes) r;
      elsif v_tbl = 'recette_versions' then
        insert into public.recette_versions select r.* from jsonb_populate_recordset(null::public.recette_versions, v_lignes) r;
      elsif v_tbl = 'lots' then
        insert into public.lots select r.* from jsonb_populate_recordset(null::public.lots, v_lignes) r;
      elsif v_tbl = 'mouvements' then
        insert into public.mouvements select r.* from jsonb_populate_recordset(null::public.mouvements, v_lignes) r;
      elsif v_tbl = 'historique_prix' then
        insert into public.historique_prix select r.* from jsonb_populate_recordset(null::public.historique_prix, v_lignes) r;
      elsif v_tbl = 'bons_commande' then
        insert into public.bons_commande select r.* from jsonb_populate_recordset(null::public.bons_commande, v_lignes) r;
      elsif v_tbl = 'ordres_fabrication' then
        insert into public.ordres_fabrication select r.* from jsonb_populate_recordset(null::public.ordres_fabrication, v_lignes) r;
      elsif v_tbl = 'ventes' then
        insert into public.ventes select r.* from jsonb_populate_recordset(null::public.ventes, v_lignes) r;
      elsif v_tbl = 'z_imports' then
        insert into public.z_imports select r.* from jsonb_populate_recordset(null::public.z_imports, v_lignes) r;
      elsif v_tbl = 'clotures' then
        insert into public.clotures select r.* from jsonb_populate_recordset(null::public.clotures, v_lignes) r;
      elsif v_tbl = 'transferts' then
        insert into public.transferts select r.* from jsonb_populate_recordset(null::public.transferts, v_lignes) r;
      elsif v_tbl = 'cakes' then
        insert into public.cakes select r.* from jsonb_populate_recordset(null::public.cakes, v_lignes) r;
      elsif v_tbl = 'releve_temperatures' then
        insert into public.releve_temperatures select r.* from jsonb_populate_recordset(null::public.releve_temperatures, v_lignes) r;
      elsif v_tbl = 'nettoyages' then
        insert into public.nettoyages select r.* from jsonb_populate_recordset(null::public.nettoyages, v_lignes) r;
      elsif v_tbl = 'non_conformites' then
        insert into public.non_conformites select r.* from jsonb_populate_recordset(null::public.non_conformites, v_lignes) r;
      elsif v_tbl = 'taches_planning' then
        insert into public.taches_planning select r.* from jsonb_populate_recordset(null::public.taches_planning, v_lignes) r;
      end if;
      get diagnostics v_n = row_count;
      v_insere := v_insere || jsonb_build_object(v_tbl, v_n);
    exception
      when unique_violation then
        -- Lignes déjà présentes : on ne double pas, on le signale.
        v_ignore := v_ignore || jsonb_build_object(v_tbl, jsonb_array_length(v_lignes));
    end;
  end loop;

  return jsonb_build_object('insere', v_insere, 'ignore', v_ignore);
end;
$fn$;

-- Aucun droit hérité de PUBLIC, puis exécution limitée aux comptes connectés.
revoke all on function public.restaurer_sauvegarde(jsonb) from public, anon, authenticated;
grant execute on function public.restaurer_sauvegarde(jsonb) to authenticated, service_role;

-- ===== 19-confidentialite-familles-recettes.sql =====
-- Les familles de recettes exposent la structure de gamme, même en l'absence
-- de versions. Aligner leur lecture (y compris via PostgREST) sur la migration
-- 17 : uniquement le propriétaire et le laboratoire du même établissement.

drop policy if exists recette_familles_tenant_read on public.recette_familles;
drop policy if exists recette_familles_cost_read on public.recette_familles;
create policy recette_familles_cost_read on public.recette_familles
  for select to authenticated using (
    client_id = public.patisgest_mon_client()
    and public.patisgest_mon_role() in ('proprietaire', 'labo')
  );

-- ===== 20-creation-fournisseur.sql =====
-- US-15.3 — ajout d'une fiche fournisseur depuis Achats / le guide.
-- Pas d'UPDATE ni de DELETE : accès en insertion au seul établissement du rôle autorisé.

-- Remplacer les grants INSERT par défaut de Supabase par les deux colonnes utiles.
revoke insert on public.fournisseurs from public, anon, authenticated;
grant insert (client_id, nom) on public.fournisseurs to authenticated;

drop policy if exists fournisseurs_tenant_insert on public.fournisseurs;
create policy fournisseurs_tenant_insert on public.fournisseurs
  for insert to authenticated with check (
    client_id = public.patisgest_mon_client()
    and public.patisgest_mon_role() in ('proprietaire', 'labo')
    and char_length(btrim(nom)) between 1 and 120
  );

-- ===== 21-prix-demain-panier.sql =====
-- =====================================================================
-- Migration 21 — Volets A & B :
--   * Confidentialité RLS sur `historique_prix` et `bons_commande`
--     (prix d'achat fournisseurs réservés à proprietaire et labo).
--   * `receptionner_lot` alimente `historique_prix` dès que p_pu > 0
--     (mercuriale vérifiée sans ressaisie, sans OCR).
--   * Éligibilité FEFO explicite : exclusion des lots bloqués ET des lots
--     périmés (`l.dlc is null or l.dlc >= current_date` / `p_date`) dans
--     `vendre_panier`, `vendre_article`, `demarrer_of`, `transferer_article`
--     et `importer_z` — traçabilité, blocage et rappel intégralement conservés.
--   * Panier de caisse multiproduit atomique & idempotent (`vendre_panier`),
--     verrouillage ordonné anti-interblocage, arrondi exact au centime par
--     ligne, mode de règlement enregistré (`ventes.mode_paiement`, nullable
--     pour compatibilité sauvegarde v1).
--   * Table `demandes_reassort` + RPC `creer_demande_reassort` et
--     `traiter_demandes_reassort` (« Demain au labo » : boutique → labo).
--   * Transferts tracés avec `ref` et `responsable` (nullables).
--   * `saisir_cloture` enrichi d'un `p_caisse_bilan` facultatif séparé des
--     6 flux quantités produits (`clotures.caisse_bilan`, nullable).
--   * `restaurer_sauvegarde` mis à jour avec `demandes_reassort` tout en
--     acceptant les sauvegardes v1 antérieures (22 tables).
--
-- Migration 100 % idempotente et rejouable. Aucun reseed de données.
-- =====================================================================

-- ---------------------------------------------------------------------
-- 1. Confidentialité des prix d'achat fournisseurs (RLS)
-- ---------------------------------------------------------------------
drop policy if exists historique_prix_tenant_read on public.historique_prix;
drop policy if exists historique_prix_cout_read on public.historique_prix;
create policy historique_prix_cout_read on public.historique_prix
  for select to authenticated
  using (
    client_id = public.patisgest_mon_client()
    and public.patisgest_mon_role() in ('proprietaire', 'labo')
  );

drop policy if exists bons_commande_tenant_read on public.bons_commande;
drop policy if exists bons_commande_cout_read on public.bons_commande;
create policy bons_commande_cout_read on public.bons_commande
  for select to authenticated
  using (
    client_id = public.patisgest_mon_client()
    and public.patisgest_mon_role() in ('proprietaire', 'labo')
  );

-- ---------------------------------------------------------------------
-- 2. Colonnes nullables (100 % compatibles jsonb_populate_recordset v1)
-- ---------------------------------------------------------------------
alter table public.ventes
  add column if not exists mode_paiement text null;

alter table public.ventes
  drop constraint if exists ventes_mode_paiement_valid;
alter table public.ventes
  add constraint ventes_mode_paiement_valid
  check (mode_paiement is null or mode_paiement in ('especes', 'carte', 'cheque_virement'));

alter table public.transferts
  add column if not exists ref text null;
alter table public.transferts
  add column if not exists responsable text null;

alter table public.clotures
  add column if not exists caisse_bilan jsonb null;

-- ---------------------------------------------------------------------
-- 3. Table `demandes_reassort` (« Demain au labo » : boutique -> labo)
-- ---------------------------------------------------------------------
create table if not exists public.demandes_reassort (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references public.clients(id) on delete cascade,
  site_id uuid not null references public.sites(id) on delete cascade,
  article_id uuid not null references public.articles(id) on delete cascade,
  date_cible date not null,
  qte numeric(14,4) not null check (qte > 0 and qte <= 100000000),
  motif text not null default '',
  demandeur text not null default '',
  statut text not null default 'ouverte'
    check (statut in ('ouverte', 'planifiee', 'transferee', 'annulee')),
  of_id uuid null references public.ordres_fabrication(id) on delete set null,
  transfert_id uuid null references public.transferts(id) on delete set null,
  created_at timestamptz not null default now()
);

create index if not exists demandes_reassort_client_date_idx
  on public.demandes_reassort (client_id, date_cible, statut);

alter table public.demandes_reassort enable row level security;

revoke all on table public.demandes_reassort from public, anon;
grant select on table public.demandes_reassort to authenticated, service_role;

drop policy if exists demandes_reassort_tenant_read on public.demandes_reassort;
create policy demandes_reassort_tenant_read on public.demandes_reassort
  for select to authenticated
  using (client_id = public.patisgest_mon_client());

create or replace function public.creer_demande_reassort(
  p_site_id uuid,
  p_article_id uuid,
  p_date_cible date,
  p_qte numeric,
  p_motif text default '',
  p_demandeur text default ''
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
  v_art record;
  v_motif text := trim(coalesce(p_motif, ''));
  v_demandeur text := trim(coalesce(p_demandeur, ''));
  v_id uuid;
begin
  if v_auth is null then raise exception 'Non authentifie.'; end if;
  select u.client_id, u.role::text into v_client, v_role
    from public.utilisateurs u where u.auth_user_id = v_auth limit 1;
  if v_client is null then raise exception 'Compte introuvable.'; end if;
  if v_role not in ('proprietaire', 'labo', 'vendeur') then
    raise exception 'Role non autorise.';
  end if;

  if p_site_id is null or p_article_id is null or p_date_cible is null then
    raise exception 'Boutique, produit et date cible sont obligatoires.';
  end if;
  if p_qte is null or p_qte <= 0 or p_qte > 100000000 then
    raise exception 'Quantite demandee invalide.';
  end if;
  if length(v_motif) > 200 then
    raise exception 'Motif trop long (200 caracteres maximum).';
  end if;
  if length(v_demandeur) > 80 then
    raise exception 'Demandeur trop long (80 caracteres maximum).';
  end if;

  select s.client_id into v_site_client from public.sites s where s.id = p_site_id;
  if v_site_client is distinct from v_client then
    raise exception 'Boutique introuvable ou hors perimetre.';
  end if;

  select a.id, a.client_id, a.niveau, a.nom into v_art
    from public.articles a where a.id = p_article_id;
  if v_art.client_id is distinct from v_client or v_art.niveau <> 'produit' then
    raise exception 'Produit fini introuvable ou hors perimetre.';
  end if;

  insert into public.demandes_reassort
    (client_id, site_id, article_id, date_cible, qte, motif, demandeur, statut)
  values
    (v_client, p_site_id, p_article_id, p_date_cible, round(p_qte, 4), v_motif, v_demandeur, 'ouverte')
  returning id into v_id;

  return jsonb_build_object('id', v_id, 'produit', v_art.nom, 'qte', round(p_qte, 4), 'date_cible', p_date_cible);
end;
$$;

revoke all on function public.creer_demande_reassort(uuid, uuid, date, numeric, text, text) from public, anon, authenticated;
grant execute on function public.creer_demande_reassort(uuid, uuid, date, numeric, text, text) to authenticated, service_role;

create or replace function public.traiter_demandes_reassort(
  p_ids uuid[],
  p_statut text,
  p_of_id uuid default null,
  p_transfert_id uuid default null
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
  v_count int := 0;
begin
  if v_auth is null then raise exception 'Non authentifie.'; end if;
  select u.client_id, u.role::text into v_client, v_role
    from public.utilisateurs u where u.auth_user_id = v_auth limit 1;
  if v_client is null then raise exception 'Compte introuvable.'; end if;
  if v_role not in ('proprietaire', 'labo') then
    raise exception 'Role non autorise : validation reservee au laboratoire ou au proprietaire.';
  end if;
  if p_statut not in ('ouverte', 'planifiee', 'transferee', 'annulee') then
    raise exception 'Statut de demande invalide.';
  end if;
  if p_ids is null or coalesce(array_length(p_ids, 1), 0) = 0 then
    return jsonb_build_object('updated', 0);
  end if;
  if p_of_id is not null and not exists (
    select 1 from public.ordres_fabrication o where o.id = p_of_id and o.client_id = v_client
  ) then
    raise exception 'OF hors perimetre.';
  end if;
  if p_transfert_id is not null and not exists (
    select 1 from public.transferts t where t.id = p_transfert_id and t.client_id = v_client
  ) then
    raise exception 'Transfert hors perimetre.';
  end if;

  update public.demandes_reassort d
     set statut = p_statut,
         of_id = coalesce(p_of_id, d.of_id),
         transfert_id = coalesce(p_transfert_id, d.transfert_id)
   where d.client_id = v_client
     and d.id = any(p_ids);
  get diagnostics v_count = row_count;

  return jsonb_build_object('updated', v_count, 'statut', p_statut);
end;
$$;

revoke all on function public.traiter_demandes_reassort(uuid[], text, uuid, uuid) from public, anon, authenticated;
grant execute on function public.traiter_demandes_reassort(uuid[], text, uuid, uuid) to authenticated, service_role;

-- ---------------------------------------------------------------------
-- 4. Réception de lot : alimente aussi `historique_prix` quand p_pu > 0
-- ---------------------------------------------------------------------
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
as $$
declare
  v_auth uuid := auth.uid();
  v_client uuid;
  v_role text;
  v_lot uuid;
  v_numero text := trim(coalesce(p_numero, ''));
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
  if p_qte is null or p_qte <= 0 or p_qte > 100000000 then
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

  insert into public.lots (client_id, article_id, site_id, fournisseur_id, numero, qte_init, qte_rest, pu, dlc, ref)
  values (v_client, p_article_id, p_site_id, p_fournisseur_id, v_numero, p_qte, p_qte, p_pu, p_dlc, nullif(trim(coalesce(p_ref, '')), ''))
  returning id into v_lot;

  insert into public.mouvements (client_id, article_id, lot_id, site_id, type, qte, pu, ref, motif)
  values (v_client, p_article_id, v_lot, p_site_id, 'reception', p_qte, p_pu, v_numero, 'Réception');

  if p_pu > 0 then
    insert into public.historique_prix (client_id, article_id, fournisseur_id, date_prix, pu)
    values (v_client, p_article_id, p_fournisseur_id, current_date, p_pu);
  end if;

  return v_lot;
end;
$$;

revoke all on function public.receptionner_lot(uuid, uuid, text, numeric, numeric, date, uuid, text) from public, anon, authenticated;
grant execute on function public.receptionner_lot(uuid, uuid, text, numeric, numeric, date, uuid, text) to authenticated, service_role;

-- ---------------------------------------------------------------------
-- 5. Panier caisse multiproduit atomique & FEFO éligible (`vendre_panier`)
-- ---------------------------------------------------------------------
create or replace function public.vendre_panier(
  p_site_id uuid,
  p_lignes jsonb,
  p_ticket text,
  p_mode_paiement text default 'especes'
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
  v_ticket text := trim(coalesce(p_ticket, ''));
  v_mode text := coalesce(nullif(trim(coalesce(p_mode_paiement, '')), ''), 'especes');
  v_existing record;
  v_sale_id uuid;
  v_numero text;
  v_item record;
  v_art record;
  v_remaining numeric;
  v_line_missing numeric;
  v_missing_total numeric := 0;
  v_take numeric;
  v_line_ht numeric;
  v_line_ttc numeric;
  v_total_ht numeric := 0;
  v_total_ttc numeric := 0;
  v_consumed jsonb;
  v_all_lots jsonb := '[]'::jsonb;
  v_lignes_out jsonb := '[]'::jsonb;
  v_manquants jsonb := '[]'::jsonb;
  r record;
begin
  if v_auth is null then raise exception 'Non authentifie.'; end if;
  if p_site_id is null then raise exception 'Site obligatoire.'; end if;
  if length(v_ticket) < 1 or length(v_ticket) > 80 then
    raise exception 'Ticket invalide.';
  end if;
  if v_mode not in ('especes', 'carte', 'cheque_virement') then
    raise exception 'Mode de reglement invalide.';
  end if;
  if p_lignes is null or jsonb_typeof(p_lignes) <> 'array'
     or jsonb_array_length(p_lignes) < 1 or jsonb_array_length(p_lignes) > 50 then
    raise exception 'Le panier doit contenir entre 1 et 50 produits.';
  end if;

  select u.client_id, u.role::text into v_client, v_role
    from public.utilisateurs u where u.auth_user_id = v_auth limit 1;
  if v_client is null then raise exception 'Compte introuvable.'; end if;
  if v_role not in ('proprietaire', 'labo', 'vendeur') then
    raise exception 'Role non autorise a vendre.';
  end if;

  -- Idempotence : le rejeu d'un ticket déjà enregistré ne déduit jamais deux fois le stock.
  select v.id, v.numero, v.total_ht, v.total_ttc, v.mode_paiement
    into v_existing
    from public.ventes v
   where v.client_id = v_client and v.ticket = v_ticket
   limit 1;
  if v_existing.id is not null then
    return jsonb_build_object(
      'sale_id', v_existing.id,
      'numero', v_existing.numero,
      'duplicate', true,
      'missing', 0,
      'totalHT', v_existing.total_ht,
      'totalTTC', v_existing.total_ttc,
      'modePaiement', v_existing.mode_paiement,
      'lots', '[]'::jsonb
    );
  end if;

  select s.client_id into v_site_client from public.sites s where s.id = p_site_id;
  if v_site_client is null then raise exception 'Site introuvable.'; end if;
  if v_site_client <> v_client then raise exception 'Site hors perimetre.'; end if;

  v_numero := 'V-' || to_char(current_timestamp, 'YYMMDDHH24MISS') || '-' || substr(md5(v_auth::text || clock_timestamp()::text), 1, 6);

  begin
    insert into public.ventes
      (client_id, site_id, numero, ticket, date_vente, source, mode_paiement, lignes, manquants, total_ht, total_ttc)
    values
      (v_client, p_site_id, v_numero, v_ticket, current_date, 'caisse', v_mode, '[]'::jsonb, '[]'::jsonb, 0, 0)
    returning id into v_sale_id;
  exception when unique_violation then
    select v.id, v.numero, v.total_ht, v.total_ttc, v.mode_paiement
      into v_existing
      from public.ventes v
     where v.client_id = v_client and v.ticket = v_ticket
     limit 1;
    return jsonb_build_object(
      'sale_id', v_existing.id,
      'numero', v_existing.numero,
      'duplicate', true,
      'missing', 0,
      'totalHT', coalesce(v_existing.total_ht, 0),
      'totalTTC', coalesce(v_existing.total_ttc, 0),
      'modePaiement', v_existing.mode_paiement,
      'lots', '[]'::jsonb
    );
  end;

  -- Fusion des doublons et tri déterministe par article_id (zéro interblocage FOR UPDATE).
  for v_item in
    select
      (coalesce(x->>'articleId', x->>'article_id'))::uuid as article_id,
      round(sum((x->>'qte')::numeric), 4) as qte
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
    if v_art.pv_ht is null or v_art.pv_ht < 0 or v_art.tva is null or v_art.tva < 0 or v_art.tva > 100 then
      raise exception 'Prix ou TVA article invalide.';
    end if;

    v_remaining := v_item.qte;
    v_line_missing := 0;
    v_consumed := '[]'::jsonb;

    -- FEFO éligible : ni lot bloqué, ni lot périmé (dlc < current_date).
    for r in
      select l.id, l.qte_rest, l.numero
        from public.lots l
       where l.client_id = v_client
         and l.article_id = v_art.id
         and l.site_id = p_site_id
         and not l.bloque
         and l.qte_rest > 0
         and (l.dlc is null or l.dlc >= current_date)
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
$$;

revoke all on function public.vendre_panier(uuid, jsonb, text, text) from public, anon, authenticated;
grant execute on function public.vendre_panier(uuid, jsonb, text, text) to authenticated, service_role;

-- Compatibilité ascendante : `vendre_article` délègue à `vendre_panier` (FEFO éligible).
create or replace function public.vendre_article(
  p_article_id uuid,
  p_site_id uuid,
  p_qte numeric,
  p_ticket text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
begin
  if p_article_id is null or p_site_id is null then
    raise exception 'Article et site obligatoires.';
  end if;
  return public.vendre_panier(
    p_site_id,
    jsonb_build_array(jsonb_build_object('articleId', p_article_id, 'qte', p_qte)),
    p_ticket,
    'especes'
  );
end;
$$;

revoke all on function public.vendre_article(uuid, uuid, numeric, text) from public, anon, authenticated;
grant execute on function public.vendre_article(uuid, uuid, numeric, text) to authenticated, service_role;

-- ---------------------------------------------------------------------
-- 6. FEFO éligible en production (`demarrer_of`) et en transfert (`transferer_article`)
-- ---------------------------------------------------------------------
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
       order by l.congele asc, l.dlc asc nulls last, l.date_reception asc, l.id asc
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

revoke all on function public.demarrer_of(uuid) from public, anon, authenticated;
grant execute on function public.demarrer_of(uuid) to authenticated, service_role;

drop function if exists public.transferer_article(uuid, uuid, uuid, numeric, text);

create or replace function public.transferer_article(
  p_article_id uuid,
  p_from_site_id uuid,
  p_to_site_id uuid,
  p_qte numeric,
  p_motif text,
  p_responsable text default null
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
begin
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
