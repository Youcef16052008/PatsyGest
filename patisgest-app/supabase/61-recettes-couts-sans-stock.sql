-- Les recettes saisies sans liens matiere ont un cout, mais n'inventent jamais un stock.
begin;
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
commit;
