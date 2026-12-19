    from public.cakes c join public.ordres_fabrication o on o.id=c.of_id and o.client_id=v_client where c.client_id=v_client;
end; $$;
revoke all on function public.cake_liens_production() from public, anon;
grant execute on function public.cake_liens_production() to authenticated, service_role;

create or replace function public.evoluer_cake(p_id uuid, p_transition text, p_montant numeric)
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
  v_paid numeric;
  v_new text;
  v_type text;
  v_montant numeric := nullif(p_montant, 0);
  v_req numeric;
  v_ttc numeric;
  v_version record;
  v_of uuid;
  v_numero text;
  v_besoins jsonb;
begin
  if v_auth is null then raise exception 'Non authentifie.'; end if;
  select u.client_id, u.role::text into v_client, v_role
    from public.utilisateurs u where u.auth_user_id = v_auth limit 1;
  if v_client is null then raise exception 'Compte introuvable.'; end if;
  if v_role not in ('proprietaire','labo','vendeur') then raise exception 'Role non autorise.'; end if;
  if p_transition is null or p_transition not in ('payer','confirme','produit','livre','annule') then
    raise exception 'Transition invalide.';
  end if;

  select k.* into c from public.cakes k where k.id = p_id for update;
  if not found then raise exception 'Devis introuvable.'; end if;
  if c.client_id <> v_client then raise exception 'Devis hors perimetre.'; end if;

  v_paid := coalesce(c.acompte, 0);
  v_ttc := round(c.prix_ht * (1 + coalesce(c.tva_pct,0) / 100), 2);

  if p_transition = 'payer' then
    if c.statut not in ('devis','acompte','confirme','produit') then
      raise exception 'Paiement impossible depuis le statut %.', c.statut;
    end if;
    if v_montant is null or v_montant <= 0 or v_montant > (v_ttc - v_paid) or v_montant <> round(v_montant,2) then
      raise exception 'Montant de paiement invalide.';
    end if;
    v_type := case when c.statut in ('devis','acompte') then 'acompte' else 'solde' end;
    update public.cakes k
      set acompte = v_paid + v_montant,
          paiements = coalesce(k.paiements, '[]'::jsonb) || jsonb_build_object(
            'at', now(), 'type', v_type, 'montant', v_montant, 'by', v_auth),
          statut = case when k.statut = 'devis' then 'acompte' else k.statut end
     where k.id = p_id
     ;
    v_new := case when c.statut = 'devis' then 'acompte' else c.statut end;

  elsif p_transition = 'confirme' then
    if c.statut in ('confirme','produit','livre') and c.of_id is not null then
      return jsonb_build_object('statut',c.statut,'paid',v_paid,'balance',v_ttc-v_paid,'of_id',c.of_id,'duplicate',true);
    end if;
    if c.statut <> 'acompte' then
      raise exception 'Confirmation possible uniquement depuis l''acompte (statut actuel : %).', c.statut;
    end if;
    v_req := ceil(c.prix_ht * 30)::numeric / 100;
    if v_paid < v_req then
      raise exception 'Acompte insuffisant : au moins % HT requis (30 %%).', v_req;
    end if;
    if c.version_id is null or c.site_id is null or c.qte_fabrication is null then
      raise exception 'Choisissez une recette, un site et une quantite avant confirmation.';
    end if;
    if not exists(select 1 from public.sites where id=c.site_id and client_id=v_client) then raise exception 'Site invalide.'; end if;
    select rv.id,rv.version,rv.famille_id,rv.rendement_qte,rv.ingredients,rf.nom,rf.produit_id
      into v_version from public.recette_versions rv join public.recette_familles rf on rf.id=rv.famille_id and rf.client_id=v_client
      where rv.id=c.version_id and rv.client_id=v_client;
    if not found or v_version.produit_id is null or coalesce(v_version.rendement_qte,0)<=0 then raise exception 'Version de recette invalide.'; end if;
    v_besoins := public.patisgest_besoins_de_version(v_client,c.version_id,c.qte_fabrication/v_version.rendement_qte,0);
    v_numero := 'OF-' || upper(substr(md5(gen_random_uuid()::text),1,8));
    insert into public.ordres_fabrication(client_id,famille_id,version_id,site_id,numero,qte_prevue,date_prevue,statut,snapshot,besoins,client_ref)
      values(v_client,v_version.famille_id,c.version_id,c.site_id,v_numero,c.qte_fabrication,c.date_event,'planifie',
        jsonb_build_object('recette',v_version.nom,'version',v_version.version,'produitId',v_version.produit_id,'scale',c.qte_fabrication/v_version.rendement_qte,'devis',c.numero),
        v_besoins,'cake:' || c.id::text) returning id into v_of;
    update public.cakes k set statut = 'confirme', of_id=v_of where k.id = p_id;
    v_new := 'confirme';

  elsif p_transition = 'produit' then
    if c.statut <> 'confirme' then
      raise exception 'Production possible uniquement depuis confirmé (statut actuel : %).', c.statut;
    end if;
    if c.of_id is not null and not exists(select 1 from public.ordres_fabrication o where o.id=c.of_id and o.client_id=v_client and o.statut='termine' and jsonb_array_length(o.lots_produits)>0) then
      raise exception 'Terminez l OF et creez le lot avant de marquer produit.';
    end if;
    update public.cakes k set statut = 'produit' where k.id = p_id;
    v_new := 'produit';

  elsif p_transition = 'livre' then
    if c.statut <> 'produit' then
      raise exception 'Livraison possible uniquement depuis produit (statut actuel : %).', c.statut;
    end if;
    if v_paid < v_ttc then
      raise exception 'Le solde doit etre entierement enregistre avant livraison.';
    end if;
    update public.cakes k set statut = 'livre' where k.id = p_id;
    v_new := 'livre';

  else -- annule
    if c.of_id is not null then raise exception 'Un OF est lie : traitez son devenir au laboratoire avant toute annulation.'; end if;
    if c.statut not in ('devis','acompte','confirme','produit') then
      raise exception 'Annulation impossible depuis le statut %.', c.statut;
    end if;
    update public.cakes k set statut = 'annule' where k.id = p_id;
    v_new := 'annule';
  end if;

  return jsonb_build_object(
    'statut', v_new,
    'paid', v_paid + coalesce(case when p_transition = 'payer' then v_montant else 0 end, 0),
    'balance', v_ttc - (v_paid + coalesce(case when p_transition = 'payer' then v_montant else 0 end, 0)));
end;
$$;

revoke execute on function public.evoluer_cake(uuid, text, numeric) from public, anon;
grant execute on function public.evoluer_cake(uuid, text, numeric) to authenticated, service_role;

-- ===== 23-controle-modules.sql =====
-- Appliquée au pilote (controle_modules_23, 20261119045242). Ne pas rejouer.
-- Couverture, compatibilité et parcours réels encore non validés.
-- Accès par compte : l'absence de ligne conserve les droits habituels du rôle.
-- Le réglage n'accorde jamais de nouveaux privilèges de rôle.

create table if not exists public.acces_modules (
  utilisateur_id uuid not null references public.utilisateurs(id) on delete cascade,
  module text not null check(module in ('stocks','achats','recettes','caisse','production','transferts','cloture','qualite','cake-design','tracabilite','planning','simulation')),
  actif boolean not null,
  primary key(utilisateur_id,module)
);
alter table public.acces_modules enable row level security;
revoke all on public.acces_modules from public, anon, authenticated;

create or replace function public.patisgest_module_autorise(p_module text)
returns boolean language sql stable security definer set search_path='' as $$
  select coalesce((select coalesce(a.actif,true) from public.utilisateurs u
    left join public.acces_modules a on a.utilisateur_id=u.id and a.module=p_module
    where u.auth_user_id=auth.uid() limit 1),false)
$$;
revoke all on function public.patisgest_module_autorise(text) from public,anon;
grant execute on function public.patisgest_module_autorise(text) to authenticated,service_role;

create or replace function public.patisgest_exiger_modules(p_modules text[])
returns void language plpgsql stable security definer set search_path='' as $$
begin
  if not exists(select 1 from unnest(p_modules) m where public.patisgest_module_autorise(m)) then
    raise exception 'Module desactive pour ce compte.' using errcode='42501';
  end if;
end $$;
revoke all on function public.patisgest_exiger_modules(text[]) from public,anon;
grant execute on function public.patisgest_exiger_modules(text[]) to authenticated,service_role;

create or replace function public.mes_modules_desactives()
returns text[] language sql stable security definer set search_path='' as $$
  select coalesce(array_agg(a.module order by a.module),array[]::text[])
  from public.utilisateurs u join public.acces_modules a on a.utilisateur_id=u.id
  where u.auth_user_id=auth.uid() and not a.actif
$$;
revoke all on function public.mes_modules_desactives() from public,anon;
grant execute on function public.mes_modules_desactives() to authenticated,service_role;

create or replace function public.lister_acces_modules()
returns table(utilisateur_id uuid,nom text,role text,modules_desactives text[])
language plpgsql stable security definer set search_path='' as $$
declare client uuid; r text;
begin
 select u.client_id,u.role::text into client,r from public.utilisateurs u where u.auth_user_id=auth.uid() limit 1;
 if client is null or r is distinct from 'proprietaire' then raise exception 'Reserve au proprietaire.' using errcode='42501'; end if;
 return query select u.id,u.nom::text,u.role::text,coalesce(array_agg(a.module order by a.module) filter(where not a.actif),array[]::text[])
  from public.utilisateurs u left join public.acces_modules a on a.utilisateur_id=u.id where u.client_id=client group by u.id,u.nom,u.role order by u.nom,u.id;
end $$;
revoke all on function public.lister_acces_modules() from public,anon;
grant execute on function public.lister_acces_modules() to authenticated,service_role;

create or replace function public.modifier_acces_module(p_utilisateur_id uuid,p_module text,p_actif boolean)
returns void language plpgsql security definer set search_path='' as $$
declare client uuid; r text;
begin
 select u.client_id,u.role::text into client,r from public.utilisateurs u where u.auth_user_id=auth.uid() limit 1;
 if client is null or r is distinct from 'proprietaire' then raise exception 'Reserve au proprietaire.' using errcode='42501'; end if;
 if p_module not in ('stocks','achats','recettes','caisse','production','transferts','cloture','qualite','cake-design','tracabilite','planning','simulation') or p_module is null or p_actif is null then raise exception 'Parametre invalide.'; end if;
 if not exists(select 1 from public.utilisateurs u where u.id=p_utilisateur_id and u.client_id=client) then raise exception 'Compte introuvable.'; end if;
 if p_actif then delete from public.acces_modules where utilisateur_id=p_utilisateur_id and module=p_module;
 else insert into public.acces_modules(utilisateur_id,module,actif) values(p_utilisateur_id,p_module,false) on conflict(utilisateur_id,module) do update set actif=false; end if;
end $$;
revoke all on function public.modifier_acces_module(uuid,text,boolean) from public,anon;
grant execute on function public.modifier_acces_module(uuid,text,boolean) to authenticated,service_role;

-- Les RPC SECURITY DEFINER contournent RLS : ajouter une garde au début de
-- chaque fonction existante, sans modifier son corps métier ni sa signature.
-- Ne jamais ignorer une fonction absente ou déjà instrumentée.
do $$
declare x record; f record; def text; injected text; n integer;
begin
 for x in select * from (values
 ('creer_famille','recettes'),('creer_version','recettes'),('activer_version','recettes'),
 ('creer_of','production'),('demarrer_of','production'),('terminer_of','production'),
 ('creer_cake','cake-design'),('creer_cake_production','cake-design'),('affecter_production_cake','cake-design'),('cake_options_production','cake-design'),('cake_liens_production','cake-design'),('evoluer_cake','cake-design'),('editer_cake','cake-design'),('accepter_cgv','cake-design'),
 ('vendre_article','caisse'),('vendre_panier','caisse'),('importer_z','caisse'),
 ('creer_commande','achats'),('recevoir_commande','achats'),('receptionner_lot','stocks|achats'),
 ('creer_demande_reassort','planning'),('traiter_demandes_reassort','planning|transferts'),('transferer_article','transferts'),
 ('saisir_cloture','cloture'),('maj_non_conformite','qualite'),('rappel_lot','tracabilite'),('bloquer_lot','tracabilite'),('simuler_recette','simulation|recettes')
 ) as t(nom,modules) loop
   select count(*) into n from pg_proc p join pg_namespace ns on ns.oid=p.pronamespace
    where ns.nspname='public' and p.proname=x.nom and p.prosecdef;
   if n <> 1 then raise exception 'Signature RPC ambiguë ou absente : % (%)',x.nom,n; end if;
   select p.oid, pg_get_functiondef(p.oid) as src into f from pg_proc p join pg_namespace n on n.oid=p.pronamespace
    where n.nspname='public' and p.proname=x.nom and p.prosecdef limit 1;
   if not found then raise exception 'RPC absente : %',x.nom; end if;
   def:=f.src;
   if position('patisgest_exiger_modules' in def)>0 then continue; end if;
   injected:=regexp_replace(def, E'\\mbegin\\M', format('begin perform public.patisgest_exiger_modules(string_to_array(%L, %L));', x.modules,'|'), 'i');
   if injected=def then raise exception 'Garde impossible sur RPC %',x.nom; end if;
   execute injected;
 end loop;
end $$;

-- La restauration contourne RLS et peut réécrire tous les modules. Elle ne
-- doit pas permettre de contourner un module désactivé pour le propriétaire.
alter function public.restaurer_sauvegarde(jsonb) rename to patisgest_restaurer_sauvegarde_interne;
revoke all on function public.patisgest_restaurer_sauvegarde_interne(jsonb) from public,anon,authenticated;
create function public.restaurer_sauvegarde(p_dump jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
declare m text;
begin
 foreach m in array array['stocks','achats','recettes','caisse','production','transferts','cloture','qualite','cake-design','tracabilite','planning','simulation'] loop
  perform public.patisgest_exiger_modules(array[m]);
 end loop;
 return public.patisgest_restaurer_sauvegarde_interne(p_dump);
end $$;
revoke all on function public.restaurer_sauvegarde(jsonb) from public,anon;
grant execute on function public.restaurer_sauvegarde(jsonb) to authenticated,service_role;

-- Tables à usage exclusif et écritures directes : les policies restrictives
-- s'ajoutent aux politiques de tenant/rôle, jamais ne les remplacent.
do $$ declare x record;
begin
 for x in select * from (values
 ('releve_temperatures','qualite','all'),('nettoyages','qualite','all'),('non_conformites','qualite','all'),
 ('transferts','transferts','all'),('taches_planning','planning','all'),('demandes_reassort','planning|transferts','all'),
 ('recette_familles','recettes|production|cake-design|planning','select'),('recette_versions','recettes|production|cake-design','select'),
 ('ordres_fabrication','production|planning|cake-design','select'),('cakes','cake-design','select'),
 ('bons_commande','achats','select'),('historique_prix','achats|simulation','select'),
 ('parametres_couts','simulation','insert'),('parametres_couts','simulation','update'),
 ('ventes','caisse|cloture|planning','select'),('z_imports','caisse|cloture','select'),('clotures','cloture|planning','select'),
 ('articles','stocks','insert'),('articles','stocks','update'),('lots','stocks','insert'),('lots','stocks','update'),('mouvements','stocks','insert'),('fournisseurs','achats','insert'),
 ('conversions','recettes','insert'),('conversions','recettes','update'),('conversions','recettes','delete')
 ) as t(table_name,modules,cmd) loop
  execute format('drop policy if exists %I on public.%I','module_guard_'||x.cmd,x.table_name);
  if x.cmd='insert' then
    execute format('create policy %I on public.%I as restrictive for insert to authenticated with check (exists(select 1 from unnest(string_to_array(%L,%L)) m where public.patisgest_module_autorise(m)))','module_guard_'||x.cmd,x.table_name,x.modules,'|');
  elsif x.cmd='update' then
    execute format('create policy %I on public.%I as restrictive for update to authenticated using (exists(select 1 from unnest(string_to_array(%L,%L)) m where public.patisgest_module_autorise(m))) with check (exists(select 1 from unnest(string_to_array(%L,%L)) m where public.patisgest_module_autorise(m)))','module_guard_'||x.cmd,x.table_name,x.modules,'|',x.modules,'|');
  elsif x.cmd='delete' then
    execute format('create policy %I on public.%I as restrictive for delete to authenticated using (exists(select 1 from unnest(string_to_array(%L,%L)) m where public.patisgest_module_autorise(m)))','module_guard_'||x.cmd,x.table_name,x.modules,'|');
  else
    execute format('create policy %I on public.%I as restrictive for %s to authenticated using (exists(select 1 from unnest(string_to_array(%L,%L)) m where public.patisgest_module_autorise(m)))','module_guard_'||x.cmd,x.table_name,x.cmd,x.modules,'|');
  end if;
 end loop;
end $$;

-- ===== 24-index-exploitation.sql =====
-- =====================================================================
-- Migration 24 — Index d'exploitation multi-tenant.
--
-- Pourquoi maintenant : le pilote ne compte qu'un établissement et
-- 8 ventes, donc tout est instantané même sans index. Le modèle visé
-- (50 comptes · 100 boutiques · dizaines de tickets par jour) met
-- toutes les boutiques dans les MÊMES tables, séparées par client_id.
-- Relevé du 2026-11-19 sur la base pilote (evepzygucfxarpdnflzv) :
--   ventes (8 lignes)      → 2 index : pkey + (client_id, ticket)
--   mouvements (7)         → 1 index : pkey
--   lots (13)              → 1 index : pkey
--   clotures / OF / etc.   → 1 index : pkey
-- Chaque écran filtre client_id puis trie par date : sans index
-- composite, PostgreSQL balaie la table entière à chaque affichage,
-- pour toutes les boutiques à la fois.
--
-- Portée volontairement limitée : uniquement les prédicats réellement
-- écrits dans src/ (relevés fichier par fichier) et dans les RPC
-- FEFO des migrations 06 à 11. Aucun index « au cas où ».
--
-- Coût : quelques Mo pour 1,8 M tickets/an. Aucun verrou long sur des
-- tables de cette taille. Sur une base déjà volumineuse, remplacer
-- chaque `create index` par `create index concurrently` (hors
-- transaction) pour ne pas bloquer la caisse.
--
-- Idempotent : `if not exists`, rejouable sans effet.
-- =====================================================================

-- ------------------------------------------------------------- ventes
-- lireVentesJours : eq(client_id) + date_vente entre … order by id
-- Clôture / reconstitution : order by date_vente desc limit 500
create index if not exists ventes_client_date_idx
  on public.ventes (client_id, date_vente);

-- lireHistoriqueCaisse : order by created_at desc, id desc limit 40
create index if not exists ventes_client_created_idx
  on public.ventes (client_id, created_at desc, id desc);

-- --------------------------------------------------------- mouvements
-- Journal immuable : lecture d'un lot, d'un article ou d'une période.
create index if not exists mouvements_client_date_idx
  on public.mouvements (client_id, date_mvt desc);

create index if not exists mouvements_client_lot_idx
  on public.mouvements (client_id, lot_id);

-- ---------------------------------------------------------------- lots
-- Cœur du FEFO (migrations 06, 07, 08, 10, 11) : le prédicat est
--   client_id = … and article_id = … and site_id = …
--   and not bloque and qte_rest > 0
-- suivi de `order by congele, dlc nulls last, date_reception, id`.
-- Index partiel : il ne contient que les lots consommables, donc il
-- reste petit même après des années d'historique épuisé.
create index if not exists lots_fefo_idx
  on public.lots (client_id, article_id, site_id, congele, dlc, date_reception, id)
  where qte_rest > 0 and not bloque;

-- Traçabilité / rappel de lot : recherche par numéro.
create index if not exists lots_client_numero_idx
  on public.lots (client_id, numero);

-- ---------------------------------------------------------- production
-- lireProduction : eq(client_id) + order by date_prevue
create index if not exists ordres_client_date_idx
  on public.ordres_fabrication (client_id, date_prevue);

-- --------------------------------------------------------- clôtures
create index if not exists clotures_client_date_idx
  on public.clotures (client_id, date_cloture desc);

-- ----------------------------------------------------- qualité (HACCP)
create index if not exists temperatures_client_date_idx
  on public.releve_temperatures (client_id, date_releve desc);

create index if not exists nettoyages_client_date_idx
  on public.nettoyages (client_id, date_nettoyage desc);

create index if not exists non_conformites_client_date_idx
  on public.non_conformites (client_id, date_nc desc);

-- ----------------------------------------------------------- planning
create index if not exists taches_client_date_idx
  on public.taches_planning (client_id, date_tache);

-- ------------------------------------------------ achats / prix / Z
create index if not exists historique_prix_client_date_idx
  on public.historique_prix (client_id, article_id, date_prix desc);

create index if not exists z_imports_client_date_idx
  on public.z_imports (client_id, date_z desc);

-- ------------------------------------------------- cakes et transferts
create index if not exists cakes_client_event_idx
  on public.cakes (client_id, date_event);

create index if not exists transferts_client_date_idx
  on public.transferts (client_id, date_transfert desc);

-- ------------------------------------------------ listes de référence
-- Les sélecteurs trient les articles et les sites par nom (lireArticles,
-- lireSites, écrans Stocks/Caisse/Clôture).
create index if not exists articles_client_nom_idx
  on public.articles (client_id, nom);

create index if not exists sites_client_nom_idx
  on public.sites (client_id, nom);

-- -------------------------------------------- confirmation de lecture
-- À exécuter après application pour vérifier que les 14 index existent :
--
--   select tablename, indexname from pg_indexes
--    where schemaname = 'public' and indexname like '%_idx'
--    order by tablename, indexname;

-- ===== 25-domaines-boutiques.sql =====
-- =====================================================================
-- Migration 25 — Domaines des boutiques en ligne (prérequis vitrine)
--
-- Objectif produit : chaque pâtisserie a un sous-domaine gratuit
-- (`elyasmine.patisgest.dz`), et l'offre Pro peut recevoir son propre
-- domaine (`patisserie-elyasmine.com`) via un CNAME → Cloudflare for SaaS.
--
-- ⚠️ Trois corrections par rapport au plan « évident » qu'on lit souvent :
--
--  1. `subdomain NOT NULL` casserait tout : la base pilote contient déjà
--     2 sites sans sous-domaine. La colonne est donc NULLABLE, et la
--     contrainte finale n'exige un sous-domaine QUE pour les sites dont
--     la vitrine est publiée (`publication <> 'aucune'`).
--
--  2. Un sous-domaine n'existe pas en double dans le monde : un client
--     pouvait prendre « el-yasmine » avant qu'un autre ne le veuille.
--     Le format est donc verrouillé (minuscules, chiffres, tirets) pour
--     qu'il soit aussi un nom DNS valide, et la réservation se fait via
--     une RPC (migration suivante) et non par un UPDATE direct.
--
--  3. Pas de `UNIQUE` global sur `custom_domain` sans normalisation : la
--     casse et le « www. » créeraient deux entrées pour le même site.
--     On normalise en minuscules et on interdit le préfixe www. : le
--     visiteur arrive sur le domaine nu, il n'y a rien à distinguer.
--
-- Rien n'est publié par cette migration : elle prépare le schéma. Le
-- routage par hôte est un chantier distinct (voir NOTE-COUT-MINIMAL.md).
-- Idempotent : rejouable.
-- =====================================================================

-- ------------------------------------------------------- sous-domaine
alter table public.sites
  add column if not exists subdomain text,
  add column if not exists custom_domain text,
  -- 'aucune' = pas de vitrine ; 'brouillon' = réservée, pas visible ;
  -- 'publiee' = la vitrine répond. Le défaut protège les sites existants :
  -- deux boutiques ne deviennent pas publiques par accident.
  add column if not exists publication text not null default 'aucune',
  add column if not exists vitrine_publiee_le timestamptz;

-- Contraintes de forme, nommées pour être modifiables plus tard.
do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'sites_subdomain_forme') then
    alter table public.sites add constraint sites_subdomain_forme
      check (subdomain is null or subdomain ~ '^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$');
  end if;

  if not exists (select 1 from pg_constraint where conname = 'sites_custom_domain_forme') then
    alter table public.sites add constraint sites_custom_domain_forme
      check (
        custom_domain is null
        or (
          custom_domain = lower(custom_domain)
          and custom_domain ~ '^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$'
          and custom_domain not like 'www.%'
        )
      );
  end if;

  if not exists (select 1 from pg_constraint where conname = 'sites_publication_valeurs') then
    alter table public.sites add constraint sites_publication_valeurs
      check (publication in ('aucune', 'brouillon', 'publiee'));
  end if;

  -- Une vitrine publiée DOIT avoir une adresse : sinon elle serait
  -- inaccessible tout en apparaissant comme publiée dans l'interface.
  if not exists (select 1 from pg_constraint where conname = 'sites_publiee_a_une_adresse') then
    alter table public.sites add constraint sites_publiee_a_une_adresse
      check (publication <> 'publiee' or subdomain is not null or custom_domain is not null);
  end if;
end $$;

-- --------------------------------------------------------- unicité
-- Un sous-domaine est unique dans TOUT le service, pas par client :
-- il devient un nom DNS. Index partiels : les NULL restent autorisés.
create unique index if not exists sites_subdomain_unique
  on public.sites (lower(subdomain)) where subdomain is not null;

create unique index if not exists sites_custom_domain_unique
  on public.sites (lower(custom_domain)) where custom_domain is not null;

-- Résolution `host → site` : c'est la requête faite à CHAQUE visite
-- d'une vitrine. Sans cet index, chaque page vue balaie tous les sites.
create index if not exists sites_publication_idx
  on public.sites (publication) where publication = 'publiee';

-- ------------------------------------------------- mots réservés
-- Un client ne doit pas pouvoir prendre « app », « api », « www »… :
-- ces noms portent l'application elle-même.
create table if not exists public.sous_domaines_reserves (
  nom text primary key,
  raison text
);

insert into public.sous_domaines_reserves (nom, raison) values
  ('www', 'site principal'),
  ('app', 'application de gestion'),
  ('api', 'API'),
  ('admin', 'administration'),
  ('mail', 'e-mail'),
  ('smtp', 'e-mail'),
  ('ftp', 'transfert de fichiers'),
  ('cdn', 'assets'),
  ('static', 'assets'),
  ('assets', 'assets'),
  ('status', 'page de statut'),
  ('support', 'support'),
  ('aide', 'support'),
  ('blog', 'contenu'),
  ('demo', 'démonstration'),
  ('test', 'test'),
  ('staging', 'recette'),
  ('dev', 'développement'),
  ('patisgest', 'marque')
on conflict (nom) do nothing;

-- Lecture publique nécessaire ? Non : cette table ne contient aucune
-- donnée personnelle, mais elle est lue par la fonction de réservation
-- (SECURITY DEFINER) et non par le client. RLS activée sans policy =
-- invisible pour `anon` et `authenticated`, ce qui est le but.
alter table public.sous_domaines_reserves enable row level security;

-- ------------------------------------------------------ cohérence
-- Le site doit appartenir au même client que le sous-domaine réservé :
-- impossible de réserver pour un autre établissement.
create or replace function public.patisgest_reserver_sous_domaine(
  p_site_id uuid,
  p_sous_domaine text
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_client uuid;
  v_nom text := lower(trim(coalesce(p_sous_domaine, '')));
begin
  if auth.uid() is null then
    raise exception 'Non authentifié.';
  end if;
  if public.patisgest_mon_role() not in ('proprietaire') then
    raise exception 'Réservé au propriétaire.';
  end if;

  select s.client_id into v_client
    from public.sites s
   where s.id = p_site_id
     and s.client_id = public.patisgest_mon_client();
  if v_client is null then
    raise exception 'Site introuvable dans cet établissement.';
  end if;

  if v_nom !~ '^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$' then
    raise exception 'Sous-domaine invalide : minuscules, chiffres et tirets uniquement.';
  end if;
  if length(v_nom) < 3 then
    raise exception 'Sous-domaine trop court (3 caractères minimum).';
  end if;
  if exists (select 1 from public.sous_domaines_reserves r where r.nom = v_nom) then
    raise exception 'Ce sous-domaine est réservé.';
  end if;
  if exists (
    select 1 from public.sites s
     where lower(s.subdomain) = v_nom and s.id <> p_site_id
  ) then
    raise exception 'Ce sous-domaine est déjà pris.';
  end if;

  update public.sites
     set subdomain = v_nom
   where id = p_site_id;
end;
$$;

revoke all on function public.patisgest_reserver_sous_domaine(uuid, text) from public;
grant execute on function public.patisgest_reserver_sous_domaine(uuid, text) to authenticated;

-- ------------------------------------------------ vérification
-- Doit renvoyer 4 colonnes et 5 contraintes (les 3 existantes + 3 ajoutées,
-- moins celles déjà présentes) :
--
--   select column_name from information_schema.columns
--    where table_name = 'sites'
--      and column_name in ('subdomain','custom_domain','publication','vitrine_publiee_le');
--
--   select conname from pg_constraint
--    where conrelid = 'public.sites'::regclass and conname like 'sites_%';
--
-- Les 2 sites existants restent à publication = 'aucune' : aucune vitrine
-- n'est ouverte par cette migration.

-- ===== 26-vitrine-publique.sql =====
-- =====================================================================
-- Migration 26 — Vitrine publique par boutique (schéma)
--                                    (la RPC de commande est en 27)
--
-- Objectif produit : chaque site (boutique) peut publier sa vitrine. Elle
-- montre les recettes du catalogue de l'établissement, avec photos, et
-- permet au visiteur de déposer une demande de commande. Les demandes
-- arrivent dans `cakes` et le vendeur peut seulement les accepter ou les
-- refuser.
--
-- ⚠️ Ce fichier a été corrigé après lecture du schéma RÉEL de la base
--    pilote (2026-11-19). Trois erreurs du premier jet sont corrigées ici :
--
--  1. `cakes.statut` a une contrainte `cakes_statut_valid` limitée à
--     devis/acompte/confirme/produit/livre/annule. Écrire « demande »
--     aurait fait échouer toute commande de visiteur. La contrainte est
--     donc élargie explicitement, en dernier recours dans cette migration.
--
--  2. Le dédoublonnage se fait sur le NOM DE LA RECETTE (`recette_familles.nom`),
--     pas sur le produit lié. Relevé sur la base : la famille « Cake » pointe
--     sur l'article « Pâte feuilletée » et la famille « Croissant Pur Beurre »
--     sur « Croissant au beurre » — les noms divergent. Dédoublonner sur
--     l'article aurait fusionné ou scindé les mauvaises recettes.
--
--  3. « Cake » pointe sur un article à `pv_ht = 0.00`. Afficher « 0 DA » sur
--     une vitrine est un mensonge commercial : la vue publie `null` et la
--     page écrit « prix sur demande ». Aucune recette à 0 n'est publiée à 0.
--
-- Une vitrine ne doit JAMAIS exposer les coûts : les tables de coût
-- (recette_versions, parametres_couts) restent illisibles par `anon`, et la
-- vue ne sélectionne que des colonnes de vente, une par une.
--
-- Idempotent : rejouable.
-- =====================================================================

-- --------------------------------------------- 1. clé de nom normalisée
-- Supprime accents, casse, espaces et ponctuation : « Éclair au chocolat »
-- et « eclair  au  chocolat » donnent « eclair au chocolat ».
--
-- On n'utilise PAS `unaccent()` : cette fonction est STABLE et non
-- IMMUTABLE ; l'appeler depuis une fonction déclarée IMMUTABLE donnerait un
-- index silencieusement faux. `translate()` est déterministe, 1 caractère
-- vers 1 caractère, et ne demande aucune extension. Les ligatures (œ, æ)
-- sont traitées à part car elles se dédoublent en deux lettres.
create or replace function public.patisgest_cle_nom(p_nom text)
returns text
language sql
immutable
set search_path = ''
as $$
  select nullif(
    trim(regexp_replace(
      replace(replace(
        translate(
          lower(coalesce(p_nom, '')),
          'àáâãäåāăąçćĉċčèéêëēĕėęěìíîïĩīĭįıñńņňòóôõöøōŏőùúûüũūŭůűųýÿŷžźżšśșşțţ',
          'aaaaaaaaaccccceeeeeeeeeiiiiiiiiinnnnooooooooouuuuuuuuuuyyyzzzsssstt'
        ),
        'œ', 'oe'
      ), 'æ', 'ae'),
      '[^a-z0-9]+', ' ', 'g'
    )),
    ''
  );
$$;

comment on function public.patisgest_cle_nom(text) is
  'Clé de dédoublonnage des noms de recettes : accents, casse et ponctuation ignorés.';

-- ------------------------------------------------ 2. champs vitrine
-- `nom` reste le nom technique utilisé par la production ; `nom_vitrine`
-- est ce que le client final lit. Les deux peuvent différer.
alter table public.recette_familles
  add column if not exists cle_nom text,
  add column if not exists nom_vitrine text,
  add column if not exists description_vitrine text,
  add column if not exists photo_vitrine text,
  -- Par défaut NON publiée : aucune recette existante ne part en ligne
  -- par accident le jour de l'exécution de cette migration.
  add column if not exists visible_vitrine boolean not null default false,
  add column if not exists ordre_vitrine integer not null default 100;

-- `cle_nom` est maintenue par trigger : l'application n'a pas à y penser,
-- et une correction de nom ne peut pas laisser une clé périmée derrière elle.
create or replace function public.patisgest_maj_cle_nom()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.cle_nom := public.patisgest_cle_nom(new.nom);
  return new;
end;
$$;

drop trigger if exists recette_familles_cle_nom_trg on public.recette_familles;
create trigger recette_familles_cle_nom_trg
  before insert or update of nom on public.recette_familles
  for each row execute function public.patisgest_maj_cle_nom();

-- Remplissage initial des familles existantes.
update public.recette_familles
   set cle_nom = public.patisgest_cle_nom(nom)
 where cle_nom is null;

-- Recherche du dédoublonnage (`distinct on (client_id, cle_nom)`).
-- Non unique à dessein : deux recettes homonymes peuvent exister côté
-- production ; c'est la VUE qui n'en publie qu'une.
create index if not exists recette_familles_cle_nom_idx
  on public.recette_familles (client_id, cle_nom);

-- ------------------------------------------------ 3. photos vitrine
-- Table dédiée plutôt qu'une colonne par recette : un gâteau a plusieurs
-- photos et la vitrine n'a besoin de rien d'autre.
create table if not exists public.vitrine_photos (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references public.clients (id) on delete cascade,
  famille_id uuid not null references public.recette_familles (id) on delete cascade,
  chemin text not null,
  legende text,
  position integer not null default 100,
  created_at timestamptz not null default now()
);

create index if not exists vitrine_photos_famille_idx
  on public.vitrine_photos (client_id, famille_id, position);

alter table public.vitrine_photos enable row level security;

-- Écriture des photos : propriétaire ET laboratoire (règle métier).
drop policy if exists vitrine_photos_ecriture on public.vitrine_photos;
create policy vitrine_photos_ecriture on public.vitrine_photos
  for all to authenticated
  using (
    client_id = public.patisgest_mon_client()
    and public.patisgest_mon_role() in ('proprietaire', 'labo')
  )
  with check (
    client_id = public.patisgest_mon_client()
    and public.patisgest_mon_role() in ('proprietaire', 'labo')
  );

-- Lecture interne : tout le personnel (le vendeur doit voir la photo en
-- caisse). La lecture PUBLIQUE passe par la vue, jamais par cette table.
drop policy if exists vitrine_photos_lecture on public.vitrine_photos;
create policy vitrine_photos_lecture on public.vitrine_photos
  for select to authenticated
  using (client_id = public.patisgest_mon_client());

-- ------------------------------------------- 4. demandes de visiteurs
-- Une demande n'est PAS un devis : elle n'a ni prix ni acompte, et le
-- vendeur n'a pas le droit de la modifier — seulement de l'accepter
-- (elle devient un devis à chiffrer) ou de la refuser.
alter table public.cakes
  add column if not exists origine text not null default 'interne',
  add column if not exists cle_vitrine text,
  add column if not exists statut_note text;

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'cakes_origine_valeurs') then
    alter table public.cakes add constraint cakes_origine_valeurs
      check (origine in ('interne', 'vitrine'));
  end if;
end $$;

-- Le statut « demande » n'existait pas. On remplace la contrainte en
-- conservant l'ordre logique du cycle de vie ; « demande » est en tête.
do $$
begin
  if exists (
    select 1 from pg_constraint
     where conrelid = 'public.cakes'::regclass
       and conname = 'cakes_statut_valid'
       and pg_get_constraintdef(oid) not like '%demande%'
  ) then
    alter table public.cakes drop constraint cakes_statut_valid;
  end if;

  if not exists (
    select 1 from pg_constraint
     where conrelid = 'public.cakes'::regclass
       and conname = 'cakes_statut_valid'
  ) then
    alter table public.cakes add constraint cakes_statut_valid
      check (statut in ('demande', 'devis', 'acompte', 'confirme', 'produit', 'livre', 'annule'));
  end if;
end $$;

-- Deux envois identiques du même visiteur (double clic, réseau instable)
-- = une seule demande. L'unicité porte sur une référence tirée par le
-- navigateur, jamais sur l'IP ni sur le contenu (deux vraies commandes
-- peuvent être identiques).
create unique index if not exists cakes_cle_vitrine_unique
  on public.cakes (client_id, cle_vitrine) where cle_vitrine is not null;

-- ------------------------------------------------- 5. vue publique
-- Seules les recettes VISIBLES d'un site PUBLIÉ sont exposées. Colonnes
-- choisies une par une : aucun coût, aucun ingrédient, aucun identifiant
-- interne n'est nécessaire au visiteur.
--
-- Dédoublonnage : une même `cle_nom` ne sort qu'UNE fois par établissement
-- (exigence métier : « même nom de gâteau = même gâteau »). On garde la
-- recette dont l'ordre d'affichage est le plus petit, puis le nom, puis
-- l'id — donc de façon déterministe et testable.
create or replace view public.vitrine_catalogue
with (security_invoker = false)
as
with premiere as (
  select distinct on (f.client_id, f.cle_nom)
         f.client_id,
         f.cle_nom,
         coalesce(nullif(trim(f.nom_vitrine), ''), f.nom) as nom,
         f.description_vitrine as description,
         f.photo_vitrine,
         f.ordre_vitrine,
         f.produit_id
    from public.recette_familles f
   where f.visible_vitrine
     and f.cle_nom is not null
   order by f.client_id, f.cle_nom, f.ordre_vitrine, f.nom, f.id
)
select p.client_id,
       p.cle_nom,
       p.nom,
       p.description,
       p.photo_vitrine,
       p.ordre_vitrine,
       c.nom as etablissement,
       s.nom as boutique,
       s.subdomain,
       s.custom_domain,
       -- Prix de vente UNIQUEMENT, jamais le coût. 0 devient `null` :
       -- « 0 DA » sur une vitrine serait un mensonge commercial.
       nullif(a.pv_ht, 0) as prix_ht,
       a.tva,
       a.unite
  from premiere p
  join public.clients c on c.id = p.client_id
  join public.sites s on s.client_id = p.client_id
   and s.publication = 'publiee'
  left join public.articles a on a.id = p.produit_id;

-- La vue est en security_invoker = false : elle contourne la RLS et expose
-- donc exactement les colonnes listées ci-dessus, pour tous les sites
-- publiés. C'est le prix à payer pour qu'un visiteur anonyme voie une
-- vitrine sans jamais lire `recette_familles` ou `articles` directement.
comment on view public.vitrine_catalogue is
  'Catalogue public des vitrines publiées. Aucune colonne de coût. Lecture anon admise.';

revoke all on public.vitrine_catalogue from public, anon, authenticated;
grant select on public.vitrine_catalogue to anon, authenticated;

-- ------------------------------------------------ vérification
--   -- toutes les familles ont une clé
--   select count(*) from public.recette_familles where cle_nom is null;   -- 0
--   -- aucune vitrine publiée par accident
--   select count(*) from public.recette_familles where visible_vitrine;   -- 0
--   -- anon ne voit aucune table interne
--   begin; set local role anon;
--     select count(*) from public.clients;       -- 0
--     select count(*) from public.recette_familles; -- 0
--   rollback;

-- ===== 27-commandes-vitrine.sql =====
-- =====================================================================
-- Migration 27 — Commandes de vitrine : dépôt public et traitement vendeur
--
-- Deux RPC, et deux seulement :
--
--   1. `patisgest_demander_commande`  — appelée par un visiteur ANONYME
--      depuis une vitrine publiée. Elle est la SEULE fonction exécutable
--      par `anon` dans tout le schéma (voir tests/securite.test.mjs, qui
--      exige une liste blanche explicite).
--
--   2. `patisgest_traiter_demande`    — appelée par le personnel, pour
--      accepter (→ devis) ou refuser (→ annule) une demande.
--
-- Pourquoi une RPC et pas un `insert` direct : `anon` n'a aucun droit
-- d'écriture sur `cakes` (migration 28), et il ne doit jamais en avoir.
-- La fonction décide elle-même du `client_id` (jamais fourni par le
-- visiteur), du numéro, du statut et du prix. Un visiteur ne peut donc
-- ni choisir son établissement, ni fixer un prix, ni marquer une
-- commande comme payée.
--
-- Idempotent : rejouable.
-- =====================================================================

-- ============================================================= 1. dépôt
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
as $$
declare
  v_site record;
  v_client uuid;
  v_famille text;
  v_cle text;
  v_numero text;
  v_id uuid;
  v_existant record;
  v_flux int;
begin
  -- ---- 1. le site visé : publié, et désigné par son sous-domaine.
  -- Un site « brouillon » ou « aucune » est traité exactement comme un
  -- site inexistant : pas de fuite d'existence.
  select s.id, s.client_id, s.nom
    into v_site
    from public.sites s
   where lower(s.subdomain) = lower(trim(coalesce(p_sous_domaine, '')))
     and s.publication = 'publiee'
   limit 1;
  if v_site.id is null then
    raise exception 'Vitrine introuvable ou non publiée.';
  end if;
  v_client := v_site.client_id;

  -- ---- 2. la recette : elle doit être réellement publiée sur CETTE
  -- vitrine. Sans ce contrôle, un visiteur pourrait commander une recette
  -- masquée en devinant sa clé.
  v_cle := public.patisgest_cle_nom(p_cle_recette);
  if v_cle is null then
    raise exception 'Recette invalide.';
  end if;
  select v.nom into v_famille
    from public.vitrine_catalogue v
   where v.client_id = v_client
     and v.subdomain = v_site.subdomain
     and v.cle_nom = v_cle
   limit 1;
  if v_famille is null then
    raise exception 'Cette recette n''est pas proposée par cette vitrine.';
  end if;

  -- ---- 3. validations de saisie (mêmes bornes que `creer_cake`).
  if p_client_nom is null or length(trim(p_client_nom)) < 2
     or length(trim(p_client_nom)) > 100 then
    raise exception 'Votre nom est requis (2 à 100 caractères).';
  end if;
  if p_telephone is null or length(regexp_replace(p_telephone, '[^0-9]', '', 'g')) < 6
     or length(p_telephone) > 40 then
    raise exception 'Un numéro de téléphone joignable est requis.';
  end if;
  if p_date_event is null or p_date_event < current_date then
    raise exception 'La date souhaitée doit être aujourd''hui ou plus tard.';
  end if;
  if p_date_event > current_date + 365 then
    raise exception 'Les commandes se prennent au plus un an à l''avance.';
  end if;
  if p_nb_parts is null or p_nb_parts < 1 or p_nb_parts > 10000 then
    raise exception 'Nombre de parts invalide (1 à 10000).';
  end if;
  if p_note is not null and length(p_note) > 500 then
    raise exception 'Précisions trop longues (500 caractères maximum).';
  end if;

  -- ---- 4. idempotence : rejouer le même envoi renvoie la même demande.
  -- La clé est tirée par le navigateur et unique par établissement
  -- (index `cakes_cle_vitrine_unique`, migration 26). Un double clic,
  -- un retour arrière ou un réseau instable ne crée pas de doublon.
  v_cle := nullif(trim(coalesce(p_cle_navigateur, '')), '');
  if v_cle is null or length(v_cle) < 8 or length(v_cle) > 64 then
    raise exception 'Référence de demande invalide.';
  end if;

  select k.id, k.numero into v_existant
    from public.cakes k
   where k.client_id = v_client
     and k.cle_vitrine = v_cle
   limit 1;
  if v_existant.id is not null then
    return jsonb_build_object(
      'id', v_existant.id,
      'numero', v_existant.numero,
      'deja_enregistree', true);
  end if;

  -- ---- 5. garde-fou anti-flood, sans stocker d'IP (donnée personnelle
  -- qu'on n'a aucune raison de conserver). 30 demandes par heure et par
  -- établissement : au-delà, c'est un robot, pas une pâtisserie.
  select count(*) into v_flux
    from public.cakes k
   where k.client_id = v_client
     and k.origine = 'vitrine'
     and k.created_at > now() - interval '1 hour';
  if v_flux >= 30 then
    raise exception 'Trop de demandes en peu de temps. Merci de réessayer plus tard ou d''appeler la boutique.';
  end if;

  -- ---- 6. écriture. Le prix n'est PAS fixé par le visiteur : la demande
  -- part à 0 et c'est la boutique qui chiffre en l'acceptant.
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
  returning id into v_id;

  return jsonb_build_object('id', v_id, 'numero', v_numero, 'deja_enregistree', false);
end;
$$;

-- Seule fonction du schéma ouverte à `anon` : `tests/securite.test.mjs`
-- contient une liste blanche nominative et échouera sur toute autre.
revoke all on function public.patisgest_demander_commande(text, text, text, text, date, integer, text, text)
  from public, anon, authenticated;
grant execute on function public.patisgest_demander_commande(text, text, text, text, date, integer, text, text)
  to anon, authenticated;

-- ========================================================= 2. traitement
create or replace function public.patisgest_traiter_demande(
  p_id uuid,
  p_decision text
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
  v_cake record;
  v_statut text;
begin
  if v_auth is null then
    raise exception 'Non authentifié.';
  end if;

  select u.client_id, u.role::text into v_client, v_role
    from public.utilisateurs u
   where u.auth_user_id = v_auth
   limit 1;
  if v_client is null then
    raise exception 'Compte introuvable.';
  end if;

  -- Les vendeurs traitent les demandes : c'est explicitement leur rôle.
  if v_role not in ('proprietaire', 'labo', 'vendeur') then
    raise exception 'Rôle non autorisé.';
  end if;
  if p_decision not in ('accepter', 'refuser') then
    raise exception 'Décision invalide (accepter ou refuser).';
  end if;

  select k.* into v_cake
    from public.cakes k
   where k.id = p_id
   for update;
  if not found then
    raise exception 'Demande introuvable.';
  end if;
  if v_cake.client_id <> v_client then
    raise exception 'Demande hors périmètre.';
  end if;
  if v_cake.statut <> 'demande' then
    raise exception 'Cette demande a déjà été traitée (statut : %).', v_cake.statut;
  end if;

  -- Accepter ne veut pas dire vendre : la demande devient un DEVIS, que
  -- le personnel chiffre ensuite. Aucun prix n'est inventé ici.
  if p_decision = 'accepter' then
    v_statut := 'devis';
  else
    v_statut := 'annule';
  end if;

  update public.cakes k
     set statut = v_statut,
         statut_note = case
           when p_decision = 'accepter' then 'Demande de vitrine acceptée — à chiffrer.'
           else 'Demande de vitrine refusée.'
         end
   where k.id = p_id;

  return jsonb_build_object('id', p_id, 'statut', v_statut);
end;
$$;

revoke all on function public.patisgest_traiter_demande(uuid, text) from public, anon;
grant execute on function public.patisgest_traiter_demande(uuid, text) to authenticated;

-- ------------------------------------------------ vérification
--   -- anon ne peut exécuter qu'une fonction
--   select p.proname
--     from pg_proc p join pg_namespace n on n.oid = p.pronamespace
--    where n.nspname = 'public'
--      and has_function_privilege('anon', p.oid, 'execute');   -- 1 ligne

-- ===== 28-fermeture-anon.sql =====
-- =====================================================================
-- Migration 28 — Fermeture des droits `anon` sur les tables internes
--
-- Constat mesuré sur la base pilote (2026-11-19) :
--
--   select grantee, privilege_type
--     from information_schema.role_table_grants
--    where table_schema = 'public' and table_name = 'cakes' and grantee = 'anon';
--   → INSERT, SELECT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER
--
-- Autrement dit : `anon` (la clé publique, embarquée dans le navigateur)
-- possédait les droits DML complets sur `cakes`, `articles`, `sites`,
-- `recette_familles`, `recette_versions`… Aujourd'hui rien ne fuit, parce
-- que la RLS est active partout et qu'aucune policy ne vise `anon` ou
-- `public` : mesuré, `anon` lit 0 ligne. Mais c'est une protection par un
-- seul verrou. Une policy ajoutée par distraction (`to public`, `to anon`,
-- ou un oubli de `to authenticated`) ouvrirait immédiatement la table.
--
-- La vitrine est le premier écran qui rend la clé `anon` réellement utile
-- et donc réellement attractive : on ajoute le second verrou AVANT.
--
-- Portée : `anon` perd tout droit sur les tables internes. Il conserve :
--   * `select` sur `public.vitrine_catalogue` (la vue publique, 26) ;
--   * `execute` sur `public.patisgest_demander_commande` (27).
-- `authenticated` et `service_role` ne changent pas.
--
-- Idempotent : rejouable.
-- =====================================================================

-- On boucle sur les tables du schéma public pour ne pas dépendre d'une
-- liste écrite à la main qui se périmerait à la prochaine table créée.
-- Les vues sont incluses séparément : `anon` doit les perdre aussi, sauf
-- `vitrine_catalogue` regrantée explicitement en fin de migration.
do $$
declare
  r record;
begin
  for r in
    select c.relname, c.relkind
      from pg_class c
      join pg_namespace n on n.oid = c.relnamespace
     where n.nspname = 'public'
       and c.relkind in ('r', 'p', 'v', 'm')
       and c.relname <> 'vitrine_catalogue'
  loop
    execute format('revoke all on public.%I from anon', r.relname);
  end loop;
end $$;

-- Les séquences aussi (reconstruites par défaut après un `pg_restore`).
do $$
declare
  r record;
begin
  for r in
    select c.relname
      from pg_class c
      join pg_namespace n on n.oid = c.relnamespace
     where n.nspname = 'public' and c.relkind = 'S'
  loop
    execute format('revoke all on sequence public.%I from anon', r.relname);
  end loop;
end $$;

-- Les fonctions : `anon` ne garde que la RPC de dépôt de commande et les
-- fonctions d'aide non sensibles déjà accordées à `authenticated`.
-- On révoque tout, puis on regrante le strict nécessaire pour que l'état
-- soit identique après n'importe quel `pg_restore`.
do $$
declare
  r record;
begin
  for r in
    select p.oid::regprocedure as sig, p.proname
      from pg_proc p
      join pg_namespace n on n.oid = p.pronamespace
     where n.nspname = 'public'
       and p.proname <> 'patisgest_demander_commande'
  loop
    execute format('revoke all on function %s from anon', r.sig);
  end loop;
end $$;

-- La vue publique reste lisible par un visiteur non connecté.
grant select on public.vitrine_catalogue to anon;

-- ------------------------------------------------ vérification
--   -- 0 table interne lisible par anon
--   begin; set local role anon;
--     select count(*) from public.clients;          -- 0
--     select count(*) from public.cakes;            -- 0
--     select count(*) from public.vitrine_catalogue;-- N (dès qu'une vitrine est publiée)
--   rollback;
--
--   -- exactement une fonction exécutable par anon
--   select p.proname
--     from pg_proc p join pg_namespace n on n.oid = p.pronamespace
--    where n.nspname = 'public' and has_function_privilege('anon', p.oid, 'execute');

-- ===== 29-fermeture-public-fonctions.sql =====
-- =====================================================================
-- Migration 29 — Fermeture des fonctions via PUBLIC
--
-- Constat mesuré APRÈS la migration 28 (2026-11-19) :
--
--   select p.proname from pg_proc p …
--    where has_function_privilege('anon', p.oid, 'execute');
--   → patisgest_cle_nom, patisgest_maj_cle_nom,
--     patisgest_mon_client, patisgest_mon_role, patisgest_demander_commande
--
-- La migration 28 révoquait sur `anon`, mais PostgreSQL accorde EXECUTE à
-- **PUBLIC** par défaut sur toute fonction créée, et `anon` hérite de
-- PUBLIC. Révoquer sur `anon` seul ne retire donc rien : il faut révoquer
-- sur PUBLIC. C'est le même piège que celui corrigé en migration 17 pour
-- `rls_auto_enable()`.
--
-- Après cette migration, une seule fonction reste joignable par `anon` :
-- `patisgest_demander_commande`, la RPC publique de la vitrine (migration
-- 27), qui ne prend aucun `client_id` et ne fixe aucun prix.
--
-- Les trois fonctions d'aide doivent rester exécutables par
-- `authenticated` : les policies RLS les appellent (`patisgest_mon_client`,
-- `patisgest_mon_role`) et le trigger `cle_nom` appelle la troisième.
-- Elles ne sont PAS SECURITY DEFINER : les exécuter ne donne aucun accès.
--
-- Idempotent : rejouable.
-- =====================================================================

do $$
declare
  r record;
begin
  for r in
    select p.oid::regprocedure as sig
      from pg_proc p
      join pg_namespace n on n.oid = p.pronamespace
     where n.nspname = 'public'
       and p.proname <> 'patisgest_demander_commande'
  loop
    execute format('revoke all on function %s from public', r.sig);
  end loop;
end $$;

-- Redonner explicitement l'exécution au personnel connecté : les policies
-- et le trigger en dépendent, un `revoke from public` les couperait aussi.
revoke all on function public.patisgest_cle_nom(text) from public, anon;
grant execute on function public.patisgest_cle_nom(text) to authenticated, service_role;

revoke all on function public.patisgest_maj_cle_nom() from public, anon;
grant execute on function public.patisgest_maj_cle_nom() to authenticated, service_role;

revoke all on function public.patisgest_mon_client() from public, anon;
grant execute on function public.patisgest_mon_client() to authenticated, service_role;

revoke all on function public.patisgest_mon_role() from public, anon;
grant execute on function public.patisgest_mon_role() to authenticated, service_role;

-- ------------------------------------------------ vérification
--   -- exactement 1 fonction exécutable par anon
--   select count(*) as nb,
--          coalesce(string_agg(p.proname, ', '), 'aucune') as liste
--     from pg_proc p join pg_namespace n on n.oid = p.pronamespace
--    where n.nspname = 'public'
--      and has_function_privilege('anon', p.oid, 'execute');   -- 1 / patisgest_demander_commande
--
--   -- le personnel connecté garde ses RPC
--   select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
--    where n.nspname = 'public'
--      and has_function_privilege('authenticated', p.oid, 'execute');  -- 41

-- ===== 30-edition-vitrine-rpc.sql =====
-- =====================================================================
-- Migration 30 — Écriture de la vitrine par RPC (pas par `update` direct)
--
-- Constat mesuré sur la base pilote (2026-11-19) :
--
--   select relname, count(*) from pg_policy … where polcmd in ('w','a','d','*')
--   → recette_familles : 0 policy d'écriture
--   → cakes            : 0 policy d'écriture
--
-- C'est volontaire (tout passe par des RPC SECURITY DEFINER), mais cela a
-- une conséquence : un `supabase.from('recette_familles').update(...)`
-- renvoie **0 ligne sans erreur** — la RLS ne lève pas d'exception, elle
-- filtre. Le code aurait affiché « enregistré » sans rien avoir écrit.
-- Toute l'écriture de la vitrine passe donc par les RPC ci-dessous.
--
-- Idempotent : rejouable.
-- =====================================================================

-- `creer_famille` exige déjà l'unicité du code par établissement côté
-- application ; on la garantit aussi par index. La table pilote n'a
-- aucune contrainte d'unicité sur (client_id, code).
create unique index if not exists recette_familles_client_code_unique
  on public.recette_familles (client_id, code);

-- ---------------------------------------- fiche vitrine (photo, nom, ordre)
create or replace function public.patisgest_enregistrer_fiche_vitrine(
  p_famille_id uuid,
  p_visible boolean,
  p_nom_vitrine text,
  p_description text,
  p_photo text,
  p_ordre integer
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
begin
  if v_auth is null then raise exception 'Non authentifié.'; end if;
  select u.client_id, u.role::text into v_client, v_role
    from public.utilisateurs u where u.auth_user_id = v_auth limit 1;
  if v_client is null then raise exception 'Compte introuvable.'; end if;

  -- Fiche et photos : propriétaire et laboratoire. Le vendeur traite les
  -- commandes, il n'écrit pas le catalogue.
  if v_role not in ('proprietaire', 'labo') then
    raise exception 'Rôle non autorisé : la vitrine se modifie au labo ou à la direction.';
  end if;

  if not exists (
    select 1 from public.recette_familles f
     where f.id = p_famille_id and f.client_id = v_client
  ) then
    raise exception 'Recette introuvable dans cet établissement.';
  end if;

  if p_nom_vitrine is not null and length(p_nom_vitrine) > 80 then
    raise exception 'Nom de vitrine trop long (80 max).';
  end if;
  if p_description is not null and length(p_description) > 400 then
    raise exception 'Description trop longue (400 max).';
  end if;
  if p_photo is not null and length(p_photo) > 500 then
    raise exception 'Chemin de photo trop long (500 max).';
  end if;
  if p_ordre is null or p_ordre < 0 or p_ordre > 9999 then
    raise exception 'Ordre d''affichage invalide (0 à 9999).';
  end if;

  update public.recette_familles f
     set visible_vitrine = coalesce(p_visible, false),
         nom_vitrine = nullif(trim(coalesce(p_nom_vitrine, '')), ''),
         description_vitrine = nullif(trim(coalesce(p_description, '')), ''),
         -- `p_photo` à null conserve la photo existante : une mise à jour
         -- de l'ordre d'affichage n'efface pas la photo par accident.
         photo_vitrine = coalesce(nullif(trim(p_photo), ''), f.photo_vitrine),
         ordre_vitrine = p_ordre
   where f.id = p_famille_id;

  return jsonb_build_object('id', p_famille_id, 'visible', coalesce(p_visible, false));
end;
$$;

revoke all on function public.patisgest_enregistrer_fiche_vitrine(uuid, boolean, text, text, text, integer)
  from public, anon;
grant execute on function public.patisgest_enregistrer_fiche_vitrine(uuid, boolean, text, text, text, integer)
  to authenticated;

-- ---------------------------------------------- retirer / supprimer
-- « Seul le propriétaire peut ajouter ou supprimer des recettes. »
-- Retirer de la vitrine = dépublier (réversible, labo autorisé).
-- SUPPRIMER la recette = propriétaire seul.
create or replace function public.patisgest_supprimer_recette(
  p_famille_id uuid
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
  v_nom text;
  v_versions int;
begin
  if v_auth is null then raise exception 'Non authentifié.'; end if;
  select u.client_id, u.role::text into v_client, v_role
    from public.utilisateurs u where u.auth_user_id = v_auth limit 1;
  if v_client is null then raise exception 'Compte introuvable.'; end if;
  if v_role <> 'proprietaire' then
    raise exception 'Seul le propriétaire peut supprimer une recette.';
  end if;

  select f.nom into v_nom from public.recette_familles f
   where f.id = p_famille_id and f.client_id = v_client;
  if v_nom is null then
    raise exception 'Recette introuvable dans cet établissement.';
  end if;

  -- Une recette qui porte des versions est le support de la traçabilité
  -- des lots (RG-15, rappel). On la dépublie, on ne la supprime pas.
  select count(*) into v_versions from public.recette_versions v
   where v.famille_id = p_famille_id;
  if v_versions > 0 then
    raise exception 'Cette recette a des versions : dépubliez-la de la vitrine au lieu de la supprimer.';
  end if;

  delete from public.recette_familles f where f.id = p_famille_id;
  return jsonb_build_object('id', p_famille_id, 'supprimee', true, 'nom', v_nom);
end;
$$;

revoke all on function public.patisgest_supprimer_recette(uuid) from public, anon;
grant execute on function public.patisgest_supprimer_recette(uuid) to authenticated;

-- ------------------------------------------------ vérification
--   -- aucune écriture directe possible : 0 policy d'écriture
--   select c.relname,
--          (select count(*) from pg_policy p
--            where p.polrelid = c.oid and p.polcmd in ('w','a','d','*'))
--     from pg_class c join pg_namespace n on n.oid = c.relnamespace
--    where n.nspname = 'public' and c.relname in ('recette_familles', 'cakes');

-- ===== 31-publication-vitrine.sql =====
-- =====================================================================
-- Migration 31 — Publication d'une vitrine (propriétaire seul)
--
-- Pourquoi une RPC alors que `sites` a déjà des policies d'écriture :
-- `sites_update_staff` autorise propriétaire **et labo**. Or publier une
-- vitrine engage l'établissement (nom, prix, adresse publique) : la règle
-- métier dit « propriétaire ». Un `update` direct depuis l'interface
-- laisserait donc le laboratoire publier, ce qui n'est pas voulu.
--
-- Cette fonction fait aussi les contrôles que la RPC de réservation ne
-- peut pas faire seule :
--   • publier sans adresse est impossible (contrainte `sites_publiee_a_une_adresse`) ;
--   • publier une vitrine sans AUCUNE recette visible donnerait une page
--     vide au visiteur — on refuse avec un message actionnable.
--
-- Idempotent : rejouable.
-- =====================================================================

create or replace function public.patisgest_publier_vitrine(
  p_site_id uuid,
  p_publication text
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
  v_site record;
  v_visibles int;
begin
  if v_auth is null then raise exception 'Non authentifié.'; end if;

  select u.client_id, u.role::text into v_client, v_role
    from public.utilisateurs u where u.auth_user_id = v_auth limit 1;
  if v_client is null then raise exception 'Compte introuvable.'; end if;

  -- Publier engage l'établissement : propriétaire seul.
  if v_role <> 'proprietaire' then
    raise exception 'Seul le propriétaire peut publier ou dépublier une vitrine.';
  end if;

  if p_publication not in ('aucune', 'brouillon', 'publiee') then
    raise exception 'État de publication invalide.';
  end if;

  select s.* into v_site from public.sites s
   where s.id = p_site_id and s.client_id = v_client
   for update;
  if not found then
    raise exception 'Site introuvable dans cet établissement.';
  end if;

  if p_publication = 'publiee' then
    if coalesce(trim(v_site.subdomain), '') = '' and coalesce(trim(v_site.custom_domain), '') = '' then
      raise exception 'Réservez d''abord une adresse (sous-domaine) pour cette boutique.';
    end if;

    select count(*) into v_visibles
      from public.recette_familles f
     where f.client_id = v_client and f.visible_vitrine;
    if v_visibles = 0 then
      raise exception 'Publiez au moins une recette sur la vitrine avant de la mettre en ligne.';
    end if;
  end if;

  update public.sites s
     set publication = p_publication,
         vitrine_publiee_le = case
           when p_publication = 'publiee' then coalesce(s.vitrine_publiee_le, now())
           else s.vitrine_publiee_le
         end
   where s.id = p_site_id;

  return jsonb_build_object(
    'site_id', p_site_id,
    'publication', p_publication,
    'recettes_visibles', v_visibles);
end;
$$;

revoke all on function public.patisgest_publier_vitrine(uuid, text) from public, anon;
grant execute on function public.patisgest_publier_vitrine(uuid, text) to authenticated;

-- ------------------------------------------------ vérification
--   -- le laboratoire doit être refusé
--   begin;
--     set local request.jwt.claims = '{"sub":"…302","role":"authenticated"}';
--     set local role authenticated;
--     select public.patisgest_publier_vitrine('<site>', 'publiee');  -- erreur attendue
--   rollback;

-- ===== 32-garde-prix-vitrine-rattrapage.sql =====
-- =====================================================================
-- 32 — Rattrapage Phase 1 de la revue : F-01 et F-18.
--
-- Pourquoi une migration et pas une édition de 21 / 27 : ces fichiers sont
-- déjà appliqués au pilote et leur empreinte est figée (repetition.json,
-- fixtures pilote). On corrige donc le corps INSTALLÉ, avec des gardes
-- strictes : si le corps n'est pas exactement celui attendu, la migration
-- s'arrête au lieu de deviner.
--
-- F-01 : une vente ne peut pas décrémenter le stock à un prix nul. Le
--        contrôle est dans vendre_panier (vendre_article en est un wrapper).
-- F-18 : patisgest_demander_commande lit v_site.subdomain ; la sélection
--        initiale ne charge que s.nom => « record "v_site" has no field
--        "subdomain" » pour tout visiteur. On sélectionne subdomain.
--
-- Compatible avec le brouillon 127 : si subdomain est déjà sélectionné,
-- 127 ne fait rien.
-- =====================================================================

do $migration$
declare
  definition text;
  corrigee text;
  n integer;
begin
  -- ---- F-01 : vendre_panier refuse un prix de vente nul ----------------
  select pg_get_functiondef(p.oid) into definition
    from pg_proc p join pg_namespace ns on ns.oid = p.pronamespace
   where ns.nspname = 'public'
     and p.oid = to_regprocedure('public.vendre_panier(uuid,jsonb,text,text)');
  if definition is null then
    raise exception 'RPC vendre_panier absente : appliquer 21 avant 32.';
  end if;

  n := (length(definition) - length(replace(definition,
         'if v_art.pv_ht is null or v_art.pv_ht < 0 or',
         ''))) / length('if v_art.pv_ht is null or v_art.pv_ht < 0 or');
  if n = 0 then
    if position('if v_art.pv_ht is null or v_art.pv_ht <= 0 or' in definition) > 0 then
      null; -- déjà corrigée
    else
      raise exception 'Corps de vendre_panier inattendu : réconciliation manuelle requise.';
    end if;
  elsif n = 1 then
    corrigee := replace(definition,
      'if v_art.pv_ht is null or v_art.pv_ht < 0 or',
      'if v_art.pv_ht is null or v_art.pv_ht <= 0 or');
    execute corrigee;
  else
    raise exception 'Garde de prix ambiguë dans vendre_panier : audit manuel requis.';
  end if;

  -- ---- F-18 : patisgest_demander_commande lit subdomain -----------------
  if to_regprocedure('public.patisgest_demander_commande(text,text,text,text,date,integer,text,text)') is not null then
    select pg_get_functiondef('public.patisgest_demander_commande(text,text,text,text,date,integer,text,text)'::regprocedure)
      into definition;
    if position('select s.id, s.client_id, s.nom' in definition) > 0 then
      n := (length(definition) - length(replace(definition,
             'select s.id, s.client_id, s.nom', ''))) / length('select s.id, s.client_id, s.nom');
      if n <> 1 then
        raise exception 'Sélection vitrine ambiguë : audit manuel requis.';
      end if;
      corrigee := replace(definition,
        'select s.id, s.client_id, s.nom',
        'select s.id, s.client_id, s.subdomain');
      execute corrigee;
    elsif position('select s.id, s.client_id, s.subdomain' in definition) = 0 then
      raise exception 'Définition vitrine inattendue : audit manuel requis.';
    end if;
  end if;
end
$migration$;

-- ===== 33-restauration-sans-perte.sql =====
-- =====================================================================
-- 33 — Restauration sans perte silencieuse (revue F-02, F-05).
--
-- Avant : chaque table était insérée en un seul ordre ; un seul doublon
-- (unique_violation) faisait sauter TOUTE la table, lignes valides comprises,
-- tout en annonçant un succès. Aucun contrôle de version côté SQL.
--
-- Après :
--  - insertion par `on conflict do nothing` : une ligne déjà présente n'annule
--    plus les autres ; le nombre de lignes réellement insérées et ignorées est
--    rapporté table par table (`insere` / `ignore` = nb de lignes, plus table);
--  - les erreurs réelles (clé étrangère, not-null, check) remontent toujours :
--    la transaction échoue en bloc, rien n'est partiellement restauré ;
--  - version de format contrôlée (1), comme validerSauvegarde côté application.
--
-- Architecture (migration 23) : la logique vit dans patisgest_restaurer_sauvegarde_interne ;
-- restaurer_sauvegarde est une enveloppe qui exige les modules actifs puis l'appelle.
-- Cette migration redéfinit SEULEMENT l'interne : l'enveloppe, donc le contrôle des
-- modules, reste intacte.
--
-- Le contrôle inter-établissements des clés étrangères (rapport externe B-002)
-- n'est PAS traité ici : il demande des clés composites, traitées à part.
-- =====================================================================

create or replace function public.patisgest_restaurer_sauvegarde_interne(p_dump jsonb)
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
    'non_conformites','taches_planning'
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

  foreach v_tbl in array v_ordre loop
    select t->'lignes' into v_lignes
      from jsonb_array_elements(p_dump->'tables') t
     where t->>'table' = v_tbl;
    if v_lignes is null or jsonb_typeof(v_lignes) <> 'array' or jsonb_array_length(v_lignes) = 0 then
      continue;
    end if;

    if exists (
      select 1 from jsonb_array_elements(v_lignes) l
       where l ? 'client_id' and l->>'client_id' is distinct from v_client::text
    ) then
      raise exception 'Ligne etrangere detectee dans la table % : restauration refusee.', v_tbl;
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
$fn$;

-- Droits inchangés : l'interne n'est appelable que par l'enveloppe (définie en 23).
revoke all on function public.patisgest_restaurer_sauvegarde_interne(jsonb) from public, anon, authenticated;

-- ===== 34-cout-of-partiel.sql =====
-- =====================================================================
-- 34 — Coût des OF partiellement produits (revue F-20, rapport externe B-004).
--
-- Bug : terminer_of calcule le coût unitaire avec `v_known / p_qte`, où p_qte
-- est la quantité du lot partiel. Or les consommations (v_known) sont
-- enregistrées UNE fois, au lancement, pour toute la quantité prévue. Chaque
-- lot partiel réimpute donc la totalité : 1 000 DA de matières, lots 50 + 50
-- => 2 000 DA comptés au lieu de 1 000.
--
-- Correction : diviser par la quantité PRÉVUE de l'OF, la même pour tous les lots.
--
-- Portée : seules les NOUVELLES clôtures de lots sont corrigées. Les coûts
-- déjà enregistrés ne sont pas modifiés ; leur revue est une décision séparée.
-- Garde stricte : la migration refuse de s'appliquer si le corps installé n'est
-- pas exactement celui attendu (une seule occurrence de la formule).
-- =====================================================================

do $migration$
declare
  definition text;
  corrigee   text;
  n          integer;
  ancien     constant text := 'v_known / p_qte + v_overhead_unit';
  nouveau    constant text := 'v_known / nullif(v_of.qte_prevue, 0) + v_overhead_unit';
begin
  select pg_get_functiondef(p.oid) into definition
    from pg_proc p join pg_namespace ns on ns.oid = p.pronamespace
   where ns.nspname = 'public'
     and p.oid = to_regprocedure('public.terminer_of(uuid,numeric,text,date)');
  if definition is null then
    raise exception 'RPC terminer_of absente : appliquer 07 avant 34.';
  end if;

  n := (length(definition) - length(replace(definition, ancien, ''))) / length(ancien);
  if n = 1 then
    corrigee := replace(definition, ancien, nouveau);
    execute corrigee;
  elsif n = 0 and position(nouveau in definition) > 0 then
    null; -- déjà corrigée : migration rejouable sans effet
  else
    raise exception 'Formule de coût de terminer_of inattendue (occurrences : %) : audit manuel requis.', n;
  end if;
end
$migration$;

-- ===== 35-version-schema-app.sql =====
-- =====================================================================
-- 35 — Version de schéma vérifiée par l'application (revue F-19).
--
-- Problème : l'application lit des vues et des colonnes qui peuvent être
-- absentes d'une base déployée à une autre version. Sans marqueur, l'erreur
-- remonte en « relation does not exist » au milieu d'un écran.
--
-- Correction : une table à une seule ligne donne la version du schéma.
-- L'application la lit au chargement de l'espace et refuse de fonctionner si
-- elle est absente ou inférieure à la version qu'elle attend (src/lib/schema-version.ts).
--
-- Rejouable : création idempotente, la version n'est jamais abaissée.
-- Lecture réservée aux utilisateurs authentifiés ; aucune écriture côté client.
-- =====================================================================

create table if not exists public.app_schema_version (
  id          smallint primary key default 1 check (id = 1),
  version     integer not null check (version > 0),
  applique_le timestamptz not null default now()
);

insert into public.app_schema_version (id, version)
values (1, 35)
on conflict (id) do update
  set version = excluded.version,
      applique_le = now()
  where public.app_schema_version.version < excluded.version;

alter table public.app_schema_version enable row level security;

revoke all on public.app_schema_version from public, anon, authenticated;
grant select on public.app_schema_version to authenticated;

-- Création conditionnelle de la politique de lecture (sans DROP : rejouable).
do $$
begin
  if not exists (
    select 1 from pg_policies
     where schemaname = 'public'
       and tablename = 'app_schema_version'
       and policyname = 'app_schema_version_lecture'
  ) then
    create policy app_schema_version_lecture on public.app_schema_version
      for select to authenticated using (true);
  end if;
end $$;

-- ===== 36-dates-algiers.sql =====
-- =====================================================================
-- 36 — Dates métier à Oran (revue F-04, partie SQL).
--
-- Problème : `current_date` suit le fuseau de la session, en UTC côté Supabase.
-- Entre 23 h et minuit à Oran (UTC+1), une vente, un mouvement ou une réception
-- reçoivent la date du lendemain… ou de la veille selon l'heure : la journée
-- comptable est décalée.
--
-- Correction : toutes les occurrences `current_date` des fonctions publiques et
-- les valeurs par défaut de colonnes sont remplacées par la date du fuseau
-- Africa/Algiers. Réécriture par la définition installée (pg_get_functiondef),
-- avec gardes : toute forme inattendue fait échouer la migration entière.
--
-- Limite connue : les VUES publiques contenant `current_date` font échouer la
-- migration (non réécrites ici) ; à auditer avant de relancer.
-- Rejouable : sans occurrence restante, la migration ne change rien.
-- =====================================================================

do $migration$
declare
  r        record;
  remplacement constant text := '(now() at time zone ''Africa/Algiers'')::date';
  n_defauts integer := 0;
  n_fonctions integer := 0;
begin
  if exists (
    select 1 from pg_views v
     where v.schemaname = 'public'
       and pg_get_viewdef(format('%I.%I', v.schemaname, v.viewname)::regclass) ~* '\mcurrent_date\M'
  ) then
    raise exception 'Vue publique contenant current_date : audit manuel requis avant 36.';
  end if;

  for r in
    select c.relname, a.attname, pg_get_expr(d.adbin, d.adrelid) as expr
      from pg_attrdef d
      join pg_attribute a on a.attrelid = d.adrelid and a.attnum = d.adnum
      join pg_class c on c.oid = d.adrelid
      join pg_namespace ns on ns.oid = c.relnamespace
     where ns.nspname = 'public'
       and pg_get_expr(d.adbin, d.adrelid) ~* '\mcurrent_date\M'
  loop
    if lower(trim(r.expr)) <> 'current_date' then
      raise exception 'Défaut inattendu sur %.% : % — audit manuel requis.', r.relname, r.attname, r.expr;
    end if;
    execute format('alter table public.%I alter column %I set default %s', r.relname, r.attname, remplacement);
    n_defauts := n_defauts + 1;
  end loop;

  for r in
    select pg_get_functiondef(p.oid) as def
      from pg_proc p
      join pg_namespace ns on ns.oid = p.pronamespace
     where ns.nspname = 'public'
       and p.prokind in ('f', 'p')  -- pg_get_functiondef refuse les agrégats
       and pg_get_functiondef(p.oid) ~* '\mcurrent_date\M'
  loop
    execute regexp_replace(r.def, '\mcurrent_date\M', remplacement, 'gi');
    n_fonctions := n_fonctions + 1;
  end loop;

  if exists (
    select 1 from pg_proc p join pg_namespace ns on ns.oid = p.pronamespace
     where ns.nspname = 'public' and p.prokind in ('f', 'p') and pg_get_functiondef(p.oid) ~* '\mcurrent_date\M'
  ) then
    raise exception 'current_date subsiste dans une fonction publique après 36.';
  end if;

  raise notice '36 : % défaut(s) et % fonction(s) réécrites', n_defauts, n_fonctions;
end
$migration$;

do $version$
begin
  if to_regclass('public.app_schema_version') is null then
    raise exception 'Table app_schema_version absente : appliquer 35 avant 36.';
  end if;
end
$version$;

insert into public.app_schema_version (id, version)
values (1, 36)
on conflict (id) do update
  set version = excluded.version,
      applique_le = now()
  where public.app_schema_version.version < excluded.version;

-- ===== 37-transfert-client-ref.sql =====
-- =====================================================================
-- 37 — Transfert idempotent (revue B-007 : client_ref sur les transferts).
--
-- Problème : un double clic, une resoumission ou un rejeu hors ligne
-- relancent transferer_article et déplacent deux fois le même stock.
-- Les ordres de fabrication sont déjà protégés (migration 16, client_ref).
--
-- Correction (sans modifier transferer_article, déjà appliquée) :
--   * transferts.client_ref, unique par client quand il est renseigné ;
--   * transferer_article_ref : même référence = rejeu, renvoie le transfert
--     existant sans rien déplacer ; même référence pour une autre demande =
--     refus explicite ; verrou consultatif pour que deux appels simultanés
--     ne déplacent pas deux fois. Tout se fait dans une seule transaction.
--
-- L'application ne l'appelle pas encore : elle reste sur transferer_article
-- tant que cette migration n'est pas appliquée au pilote. La version de schéma
-- est enregistrée à 37 (jamais abaissée) ; la requise côté app passera à 37
-- lorsque l'appel sera branché.
--
-- Rejouable. Gardes strictes : échoue si les prérequis sont absents.
-- =====================================================================

do $$
begin
  if not exists (select 1 from information_schema.tables where table_schema = 'public' and table_name = 'transferts') then
    raise exception 'Migration 37 : table transferts absente (migration 08 requise).';
  end if;
  if not exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
                  where n.nspname = 'public' and p.proname = 'transferer_article') then
    raise exception 'Migration 37 : transferer_article absente (migrations 08 et 21 requises).';
  end if;
  if not exists (select 1 from information_schema.tables where table_schema = 'public' and table_name = 'app_schema_version') then
    raise exception 'Migration 37 : table app_schema_version absente (migration 35 requise).';
  end if;
end $$;

alter table public.transferts add column if not exists client_ref text;

alter table public.transferts drop constraint if exists transferts_client_ref_longueur;
alter table public.transferts add constraint transferts_client_ref_longueur
  check (client_ref is null or length(client_ref) between 1 and 64);

create unique index if not exists transferts_client_ref_uniq
  on public.transferts (client_id, client_ref) where client_ref is not null;

create or replace function public.transferer_article_ref(
  p_article_id uuid,
  p_from_site_id uuid,
  p_to_site_id uuid,
  p_qte numeric,
  p_motif text,
  p_responsable text default null,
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
  v_cle text := nullif(trim(coalesce(p_client_ref, '')), '');
  v_existant record;
  v_qte_existante numeric;
  v_article_present boolean;
  v_resultat jsonb;
begin
  if v_auth is null then raise exception 'Non authentifie.'; end if;
  if v_cle is not null and length(v_cle) > 64 then
    raise exception 'Référence de transfert trop longue (64 caractères maximum).';
  end if;

  select u.client_id, u.role::text into v_client, v_role
    from public.utilisateurs u where u.auth_user_id = v_auth limit 1;
  if v_client is null then raise exception 'Compte introuvable.'; end if;
  if v_role not in ('proprietaire', 'labo') then
    raise exception 'Role non autorise a transférer.';
  end if;

  if v_cle is not null then
    -- Sérialise les appels de même référence : le second attend la fin du premier
    -- puis voit son transfert et le rejoue au lieu de déplacer le stock à nouveau.
    perform pg_advisory_xact_lock(hashtextextended(v_client::text || ':' || v_cle, 0));

    select t.id, t.ref, t.responsable, t.from_site_id, t.to_site_id, t.lignes
      into v_existant
      from public.transferts t
     where t.client_id = v_client and t.client_ref = v_cle;

    if found then
      select coalesce(sum((l->>'qty')::numeric), 0),
             coalesce(bool_or(l->>'articleId' = p_article_id::text), false)
        into v_qte_existante, v_article_present
        from jsonb_array_elements(v_existant.lignes) l;

      if v_existant.from_site_id is distinct from p_from_site_id
         or v_existant.to_site_id is distinct from p_to_site_id
         or not v_article_present
         or v_qte_existante is distinct from round(p_qte, 4) then
        raise exception 'Référence de transfert déjà utilisée pour un autre transfert.';
      end if;

      return jsonb_build_object(
        'transfert_id', v_existant.id,
        'ref', v_existant.ref,
        'responsable', v_existant.responsable,
        'lots', jsonb_array_length(v_existant.lignes),
        'qte', p_qte,
        'rejoue', true
      );
    end if;
  end if;

  -- Délègue au mouvement existant : même transaction, mêmes contrôles de stock et de DLC.
  v_resultat := public.transferer_article(
    p_article_id, p_from_site_id, p_to_site_id, p_qte, p_motif, p_responsable
  );

  if v_cle is not null then
    update public.transferts t set client_ref = v_cle
     where t.id = (v_resultat->>'transfert_id')::uuid;
  end if;

  return v_resultat || jsonb_build_object('rejoue', false);
end;
$$;

revoke all on function public.transferer_article_ref(uuid, uuid, uuid, numeric, text, text, text)
  from public, anon, authenticated;
grant execute on function public.transferer_article_ref(uuid, uuid, uuid, numeric, text, text, text)
  to authenticated, service_role;

-- Version de schéma : enregistrée à 37, jamais abaissée (même mécanisme que la 35).
insert into public.app_schema_version (id, version)
values (1, 37)
on conflict (id) do update
  set version = excluded.version,
      applique_le = now()
  where public.app_schema_version.version < excluded.version;

-- ===== 38-anti-abus-vitrine-source.sql =====
-- =====================================================================
-- 38 — Anti-abus vitrine par source (revue B-008).
--
-- Problème : 27 limite à 30 demandes par heure pour TOUT l'établissement.
-- Un seul robot bloque donc toutes les demandes légitimes.
--
-- Correction :
--   1. patisgest_verifier_source_vitrine(sous_domaine, source) : appelée par le
--      serveur avant la demande. `source` est un HMAC de l'IP calculé côté
--      serveur avec un secret ; la base ne voit jamais l'IP. Plafond : 10
--      demandes par heure et par source et par établissement. Les lignes sont
--      purgées au bout de 2 heures.
--   2. Le plafond global de 27 passe de 30 à 300 par heure : il ne sert plus
--      qu'à borner un afflux massif. Garde stricte : échec si le corps installé
--      diffère de celui attendu.
--
-- Limite connue : le plafond par source ne protège pas contre un botnet qui
-- change d'adresse. Cela relève de la limitation au bord (hébergeur), hors base.
--
-- Rejouable. Prérequis : 27 et 32 (patisgest_demander_commande installée).
-- =====================================================================

do $$
begin
  if to_regprocedure('public.patisgest_demander_commande(text,text,text,text,date,integer,text,text)') is null then
    raise exception 'Migration 38 : patisgest_demander_commande absente (migrations 27 et 32 requises).';
  end if;
  if not exists (select 1 from information_schema.tables where table_schema = 'public' and table_name = 'app_schema_version') then
    raise exception 'Migration 38 : table app_schema_version absente (migration 35 requise).';
  end if;
end $$;

create table if not exists public.vitrine_sources_recentes (
  client_id    uuid        not null references public.clients(id) on delete cascade,
  source_hash  text        not null check (source_hash ~ '^[0-9a-f]{32,128}$'),
  created_at   timestamptz not null default now()
);
create index if not exists vitrine_sources_recentes_idx
  on public.vitrine_sources_recentes (client_id, source_hash, created_at);

-- Données de contrôle : aucun accès direct, seulement via la fonction ci-dessous.
alter table public.vitrine_sources_recentes enable row level security;
revoke all on public.vitrine_sources_recentes from public, anon, authenticated;

create or replace function public.patisgest_verifier_source_vitrine(
  p_sous_domaine text,
  p_source text
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_client uuid;
  v_nb int;
begin
  if p_source is null or p_source !~ '^[0-9a-f]{32,128}$' then
    raise exception 'Référence de connexion invalide.';
  end if;

  select s.client_id into v_client
    from public.sites s
   where lower(s.subdomain) = lower(trim(coalesce(p_sous_domaine, '')))
     and s.publication = 'publiee'
   limit 1;
  if v_client is null then
    raise exception 'Vitrine introuvable ou non publiée.';
  end if;

  delete from public.vitrine_sources_recentes r
   where r.client_id = v_client and r.created_at < now() - interval '2 hours';

  insert into public.vitrine_sources_recentes (client_id, source_hash) values (v_client, p_source);

  select count(*) into v_nb
    from public.vitrine_sources_recentes r
   where r.client_id = v_client and r.source_hash = p_source
     and r.created_at > now() - interval '1 hour';
  if v_nb > 10 then
    raise exception 'Trop de demandes depuis votre connexion. Merci de réessayer plus tard ou d''appeler la boutique.';
  end if;
end;
$$;

revoke all on function public.patisgest_verifier_source_vitrine(text, text) from public;
grant execute on function public.patisgest_verifier_source_vitrine(text, text) to anon, authenticated, service_role;

-- Plafond global : 30 -> 300 (garde stricte, une seule occurrence attendue).
do $migration$
declare
  definition text;
  corrigee text;
  n integer;
  ancien constant text := 'if v_flux >= 30 then';
  nouveau constant text := 'if v_flux >= 300 then';
begin
  select pg_get_functiondef('public.patisgest_demander_commande(text,text,text,text,date,integer,text,text)'::regprocedure)
    into definition;
  n := (length(definition) - length(replace(definition, ancien, ''))) / length(ancien);
  if n = 1 then
    corrigee := replace(definition, ancien, nouveau);
    execute corrigee;
  elsif n = 0 and (position(nouveau in definition) > 0 or position('if v_flux >= v_max_flux then' in definition) > 0) then
    null; -- déjà relevé ou quota dynamique 74 : rejouable sans effet
  else
    raise exception 'Plafond global de patisgest_demander_commande inattendu (occurrences : %) : audit manuel requis.', n;
  end if;
end
$migration$;

insert into public.app_schema_version (id, version)
values (1, 38)
on conflict (id) do update
  set version = excluded.version,
      applique_le = now()
  where public.app_schema_version.version < excluded.version;

-- ===== 39-limites-tenant-restauration-sites-vitrine.sql =====
-- =====================================================================
-- 39 — garde-fous tenant pour la vue vitrine, les sites, l'offre et la restauration.
--
-- Additive only. Ne change aucune migration déjà appliquée. Cette migration
-- doit d'abord passer dans les fixtures PGlite et Supabase CLI jetables; elle
-- n'autorise pas son application automatique à un projet réel.
-- =====================================================================

-- D2: enlever la clé interne client_id de la projection anon. La routine de
-- commande retrouve désormais la famille par sous-domaine et clé publique.
do $migration$
declare
  v_definition text;
  v_corrected text;
  v_anchor text := 'where v.client_id = v_client';
  v_count integer;
begin
  if to_regclass('public.vitrine_catalogue') is null then
    raise exception 'Vue vitrine_catalogue absente : appliquer la série vitrine avant 39.';
  end if;

  -- La fonction publique doit déjà être réparée par la migration 32, mais le
  -- test de présence refuse explicitement toute autre variante.
  if to_regprocedure('public.patisgest_demander_commande(text,text,text,text,date,integer,text,text)') is null then
    raise exception 'RPC de commande vitrine absente : appliquer la migration 27 avant 39.';
  end if;
  select pg_get_functiondef('public.patisgest_demander_commande(text,text,text,text,date,integer,text,text)'::regprocedure)
    into v_definition;
  if position('select s.id, s.client_id, s.subdomain' in v_definition) = 0 then
    raise exception 'RPC vitrine inattendue : appliquer/réconcilier la migration 32 avant 39.';
  end if;
  v_count := (length(v_definition) - length(replace(v_definition, v_anchor, ''))) / length(v_anchor);
  if v_count = 1 then
    v_corrected := replace(v_definition, v_anchor, 'where v.subdomain = v_site.subdomain');
    execute v_corrected;
  elsif v_count = 0 and position('where v.subdomain = v_site.subdomain' in v_definition) > 0 then
    null; -- déjà corrigée
  else
    raise exception 'Filtre catalogue de la RPC vitrine inattendu/ambigu : réconciliation manuelle.';
  end if;

  -- DROP sans CASCADE : un dépendant inattendu fait échouer la migration au
  -- lieu de le supprimer silencieusement. L'ACL est restaurée explicitement.
  drop view public.vitrine_catalogue;
  execute $view$
    create view public.vitrine_catalogue
    with (security_invoker = false)
    as
    with premiere as (
      select distinct on (f.client_id, f.cle_nom)
             f.client_id,
             f.cle_nom,
             coalesce(nullif(trim(f.nom_vitrine), ''), f.nom) as nom,
             f.description_vitrine as description,
             f.photo_vitrine,
             f.ordre_vitrine,
             f.produit_id
        from public.recette_familles f
       where f.visible_vitrine
         and f.cle_nom is not null
       order by f.client_id, f.cle_nom, f.ordre_vitrine, f.nom, f.id
    )
    select p.cle_nom,
           p.nom,
           p.description,
           p.photo_vitrine,
           p.ordre_vitrine,
           c.nom as etablissement,
           s.nom as boutique,
           s.subdomain,
           s.custom_domain,
           nullif(a.pv_ht, 0) as prix_ht,
           a.tva,
           a.unite
      from premiere p
      join public.clients c on c.id = p.client_id
      join public.sites s on s.client_id = p.client_id
       and s.publication = 'publiee'
      left join public.articles a on a.id = p.produit_id
  $view$;
  comment on view public.vitrine_catalogue is
    'Catalogue public des vitrines publiées. Aucun coût ni identifiant interne de tenant.';
  revoke all on public.vitrine_catalogue from public, anon, authenticated;
  grant select on public.vitrine_catalogue to anon, authenticated;
end
$migration$;

-- D4: les colonnes sensibles ne sont modifiables qu'au travers des RPC
-- SECURITY DEFINER validées. L'écran d'administration n'écrit que nom/type/adresse.
revoke insert, update on public.sites from public, anon, authenticated;
grant insert (client_id, nom, type, adresse) on public.sites to authenticated;
grant update (nom, type, adresse) on public.sites to authenticated;

-- D9: l'offre est un état de facturation, pas une préférence du tenant.
--
-- Correction du 23/11/2026, après application réelle au pilote : la première
-- version révoquait UPDATE sur TOUTE la table `clients`. C'était trop large —
-- `actions-etablissement.ts` met à jour nom/adresse/téléphone/NIF/NIS/RC depuis
-- l'écran Paramètres, et c'est ce qui alimente les mentions légales des tickets
-- (NF-06). Révoquer en bloc cassait une fonctionnalité vendue pour protéger un
-- champ qui n'y tenait pas.
--
-- On révoque donc la table entière puis on re-accorde, **colonne par colonne**,
-- les seules colonnes que l'écran d'administration écrit réellement. `offre`
-- n'y est pas : c'est un état de facturation, il ne se change pas depuis
-- l'interface. Toute autre colonne future sera, par défaut, non modifiable —
-- le défaut sûr est de refuser, pas d'ouvrir.
revoke update on public.clients from public, anon, authenticated;
grant update (nom, adresse, telephone, nif, nis, rc) on public.clients to authenticated;

-- D7: valider toutes les FK mono-colonne entre tables restaurées qui portent
-- client_id, avant la première insertion. Les références peuvent cibler une
-- ligne déjà présente (même tenant) ou une ligne de ce même dump. Une ID déjà
-- détenue par un autre tenant est rejetée même si le dump contient une ligne
-- conflictuelle de même ID. La liste fermée est la même que celle de la routine
-- de restauration; noms SQL viennent uniquement du catalogue système.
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
       and child.relname = any (array[
         'sites','fournisseurs','articles','conversions','parametres_couts',
         'recette_familles','recette_versions','lots','mouvements','historique_prix',
         'bons_commande','ordres_fabrication','ventes','z_imports','clotures',
         'transferts','demandes_reassort','cakes','releve_temperatures','nettoyages',
         'non_conformites','taches_planning'
       ])
       and parent.relname = any (array[
         'sites','fournisseurs','articles','conversions','parametres_couts',
         'recette_familles','recette_versions','lots','mouvements','historique_prix',
         'bons_commande','ordres_fabrication','ventes','z_imports','clotures',
         'transferts','demandes_reassort','cakes','releve_temperatures','nettoyages',
         'non_conformites','taches_planning'
       ])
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
