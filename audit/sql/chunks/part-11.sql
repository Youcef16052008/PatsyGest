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
  if position(after_text in src)=0 then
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
