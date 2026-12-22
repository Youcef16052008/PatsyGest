-- Test de fumée destructif uniquement à l'intérieur d'une transaction annulée.
-- À exécuter exclusivement sur un projet de test autorisé après les migrations 67 et 68.
-- Ne pas exécuter en production. En cas d'erreur, la transaction doit être annulée.
-- Ce test SQL ne remplace pas les tests de concurrence ni les tests navigateur Cloud.
begin;
do $test$
declare
  a uuid := gen_random_uuid(); u uuid := gen_random_uuid(); c uuid := gen_random_uuid();
  s uuid := gen_random_uuid(); p uuid := gen_random_uuid(); i uuid := gen_random_uuid();
  f uuid := gen_random_uuid(); v uuid := gen_random_uuid(); credit uuid := gen_random_uuid();
  cle uuid := gen_random_uuid(); r jsonb; replay jsonb; qty numeric; rejected boolean;
  d date := (now() at time zone 'Africa/Algiers')::date;
begin
  insert into auth.users(id,email) values (a,a::text||'@example.test');
  insert into public.clients(id,nom) values (c,'TEST TEMPORAIRE VENTE FABRICATION CREDIT');
  insert into public.sites(id,client_id,nom,type) values (s,c,'Boutique test','boutique');
  insert into public.utilisateurs(id,client_id,auth_user_id,email,nom,role)
    values (u,c,a,a::text||'@example.test','Proprietaire test','proprietaire');
  insert into public.articles(id,client_id,code,nom,niveau,unite,pv_ht,tva,origine)
    values (p,c,'TEST68P','Produit test','produit','pcs',100,19,'recette'),
           (i,c,'TEST68I','Matiere test','matiere','kg',0,0,null);
  insert into public.lots(client_id,article_id,site_id,numero,qte_init,qte_rest,pu,date_reception,dlc)
    values (c,p,s,'TEST68LOT-P',10,10,5,d,d+5),(c,i,s,'TEST68LOT-I',10,10,5,d,d+5);
  insert into public.recette_familles(id,client_id,code,nom,produit_id) values (f,c,'TEST68F','Recette test',p);
  insert into public.recette_versions(id,client_id,famille_id,rendement_qte,ingredients)
    values (v,c,f,1,jsonb_build_array(jsonb_build_object('articleId',i,'q',1,'u','kg')));
  insert into public.credits_clients(id,client_id,nom_debiteur,montant_total_da) values (credit,c,'Client test',100);
  perform set_config('request.jwt.claim.sub',a::text,true);
  perform set_config('role','authenticated',true);

  r := public.vendre_panier_complet(s,jsonb_build_array(jsonb_build_object('articleId',p,'qte',2)),
    'TEST68TICKET','carte',0,0,null,'[{"mode":"especes","amountDa":100},{"mode":"carte","amountDa":138}]'::jsonb,null,null);
  replay := public.vendre_panier_complet(s,jsonb_build_array(jsonb_build_object('articleId',p,'qte',2)),
    'TEST68TICKET','carte',0,0,null,'[{"mode":"especes","amountDa":100},{"mode":"carte","amountDa":138}]'::jsonb,null,null);
  if (r->>'duplicate')::boolean is distinct from false or (replay->>'duplicate')::boolean is distinct from true or
     (r->>'totalTTC')::numeric is distinct from 238::numeric or r->>'sale_id' is null or
     r->>'sale_id' is distinct from replay->>'sale_id' then
    raise exception 'Vente ou rejeu inattendu';
  end if;
  select qte_rest into qty from public.lots where client_id=c and numero='TEST68LOT-P';
  if qty is distinct from 8::numeric then raise exception 'Stock vente incorrect: %',qty; end if;
  rejected := false;
  begin
    perform public.vendre_panier_complet(s,jsonb_build_array(jsonb_build_object('articleId',p,'qte',1)),
      'TEST68TICKET','carte',0,0,null,'[]'::jsonb,null,null);
  exception when unique_violation then rejected := true; end;
  if not rejected then raise exception 'Ticket modifie accepte'; end if;

  rejected := false;
  begin
    perform public.produire_fournee_rapide(v,s,2,d,'',d+2);
  exception when others then
    if sqlerrm not ilike '%Numero de lot invalide%' then raise; end if;
    rejected := true;
  end;
  if not rejected then raise exception 'Lot vide accepte'; end if;
  select qte_rest into qty from public.lots where client_id=c and numero='TEST68LOT-I';
  if qty is distinct from 10::numeric or exists(select 1 from public.ordres_fabrication where version_id=v) then
    raise exception 'Rollback fabrication incomplet';
  end if;
  perform public.produire_fournee_rapide(v,s,2,d,'TEST68PRODUIT',d+2);
  select qte_rest into qty from public.lots where client_id=c and numero='TEST68LOT-I';
  if qty is distinct from 8::numeric or (select count(*) from public.lots where client_id=c and numero='TEST68PRODUIT')<>1 then
    raise exception 'Fabrication incorrecte';
  end if;

  r := public.pati_regler_credit(c,a,cle,credit,30);
  replay := public.pati_regler_credit(c,a,cle,credit,30);
  if (r->>'duplicate')::boolean is distinct from false or (replay->>'duplicate')::boolean is distinct from true then
    raise exception 'Rejeu du reglement inattendu';
  end if;
  select montant_regle_da into qty from public.credits_clients where id=credit;
  if qty is distinct from 30::numeric then raise exception 'Reglement double ou incorrect'; end if;
  rejected := false;
  begin perform public.pati_regler_credit(c,a,cle,credit,31);
  exception when unique_violation then rejected := true; end;
  if not rejected then raise exception 'Cle de reglement modifiee acceptee'; end if;
  rejected := false;
  begin perform 1 from public.pati_reglements_requetes limit 1;
  exception when insufficient_privilege then rejected := true; end;
  if not rejected then raise exception 'Recus accessibles directement'; end if;
end
$test$;
rollback;
