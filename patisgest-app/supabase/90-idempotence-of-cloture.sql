-- =====================================================================
-- Migration 90 — Idempotence totale de `creer_of` + verrou de clôture
-- (P2-1 : S07-F001 hash payload 409 sur divergence · S07-F003 advisory
--  lock de clôture par tenant/site/jour).
--
-- État avant : `creer_of` (16) déduplique déjà par `client_ref` (retour
-- `duplicate:true`), mais un REPLAY du même client_ref avec un payload
-- DIFFÉRENT (autre recette, autre quantité, autre date) renvoyait
-- silencieusement le premier OF : divergence invisible. Et deux clôtures
-- soumises en concurrence couraient ensemble entre le `select max(revision)`
-- et l'insert (l'index unique clotures_revision_unique rejetait la seconde
-- avec une erreur brute de séquence).
--
-- Cette migration :
--   * `ordres_fabrication.payload_hash` : md5(version|site|qte|date) figé à
--     la création ; au replay, divergence => exception `OF409` (le client
--     sait qu'il doit créer un NOUVEAU client_ref) ; les lignes historiques
--     (hash NULL) restent tolérantes (`duplicate:true`) ;
--   * `pg_advisory_xact_lock` sur `client:creer_of:<ref>` : deux replays
--     concurrents du même client_ref sont sérialisés (plus de course
--     insert/insert autour de l'index unique) ;
--   * `pg_advisory_xact_lock` sur `client:cloture:site:date` dans
--     `saisir_cloture` : la seconde clôture concurrente attend, puis voit la
--     révision existante et suit le chemin propre (refus, ou révision n+1).
--
-- Corps complets repris de 16 (creer_of) et 21 (saisir_cloture) — derniers
-- états de la chaîne — avec uniquement les additions documentées ci-dessus.
-- Rejouable.
-- =====================================================================

begin;

alter table public.ordres_fabrication add column if not exists payload_hash text;

-- ---------------------------------------------------------------- creer_of (v3)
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
  v_ref text := nullif(trim(coalesce(p_client_ref, '')), '');
  v_payload_hash text;
  v_hash_existant text;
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

  -- Idempotence hors-ligne : un même client_ref ne crée jamais 2 OF.
  -- P2-1 : verrou advisory (sérialise deux replays concurrents de la même
  -- référence) + empreinte du payload — une divergence est une ERREUR 409
  -- (`OF409`), jamais un silence.
  if v_ref is not null then
    perform pg_advisory_xact_lock(hashtextextended(v_client::text || ':creer_of:' || v_ref, 0));

    v_payload_hash := md5(concat_ws('|',
      p_version_id::text, p_site_id::text, p_qte_prevue::text, p_date_prevue::text));

    select o.id, o.numero, o.besoins, o.payload_hash
      into v_of_id, v_numero, v_besoins, v_hash_existant
      from public.ordres_fabrication o
     where o.client_id = v_client and o.client_ref = v_ref
     limit 1;
    if v_of_id is not null then
      if v_hash_existant is not null and v_hash_existant <> v_payload_hash then
        raise exception
          'Client_ref deja utilise avec un payload different (divergence 409) : creez une nouvelle reference.'
          using errcode = 'OF409';
      end if;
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
  -- Clause de la 61 (recettes « coût seul » liées à une fiche libre) : les
  -- versions actives d'une famille issue de `recettes_libres` acceptent un
  -- tableau d'ingrédients vide — les recettes classiques vides restent
  -- refusées. (La 61 patchait le corps installé par substitution ; la 90
  -- réémet le corps complet et intègre donc la clause directement.)
  if v_ingredients is null or jsonb_typeof(v_ingredients) <> 'array'
     or (jsonb_array_length(v_ingredients) = 0 and not exists(
       select 1 from public.recettes_libres fr
       join public.recette_versions vr
         on vr.famille_id = fr.linked_recipe_id and vr.client_id = fr.client_id
      where vr.id = p_version_id and vr.active and fr.client_id = v_client)) then
    raise exception 'Recette sans ingredients.';
  end if;
  if v_produit is null then
    raise exception 'Produit de la famille introuvable.';
  end if;

  v_scale := case when coalesce(v_rendement, 0) > 0 then p_qte_prevue / v_rendement else 1 end;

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
     consommations, manquants, lots_produits, cout_reel, client_ref, payload_hash)
  values
    (v_client, v_famille, p_version_id, p_site_id, v_numero, p_qte_prevue,
     0, p_date_prevue, null, 'planifie', v_snapshot, v_besoins,
     '[]'::jsonb, '[]'::jsonb, '[]'::jsonb, 0,
     v_ref, v_payload_hash)
  returning id into v_of_id;

  return jsonb_build_object('of_id', v_of_id, 'numero', v_numero,
    'besoins', v_besoins, 'duplicate', false);
end;
$$;

-- ---------------------------------------------------------------- saisir_cloture (v3)
create or replace function public.saisir_cloture(
  p_date date,
  p_site_id uuid,
  p_lignes jsonb,
  p_revise boolean default false,
  p_caisse_bilan jsonb default null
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
  v_existing int;
  v_revision int := 1;
  l jsonb;
  v_article uuid;
  v_seen uuid[] := '{}';
  v_enriched jsonb := '[]'::jsonb;
  v_art record;
  v_produit numeric;
  v_vendu numeric;
  v_reporte numeric;
  v_jete numeric;
  v_casse numeric;
  v_offert numeric;
  v_caisse jsonb := null;
  v_fond numeric;
  v_sorties numeric;
  v_comptees numeric;
  v_motif_s text;
  v_id uuid;
begin
  if v_auth is null then raise exception 'Non authentifie.'; end if;
  select u.client_id, u.role::text into v_client, v_role
    from public.utilisateurs u where u.auth_user_id = v_auth limit 1;
  if v_client is null then raise exception 'Compte introuvable.'; end if;
  if v_role not in ('proprietaire', 'labo') then raise exception 'Role non autorise.'; end if;
  if p_date is null or p_date > (now() at time zone 'Africa/Algiers')::date then raise exception 'Date invalide.'; end if;
  if p_site_id is null then raise exception 'Site obligatoire.'; end if;

  select s.client_id into v_site_client from public.sites s where s.id = p_site_id;
  if v_site_client is distinct from v_client then raise exception 'Site introuvable ou hors perimetre.'; end if;

  -- P2-1 (S07-F003) : sérialise les clôtures concurrentes du même
  -- tenant/site/jour — la seconde attend, puis suit le chemin propre
  -- (refus sans `p_revise`, ou révision n+1 avec).
  perform pg_advisory_xact_lock(
    hashtextextended(v_client::text || ':cloture:' || p_site_id::text || ':' || p_date::text, 0));

  if p_lignes is null or jsonb_typeof(p_lignes) <> 'array'
     or jsonb_array_length(p_lignes) < 1 or jsonb_array_length(p_lignes) > 100 then
    raise exception 'Liste de produits invalide (1 a 100).';
  end if;

  select coalesce(max(c.revision), 0) into v_existing
    from public.clotures c
   where c.client_id = v_client and c.site_id = p_site_id and c.date_cloture = p_date;
  if v_existing > 0 and not coalesce(p_revise, false) then
    raise exception 'Une cloture existe deja pour ce site et cette date. Cochez la correction pour creer une nouvelle revision.';
  end if;
  v_revision := v_existing + 1;

  for l in select value from jsonb_array_elements(p_lignes) loop
    v_article := (l->>'articleId')::uuid;
    if v_article is null or v_article = any(v_seen) then
      raise exception 'Produit invalide ou en double.';
    end if;
    v_seen := array_append(v_seen, v_article);

    select a.id, a.code, a.nom, a.unite, a.pv_ht, a.niveau into v_art
      from public.articles a where a.id = v_article and a.client_id = v_client;
    if not found or v_art.niveau <> 'produit' then
      raise exception 'Produit fini introuvable ou hors perimetre.';
    end if;

    v_produit := round(coalesce((l->>'produit')::numeric, 0), 4);
    v_vendu   := round(coalesce((l->>'vendu')::numeric, 0), 4);
    v_reporte := round(coalesce((l->>'reporte')::numeric, 0), 4);
    v_jete    := round(coalesce((l->>'jete')::numeric, 0), 4);
    v_casse   := round(coalesce((l->>'casse')::numeric, 0), 4);
    v_offert  := round(coalesce((l->>'offert')::numeric, 0), 4);
    if least(v_produit, v_vendu, v_reporte, v_jete, v_casse, v_offert) < 0 then
      raise exception 'Quantite negative interdite en cloture.';
    end if;

    v_enriched := v_enriched || jsonb_build_object(
      'articleId', v_art.id,
      'code', v_art.code,
      'name', v_art.nom,
      'unit', v_art.unite,
      'priceHT', coalesce(v_art.pv_ht, 0),
      'produit', v_produit,
      'vendu', v_vendu,
      'reporte', v_reporte,
      'jete', v_jete,
      'casse', v_casse,
      'offert', v_offert
    );
  end loop;

  if p_caisse_bilan is not null and jsonb_typeof(p_caisse_bilan) = 'object'
     and (p_caisse_bilan ? 'especesComptees') then
    v_fond     := round(coalesce((p_caisse_bilan->>'fondInitial')::numeric, 0), 2);
    v_sorties  := round(coalesce((p_caisse_bilan->>'sortiesEspeces')::numeric, 0), 2);
    v_comptees := round((p_caisse_bilan->>'especesComptees')::numeric, 2);
    v_motif_s  := trim(coalesce(p_caisse_bilan->>'motifSortie', ''));
    if v_comptees is null or least(v_fond, v_sorties, v_comptees) < 0
       or greatest(v_fond, v_sorties, v_comptees) > 1000000000 then
      raise exception 'Bilan especes : montant invalide.';
    end if;
    if length(v_motif_s) > 160 then
      raise exception 'Motif de sortie trop long (160 caracteres maximum).';
    end if;
    v_caisse := jsonb_build_object(
      'fondInitial', v_fond,
      'sortiesEspeces', v_sorties,
      'especesComptees', v_comptees,
      'motifSortie', v_motif_s
    );
  end if;

  -- shift_label : conservé depuis le patch exact de la 66 (la réémission
  -- complète ici intègre le créneau, sinon la 90 le ferait disparaître).
  insert into public.clotures (client_id, site_id, date_cloture, revision, lignes, caisse_bilan, shift_label)
  values (v_client, p_site_id, p_date, v_revision, v_enriched, v_caisse,
          case
            when extract(hour from (now() at time zone 'Africa/Algiers')) < 12 then 'matin'
            when extract(hour from (now() at time zone 'Africa/Algiers')) < 20 then 'soir'
            else 'ramadan_nuit'
          end)
  returning id into v_id;

  return jsonb_build_object('id', v_id, 'revision', v_revision, 'caisse_bilan', v_caisse is not null);
end;
$$;

-- ---------------------------------------------------------------- ACL
revoke all on function public.creer_of(uuid, uuid, numeric, date, text) from public, anon, authenticated;
grant execute on function public.creer_of(uuid, uuid, numeric, date, text) to authenticated, service_role;
revoke all on function public.saisir_cloture(date, uuid, jsonb, boolean, jsonb) from public, anon, authenticated;
grant execute on function public.saisir_cloture(date, uuid, jsonb, boolean, jsonb) to authenticated, service_role;

insert into public.app_schema_version(id,version,applique_le) values(1,90,now())
on conflict(id) do update set version=greatest(public.app_schema_version.version,excluded.version),applique_le=now();

commit;
