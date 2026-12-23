-- Migration 77 — Catalogue Maître DZ 2026.
-- Versionnée après 76-patch-pre-pilote.sql : ne jamais réécrire la migration 76.
-- Données métier/recettes transmises par le client : src/data/catalogue-maitre-dz-2026.json.

begin;

alter table public.articles
  add column if not exists dernier_pu_achat numeric(12,4),
  add column if not exists colisage_libelle text,
  add column if not exists colisage_qte numeric(12,3),
  add column if not exists prix_indicatif_dz boolean not null default false,
  add column if not exists is_regulated boolean not null default false,
  add column if not exists regulated_max_unit_da numeric(12,4),
  add column if not exists volatility text not null default 'MODEREE',
  add column if not exists marques text,
  add column if not exists famille_catalogue text,
  add column if not exists packs_catalogue text[] not null default '{}';

alter table public.recette_familles
  add column if not exists famille_catalogue text,
  add column if not exists packs_catalogue text[] not null default '{}',
  add column if not exists prix_indicatif_dz boolean not null default false,
  add column if not exists cout_estime_da numeric(12,2);

create or replace function public.importer_catalogue_maitre_dz(p_payload jsonb, p_init_stock boolean default false)
returns jsonb language plpgsql security definer set search_path = '' as $fn$
declare
  v_auth uuid := auth.uid(); v_client uuid; v_role text; v_today date := (now() at time zone 'Africa/Algiers')::date;
  v_labo uuid; v_boutique uuid; v_tva text; v_item jsonb; v_ing jsonb; v_code text; v_name text;
  v_art uuid; v_fam uuid; v_ver uuid; v_ing_id uuid; v_ing_ver uuid; v_ing_code text; v_ingredients jsonb;
  v_materials integer := 0; v_bases integer := 0; v_products integer := 0; v_recipes integer := 0; v_skipped integer := 0; v_lots integer := 0;
  v_qty numeric; v_cost numeric; v_pv numeric; v_rate numeric; v_unit text; v_threshold numeric; v_count integer;
  v_articles jsonb := '{}'::jsonb; v_versions jsonb := '{}'::jsonb;
begin
  if v_auth is null then raise exception 'Non authentifie.' using errcode='42501'; end if;
  select u.client_id,u.role::text into v_client,v_role from public.utilisateurs u where u.auth_user_id=v_auth limit 1;
  if v_client is null or v_role is distinct from 'proprietaire' then raise exception 'Import du catalogue reserve au proprietaire.' using errcode='42501'; end if;
  if not coalesce((public.patisgest_verifier_acces_equipe()->>'autorise')::boolean,false) then raise exception 'Acces equipe suspendu.' using errcode='42501'; end if;
  if p_payload is null or jsonb_typeof(p_payload)<>'object' then raise exception 'Charge d''import invalide.' using errcode='P0001'; end if;
  perform pg_advisory_xact_lock(hashtextextended(v_client::text || ':catalogue-maitre-dz',0));
  v_tva := case when p_payload->>'tva' in ('reel_dz','reel','REEL') then 'reel_dz' else 'ifu_0' end;
  update public.clients set regime_fiscal=case when v_tva='reel_dz' then 'REEL' else 'IFU' end where id=v_client;
  select s.id into v_labo from public.sites s where s.client_id=v_client order by (s.type='laboratoire') desc,s.created_at limit 1;
  select s.id into v_boutique from public.sites s where s.client_id=v_client order by (s.type='boutique') desc,s.created_at limit 1;
  insert into public.conversions(client_id,unite_from,unite_to,facteur) values
    (v_client,'g','kg',0.001),(v_client,'ml','L',0.001),(v_client,'cl','L',0.01),(v_client,'u','pcs',1)
    on conflict(client_id,unite_from,unite_to) do nothing;

  for v_item in select value from jsonb_array_elements(case when jsonb_typeof(p_payload->'materials')='array' then p_payload->'materials' else '[]'::jsonb end) loop
    v_code:=upper(left(btrim(coalesce(v_item->>'code','')),40)); v_name:=left(btrim(coalesce(v_item->>'nom','')),120);
    if v_code='' or v_name='' then continue; end if;
    select a.id into v_art from public.articles a where a.client_id=v_client and (upper(btrim(a.code))=v_code or lower(regexp_replace(btrim(a.nom),'[[:space:]]+',' ','g'))=lower(regexp_replace(v_name,'[[:space:]]+',' ','g'))) order by (upper(btrim(a.code))=v_code) desc limit 1;
    if v_art is null then
      insert into public.articles(client_id,code,nom,niveau,unite,seuil,pv_ht,tva,allergenes,traces,dernier_pu_achat,colisage_libelle,colisage_qte,prix_indicatif_dz,is_regulated,regulated_max_unit_da,volatility,marques,famille_catalogue,packs_catalogue)
      values(v_client,v_code,v_name,'matiere',coalesce(nullif(v_item->>'unite',''),'kg'),greatest(0,coalesce((v_item->>'seuil')::numeric,1)),0,greatest(0,least(100,coalesce((v_item->>'tva')::numeric,0))),'{}','{}',greatest(0,coalesce((v_item->>'unitPriceDa')::numeric,0)),nullif(v_item->>'packLabel',''),nullif((v_item->>'packQty')::numeric,0),true,coalesce((v_item->>'isRegulated')::boolean,false),nullif((v_item->>'regulatedMaxUnitDa')::numeric,0),case when v_item->>'volatility' in ('STABLE','MODEREE','FORTE') then v_item->>'volatility' else 'MODEREE' end,nullif(v_item->>'brandsMention',''),nullif(v_item->>'category',''),array(select jsonb_array_elements_text(coalesce(v_item->'packs','[]'::jsonb)))) returning id into v_art;
      v_materials:=v_materials+1;
    else v_skipped:=v_skipped+1; end if;
    v_articles:=v_articles||jsonb_build_object(v_code,v_art::text);
    if coalesce(p_init_stock,false) and v_labo is not null and not exists(select 1 from public.lots where client_id=v_client and article_id=v_art) then
      v_qty:=greatest(coalesce((v_item->>'seuil')::numeric,1),1);
      insert into public.lots(client_id,article_id,site_id,numero,qte_init,qte_rest,pu,date_reception,ref) values(v_client,v_art,v_labo,'INIT-'||v_code,v_qty,v_qty,round(coalesce((v_item->>'unitPriceDa')::numeric,0),2),v_today,'stock-depart-catalogue-dz');
      v_lots:=v_lots+1;
    end if;
  end loop;

  -- La source TypeScript fournit les bases en ordre topologique.
  for v_item in select value from jsonb_array_elements(case when jsonb_typeof(p_payload->'baseRecipes')='array' then p_payload->'baseRecipes' else '[]'::jsonb end) loop
    v_code:=upper(left(btrim(coalesce(v_item->>'code','')),40)); v_name:=left(btrim(coalesce(v_item->>'nom','')),120);
    if v_code='' or v_name='' then continue; end if;
    select a.id into v_art from public.articles a where a.client_id=v_client and (upper(btrim(a.code))=v_code or lower(regexp_replace(btrim(a.nom),'[[:space:]]+',' ','g'))=lower(regexp_replace(v_name,'[[:space:]]+',' ','g'))) order by (upper(btrim(a.code))=v_code) desc limit 1;
    if v_art is null then
      insert into public.articles(client_id,code,nom,niveau,unite,seuil,pv_ht,tva,allergenes,traces,dernier_pu_achat,prix_indicatif_dz,famille_catalogue,packs_catalogue)
      values(v_client,v_code,v_name,'sous_recette',coalesce(nullif(v_item->>'yieldUnit',''),'kg'),1,0,0,'{}','{}',coalesce((v_item->>'estimatedUnitCostDa')::numeric,0),true,'base_recette',array(select jsonb_array_elements_text(coalesce(v_item->'packs','[]'::jsonb)))) returning id into v_art;
      v_bases:=v_bases+1;
    else v_skipped:=v_skipped+1; end if;
    v_articles:=v_articles||jsonb_build_object(v_code,v_art::text);
    select f.id into v_fam from public.recette_familles f where f.client_id=v_client and (upper(btrim(f.code))=v_code or f.produit_id=v_art) limit 1;
    if v_fam is null then
      insert into public.recette_familles(client_id,code,nom,produit_id,famille_catalogue,packs_catalogue,prix_indicatif_dz,cout_estime_da) values(v_client,v_code,v_name,v_art,'base_recette',array(select jsonb_array_elements_text(coalesce(v_item->'packs','[]'::jsonb))),true,coalesce((v_item->>'estimatedUnitCostDa')::numeric,0)) returning id into v_fam;
      v_ingredients:='[]'::jsonb;
      for v_ing in select value from jsonb_array_elements(coalesce(v_item->'ingredients','[]'::jsonb)) loop
        v_ing_code:=upper(coalesce(v_ing->>'code','')); v_ing_id:=nullif(v_articles->>v_ing_code,'')::uuid; v_ing_ver:=nullif(v_versions->>v_ing_code,'')::uuid;
        if v_ing_ver is not null then v_ingredients:=v_ingredients||jsonb_build_array(jsonb_build_object('subVersionId',v_ing_ver,'code',v_ing_code,'q',coalesce((v_ing->>'qty')::numeric,0),'u',coalesce(v_ing->>'unit','kg')));
        elsif v_ing_id is not null then v_ingredients:=v_ingredients||jsonb_build_array(jsonb_build_object('articleId',v_ing_id,'code',v_ing_code,'q',coalesce((v_ing->>'qty')::numeric,0),'u',coalesce(v_ing->>'unit','kg'),'parage',0)); end if;
      end loop;
      insert into public.recette_versions(client_id,famille_id,version,rendement_qte,rendement_unite,ingredients,notes,active) values(v_client,v_fam,1,greatest(coalesce((v_item->>'yieldQty')::numeric,1),0.001),coalesce(v_item->>'yieldUnit','kg'),v_ingredients,'Catalogue Maître DZ 2026 — base modifiable',true) returning id into v_ver;
      v_versions:=v_versions||jsonb_build_object(v_code,v_ver::text); v_recipes:=v_recipes+1;
    else select rv.id into v_ver from public.recette_versions rv where rv.client_id=v_client and rv.famille_id=v_fam order by rv.active desc,rv.version desc limit 1; v_versions:=v_versions||jsonb_build_object(v_code,v_ver::text); end if;
    if coalesce(p_init_stock,false) and v_labo is not null and not exists(select 1 from public.lots where client_id=v_client and article_id=v_art) then
      v_qty:=greatest(coalesce((v_item->>'yieldQty')::numeric,1),1); insert into public.lots(client_id,article_id,site_id,numero,qte_init,qte_rest,pu,date_reception,ref) values(v_client,v_art,v_labo,'INIT-'||v_code,v_qty,v_qty,round(coalesce((v_item->>'estimatedUnitCostDa')::numeric,0),2),v_today,'stock-depart-catalogue-dz'); v_lots:=v_lots+1;
    end if;
  end loop;

  for v_item in select value from jsonb_array_elements(case when jsonb_typeof(p_payload->'products')='array' then p_payload->'products' else '[]'::jsonb end) loop
    v_code:=upper(left(btrim(coalesce(v_item->>'code','')),40)); v_name:=left(btrim(coalesce(v_item->>'nom','')),120);
    if v_code='' or v_name='' then continue; end if;
    select a.id into v_art from public.articles a where a.client_id=v_client and (upper(btrim(a.code))=v_code or lower(regexp_replace(btrim(a.nom),'[[:space:]]+',' ','g'))=lower(regexp_replace(v_name,'[[:space:]]+',' ','g'))) order by (upper(btrim(a.code))=v_code) desc limit 1;
    if v_art is null then
      insert into public.articles(client_id,code,nom,niveau,unite,seuil,pv_ht,tva,allergenes,traces,origine,dernier_pu_achat,prix_indicatif_dz,famille_catalogue,packs_catalogue) values(v_client,v_code,v_name,'produit',coalesce(v_item->>'sellUnit','u'),greatest(0,coalesce((v_item->>'seuil')::numeric,4)),greatest(0,coalesce((v_item->>'pvHt')::numeric,0)),greatest(0,least(100,coalesce((v_item->>'tva')::numeric,0))),'{}','{}','recette',coalesce((v_item->>'estimatedUnitCostDa')::numeric,0),true,nullif(v_item->>'family',''),array[coalesce(v_item->>'pack','PM')]) returning id into v_art; v_products:=v_products+1;
    else v_skipped:=v_skipped+1; end if;
    v_articles:=v_articles||jsonb_build_object(v_code,v_art::text);
    select f.id into v_fam from public.recette_familles f where f.client_id=v_client and (upper(btrim(f.code))=v_code or f.produit_id=v_art) limit 1;
    if v_fam is null then
      insert into public.recette_familles(client_id,code,nom,produit_id,famille_catalogue,packs_catalogue,prix_indicatif_dz,cout_estime_da) values(v_client,v_code,v_name,v_art,nullif(v_item->>'family',''),array[coalesce(v_item->>'pack','PM')],true,coalesce((v_item->>'estimatedUnitCostDa')::numeric,0)) returning id into v_fam;
      v_ingredients:='[]'::jsonb;
      for v_ing in select value from jsonb_array_elements(coalesce(v_item->'ingredients','[]'::jsonb)) loop
        v_ing_code:=upper(coalesce(v_ing->>'code','')); v_ing_id:=nullif(v_articles->>v_ing_code,'')::uuid; v_ing_ver:=nullif(v_versions->>v_ing_code,'')::uuid;
        if v_ing_ver is not null then v_ingredients:=v_ingredients||jsonb_build_array(jsonb_build_object('subVersionId',v_ing_ver,'code',v_ing_code,'q',coalesce((v_ing->>'qty')::numeric,0),'u',coalesce(v_ing->>'unit','kg')));
        elsif v_ing_id is not null then v_ingredients:=v_ingredients||jsonb_build_array(jsonb_build_object('articleId',v_ing_id,'code',v_ing_code,'q',coalesce((v_ing->>'qty')::numeric,0),'u',coalesce(v_ing->>'unit','kg'),'parage',0)); end if;
      end loop;
      insert into public.recette_versions(client_id,famille_id,version,rendement_qte,rendement_unite,ingredients,notes,active) values(v_client,v_fam,1,greatest(coalesce((v_item->>'yieldQty')::numeric,1),0.001),coalesce(v_item->>'sellUnit','u'),v_ingredients,'Catalogue Maître DZ 2026 — fiche modifiable',true) returning id into v_ver; v_recipes:=v_recipes+1;
    end if;
    if coalesce(p_init_stock,false) and v_boutique is not null and not exists(select 1 from public.lots where client_id=v_client and article_id=v_art) then
      v_qty:=greatest(coalesce((v_item->>'seuil')::numeric,4),1); insert into public.lots(client_id,article_id,site_id,numero,qte_init,qte_rest,pu,date_reception,ref) values(v_client,v_art,v_boutique,'INIT-'||v_code,v_qty,v_qty,round(coalesce((v_item->>'estimatedUnitCostDa')::numeric,0),2),v_today,'stock-depart-catalogue-dz'); v_lots:=v_lots+1;
    end if;
  end loop;
  if coalesce(p_init_stock,false) then update public.clients set stock_initialise=true where id=v_client; end if;
  return jsonb_build_object('ok',true,'tva',v_tva,'insertedMaterials',v_materials,'insertedBases',v_bases,'insertedProducts',v_products,'insertedRecipes',v_recipes,'skippedExisting',v_skipped,'lotsCreated',v_lots);
end $fn$;
revoke all on function public.importer_catalogue_maitre_dz(jsonb,boolean) from public,anon,authenticated;
grant execute on function public.importer_catalogue_maitre_dz(jsonb,boolean) to authenticated,service_role;

insert into public.app_schema_version(id,version) values(1,77)
on conflict(id) do update set version=greatest(public.app_schema_version.version,excluded.version),applique_le=now();

commit;
