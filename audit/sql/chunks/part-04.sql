-- Migration 50 — Activation et verrouillage strict des 3 rôles (propriétaire, labo, vendeur)
-- Promut les 9 vues sans colonnes financières dans le chemin déployable et applique
-- les 5 règles métier validées :
--   1. Vendeur sur Commandes & Gâteaux : encaisser/livrer uniquement (pas de création/édition de devis chiffrés).
--   2. Vendeur sur Carnet de Crédits : ajouter & encaisser ; annulation/modification/suppression réservées au propriétaire.
--   3. Vendeur sur Clôture : comptage tiroir en mode aveugle (sans écart ni attendu dans la réponse).
--   4. Labo : proposition de prix vers notifications_patron (articles créés à pv_ht=0 jusqu'à validation patron) ;
--      aucun accès caisse, clôture, crédits, avoirs, import Z, paramètres de coûts ou suppression de recettes.
--   5. Révocation systématique PUBLIC/anon sur toutes les fonctions et vues.
-- Idempotente (compatible base fraîche et base pilote déjà partiellement patchée).

-- ---------------------------------------------------------------------------
-- 1. Affectations de sites et gardes de périmètre
-- ---------------------------------------------------------------------------
create table if not exists public.equipe_sites (
  utilisateur_id uuid not null references public.utilisateurs(id) on delete cascade,
  site_id uuid not null references public.sites(id) on delete cascade,
  primary key (utilisateur_id, site_id)
);
alter table public.equipe_sites enable row level security;
revoke all on public.equipe_sites from public, anon, authenticated;

create or replace function public.patisgest_site_autorise(p_site uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists(
    select 1
      from public.utilisateurs u
      join public.sites s on s.id = p_site and s.client_id = u.client_id
     where u.auth_user_id = auth.uid()
       and (
         u.role = 'proprietaire'
         or (
           u.role in ('labo', 'vendeur')
           and (u.role <> 'vendeur' or s.type = 'boutique')
           and exists(
             select 1 from public.equipe_sites a
              where a.utilisateur_id = u.id and a.site_id = s.id
           )
         )
       )
  )
$$;
revoke all on function public.patisgest_site_autorise(uuid) from public, anon;
grant execute on function public.patisgest_site_autorise(uuid) to authenticated, service_role;

create or replace function public.patisgest_tous_sites_autorises()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce((
    select case
      when u.role = 'proprietaire' then true
      else exists(select 1 from public.sites s where s.client_id = u.client_id)
       and not exists(
         select 1 from public.sites s
          where s.client_id = u.client_id and not public.patisgest_site_autorise(s.id)
       )
    end
    from public.utilisateurs u
    where u.auth_user_id = auth.uid()
    limit 1
  ), false)
$$;
revoke all on function public.patisgest_tous_sites_autorises() from public, anon;
grant execute on function public.patisgest_tous_sites_autorises() to authenticated, service_role;

create or replace function public.patisgest_exiger_tous_sites()
returns void
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not public.patisgest_tous_sites_autorises() then
    raise exception 'Acces indisponible sans attribution de tous les sites.' using errcode = '42501';
  end if;
end
$$;
revoke all on function public.patisgest_exiger_tous_sites() from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 2. Policies restrictives & 9 vues sans colonnes financières (labo + vendeur)
-- ---------------------------------------------------------------------------
do $$ declare t text; begin
  foreach t in array array[
    'articles','lots','mouvements','recette_versions','ordres_fabrication',
    'cakes','ventes','clotures','transferts','bons_commande',
    'historique_prix','parametres_couts','z_imports'
  ] loop
    execute format('drop policy if exists labo_sans_finance on public.%I', t);
    execute format(
      'create policy labo_sans_finance on public.%I as restrictive for select to authenticated using (public.patisgest_mon_role() <> %L)',
      t, 'labo'
    );
  end loop;
end $$;

drop policy if exists labo_sans_parametres_couts_insert on public.parametres_couts;
create policy labo_sans_parametres_couts_insert on public.parametres_couts
  as restrictive for insert to authenticated
  with check (public.patisgest_mon_role() = 'proprietaire');

drop policy if exists labo_sans_parametres_couts_update on public.parametres_couts;
create policy labo_sans_parametres_couts_update on public.parametres_couts
  as restrictive for update to authenticated
  using (public.patisgest_mon_role() = 'proprietaire')
  with check (public.patisgest_mon_role() = 'proprietaire');

drop policy if exists vendeur_sans_lots_bruts on public.lots;
create policy vendeur_sans_lots_bruts on public.lots
  as restrictive for select to authenticated
  using (public.patisgest_mon_role() <> 'vendeur');

drop policy if exists vendeur_sans_mouvements_bruts on public.mouvements;
create policy vendeur_sans_mouvements_bruts on public.mouvements
  as restrictive for select to authenticated
  using (public.patisgest_mon_role() <> 'vendeur');

drop policy if exists vendeur_sans_of_bruts on public.ordres_fabrication;
create policy vendeur_sans_of_bruts on public.ordres_fabrication
  as restrictive for select to authenticated
  using (public.patisgest_mon_role() <> 'vendeur');

create or replace view public.labo_articles with (security_barrier = true) as
  select id, client_id, code, nom, niveau, unite, seuil, allergenes, traces, created_at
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

create or replace view public.labo_lots with (security_barrier = true) as
  select id, client_id, article_id, site_id, fournisseur_id, numero, qte_init, qte_rest,
         dlc, date_reception, ref, congele, bloque, created_at, bloque_motif
    from public.lots
   where client_id = public.patisgest_mon_client()
     and public.patisgest_mon_role() = 'labo'
     and public.patisgest_site_autorise(site_id)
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

create or replace view public.labo_recette_versions with (security_barrier = true) as
  select v.id, v.client_id, v.famille_id, v.version, v.rendement_qte, v.rendement_unite,
         v.cuisson_perte_pct, v.mo_min, v.active, v.created_at,
         coalesce((
           select jsonb_agg(
             jsonb_strip_nulls(jsonb_build_object(
               'articleId', case when jsonb_typeof(x.val->'articleId') = 'string' then x.val->>'articleId' end,
               'code', case when jsonb_typeof(x.val->'code') = 'string' and length(x.val->>'code') <= 40 then x.val->>'code' end,
               'subVersionId', case when jsonb_typeof(x.val->'subVersionId') = 'string' then x.val->>'subVersionId' end,
               'q', case when jsonb_typeof(x.val->'q') = 'number' then x.val->'q' end,
               'u', case when jsonb_typeof(x.val->'u') = 'string' then x.val->>'u' end,
               'parage', case when jsonb_typeof(x.val->'parage') = 'number' then x.val->'parage' end
             ))
             order by x.pos
           )
           from jsonb_array_elements(case when jsonb_typeof(v.ingredients) = 'array' then v.ingredients else '[]'::jsonb end) with ordinality x(val, pos)
         ), '[]'::jsonb) as ingredients
    from public.recette_versions v
   where v.client_id = public.patisgest_mon_client()
     and public.patisgest_mon_role() = 'labo'
     and (
       public.patisgest_module_autorise('recettes')
       or public.patisgest_module_autorise('production')
       or public.patisgest_module_autorise('planning')
     );

create or replace view public.labo_ventes_quantites with (security_barrier = true) as
  select v.id, v.client_id, v.site_id, v.date_vente, v.source,
         coalesce((
           select jsonb_agg(
             jsonb_build_object(
               'articleId', case when jsonb_typeof(x.val->'articleId') = 'string' and x.val->>'articleId' ~* '^[0-9a-f-]{36}$' then x.val->>'articleId' end,
               'qty', case when jsonb_typeof(x.val->'qty') = 'number' then x.val->'qty' end
             )
             order by x.pos
           )
           from jsonb_array_elements(case when jsonb_typeof(v.lignes) = 'array' then v.lignes else '[]'::jsonb end) with ordinality x(val, pos)
         ), '[]'::jsonb) as lignes
    from public.ventes v
   where v.client_id = public.patisgest_mon_client()
     and public.patisgest_mon_role() = 'labo'
     and public.patisgest_site_autorise(v.site_id)
     and public.patisgest_module_autorise('planning');

create or replace view public.labo_ordres_fabrication with (security_barrier = true) as
  select id, client_id, famille_id, version_id, site_id, numero, qte_prevue, qte_realisee,
         date_prevue, date_lancement, statut, client_ref,
         jsonb_build_object('recette', snapshot->>'recette', 'version', snapshot->>'version', 'devis', snapshot->>'devis') as snapshot,
         created_at
    from public.ordres_fabrication
   where client_id = public.patisgest_mon_client()
     and public.patisgest_mon_role() = 'labo'
     and public.patisgest_site_autorise(site_id)
     and (public.patisgest_module_autorise('production') or public.patisgest_module_autorise('planning'));

create or replace view public.labo_cakes with (security_barrier = true) as
  select id, client_id, numero, client_nom, telephone, date_event, nb_parts, statut,
         cgv, version_id, site_id, qte_fabrication, of_id, created_at
    from public.cakes
   where client_id = public.patisgest_mon_client()
     and public.patisgest_mon_role() = 'labo'
     and public.patisgest_site_autorise(site_id)
     and (public.patisgest_module_autorise('cake-design') or public.patisgest_module_autorise('planning'));

create or replace view public.labo_bons_commande with (security_barrier = true) as
  select b.id, b.client_id, b.fournisseur_id, b.numero, b.date_bc, b.statut, b.created_at,
         coalesce((
           select jsonb_agg(
             jsonb_build_object(
               'articleId', case when jsonb_typeof(l.v->'articleId') = 'string' and l.v->>'articleId' ~* '^[0-9a-f-]{36}$' then l.v->>'articleId' else null end,
               'qte', case when jsonb_typeof(l.v->'qte') = 'number' then l.v->'qte' else null end,
               'recu', case when jsonb_typeof(l.v->'recu') = 'number' then l.v->'recu' else null end
             )
             order by l.ord
           )
           from jsonb_array_elements(case when jsonb_typeof(b.lignes) = 'array' then b.lignes else '[]'::jsonb end) with ordinality as l(v, ord)
         ), '[]'::jsonb) as lignes
    from public.bons_commande b
   where b.client_id = public.patisgest_mon_client()
     and public.patisgest_mon_role() = 'labo'
     and public.patisgest_tous_sites_autorises()
     and public.patisgest_module_autorise('achats');

create or replace view public.vendeur_lots with (security_barrier = true) as
  select l.id, l.client_id, l.article_id, l.site_id, l.numero, l.qte_init, l.qte_rest,
         l.dlc, l.date_reception, l.ref, l.congele, l.bloque, l.bloque_motif, l.created_at
    from public.lots l
   where l.client_id = public.patisgest_mon_client()
     and public.patisgest_mon_role() = 'vendeur'
     and public.patisgest_site_autorise(l.site_id)
     and (
       public.patisgest_module_autorise('stocks')
       or public.patisgest_module_autorise('caisse')
       or public.patisgest_module_autorise('planning')
       or public.patisgest_module_autorise('qualite')
       or public.patisgest_module_autorise('tracabilite')
     );

create or replace view public.vendeur_ordres_fabrication with (security_barrier = true) as
  select o.id, o.client_id, o.site_id, o.numero, o.qte_prevue, o.qte_realisee,
         o.date_prevue, o.date_lancement, o.statut, o.created_at,
         jsonb_strip_nulls(jsonb_build_object(
           'recette', case when jsonb_typeof(o.snapshot->'recette') = 'string' then o.snapshot->'recette' end,
           'version', case when jsonb_typeof(o.snapshot->'version') = 'number' then o.snapshot->'version' end,
           'devis', case when jsonb_typeof(o.snapshot->'devis') = 'string' then o.snapshot->'devis' end
         )) as snapshot
    from public.ordres_fabrication o
   where o.client_id = public.patisgest_mon_client()
     and public.patisgest_mon_role() = 'vendeur'
     and public.patisgest_site_autorise(o.site_id)
     and (
       public.patisgest_module_autorise('production')
       or public.patisgest_module_autorise('planning')
       or public.patisgest_module_autorise('cake-design')
     );

revoke all on public.labo_articles, public.labo_lots, public.labo_recette_versions,
  public.labo_ordres_fabrication, public.labo_cakes, public.labo_bons_commande,
  public.labo_ventes_quantites, public.vendeur_lots, public.vendeur_ordres_fabrication
  from public, anon;
grant select on public.labo_articles, public.labo_lots, public.labo_recette_versions,
  public.labo_ordres_fabrication, public.labo_cakes, public.labo_bons_commande,
  public.labo_ventes_quantites, public.vendeur_lots, public.vendeur_ordres_fabrication
  to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 3. Règle 4 (Option B) : Labo ne peut pas fixer de prix de vente sur articles
--    ni supprimer de recettes libres ; validation patron met à jour l'article.
-- ---------------------------------------------------------------------------
create or replace function public.patisgest_articles_labo_sans_prix()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if public.patisgest_mon_role() = 'labo' then
    new.pv_ht := 0;
    new.tva := 0;
  end if;
  return new;
end
$$;
revoke all on function public.patisgest_articles_labo_sans_prix() from public, anon, authenticated;

drop trigger if exists trg_articles_labo_sans_prix on public.articles;
create trigger trg_articles_labo_sans_prix
  before insert or update on public.articles
  for each row execute function public.patisgest_articles_labo_sans_prix();

drop policy if exists recettes_libres_delete on public.recettes_libres;
create policy recettes_libres_delete on public.recettes_libres
  for delete to authenticated
  using (
    client_id = public.patisgest_mon_client()
    and public.patisgest_mon_role() = 'proprietaire'
  );

drop policy if exists recettes_libres_insert on public.recettes_libres;
create policy recettes_libres_insert on public.recettes_libres
  for insert to authenticated
  with check (
    client_id = public.patisgest_mon_client()
    and (
      public.patisgest_mon_role() = 'proprietaire'
      or (public.patisgest_mon_role() = 'labo' and statut_prix = 'a_verifier_patron')
    )
  );

drop policy if exists recettes_libres_update on public.recettes_libres;
create policy recettes_libres_update on public.recettes_libres
  for update to authenticated
  using (
    client_id = public.patisgest_mon_client()
    and public.patisgest_mon_role() in ('proprietaire', 'labo')
  )
  with check (
    client_id = public.patisgest_mon_client()
    and (
      public.patisgest_mon_role() = 'proprietaire'
      or (public.patisgest_mon_role() = 'labo' and statut_prix = 'a_verifier_patron')
    )
  );

create or replace function public.traiter_alerte_prix_patron(
  p_alerte_id uuid,
  p_decision text,
  p_nouveau_prix numeric default null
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
  v_row public.notifications_patron%rowtype;
  v_prix_final numeric(12,2);
  v_uuid uuid;
begin
  if v_auth is null then raise exception 'Non authentifie.'; end if;
  select u.client_id, u.role::text into v_client, v_role
    from public.utilisateurs u where u.auth_user_id = v_auth limit 1;
  if v_client is null then raise exception 'Compte introuvable.'; end if;
  if v_role <> 'proprietaire' then raise exception 'Reserve au proprietaire.'; end if;
  if p_decision not in ('approuve', 'corrige', 'bloque') then
    raise exception 'Decision invalide.';
  end if;

  select * into v_row
    from public.notifications_patron
   where id = p_alerte_id and client_id = v_client
   for update;
  if not found then raise exception 'Notification introuvable.'; end if;

  if p_decision = 'corrige' then
    if p_nouveau_prix is null or p_nouveau_prix <= 0 then
      raise exception 'Nouveau prix positif requis.';
    end if;
    v_prix_final := round(p_nouveau_prix::numeric, 2);
  elsif p_decision = 'approuve' then
    v_prix_final := v_row.prix_saisi_da;
  else
    v_prix_final := null;
  end if;

  update public.notifications_patron
     set traite_statut = p_decision,
         prix_final_da = v_prix_final,
         traite_par = v_auth,
         traite_at = now()
   where id = v_row.id;

  if v_row.cible_id ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
    v_uuid := v_row.cible_id::uuid;
    if v_row.cible_type = 'recette_libre' and to_regclass('public.recettes_libres') is not null then
      update public.recettes_libres
         set prix_vente_da = coalesce(v_prix_final, prix_vente_da),
             statut_prix = case when p_decision = 'bloque' then 'bloque' else 'valide' end,
             updated_at = now()
       where id = v_uuid and client_id = v_client;
    elsif v_row.cible_type in ('article', 'nouveau_produit') then
      if p_decision = 'bloque' then
        update public.articles set pv_ht = 0 where id = v_uuid and client_id = v_client;
      elsif v_prix_final is not null and v_prix_final > 0 then
        update public.articles
           set pv_ht = round(v_prix_final / (1 + coalesce(tva, 0) / 100.0), 2)
         where id = v_uuid and client_id = v_client;
      end if;
    end if;
  end if;

  return jsonb_build_object('id', v_row.id, 'statut', p_decision, 'prix_final_da', v_prix_final);
end;
$$;
revoke all on function public.traiter_alerte_prix_patron(uuid, text, numeric) from public, anon;
grant execute on function public.traiter_alerte_prix_patron(uuid, text, numeric) to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 4. Règle 2 : Carnet de crédits (Vendeur ajoute & encaisse ; Patron seul modifie/annule/supprime)
-- ---------------------------------------------------------------------------
drop policy if exists credits_clients_select on public.credits_clients;
create policy credits_clients_select on public.credits_clients
  for select to authenticated
  using (
    client_id = public.patisgest_mon_client()
    and public.patisgest_mon_role() in ('proprietaire', 'vendeur')
  );

drop policy if exists credits_clients_insert on public.credits_clients;
create policy credits_clients_insert on public.credits_clients
  for insert to authenticated
  with check (
    client_id = public.patisgest_mon_client()
    and public.patisgest_mon_role() in ('proprietaire', 'vendeur')
  );

drop policy if exists credits_clients_update on public.credits_clients;
create policy credits_clients_update on public.credits_clients
  for update to authenticated
  using (
    client_id = public.patisgest_mon_client()
    and public.patisgest_mon_role() = 'proprietaire'
  )
  with check (
    client_id = public.patisgest_mon_client()
    and public.patisgest_mon_role() = 'proprietaire'
  );

drop policy if exists credits_clients_delete on public.credits_clients;
create policy credits_clients_delete on public.credits_clients
  for delete to authenticated
  using (
    client_id = public.patisgest_mon_client()
    and public.patisgest_mon_role() = 'proprietaire'
  );

-- ---------------------------------------------------------------------------
-- 5. Règle 3 : Clôture tiroir aveugle pour le vendeur, bloquée pour le labo
-- ---------------------------------------------------------------------------
create or replace function public.valider_tiroir_jour(
  p_date date,
  p_site_id uuid,
  p_fond_initial numeric,
  p_especes_comptees numeric,
  p_attendu numeric default 0,
  p_note text default ''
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
  v_site_client uuid;
  v_existing int;
  v_revision int;
  v_attendu_effectif numeric;
  v_bilan jsonb;
  v_id uuid;
begin
  if v_auth is null then raise exception 'Non authentifie.'; end if;
  select u.client_id, u.role::text into v_client, v_role
    from public.utilisateurs u where u.auth_user_id = v_auth limit 1;
  if v_client is null then raise exception 'Compte introuvable.'; end if;
  if v_role not in ('proprietaire', 'vendeur') then
    raise exception 'Comptage tiroir reserve au comptoir.' using errcode = '42501';
  end if;
  if p_date is null or p_date > current_date then raise exception 'Date invalide.'; end if;
  if p_site_id is null then raise exception 'Site obligatoire.'; end if;
  if p_fond_initial is null or p_fond_initial < 0 then raise exception 'Fond initial invalide.'; end if;
  if p_especes_comptees is null or p_especes_comptees < 0 then raise exception 'Montant compte invalide.'; end if;

  select s.client_id into v_site_client from public.sites s where s.id = p_site_id;
  if v_site_client is distinct from v_client then raise exception 'Site hors perimetre.'; end if;
  if not public.patisgest_site_autorise(p_site_id) then
    raise exception 'Site non autorise.' using errcode = '42501';
  end if;

  if v_role = 'vendeur' then
    select coalesce(sum(v.total_ttc), 0) into v_attendu_effectif
      from public.ventes v
     where v.client_id = v_client
       and v.site_id = p_site_id
       and v.date_vente = p_date
       and coalesce(v.mode_paiement, 'especes') = 'especes';
  else
    v_attendu_effectif := coalesce(p_attendu, 0);
  end if;

  select coalesce(max(c.revision), 0) into v_existing
    from public.clotures c
   where c.client_id = v_client and c.site_id = p_site_id and c.date_cloture = p_date;
  v_revision := v_existing + 1;

  v_bilan := jsonb_build_object(
    'fond_ouverture', round(p_fond_initial::numeric, 2),
    'especes_attendues', round(v_attendu_effectif::numeric, 2),
    'especes_comptees', round(p_especes_comptees::numeric, 2),
    'ecart', round((p_especes_comptees - (p_fond_initial + v_attendu_effectif))::numeric, 2),
    'note', left(trim(coalesce(p_note, '')), 250),
    'source', case when v_role = 'vendeur' then 'vendeur_aveugle' else 'dashboard_rapide' end,
    'valide_at', now()
  );

  insert into public.clotures (client_id, date_cloture, site_id, revision, lignes, caisse_bilan)
  values (v_client, p_date, p_site_id, v_revision, '[]'::jsonb, v_bilan)
  returning id into v_id;

  if v_role = 'vendeur' then
    return jsonb_build_object('id', v_id, 'revision', v_revision, 'blind', true);
  end if;
  return jsonb_build_object('id', v_id, 'revision', v_revision, 'caisse_bilan', v_bilan);
end;
$$;
revoke all on function public.valider_tiroir_jour(date, uuid, numeric, numeric, numeric, text) from public, anon;
grant execute on function public.valider_tiroir_jour(date, uuid, numeric, numeric, numeric, text) to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 6. Règles 1 & 4 sur les RPC SECURITY DEFINER (cakes, caisse, clôture, avoirs)
-- ---------------------------------------------------------------------------
do $$
declare
  f record;
  def text;
  injected text;
begin
  -- 6a. creer_cake & editer_cake : seul le propriétaire fixe ou modifie le prix d'un devis.
  for f in
    select p.oid, p.proname, pg_get_functiondef(p.oid) as src
      from pg_proc p
      join pg_namespace n on n.oid = p.pronamespace
     where n.nspname = 'public'
       and p.proname in ('creer_cake', 'editer_cake')
       and p.prosecdef
  loop
    def := f.src;
    if def not like '%Creation reservee au proprietaire%' then
      injected := regexp_replace(
        def,
        E'\\mbegin\\M',
        'begin if public.patisgest_mon_role() <> ''proprietaire'' then raise exception ''Creation reservee au proprietaire.'' using errcode = ''42501''; end if;',
        'i'
      );
      if injected = def then raise exception 'Garde impossible sur %', f.proname; end if;
      execute injected;
    end if;
  end loop;

  -- 6b. evoluer_cake : vendeur = payer/confirme/livre uniquement ; labo = produit uniquement.
  if not exists (
    select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
     where n.nspname = 'public' and p.proname = 'patisgest_evoluer_cake_interne'
  ) then
    alter function public.evoluer_cake(uuid, text, numeric) rename to patisgest_evoluer_cake_interne;
    revoke all on function public.patisgest_evoluer_cake_interne(uuid, text, numeric) from public, anon, authenticated;
  end if;

  -- 6c. vendre_article, vendre_panier, importer_z, enregistrer_avoir : interdits au rôle labo.
  for f in
    select p.oid, p.proname, pg_get_functiondef(p.oid) as src
      from pg_proc p
      join pg_namespace n on n.oid = p.pronamespace
     where n.nspname = 'public'
       and p.proname in ('vendre_article', 'vendre_panier', 'importer_z', 'enregistrer_avoir')
       and p.prosecdef
  loop
    def := f.src;
    if def not like '%Reserve au comptoir%' then
      injected := regexp_replace(
        def,
        E'\\mbegin\\M',
        'begin if public.patisgest_mon_role() = ''labo'' then raise exception ''Reserve au comptoir.'' using errcode = ''42501''; end if;',
        'i'
      );
      if injected = def then raise exception 'Garde impossible sur %', f.proname; end if;
      execute injected;
    end if;
  end loop;

  -- 6d. saisir_cloture (clôture financière globale) : réservée au propriétaire.
  select p.oid, pg_get_functiondef(p.oid) as src into f
    from pg_proc p
    join pg_namespace n on n.oid = p.pronamespace
   where n.nspname = 'public' and p.proname = 'saisir_cloture' and p.prosecdef
   limit 1;
  if found and f.src not like '%Reserve au proprietaire%' then
    injected := regexp_replace(
      f.src,
      E'\\mbegin\\M',
      'begin if public.patisgest_mon_role() <> ''proprietaire'' then raise exception ''Reserve au proprietaire.'' using errcode = ''42501''; end if;',
      'i'
    );
    if injected <> f.src then execute injected; end if;
  end if;

  -- 6e. terminer_of : masquer cout_unitaire et cout_estime pour le labo (si pas déjà encapsulé par 101).
  if to_regprocedure('public.patisgest_terminer_of_interne(uuid,numeric,text,date)') is null
     and to_regprocedure('public.terminer_of(uuid,numeric,text,date)') is not null then
    alter function public.terminer_of(uuid, numeric, text, date) rename to patisgest_terminer_of_interne;
    revoke all on function public.patisgest_terminer_of_interne(uuid, numeric, text, date) from public, anon, authenticated;
  end if;
end $$;

create or replace function public.terminer_of(
  p_of_id uuid,
  p_qte numeric,
  p_numero_lot text,
  p_dlc date
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  r jsonb;
begin
  r := public.patisgest_terminer_of_interne(p_of_id, p_qte, p_numero_lot, p_dlc);
  if public.patisgest_mon_role() = 'labo' then
    r := r - 'cout_unitaire' - 'cout_estime';
  end if;
  return r;
end
$$;
revoke all on function public.terminer_of(uuid, numeric, text, date) from public, anon;
grant execute on function public.terminer_of(uuid, numeric, text, date) to authenticated, service_role;

create or replace function public.evoluer_cake(
  p_id uuid,
  p_transition text,
  p_montant numeric
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_role text := public.patisgest_mon_role();
  r jsonb;
begin
  if v_role = 'labo' and p_transition <> 'produit' then
    raise exception 'Transition reservee au comptoir.' using errcode = '42501';
  end if;
  if v_role = 'vendeur' and p_transition not in ('payer', 'confirme', 'livre') then
    raise exception 'Transition reservee au proprietaire.' using errcode = '42501';
  end if;
  r := public.patisgest_evoluer_cake_interne(p_id, p_transition, p_montant);
  if v_role = 'labo' then
    r := r - 'paid' - 'balance';
  end if;
  return r;
end
$$;
revoke all on function public.evoluer_cake(uuid, text, numeric) from public, anon;
grant execute on function public.evoluer_cake(uuid, text, numeric) to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 7. Version du schéma
-- ---------------------------------------------------------------------------
insert into public.app_schema_version (id, version) values (1, 50)
on conflict (id) do update set version = greatest(public.app_schema_version.version, excluded.version);

-- ===== 51-essai-abonnement-connectivite.sql =====
-- Migration 51 — Mode d'essai (60 à 90 jours, défaut 90), verrouillage permanent,
-- espace Master, suivi de connectivité et alertes >1h (SMS / WhatsApp).
-- Additive only. Idempotente.

-- ---------------------------------------------------------------------------
-- 1. Colonnes d'essai & abonnement sur public.clients
-- ---------------------------------------------------------------------------
alter table public.clients
  add column if not exists statut_abonnement text not null default 'essai',
  add column if not exists essai_duree_jours integer not null default 90,
  add column if not exists essai_debut_at timestamptz not null default now(),
  add column if not exists essai_fin_at timestamptz not null default (now() + interval '90 days'),
  add column if not exists paye_at timestamptz,
  add column if not exists paye_par_master text,
  add column if not exists license_version integer not null default 1;

do $$ begin
  alter table public.clients
    add constraint clients_statut_abonnement_chk
    check (statut_abonnement in ('essai', 'paye', 'suspendu'));
exception when duplicate_object then null;
end $$;

do $$ begin
  alter table public.clients
    add constraint clients_essai_duree_jours_chk
    check (essai_duree_jours between 60 and 90);
exception when duplicate_object then null;
end $$;

create or replace function public.patisgest_clients_essai_bi()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_duree integer;
  v_debut timestamptz;
begin
  v_duree := least(90, greatest(60, coalesce(new.essai_duree_jours, 90)));
  v_debut := coalesce(new.essai_debut_at, now());
  new.essai_duree_jours := v_duree;
  new.essai_debut_at := v_debut;
  new.essai_fin_at := v_debut + make_interval(days => v_duree);
  new.statut_abonnement := coalesce(new.statut_abonnement, 'essai');
  new.license_version := coalesce(new.license_version, 1);
  return new;
end;
$$;

drop trigger if exists trg_clients_essai_bi on public.clients;
create trigger trg_clients_essai_bi
  before insert on public.clients
  for each row execute function public.patisgest_clients_essai_bi();
revoke all on function public.patisgest_clients_essai_bi() from public, anon;
grant execute on function public.patisgest_clients_essai_bi() to service_role;

create or replace function public.patisgest_clients_essai_protect()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_jwt_role text := coalesce(current_setting('request.jwt.claim.role', true), '');
begin
  -- Seules les opérations serveur privilégiées (service_role / postgres)
  -- peuvent modifier le statut d'essai ou marquer le compte comme payé.
  if v_jwt_role = 'authenticated' or (auth.uid() is not null and v_jwt_role <> 'service_role') then
    if new.statut_abonnement is distinct from old.statut_abonnement
       or new.essai_duree_jours is distinct from old.essai_duree_jours
       or new.essai_debut_at is distinct from old.essai_debut_at
       or new.essai_fin_at is distinct from old.essai_fin_at
       or new.paye_at is distinct from old.paye_at
       or new.paye_par_master is distinct from old.paye_par_master
       or new.license_version is distinct from old.license_version then
      raise exception 'Modification de la licence réservée à l’espace Master.' using errcode = '42501';
    end if;
  end if;
  return new;
end;
$$;

drop trigger if exists trg_clients_essai_protect on public.clients;
create trigger trg_clients_essai_protect
  before update on public.clients
  for each row execute function public.patisgest_clients_essai_protect();
revoke all on function public.patisgest_clients_essai_protect() from public, anon;
grant execute on function public.patisgest_clients_essai_protect() to service_role;

-- ---------------------------------------------------------------------------
-- 2. Colonnes téléphone & présence sur public.utilisateurs
-- ---------------------------------------------------------------------------
alter table public.utilisateurs
  add column if not exists telephone text,
  add column if not exists last_seen_at timestamptz,
  add column if not exists offline_alert_sent_at timestamptz,
  add column if not exists offline_alert_count integer not null default 0;

do $$ begin
  alter table public.utilisateurs
    add constraint utilisateurs_telephone_len_chk
    check (telephone is null or char_length(telephone) <= 40);
exception when duplicate_object then null;
end $$;

-- ---------------------------------------------------------------------------
-- 3. Journal des alertes de déconnexion (>1h)
-- ---------------------------------------------------------------------------
create table if not exists public.connectivite_alertes (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references public.clients(id) on delete cascade,
  utilisateur_id uuid references public.utilisateurs(id) on delete set null,
  role text not null,
  utilisateur_nom text,
  telephone_cible text,
  canaux jsonb not null default '[]'::jsonb,
  statut text not null default 'envoye' check (statut in ('envoye', 'partiel', 'echec', 'simulation')),
  details jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create index if not exists idx_connectivite_alertes_client_created
  on public.connectivite_alertes (client_id, created_at desc);

alter table public.connectivite_alertes enable row level security;
revoke all on public.connectivite_alertes from public, anon, authenticated;

drop policy if exists connectivite_alertes_select_owner on public.connectivite_alertes;
create policy connectivite_alertes_select_owner on public.connectivite_alertes
  for select using (
    exists (
      select 1 from public.utilisateurs u
       where u.auth_user_id = auth.uid()
         and u.client_id = connectivite_alertes.client_id
         and u.role = 'proprietaire'
    )
  );

grant select on public.connectivite_alertes to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 4. RPCs essai, présence et création d'espace
-- ---------------------------------------------------------------------------
create or replace function public.lire_statut_essai_client()
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_auth uuid := auth.uid();
  v_rec record;
  v_verrouille boolean;
begin
  if v_auth is null then
    raise exception 'Non authentifie.' using errcode = '42501';
  end if;

  select
    c.id as client_id,
    c.nom as client_nom,
    c.statut_abonnement,
    c.essai_duree_jours,
    c.essai_debut_at,
    c.essai_fin_at,
    c.paye_at,
    c.license_version,
    u.id as utilisateur_id,
    u.role::text as role,
    u.telephone as utilisateur_telephone
  into v_rec
  from public.utilisateurs u
  join public.clients c on c.id = u.client_id
  where u.auth_user_id = v_auth
  limit 1;

  if not found then
    raise exception 'Compte introuvable.' using errcode = '42501';
  end if;

  v_verrouille := (
    v_rec.statut_abonnement = 'suspendu'
    or (v_rec.statut_abonnement = 'essai' and now() >= v_rec.essai_fin_at)
  );

  return jsonb_build_object(
    'client_id', v_rec.client_id,
    'client_nom', v_rec.client_nom,
    'statut_abonnement', v_rec.statut_abonnement,
    'essai_duree_jours', v_rec.essai_duree_jours,
    'essai_debut_at', v_rec.essai_debut_at,
    'essai_fin_at', v_rec.essai_fin_at,
    'paye_at', v_rec.paye_at,
    'license_version', v_rec.license_version,
    'server_now', now(),
    'verrouille', v_verrouille,
    'utilisateur_id', v_rec.utilisateur_id,
    'role', v_rec.role,
    'utilisateur_telephone', v_rec.utilisateur_telephone
  );
end;
$$;
revoke all on function public.lire_statut_essai_client() from public, anon;
grant execute on function public.lire_statut_essai_client() to authenticated, service_role;

create or replace function public.enregistrer_presence_utilisateur(p_telephone text default null)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_auth uuid := auth.uid();
  v_tel text;
begin
  if v_auth is null then
    raise exception 'Non authentifie.' using errcode = '42501';
  end if;

  if p_telephone is not null then
    v_tel := nullif(left(trim(p_telephone), 40), '');
    update public.utilisateurs
       set last_seen_at = now(),
           offline_alert_sent_at = null,
           telephone = v_tel
     where auth_user_id = v_auth;
  else
    update public.utilisateurs
       set last_seen_at = now(),
           offline_alert_sent_at = null
     where auth_user_id = v_auth;
  end if;

  return public.lire_statut_essai_client();
end;
$$;
revoke all on function public.enregistrer_presence_utilisateur(text) from public, anon;
grant execute on function public.enregistrer_presence_utilisateur(text) to authenticated, service_role;

create or replace function public.definir_telephone_utilisateur(p_telephone text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_auth uuid := auth.uid();
  v_tel text := nullif(left(trim(coalesce(p_telephone, '')), 40), '');
begin
  if v_auth is null then
    raise exception 'Non authentifie.' using errcode = '42501';
  end if;
  update public.utilisateurs
     set telephone = v_tel
   where auth_user_id = v_auth;
  if not found then
    raise exception 'Compte introuvable.' using errcode = '42501';
  end if;
  return jsonb_build_object('ok', true, 'telephone', v_tel);
end;
$$;
revoke all on function public.definir_telephone_utilisateur(text) from public, anon;
grant execute on function public.definir_telephone_utilisateur(text) to authenticated, service_role;

create or replace function public.creer_espace_patisserie(
  p_nom_etablissement text,
  p_nom_proprietaire text,
  p_telephone text default null,
  p_duree_essai integer default 90
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_auth uuid := auth.uid();
  v_email text;
  v_nom_etab text := trim(coalesce(p_nom_etablissement, ''));
  v_nom_prop text := trim(coalesce(p_nom_proprietaire, ''));
  v_tel text := nullif(left(trim(coalesce(p_telephone, '')), 40), '');
  v_duree integer := least(90, greatest(60, coalesce(p_duree_essai, 90)));
  v_client uuid;
  v_site_labo uuid;
  v_site_boutique uuid;
  v_user_id uuid;
  v_fin timestamptz;
begin
  if v_auth is null then
    raise exception 'Non authentifie.' using errcode = '42501';
  end if;
  if char_length(v_nom_etab) < 2 or char_length(v_nom_etab) > 100 then
    raise exception 'Nom d’établissement invalide (2 à 100 caractères).';
  end if;
  if char_length(v_nom_prop) < 2 or char_length(v_nom_prop) > 100 then
    raise exception 'Nom du propriétaire invalide (2 à 100 caractères).';
  end if;

  if exists(select 1 from public.utilisateurs where auth_user_id = v_auth) then
    raise exception 'Un espace existe déjà pour ce compte.';
  end if;

  select lower(email) into v_email
    from auth.users
   where id = v_auth and deleted_at is null;
  if v_email is null then
    raise exception 'Utilisateur Auth introuvable.';
  end if;

  insert into public.clients (
    nom, telephone, offre, statut_abonnement, essai_duree_jours, essai_debut_at, essai_fin_at
  )
  values (
    v_nom_etab,
    v_tel,
    'solo',
    'essai',
    v_duree,
    now(),
    now() + make_interval(days => v_duree)
  )
  returning id, essai_fin_at into v_client, v_fin;

  insert into public.sites (client_id, nom, type)
  values (v_client, 'Laboratoire', 'laboratoire')
  returning id into v_site_labo;

  insert into public.sites (client_id, nom, type)
  values (v_client, 'Boutique', 'boutique')
  returning id into v_site_boutique;

  insert into public.utilisateurs (
    auth_user_id, client_id, email, nom, role, telephone, last_seen_at
  )
  values (
    v_auth, v_client, v_email, v_nom_prop, 'proprietaire', v_tel, now()
  )
  returning id into v_user_id;

  insert into public.equipe_sites (utilisateur_id, site_id)
  values (v_user_id, v_site_labo), (v_user_id, v_site_boutique)
  on conflict do nothing;

  return jsonb_build_object(
    'client_id', v_client,
    'utilisateur_id', v_user_id,
    'essai_duree_jours', v_duree,
    'essai_fin_at', v_fin
  );
end;
$$;
revoke all on function public.creer_espace_patisserie(text, text, text, integer) from public, anon;
grant execute on function public.creer_espace_patisserie(text, text, text, integer) to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 5. Version du schéma
-- ---------------------------------------------------------------------------
insert into public.app_schema_version (id, version) values (1, 51)
on conflict (id) do update set version = greatest(public.app_schema_version.version, excluded.version);

-- ===== 52-recettes-photos.sql =====
-- Migration 52 — Photo des recettes libres.
--
-- L'écran Recettes affiche une photo par recette (WebP compressé livré avec
-- l'application, ou photo prise au téléphone puis compressée dans le
-- navigateur). Additive only, idempotente, rejouable.

-- 1. Colonne photo : chemin livré (`/recettes/…`) ou data-URL JPEG bornée.
--    La borne de taille est volontairement basse (300 Ko) : une photo de
--    recette est lue à chaque affichage de l'écran Recettes, y compris en 3G.
alter table public.recettes_libres
  add column if not exists photo_url text;

do $$ begin
  alter table public.recettes_libres
    drop constraint if exists recettes_libres_photo_url_check;
  alter table public.recettes_libres
    add constraint recettes_libres_photo_url_check
    check (
      photo_url is null
      or char_length(photo_url) <= 300000
    );
exception
  when duplicate_object then null;
end $$;

comment on column public.recettes_libres.photo_url is
  'Photo de la recette : chemin local /recettes/<slug>.webp ou data:image/jpeg;base64 borné. Validé côté serveur par sanitizeRecipePhoto.';

-- 2. Version de schéma (jamais abaissée).
do $$ begin
  if to_regclass('public.app_schema_version') is null then
    raise exception 'Migration 52 : table app_schema_version absente (migration 35 requise).';
  end if;
end $$;

insert into public.app_schema_version (id, version) values (1, 52)
on conflict (id) do update set version = greatest(public.app_schema_version.version, excluded.version);

-- ===== 53-caisse-ticket-scope.sql =====
-- =====================================================================
-- 53 — Caisse : portée du ticket d'idempotence (site, source, contenu)
--
-- PROBLÈME (mesuré sur le corps installé par 21→50) :
--   `vendre_panier` retrouve un ticket existant par
--       where client_id = v_client and ticket = v_ticket
--   sans `site_id` ni `source`, et rend `duplicate: true` avec les totaux de
--   la vente trouvée. Trois conséquences réelles :
--     1) un rejeu de ticket sur un AUTRE site rend la vente de l'autre site
--        (sale_id et totaux étrangers) et ne déduit aucun stock ici ;
--     2) un ticket déjà utilisé par un IMPORT Z (`source = 'z-import'`,
--        ticket « Z-<n°>-<jjmmaa>-<hash> ») est confirmé comme vente caisse
--        d'un autre site, ou comme celle d'un autre caissier ;
--     3) un panier rejoué avec un CONTENU différent (onglet figé) est
--        silencieusement avalé : la vraie vente n'est jamais enregistrée.
--
-- CORRECTIF : tout conflit de ticket qui n'est pas un rejeu STRICT
-- (même site, même source « caisse », même mode de règlement, mêmes
-- articles, mêmes quantités arrondies à 4 décimales) lève :
--   « Ticket deja utilise pour une autre vente. » (SQLSTATE 23505)
-- Un rejeu strict reste idempotent et ne déduit jamais le stock deux fois.
--
-- Portée : `vendre_article` délègue à `vendre_panier` (vérifié sur la base
-- déployée) : un seul corps à corriger. `importer_z` n'est pas touché : il
-- insère directement sans passer par `vendre_panier`.
--
-- Forme : CREATE OR REPLACE seulement. Aucun DROP, aucune chirurgie de
-- `pg_get_functiondef`, aucune dépendance à un brouillon (ni
-- `patisgest_exiger_site`). `SECURITY DEFINER` et `SET search_path = ''`
-- conservés. Le corps reproduit à l'identique celui installé par 21→50,
-- gardes injectées comprises (rôle labo interdite, module `caisse`), pour que
-- 36 (dates) et 44 (retrait « carte ») restent rejouables sans erreur.
--
-- Non appliquée au pilote : validation humaine explicite requise.
-- =====================================================================

create or replace function public.vendre_panier(
  p_site_id uuid,
  p_lignes jsonb,
  p_ticket text,
  p_mode_paiement text default 'especes'
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_auth uuid := auth.uid();
  v_client uuid;
  v_role text;
  v_site_client uuid;
  v_ticket text := trim(coalesce(p_ticket, ''));
  v_mode text := coalesce(nullif(trim(coalesce(p_mode_paiement, '')), ''), 'especes');
  v_existing record;
  v_sale_id uuid;
  v_numero text;
  v_item record;
  v_art record;
  v_remaining numeric;
  v_line_missing numeric;
  v_missing_total numeric := 0;
  v_take numeric;
  v_line_ht numeric;
  v_line_ttc numeric;
  v_total_ht numeric := 0;
  v_total_ttc numeric := 0;
  v_consumed jsonb;
  v_all_lots jsonb := '[]'::jsonb;
  v_lignes_out jsonb := '[]'::jsonb;
  v_manquants jsonb := '[]'::jsonb;
  v_demande jsonb;
  v_stocke jsonb;
  r record;
begin if public.patisgest_mon_role() = 'labo' then raise exception 'Reserve au comptoir.' using errcode = '42501'; end if; perform public.patisgest_exiger_modules(string_to_array('caisse', '|'));
  if v_auth is null then raise exception 'Non authentifie.'; end if;
  if p_site_id is null then raise exception 'Site obligatoire.'; end if;
  if length(v_ticket) < 1 or length(v_ticket) > 80 then
    raise exception 'Ticket invalide.';
  end if;
  if v_mode not in ('especes', 'cheque_virement') then
    raise exception 'Mode de reglement invalide.';
  end if;
  if p_lignes is null or jsonb_typeof(p_lignes) <> 'array'
     or jsonb_array_length(p_lignes) < 1 or jsonb_array_length(p_lignes) > 50 then
    raise exception 'Le panier doit contenir entre 1 et 50 produits.';
  end if;

  select u.client_id, u.role::text into v_client, v_role
    from public.utilisateurs u where u.auth_user_id = v_auth limit 1;
  if v_client is null then raise exception 'Compte introuvable.'; end if;
  if v_role not in ('proprietaire', 'labo', 'vendeur') then
    raise exception 'Role non autorise a vendre.';
  end if;

  -- Contenu normalisé de la demande : identifiants -> uuid, quantités sommes
  -- et arrondies à 4 décimales, tri déterministe. Sert à comparer un rejeu.
  select jsonb_agg(jsonb_build_array(d.article_id, d.qte) order by d.article_id)
    into v_demande
    from (
      select (coalesce(x->>'articleId', x->>'article_id'))::uuid as article_id,
             round(sum((x->>'qte')::numeric), 4) as qte
        from jsonb_array_elements(p_lignes) x
       group by (coalesce(x->>'articleId', x->>'article_id'))::uuid
    ) d;

  -- Idempotence : le rejeu d'un ticket déjà enregistré ne déduit jamais deux fois le stock.
  select v.id, v.numero, v.total_ht, v.total_ttc, v.mode_paiement, v.site_id, v.source, v.lignes
    into v_existing
    from public.ventes v
   where v.client_id = v_client and v.ticket = v_ticket
   limit 1;
  if v_existing.id is not null then
    -- 53 : un ticket n'est réutilisable que sur le même site, pour une vente
    -- de caisse, avec le même règlement et exactement le même panier.
    if v_existing.site_id is distinct from p_site_id or v_existing.source is distinct from 'caisse' then
      raise exception 'Ticket deja utilise pour une autre vente.' using errcode = '23505';
    end if;
    select jsonb_agg(jsonb_build_array((x->>'articleId')::uuid, (x->>'qty')::numeric)
                     order by (x->>'articleId')::uuid)
      into v_stocke
      from jsonb_array_elements(coalesce(v_existing.lignes, '[]'::jsonb)) x;
    if v_existing.mode_paiement is distinct from v_mode or v_stocke is distinct from v_demande then
      raise exception 'Ticket deja utilise pour une autre vente.' using errcode = '23505';
    end if;
    return jsonb_build_object(
      'sale_id', v_existing.id,
      'numero', v_existing.numero,
      'duplicate', true,
      'missing', 0,
      'totalHT', v_existing.total_ht,
      'totalTTC', v_existing.total_ttc,
      'modePaiement', v_existing.mode_paiement,
      'lots', '[]'::jsonb
    );
  end if;

  select s.client_id into v_site_client from public.sites s where s.id = p_site_id;
  if v_site_client is null then raise exception 'Site introuvable.'; end if;
  if v_site_client <> v_client then raise exception 'Site hors perimetre.'; end if;

  v_numero := 'V-' || to_char(current_timestamp, 'YYMMDDHH24MISS') || '-' || substr(md5(v_auth::text || clock_timestamp()::text), 1, 6);

  begin
    insert into public.ventes
      (client_id, site_id, numero, ticket, date_vente, source, mode_paiement, lignes, manquants, total_ht, total_ttc)
    values
      (v_client, p_site_id, v_numero, v_ticket, (now() at time zone 'Africa/Algiers')::date, 'caisse', v_mode, '[]'::jsonb, '[]'::jsonb, 0, 0)
    returning id into v_sale_id;
  exception when unique_violation then
    -- Course entre deux transactions sur le même ticket : on refait la même
    -- vérification que ci-dessus, jamais un « duplicate » aveugle.
    select v.id, v.numero, v.total_ht, v.total_ttc, v.mode_paiement, v.site_id, v.source, v.lignes
      into v_existing
      from public.ventes v
     where v.client_id = v_client and v.ticket = v_ticket
     limit 1;
    if v_existing.id is null then
      raise;
    end if;
    if v_existing.site_id is distinct from p_site_id or v_existing.source is distinct from 'caisse' then
      raise exception 'Ticket deja utilise pour une autre vente.' using errcode = '23505';
    end if;
    select jsonb_agg(jsonb_build_array((x->>'articleId')::uuid, (x->>'qty')::numeric)
                     order by (x->>'articleId')::uuid)
      into v_stocke
      from jsonb_array_elements(coalesce(v_existing.lignes, '[]'::jsonb)) x;
    if v_existing.mode_paiement is distinct from v_mode or v_stocke is distinct from v_demande then
      raise exception 'Ticket deja utilise pour une autre vente.' using errcode = '23505';
    end if;
    return jsonb_build_object(
      'sale_id', v_existing.id,
      'numero', v_existing.numero,
      'duplicate', true,
      'missing', 0,
      'totalHT', coalesce(v_existing.total_ht, 0),
      'totalTTC', coalesce(v_existing.total_ttc, 0),
      'modePaiement', v_existing.mode_paiement,
      'lots', '[]'::jsonb
    );
  end;

  -- Fusion des doublons et tri déterministe par article_id (zéro interblocage FOR UPDATE).
  for v_item in
    select
      (coalesce(x->>'articleId', x->>'article_id'))::uuid as article_id,
      round(sum((x->>'qte')::numeric), 4) as qte
    from jsonb_array_elements(p_lignes) x
    group by (coalesce(x->>'articleId', x->>'article_id'))::uuid
    order by (coalesce(x->>'articleId', x->>'article_id'))::uuid asc
  loop
    if v_item.article_id is null or v_item.qte is null or v_item.qte <= 0 or v_item.qte > 100000000 then
      raise exception 'Ligne de panier invalide (produit ou quantite).';
    end if;

    select a.id, a.client_id, a.niveau, a.nom, a.code, a.pv_ht, a.tva
      into v_art
      from public.articles a where a.id = v_item.article_id;
    if v_art.client_id is null then raise exception 'Article introuvable.'; end if;
    if v_art.client_id <> v_client then raise exception 'Article hors perimetre.'; end if;
    if v_art.niveau <> 'produit' then raise exception 'Seuls les produits finis peuvent etre vendus en caisse.'; end if;
    if v_art.pv_ht is null or v_art.pv_ht <= 0 or v_art.tva is null or v_art.tva < 0 or v_art.tva > 100 then
      raise exception 'Prix ou TVA article invalide.';
    end if;

    v_remaining := v_item.qte;
    v_line_missing := 0;
    v_consumed := '[]'::jsonb;

    -- FEFO éligible : ni lot bloqué, ni lot périmé (dlc < (now() at time zone 'Africa/Algiers')::date).
    for r in
      select l.id, l.qte_rest, l.numero
        from public.lots l
       where l.client_id = v_client
         and l.article_id = v_art.id
         and l.site_id = p_site_id
         and not l.bloque
         and l.qte_rest > 0
         and (l.dlc is null or l.dlc >= (now() at time zone 'Africa/Algiers')::date)
       order by l.congele asc, l.dlc asc nulls last, l.date_reception asc, l.id asc
         for update
    loop
      exit when v_remaining <= 0;
      v_take := least(r.qte_rest, v_remaining);
      update public.lots l set qte_rest = l.qte_rest - v_take where l.id = r.id;
      v_remaining := round(v_remaining - v_take, 4);
      v_consumed := v_consumed || jsonb_build_object('lotId', r.id, 'numero', r.numero, 'qty', v_take);
      v_all_lots := v_all_lots || jsonb_build_object('lotId', r.id, 'numero', r.numero, 'qty', v_take, 'articleId', v_art.id);
      insert into public.mouvements (client_id, article_id, lot_id, site_id, type, qte, pu, ref, motif)
      values (v_client, v_art.id, r.id, p_site_id, 'vente', -v_take, v_art.pv_ht, v_ticket, 'Vente');
    end loop;

    if v_remaining > 0 then
      v_line_missing := v_remaining;
      v_missing_total := round(v_missing_total + v_remaining, 4);
      insert into public.mouvements (client_id, article_id, lot_id, site_id, type, qte, pu, ref, motif)
      values (v_client, v_art.id, null, p_site_id, 'vente', -v_remaining, v_art.pv_ht, v_ticket, 'Vente sans stock');
      v_manquants := v_manquants || jsonb_build_object('articleId', v_art.id, 'qty', v_remaining);
    end if;

    v_line_ht := round(v_item.qte * v_art.pv_ht, 2);
    v_line_ttc := round(v_item.qte * v_art.pv_ht * (1 + v_art.tva / 100), 2);
    v_total_ht := v_total_ht + v_line_ht;
    v_total_ttc := v_total_ttc + v_line_ttc;

    v_lignes_out := v_lignes_out || jsonb_build_object(
      'articleId', v_art.id,
      'code', v_art.code,
      'nom', v_art.nom,
      'qty', v_item.qte,
      'pu', v_art.pv_ht,
      'tva', v_art.tva,
      'totalHT', v_line_ht,
      'totalTTC', v_line_ttc,
      'lots', v_consumed,
      'missing', v_line_missing
    );
  end loop;

  update public.ventes v
     set lignes = v_lignes_out,
         manquants = v_manquants,
         total_ht = round(v_total_ht, 2),
         total_ttc = round(v_total_ttc, 2)
   where v.id = v_sale_id;

  return jsonb_build_object(
    'sale_id', v_sale_id,
    'numero', v_numero,
    'duplicate', false,
    'missing', v_missing_total,
    'totalHT', round(v_total_ht, 2),
    'totalTTC', round(v_total_ttc, 2),
    'modePaiement', v_mode,
    'lines', jsonb_array_length(v_lignes_out),
    'lots', v_all_lots
  );

end;
$function$;

-- Frontière d'autorisation inchangée (rejouable, sans DROP).
revoke all on function public.vendre_panier(uuid, jsonb, text, text) from public, anon, authenticated;
grant execute on function public.vendre_panier(uuid, jsonb, text, text) to authenticated, service_role;

insert into public.app_schema_version (id, version) values (1, 53)
on conflict (id) do update
  set version = excluded.version,
      applique_le = now()
  where public.app_schema_version.version < excluded.version;

-- ===== 54-anti-abus-vitrine-verrou.sql =====
-- =====================================================================
-- Migration 54 — Verrou transactionnel anti-abus vitrine (H04-06).
--
-- La migration 38 insère la visite AVANT de compter les lignes de la même
-- source, sans verrou. Deux transactions concurrentes peuvent donc toutes
-- deux lire un compte <= 10 et laisser passer une 11e/12e demande.
--
-- Correctif additif : on ne réécrit PAS la migration 38 déjà appliquée. On
-- remplace uniquement le corps de `patisgest_verifier_source_vitrine` par une
-- version qui prend un verrou advisory de transaction, borné au couple
-- (établissement, source), AVANT la purge/insertion/comptage. Les autres
-- sources et les autres boutiques ne partagent pas ce verrou.
--
-- `pg_advisory_xact_lock` se libère à la fin de la transaction PostgREST :
-- une requête qui échoue ne laisse donc pas de verrou session bloquant.
-- Le comportement métier et les droits de la fonction restent inchangés.
--
-- Idempotente, rejouable. Prérequis : 38 et 35 (app_schema_version).
-- =====================================================================

do $$
begin
  if to_regprocedure('public.patisgest_verifier_source_vitrine(text,text)') is null then
    raise exception 'Migration 54 : patisgest_verifier_source_vitrine absente (migration 38 requise).';
  end if;
  if to_regclass('public.app_schema_version') is null then
    raise exception 'Migration 54 : table app_schema_version absente (migration 35 requise).';
  end if;
end $$;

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

  -- Sérialise uniquement les vérifications du même couple boutique/source.
  -- `hashtext` est volontairement qualifié pg_catalog : search_path est vide.
  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtext(v_client::text || ':' || p_source)::bigint
  );

  delete from public.vitrine_sources_recentes r
   where r.client_id = v_client and r.created_at < now() - interval '2 hours';

  insert into public.vitrine_sources_recentes (client_id, source_hash)
  values (v_client, p_source);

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
grant execute on function public.patisgest_verifier_source_vitrine(text, text)
  to anon, authenticated, service_role;

insert into public.app_schema_version (id, version) values (1, 54)
on conflict (id) do update
  set version = greatest(public.app_schema_version.version, excluded.version);

-- ===== 55-dates-algiers-rattrapage.sql =====
-- =====================================================================
-- Migration 55 — Rattrapage F-04 : date métier dans les fonctions créées
-- APRÈS la migration 36.
--
-- 36 remplaçait `current_date` par `(now() at time zone 'Africa/Algiers')::date`
-- dans les défauts de colonnes et les fonctions présentes à ce moment-là.
-- Les migrations 41 (`enregistrer_avoir`) et 47/50 (`valider_tiroir_jour`)
-- ont ensuite réintroduit `current_date` : entre 23 h et minuit UTC, un
-- avoir ou un comptage de tiroir prenait la date UTC de la veille.
--
-- Correctif additif et rejouable : on ne réécrit aucune migration appliquée.
-- On reprend la définition installée de chaque fonction publique contenant
-- encore `current_date`, on remplace l'occurrence par la date d'Alger, puis on
-- vérifie qu'il n'en reste aucune. Les droits, `SECURITY DEFINER`,
-- `search_path` et le langage sont conservés par `CREATE OR REPLACE`.
--
-- Prérequis : 36 et 35 (app_schema_version). Aucune vue publique avec
-- `current_date` n'est tolérée : une vue serait figée et exigerait un audit.
-- =====================================================================

do $migration$
declare
  r record;
  n integer := 0;
  remplacement constant text := '(now() at time zone ''Africa/Algiers'')::date';
begin
  if to_regclass('public.app_schema_version') is null then
    raise exception 'Migration 55 : table app_schema_version absente (migration 35 requise).';
  end if;
  if exists (
    select 1 from pg_views v
     where v.schemaname = 'public'
       and pg_get_viewdef(format('%I.%I', v.schemaname, v.viewname)::regclass) ~* '\mcurrent_date\M'
  ) then
    raise exception 'Migration 55 : vue publique contenant current_date, audit manuel requis.';
  end if;

  for r in
    select p.oid, pg_get_functiondef(p.oid) as def
      from pg_proc p
      join pg_namespace ns on ns.oid = p.pronamespace
     where ns.nspname = 'public'
       and p.prokind in ('f', 'p')
       and pg_get_functiondef(p.oid) ~* '\mcurrent_date\M'
  loop
    execute regexp_replace(r.def, '\mcurrent_date\M', remplacement, 'gi');
    n := n + 1;
  end loop;

  if exists (
    select 1 from pg_proc p
      join pg_namespace ns on ns.oid = p.pronamespace
     where ns.nspname = 'public'
       and p.prokind in ('f', 'p')
       and pg_get_functiondef(p.oid) ~* '\mcurrent_date\M'
  ) then
    raise exception 'Migration 55 : current_date subsiste après réécriture.';
  end if;

  raise notice 'Migration 55 : % fonction(s) repassées en date Africa/Algiers.', n;
end $migration$;

insert into public.app_schema_version (id, version) values (1, 55)
on conflict (id) do update
  set version = greatest(public.app_schema_version.version, excluded.version);

-- ===== 56-profil-langue.sql =====
-- Migration 56 — VAGUE 4 B.2 : langue FR/AR dans le profil utilisateur.
-- Additive only. Idempotente. Prérequis : 01 (utilisateurs) et 35 (app_schema_version).

-- Le cookie reste la source immédiate côté navigateur ; cette colonne permet
-- de retrouver la préférence sur un autre appareil après reconnexion.
alter table public.utilisateurs
  add column if not exists langue text not null default 'fr';

update public.utilisateurs
   set langue = 'fr'
 where langue is null or langue not in ('fr', 'ar');

alter table public.utilisateurs
  drop constraint if exists utilisateurs_langue_check;
alter table public.utilisateurs
  add constraint utilisateurs_langue_check check (langue in ('fr', 'ar'));

comment on column public.utilisateurs.langue is
  'Langue d’interface choisie par l’utilisateur : fr ou ar.';

-- Un utilisateur ne peut modifier QUE sa propre ligne, sans dépendre d’une
-- policy UPDATE supplémentaire sur utilisateurs. SECURITY DEFINER + search_path
-- vide + auth.uid() gardent la même isolation multi-tenant que le reste du schéma.
create or replace function public.enregistrer_langue_utilisateur(p_langue text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_auth uuid := auth.uid();
  v_client uuid;
begin
  if v_auth is null then
    raise exception 'Non authentifie.';
  end if;
  if p_langue not in ('fr', 'ar') then
    raise exception 'Langue invalide.';
  end if;

  select u.client_id into v_client
    from public.utilisateurs u
   where u.auth_user_id = v_auth
   limit 1;

  if v_client is null then
    raise exception 'Compte introuvable.';
  end if;

  update public.utilisateurs
     set langue = p_langue
   where auth_user_id = v_auth
     and client_id = v_client;

  return jsonb_build_object('ok', true, 'langue', p_langue, 'client_id', v_client);
end;
$$;

revoke execute on function public.enregistrer_langue_utilisateur(text) from public, anon;
grant execute on function public.enregistrer_langue_utilisateur(text) to authenticated, service_role;

insert into public.app_schema_version (id, version)
values (1, 56)
on conflict (id) do update
  set version = greatest(public.app_schema_version.version, excluded.version);

-- ===== 57-onboarding-pack-dz-rpc.sql =====
-- Migration 57 — VAGUE 4 D : RPC idempotente du pack pâtisserie algérien.
-- Additive only. Idempotente et isolée par client_id.
-- Prérequis : 01/03 (articles), 50 (rôles), 56 (profil langue).
-- La migration 47 historique porte un nom proche mais ne contient que
-- `valider_tiroir_jour` : aucune migration appliquée n'est réécrite ici.

create or replace function public.importer_pack_patisserie_dz(
  p_activite text default 'mixte',
  p_tva text default 'ifu_0'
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
  v_total integer := 0;
  v_imported integer := 0;
begin
  if v_auth is null then
    raise exception 'Non authentifie.';
  end if;
  select u.client_id, u.role::text into v_client, v_role
    from public.utilisateurs u
   where u.auth_user_id = v_auth
   limit 1;
  if v_client is null then
    raise exception 'Compte introuvable.';
  end if;
  if v_role <> 'proprietaire' then
    raise exception 'Reserve au proprietaire.';
  end if;
  if p_activite not in ('mixte', 'boulangerie', 'patisserie', 'cake_shop') then
    raise exception 'Activite invalide.';
  end if;
  if p_tva not in ('ifu_0', 'reel_dz') then
    raise exception 'Regime TVA invalide.';
  end if;

  -- `on conflict (client_id, code) do nothing` rend l'appel rejouable sans
  -- écraser un prix ou une unité corrigés par le pâtissier. SECURITY DEFINER
  -- n'élargit pas le tenant : client_id vient uniquement du profil de auth.uid().
  with pack(code, nom, niveau, unite, seuil, prix_da, tva_reel, secteur) as (
    values
    ('PF-BAG', 'Baguette traditionnelle', 'produit', 'pcs', 40, 15, 0, 'boulangerie'),
    ('PF-PCM', 'Pain complet / céréales', 'produit', 'pcs', 20, 50, 9, 'boulangerie'),
    ('PF-BRI', 'Brioche artisanale', 'produit', 'pcs', 12, 160, 19, 'boulangerie'),
    ('PF-CRO', 'Croissant au beurre', 'produit', 'pcs', 20, 60, 19, 'boulangerie'),
    ('PF-PAC', 'Pain au chocolat', 'produit', 'pcs', 20, 70, 19, 'boulangerie'),
    ('PF-MIL', 'Mille-feuille vanille', 'produit', 'pcs', 12, 180, 19, 'patisserie'),
    ('PF-ECL', 'Éclair au chocolat', 'produit', 'pcs', 12, 200, 19, 'patisserie'),
    ('PF-TAR', 'Tartelette fruits', 'produit', 'pcs', 10, 240, 19, 'patisserie'),
    ('PF-BAK', 'Baklawa amandes', 'produit', 'kg', 3, 3200, 19, 'patisserie'),
    ('PF-MAK', 'Makrout el louz / miel', 'produit', 'kg', 4, 1800, 19, 'patisserie'),
    ('PF-KAL', 'Kalb El Louz', 'produit', 'pcs', 20, 120, 19, 'patisserie'),
    ('PF-ANN', 'Gâteau anniversaire (10 parts)', 'produit', 'pcs', 2, 3800, 19, 'cake_shop'),
    ('PF-BEN', 'Bento Cake personnalisé', 'produit', 'pcs', 4, 1600, 19, 'cake_shop'),
    ('PF-CUP', 'Boîte 6 Cupcakes décorés', 'produit', 'boîte', 4, 1200, 19, 'cake_shop'),
    ('MP-FAR', 'Farine pâtissière / boulangère', 'matiere', 'kg', 25, 95, 9, 'commun'),
    ('MP-LEV', 'Levure boulangère fraîche', 'matiere', 'kg', 3, 420, 9, 'boulangerie'),
    ('MP-BEU', 'Beurre de tourage / pâtissier', 'matiere', 'kg', 10, 950, 19, 'commun'),
    ('MP-SUC', 'Sucre cristallisé', 'matiere', 'kg', 15, 110, 9, 'commun'),
    ('MP-LAI', 'Lait entier', 'matiere', 'L', 12, 90, 9, 'commun'),
    ('MP-OEU', 'Œufs frais', 'matiere', 'pcs', 60, 22, 9, 'commun'),
    ('MP-AMA', 'Amandes blanchies', 'matiere', 'kg', 5, 1900, 19, 'patisserie'),
    ('MP-MIE', 'Miel pur', 'matiere', 'kg', 4, 1100, 9, 'patisserie'),
    ('MP-CHO', 'Chocolat noir pâtissier', 'matiere', 'kg', 4, 1800, 19, 'commun'),
    ('MP-CRE', 'Crème fraîche 35 %', 'matiere', 'L', 6, 780, 19, 'commun')
  ),
  selection as (
    select
      code,
      nom,
      niveau,
      unite,
      seuil::numeric(12,3) as seuil,
      case
        when p_tva = 'ifu_0' then prix_da::numeric
        else round((prix_da::numeric / (1 + tva_reel::numeric / 100))::numeric, 2)
      end as pv_ht,
      case when p_tva = 'ifu_0' then 0 else tva_reel end::numeric(5,2) as tva
    from pack
    where p_activite = 'mixte' or secteur = 'commun' or secteur = p_activite
  ),
  insere as (
    insert into public.articles (
      client_id, code, nom, niveau, unite, seuil, pv_ht, tva, allergenes, traces
    )
    select v_client, code, nom, niveau, unite, seuil, pv_ht, tva,
           '{}'::text[], '{}'::text[]
      from selection
    on conflict (client_id, code) do nothing
    returning 1
  )
  select (select count(*)::int from selection), (select count(*)::int from insere)
    into v_total, v_imported;

  return jsonb_build_object(
    'ok', true,
    'imported', v_imported,
    'total', v_total,
    'client_id', v_client,
    'activite', p_activite,
    'tva', p_tva
  );
end;
$$;

revoke execute on function public.importer_pack_patisserie_dz(text, text) from public, anon;
grant execute on function public.importer_pack_patisserie_dz(text, text) to authenticated, service_role;

insert into public.app_schema_version (id, version)
values (1, 57)
on conflict (id) do update
  set version = greatest(public.app_schema_version.version, excluded.version);

-- ===== 58-durcissement-forensique-prod.sql =====
-- =====================================================================
-- Migration 58 — Durcissement forensique production (P0/P1).
--
-- Corrige sans réécrire les migrations 01..57 déjà appliquées :
--   1. `enregistrer_avoir` / `enregistrer_avoir_article` : verrou `FOR UPDATE`
--      sur `ventes` (anti double-remboursement TOCTOU), choix explicite
--      d'article sur ticket multiproduit, formule TTC alignée sur
--      `vendre_panier`, garde module `caisse` et date `Africa/Algiers`.
--   2. `valider_tiroir_jour` : garde module `cloture`, verrou consultatif
--      anti-course sur `max(revision) + 1`, déduction des avoirs espèces
--      du jour dans l'attendu vendeur, date `Africa/Algiers`.
--   3. `credits_clients` & `avoirs` : policies restrictives `module_guard_*`
--      (`caisse`), garde module sur `enregistrer_reglement_credit`, trigger
--      d'intégrité empêchant un vendeur de forger `statut`/`reglements`/`cree_par`
--      à l'insertion et soldant automatiquement si `montant_regle_da >= montant_total_da`.
--   4. Traçabilité & Loi 18-07 : triggers `journal_audit` sur `credits_clients`
--      et `transferts`, inclusion de `credits_clients` dans
--      `exporter_donnees_personnelles()`, `anonymiser_client()` et nouvelle
--      RPC `anonymiser_credit_client()`.
--   5. Provisioning & licence admin (`service_role` uniquement) :
--      `provisionner_espace_patisserie_admin` (transaction unique) et
--      `master_maj_licence_admin` (incrément atomique de `license_version`).
--
-- Additive only. Rejouable. Version de schéma -> 58.
-- =====================================================================

-- ---------------------------------------------------------------------------
-- 1. Avoirs & retours : verrou FOR UPDATE + multi-article + TTC aligné + module
-- ---------------------------------------------------------------------------
create or replace function public.enregistrer_avoir_article(
  p_vente_id uuid,
  p_mode text,
  p_motif text,
  p_qte numeric,
  p_article_id uuid default null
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
  v_vente record;
  v_article record;
  v_article_cible uuid;
  v_vendu numeric := 0;
  v_deja numeric := 0;
  v_qte numeric := round(coalesce(p_qte, 0), 4);
  v_motif text := btrim(coalesce(p_motif, ''));
  v_lot_id uuid;
  v_pu numeric := 0;
  v_tva numeric := 0;
  v_ht numeric := 0;
  v_ttc numeric := 0;
  v_lot_cree boolean := false;
  v_numero text;
  v_avoir uuid;
  v_today date := (now() at time zone 'Africa/Algiers')::date;
begin
  if v_auth is null then
    raise exception 'Non authentifie.';
  end if;

  if public.patisgest_mon_role() = 'labo' then
    raise exception 'Reserve au comptoir.' using errcode = '42501';
  end if;
  perform public.patisgest_exiger_modules(array['caisse']);

  select u.client_id, u.role::text, u.email into v_client, v_role, v_email
    from public.utilisateurs u
   where u.auth_user_id = v_auth
   limit 1;
  if v_client is null then
    raise exception 'Compte introuvable.';
  end if;
  if v_role not in ('proprietaire', 'vendeur') then
    raise exception 'Role non autorise a enregistrer un avoir.' using errcode = '42501';
  end if;

  if p_mode is null or p_mode not in ('remise_en_stock', 'destruction') then
    raise exception 'Mode d''avoir invalide : remise en stock ou destruction.';
  end if;
  if length(v_motif) < 3 or length(v_motif) > 500 then
    raise exception 'Motif obligatoire (3 a 500 caracteres).';
  end if;
  if v_qte <= 0 or v_qte > 100000000 then
    raise exception 'Quantite d''avoir invalide.';
  end if;
  if p_vente_id is null then
    raise exception 'Vente obligatoire.';
  end if;

  -- Verrou de ligne sur la vente : sérialise les avoirs concurrents sur un même ticket.
  select v.id, v.client_id, v.site_id, v.lignes into v_vente
    from public.ventes v
   where v.id = p_vente_id
   for update;
  if v_vente.id is null then
    raise exception 'Vente introuvable.';
  end if;
  if v_vente.client_id <> v_client then
    raise exception 'Vente hors perimetre.';
  end if;

  if p_article_id is not null then
    select (l->>'articleId')::uuid into v_article_cible
      from jsonb_array_elements(v_vente.lignes) l
     where (l->>'articleId')::uuid = p_article_id
     limit 1;
    if v_article_cible is null then
      raise exception 'Article absent de cette vente.';
    end if;
  else
    select (l->>'articleId')::uuid into v_article_cible
      from jsonb_array_elements(v_vente.lignes) l
     limit 1;
    if v_article_cible is null then
      raise exception 'Vente sans ligne : avoir impossible.';
    end if;
  end if;

  select a.id, a.client_id, a.nom into v_article
    from public.articles a
   where a.id = v_article_cible;
  if v_article.client_id is null or v_article.client_id <> v_client then
    raise exception 'Article de la vente hors perimetre.';
  end if;

  select coalesce(sum((l->>'qty')::numeric), 0) into v_vendu
    from jsonb_array_elements(v_vente.lignes) l
   where (l->>'articleId')::uuid = v_article.id;

  select coalesce(sum(a.qte), 0) into v_deja
    from public.avoirs a
   where a.vente_id = v_vente.id and a.article_id = v_article.id;

  if v_deja + v_qte > v_vendu then
    raise exception 'Quantite d''avoir superieure a la quantite vendue (% vendu, % deja rendu).',
      v_vendu, v_deja;
  end if;

  if p_mode = 'remise_en_stock' then
    select (lot->>'lotId')::uuid into v_lot_id
      from jsonb_array_elements(v_vente.lignes) l,
           lateral jsonb_array_elements(coalesce(l->'lots', '[]'::jsonb)) lot
     where (l->>'articleId')::uuid = v_article.id
     limit 1;

    if v_lot_id is not null then
      perform 1 from public.lots l
       where l.id = v_lot_id and l.client_id = v_client and l.site_id = v_vente.site_id
       for update;
      if not found then
        v_lot_id := null;
      end if;
    end if;

    if v_lot_id is not null then
      update public.lots l
         set qte_rest = l.qte_rest + v_qte
       where l.id = v_lot_id;
    else
      v_numero := 'RET-' || to_char(now() at time zone 'Africa/Algiers', 'YYMMDDHH24MISS') || '-' ||
                  substr(md5(v_auth::text || clock_timestamp()::text || gen_random_uuid()::text), 1, 6);
      insert into public.lots (client_id, article_id, site_id, numero, qte_init, qte_rest, pu, date_reception, ref)
      values (v_client, v_article.id, v_vente.site_id, v_numero, v_qte, v_qte, 0, v_today, 'Retour client')
      returning id into v_lot_id;
      v_lot_cree := true;
    end if;

    insert into public.mouvements (client_id, article_id, lot_id, site_id, type, qte, pu, ref, motif)
    values (v_client, v_article.id, v_lot_id, v_vente.site_id, 'avoir_remise', v_qte, 0,
            p_vente_id::text, 'Retour client : ' || v_motif);
  else
    insert into public.mouvements (client_id, article_id, lot_id, site_id, type, qte, pu, ref, motif)
    values (v_client, v_article.id, null, v_vente.site_id, 'avoir_destruction', -v_qte, 0,
            p_vente_id::text, 'Destruction : ' || v_motif);
  end if;

  select coalesce((l->>'pu')::numeric, 0), coalesce((l->>'tva')::numeric, 0)
    into v_pu, v_tva
    from jsonb_array_elements(v_vente.lignes) l
   where (l->>'articleId')::uuid = v_article.id
   limit 1;
  v_pu := coalesce(v_pu, 0);
  v_tva := coalesce(v_tva, 0);
  -- Aligné sur `vendre_panier` (migration 53) : arrondi direct sur qte * pu * (1 + tva/100).
  v_ht := round(v_qte * v_pu, 2);
  v_ttc := round(v_qte * v_pu * (1 + v_tva / 100), 2);

  v_numero := 'AV-' || to_char(now() at time zone 'Africa/Algiers', 'YYMMDDHH24MISS') || '-' ||
              substr(md5(v_auth::text || clock_timestamp()::text || gen_random_uuid()::text), 1, 6);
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
$fn$;

revoke all on function public.enregistrer_avoir_article(uuid, text, text, numeric, uuid) from public, anon;
grant execute on function public.enregistrer_avoir_article(uuid, text, text, numeric, uuid) to authenticated, service_role;

-- Compatibilité stricte 4 arguments : délègue au corps verrouillé ci-dessus.
create or replace function public.enregistrer_avoir(
  p_vente_id uuid,
  p_mode text,
  p_motif text,
  p_qte numeric
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $fn$
declare
  v_today date := (now() at time zone 'Africa/Algiers')::date;
begin
  perform v_today;
  return public.enregistrer_avoir_article(p_vente_id, p_mode, p_motif, p_qte, null);
end;
$fn$;

revoke all on function public.enregistrer_avoir(uuid, text, text, numeric) from public, anon;
grant execute on function public.enregistrer_avoir(uuid, text, text, numeric) to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 2. Clôture tiroir : garde module `cloture`, verrou révision, avoirs espèces
-- ---------------------------------------------------------------------------
create or replace function public.valider_tiroir_jour(
  p_date date,
  p_site_id uuid,
  p_fond_initial numeric,
  p_especes_comptees numeric,
  p_attendu numeric default 0,
  p_note text default ''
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
  v_site_client uuid;
  v_existing int;
  v_revision int;
  v_ventes_especes numeric := 0;
  v_avoirs_especes numeric := 0;
  v_attendu_effectif numeric;
  v_bilan jsonb;
  v_id uuid;
  v_today date := (now() at time zone 'Africa/Algiers')::date;
begin
  if v_auth is null then raise exception 'Non authentifie.'; end if;
  select u.client_id, u.role::text into v_client, v_role
    from public.utilisateurs u where u.auth_user_id = v_auth limit 1;
  if v_client is null then raise exception 'Compte introuvable.'; end if;
  if v_role not in ('proprietaire', 'vendeur') then
    raise exception 'Comptage tiroir reserve au comptoir.' using errcode = '42501';
  end if;
  perform public.patisgest_exiger_modules(array['cloture']);

  if p_date is null or p_date > v_today then raise exception 'Date invalide.'; end if;
  if p_site_id is null then raise exception 'Site obligatoire.'; end if;
  if p_fond_initial is null or p_fond_initial < 0 then raise exception 'Fond initial invalide.'; end if;
  if p_especes_comptees is null or p_especes_comptees < 0 then raise exception 'Montant compte invalide.'; end if;

  select s.client_id into v_site_client from public.sites s where s.id = p_site_id;
  if v_site_client is distinct from v_client then raise exception 'Site hors perimetre.'; end if;
  if not public.patisgest_site_autorise(p_site_id) then
    raise exception 'Site non autorise.' using errcode = '42501';
  end if;

  -- Sérialise les validations simultanées pour (tenant, site, date) -> révision sans collision.
  perform pg_advisory_xact_lock(
    hashtextextended(v_client::text || ':tiroir:' || p_site_id::text || ':' || p_date::text, 0)
  );

  if v_role = 'vendeur' then
    select coalesce(sum(v.total_ttc), 0) into v_ventes_especes
      from public.ventes v
     where v.client_id = v_client
       and v.site_id = p_site_id
       and v.date_vente = p_date
       and coalesce(v.mode_paiement, 'especes') = 'especes';

    select coalesce(sum(a.total_ttc), 0) into v_avoirs_especes
      from public.avoirs a
      join public.ventes v on v.id = a.vente_id
     where a.client_id = v_client
       and a.site_id = p_site_id
       and (a.cree_le at time zone 'Africa/Algiers')::date = p_date
       and coalesce(v.mode_paiement, 'especes') = 'especes';

    v_attendu_effectif := round((v_ventes_especes - v_avoirs_especes)::numeric, 2);
  else
    v_attendu_effectif := coalesce(p_attendu, 0);
  end if;

  select coalesce(max(c.revision), 0) into v_existing
    from public.clotures c
   where c.client_id = v_client and c.site_id = p_site_id and c.date_cloture = p_date;
  v_revision := v_existing + 1;

  v_bilan := jsonb_build_object(
    'fond_ouverture', round(p_fond_initial::numeric, 2),
    'especes_attendues', round(v_attendu_effectif::numeric, 2),
    'especes_comptees', round(p_especes_comptees::numeric, 2),
    'ecart', round((p_especes_comptees - (p_fond_initial + v_attendu_effectif))::numeric, 2),
    'note', left(trim(coalesce(p_note, '')), 250),
    'source', case when v_role = 'vendeur' then 'vendeur_aveugle' else 'dashboard_rapide' end,
    'valide_at', now()
  );

  insert into public.clotures (client_id, date_cloture, site_id, revision, lignes, caisse_bilan)
  values (v_client, p_date, p_site_id, v_revision, '[]'::jsonb, v_bilan)
  returning id into v_id;

  if v_role = 'vendeur' then
    return jsonb_build_object('id', v_id, 'revision', v_revision, 'blind', true);
  end if;
  return jsonb_build_object('id', v_id, 'revision', v_revision, 'caisse_bilan', v_bilan);
end;
$$;

revoke all on function public.valider_tiroir_jour(date, uuid, numeric, numeric, numeric, text) from public, anon;
grant execute on function public.valider_tiroir_jour(date, uuid, numeric, numeric, numeric, text) to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 3. Crédits clients & avoirs : gardes modules `caisse` + intégrité + audit
-- ---------------------------------------------------------------------------
create or replace function public.enregistrer_reglement_credit(
  p_credit_id uuid,
  p_montant_da numeric,
  p_note text default ''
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
  v_row public.credits_clients%rowtype;
  v_new_regle numeric(12,2);
  v_new_statut text;
  v_entry jsonb;
begin
  if v_auth is null then raise exception 'Non authentifie.'; end if;
  select u.client_id, u.role::text into v_client, v_role
    from public.utilisateurs u where u.auth_user_id = v_auth limit 1;
  if v_client is null then raise exception 'Compte introuvable.'; end if;
  if v_role not in ('proprietaire', 'vendeur') then
    raise exception 'Role non autorise.' using errcode = '42501';
  end if;
  perform public.patisgest_exiger_modules(array['caisse']);
  if p_montant_da is null or p_montant_da <= 0 then raise exception 'Montant invalide.'; end if;

  select * into v_row
    from public.credits_clients
   where id = p_credit_id and client_id = v_client
   for update;

  if not found then raise exception 'Credit introuvable.'; end if;
  if v_row.statut <> 'ouvert' then raise exception 'Ce credit est deja solde ou annule.'; end if;

  v_new_regle := round((v_row.montant_regle_da + p_montant_da)::numeric, 2);
  if v_new_regle > v_row.montant_total_da then
    raise exception 'Le montant depasse le reste a payer.';
  end if;

  v_new_statut := case when v_new_regle >= v_row.montant_total_da then 'solde' else 'ouvert' end;
  v_entry := jsonb_build_object(
    'montant_da', round(p_montant_da::numeric, 2),
    'note', left(trim(coalesce(p_note, '')), 200),
    'at', now(),
    'par', v_auth
  );

  update public.credits_clients
     set montant_regle_da = v_new_regle,
         statut = v_new_statut,
         reglements = reglements || jsonb_build_array(v_entry),
         updated_at = now()
   where id = v_row.id;

  return jsonb_build_object(
    'id', v_row.id,
    'montant_regle_da', v_new_regle,
    'reste_da', round((v_row.montant_total_da - v_new_regle)::numeric, 2),
    'statut', v_new_statut
  );
end;
$$;

revoke all on function public.enregistrer_reglement_credit(uuid, numeric, text) from public, anon;
grant execute on function public.enregistrer_reglement_credit(uuid, numeric, text) to authenticated, service_role;

-- Policies restrictives de module sur `avoirs` et `credits_clients` (alignées sur migration 23).
drop policy if exists module_guard_select on public.avoirs;
create policy module_guard_select on public.avoirs
  as restrictive for select to authenticated
  using (public.patisgest_module_autorise('caisse'));

drop policy if exists module_guard_select on public.credits_clients;
create policy module_guard_select on public.credits_clients
  as restrictive for select to authenticated
  using (public.patisgest_module_autorise('caisse'));

drop policy if exists module_guard_insert on public.credits_clients;
create policy module_guard_insert on public.credits_clients
  as restrictive for insert to authenticated
  with check (public.patisgest_module_autorise('caisse'));

drop policy if exists module_guard_update on public.credits_clients;
create policy module_guard_update on public.credits_clients
  as restrictive for update to authenticated
  using (public.patisgest_module_autorise('caisse'))
  with check (public.patisgest_module_autorise('caisse'));

drop policy if exists module_guard_delete on public.credits_clients;
create policy module_guard_delete on public.credits_clients
  as restrictive for delete to authenticated
  using (public.patisgest_module_autorise('caisse'));

-- Trigger d'intégrité `credits_clients` : empêche la forge à l'insertion vendeur
-- et maintient `statut = 'solde'` cohérent lorsque `montant_total_da` est ajusté.
create or replace function public.patisgest_credits_clients_integrite()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_role text := public.patisgest_mon_role();
  v_uid uuid := auth.uid();
begin
  if tg_op = 'INSERT' then
    if v_uid is not null then
      new.cree_par := v_uid;
    end if;
    if v_role = 'vendeur' then
      if new.statut = 'annule' then
        raise exception 'Seul le proprietaire peut annuler un credit.' using errcode = '42501';
      end if;
      new.statut := case when new.montant_regle_da >= new.montant_total_da then 'solde' else 'ouvert' end;
      if new.montant_regle_da > 0 then
        new.reglements := jsonb_build_array(
          jsonb_build_object(
            'montant_da', round(new.montant_regle_da::numeric, 2),
            'note', 'Avance initiale',
            'at', now(),
            'par', v_uid
          )
        );
      else
        new.reglements := '[]'::jsonb;
      end if;
    end if;
  elsif tg_op = 'UPDATE' then
    if new.statut = 'ouvert' and new.montant_regle_da >= new.montant_total_da then
      new.statut := 'solde';
    end if;
  end if;
  return new;
end;
$$;

revoke all on function public.patisgest_credits_clients_integrite() from public, anon, authenticated;

drop trigger if exists credits_clients_integrite on public.credits_clients;
create trigger credits_clients_integrite
  before insert or update on public.credits_clients
  for each row execute function public.patisgest_credits_clients_integrite();

-- ---------------------------------------------------------------------------
-- 4. Journal d'audit (`credits_clients`, `transferts`) & Loi 18-07 complète
-- ---------------------------------------------------------------------------
do $audit$
begin
  if exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
              where n.nspname = 'public' and p.proname = 'patisgest_audit_ligne') then
    drop trigger if exists audit_credits_clients on public.credits_clients;
    create trigger audit_credits_clients
      after insert or update or delete on public.credits_clients
      for each row execute function public.patisgest_audit_ligne();

    if to_regclass('public.transferts') is not null then
      drop trigger if exists audit_transferts on public.transferts;
      create trigger audit_transferts
        after insert or update or delete on public.transferts
        for each row execute function public.patisgest_audit_ligne();
    end if;
  end if;
end
$audit$;

create or replace function public.exporter_donnees_personnelles()
returns jsonb
language plpgsql
security definer
set search_path = ''
as $fn$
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
$fn$;

revoke all on function public.exporter_donnees_personnelles() from public, anon;
grant execute on function public.exporter_donnees_personnelles() to authenticated;

create or replace function public.anonymiser_client(
  p_numero_commande text,
  p_motif text,
  p_reference text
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

  if v_tel is not null and length(v_tel) >= 8 then
    update public.credits_clients cc
       set nom_debiteur = 'Client anonymise (' || v_ref || ')',
           telephone = '',
           updated_at = now()
     where cc.client_id = v_client
       and regexp_replace(coalesce(cc.telephone, ''), '\D', '', 'g') = v_tel;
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
$fn$;

revoke all on function public.anonymiser_client(text, text, text) from public, anon;
grant execute on function public.anonymiser_client(text, text, text) to authenticated;

create or replace function public.anonymiser_credit_client(
  p_credit_id uuid,
  p_motif text,
  p_reference text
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
  v_motif text := btrim(coalesce(p_motif, ''));
  v_ref text := btrim(coalesce(p_reference, ''));
  v_n integer := 0;
  v_demande uuid;
begin
  if v_auth is null then raise exception 'Non authentifie.'; end if;
  select u.client_id, u.role::text into v_client, v_role
    from public.utilisateurs u where u.auth_user_id = v_auth limit 1;
  if v_client is null then raise exception 'Compte introuvable.'; end if;
  if v_role <> 'proprietaire' then raise exception 'Anonymisation reservee au proprietaire.'; end if;
  if p_credit_id is null then raise exception 'Credit obligatoire.'; end if;
  if length(v_motif) < 3 then raise exception 'Motif obligatoire.'; end if;
  if length(v_ref) < 3 then raise exception 'Reference de la demande obligatoire.'; end if;

  update public.credits_clients cc
     set nom_debiteur = 'Client anonymise (' || v_ref || ')',
         telephone = '',
         updated_at = now()
   where cc.client_id = v_client and cc.id = p_credit_id;
  get diagnostics v_n = row_count;
  if v_n = 0 then raise exception 'Credit introuvable.'; end if;

  insert into public.demandes_donnees (client_id, reference, type, motif, cible, lignes_affectees, acteur_id)
  values (v_client, v_ref, 'anonymisation', v_motif, 'credit:' || p_credit_id::text, v_n, v_auth)
  on conflict (client_id, reference) do update set lignes_affectees = excluded.lignes_affectees
  returning id into v_demande;

  if exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
              where n.nspname = 'public' and p.proname = 'patisgest_journaliser') then
    execute $trace$
      select public.patisgest_journaliser($1, $2, $3, $4, $5)
    $trace$ using v_client, 'donnees_personnelles.anonymisation_credit', 'demandes_donnees',
                 v_demande, jsonb_build_object('operation', 'ANONYMIZATION');
  end if;

  return jsonb_build_object(
    'demande_id', v_demande,
    'reference', v_ref,
    'lignes_affectees', v_n
  );
end;
$fn$;

revoke all on function public.anonymiser_credit_client(uuid, text, text) from public, anon;
grant execute on function public.anonymiser_credit_client(uuid, text, text) to authenticated;

-- ---------------------------------------------------------------------------
-- 5. RPCs atomiques d'administration (`service_role` uniquement)
-- ---------------------------------------------------------------------------
create or replace function public.provisionner_espace_patisserie_admin(
  p_auth_user_id uuid,
  p_nom_etab text,
  p_nom_prop text,
  p_email text,
  p_telephone text default null,
  p_duree_essai integer default 90,
  p_mode_gratuit boolean default false
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_now timestamptz := now();
  v_duree integer := least(90, greatest(60, coalesce(p_duree_essai, 90)));
  v_fin timestamptz := v_now + make_interval(days => v_duree);
  v_client_id uuid;
  v_site_labo uuid;
  v_site_boutique uuid;
  v_util_id uuid;
begin
  if p_auth_user_id is null then raise exception 'Utilisateur Auth obligatoire.'; end if;
  if length(btrim(coalesce(p_nom_etab, ''))) < 2 then raise exception 'Nom etablissement invalide.'; end if;
  if length(btrim(coalesce(p_nom_prop, ''))) < 2 then raise exception 'Nom proprietaire invalide.'; end if;
  if position('@' in coalesce(p_email, '')) < 2 then raise exception 'Email invalide.'; end if;

  insert into public.clients (
    nom, telephone, offre, statut_abonnement,
    essai_duree_jours, essai_debut_at, essai_fin_at,
    paye_at, paye_par_master
  )
  values (
    btrim(p_nom_etab),
    nullif(btrim(coalesce(p_telephone, '')), ''),
    'solo',
    case when coalesce(p_mode_gratuit, false) then 'paye' else 'essai' end,
    v_duree,
    v_now,
    v_fin,
    case when coalesce(p_mode_gratuit, false) then v_now else null end,
    case when coalesce(p_mode_gratuit, false) then 'mode-gratuit' else null end
  )
  returning id into v_client_id;

  insert into public.sites (client_id, nom, type)
  values (v_client_id, 'Laboratoire', 'laboratoire')
  returning id into v_site_labo;

  insert into public.sites (client_id, nom, type)
  values (v_client_id, 'Boutique', 'boutique')
  returning id into v_site_boutique;

  insert into public.utilisateurs (
    auth_user_id, client_id, email, nom, role, telephone, last_seen_at
  )
  values (
    p_auth_user_id,
    v_client_id,
    lower(btrim(p_email)),
    btrim(p_nom_prop),
    'proprietaire',
    nullif(btrim(coalesce(p_telephone, '')), ''),
    v_now
  )
  returning id into v_util_id;

  insert into public.equipe_sites (utilisateur_id, site_id)
  values (v_util_id, v_site_labo), (v_util_id, v_site_boutique);

  return jsonb_build_object(
    'client_id', v_client_id,
    'utilisateur_id', v_util_id,
    'site_labo_id', v_site_labo,
    'site_boutique_id', v_site_boutique,
    'essai_fin_at', v_fin
  );
end;
$$;

revoke all on function public.provisionner_espace_patisserie_admin(uuid, text, text, text, text, integer, boolean)
  from public, anon, authenticated;
grant execute on function public.provisionner_espace_patisserie_admin(uuid, text, text, text, text, integer, boolean)
  to service_role;

create or replace function public.master_maj_licence_admin(
  p_client_id uuid,
  p_action text,
  p_duree_essai integer default null,
  p_statut text default null,
  p_master_email text default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_row record;
  v_duree integer;
  v_fin timestamptz;
  v_next_ver integer;
begin
  if p_client_id is null then raise exception 'Client obligatoire.'; end if;

  select c.id, c.essai_debut_at, coalesce(c.license_version, 1) as license_version
    into v_row
    from public.clients c
   where c.id = p_client_id
   for update;
  if v_row.id is null then raise exception 'Client introuvable.'; end if;

  v_next_ver := v_row.license_version + 1;

  if p_action = 'duree_essai' then
    v_duree := least(90, greatest(60, coalesce(p_duree_essai, 90)));
    v_fin := coalesce(v_row.essai_debut_at, now()) + make_interval(days => v_duree);
    update public.clients
       set essai_duree_jours = v_duree,
           essai_fin_at = v_fin,
           license_version = v_next_ver
     where id = p_client_id;
  elsif p_action = 'marquer_paye' then
    update public.clients
       set statut_abonnement = 'paye',
           paye_at = now(),
           paye_par_master = nullif(btrim(coalesce(p_master_email, '')), ''),
           license_version = v_next_ver
     where id = p_client_id;
  elsif p_action = 'changer_statut' then
    if p_statut not in ('essai', 'paye', 'suspendu') then
      raise exception 'Statut invalide.';
    end if;
    update public.clients
       set statut_abonnement = p_statut,
           license_version = v_next_ver
     where id = p_client_id;
  else
    raise exception 'Action licence invalide.';
  end if;

  return jsonb_build_object('client_id', p_client_id, 'license_version', v_next_ver);
end;
$$;

revoke all on function public.master_maj_licence_admin(uuid, text, integer, text, text)
  from public, anon, authenticated;
grant execute on function public.master_maj_licence_admin(uuid, text, integer, text, text)
  to service_role;

-- ---------------------------------------------------------------------------
-- 6. Version de schéma -> 58
-- ---------------------------------------------------------------------------
insert into public.app_schema_version (id, version)
values (1, 58)
on conflict (id) do update
  set version = greatest(public.app_schema_version.version, excluded.version),
      applique_le = now();

-- ===== 59-correctifs-audit-forensique.sql =====
-- =====================================================================
-- Migration 59 — Correctifs de l'audit forensique (vague P0-A).
--
-- Regroupe les correctifs SQL prioritaires des rapports S01..S20 :
--   1. Confidentialité par rôle : le vendeur ne lit plus les coûts, salaires,
--      recettes, clôtures ni ventes (S03-F001) ; le labo ne lit plus les
--      avoirs (S03-F003).
--   2. Trigger `patisgest_articles_labo_sans_prix` : un UPDATE par le labo
--      préserve les prix existants au lieu de les remettre à 0 (S03-F002).
--   3. Multi-sites : `vendre_panier` et `enregistrer_avoir_article` exigent
--      `patisgest_site_autorise()` (S03-F004, S07-F002) ; un avoir ne remet
--      plus en stock dans un lot bloqué ou périmé (S03-F006).
--   4. Alertes patron : insertion strictement non approuvée et non usurpée
--      (S19-F002).
--   5. Vitrine : les RPC de commande ne sont plus appelables par `anon`
--      (S04-F001) — le serveur Next.js passe par le client service_role.
--   6. Médias : `recettes_libres.photo_url` n'accepte plus d'URL externe ni
--      de data:image SVG (S12-F004).
--   7. Unicité des lots insensible à la casse et aux espaces (S08-F001).
--   8. `creer_of` : verrou consultatif, comparaison stricte du contenu et
--      contrôle de site (S07-F001).
--   9. Sauvegarde/restauration : 6 tables métier réintégrées et client_id
--      obligatoire sur chaque ligne (S18-F001) ; `journal_audit` reste
--      volontairement exclu (piste d'audit non restaurable).
--  10. Loi 18-07 : export étendu et anonymisation insensible au format du
--      téléphone (S19-F003).
--
-- Reste hors de cette migration (voir PLAN-AUDIT) :
--   * S03-F003 (recettes_libres) : le masquage des prix suppose une vue
--     dédiée + adaptation de l'écran Recettes (P1).
--   * S08-F001 (bon fournisseur nommé « TR-… ») : demande une colonne dédiée
--     aux miroirs de transfert (P2).
--
-- Additive only. Rejouable. Version de schéma -> 59.
-- =====================================================================

do $$ begin
  if to_regclass('public.app_schema_version') is null then
    raise exception 'Migration 59 : table app_schema_version absente (migration 35 requise).';
  end if;
end $$;

-- ---------------------------------------------------------------------------
-- 1. Confidentialité vendeur : aucune lecture directe des tables financières.
-- ---------------------------------------------------------------------------
do $$ declare t text; begin
  foreach t in array array[
    'parametres_couts','historique_prix','bons_commande','recette_versions',
    'clotures','z_imports','ventes','avoirs'
  ] loop
    execute format('drop policy if exists %I on public.%I', 'vendeur_sans_couts_' || t, t);
    execute format(
      'create policy %I on public.%I as restrictive for select to authenticated using (public.patisgest_mon_role() <> %L)',
      'vendeur_sans_couts_' || t, t, 'vendeur'
    );
  end loop;
end $$;

-- Le labo ne lit plus les avoirs (montants remboursés, prix d'achat figés).
do $$ declare t text; begin
  foreach t in array array['avoirs'] loop
    execute format('drop policy if exists %I on public.%I', 'labo_sans_finance_' || t, t);
    execute format(
      'create policy %I on public.%I as restrictive for select to authenticated using (public.patisgest_mon_role() <> %L)',
      'labo_sans_finance_' || t, t, 'labo'
    );
  end loop;
end $$;

-- ---------------------------------------------------------------------------
-- 2. Trigger articles : un UPDATE du labo ne détruit plus les prix de vente.
-- ---------------------------------------------------------------------------
create or replace function public.patisgest_articles_labo_sans_prix()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if public.patisgest_mon_role() = 'labo' then
    if tg_op = 'INSERT' then
      new.pv_ht := 0;
      new.tva := 0;
    else
      -- Le labo peut modifier seuil, allergènes, DLC… jamais le prix.
      new.pv_ht := old.pv_ht;
      new.tva := old.tva;
    end if;
  end if;
  return new;
end
$$;
revoke all on function public.patisgest_articles_labo_sans_prix() from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 2 bis. Rattrapage d'affectation de sites.
--
-- La 59 rend `patisgest_site_autorise()` obligatoire dans la caisse. Or
-- `equipe_sites` (migration 50) n'a jamais été alimenté : sans ce rattrapage,
-- tous les vendeurs existants seraient refusés à la première vente après
-- déploiement. On affecte donc, UNE SEULE FOIS, chaque membre qui n'a AUCUNE
-- affectation à tous les sites compatibles de son établissement (le vendeur
-- uniquement sur les boutiques). Le propriétaire peut ensuite restreindre
-- depuis Paramètres ; une affectation existante n'est jamais modifiée.
-- ---------------------------------------------------------------------------
insert into public.equipe_sites (utilisateur_id, site_id)
select u.id, s.id
  from public.utilisateurs u
  join public.sites s on s.client_id = u.client_id
 where u.role in ('labo', 'vendeur')
   and (u.role <> 'vendeur' or s.type = 'boutique')
   and not exists (select 1 from public.equipe_sites a where a.utilisateur_id = u.id)
on conflict do nothing;

-- ---------------------------------------------------------------------------
-- 3. Alertes patron : insertion non approuvée, non usurpée, sans DELETE.
-- ---------------------------------------------------------------------------
revoke delete on public.notifications_patron from authenticated;

drop policy if exists notifications_patron_insert on public.notifications_patron;
create policy notifications_patron_insert on public.notifications_patron
  for insert to authenticated
  with check (
    client_id = public.patisgest_mon_client()
    and public.patisgest_mon_role() in ('proprietaire', 'labo', 'vendeur')
    and auteur_id = auth.uid()
    and traite_statut = 'en_attente'
    and traite_par is null
    and traite_at is null
    and prix_final_da is null
  );

-- ---------------------------------------------------------------------------
-- 4. Vitrine : plus aucune RPC de commande ouverte à `anon`.
--    L'action Next.js serveur appelle ces RPC avec le client service_role.
-- ---------------------------------------------------------------------------
revoke all on function public.patisgest_verifier_source_vitrine(text, text)
  from public, anon, authenticated;
grant execute on function public.patisgest_verifier_source_vitrine(text, text)
  to service_role;

revoke all on function public.patisgest_demander_commande(text, text, text, text, date, integer, text, text)
  from public, anon, authenticated;
grant execute on function public.patisgest_demander_commande(text, text, text, text, date, integer, text, text)
  to service_role;

-- ---------------------------------------------------------------------------
-- 5. Photo des recettes libres : chemin livré ou data-URL binaire bornée.
-- ---------------------------------------------------------------------------
alter table public.recettes_libres
  drop constraint if exists recettes_libres_photo_url_check;
alter table public.recettes_libres
  add constraint recettes_libres_photo_url_check
  check (
    photo_url is null
    or (
      char_length(photo_url) <= 220000
      and (
        photo_url ~ '^/(recettes|apparence)/[a-z0-9-]+\.(webp|jpg|jpeg|png)$'
        or photo_url ~ '^data:image/(jpeg|png|webp);base64,[A-Za-z0-9+/]+=*$'
      )
    )
  );

-- ---------------------------------------------------------------------------
-- 6. Unicité des réceptions : insensible à la casse et aux espaces, et
--    fondée sur une colonne dédiée aux miroirs de transfert (S08-F001).
--
-- Avant : l'index excluait les lignes dont `ref` commençait par `TR-`. Or
-- `ref` est une référence LIBRE saisie à la réception (numéro de bon du
-- fournisseur) : un lot reçu sous la référence « TR-1A2B3C4D » échappait à
-- l'unicité, et deux réceptions identiques passaient. Le préfixe est donc
-- remplacé par la colonne `miroir_transfert`, que seule la RPC de transfert
-- renseigne.
-- ---------------------------------------------------------------------------
alter table public.lots
  add column if not exists miroir_transfert boolean not null default false;

-- Rattrapage : les miroirs créés par `transferer_article` portent exactement
-- `TR-` suivi de 8 caractères hexadécimaux (générateur des migrations 08/21).
update public.lots
   set miroir_transfert = true
 where not miroir_transfert
   and ref ~ '^TR-[0-9A-F]{8}$';

do $$ declare v_doublon int; begin
  select count(*) into v_doublon from (
    select 1
      from public.lots
     where not miroir_transfert
     group by client_id, article_id, site_id, lower(btrim(numero))
    having count(*) > 1
  ) d;
  if v_doublon > 0 then
    raise exception 'Migration 59 refusee : % doublon(s) de lot a la casse pres. Corriger les donnees avant de contraindre.', v_doublon
      using errcode = 'P0001';
  end if;
end $$;

drop index if exists public.lots_reception_unique;
create unique index lots_reception_unique
  on public.lots (client_id, article_id, site_id, lower(btrim(numero)))
  where not miroir_transfert;

comment on index public.lots_reception_unique is
  'RI-04 : un lot reçu directement est unique par (client, article, site, numéro) — comparaison insensible à la casse et aux espaces depuis la migration 59. Les miroirs de transfert (colonne miroir_transfert) en sont exclus, pas les références commençant par TR-.';

-- ---------------------------------------------------------------------------
-- 7. `vendre_panier` : contrôle du site autorisé.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.vendre_panier(p_site_id uuid, p_lignes jsonb, p_ticket text, p_mode_paiement text DEFAULT 'especes'::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_auth uuid := auth.uid();
  v_client uuid;
  v_role text;
  v_site_client uuid;
  v_ticket text := trim(coalesce(p_ticket, ''));
  v_mode text := coalesce(nullif(trim(coalesce(p_mode_paiement, '')), ''), 'especes');
  v_existing record;
  v_sale_id uuid;
  v_numero text;
  v_item record;
  v_art record;
  v_remaining numeric;
  v_line_missing numeric;
  v_missing_total numeric := 0;
  v_take numeric;
  v_line_ht numeric;
  v_line_ttc numeric;
  v_total_ht numeric := 0;
  v_total_ttc numeric := 0;
  v_consumed jsonb;
  v_all_lots jsonb := '[]'::jsonb;
  v_lignes_out jsonb := '[]'::jsonb;
  v_manquants jsonb := '[]'::jsonb;
  v_demande jsonb;
  v_stocke jsonb;
  r record;
begin if public.patisgest_mon_role() = 'labo' then raise exception 'Reserve au comptoir.' using errcode = '42501'; end if; perform public.patisgest_exiger_modules(string_to_array('caisse', '|'));
  if v_auth is null then raise exception 'Non authentifie.'; end if;
  if p_site_id is null then raise exception 'Site obligatoire.'; end if;
  if length(v_ticket) < 1 or length(v_ticket) > 80 then
    raise exception 'Ticket invalide.';
  end if;
  if v_mode not in ('especes', 'cheque_virement') then
    raise exception 'Mode de reglement invalide.';
  end if;
  if p_lignes is null or jsonb_typeof(p_lignes) <> 'array'
     or jsonb_array_length(p_lignes) < 1 or jsonb_array_length(p_lignes) > 50 then
    raise exception 'Le panier doit contenir entre 1 et 50 produits.';
  end if;

  select u.client_id, u.role::text into v_client, v_role
    from public.utilisateurs u where u.auth_user_id = v_auth limit 1;
  if v_client is null then raise exception 'Compte introuvable.'; end if;
  if v_role not in ('proprietaire', 'labo', 'vendeur') then
    raise exception 'Role non autorise a vendre.';
  end if;

  -- Contenu normalisé de la demande : identifiants -> uuid, quantités sommes
  -- et arrondies à 4 décimales, tri déterministe. Sert à comparer un rejeu.
  select jsonb_agg(jsonb_build_array(d.article_id, d.qte) order by d.article_id)
    into v_demande
    from (
      select (coalesce(x->>'articleId', x->>'article_id'))::uuid as article_id,
             round(sum((x->>'qte')::numeric), 4) as qte
        from jsonb_array_elements(p_lignes) x
       group by (coalesce(x->>'articleId', x->>'article_id'))::uuid
    ) d;

  -- Idempotence : le rejeu d'un ticket déjà enregistré ne déduit jamais deux fois le stock.
  select v.id, v.numero, v.total_ht, v.total_ttc, v.mode_paiement, v.site_id, v.source, v.lignes
    into v_existing
    from public.ventes v
   where v.client_id = v_client and v.ticket = v_ticket
   limit 1;
  if v_existing.id is not null then
    -- 53 : un ticket n'est réutilisable que sur le même site, pour une vente
    -- de caisse, avec le même règlement et exactement le même panier.
    if v_existing.site_id is distinct from p_site_id or v_existing.source is distinct from 'caisse' then
      raise exception 'Ticket deja utilise pour une autre vente.' using errcode = '23505';
    end if;
    select jsonb_agg(jsonb_build_array((x->>'articleId')::uuid, (x->>'qty')::numeric)
                     order by (x->>'articleId')::uuid)
      into v_stocke
      from jsonb_array_elements(coalesce(v_existing.lignes, '[]'::jsonb)) x;
    if v_existing.mode_paiement is distinct from v_mode or v_stocke is distinct from v_demande then
      raise exception 'Ticket deja utilise pour une autre vente.' using errcode = '23505';
    end if;
    return jsonb_build_object(
      'sale_id', v_existing.id,
      'numero', v_existing.numero,
      'duplicate', true,
      'missing', 0,
      'totalHT', v_existing.total_ht,
      'totalTTC', v_existing.total_ttc,
      'modePaiement', v_existing.mode_paiement,
      'lots', '[]'::jsonb
    );
  end if;

  select s.client_id into v_site_client from public.sites s where s.id = p_site_id;
  if v_site_client is null then raise exception 'Site introuvable.'; end if;
  if v_site_client <> v_client then raise exception 'Site hors perimetre.'; end if;
  -- Migration 59 : un caissier ne vend que sur un site qui lui est affecte.
  if not public.patisgest_site_autorise(p_site_id) then
    raise exception 'Site non autorise pour ce compte.' using errcode = '42501';
  end if;

  v_numero := 'V-' || to_char(current_timestamp, 'YYMMDDHH24MISS') || '-' || substr(md5(v_auth::text || clock_timestamp()::text), 1, 6);

  begin
    insert into public.ventes
      (client_id, site_id, numero, ticket, date_vente, source, mode_paiement, lignes, manquants, total_ht, total_ttc)
    values
      (v_client, p_site_id, v_numero, v_ticket, (now() at time zone 'Africa/Algiers')::date, 'caisse', v_mode, '[]'::jsonb, '[]'::jsonb, 0, 0)
    returning id into v_sale_id;
  exception when unique_violation then
    -- Course entre deux transactions sur le même ticket : on refait la même
    -- vérification que ci-dessus, jamais un « duplicate » aveugle.
    select v.id, v.numero, v.total_ht, v.total_ttc, v.mode_paiement, v.site_id, v.source, v.lignes
      into v_existing
      from public.ventes v
     where v.client_id = v_client and v.ticket = v_ticket
     limit 1;
    if v_existing.id is null then
      raise;
    end if;
    if v_existing.site_id is distinct from p_site_id or v_existing.source is distinct from 'caisse' then
      raise exception 'Ticket deja utilise pour une autre vente.' using errcode = '23505';
    end if;
    select jsonb_agg(jsonb_build_array((x->>'articleId')::uuid, (x->>'qty')::numeric)
                     order by (x->>'articleId')::uuid)
      into v_stocke
      from jsonb_array_elements(coalesce(v_existing.lignes, '[]'::jsonb)) x;
    if v_existing.mode_paiement is distinct from v_mode or v_stocke is distinct from v_demande then
      raise exception 'Ticket deja utilise pour une autre vente.' using errcode = '23505';
    end if;
    return jsonb_build_object(
      'sale_id', v_existing.id,
      'numero', v_existing.numero,
      'duplicate', true,
      'missing', 0,
      'totalHT', coalesce(v_existing.total_ht, 0),
      'totalTTC', coalesce(v_existing.total_ttc, 0),
      'modePaiement', v_existing.mode_paiement,
      'lots', '[]'::jsonb
    );
  end;

  -- Fusion des doublons et tri déterministe par article_id (zéro interblocage FOR UPDATE).
  for v_item in
    select
      (coalesce(x->>'articleId', x->>'article_id'))::uuid as article_id,
      round(sum((x->>'qte')::numeric), 4) as qte
    from jsonb_array_elements(p_lignes) x
    group by (coalesce(x->>'articleId', x->>'article_id'))::uuid
    order by (coalesce(x->>'articleId', x->>'article_id'))::uuid asc
  loop
    if v_item.article_id is null or v_item.qte is null or v_item.qte <= 0 or v_item.qte > 100000000 then
      raise exception 'Ligne de panier invalide (produit ou quantite).';
    end if;

    select a.id, a.client_id, a.niveau, a.nom, a.code, a.pv_ht, a.tva
      into v_art
      from public.articles a where a.id = v_item.article_id;
    if v_art.client_id is null then raise exception 'Article introuvable.'; end if;
    if v_art.client_id <> v_client then raise exception 'Article hors perimetre.'; end if;
    if v_art.niveau <> 'produit' then raise exception 'Seuls les produits finis peuvent etre vendus en caisse.'; end if;
    if v_art.pv_ht is null or v_art.pv_ht <= 0 or v_art.tva is null or v_art.tva < 0 or v_art.tva > 100 then
      raise exception 'Prix ou TVA article invalide.';
    end if;

    v_remaining := v_item.qte;
    v_line_missing := 0;
    v_consumed := '[]'::jsonb;

    -- FEFO éligible : ni lot bloqué, ni lot périmé (dlc < (now() at time zone 'Africa/Algiers')::date).
