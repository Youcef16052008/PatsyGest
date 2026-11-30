-- Liaison atomique : fiche libre -> catalogue/version. Historique conservé à la suppression.
begin;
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
commit;
