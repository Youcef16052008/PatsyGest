-- Prototype hors migrations : journal durable + mutations atomiques.
-- Ne pas déployer avant revue, tests Cloud et intégration des sauvegardes.
create table if not exists public.pati_operations_brouillon (
  client_id uuid not null references public.clients(id),
  cle uuid not null,
  genre text not null,
  parametres jsonb not null,
  resultat jsonb not null,
  created_at timestamptz not null default now(),
  primary key (client_id, cle)
);
alter table public.pati_operations_brouillon enable row level security;
revoke all on table public.pati_operations_brouillon from public, anon, authenticated;

-- La finalisation ne démarre pas un OF et ne devine ni lot, ni DLC.
create or replace function public.pati_terminer_of(p_of_id uuid, p_qte numeric, p_numero_lot text, p_dlc date, p_cle uuid)
returns jsonb language plpgsql security definer set search_path = '' as $fn$
declare
 v_user uuid := auth.uid(); v_client uuid; v_role text; v_params jsonb; v_existing public.pati_operations_brouillon%rowtype; v_result jsonb; v_site uuid;
begin
 if v_user is null then raise exception 'Session requise.' using errcode = '42501'; end if;
 select client_id, role::text into v_client,v_role from public.utilisateurs where auth_user_id=v_user limit 1;
 if v_client is null or v_role <> 'proprietaire' then raise exception 'Acces reserve au proprietaire.' using errcode = '42501'; end if;
 if not coalesce((public.patisgest_verifier_acces_equipe()->>'autorise')::boolean,false) then raise exception 'Acces suspendu.' using errcode = '42501'; end if;
 perform public.patisgest_exiger_modules(array['production']);
 if p_cle is null or p_of_id is null or p_qte is null or p_qte <= 0 or p_qte >= 100000000 or p_qte <> round(p_qte,3) or p_numero_lot is null or btrim(p_numero_lot) = '' or length(p_numero_lot) > 80 or p_numero_lot <> btrim(p_numero_lot) then raise exception 'Saisie invalide.'; end if;
 v_params := jsonb_build_object('of',p_of_id,'qte',p_qte,'numero',p_numero_lot,'dlc',p_dlc);
 perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(v_client::text || ':pati:operation:' || p_cle::text,0));
 select site_id into v_site from public.ordres_fabrication where client_id=v_client and id=p_of_id;
 if not found then raise exception 'OF introuvable.'; end if;
 if not public.patisgest_site_autorise(v_site) then raise exception 'Site non autorise.' using errcode = '42501'; end if;
 select * into v_existing from public.pati_operations_brouillon where client_id=v_client and cle=p_cle;
 if found then
   if v_existing.genre <> 'terminer_of' or v_existing.parametres <> v_params then raise exception 'Cle deja utilisee avec une autre operation.'; end if;
   return v_existing.resultat || jsonb_build_object('duplicate',true);
 end if;
 v_result := public.terminer_of(p_of_id,p_qte,p_numero_lot,p_dlc);
 insert into public.pati_operations_brouillon(client_id,cle,genre,parametres,resultat) values(v_client,p_cle,'terminer_of',v_params,v_result);
 return v_result || jsonb_build_object('duplicate',false);
end $fn$;
revoke all on function public.pati_terminer_of(uuid,numeric,text,date,uuid) from public,anon,authenticated;
grant execute on function public.pati_terminer_of(uuid,numeric,text,date,uuid) to authenticated;

-- Une perte porte exclusivement sur un lot identifié et une quantité exacte ;
-- aucun retrait global, aucun remplacement de stock et aucun dépassement.
create or replace function public.pati_declarer_perte(p_lot_id uuid, p_qte numeric, p_motif text, p_cle uuid)
returns jsonb language plpgsql security definer set search_path = '' as $fn$
declare
 v_user uuid := auth.uid(); v_client uuid; v_role text; v_email text; v_params jsonb; v_existing public.pati_operations_brouillon%rowtype;
 v_lot public.lots%rowtype; v_result jsonb; v_today date := (now() at time zone 'Africa/Algiers')::date;
begin
 if v_user is null then raise exception 'Session requise.' using errcode = '42501'; end if;
 select client_id,role::text,email into v_client,v_role,v_email from public.utilisateurs where auth_user_id=v_user limit 1;
 if v_client is null or v_role <> 'proprietaire' then raise exception 'Acces reserve au proprietaire.' using errcode = '42501'; end if;
 if not coalesce((public.patisgest_verifier_acces_equipe()->>'autorise')::boolean,false) then raise exception 'Acces suspendu.' using errcode = '42501'; end if;
 perform public.patisgest_exiger_modules(array['stocks']);
 if p_cle is null or p_lot_id is null or p_qte is null or p_qte <= 0 or p_qte >= 100000000 or p_qte <> round(p_qte,4) or p_motif is null or btrim(p_motif) = '' or p_motif <> btrim(p_motif) or length(p_motif) > 120 then raise exception 'Saisie invalide.'; end if;
 v_params := jsonb_build_object('lot',p_lot_id,'qte',p_qte,'motif',p_motif);
 perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(v_client::text || ':pati:operation:' || p_cle::text,0));
 select * into v_lot from public.lots where client_id=v_client and id=p_lot_id for update;
 if not found then raise exception 'Lot introuvable.'; end if;
 if not public.patisgest_site_autorise(v_lot.site_id) then raise exception 'Site non autorise.' using errcode = '42501'; end if;
 select * into v_existing from public.pati_operations_brouillon where client_id=v_client and cle=p_cle;
 if found then
   if v_existing.genre <> 'perte' or v_existing.parametres <> v_params then raise exception 'Cle deja utilisee avec une autre operation.'; end if;
   return v_existing.resultat || jsonb_build_object('duplicate',true);
 end if;
 if v_lot.qte_rest < p_qte then raise exception 'Quantite restante insuffisante.'; end if;
 update public.lots set qte_rest=qte_rest-p_qte where id=v_lot.id and client_id=v_client;
 insert into public.mouvements(client_id,article_id,lot_id,site_id,type,qte,pu,ref,motif,date_mvt)
 values(v_client,v_lot.article_id,v_lot.id,v_lot.site_id,'perte',-p_qte,coalesce(v_lot.pu,0),'PATI-'||p_cle::text,p_motif,v_today);
 insert into public.journal_audit(client_id,acteur_id,acteur_email,action,table_cible,ligne_id,details)
 values(v_client,v_user,coalesce(v_email,'inconnu'),'assistant_perte','lots',v_lot.id,jsonb_build_object('quantite',p_qte,'motif',p_motif,'site_id',v_lot.site_id,'cle',p_cle));
 v_result := jsonb_build_object('lot_id',v_lot.id,'quantite',p_qte);
 insert into public.pati_operations_brouillon(client_id,cle,genre,parametres,resultat) values(v_client,p_cle,'perte',v_params,v_result);
 return v_result || jsonb_build_object('duplicate',false);
end $fn$;
revoke all on function public.pati_declarer_perte(uuid,numeric,text,uuid) from public,anon,authenticated;
grant execute on function public.pati_declarer_perte(uuid,numeric,text,uuid) to authenticated;
