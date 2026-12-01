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
