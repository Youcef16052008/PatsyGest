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

-- Lecture minimale du téléphone patron pour les boutons WhatsApp/SMS d'un
-- employé bloqué par StaffAccessGuard sur son propre téléphone.
create or replace function public.patisgest_contact_acces_equipe()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $fn$
declare
  v_client uuid := public.patisgest_mon_client();
  v_owner_phone text;
begin
  if auth.uid() is null or v_client is null then
    return jsonb_build_object('owner_phone', '');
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

  return jsonb_build_object('owner_phone', coalesce(v_owner_phone, ''));
end
$fn$;

revoke all on function public.patisgest_contact_acces_equipe() from public, anon, authenticated;
grant execute on function public.patisgest_contact_acces_equipe() to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 4. Sauvegarde / Restauration : couverture complète des 37 tables enfants
--    (migrations 01..62, y compris `acces_equipe` et Suite Pro DZ)
-- ---------------------------------------------------------------------------

-- Table de verrou interne non accessible aux rôles applicatifs : prouve au
-- trigger `lier_recette_catalogue` que l'INSERT vient de la RPC de restauration
-- dans la même transaction, afin de restaurer `recettes_libres` sans dupliquer
-- `articles`, `recette_familles` ni `recette_versions`.
create table if not exists public.patisgest_restauration_lock (
  txid bigint primary key,
  client_id uuid not null
);
alter table public.patisgest_restauration_lock enable row level security;
revoke all on public.patisgest_restauration_lock from public, anon, authenticated;

do $$ declare
  v_src text;
  v_marker text := 'if tg_op=''DELETE'' then';
  v_guard text := 'if tg_op=''INSERT'' and exists(select 1 from public.patisgest_restauration_lock rl where rl.txid=txid_current() and rl.client_id=new.client_id) then return new; end if;';
begin
  if to_regprocedure('public.lier_recette_catalogue()') is not null then
    select pg_get_functiondef('public.lier_recette_catalogue()'::regprocedure) into v_src;
    if position('patisgest_restauration_lock' in v_src) = 0 then
      if position(v_marker in v_src) = 0 then
        raise exception 'Corps lier_recette_catalogue inattendu.';
      end if;
      v_src := replace(v_src, v_marker, v_guard || E'\n  ' || v_marker);
      execute v_src;
      revoke all on function public.lier_recette_catalogue() from public, anon, authenticated;
    end if;
  end if;
end $$;

create or replace function public.patisgest_verifier_references_tenant_dump(
  p_dump jsonb,
  p_client uuid
)
returns void
language plpgsql
security definer
set search_path = ''
as $fn$
declare
  v_fk record;
  v_foreign boolean;
  v_tables text[] := array[
    'sites','fournisseurs','articles','conversions','parametres_couts',
    'recette_familles','recette_versions','lots','mouvements','historique_prix',
    'bons_commande','ordres_fabrication','ventes','z_imports','clotures',
    'transferts','demandes_reassort','cakes','releve_temperatures','nettoyages',
    'non_conformites','taches_planning',
    'avoirs','credits_clients','recettes_libres','notifications_patron',
    'demandes_donnees','connectivite_alertes','acces_equipe',
    'sig_configurations','sig_snapshots','pointages_avances','dettes_fournisseurs',
    'alertes_vitrine','bons_transfert_signes','crm_clients','crm_ventes'
  ];
begin
  for v_fk in
    select child.relname as child_table,
           child_col.attname as child_column,
           parent.relname as parent_table
      from pg_catalog.pg_constraint fk
      join pg_catalog.pg_class child on child.oid = fk.conrelid
      join pg_catalog.pg_namespace child_ns on child_ns.oid = child.relnamespace
      join pg_catalog.pg_class parent on parent.oid = fk.confrelid
      join pg_catalog.pg_namespace parent_ns on parent_ns.oid = parent.relnamespace
      join pg_catalog.pg_attribute child_col
        on child_col.attrelid = child.oid and child_col.attnum = fk.conkey[1]
      join pg_catalog.pg_attribute parent_col
        on parent_col.attrelid = parent.oid and parent_col.attnum = fk.confkey[1]
     where fk.contype = 'f'
       and child_ns.nspname = 'public'
       and parent_ns.nspname = 'public'
       and array_length(fk.conkey, 1) = 1
       and array_length(fk.confkey, 1) = 1
       and parent_col.attname = 'id'
       and child.relname = any (v_tables)
       and parent.relname = any (v_tables)
       and exists (select 1 from pg_catalog.pg_attribute a
                    where a.attrelid = child.oid and a.attname = 'client_id' and not a.attisdropped)
       and exists (select 1 from pg_catalog.pg_attribute a
                    where a.attrelid = parent.oid and a.attname = 'client_id' and not a.attisdropped)
  loop
    execute pg_catalog.format($sql$
      select exists (
        select 1
          from jsonb_array_elements($1->'tables') as t(item)
          cross join lateral jsonb_array_elements(
            case when jsonb_typeof(t.item->'lignes') = 'array'
                 then t.item->'lignes' else '[]'::jsonb end
          ) as child_row(item)
         where t.item->>'table' = %L
           and child_row.item->>%L is not null
           and (
             exists (
               select 1 from public.%I parent_row
                where parent_row.id::text = child_row.item->>%L
                  and parent_row.client_id is distinct from $2
             )
             or (
               not exists (
                 select 1 from public.%I parent_row
                  where parent_row.id::text = child_row.item->>%L
                    and parent_row.client_id = $2
               )
               and not exists (
                 select 1
                   from jsonb_array_elements($1->'tables') as target_table(item)
                   cross join lateral jsonb_array_elements(
                     case when jsonb_typeof(target_table.item->'lignes') = 'array'
                          then target_table.item->'lignes' else '[]'::jsonb end
                   ) as target_row(item)
                  where target_table.item->>'table' = %L
                    and target_row.item->>'id' = child_row.item->>%L
                    and target_row.item->>'client_id' = $2::text
               )
             )
           )
      )
    $sql$, v_fk.child_table, v_fk.child_column, v_fk.parent_table, v_fk.child_column,
          v_fk.parent_table, v_fk.child_column, v_fk.parent_table, v_fk.child_column)
      into v_foreign using p_dump, p_client;
    if v_foreign then
      raise exception 'Reference etrangere inter-tenant detectee dans %.% : restauration refusee.',
        v_fk.child_table, v_fk.child_column;
    end if;
  end loop;
end;
$fn$;
revoke all on function public.patisgest_verifier_references_tenant_dump(jsonb, uuid) from public, anon, authenticated;

create or replace function public.patisgest_restaurer_sauvegarde_interne(p_dump jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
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
  -- Liste fermée en ordre topologique FK strict : v_tbl ne vient jamais de l'entrée utilisateur.
  v_ordre  text[] := array[
    'sites','fournisseurs','articles','conversions','parametres_couts',
    'recette_familles','recette_versions','lots','mouvements','historique_prix',
    'bons_commande','ordres_fabrication','ventes','z_imports','clotures',
    'transferts','demandes_reassort','cakes','releve_temperatures','nettoyages',
    'non_conformites','taches_planning',
    'avoirs','credits_clients','recettes_libres','notifications_patron',
    'demandes_donnees','connectivite_alertes','acces_equipe',
    'sig_configurations','sig_snapshots','pointages_avances','dettes_fournisseurs',
    'alertes_vitrine','bons_transfert_signes','crm_clients','crm_ventes'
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

  insert into public.patisgest_restauration_lock (txid, client_id)
  values (txid_current(), v_client)
  on conflict (txid) do update set client_id = excluded.client_id;

  foreach v_tbl in array v_ordre loop
    select t->'lignes' into v_lignes
      from jsonb_array_elements(p_dump->'tables') t
     where t->>'table' = v_tbl;
    if v_lignes is null or jsonb_typeof(v_lignes) <> 'array' or jsonb_array_length(v_lignes) = 0 then
      continue;
    end if;

    if v_tbl <> 'clients' and exists (
      select 1 from jsonb_array_elements(v_lignes) l
       where coalesce(l->>'client_id', '') <> v_client::text
    ) then
      raise exception 'Ligne sans client_id valide dans la table % : restauration refusee.', v_tbl;
    end if;

    -- `connectivite_alertes.utilisateur_id` pointe vers `utilisateurs` (exclu de l'export).
    -- Si le compte n'existe pas dans la base cible, on remet la FK nullable à NULL
    -- pour ne pas bloquer la restauration de l'historique d'alertes.
    if v_tbl = 'connectivite_alertes' then
      select coalesce(jsonb_agg(
        case
          when l->>'utilisateur_id' is not null and not exists (
            select 1 from public.utilisateurs u
             where u.id::text = l->>'utilisateur_id' and u.client_id = v_client
          )
          then l || jsonb_build_object('utilisateur_id', null)
          else l
        end
      ), '[]'::jsonb)
        into v_lignes
        from jsonb_array_elements(v_lignes) l;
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

  delete from public.patisgest_restauration_lock where txid = txid_current();

  return jsonb_build_object('insere', v_insere, 'ignore', v_ignore);
end;
$function$;
revoke all on function public.patisgest_restaurer_sauvegarde_interne(jsonb) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 5. Version de schéma -> 63
-- ---------------------------------------------------------------------------
insert into public.app_schema_version (id, version) values (1, 63)
on conflict (id) do update
  set version = greatest(public.app_schema_version.version, excluded.version),
      applique_le = now();

-- ===== 64-charges-factures-et-cohesion.sql =====
-- =====================================================================
-- Migration 64 — Table `charges_factures` (factures gaz, électricité,
-- eau, loyer, autres charges) & cohésion sauvegarde/restauration.
--
-- Additive et rejouable (ne modifie aucune migration 01..63 ni Loi 18-07) :
--   1. Table `public.charges_factures` isolée par `client_id` avec RLS
--      stricte par rôle :
--        - Propriétaire : lecture, création, modification, suppression.
--        - Labo : création seule (scan photo IA d'une facture reçue au
--          labo, sans accès en lecture aux données financières).
--        - Vendeur : aucun accès (confidentialité financière).
--   2. Sauvegarde / Restauration étendue à 38 tables enfants (39 tables
--      avec `clients`) : `charges_factures` incluse dans
--      `patisgest_verifier_references_tenant_dump` et
--      `patisgest_restaurer_sauvegarde_interne`.
--   3. Version de schéma -> 64.
-- =====================================================================

do $$ begin
  if to_regclass('public.app_schema_version') is null then
    raise exception 'Migration 64 : table app_schema_version absente (migrations 35..63 requises).';
  end if;
end $$;

-- ---------------------------------------------------------------------------
-- 1. Table `charges_factures` (factures d'énergie, eau, loyer, charges)
-- ---------------------------------------------------------------------------
create table if not exists public.charges_factures (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references public.clients(id) on delete cascade,
  site_id uuid references public.sites(id) on delete set null,
  date_facture date not null default (now() at time zone 'Africa/Algiers')::date,
  categorie text not null check (categorie in ('gaz', 'electricite', 'eau', 'loyer', 'autre')),
  organisme text not null check (length(btrim(organisme)) between 1 and 120),
  reference text not null default '' check (length(reference) <= 80),
  periode text not null default '' check (length(periode) <= 80),
  montant_da numeric(14,2) not null check (montant_da > 0 and montant_da <= 100000000),
  note text check (note is null or length(note) <= 500),
  source text not null default 'manuel' check (source in ('photo_ia', 'manuel')),
  auteur_id uuid,
  created_at timestamptz not null default now()
);

create index if not exists idx_charges_factures_client_date
  on public.charges_factures (client_id, date_facture desc, created_at desc);

alter table public.charges_factures enable row level security;

drop policy if exists charges_factures_select_owner on public.charges_factures;
create policy charges_factures_select_owner on public.charges_factures
  for select
  using (
    client_id = public.patisgest_mon_client()
    and public.patisgest_mon_role() = 'proprietaire'
  );

drop policy if exists charges_factures_insert_staff on public.charges_factures;
create policy charges_factures_insert_staff on public.charges_factures
  for insert
  with check (
    client_id = public.patisgest_mon_client()
    and public.patisgest_mon_role() in ('proprietaire', 'labo')
    and (
      site_id is null
      or exists (
        select 1 from public.sites s
         where s.id = site_id
           and s.client_id = public.patisgest_mon_client()
      )
    )
  );

drop policy if exists charges_factures_update_owner on public.charges_factures;
create policy charges_factures_update_owner on public.charges_factures
  for update
  using (
    client_id = public.patisgest_mon_client()
    and public.patisgest_mon_role() = 'proprietaire'
  )
  with check (
    client_id = public.patisgest_mon_client()
    and public.patisgest_mon_role() = 'proprietaire'
    and (
      site_id is null
      or exists (
        select 1 from public.sites s
         where s.id = site_id
           and s.client_id = public.patisgest_mon_client()
      )
    )
  );

drop policy if exists charges_factures_delete_owner on public.charges_factures;
create policy charges_factures_delete_owner on public.charges_factures
  for delete
  using (
    client_id = public.patisgest_mon_client()
    and public.patisgest_mon_role() = 'proprietaire'
  );

revoke all on public.charges_factures from public, anon;
grant select, insert, update, delete on public.charges_factures to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 2. Sauvegarde / Restauration étendue à 38 tables enfants (+ charges_factures)
-- ---------------------------------------------------------------------------
create or replace function public.patisgest_verifier_references_tenant_dump(
  p_dump jsonb,
  p_client uuid
)
returns void
language plpgsql
security definer
set search_path = ''
as $fn$
declare
  v_fk record;
  v_foreign boolean;
  v_tables text[] := array[
    'sites','fournisseurs','articles','conversions','parametres_couts',
    'recette_familles','recette_versions','lots','mouvements','historique_prix',
    'bons_commande','ordres_fabrication','ventes','z_imports','clotures',
    'transferts','demandes_reassort','cakes','releve_temperatures','nettoyages',
    'non_conformites','taches_planning',
    'avoirs','credits_clients','recettes_libres','notifications_patron',
    'demandes_donnees','connectivite_alertes','acces_equipe',
    'sig_configurations','sig_snapshots','pointages_avances','dettes_fournisseurs',
    'alertes_vitrine','bons_transfert_signes','crm_clients','crm_ventes',
    'charges_factures'
  ];
begin
  for v_fk in
    select child.relname as child_table,
           child_col.attname as child_column,
           parent.relname as parent_table
      from pg_catalog.pg_constraint fk
      join pg_catalog.pg_class child on child.oid = fk.conrelid
      join pg_catalog.pg_namespace child_ns on child_ns.oid = child.relnamespace
      join pg_catalog.pg_class parent on parent.oid = fk.confrelid
      join pg_catalog.pg_namespace parent_ns on parent_ns.oid = parent.relnamespace
      join pg_catalog.pg_attribute child_col
        on child_col.attrelid = child.oid and child_col.attnum = fk.conkey[1]
      join pg_catalog.pg_attribute parent_col
        on parent_col.attrelid = parent.oid and parent_col.attnum = fk.confkey[1]
     where fk.contype = 'f'
       and child_ns.nspname = 'public'
       and parent_ns.nspname = 'public'
       and array_length(fk.conkey, 1) = 1
       and array_length(fk.confkey, 1) = 1
       and parent_col.attname = 'id'
       and child.relname = any (v_tables)
       and parent.relname = any (v_tables)
       and exists (select 1 from pg_catalog.pg_attribute a
                    where a.attrelid = child.oid and a.attname = 'client_id' and not a.attisdropped)
       and exists (select 1 from pg_catalog.pg_attribute a
                    where a.attrelid = parent.oid and a.attname = 'client_id' and not a.attisdropped)
  loop
    execute pg_catalog.format($sql$
      select exists (
        select 1
          from jsonb_array_elements($1->'tables') as t(item)
          cross join lateral jsonb_array_elements(
            case when jsonb_typeof(t.item->'lignes') = 'array'
                 then t.item->'lignes' else '[]'::jsonb end
          ) as child_row(item)
         where t.item->>'table' = %L
           and child_row.item->>%L is not null
           and (
             exists (
               select 1 from public.%I parent_row
                where parent_row.id::text = child_row.item->>%L
                  and parent_row.client_id is distinct from $2
             )
             or (
               not exists (
                 select 1 from public.%I parent_row
                  where parent_row.id::text = child_row.item->>%L
                    and parent_row.client_id = $2
               )
               and not exists (
                 select 1
                   from jsonb_array_elements($1->'tables') as target_table(item)
                   cross join lateral jsonb_array_elements(
                     case when jsonb_typeof(target_table.item->'lignes') = 'array'
                          then target_table.item->'lignes' else '[]'::jsonb end
                   ) as target_row(item)
                  where target_table.item->>'table' = %L
                    and target_row.item->>'id' = child_row.item->>%L
                    and target_row.item->>'client_id' = $2::text
               )
             )
           )
      )
    $sql$, v_fk.child_table, v_fk.child_column, v_fk.parent_table, v_fk.child_column,
          v_fk.parent_table, v_fk.child_column, v_fk.parent_table, v_fk.child_column)
      into v_foreign using p_dump, p_client;
    if v_foreign then
      raise exception 'Reference etrangere inter-tenant detectee dans %.% : restauration refusee.',
        v_fk.child_table, v_fk.child_column;
    end if;
  end loop;
end;
$fn$;
revoke all on function public.patisgest_verifier_references_tenant_dump(jsonb, uuid) from public, anon, authenticated;

create or replace function public.patisgest_restaurer_sauvegarde_interne(p_dump jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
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
  -- Liste fermée en ordre topologique FK strict : v_tbl ne vient jamais de l'entrée utilisateur.
  v_ordre  text[] := array[
    'sites','fournisseurs','articles','conversions','parametres_couts',
    'recette_familles','recette_versions','lots','mouvements','historique_prix',
    'bons_commande','ordres_fabrication','ventes','z_imports','clotures',
    'transferts','demandes_reassort','cakes','releve_temperatures','nettoyages',
    'non_conformites','taches_planning',
    'avoirs','credits_clients','recettes_libres','notifications_patron',
    'demandes_donnees','connectivite_alertes','acces_equipe',
    'sig_configurations','sig_snapshots','pointages_avances','dettes_fournisseurs',
    'alertes_vitrine','bons_transfert_signes','crm_clients','crm_ventes',
    'charges_factures'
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

  insert into public.patisgest_restauration_lock (txid, client_id)
  values (txid_current(), v_client)
  on conflict (txid) do update set client_id = excluded.client_id;

  foreach v_tbl in array v_ordre loop
    select t->'lignes' into v_lignes
      from jsonb_array_elements(p_dump->'tables') t
     where t->>'table' = v_tbl;
    if v_lignes is null or jsonb_typeof(v_lignes) <> 'array' or jsonb_array_length(v_lignes) = 0 then
      continue;
    end if;

    if v_tbl <> 'clients' and exists (
      select 1 from jsonb_array_elements(v_lignes) l
       where coalesce(l->>'client_id', '') <> v_client::text
    ) then
      raise exception 'Ligne sans client_id valide dans la table % : restauration refusee.', v_tbl;
    end if;

    if v_tbl = 'connectivite_alertes' then
      select coalesce(jsonb_agg(
        case
          when l->>'utilisateur_id' is not null and not exists (
            select 1 from public.utilisateurs u
             where u.id::text = l->>'utilisateur_id' and u.client_id = v_client
          )
          then l || jsonb_build_object('utilisateur_id', null)
          else l
        end
      ), '[]'::jsonb)
        into v_lignes
        from jsonb_array_elements(v_lignes) l;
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

  delete from public.patisgest_restauration_lock where txid = txid_current();

  return jsonb_build_object('insere', v_insere, 'ignore', v_ignore);
end;
$function$;
revoke all on function public.patisgest_restaurer_sauvegarde_interne(jsonb) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 3. Version de schéma -> 64
-- ---------------------------------------------------------------------------
insert into public.app_schema_version (id, version) values (1, 64)
on conflict (id) do update
  set version = greatest(public.app_schema_version.version, excluded.version),
      applique_le = now();

-- ===== 65-terrain-dz-cloud-sync.sql =====
-- =====================================================================
-- Migration 65 — Synchronisation Cloud Terrain DZ (Boutique ↔ Téléphone)
--
-- Additive et rejouable (ne modifie aucune migration 01..64 ni Loi 18-07) :
--   1. `public.sorties_tiroir` : achats marché express, avances ouvriers,
--      retraits patron saisis au comptoir et synchronisés vers le patron.
--   2. `public.cake_dz_metadata` : canal WhatsApp/Instagram, mode d'acompte
--      (Espèces/BaridiMob/CIB), heure de retrait et photo modèle compressée.
--   3. `public.pricing_hub_configs` : configuration complète Calcul & Prix
--      et préférence Mode Essentiel — strictement réservée au Propriétaire.
--   4. `public.pointages_express` : pointage quotidien Présent / ½ j / Absent
--      accessible au Propriétaire ET au Chef Labo (zéro salaire stocké ici).
--   5. `public.dettes_grossistes` : carnet dettes fournisseurs/grossistes DZ
--      et paiements par tranches — strictement réservée au Propriétaire.
-- =====================================================================

-- ---------------------------------------------------------------------------
-- 1. Table `sorties_tiroir` (Propriétaire + Vendeur comptoir ; 0 accès Labo)
-- ---------------------------------------------------------------------------
create table if not exists public.sorties_tiroir (
  id text primary key check (length(btrim(id)) between 1 and 64),
  client_id uuid not null references public.clients(id) on delete cascade,
  site_id text not null default 'default' check (length(site_id) <= 64),
  date_sortie date not null default (now() at time zone 'Africa/Algiers')::date,
  categorie text not null check (categorie in ('achat_marche', 'avance_ouvrier', 'retrait_patron')),
  montant_da numeric(14,2) not null check (montant_da > 0 and montant_da <= 50000000),
  libelle text not null check (length(btrim(libelle)) between 1 and 120),
  worker_id text check (worker_id is null or length(worker_id) <= 64),
  worker_name text check (worker_name is null or length(worker_name) <= 80),
  auteur_id uuid,
  created_at timestamptz not null default now()
);

create index if not exists idx_sorties_tiroir_client_date
  on public.sorties_tiroir (client_id, date_sortie desc, created_at desc);

alter table public.sorties_tiroir enable row level security;

drop policy if exists sorties_tiroir_select_shop on public.sorties_tiroir;
create policy sorties_tiroir_select_shop on public.sorties_tiroir
  for select
  using (
    client_id = public.patisgest_mon_client()
    and public.patisgest_mon_role() in ('proprietaire', 'vendeur')
  );

drop policy if exists sorties_tiroir_insert_shop on public.sorties_tiroir;
create policy sorties_tiroir_insert_shop on public.sorties_tiroir
  for insert
  with check (
    client_id = public.patisgest_mon_client()
    and public.patisgest_mon_role() in ('proprietaire', 'vendeur')
  );

drop policy if exists sorties_tiroir_delete_shop on public.sorties_tiroir;
create policy sorties_tiroir_delete_shop on public.sorties_tiroir
  for delete
  using (
    client_id = public.patisgest_mon_client()
    and public.patisgest_mon_role() in ('proprietaire', 'vendeur')
  );

-- ---------------------------------------------------------------------------
-- 2. Table `cake_dz_metadata` (WhatsApp/Instagram, BaridiMob, photo modèle)
-- ---------------------------------------------------------------------------
create table if not exists public.cake_dz_metadata (
  client_id uuid not null references public.clients(id) on delete cascade,
  cake_id text not null check (length(btrim(cake_id)) between 1 and 64),
  channel text not null default 'whatsapp' check (channel in ('whatsapp', 'instagram', 'comptoir', 'vitrine')),
  deposit_method text not null default 'especes' check (deposit_method in ('especes', 'baridimob', 'cib')),
  pickup_time text not null default '16:00' check (length(pickup_time) <= 16),
  model_photo_data_url text check (
    model_photo_data_url is null
    or (
      length(model_photo_data_url) <= 360000
      and model_photo_data_url ~ '^data:image/(jpeg|jpg|png|webp);base64,[A-Za-z0-9+/=]+$'
    )
  ),
  updated_by uuid,
  updated_at timestamptz not null default now(),
  primary key (client_id, cake_id)
);

alter table public.cake_dz_metadata enable row level security;

drop policy if exists cake_dz_metadata_select_all_roles on public.cake_dz_metadata;
create policy cake_dz_metadata_select_all_roles on public.cake_dz_metadata
  for select
  using (
    client_id = public.patisgest_mon_client()
    and public.patisgest_mon_role() in ('proprietaire', 'vendeur', 'labo')
  );

drop policy if exists cake_dz_metadata_write_front on public.cake_dz_metadata;
create policy cake_dz_metadata_write_front on public.cake_dz_metadata
  for all
  using (
    client_id = public.patisgest_mon_client()
    and public.patisgest_mon_role() in ('proprietaire', 'vendeur')
  )
  with check (
    client_id = public.patisgest_mon_client()
    and public.patisgest_mon_role() in ('proprietaire', 'vendeur')
  );

-- ---------------------------------------------------------------------------
-- 3. Table `pricing_hub_configs` (Strictement Propriétaire uniquement)
-- ---------------------------------------------------------------------------
create table if not exists public.pricing_hub_configs (
  client_id uuid primary key references public.clients(id) on delete cascade,
  payload jsonb not null default '{}'::jsonb,
  starter_focus boolean not null default true,
  updated_by uuid,
  updated_at timestamptz not null default now()
);

alter table public.pricing_hub_configs enable row level security;

drop policy if exists pricing_hub_configs_owner_only on public.pricing_hub_configs;
create policy pricing_hub_configs_owner_only on public.pricing_hub_configs
  for all
  using (
    client_id = public.patisgest_mon_client()
    and public.patisgest_mon_role() = 'proprietaire'
  )
  with check (
    client_id = public.patisgest_mon_client()
    and public.patisgest_mon_role() = 'proprietaire'
  );

-- ---------------------------------------------------------------------------
-- 4. Table `pointages_express` (Propriétaire + Chef Labo · 0 donnée salaire)
-- ---------------------------------------------------------------------------
create table if not exists public.pointages_express (
  id text primary key check (length(btrim(id)) between 1 and 96),
  client_id uuid not null references public.clients(id) on delete cascade,
  date_pointage date not null default (now() at time zone 'Africa/Algiers')::date,
  worker_key text not null check (length(btrim(worker_key)) between 1 and 64),
  worker_name text not null check (length(btrim(worker_name)) between 1 and 80),
  statut text not null check (statut in ('present', 'demi', 'absent')),
  note text not null default '' check (length(note) <= 160),
  auteur_id uuid,
  updated_at timestamptz not null default now(),
  unique (client_id, date_pointage, worker_key)
);

create index if not exists idx_pointages_express_client_date
  on public.pointages_express (client_id, date_pointage desc);

alter table public.pointages_express enable row level security;

drop policy if exists pointages_express_owner_and_labo on public.pointages_express;
create policy pointages_express_owner_and_labo on public.pointages_express
  for all
  using (
    client_id = public.patisgest_mon_client()
    and public.patisgest_mon_role() in ('proprietaire', 'labo')
  )
  with check (
    client_id = public.patisgest_mon_client()
    and public.patisgest_mon_role() in ('proprietaire', 'labo')
  );

-- ---------------------------------------------------------------------------
-- 5. Table `dettes_grossistes` (Strictement Propriétaire uniquement)
-- ---------------------------------------------------------------------------
create table if not exists public.dettes_grossistes (
  id text primary key check (length(btrim(id)) between 1 and 64),
  client_id uuid not null references public.clients(id) on delete cascade,
  fournisseur_nom text not null check (length(btrim(fournisseur_nom)) between 1 and 120),
  telephone text not null default '' check (length(telephone) <= 40),
  categorie text not null default 'matieres' check (categorie in ('matieres', 'emballages', 'energie', 'materiel', 'autre')),
  montant_total_da numeric(14,2) not null check (montant_total_da > 0 and montant_total_da <= 100000000),
  montant_regle_da numeric(14,2) not null default 0 check (montant_regle_da >= 0 and montant_regle_da <= montant_total_da),
  date_echeance date,
  note text not null default '' check (length(note) <= 300),
  statut text not null default 'ouvert' check (statut in ('ouvert', 'solde', 'annule')),
  reglements jsonb not null default '[]'::jsonb,
  auteur_id uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_dettes_grossistes_client_statut
  on public.dettes_grossistes (client_id, statut, created_at desc);

alter table public.dettes_grossistes enable row level security;

drop policy if exists dettes_grossistes_owner_only on public.dettes_grossistes;
create policy dettes_grossistes_owner_only on public.dettes_grossistes
  for all
  using (
    client_id = public.patisgest_mon_client()
    and public.patisgest_mon_role() = 'proprietaire'
  )
  with check (
    client_id = public.patisgest_mon_client()
    and public.patisgest_mon_role() = 'proprietaire'
  );

-- Verrouillage des privilèges : aucune table interne ne doit être exposée à `anon` ni `public`
revoke all on public.sorties_tiroir from public, anon;
grant select, insert, update, delete on public.sorties_tiroir to authenticated, service_role;

revoke all on public.cake_dz_metadata from public, anon;
grant select, insert, update, delete on public.cake_dz_metadata to authenticated, service_role;

revoke all on public.pricing_hub_configs from public, anon;
grant select, insert, update, delete on public.pricing_hub_configs to authenticated, service_role;

revoke all on public.pointages_express from public, anon;
grant select, insert, update, delete on public.pointages_express to authenticated, service_role;

revoke all on public.dettes_grossistes from public, anon;
grant select, insert, update, delete on public.dettes_grossistes to authenticated, service_role;

-- Mise à jour de la version de schéma -> 65
insert into public.app_schema_version (id, version) values (1, 65)
on conflict (id) do update
  set version = greatest(public.app_schema_version.version, excluded.version),
      applique_le = now();

-- ===== 66-durcissement-zero-papier-dz.sql =====
-- =====================================================================
-- Migration 66 — Durcissement Sécurité Migration 65, Rapprochement Caisse
-- complet, Colonnes POS (remises/boîtes/paiements mixtes), Fiscales DZ
-- (RC/NIF/NIS/AI), RPC Inventaire/Dettes atomiques & Sauvegarde 44 tables.
--
-- Additive et rejouable (ne modifie aucune migration 01..65 ni Loi 18-07).
-- =====================================================================

do $$ begin
  if to_regclass('public.app_schema_version') is null then
    raise exception 'Migration 66 : table app_schema_version absente (migrations 35..65 requises).';
  end if;
end $$;

-- ---------------------------------------------------------------------------
-- 1. Colonnes fiscales algériennes & profil métier partagé sur `clients`
-- ---------------------------------------------------------------------------
alter table public.clients
  add column if not exists rc text,
  add column if not exists nif text,
  add column if not exists nis text,
  add column if not exists ai text,
  add column if not exists regime_fiscal text not null default 'IFU',
  add column if not exists profil_metier_json jsonb;

-- Contrainte de régime fiscal : ajoutée séparément pour rester rejouable
-- même si une première exécution l'a déjà posée.
do $$ begin
  if not exists (
    select 1 from pg_constraint c
      join pg_class t on t.oid = c.conrelid
      join pg_namespace n on n.oid = t.relnamespace
     where n.nspname = 'public' and t.relname = 'clients'
       and c.conname = 'clients_regime_fiscal_check'
  ) then
    alter table public.clients
      add constraint clients_regime_fiscal_check
      check (regime_fiscal in ('IFU', 'REEL', 'AUTO_ENTREPRENEUR'));
  end if;
end $$;

-- ---------------------------------------------------------------------------
-- 2. Colonnes POS sur `ventes` (remises anti-gaspi, boîtes, paiements mixtes)
--    & colonne `shift_label` sur `clotures` (Matin / Soir / Ramadan)
-- ---------------------------------------------------------------------------
alter table public.ventes
  add column if not exists remise_da numeric(12,2) not null default 0,
  add column if not exists emballage_da numeric(12,2) not null default 0,
  add column if not exists emballage_libelle text,
  add column if not exists paiements_detail jsonb not null default '[]'::jsonb;

do $$ begin
  if not exists (
    select 1 from pg_constraint c
      join pg_class t on t.oid = c.conrelid
      join pg_namespace n on n.oid = t.relnamespace
     where n.nspname = 'public' and t.relname = 'ventes'
       and c.conname = 'ventes_remise_positive'
  ) then
    alter table public.ventes
      add constraint ventes_remise_positive check (remise_da >= 0);
  end if;
  if not exists (
    select 1 from pg_constraint c
      join pg_class t on t.oid = c.conrelid
      join pg_namespace n on n.oid = t.relnamespace
     where n.nspname = 'public' and t.relname = 'ventes'
       and c.conname = 'ventes_emballage_positive'
  ) then
    alter table public.ventes
      add constraint ventes_emballage_positive check (emballage_da >= 0);
  end if;
  if not exists (
    select 1 from pg_constraint c
      join pg_class t on t.oid = c.conrelid
      join pg_namespace n on n.oid = t.relnamespace
     where n.nspname = 'public' and t.relname = 'ventes'
       and c.conname = 'ventes_paiements_detail_array'
  ) then
    alter table public.ventes
      add constraint ventes_paiements_detail_array
      check (jsonb_typeof(paiements_detail) = 'array');
  end if;
end $$;

-- Réouverture contrôlée des modes de règlement algériens (CIB/Edahabia & BaridiMob).
-- Toute contrainte CHECK antérieure sur `mode_paiement` est remplacée ; les
-- ventes historiques « carte » redeviennent licites (aucune donnée réécrite).
do $$
declare
  v_con record;
begin
  for v_con in
    select c.conname
      from pg_constraint c
      join pg_class t on t.oid = c.conrelid
      join pg_namespace n on n.oid = t.relnamespace
     where n.nspname = 'public'
       and t.relname = 'ventes'
       and c.contype = 'c'
       and pg_get_constraintdef(c.oid) ilike '%mode_paiement%'
  loop
    execute format('alter table public.ventes drop constraint if exists %I', v_con.conname);
  end loop;
  alter table public.ventes
    add constraint ventes_mode_paiement_dz_check
    check (
      mode_paiement is null
      or mode_paiement in ('especes', 'carte', 'mobile', 'cheque_virement')
    );
end $$;

alter table public.clotures
  add column if not exists shift_label text not null default 'journee';

do $$ begin
  if not exists (
    select 1 from pg_constraint c
      join pg_class t on t.oid = c.conrelid
      join pg_namespace n on n.oid = t.relnamespace
     where n.nspname = 'public' and t.relname = 'clotures'
       and c.conname = 'clotures_shift_label_check'
  ) then
    alter table public.clotures
      add constraint clotures_shift_label_check
      check (shift_label in ('journee', 'matin', 'soir', 'ramadan_nuit'));
  end if;
end $$;

-- Extension `cake_dz_metadata` pour synchroniser le brief complet (allergies,
-- inscription, photos, adresse livraison, cautions supports) dans le Cloud.
alter table public.cake_dz_metadata
  add column if not exists brief_json jsonb not null default '{}'::jsonb;

-- Extension `pointages_express` avec boutique facultative pour le multi-sites.
alter table public.pointages_express
  add column if not exists site_id uuid references public.sites(id) on delete set null;

-- ---------------------------------------------------------------------------
-- 2 bis. Alignement du pack DZ sur les invariants fiscaux algériens :
--        baguette courante 10 DA à 0 %, farine de base 20 DA/kg à 0 %.
--        Deux effets, tous deux additifs :
--        a) les articles déjà importés reprennent le prix fiscal *si* (et
--           seulement si) ils portent encore le prix d'origine du pack — un
--           prix corrigé par le pâtissier n'est jamais écrasé ;
--        b) la RPC d'import de la migration 57 est redéfinie à l'identique
--           avec les deux littéraux fiscaux, pour que les prochains imports
--           soient conformes. Le fichier 57 reste figé (append-only).
-- ---------------------------------------------------------------------------
do $pack$
declare
  v_client uuid := public.patisgest_mon_client();
  v_def text;
begin
  -- (b) Redéfinition de la RPC d'import : corps identique, deux littéraux alignés.
  select pg_get_functiondef(p.oid) into v_def
    from pg_proc p join pg_namespace ns on ns.oid = p.pronamespace
   where ns.nspname = 'public'
     and p.oid = to_regprocedure('public.importer_pack_patisserie_dz(text,text)');
  begin
    if v_def is not null and v_def not like '%''PF-BAG'', ''Baguette traditionnelle'', ''produit'', ''pcs'', 40, 10,%' then
      v_def := replace(
        v_def,
        $q$('PF-BAG', 'Baguette traditionnelle', 'produit', 'pcs', 40, 15, 0, 'boulangerie'),$q$,
        $q$('PF-BAG', 'Baguette traditionnelle', 'produit', 'pcs', 40, 10, 0, 'boulangerie'),$q$
      );
      v_def := replace(
        v_def,
        $q$('MP-FAR', 'Farine pâtissière / boulangère', 'matiere', 'kg', 25, 95, 9, 'commun'),$q$,
        $q$('MP-FAR', 'Farine pâtissière / boulangère', 'matiere', 'kg', 25, 20, 0, 'commun'),$q$
      );
      if v_def not like '%''MP-FAR'', ''Farine pâtissière / boulangère'', ''matiere'', ''kg'', 25, 20,%' then
        raise exception 'Pack DZ (migration 57) inattendu : alignement fiscal impossible.';
      end if;
      execute v_def;
    end if;
  exception when undefined_function then
    null; -- base sans la 57 : rien à réaligner
  end;

  -- (a) Articles déjà importés pour le client courant.
  if v_client is null then
    return;
  end if;
  update public.articles a
     set pv_ht = 10
   where a.client_id = v_client
     and a.code = 'PF-BAG'
     and a.niveau = 'produit'
     and a.pv_ht = 15
     and a.tva = 0;
  update public.articles a
     set pv_ht = 20, tva = 0
   where a.client_id = v_client
     and a.code = 'MP-FAR'
     and a.niveau = 'matiere'
     and a.pv_ht = 95
     and a.tva = 9;
end
$pack$;

-- ---------------------------------------------------------------------------
-- 3. Durcissement RLS & Audit immuable sur les 5 tables Migration 65
-- ---------------------------------------------------------------------------
create or replace function public.patisgest_site_text_autorise(p_site text)
returns boolean
language plpgsql
stable
security definer
set search_path = ''
as $fn$
declare
  v_uuid uuid;
begin
  if p_site is null or btrim(p_site) = '' then
    return true;
  end if;
  begin
    v_uuid := btrim(p_site)::uuid;
  exception when invalid_text_representation then
    return public.patisgest_mon_role() = 'proprietaire';
  end;
  return public.patisgest_site_autorise(v_uuid);
end
$fn$;

revoke all on function public.patisgest_site_text_autorise(text) from public, anon;
grant execute on function public.patisgest_site_text_autorise(text) to authenticated, service_role;

-- Trigger d'audit commun pour les 5 tables Terrain DZ (Migration 65)
create or replace function public.patisgest_audit_terrain_dz()
returns trigger
language plpgsql
security definer
set search_path = ''
as $fn$
declare
  v_auth uuid := auth.uid();
  v_email text := 'systeme';
  v_client uuid;
  v_row_id uuid;
begin
  if to_regclass('public.journal_audit') is null then
    return coalesce(new, old);
  end if;

  if v_auth is not null then
    select coalesce(u.email, 'inconnu') into v_email
      from public.utilisateurs u
     where u.auth_user_id = v_auth
     limit 1;
  end if;

  v_client := coalesce(new.client_id, old.client_id);
  -- `journal_audit.ligne_id` est un uuid : les clés texte (dettes_grossistes…)
  -- sont conservées telles quelles dans `details`, jamais castées en force.
  begin
    v_row_id := coalesce(new.id, old.id)::uuid;
  exception
    when undefined_column then v_row_id := v_client;
    when invalid_text_representation then v_row_id := null;
    when others then v_row_id := null;
  end;

  insert into public.journal_audit (
    client_id, acteur_id, acteur_email, action, table_cible, ligne_id, details
  ) values (
    v_client,
    v_auth,
    coalesce(v_email, 'inconnu'),
    lower(tg_op) || '_' || tg_table_name,
    tg_table_name,
    v_row_id,
    jsonb_build_object(
      'op', tg_op,
      'avant', case when tg_op in ('UPDATE', 'DELETE') then to_jsonb(old) else null end,
      'apres', case when tg_op in ('INSERT', 'UPDATE') then to_jsonb(new) else null end
    )
  );

  return coalesce(new, old);
end
$fn$;

revoke all on function public.patisgest_audit_terrain_dz() from public, anon, authenticated;

-- 3a. `sorties_tiroir` : DELETE réservé au PROPRIÉTAIRE uniquement (anti-fraude caisse)
--     + contrôle module, équipe et site autorisé.
drop policy if exists sorties_tiroir_select_shop on public.sorties_tiroir;
create policy sorties_tiroir_select_shop on public.sorties_tiroir
  for select
  using (
    client_id = public.patisgest_mon_client()
    and public.patisgest_mon_role() in ('proprietaire', 'vendeur')
    and coalesce((public.patisgest_verifier_acces_equipe()->>'autorise')::boolean, false)
    and public.patisgest_site_text_autorise(site_id)
  );

drop policy if exists sorties_tiroir_insert_shop on public.sorties_tiroir;
create policy sorties_tiroir_insert_shop on public.sorties_tiroir
  for insert
  with check (
    client_id = public.patisgest_mon_client()
    and public.patisgest_mon_role() in ('proprietaire', 'vendeur')
    and coalesce((public.patisgest_verifier_acces_equipe()->>'autorise')::boolean, false)
    and public.patisgest_site_text_autorise(site_id)
  );

drop policy if exists sorties_tiroir_delete_shop on public.sorties_tiroir;
drop policy if exists sorties_tiroir_delete_owner_only on public.sorties_tiroir;
create policy sorties_tiroir_delete_owner_only on public.sorties_tiroir
  for delete
  using (
    client_id = public.patisgest_mon_client()
    and public.patisgest_mon_role() = 'proprietaire'
  );

drop trigger if exists trg_audit_sorties_tiroir on public.sorties_tiroir;
create trigger trg_audit_sorties_tiroir
  after insert or update or delete on public.sorties_tiroir
  for each row execute function public.patisgest_audit_terrain_dz();

-- 3b. `cake_dz_metadata` : garde module cake-design + accès équipe + audit
drop policy if exists cake_dz_metadata_select_all_roles on public.cake_dz_metadata;
drop policy if exists cake_dz_meta_select_all on public.cake_dz_metadata;
create policy cake_dz_meta_select_all on public.cake_dz_metadata
  for select
  using (
    client_id = public.patisgest_mon_client()
    and public.patisgest_module_autorise('cake-design')
    and coalesce((public.patisgest_verifier_acces_equipe()->>'autorise')::boolean, false)
  );

drop policy if exists cake_dz_metadata_write_front on public.cake_dz_metadata;
drop policy if exists cake_dz_meta_write_shop on public.cake_dz_metadata;
create policy cake_dz_meta_write_shop on public.cake_dz_metadata
  for all
  using (
    client_id = public.patisgest_mon_client()
    and public.patisgest_mon_role() in ('proprietaire', 'vendeur')
    and public.patisgest_module_autorise('cake-design')
    and coalesce((public.patisgest_verifier_acces_equipe()->>'autorise')::boolean, false)
  )
  with check (
    client_id = public.patisgest_mon_client()
    and public.patisgest_mon_role() in ('proprietaire', 'vendeur')
    and public.patisgest_module_autorise('cake-design')
    and coalesce((public.patisgest_verifier_acces_equipe()->>'autorise')::boolean, false)
  );

drop trigger if exists trg_audit_cake_dz_metadata on public.cake_dz_metadata;
create trigger trg_audit_cake_dz_metadata
  after insert or update or delete on public.cake_dz_metadata
  for each row execute function public.patisgest_audit_terrain_dz();

-- 3c. `pricing_hub_configs` : propriétaire + audit
drop trigger if exists trg_audit_pricing_hub_configs on public.pricing_hub_configs;
create trigger trg_audit_pricing_hub_configs
  after insert or update or delete on public.pricing_hub_configs
  for each row execute function public.patisgest_audit_terrain_dz();

-- 3d. `pointages_express` : propriétaire + audit
drop trigger if exists trg_audit_pointages_express on public.pointages_express;
create trigger trg_audit_pointages_express
  after insert or update or delete on public.pointages_express
  for each row execute function public.patisgest_audit_terrain_dz();

-- 3e. `dettes_grossistes` : propriétaire + audit + RPC paiement atomique FOR UPDATE
drop trigger if exists trg_audit_dettes_grossistes on public.dettes_grossistes;
create trigger trg_audit_dettes_grossistes
  after insert or update or delete on public.dettes_grossistes
  for each row execute function public.patisgest_audit_terrain_dz();

create or replace function public.enregistrer_paiement_dette_grossiste(
  p_dette_id text,
  p_montant_da numeric,
  p_mode text default 'especes',
  p_note text default ''
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $fn$
declare
  v_client uuid := public.patisgest_mon_client();
  v_role text := public.patisgest_mon_role();
  v_row public.dettes_grossistes%rowtype;
  v_montant numeric := round(coalesce(p_montant_da, 0), 2);
  v_mode text := case when p_mode in ('especes', 'cheque', 'virement', 'baridimob', 'cheque_virement', 'mobile') then p_mode else 'especes' end;
  v_applied numeric;
  v_new_paid numeric;
  v_new_statut text;
  v_reglements jsonb;
begin
  if auth.uid() is null or v_client is null then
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
   where id = p_dette_id
     and client_id = v_client
     for update;

  if not found or v_row.statut <> 'ouvert' then
    raise exception 'Dette grossiste introuvable ou deja soldee.' using errcode = 'P0001';
  end if;

  v_applied := round(least(greatest(0, v_row.montant_total_da - v_row.montant_regle_da), v_montant), 2);
  v_new_paid := round(least(v_row.montant_total_da, v_row.montant_regle_da + v_applied), 2);
  v_new_statut := case when v_new_paid >= v_row.montant_total_da then 'solde' else 'ouvert' end;
  v_reglements := coalesce(v_row.reglements, '[]'::jsonb) || jsonb_build_array(
    jsonb_build_object(
      'montantDa', v_applied,
      'mode', v_mode,
      'note', left(btrim(coalesce(p_note, '')), 140),
      'at', now()
    )
  );

  update public.dettes_grossistes
     set montant_regle_da = v_new_paid,
         statut = v_new_statut,
         reglements = v_reglements,
         updated_at = now()
   where id = v_row.id;

  return jsonb_build_object(
    'id', v_row.id,
    'montant_regle_da', v_new_paid,
    'reste_da', round(greatest(0, v_row.montant_total_da - v_new_paid), 2),
    'statut', v_new_statut
  );
end
$fn$;

revoke all on function public.enregistrer_paiement_dette_grossiste(text, numeric, text, text) from public, anon, authenticated;
grant execute on function public.enregistrer_paiement_dette_grossiste(text, numeric, text, text) to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 4. RPC Atomique d'ajustement d'inventaire physique & colisage (Stocks)
-- ---------------------------------------------------------------------------
create or replace function public.enregistrer_ajustement_inventaire(
  p_article_id uuid,
  p_site_id uuid,
  p_delta numeric,
  p_pu numeric default 0,
  p_motif text default 'Inventaire physique'
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $fn$
declare
  v_client uuid := public.patisgest_mon_client();
  v_role text := public.patisgest_mon_role();
  v_today date := (now() at time zone 'Africa/Algiers')::date;
  v_delta numeric := round(coalesce(p_delta, 0), 4);
  v_pu numeric := greatest(0, round(coalesce(p_pu, 0), 4));
  v_motif text := left(coalesce(nullif(btrim(p_motif), ''), 'Inventaire physique'), 160);
  v_lot record;
  v_reste numeric;
  v_take numeric;
  v_new_lot_id uuid;
begin
  perform public.patisgest_exiger_modules(string_to_array('stocks', '|'));
  if auth.uid() is null or v_client is null then
    raise exception 'Non authentifie.' using errcode = '42501';
