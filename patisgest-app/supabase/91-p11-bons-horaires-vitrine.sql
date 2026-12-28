-- =====================================================================
-- Migration 91 — P2-11 : double signature des bons de transfert (S06-F006)
-- et garde horaire de la vitrine EN RPC.
--
-- Relecture métier :
--   * bons_transfert_signes (62) : l'unicité du bon est portée par sa clé
--     primaire et la double réception est déjà refusée (`Bon deja
--     receptionne`, + verrou de ligne). Le trou réel : deux appareils
--     hors-ligne peuvent signer LE MÊME bon en concurrence — le verrou
--     advisory ne couvrait que l'identifiant d'opération. 91 ajoute un
--     verrou `client:bon:<id>` sur l'émission ET la réception : la seconde
--     opération attend, puis se heurte à l'unicité (jamais de double
--     mouvement de stock).
--   * horaires vitrine : jusqu'ici AUCUNE garde serveur (aucune colonne, le
--     front seul pouvait masquer le formulaire). 91 ajoute
--     `sites.horaire_vitrine_debut/fin` (NULL = 24h/24, rétrocompatible),
--     la vérification dans `patisgest_demander_commande` (heure d'Algérie,
--     fenêtre franchissant minuit autorisée) et la RPC propriétaire
--     `patisgest_configurer_horaires_vitrine` (39 limite le UPDATE de
--     `sites` à nom/type/adresse : sans RPC dédiée, l'horaire serait
--     inconfigurable).
-- Rejouable.
-- =====================================================================

begin;

alter table public.sites
  add column if not exists horaire_vitrine_debut text,
  add column if not exists horaire_vitrine_fin text;

do $chk$ begin
  if not exists (
    select 1 from pg_constraint where conname = 'sites_horaire_vitrine_format'
  ) then
    alter table public.sites add constraint sites_horaire_vitrine_format check (
      (horaire_vitrine_debut is null and horaire_vitrine_fin is null)
      or (horaire_vitrine_debut is not null and horaire_vitrine_fin is not null
          and horaire_vitrine_debut ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'
          and horaire_vitrine_fin ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'
          and horaire_vitrine_debut <> horaire_vitrine_fin)
    );
  end if;
end $chk$;

-- ---------------- patisgest_configurer_horaires_vitrine (nouvelle, P2-11)
create or replace function public.patisgest_configurer_horaires_vitrine(
  p_site_id uuid,
  p_debut text,
  p_fin text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $horaire$
declare
  v_auth uuid := auth.uid();
  v_client uuid;
  v_role text;
  v_site_client uuid;
  v_debut text := nullif(trim(coalesce(p_debut, '')), '');
  v_fin text := nullif(trim(coalesce(p_fin, '')), '');
begin
  if v_auth is null then raise exception 'Non authentifié.'; end if;
  select u.client_id, u.role::text into v_client, v_role
    from public.utilisateurs u where u.auth_user_id = v_auth limit 1;
  if v_client is null then raise exception 'Compte introuvable.'; end if;
  if v_role is distinct from 'proprietaire' then
    raise exception 'Les horaires de la vitrine sont réservés au propriétaire.';
  end if;
  select s.client_id into v_site_client from public.sites s where s.id = p_site_id;
  if v_site_client is distinct from v_client then
    raise exception 'Site hors périmètre.';
  end if;

  -- Fenêtre vide = retour à « commandes 24h/24 » (deux NULL).
  if (v_debut is null) <> (v_fin is null) then
    raise exception 'Indiquez les DEUX bornes de l''horaire, ou aucune pour rétablir 24h/24.';
  end if;
  if v_debut is not null then
    if v_debut !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' or v_fin !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' then
      raise exception 'Horaires attendus au format HH:MM.';
    end if;
    if v_debut = v_fin then
      raise exception 'Début et fin de la fenêtre doivent être distincts.';
    end if;
  end if;

  update public.sites
     set horaire_vitrine_debut = v_debut,
         horaire_vitrine_fin = v_fin
   where id = p_site_id;

  return jsonb_build_object('ok', true, 'horaire_vitrine_debut', v_debut, 'horaire_vitrine_fin', v_fin);
end;
$horaire$;

revoke all on function public.patisgest_configurer_horaires_vitrine(uuid, text, text) from public, anon, authenticated;
grant execute on function public.patisgest_configurer_horaires_vitrine(uuid, text, text) to authenticated, service_role;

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
   -- P2-11 (S06-F006) : sérialise les opérations concurrentes portant sur le
-- même bon (double signature depuis deux appareils hors-ligne) — la
-- seconde attend, puis se heurte à l'unicité du bon au lieu de doubler
-- le mouvement de stock.
   perform pg_advisory_xact_lock(hashtextextended(c::text||':bon:'||idv::text,0));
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
     perform pg_advisory_xact_lock(hashtextextended(c::text||':bon:'||idv::text,0));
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
as $fn$
declare
  v_site record;
  v_client uuid;
  v_famille text;
  v_cle text;
  v_numero text;
  v_id uuid;
  v_code_suivi text;
  v_existant record;
  v_flux int;
  v_max_flux int := 120;
  v_plafond_jour int;
  v_jour_count int;
  v_today date := (now() at time zone 'Africa/Algiers')::date;
begin
  select s.id, s.client_id, s.nom, s.subdomain, s.horaire_vitrine_debut, s.horaire_vitrine_fin
    into v_site
    from public.sites s
   where lower(s.subdomain) = lower(trim(coalesce(p_sous_domaine, '')))
     and s.publication = 'publiee'
   limit 1;
  if v_site.id is null then
    raise exception 'Vitrine introuvable ou non publiée.';
  end if;

  -- ---- P2-11 : garde horaire EN RPC (heure d'Algérie). Fenêtre vide (les
  -- deux bornes NULL) = commandes acceptées 24 h/24 — rétrocompatible.
  -- Fenêtre franchissant minuit autorisée (ex. 20:00 → 05:00).
  if v_site.horaire_vitrine_debut is not null and v_site.horaire_vitrine_fin is not null then
    if not (
      (v_site.horaire_vitrine_debut <= v_site.horaire_vitrine_fin
        and (now() at time zone 'Africa/Algiers')::time
              between v_site.horaire_vitrine_debut::time
                  and v_site.horaire_vitrine_fin::time)
      or (v_site.horaire_vitrine_debut > v_site.horaire_vitrine_fin
        and ((now() at time zone 'Africa/Algiers')::time >= v_site.horaire_vitrine_debut::time
          or (now() at time zone 'Africa/Algiers')::time <= v_site.horaire_vitrine_fin::time))
    ) then
      raise exception 'La vitrine n''accepte les commandes qu''entre % et % (heure d''Algérie).',
        v_site.horaire_vitrine_debut, v_site.horaire_vitrine_fin;
    end if;
  end if;
  v_client := v_site.client_id;

  v_cle := public.patisgest_cle_nom(p_cle_recette);
  if v_cle is null then
    raise exception 'Recette invalide.';
  end if;
  select v.nom into v_famille
    from public.vitrine_catalogue v
   where lower(v.subdomain) = lower(v_site.subdomain)
     and v.cle_nom = v_cle
   limit 1;
  if v_famille is null then
    raise exception 'Cette recette n''est pas proposée par cette vitrine.';
  end if;

  if p_client_nom is null or length(trim(p_client_nom)) < 2
     or length(trim(p_client_nom)) > 100 then
    raise exception 'Votre nom est requis (2 à 100 caractères).';
  end if;
  if p_telephone is null or length(regexp_replace(p_telephone, '[^0-9]', '', 'g')) < 6
     or length(p_telephone) > 40 then
    raise exception 'Un numéro de téléphone joignable est requis.';
  end if;
  if p_date_event is null or p_date_event < v_today then
    raise exception 'La date souhaitée doit être aujourd''hui ou plus tard.';
  end if;
  if p_date_event > v_today + 365 then
    raise exception 'Les commandes se prennent au plus un an à l''avance.';
  end if;
  if p_nb_parts is null or p_nb_parts < 1 or p_nb_parts > 10000 then
    raise exception 'Nombre de parts invalide (1 à 10000).';
  end if;
  if p_note is not null and length(p_note) > 500 then
    raise exception 'Précisions trop longues (500 caractères maximum).';
  end if;

  v_cle := nullif(trim(coalesce(p_cle_navigateur, '')), '');
  if v_cle is null or length(v_cle) < 8 or length(v_cle) > 64 then
    raise exception 'Référence de demande invalide.';
  end if;

  select k.id, k.numero, k.code_suivi into v_existant
    from public.cakes k
   where k.client_id = v_client
     and k.cle_vitrine = v_cle
   limit 1;
  if v_existant.id is not null then
    return jsonb_build_object(
      'id', v_existant.id,
      'numero', v_existant.numero,
      'code_suivi', v_existant.code_suivi,
      'deja_enregistree', true
    );
  end if;

  select coalesce(c.vitrine_max_commandes_heure, 120), c.plafond_commandes_jour
    into v_max_flux, v_plafond_jour
    from public.clients c
   where c.id = v_client;

  select count(*) into v_flux
    from public.cakes k
   where k.client_id = v_client
     and k.origine = 'vitrine'
     and k.created_at > now() - interval '1 hour';
  if v_flux >= v_max_flux then
    raise exception 'Trop de demandes en peu de temps. Merci de réessayer plus tard ou d''appeler la boutique.';
  end if;

  -- Plafond journalier par date de retrait (sérialisé via verrou advisory transactionnel)
  if v_plafond_jour is not null then
    perform pg_advisory_xact_lock(hashtext('vitrine-jour:' || v_client::text || ':' || p_date_event::text));
    select count(*) into v_jour_count
      from public.cakes k
     where k.client_id = v_client
       and k.date_event = p_date_event
       and k.statut not in ('annule', 'refuse');
    if v_jour_count >= v_plafond_jour then
      raise exception 'Complet pour le % (capacité journalière atteinte). Choisissez une autre date ou appelez la boutique. / الموعد مكتمل لهذا اليوم. / Fully booked for this date.', p_date_event;
    end if;
  end if;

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
  returning id, code_suivi into v_id, v_code_suivi;

  return jsonb_build_object(
    'id', v_id,
    'numero', v_numero,
    'code_suivi', v_code_suivi,
    'deja_enregistree', false
  );
end
$fn$;

-- ACL alignée sur l'état le plus récent (81) : la commande vitrine passe par
-- les routes serveur (service_role) — l'anon n'appelle plus la RPC directement.
revoke all on function public.patisgest_demander_commande(text, text, text, text, date, integer, text, text) from public, anon, authenticated;
grant execute on function public.patisgest_demander_commande(text, text, text, text, date, integer, text, text) to service_role;

insert into public.app_schema_version(id,version,applique_le) values(1,91,now())
on conflict(id) do update set version=greatest(public.app_schema_version.version,excluded.version),applique_le=now();

commit;
