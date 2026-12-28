-- ===== 01-socle.sql =====
-- =====================================================================
-- PâtisGest — Sprint 1 : socle (clients, utilisateurs, sites + RLS)
-- À exécuter UNE fois dans Supabase > SQL Editor > Run.
-- =====================================================================

create extension if not exists pgcrypto with schema extensions;

-- ---------- Tables ----------
create table clients (
  id uuid primary key default gen_random_uuid(),
  nom text not null,
  adresse text,
  telephone text,
  nif text,
  nis text,
  rc text,
  offre text not null default 'solo',
  created_at timestamptz not null default now()
);

do $$ begin
  create type role_utilisateur as enum ('proprietaire', 'labo', 'vendeur');
exception when duplicate_object then null;
end $$;

create table utilisateurs (
  id uuid primary key default gen_random_uuid(),
  auth_user_id uuid not null unique,
  client_id uuid not null references clients (id),
  email text not null,
  nom text,
  role role_utilisateur not null default 'vendeur',
  created_at timestamptz not null default now()
);

create table sites (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references clients (id),
  nom text not null,
  type text not null default 'laboratoire',
  adresse text,
  created_at timestamptz not null default now()
);

-- ---------- Sécurité RLS (isolement strict par client) ----------
alter table clients enable row level security;
alter table utilisateurs enable row level security;
alter table sites enable row level security;

-- clients : lecture = son propre client
create policy "clients_select_own" on clients
  for select using (
    id in (select client_id from utilisateurs where auth_user_id = auth.uid())
  );

-- clients : modification = propriétaire uniquement
create policy "clients_update_owner" on clients
  for update using (
    exists (
      select 1 from utilisateurs u
      where u.auth_user_id = auth.uid()
        and u.client_id = clients.id
        and u.role = 'proprietaire'
    )
  );

-- utilisateurs : chacun lit sa propre ligne ; rôle et client ne sont pas modifiables par l’utilisateur
create policy "utilisateurs_select_own" on utilisateurs
  for select using (auth_user_id = auth.uid());


-- sites : lecture = sites de son client
create policy "sites_select_client" on sites
  for select using (
    client_id in (select client_id from utilisateurs where auth_user_id = auth.uid())
  );

-- sites : écriture = propriétaire + labo
create policy "sites_insert_staff" on sites
  for insert with check (
    exists (
      select 1 from utilisateurs u
      where u.auth_user_id = auth.uid()
        and u.client_id = sites.client_id
        and u.role in ('proprietaire', 'labo')
    )
  );

create policy "sites_update_staff" on sites
  for update using (
    exists (
      select 1 from utilisateurs u
      where u.auth_user_id = auth.uid()
        and u.client_id = sites.client_id
        and u.role in ('proprietaire', 'labo')
    )
  );

-- ===== 03-sprint2-modules.sql =====
-- =====================================================================
-- PâtisGest — Sprint 2+ : Tables métier & RLS (isolement par client_id)
-- Couvre : Fournisseurs, Articles (3 niveaux), Lots FEFO, Mouvements immuables,
-- Historique prix, Bons de commande, Recettes versionnées, Ordres de fabrication,
-- Ventes & Caisse, Clôtures 6 flux, Cake Design, HACCP, Transferts & Planning.
-- =====================================================================

create table if not exists fournisseurs (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references clients (id) on delete cascade,
  code text,
  nom text not null,
  contact text,
  telephone text,
  email text,
  score integer not null default 4,
  delai_jours integer not null default 1,
  created_at timestamptz not null default now()
);

create table if not exists articles (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references clients (id) on delete cascade,
  code text not null,
  nom text not null,
  niveau text not null default 'matiere',
  unite text not null default 'kg',
  seuil numeric(12,3) not null default 0,
  pv_ht numeric(12,2) not null default 0,
  tva numeric(5,2) not null default 19,
  allergenes text[] not null default '{}',
  traces text[] not null default '{}',
  created_at timestamptz not null default now(),
  unique (client_id, code)
);

create table if not exists lots (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references clients (id) on delete cascade,
  article_id uuid not null references articles (id) on delete cascade,
  site_id uuid not null references sites (id) on delete cascade,
  fournisseur_id uuid references fournisseurs (id) on delete set null,
  numero text not null,
  qte_init numeric(12,4) not null,
  qte_rest numeric(12,4) not null,
  pu numeric(12,2) not null default 0,
  dlc date,
  date_reception date not null default current_date,
  ref text,
  congele boolean not null default false,
  bloque boolean not null default false,
  created_at timestamptz not null default now()
);

create table if not exists mouvements (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references clients (id) on delete cascade,
  article_id uuid not null references articles (id) on delete cascade,
  lot_id uuid references lots (id) on delete set null,
  site_id uuid not null references sites (id) on delete cascade,
  type text not null,
  qte numeric(12,4) not null,
  pu numeric(12,2) not null default 0,
  ref text,
  motif text,
  date_mvt date not null default current_date,
  created_at timestamptz not null default now()
);

create table if not exists historique_prix (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references clients (id) on delete cascade,
  article_id uuid not null references articles (id) on delete cascade,
  fournisseur_id uuid references fournisseurs (id) on delete set null,
  date_prix date not null default current_date,
  pu numeric(12,2) not null,
  created_at timestamptz not null default now()
);

create table if not exists bons_commande (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references clients (id) on delete cascade,
  fournisseur_id uuid not null references fournisseurs (id) on delete cascade,
  numero text not null,
  date_bc date not null default current_date,
  statut text not null default 'commande',
  lignes jsonb not null default '[]'::jsonb,
  notes text,
  created_at timestamptz not null default now()
);

create table if not exists recette_familles (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references clients (id) on delete cascade,
  code text not null,
  nom text not null,
  produit_id uuid references articles (id) on delete set null,
  created_at timestamptz not null default now()
);

create table if not exists recette_versions (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references clients (id) on delete cascade,
  famille_id uuid not null references recette_familles (id) on delete cascade,
  version integer not null default 1,
  rendement_qte numeric(12,3) not null default 1,
  rendement_unite text not null default 'pcs',
  cuisson_perte_pct numeric(5,2) not null default 0,
  mo_min numeric(8,2) not null default 0,
  energie numeric(12,2) not null default 0,
  emballage numeric(12,2) not null default 0,
  frais_generaux numeric(12,2) not null default 0,
  ingredients jsonb not null default '[]'::jsonb,
  notes text,
  active boolean not null default true,
  created_at timestamptz not null default now()
);

create table if not exists ordres_fabrication (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references clients (id) on delete cascade,
  famille_id uuid not null references recette_familles (id) on delete cascade,
  version_id uuid not null references recette_versions (id) on delete cascade,
  site_id uuid not null references sites (id) on delete cascade,
  numero text not null,
  qte_prevue numeric(12,3) not null,
  qte_realisee numeric(12,3) not null default 0,
  date_prevue date not null default current_date,
  date_lancement date,
  statut text not null default 'planifie',
  snapshot jsonb not null default '{}'::jsonb,
  besoins jsonb not null default '[]'::jsonb,
  consommations jsonb not null default '[]'::jsonb,
  manquants jsonb not null default '[]'::jsonb,
  lots_produits jsonb not null default '[]'::jsonb,
  cout_reel numeric(12,2) not null default 0,
  created_at timestamptz not null default now()
);

create table if not exists ventes (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references clients (id) on delete cascade,
  site_id uuid not null references sites (id) on delete cascade,
  numero text not null,
  ticket text not null,
  date_vente date not null default current_date,
  source text not null default 'caisse',
  lignes jsonb not null default '[]'::jsonb,
  manquants jsonb not null default '[]'::jsonb,
  total_ht numeric(12,2) not null default 0,
  total_ttc numeric(12,2) not null default 0,
  created_at timestamptz not null default now()
);

create table if not exists clotures (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references clients (id) on delete cascade,
  site_id uuid not null references sites (id) on delete cascade,
  date_cloture date not null default current_date,
  lignes jsonb not null default '[]'::jsonb,
  created_at timestamptz not null default now()
);

create table if not exists cakes (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references clients (id) on delete cascade,
  numero text not null,
  client_nom text not null,
  telephone text,
  date_event date not null,
  nb_parts integer not null default 20,
  options jsonb not null default '[]'::jsonb,
  prix_ht numeric(12,2) not null default 0,
  acompte numeric(12,2) not null default 0,
  statut text not null default 'devis',
  cgv boolean not null default false,
  notes text,
  retro jsonb not null default '[]'::jsonb,
  created_at timestamptz not null default now()
);

create table if not exists releve_temperatures (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references clients (id) on delete cascade,
  date_releve date not null default current_date,
  frigo_id text not null,
  frigo_nom text not null,
  seuil_max numeric(6,2) not null default 4,
  temperature numeric(6,2) not null,
  agent text,
  created_at timestamptz not null default now()
);

create table if not exists nettoyages (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references clients (id) on delete cascade,
  date_nettoyage date not null default current_date,
  zone text not null,
  fait boolean not null default true,
  agent text,
  created_at timestamptz not null default now()
);

create table if not exists non_conformites (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references clients (id) on delete cascade,
  date_nc date not null default current_date,
  type text not null,
  description text not null,
  lot_numero text,
  action text,
  statut text not null default 'Ouverte',
  created_at timestamptz not null default now()
);

create table if not exists transferts (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references clients (id) on delete cascade,
  date_transfert date not null default current_date,
  from_site_id uuid not null references sites (id) on delete cascade,
  to_site_id uuid not null references sites (id) on delete cascade,
  motif text,
  lignes jsonb not null default '[]'::jsonb,
  created_at timestamptz not null default now()
);

create table if not exists taches_planning (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references clients (id) on delete cascade,
  date_tache date not null default current_date,
  tache text not null,
  of_numero text,
  duree_min integer not null default 60,
  responsable text,
  fait boolean not null default false,
  created_at timestamptz not null default now()
);

do $$
declare
  t text;
begin
  foreach t in array array[
    'fournisseurs','articles','lots','mouvements','historique_prix','bons_commande',
    'recette_familles','recette_versions','ordres_fabrication','ventes','clotures',
    'cakes','releve_temperatures','nettoyages','non_conformites','transferts','taches_planning'
  ] loop
    execute format('alter table %I enable row level security;', t);
    execute format('drop policy if exists "%I_tenant_isolation" on %I;', t, t);
    execute format('drop policy if exists %I on %I;', t || '_tenant_read', t);
    execute format('create policy %I on %I for select to authenticated using (client_id in (select client_id from utilisateurs where auth_user_id = auth.uid()));', t || '_tenant_read', t);
  end loop;
end $$;

-- ===== 04-securite-lecture.sql =====
-- Restreint les tables Sprint 2 en lecture jusqu'à la validation des politiques
-- d'écriture (rôles, références inter-client et opérations transactionnelles).

drop policy if exists utilisateurs_update_own on public.utilisateurs;
do $$ declare t text; begin
  foreach t in array array['fournisseurs','articles','lots','mouvements','historique_prix','bons_commande','recette_familles','recette_versions','ordres_fabrication','ventes','clotures','cakes','releve_temperatures','nettoyages','non_conformites','transferts','taches_planning'] loop
    execute format('drop policy if exists %I on public.%I', t || '_tenant_isolation', t);
    execute format('drop policy if exists %I on public.%I', t || '_tenant_read', t);
    execute format('create policy %I on public.%I for select to authenticated using (client_id in (select client_id from public.utilisateurs where auth_user_id = auth.uid()))', t || '_tenant_read', t);
  end loop;
end $$;

-- ===== 05-ecritures-articles-lots.sql =====
-- =====================================================================
-- PâtisGest — Sprint 2 : écritures transactionnelles (articles, lots, mouvements)
-- À exécuter UNE fois dans Supabase > SQL Editor > Run.
--
-- Principes :
--   * Écritures réservées aux rôles proprietaire et labo, strictement
--     limitées au client de l'appelant (pas de cross-tenant, y compris
--     via les clés étrangères article_id / site_id / fournisseur_id).
--   * Aucune politique UPDATE/DELETE sur mouvements : journal immuable.
--   * Aucun DELETE sur articles/lots : la suppression est interdite.
--   * réception atomique (lot + mouvement) via une fonction RPC.
--   * Contraintes CHECK pour interdire les quantités négatives.
-- Idempotent : peut être relancé.
-- =====================================================================

-- ---------- Helpers (SECURITY INVOKER par défaut : voient la ligne
-- ---------- propre de l'appelant grâce à la RLS sur utilisateurs) ----------
create or replace function public.patisgest_mon_client()
returns uuid
language sql
stable
as $$
  select u.client_id from public.utilisateurs u where u.auth_user_id = auth.uid() limit 1
$$;

create or replace function public.patisgest_mon_role()
returns text
language sql
stable
as $$
  select u.role::text from public.utilisateurs u where u.auth_user_id = auth.uid() limit 1
$$;

-- ---------- Contraintes de cohérence (données existantes vérifiées : 0 négatif) ----------
alter table public.lots drop constraint if exists lots_qte_positive;
alter table public.lots add constraint lots_qte_positive check (qte_init > 0 and qte_rest >= 0);

-- ---------- Articles : création / mise à jour (propriétaire + labo) ----------
drop policy if exists articles_tenant_insert on public.articles;
create policy articles_tenant_insert on public.articles
  for insert to authenticated
  with check (
    client_id = public.patisgest_mon_client()
    and public.patisgest_mon_role() in ('proprietaire', 'labo')
  );

drop policy if exists articles_tenant_update on public.articles;
create policy articles_tenant_update on public.articles
  for update to authenticated
  using (
    client_id = public.patisgest_mon_client()
    and public.patisgest_mon_role() in ('proprietaire', 'labo')
  )
  with check (
    client_id = public.patisgest_mon_client()
    and public.patisgest_mon_role() in ('proprietaire', 'labo')
  );

-- ---------- Lots : réception / correction (propriétaire + labo) ----------
-- with_check : le lot, l'article, le site et le fournisseur appartiennent
-- tous au client de l'appelant (protection anti cross-tenant par FK).
drop policy if exists lots_tenant_insert on public.lots;
create policy lots_tenant_insert on public.lots
  for insert to authenticated
  with check (
    client_id = public.patisgest_mon_client()
    and public.patisgest_mon_role() in ('proprietaire', 'labo')
    and exists (select 1 from public.articles a where a.id = article_id and a.client_id = public.patisgest_mon_client())
    and exists (select 1 from public.sites s where s.id = site_id and s.client_id = public.patisgest_mon_client())
    and (fournisseur_id is null or exists (select 1 from public.fournisseurs f where f.id = fournisseur_id and f.client_id = public.patisgest_mon_client()))
  );

drop policy if exists lots_tenant_update on public.lots;
create policy lots_tenant_update on public.lots
  for update to authenticated
  using (
    client_id = public.patisgest_mon_client()
    and public.patisgest_mon_role() in ('proprietaire', 'labo')
  )
  with check (
    client_id = public.patisgest_mon_client()
    and public.patisgest_mon_role() in ('proprietaire', 'labo')
    and exists (select 1 from public.articles a where a.id = article_id and a.client_id = public.patisgest_mon_client())
    and exists (select 1 from public.sites s where s.id = site_id and s.client_id = public.patisgest_mon_client())
    and (fournisseur_id is null or exists (select 1 from public.fournisseurs f where f.id = fournisseur_id and f.client_id = public.patisgest_mon_client()))
  );

-- ---------- Mouvements : INSERT seul (journal immuable, pas d'UPDATE/DELETE) ----------
drop policy if exists mouvements_tenant_insert on public.mouvements;
create policy mouvements_tenant_insert on public.mouvements
  for insert to authenticated
  with check (
    client_id = public.patisgest_mon_client()
    and public.patisgest_mon_role() in ('proprietaire', 'labo')
    and exists (select 1 from public.articles a where a.id = article_id and a.client_id = public.patisgest_mon_client())
    and exists (select 1 from public.sites s where s.id = site_id and s.client_id = public.patisgest_mon_client())
    and (lot_id is null or exists (select 1 from public.lots l where l.id = lot_id and l.client_id = public.patisgest_mon_client()))
  );

-- ---------- RPC : réception atomique lot + mouvement ----------
create or replace function public.receptionner_lot(
  p_article_id uuid,
  p_site_id uuid,
  p_numero text,
  p_qte numeric,
  p_pu numeric,
  p_dlc date default null,
  p_fournisseur_id uuid default null,
  p_ref text default null
)
returns uuid
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_client uuid;
  v_lot uuid;
  v_numero text;
begin
  v_numero := trim(coalesce(p_numero, ''));
  if p_article_id is null or p_site_id is null then
    raise exception 'Article et site sont obligatoires.';
  end if;
  if length(v_numero) < 1 or length(v_numero) > 80 then
    raise exception 'Numéro de lot invalide (1 à 80 caractères).';
  end if;
  if p_qte is null or p_qte <= 0 or p_qte > 100000000 then
    raise exception 'Quantité invalide.';
  end if;
  if p_pu is null or p_pu < 0 or p_pu > 100000000 then
    raise exception 'Prix unitaire invalide.';
  end if;
  if p_ref is not null and length(trim(p_ref)) > 80 then
    raise exception 'Référence trop longue.';
  end if;

  select u.client_id into v_client from public.utilisateurs u where u.auth_user_id = auth.uid() limit 1;
  if v_client is null then
    raise exception 'Non authentifié.';
  end if;

  -- La RLS (lots_tenant_insert) vérifie à nouveau tenant + rôle + FK.
  insert into public.lots (client_id, article_id, site_id, fournisseur_id, numero, qte_init, qte_rest, pu, dlc, ref)
  values (v_client, p_article_id, p_site_id, p_fournisseur_id, v_numero, p_qte, p_qte, p_pu, p_dlc, nullif(trim(coalesce(p_ref, '')), ''))
  returning id into v_lot;

  insert into public.mouvements (client_id, article_id, lot_id, site_id, type, qte, pu, ref, motif)
  values (v_client, p_article_id, v_lot, p_site_id, 'reception', p_qte, p_pu, v_numero, 'Réception');

  return v_lot;
end;
$$;

-- L'appelant doit être authentifié : anon ne peut pas appeler la réception.
revoke execute on function public.receptionner_lot(uuid, uuid, text, numeric, numeric, date, uuid, text) from public, anon;
grant execute on function public.receptionner_lot(uuid, uuid, text, numeric, numeric, date, uuid, text) to authenticated, service_role;

-- ===== 06-ventes-caisse-fefo.sql =====
-- =====================================================================
-- PatisGest - Sprint 2 : ventes caisse avec consommation FEFO atomique
-- A executer UNE fois dans Supabase > SQL Editor > Run.
--
-- Principes :
--   * Les ventes passent UNIQUEMENT par la fonction vendre_article()
--     (SECURITY DEFINER avec frontiere d'autorisation testee) qui cree
--     la vente, decremente les lots FEFO et ecrit les mouvements dans
--     UNE transaction ; aucune politique INSERT sur ventes.
--   * Tous les gestes internes sont revalide : appelant authentifie,
--     role autorise, article/site/lot du MEME client, quantite valide.
--   * Idempotence : unique (client_id, ticket) + rejeu du meme ticket.
--   * Les lots sont verrouilles (FOR UPDATE) : pas de survente.
--   * Aucun DELETE/UPDATE sur mouvements (journal immuable).
-- Idempotent : peut etre relance.
-- =====================================================================

-- Index d'idempotence (2 ventes existantes, tickets deja distincts).
create unique index if not exists ventes_client_ticket_key
  on public.ventes (client_id, ticket);

create or replace function public.vendre_article(
  p_article_id uuid,
  p_site_id uuid,
  p_qte numeric,
  p_ticket text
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
  v_article_client uuid;
  v_article_tva numeric;
  v_article_pv numeric;
  v_site_client uuid;
  v_existing uuid;
  v_sale_id uuid;
  v_numero text;
  v_ticket text;
  v_remaining numeric;
  v_missing numeric := 0;
  v_take numeric;
  v_total_ht numeric;
  v_total_ttc numeric;
  v_consumed jsonb := '[]'::jsonb;
  v_lignes jsonb;
  v_manquants jsonb := '[]'::jsonb;
  r record;
begin
  -- ---- validation des entrees ----
  if v_auth is null then
    raise exception 'Non authentifie.';
  end if;
  if p_article_id is null or p_site_id is null then
    raise exception 'Article et site obligatoires.';
  end if;
  if p_qte is null or p_qte <= 0 or p_qte > 100000000 then
    raise exception 'Quantite invalide.';
  end if;
  v_ticket := trim(coalesce(p_ticket, ''));
  if length(v_ticket) < 1 or length(v_ticket) > 80 then
    raise exception 'Ticket invalide.';
  end if;

  -- ---- appelant : tenant + role (definer => controles explicites) ----
  select u.client_id, u.role::text into v_client, v_role
    from public.utilisateurs u
   where u.auth_user_id = v_auth
   limit 1;
  if v_client is null then
    raise exception 'Compte introuvable.';
  end if;
  if v_role not in ('proprietaire', 'labo', 'vendeur') then
    raise exception 'Role non autorise a vendre.';
  end if;

  -- ---- idempotence : meme ticket => meme vente ----
  select id into v_existing
    from public.ventes
   where client_id = v_client and ticket = v_ticket
   limit 1;
  if v_existing is not null then
    return jsonb_build_object('sale_id', v_existing, 'duplicate', true, 'missing', 0, 'totalHT', 0, 'totalTTC', 0, 'lots', '[]'::jsonb);
  end if;

  -- ---- perimetre tenant : article et site ----
  select a.client_id, a.tva, a.pv_ht into v_article_client, v_article_tva, v_article_pv
    from public.articles a where a.id = p_article_id;
  if v_article_client is null then
    raise exception 'Article introuvable.';
  end if;
  if v_article_client <> v_client then
    raise exception 'Article hors perimetre.';
  end if;

  select s.client_id into v_site_client from public.sites s where s.id = p_site_id;
  if v_site_client is null then
    raise exception 'Site introuvable.';
  end if;
  if v_site_client <> v_client then
    raise exception 'Site hors perimetre.';
  end if;

  if v_article_pv is null or v_article_pv < 0 or v_article_tva is null or v_article_tva < 0 or v_article_tva > 100 then
    raise exception ' Prix ou TVA article invalide.';
  end if;

  v_remaining := round(p_qte, 4);
  v_numero := 'V-' || to_char(current_timestamp, 'YYMMDDHH24MISS') || '-' || substr(md5(v_auth::text || clock_timestamp()::text), 1, 6);

  -- ---- insertion d'abord (garantit l'atomicite de l'idempotence) ----
  begin
    insert into public.ventes (client_id, site_id, numero, ticket, date_vente, source, lignes, manquants, total_ht, total_ttc)
    values (v_client, p_site_id, v_numero, v_ticket, current_date, 'caisse', '[]'::jsonb, '[]'::jsonb, 0, 0)
    returning id into v_sale_id;
  exception when unique_violation then
    select id into v_existing
      from public.ventes
     where client_id = v_client and ticket = v_ticket
     limit 1;
    return jsonb_build_object('sale_id', coalesce(v_existing, v_sale_id), 'duplicate', true, 'missing', 0, 'totalHT', 0, 'totalTTC', 0, 'lots', '[]'::jsonb);
  end;

  -- ---- consommation FEFO (lots verrouilles, perimetre tenant) ----
  for r in
    select l.id, l.qte_rest, l.numero
      from public.lots l
     where l.client_id = v_client
       and l.article_id = p_article_id
       and l.site_id = p_site_id
       and not l.bloque
       and l.qte_rest > 0
     order by l.congele asc, l.dlc asc nulls last, l.date_reception asc, l.id asc
       for update
  loop
    exit when v_remaining <= 0;
    v_take := least(r.qte_rest, v_remaining);
    update public.lots l set qte_rest = l.qte_rest - v_take where l.id = r.id;
    v_remaining := round(v_remaining - v_take, 4);
    v_consumed := v_consumed || jsonb_build_object('lotId', r.id, 'numero', r.numero, 'qty', v_take);
    insert into public.mouvements (client_id, article_id, lot_id, site_id, type, qte, pu, ref, motif)
    values (v_client, p_article_id, r.id, p_site_id, 'vente', -v_take, v_article_pv, v_ticket, 'Vente');
  end loop;

  -- ---- manque : ecart sans lot, jamais de stock negatif ----
  if v_remaining > 0 then
    v_missing := v_remaining;
    insert into public.mouvements (client_id, article_id, lot_id, site_id, type, qte, pu, ref, motif)
    values (v_client, p_article_id, null, p_site_id, 'vente', -v_remaining, v_article_pv, v_ticket, 'Vente sans stock');
    v_manquants := jsonb_build_array(jsonb_build_object('articleId', p_article_id, 'qty', v_remaining));
  end if;

  -- ---- totaux en centimes coherents (somme arrondie) ----
  v_total_ht := round(p_qte * v_article_pv, 2);
  v_total_ttc := round(p_qte * v_article_pv * (1 + v_article_tva / 100), 2);
  v_lignes := jsonb_build_array(jsonb_build_object(
    'articleId', p_article_id,
    'qty', p_qte,
    'pu', v_article_pv,
    'tva', v_article_tva,
    'totalHT', v_total_ht,
    'totalTTC', v_total_ttc,
    'lots', v_consumed,
    'missing', v_missing
  ));

  update public.ventes v
     set lignes = v_lignes,
         manquants = v_manquants,
         total_ht = v_total_ht,
         total_ttc = v_total_ttc
   where v.id = v_sale_id;

  return jsonb_build_object(
    'sale_id', v_sale_id,
    'duplicate', false,
    'missing', v_missing,
    'totalHT', v_total_ht,
    'totalTTC', v_total_ttc,
    'lots', v_consumed
  );
end;
$$;

-- Frontiere d'autorisation : execution uniquement pour les roles applicatifs.
revoke execute on function public.vendre_article(uuid, uuid, numeric, text) from public, anon;
grant execute on function public.vendre_article(uuid, uuid, numeric, text) to authenticated, service_role;

-- ===== 07-of-production.sql =====
-- =====================================================================
-- PatisGest - Sprint 2 : ordres de fabrication
--   * creer_of      : cree l'OF avec les besoins figes (recette versionnee)
--   * demarrer_of   : consomme les besoins en FEFO sur le site de l'OF,
--                     journalise manquants et mouvements (une transaction)
--   * terminer_of   : recoit le lot produit au cout connu, avance le statut
-- Toutes les ecritures passent par ces fonctions (SECURITY DEFINER,
-- frontiere d'autorisation testee) : aucune politique INSERT/UPDATE
-- sur ordres_fabrication. Rejouable (idempotent au niveau DDL).
-- =====================================================================

-- Contrainte de statut (valeurs existantes conformes).
do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'ordres_fabrication_statut_valid'
      and conrelid = 'public.ordres_fabrication'::regclass
  ) then
    alter table public.ordres_fabrication
      add constraint ordres_fabrication_statut_valid
      check (statut in ('planifie', 'encours', 'partiel', 'termine'));
  end if;
end $$;

-- ---------------------------------------------------------------------
-- Creation d'OF : les besoins sont recalcules COTE SERVEUR a partir de
-- la version de recette figee (le client ne fournit jamais les besoins).
-- ---------------------------------------------------------------------
create or replace function public.creer_of(
  p_version_id uuid,
  p_site_id uuid,
  p_qte_prevue numeric,
  p_date_prevue date,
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
  v_famille uuid;
  v_fam_client_check uuid;
  v_produit uuid;
  v_fam_nom text;
  v_ver_client uuid;
  v_version integer;
  v_rendement numeric;
  v_ingredients jsonb;
  v_site_client uuid;
  v_scale numeric;
  v_besoins jsonb := '[]'::jsonb;
  v_snapshot jsonb;
  v_numero text;
  v_of_id uuid;
  v_code text;
  v_qty numeric;
  v_article uuid;
  b jsonb;
begin
  if v_auth is null then
    raise exception 'Non authentifie.';
  end if;
  if p_version_id is null or p_site_id is null then
    raise exception 'Recette et site obligatoires.';
  end if;
  if p_qte_prevue is null or p_qte_prevue <= 0 or p_qte_prevue > 100000000 then
    raise exception 'Quantite prevue invalide.';
  end if;
  if p_date_prevue is null then
    raise exception 'Date prevue obligatoire.';
  end if;

  select u.client_id, u.role::text into v_client, v_role
    from public.utilisateurs u
   where u.auth_user_id = v_auth
   limit 1;
  if v_client is null then
    raise exception 'Compte introuvable.';
  end if;
  if v_role not in ('proprietaire', 'labo') then
    raise exception 'Role non autorise a creer des OF.';
  end if;

  -- Idempotence hors-ligne : un meme client_ref ne cre jamais2 OF
  -- (resynchronisation de la file sans reseau ->0 doublon).
  if p_client_ref is not null and length(p_client_ref) between 1 and 64 then
    select o.id, o.numero, o.besoins into v_of_id, v_numero, v_besoins
      from public.ordres_fabrication o
     where o.client_id = v_client and o.client_ref = p_client_ref
     limit 1;
    if v_of_id is not null then
      return jsonb_build_object('of_id', v_of_id, 'numero', v_numero,
        'besoins', coalesce(v_besoins, '[]'::jsonb), 'duplicate', true);
    end if;
  end if;

  select s.client_id into v_site_client from public.sites s where s.id = p_site_id;
  if v_site_client is null then
    raise exception 'Site introuvable.';
  end if;
  if v_site_client <> v_client then
    raise exception 'Site hors perimetre.';
  end if;

  select rv.client_id, rv.famille_id, rv.version, rv.rendement_qte, rv.ingredients
    into v_ver_client, v_famille, v_version, v_rendement, v_ingredients
    from public.recette_versions rv where rv.id = p_version_id;
  if v_ver_client is null then
    raise exception 'Version de recette introuvable.';
  end if;
  if v_ver_client <> v_client then
    raise exception 'Version hors perimetre.';
  end if;

  select rf.client_id, rf.produit_id, rf.nom into v_fam_client_check, v_produit, v_fam_nom
    from public.recette_familles rf where rf.id = v_famille;
  if not found then
    raise exception 'Famille de recette introuvable.';
  end if;
  if v_fam_client_check <> v_client then
    raise exception 'Famille hors perimetre.';
  end if;
  if v_ingredients is null or jsonb_typeof(v_ingredients) <> 'array'
     or jsonb_array_length(v_ingredients) = 0 then
    raise exception 'Recette sans ingredients.';
  end if;
  if v_produit is null then
    raise exception 'Produit de la famille introuvable.';
  end if;

  v_scale := case when coalesce(v_rendement, 0) > 0 then p_qte_prevue / v_rendement else 1 end;

  -- Besoins etendus cote serveur : articles (avec parage + conversions
  -- d'unites) OU sous-recettes en version figee (profondeur max3), doublons
  -- fusionnes. Le client ne fournit jamais les besoins.
  v_besoins := public.patisgest_besoins_de_version(v_client, p_version_id, v_scale, 0);

  v_numero := 'OF-' || upper(substr(md5(gen_random_uuid()::text), 1, 8));
  v_snapshot := jsonb_build_object(
    'recette', v_fam_nom,
    'version', v_version,
    'produitId', v_produit,
    'scale', v_scale
  );

  insert into public.ordres_fabrication
    (client_id, famille_id, version_id, site_id, numero, qte_prevue,
     qte_realisee, date_prevue, date_lancement, statut, snapshot, besoins,
     consommations, manquants, lots_produits, cout_reel, client_ref)
  values
    (v_client, v_famille, p_version_id, p_site_id, v_numero, p_qte_prevue,
     0, p_date_prevue, null, 'planifie', v_snapshot, v_besoins,
     '[]'::jsonb, '[]'::jsonb, '[]'::jsonb, 0,
     nullif(trim(coalesce(p_client_ref, '')), ''))
  returning id into v_of_id;

  return jsonb_build_object('of_id', v_of_id, 'numero', v_numero,
    'besoins', v_besoins, 'duplicate', false);
end;
$$;

-- ---------------------------------------------------------------------
-- Lancement : consommation FEFO des besoins sur le site de l'OF.
-- Les lots sont verrouilles (FOR UPDATE) : pas de double consommation.
-- Les manques sont journalises (mouvement sans lot), jamais bloquants.
-- ---------------------------------------------------------------------
create or replace function public.demarrer_of(p_of_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_auth uuid := auth.uid();
  v_client uuid;
  v_role text;
  v_of record;
  v_consommations jsonb := '[]'::jsonb;
  v_manquants jsonb := '[]'::jsonb;
  v_article uuid;
  v_code text;
  v_remaining numeric;
  v_take numeric;
  v_lot record;
  b jsonb;
begin
  if v_auth is null then
    raise exception 'Non authentifie.';
  end if;
  if p_of_id is null then
    raise exception 'OF obligatoire.';
  end if;

  select u.client_id, u.role::text into v_client, v_role
    from public.utilisateurs u
   where u.auth_user_id = v_auth
   limit 1;
  if v_client is null then
    raise exception 'Compte introuvable.';
  end if;
  if v_role not in ('proprietaire', 'labo') then
    raise exception 'Role non autorise.';
  end if;

  select o.* into v_of from public.ordres_fabrication o
   where o.id = p_of_id
     for update;
  if not found then
    raise exception 'OF introuvable.';
  end if;
  if v_of.client_id <> v_client then
    raise exception 'OF hors perimetre.';
  end if;
  if v_of.statut <> 'planifie' then
    raise exception 'OF non planifie.';
  end if;
  if v_of.besoins is null or jsonb_typeof(v_of.besoins) <> 'array'
     or jsonb_array_length(v_of.besoins) = 0 then
    raise exception 'OF sans besoins.';
  end if;

  for b in select value from jsonb_array_elements(v_of.besoins) loop
    begin
      v_article := (b->>'articleId')::uuid;
    exception when invalid_text_representation then
      raise exception 'Article ingredient invalide.';
    end;
    if v_article is null then
      raise exception 'Article ingredient manquant.';
    end if;
    select a.id, a.code into v_article, v_code from public.articles a
     where a.id = v_article and a.client_id = v_client
     limit 1;
    if not found then
      raise exception 'Article ingredient introuvable.';
    end if;

    v_remaining := (b->>'qty')::numeric;
    if v_remaining is null or v_remaining <= 0 then
      raise exception 'Besoin invalide.';
    end if;

    for v_lot in
      select l.id, l.numero, l.qte_rest, l.pu
        from public.lots l
       where l.client_id = v_client
         and l.article_id = v_article
         and l.site_id = v_of.site_id
         and not l.bloque
         and l.qte_rest > 0
       order by l.congele asc, l.dlc asc nulls last, l.date_reception asc, l.id asc
         for update
    loop
      exit when v_remaining <= 0;
      v_take := least(v_lot.qte_rest, v_remaining);
      update public.lots l set qte_rest = l.qte_rest - v_take where l.id = v_lot.id;
      v_remaining := round(v_remaining - v_take, 4);
      v_consommations := v_consommations || jsonb_build_object(
        'articleId', v_article,
        'code', v_code,
        'lotId', v_lot.id,
        'numero', v_lot.numero,
        'qty', v_take,
        'pu', coalesce(v_lot.pu, 0),
        'puEstime', coalesce(v_lot.pu, 0) <= 0
      );
      insert into public.mouvements (client_id, article_id, lot_id, site_id, type, qte, pu, ref, motif)
      values (v_client, v_article, v_lot.id, v_of.site_id, 'production', -v_take, coalesce(v_lot.pu, 0), v_of.numero, 'Production');
    end loop;

    if v_remaining > 0 then
      v_manquants := v_manquants || jsonb_build_object(
        'articleId', v_article,
        'code', v_code,
        'qty', v_remaining
      );
      insert into public.mouvements (client_id, article_id, lot_id, site_id, type, qte, pu, ref, motif)
      values (v_client, v_article, null, v_of.site_id, 'production', -v_remaining, 0, v_of.numero, 'Production sans stock');
    end if;
  end loop;

  update public.ordres_fabrication o
     set statut = 'encours',
         date_lancement = coalesce(o.date_lancement, current_date),
         consommations = v_consommations,
         manquants = v_manquants
   where o.id = p_of_id;

  return jsonb_build_object(
    'of_id', p_of_id,
    'numero', v_of.numero,
    'consommations', jsonb_array_length(v_consommations),
    'manquants', jsonb_array_length(v_manquants)
  );
end;
$$;

-- ---------------------------------------------------------------------
-- Cloture partielle ou totale : recoit le lot produit au cout connu
-- (matiere consommee + hors-œuvre par unite ; la main-d'oeuvre n'est pas
-- calculable sans taux horaire -> cout des couts connus uniquement).
-- ---------------------------------------------------------------------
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
  v_auth uuid := auth.uid();
  v_client uuid;
  v_role text;
  v_of record;
  v_produit uuid;
  v_rendement numeric;
  v_energie numeric;
  v_emballage numeric;
  v_frais numeric;
  v_numero text;
  v_rest numeric;
  v_known numeric := 0;
  v_pu_estime boolean := false;
  v_overhead_unit numeric := 0;
  v_per_unit numeric;
  v_lot_id uuid;
  v_block boolean := false;
  v_cout_estime boolean := false;
  v_new_statut text;
begin
  if v_auth is null then
    raise exception 'Non authentifie.';
  end if;
  if p_of_id is null then
    raise exception 'OF obligatoire.';
  end if;
  if p_qte is null or p_qte <= 0 or p_qte > 100000000 then
    raise exception 'Quantite realisee invalide.';
  end if;
  v_numero := trim(coalesce(p_numero_lot, ''));
  if length(v_numero) < 1 or length(v_numero) > 80 then
    raise exception 'Numero de lot invalide.';
  end if;
  if p_dlc is null or p_dlc < current_date then
    raise exception 'DLC invalide (doit etre au moins au jour).';
  end if;

  select u.client_id, u.role::text into v_client, v_role
    from public.utilisateurs u
   where u.auth_user_id = v_auth
   limit 1;
  if v_client is null then
    raise exception 'Compte introuvable.';
  end if;
  if v_role not in ('proprietaire', 'labo') then
    raise exception 'Role non autorise.';
  end if;

  select o.* into v_of from public.ordres_fabrication o
   where o.id = p_of_id
     for update;
  if not found then
    raise exception 'OF introuvable.';
  end if;
  if v_of.client_id <> v_client then
    raise exception 'OF hors perimetre.';
  end if;
  if v_of.statut not in ('encours', 'partiel') then
    raise exception 'OF non lance.';
  end if;

  v_rest := v_of.qte_prevue - v_of.qte_realisee;
  if p_qte > v_rest then
    raise exception 'Quantite superieure au reste a produire.';
  end if;

  select rf.produit_id, rv.rendement_qte, rv.energie, rv.emballage, rv.frais_generaux
    into v_produit, v_rendement, v_energie, v_emballage, v_frais
    from public.recette_familles rf
    join public.recette_versions rv on rv.id = v_of.version_id
   where rf.id = v_of.famille_id
     and rf.client_id = v_client;
  if not found or v_produit is null then
    raise exception 'Recette introuvable.';
  end if;

  select coalesce(sum((t.val->>'qty')::numeric * coalesce((t.val->>'pu')::numeric, 0)), 0),
         coalesce(bool_or(coalesce((t.val->>'pu')::numeric, 0) <= 0), false)
    into v_known, v_pu_estime
    from jsonb_array_elements(coalesce(v_of.consommations, '[]'::jsonb)) as t(val);

  v_overhead_unit := case when coalesce(v_rendement, 0) > 0
    then (coalesce(v_energie, 0) + coalesce(v_emballage, 0) + coalesce(v_frais, 0)) / v_rendement
    else 0 end;
  v_per_unit := round(v_known / p_qte + v_overhead_unit, 2);
  if v_per_unit < 0 then
    v_per_unit := 0;
  end if;

  select exists(
    select 1
      from jsonb_array_elements(coalesce(v_of.consommations, '[]'::jsonb)) as t(val)
      join public.lots l on l.id = (t.val->>'lotId')::uuid
     where l.bloque
  ) into v_block;

  v_cout_estime := jsonb_array_length(coalesce(v_of.manquants, '[]'::jsonb)) > 0 or v_pu_estime;

  insert into public.lots (client_id, article_id, site_id, numero, qte_init, qte_rest, pu, dlc, date_reception, ref, bloque)
  values (v_client, v_produit, v_of.site_id, v_numero, p_qte, p_qte, v_per_unit, p_dlc, current_date, v_of.numero, v_block)
  returning id into v_lot_id;

  insert into public.mouvements (client_id, article_id, lot_id, site_id, type, qte, pu, ref, motif)
  values (v_client, v_produit, v_lot_id, v_of.site_id, 'production', p_qte, v_per_unit, v_of.numero, 'Production');

  v_new_statut := case when v_of.qte_realisee + p_qte >= v_of.qte_prevue
    then 'termine' else 'partiel' end;

  update public.ordres_fabrication o
     set qte_realisee = o.qte_realisee + p_qte,
         statut = v_new_statut,
         lots_produits = o.lots_produits || jsonb_build_object(
           'lotId', v_lot_id, 'numero', v_numero, 'qty', p_qte),
         cout_reel = o.cout_reel + round(v_per_unit * p_qte, 2)
   where o.id = p_of_id;

  return jsonb_build_object(
    'of_id', p_of_id,
    'numero', v_of.numero,
    'lot_id', v_lot_id,
    'qte', p_qte,
    'cout_unitaire', v_per_unit,
    'cout_estime', v_cout_estime,
    'statut', v_new_statut,
    'lot_bloque', v_block
  );
end;
$$;

-- Frontiere d'autorisation : execution uniquement roles applicatifs.
revoke execute on function public.creer_of(uuid, uuid, numeric, date, text) from public, anon;
grant execute on function public.creer_of(uuid, uuid, numeric, date, text) to authenticated, service_role;
revoke execute on function public.demarrer_of(uuid) from public, anon;
grant execute on function public.demarrer_of(uuid) to authenticated, service_role;
revoke execute on function public.terminer_of(uuid, numeric, text, date) from public, anon;
grant execute on function public.terminer_of(uuid, numeric, text, date) to authenticated, service_role;

-- ===== 08-transferts.sql =====
-- =====================================================================
-- PatisGest - Sprint 2 : transferts de stock entre sites
--   * transferer_article : consomme en FEFO sur le site de depart et
--     recree les lots miroirs (meme numero, DLC, PU, congele) sur le
--     site d'arrivee, avec les deux mouvements, en UNE transaction.
-- Contrairement aux ventes et aux OF, un transfert ne peut PAS creer
-- de manque : le stock disponible (hors lots bloques) doit couvrir la
-- quantite. Toutes les ecritures passent par la fonction (SECURITY
-- DEFINER, frontiere d'autorisation testee) : aucune politique
-- INSERT/UPDATE sur transferts. Rejouable (idempotent au niveau DDL).
-- =====================================================================

create or replace function public.transferer_article(
  p_article_id uuid,
  p_from_site_id uuid,
  p_to_site_id uuid,
  p_qte numeric,
  p_motif text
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
  v_article_client uuid;
  v_from_client uuid;
  v_to_client uuid;
  v_available numeric;
  v_remaining numeric;
  v_take numeric;
  v_transfert_id uuid;
  v_ref text;
  v_lignes jsonb := '[]'::jsonb;
  v_ligne jsonb;
  v_lot record;
  v_dest_id uuid;
  v_motif text;
begin
  if v_auth is null then
    raise exception 'Non authentifie.';
  end if;
  if p_article_id is null or p_from_site_id is null or p_to_site_id is null then
    raise exception 'Article et sites obligatoires.';
  end if;
  if p_from_site_id = p_to_site_id then
    raise exception 'Sites de depart et d arrivee distincts requis.';
  end if;
  if p_qte is null or p_qte <= 0 or p_qte > 100000000 then
    raise exception 'Quantite invalide.';
  end if;
  v_motif := nullif(trim(coalesce(p_motif, '')), '');
  if v_motif is not null and length(v_motif) > 120 then
    raise exception 'Motif trop long (120 caractères maximum).';
  end if;

  select u.client_id, u.role::text into v_client, v_role
    from public.utilisateurs u
   where u.auth_user_id = v_auth
   limit 1;
  if v_client is null then
    raise exception 'Compte introuvable.';
  end if;
  if v_role not in ('proprietaire', 'labo') then
    raise exception 'Role non autorise a transférer.';
  end if;

  select a.client_id into v_article_client from public.articles a where a.id = p_article_id;
  if v_article_client is null then
    raise exception 'Article introuvable.';
  end if;
  if v_article_client <> v_client then
    raise exception 'Article hors perimetre.';
  end if;

  select s.client_id into v_from_client from public.sites s where s.id = p_from_site_id;
  if v_from_client is null then
    raise exception 'Site de depart introuvable.';
  end if;
  if v_from_client <> v_client then
    raise exception 'Site de depart hors perimetre.';
  end if;

  select s.client_id into v_to_client from public.sites s where s.id = p_to_site_id;
  if v_to_client is null then
    raise exception 'Site d arrivee introuvable.';
  end if;
  if v_to_client <> v_client then
    raise exception 'Site d arrivee hors perimetre.';
  end if;

  -- Stock disponible au depart (hors lots bloques) : pas de manque autorisé.
  select coalesce(sum(l.qte_rest), 0) into v_available
    from public.lots l
   where l.client_id = v_client
     and l.article_id = p_article_id
     and l.site_id = p_from_site_id
     and not l.bloque
     and l.qte_rest > 0;
  if p_qte > v_available then
    raise exception '%', 'Stock disponible insuffisant pour ce transfert (disponible : ' || v_available || ').';
  end if;

  v_remaining := round(p_qte, 4);
  v_ref := 'TR-' || upper(substr(md5(gen_random_uuid()::text), 1, 8));

  for v_lot in
    select l.id, l.numero, l.qte_rest, l.pu, l.dlc, l.congele, l.date_reception, l.fournisseur_id
      from public.lots l
     where l.client_id = v_client
       and l.article_id = p_article_id
       and l.site_id = p_from_site_id
       and not l.bloque
       and l.qte_rest > 0
     order by l.congele asc, l.dlc asc nulls last, l.date_reception asc, l.id asc
       for update
  loop
    exit when v_remaining <= 0;
    v_take := least(v_lot.qte_rest, v_remaining);
    update public.lots l set qte_rest = l.qte_rest - v_take where l.id = v_lot.id;
    v_remaining := round(v_remaining - v_take, 4);

    insert into public.lots
      (client_id, article_id, site_id, fournisseur_id, numero, qte_init, qte_rest, pu, dlc, date_reception, ref, congele, bloque)
    values
      (v_client, p_article_id, p_to_site_id, v_lot.fournisseur_id, v_lot.numero, v_take, v_take,
       v_lot.pu, v_lot.dlc, v_lot.date_reception, v_ref, v_lot.congele, false)
    returning id into v_dest_id;

    insert into public.mouvements (client_id, article_id, lot_id, site_id, type, qte, pu, ref, motif)
    values (v_client, p_article_id, v_lot.id, p_from_site_id, 'transfert', -v_take, v_lot.pu, v_ref, 'Transfert');
    insert into public.mouvements (client_id, article_id, lot_id, site_id, type, qte, pu, ref, motif)
    values (v_client, p_article_id, v_dest_id, p_to_site_id, 'transfert', v_take, v_lot.pu, v_ref, 'Transfert');

    v_ligne := jsonb_build_object(
      'articleId', p_article_id,
      'fromLotId', v_lot.id,
      'toLotId', v_dest_id,
      'numero', v_lot.numero,
      'qty', v_take
    );
    v_lignes := v_lignes || v_ligne;
  end loop;

  if v_remaining > 0 then
    raise exception 'Stock disponible insuffisant pour ce transfert.';
  end if;

  insert into public.transferts
    (client_id, date_transfert, from_site_id, to_site_id, motif, lignes)
  values
    (v_client, current_date, p_from_site_id, p_to_site_id, v_motif, v_lignes)
  returning id into v_transfert_id;

  return jsonb_build_object(
    'transfert_id', v_transfert_id,
    'ref', v_ref,
    'lots', jsonb_array_length(v_lignes),
    'qte', p_qte
  );
end;
$$;

revoke execute on function public.transferer_article(uuid, uuid, uuid, numeric, text) from public, anon;
grant execute on function public.transferer_article(uuid, uuid, uuid, numeric, text) to authenticated, service_role;

-- ===== 09-journaux-ecritures.sql =====
-- =====================================================================
-- Migration 09 — Journaux : clôture (six flux), qualité/HACCP,
-- planning, Cake Design. Écritures RLS + RPC sécurisées.
-- Projet : evepzygucfxarpdnflzv (appliquée à distance le 2026-11-17).
-- =====================================================================

-- ------------------------------------------------- colonnes & contraintes
ALTER TABLE public.clotures ADD COLUMN IF NOT EXISTS revision integer DEFAULT 1; ALTER TABLE public.clotures ADD COLUMN IF NOT EXISTS agent_id uuid; ALTER TABLE public.clotures ALTER COLUMN revision SET DEFAULT 1;
CREATE UNIQUE INDEX IF NOT EXISTS clotures_revision_unique
  ON public.clotures (client_id, date_cloture, site_id, revision);

ALTER TABLE public.non_conformites ADD COLUMN IF NOT EXISTS historique jsonb NOT NULL DEFAULT '[]'::jsonb;
ALTER TABLE public.cakes ADD COLUMN IF NOT EXISTS paiements jsonb NOT NULL DEFAULT '[]'::jsonb;

-- Statuts NC : valeurs seed 'Ouverte'/'Clôturée' + minuscules (sans accent)
ALTER TABLE public.non_conformites DROP CONSTRAINT IF EXISTS non_conformites_statut_valid;
ALTER TABLE public.non_conformites ADD CONSTRAINT non_conformites_statut_valid
  CHECK (statut IN ('ouverte','cloturee','Ouverte','Clôturée'));

-- Statuts cakes alignés sur les transitions (devis/acompte/confirme/produit/livre/annule)
ALTER TABLE public.cakes DROP CONSTRAINT IF EXISTS cakes_statut_valid;
ALTER TABLE public.cakes ADD CONSTRAINT cakes_statut_valid
  CHECK (statut IN ('devis','acompte','confirme','produit','livre','annule'));

ALTER TABLE public.bons_commande DROP CONSTRAINT IF EXISTS bons_commande_statut_valid;
ALTER TABLE public.bons_commande ADD CONSTRAINT bons_commande_statut_valid
  CHECK (statut IN ('commande','partiel','recu'));

-- ------------------------------------------------- politiques RLS
CREATE POLICY insert_temp ON public.releve_temperatures
  FOR INSERT TO authenticated WITH CHECK (
    client_id = public.patisgest_mon_client()
    AND public.patisgest_mon_role() IN ('proprietaire','labo'));

CREATE POLICY insert_nettoyage ON public.nettoyages
  FOR INSERT TO authenticated WITH CHECK (
    client_id = public.patisgest_mon_client()
    AND public.patisgest_mon_role() IN ('proprietaire','labo'));

-- Mise à jour du pointeur « fait » (bascule de tâche/nettoyage)
CREATE POLICY update_nettoyage ON public.nettoyages
  FOR UPDATE TO authenticated USING (
    client_id = public.patisgest_mon_client()
    AND public.patisgest_mon_role() IN ('proprietaire','labo'))
  WITH CHECK (
    client_id = public.patisgest_mon_client()
    AND public.patisgest_mon_role() IN ('proprietaire','labo'));

-- NC : le statut est imposé 'ouverte' à l'ouverture (passer par la RPC pour clôturer)
CREATE POLICY insert_non_conformite ON public.non_conformites
  FOR INSERT TO authenticated WITH CHECK (
    client_id = public.patisgest_mon_client()
    AND public.patisgest_mon_role() IN ('proprietaire','labo')
    AND statut IN ('ouverte','Ouverte'));

CREATE POLICY insert_tache ON public.taches_planning
  FOR INSERT TO authenticated WITH CHECK (
    client_id = public.patisgest_mon_client()
    AND public.patisgest_mon_role() IN ('proprietaire','labo'));

CREATE POLICY update_tache ON public.taches_planning
  FOR UPDATE TO authenticated USING (
    client_id = public.patisgest_mon_client()
    AND public.patisgest_mon_role() IN ('proprietaire','labo'))
  WITH CHECK (
    client_id = public.patisgest_mon_client()
    AND public.patisgest_mon_role() IN ('proprietaire','labo'));

-- clotures / cakes / bons_commande / historique_prix : AUCUNE policy d'écriture
-- → écritures uniquement via les RPC security definer (clôture, cakes, commandes).

-- =====================================================================
-- RPC : saisir_cloture — clôture déclarative six flux avec révisions
-- =====================================================================
create or replace function public.saisir_cloture(
  p_date date, p_site_id uuid, p_lignes jsonb, p_revise boolean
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
  v_revision int := 1;
  l jsonb;
  v_article uuid;
  v_count int := 0;
  v_enriched jsonb := '[]'::jsonb;
  v_art record;
  v_produit numeric;
  v_out jsonb;
begin
  if v_auth is null then raise exception 'Non authentifie.'; end if;

  select u.client_id, u.role::text into v_client, v_role
    from public.utilisateurs u where u.auth_user_id = v_auth limit 1;
  if v_client is null then raise exception 'Compte introuvable.'; end if;
  if v_role not in ('proprietaire','labo') then
    raise exception 'Role non autorise.';
  end if;
  if p_date is null or p_date > current_date then raise exception 'Date invalide.'; end if;
  if p_site_id is null then raise exception 'Site obligatoire.'; end if;

  select s.client_id into v_site_client from public.sites s where s.id = p_site_id;
  if v_site_client is null then raise exception 'Site introuvable.'; end if;
  if v_site_client <> v_client then raise exception 'Site hors perimetre.'; end if;

  if p_lignes is null or jsonb_typeof(p_lignes) <> 'array'
     or jsonb_array_length(p_lignes) < 1 or jsonb_array_length(p_lignes) > 100 then
    raise exception 'Liste de produits invalide (1 a 100).';
  end if;

  select count(*) into v_existing from public.clotures c
    where c.client_id = v_client and c.date_cloture = p_date and c.site_id = p_site_id;
  if v_existing > 0 then
    if coalesce(p_revise, false) = false then
      raise exception 'Une cloture existe deja pour ce site et cette date. Cochez correction pour creer une nouvelle revision.';
    end if;
    select coalesce(max(c.revision), 0) + 1 into v_revision from public.clotures c
      where c.client_id = v_client and c.date_cloture = p_date and c.site_id = p_site_id;
  end if;

  for l in select value from jsonb_array_elements(p_lignes) loop
    begin
      v_article := (l->>'articleId')::uuid;
    exception when invalid_text_representation then
      raise exception 'Article de cloture invalide.';
    end;
    if v_count >= 100 then raise exception 'Trop de produits (100 maximum).'; end if;

    select a.id, a.code, a.nom, a.unite, a.pu_ht, a.niveau into v_art
      from public.articles a where a.id = v_article and a.client_id = v_client;
    if not found then raise exception 'Article introuvable ou hors perimetre.'; end if;
    if v_art.niveau <> 'produit' then raise exception 'Seuls les produits finis se cloturent.'; end if;

    v_produit := (l->>'produit')::numeric;
    if v_produit is null or v_produit < 0 or v_produit > 1000000000
       or v_produit <> round(v_produit, 4) then
      raise exception 'Quantite produite invalide.';
    end if;
    if coalesce((l->>'vendu')::numeric, -1) < 0 or coalesce((l->>'reporte')::numeric, -1) < 0
       or coalesce((l->>'jete')::numeric, -1) < 0 or coalesce((l->>'casse')::numeric, -1) < 0
       or coalesce((l->>'offert')::numeric, -1) < 0 then
      raise exception 'Flux negatif interdit.';
    end if;

    v_enriched := v_enriched || jsonb_build_object(
      'articleId', v_article,
      'code', v_art.code,
      'name', v_art.nom,
      'unit', v_art.unite,
      'priceHT', coalesce(v_art.pu_ht, 0),
      'produit', v_produit,
      'vendu', coalesce((l->>'vendu')::numeric, 0),
      'reporte', coalesce((l->>'reporte')::numeric, 0),
      'jete', coalesce((l->>'jete')::numeric, 0),
      'casse', coalesce((l->>'casse')::numeric, 0),
      'offert', coalesce((l->>'offert')::numeric, 0));
    v_count := v_count + 1;
  end loop;

  insert into public.clotures (client_id, date_cloture, site_id, revision, lignes, agent_id)
  values (v_client, p_date, p_site_id, v_revision, v_enriched, v_auth)
  returning id into v_out;

  return jsonb_build_object(
    'cloture_id', v_out,
    'revision', v_revision,
    'lignes', v_count);
end;
$$;

revoke execute on function public.saisir_cloture(date, uuid, jsonb, boolean) from public, anon;
grant execute on function public.saisir_cloture(date, uuid, jsonb, boolean) to authenticated, service_role;

-- =====================================================================
-- RPC : maj_non_conformite — ouverture historisée / clôture avec action
-- =====================================================================
create or replace function public.maj_non_conformite(p_id uuid, p_statut text, p_action text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_auth uuid := auth.uid();
  v_client uuid;
  v_role text;
  nc record;
  v_new text;
  v_hist jsonb;
  v_action text := nullif(trim(coalesce(p_action, '')), '');
begin
  if v_auth is null then raise exception 'Non authentifie.'; end if;
  select u.client_id, u.role::text into v_client, v_role
    from public.utilisateurs u where u.auth_user_id = v_auth limit 1;
  if v_client is null then raise exception 'Compte introuvable.'; end if;
  if v_role not in ('proprietaire','labo') then raise exception 'Role non autorise.'; end if;

  if p_statut not in ('ouverte','cloturee') then raise exception 'Statut invalide.'; end if;
  if length(coalesce(p_action, '')) > 500 then raise exception 'Action corrective trop longue (500 max).'; end if;

  select c.* into nc from public.non_conformites c where c.id = p_id for update;
  if not found then raise exception 'Non-conformite introuvable.'; end if;
  if nc.client_id <> v_client then raise exception 'Non-conformite hors perimetre.'; end if;

  if p_statut = 'cloturee' and v_action is null then
    raise exception 'Renseignez une action corrective avant de cloturer.';
  end if;

  v_new := case when lower(nc.statut) in ('ouverte') then 'ouverte' else 'cloturee' end;
  if p_statut = v_new then
    raise exception 'Statut deja applique.';
  end if;

  v_hist := coalesce(nc.historique, '[]'::jsonb) || jsonb_build_object(
    'at', now(), 'statut', p_statut, 'action', coalesce(v_action, ''));

  update public.non_conformites c
    set statut = p_statut,
        action = coalesce(nullif(trim(v_action), ''), c.action),
        historique = v_hist
   where c.id = p_id
   returning c.id, c.statut into nc;

  return jsonb_build_object('id', nc.id, 'statut', nc.statut);
end;
$$;

revoke execute on function public.maj_non_conformite(uuid, text, text) from public, anon;
grant execute on function public.maj_non_conformite(uuid, text, text) to authenticated, service_role;

-- =====================================================================
-- RPC : creer_cake — devis Cake Design (rétroplanning J-3/J-1/J)
-- =====================================================================
create or replace function public.creer_cake(
  p_client_nom text, p_telephone text, p_date_event date, p_nb_parts int,
  p_prix_ht numeric, p_options jsonb, p_notes text, p_cgv boolean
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
  v_id uuid;
  v_numero text;
  v_retro jsonb;
  v_opts jsonb := '[]'::jsonb;
  o jsonb;
  v_cout numeric;
  v_min int;
  v_nom text;
begin
  if v_auth is null then raise exception 'Non authentifie.'; end if;
  select u.client_id, u.role::text into v_client, v_role
    from public.utilisateurs u where u.auth_user_id = v_auth limit 1;
  if v_client is null then raise exception 'Compte introuvable.'; end if;
  if v_role not in ('proprietaire','labo','vendeur') then raise exception 'Role non autorise.'; end if;

  if p_client_nom is null or length(trim(p_client_nom)) < 1 or length(trim(p_client_nom)) > 100 then
    raise exception 'Nom du client requis (1 a 100 caracteres).';
  end if;
  if p_telephone is not null and length(p_telephone) > 40 then
    raise exception 'Telephone trop long (40 max).';
  end if;
  if p_date_event is null or p_date_event < DATE '2000-01-04' then
    raise exception 'Date d''evenement invalide.';
  end if;
  if p_nb_parts is null or p_nb_parts < 1 or p_nb_parts > 10000 then
    raise exception 'Nombre de parts invalide (1 a 10000).';
  end if;
  if p_prix_ht is null or p_prix_ht <= 0 or p_prix_ht > 100000000000 then
    raise exception 'Prix HT invalide.';
  end if;
  if coalesce(p_notes, '') <> '' and length(p_notes) > 500 then
    raise exception 'Notes trop longues (500 max).';
  end if;

  if p_options is not null and jsonb_typeof(p_options) = 'array' then
    if jsonb_array_length(p_options) > 50 then
      raise exception 'Trop d''options (50 max).';
    end if;
    for o in select value from jsonb_array_elements(p_options) loop
      v_nom := trim(coalesce(o->>'name', ''));
      v_cout := (o->>'cout')::numeric;
      v_min := (o->>'minutes')::integer;
      if v_nom = '' or length(v_nom) > 100 then raise exception 'Option : nom requis (100 max).'; end if;
      if v_cout is null or v_cout < 0 or v_cout > 1000000000 then
        raise exception 'Option : cout invalide.'; end if;
      if v_min is null or v_min < 0 or v_min > 100000 then
        raise exception 'Option : duree invalide.'; end if;
      v_opts := v_opts || jsonb_build_object('name', v_nom, 'cout', v_cout, 'minutes', v_min);
    end loop;
  end if;

  v_numero := 'DEV-' || upper(substr(md5(gen_random_uuid()::text), 1, 8));
  v_retro := jsonb_build_array(
    jsonb_build_object('date', p_date_event - 3, 'task', 'Valider le devis', 'done', false),
    jsonb_build_object('date', p_date_event - 1, 'task', 'Préparer structure + crémage', 'done', false),
    jsonb_build_object('date', p_date_event, 'task', 'Décorer + livrer', 'done', false));

  insert into public.cakes (
    client_id, numero, client_nom, telephone, date_event, retro, nb_parts,
    options, prix_ht, acompte, statut, notes, cgv, agent_id)
  values (
    v_client, v_numero, trim(p_client_nom), nullif(trim(coalesce(p_telephone, '')), ''),
    p_date_event, v_retro, p_nb_parts, v_opts, p_prix_ht, 0, 'devis',
    nullif(trim(coalesce(p_notes, '')), ''), coalesce(p_cgv, false), v_auth)
  returning id into v_id;

  return jsonb_build_object('cake_id', v_id, 'numero', v_numero);
end;
$$;

revoke execute on function public.creer_cake(text, text, date, integer, numeric, jsonb, text, boolean) from public, anon;
grant execute on function public.creer_cake(text, text, date, integer, numeric, jsonb, text, boolean) to authenticated, service_role;

-- =====================================================================
-- RPC : evoluer_cake — paiements et transitions verrouillées
-- =====================================================================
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
begin
  if v_auth is null then raise exception 'Non authentifie.'; end if;
  select u.client_id, u.role::text into v_client, v_role
    from public.utilisateurs u where u.auth_user_id = v_auth limit 1;
  if v_client is null then raise exception 'Compte introuvable.'; end if;
  if v_role not in ('proprietaire','labo','vendeur') then raise exception 'Role non autorise.'; end if;
  if p_transition not in ('payer','confirme','produit','livre','annule') then
    raise exception 'Transition invalide.';
  end if;

  select k.* into c from public.cakes k where k.id = p_id for update;
  if not found then raise exception 'Devis introuvable.'; end if;
  if c.client_id <> v_client then raise exception 'Devis hors perimetre.'; end if;

  v_paid := coalesce(c.acompte, 0);

  if p_transition = 'payer' then
    if c.statut not in ('devis','acompte','confirme','produit') then
      raise exception 'Paiement impossible depuis le statut %.', c.statut;
    end if;
    if v_montant is null or v_montant <= 0 or v_montant > (c.prix_ht - v_paid) then
      raise exception 'Montant de paiement invalide.';
    end if;
    v_type := case when c.statut in ('devis','acompte') then 'acompte' else 'solde' end;
    update public.cakes k
      set acompte = v_paid + v_montant,
          paiements = coalesce(k.paiements, '[]'::jsonb) || jsonb_build_object(
            'at', now(), 'type', v_type, 'montant', v_montant, 'by', v_auth),
          statut = case when k.statut = 'devis' then 'acompte' else k.statut end
     where k.id = p_id
     returning k.statut into c;
    v_new := c.statut;

  elsif p_transition = 'confirme' then
    if c.statut <> 'acompte' then
      raise exception 'Confirmation possible uniquement depuis l''acompte (statut actuel : %).', c.statut;
    end if;
    v_req := ceil(c.prix_ht * 30)::numeric / 100;
    if v_paid < v_req then
      raise exception 'Acompte insuffisant : au moins % HT requis (30 %%).', v_req;
    end if;
    update public.cakes k set statut = 'confirme' where k.id = p_id returning k.statut into c;
    v_new := c.statut;

  elsif p_transition = 'produit' then
    if c.statut <> 'confirme' then
      raise exception 'Production possible uniquement depuis confirmé (statut actuel : %).', c.statut;
    end if;
    update public.cakes k set statut = 'produit' where k.id = p_id returning k.statut into c;
    v_new := c.statut;

  elsif p_transition = 'livre' then
    if c.statut <> 'produit' then
      raise exception 'Livraison possible uniquement depuis produit (statut actuel : %).', c.statut;
    end if;
    if v_paid < c.prix_ht then
      raise exception 'Le solde doit etre entierement enregistre avant livraison.';
    end if;
    update public.cakes k set statut = 'livre' where k.id = p_id returning k.statut into c;
    v_new := c.statut;

  else -- annule
    if c.statut not in ('devis','acompte','confirme','produit') then
      raise exception 'Annulation impossible depuis le statut %.', c.statut;
    end if;
    update public.cakes k set statut = 'annule' where k.id = p_id returning k.statut into c;
    v_new := c.statut;
  end if;

  return jsonb_build_object(
    'statut', v_new,
    'paid', v_paid + coalesce(case when p_transition = 'payer' then v_montant else 0 end, 0),
    'balance', c.prix_ht - (v_paid + coalesce(case when p_transition = 'payer' then v_montant else 0 end, 0)));
end;
$$;

revoke execute on function public.evoluer_cake(uuid, text, numeric) from public, anon;
grant execute on function public.evoluer_cake(uuid, text, numeric) to authenticated, service_role;

-- ===== 10-achats-commandes.sql =====
-- =====================================================================
-- Migration 10 — Achats : bons de commande multi-lignes + réceptions.
-- Projet : evepzygucfxarpdnflzv (appliquée à distance le 2026-11-17).
-- (colonnes statut/lignes/notes déjà présentes ; contrôles ici)
-- =====================================================================

-- =====================================================================
-- RPC : creer_commande — BC multi-lignes (1..100), sans écriture RLS
-- =====================================================================
create or replace function public.creer_commande(
  p_fournisseur_id uuid,
  p_lignes jsonb,
  p_notes text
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
  v_four_client uuid;
  v_numero text;
  v_id uuid;
  v_lignes jsonb := '[]'::jsonb;
  v_article uuid;
  v_qte numeric;
  v_pu numeric;
  l jsonb;
begin
  if v_auth is null then raise exception 'Non authentifie.'; end if;
  if p_fournisseur_id is null then raise exception 'Fournisseur obligatoire.'; end if;
  if p_lignes is null or jsonb_typeof(p_lignes) <> 'array' or jsonb_array_length(p_lignes) < 1
     or jsonb_array_length(p_lignes) > 100 then
    raise exception 'Ajoutez au moins une ligne (100 maximum).';
  end if;
  if p_notes is not null and length(p_notes) > 500 then
    raise exception 'Notes trop longues (500 caracteres maximum).';
  end if;

  select u.client_id, u.role::text into v_client, v_role
    from public.utilisateurs u where u.auth_user_id = v_auth limit 1;
  if v_client is null then raise exception 'Compte introuvable.'; end if;
  if v_role not in ('proprietaire','labo') then raise exception 'Role non autorise.'; end if;

  select f.client_id into v_four_client from public.fournisseurs f where f.id = p_fournisseur_id;
  if v_four_client is null then raise exception 'Fournisseur introuvable.'; end if;
  if v_four_client <> v_client then raise exception 'Fournisseur hors perimetre.'; end if;

  for l in select value from jsonb_array_elements(p_lignes) loop
    begin
      v_article := (l->>'articleId')::uuid;
    exception when invalid_text_representation then
      raise exception 'Article de ligne invalide.';
    end;
    v_qte := (l->>'qte')::numeric;
    v_pu := (l->>'pu')::numeric;
    if v_qte is null or v_qte <= 0 or v_qte > 100000000 then
      raise exception 'Quantite de ligne invalide.';
    end if;
    if v_pu is null or v_pu < 0 or v_pu > 100000000 then
      raise exception 'Prix unitaire de ligne invalide.';
    end if;
    if not exists (select 1 from public.articles a where a.id = v_article and a.client_id = v_client) then
      raise exception 'Article introuvable ou hors perimetre.';
    end if;
    v_lignes := v_lignes || jsonb_build_object('articleId', v_article, 'qte', v_qte, 'pu', v_pu, 'recu', 0);
  end loop;

  v_numero := 'BC-' || upper(substr(md5(gen_random_uuid()::text), 1, 8));
  insert into public.bons_commande (client_id, fournisseur_id, numero, date_bc, statut, lignes, notes)
  values (v_client, p_fournisseur_id, v_numero, current_date, 'commande', v_lignes, nullif(trim(coalesce(p_notes,'')),''))
  returning id into v_id;

  return jsonb_build_object('commande_id', v_id, 'numero', v_numero, 'lignes', jsonb_array_length(v_lignes));
end;
$$;

revoke execute on function public.creer_commande(uuid, jsonb, text) from public, anon;
grant execute on function public.creer_commande(uuid, jsonb, text) to authenticated, service_role;

-- =====================================================================
-- RPC : recevoir_commande — réception partielle/totale → lots + mouvements
-- + historique des prix (alerte >10 %) ; statut partiel/recu
-- =====================================================================
create or replace function public.recevoir_commande(
  p_commande_id uuid,
  p_site_id uuid,
  p_receptions jsonb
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
  v_bc record;
  v_site_client uuid;
  v_lignes jsonb;
  v_idx integer;
  v_qte numeric;
  v_numero text;
  v_dlc date;
  v_line jsonb;
  v_rest numeric;
  v_lot_id uuid;
  v_n_lots integer := 0;
  v_all_done boolean := true;
  r jsonb;
begin
  if v_auth is null then raise exception 'Non authentifie.'; end if;
  if p_commande_id is null or p_site_id is null then raise exception 'Commande et site obligatoires.'; end if;
  if p_receptions is null or jsonb_typeof(p_receptions) <> 'array' or jsonb_array_length(p_receptions) < 1
     or jsonb_array_length(p_receptions) > 100 then
    raise exception 'Reception invalide (1 a 100 lignes).';
  end if;

  select u.client_id, u.role::text into v_client, v_role
    from public.utilisateurs u where u.auth_user_id = v_auth limit 1;
  if v_client is null then raise exception 'Compte introuvable.'; end if;
  if v_role not in ('proprietaire','labo') then raise exception 'Role non autorise.'; end if;

  select s.client_id into v_site_client from public.sites s where s.id = p_site_id;
  if v_site_client is null then raise exception 'Site introuvable.'; end if;
  if v_site_client <> v_client then raise exception 'Site hors perimetre.'; end if;

  select b.* into v_bc from public.bons_commande b where b.id = p_commande_id for update;
  if not found then raise exception 'Commande introuvable.'; end if;
  if v_bc.client_id <> v_client then raise exception 'Commande hors perimetre.'; end if;
  if v_bc.statut = 'recu' then raise exception 'Commande deja entierement recue.'; end if;

  v_lignes := coalesce(v_bc.lignes, '[]'::jsonb);
  if jsonb_typeof(v_lignes) <> 'array' or jsonb_array_length(v_lignes) = 0 then
    raise exception 'Commande sans lignes.';
  end if;

  for r in select value from jsonb_array_elements(p_receptions) loop
    v_idx := (r->>'index')::integer;
    v_qte := (r->>'qte')::numeric;
    v_numero := trim(coalesce(r->>'numero',''));
    begin
      v_dlc := (r->>'dlc')::date;
    exception when invalid_text_representation or datetime_field_overflow then
      raise exception 'DLC invalide.';
    end;
    if v_idx is null or v_idx < 0 or v_idx >= jsonb_array_length(v_lignes) then
      raise exception 'Ligne de commande inexistante.';
    end if;
    if v_qte is null or v_qte <= 0 or v_qte > 100000000 then
      raise exception 'Quantite recue invalide.';
    end if;
    if length(v_numero) < 1 or length(v_numero) > 80 then
      raise exception 'Numero de lot invalide.';
    end if;
    if v_dlc is null or v_dlc < current_date then
      raise exception 'DLC invalide (doit etre au moins au jour).';
    end if;

    v_line := v_lignes->v_idx;
    v_rest := (v_line->>'qte')::numeric - coalesce((v_line->>'recu')::numeric, 0);
    if v_qte > v_rest then
      raise exception '%', 'Quantite superieure au reste a recevoir (reste : ' || v_rest || ').';
    end if;

    insert into public.lots
      (client_id, article_id, site_id, fournisseur_id, numero, qte_init, qte_rest, pu, dlc, date_reception, ref)
    values
      (v_client, (v_line->>'articleId')::uuid, p_site_id, v_bc.fournisseur_id, v_numero, v_qte, v_qte,
       (v_line->>'pu')::numeric, v_dlc, current_date, v_bc.numero)
    returning id into v_lot_id;

    insert into public.mouvements (client_id, article_id, lot_id, site_id, type, qte, pu, ref, motif)
    values (v_client, (v_line->>'articleId')::uuid, v_lot_id, p_site_id, 'reception', v_qte,
            (v_line->>'pu')::numeric, v_bc.numero, 'Reception');

    insert into public.historique_prix (client_id, article_id, fournisseur_id, date_prix, pu)
    values (v_client, (v_line->>'articleId')::uuid, v_bc.fournisseur_id, current_date, (v_line->>'pu')::numeric);

    v_lignes := jsonb_set(v_lignes, array[v_idx::text, 'recu'],
      to_jsonb(coalesce((v_lignes->v_idx->>'recu')::numeric, 0) + v_qte));
    v_n_lots := v_n_lots + 1;
  end loop;

  for v_idx in 0 .. jsonb_array_length(v_lignes) - 1 loop
    if coalesce((v_lignes->v_idx->>'recu')::numeric, 0) < (v_lignes->v_idx->>'qte')::numeric then
      v_all_done := false;
      exit;
    end if;
  end loop;

  update public.bons_commande b
     set lignes = v_lignes,
         statut = case when v_all_done then 'recu' else 'partiel' end
   where b.id = p_commande_id;

  return jsonb_build_object(
    'commande_id', p_commande_id,
    'numero', v_bc.numero,
    'statut', case when v_all_done then 'recu' else 'partiel' end,
    'lots', v_n_lots
  );
end;
$$;

revoke execute on function public.recevoir_commande(uuid, uuid, jsonb) from public, anon;
grant execute on function public.recevoir_commande(uuid, uuid, jsonb) to authenticated, service_role;

-- ===== 11-import-z.sql =====
-- =====================================================================
-- Migration 11 — Import Z sécurisé : journal des imports + RPC
-- (format strict, codes résolus côté serveur, FEFO, idempotence,
--  confirmation si même total HT le même jour).
-- Projet : evepzygucfxarpdnflzv (appliquée à distance le 2026-11-17).
-- =====================================================================

create table if not exists public.z_imports (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references public.clients(id) on delete cascade,
  site_id uuid not null references public.sites(id) on delete cascade,
  date_z date not null,
  caisse text not null,
  numero_z text not null,
  lignes jsonb not null default '[]'::jsonb,
  total_ht numeric not null default 0,
  total_ttc numeric not null default 0,
  vente_id uuid references public.ventes(id) on delete set null,
  imported_by uuid,
  imported_at timestamptz not null default now()
);
alter table public.z_imports enable row level security;
create unique index if not exists z_imports_unique
  on public.z_imports (client_id, date_z, site_id, caisse, numero_z);
-- Lecture tenant uniquement : aucune policy d'écriture → tout passe par la RPC.
create policy select_z_imports on public.z_imports
  for select using (client_id = public.patisgest_mon_client());

-- =====================================================================
-- RPC : importer_z — aperçu revérifié, résolution des codes, FEFO,
-- idempotence (date + caisse + n° Z), total similaire → confirmation.
-- =====================================================================
create or replace function public.importer_z(
  p_date date,
  p_site_id uuid,
  p_caisse text,
  p_numero_z text,
  p_csv text,
  p_confirm boolean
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
  v_caisse text;
  v_numero text;
  v_rows text[];
  v_row text;
  v_parts text[];
  v_idx int := 0;
  v_code text;
  v_qty numeric;
  v_pu numeric;
  v_tva numeric;
  v_cnt int;
  v_article record;
  v_line_ht numeric;
  v_line_ttc numeric;
  v_total_ht numeric := 0;
  v_total_ttc numeric := 0;
  v_lines jsonb := '[]'::jsonb;
  v_z_id uuid;
  v_similar int;
  v_ticket text;
  v_numero_vente text;
  v_sale_id uuid;
  v_lignes_out jsonb := '[]'::jsonb;
  v_manquants jsonb := '[]'::jsonb;
  v_missing_total numeric := 0;
  v_remaining numeric;
  v_take numeric;
  v_consumed jsonb;
  v_line_missing numeric;
  r record;
begin
  if v_auth is null then raise exception 'Non authentifie.'; end if;
  select u.client_id, u.role::text into v_client, v_role
    from public.utilisateurs u where u.auth_user_id = v_auth limit 1;
  if v_client is null then raise exception 'Compte introuvable.'; end if;
  if v_role not in ('proprietaire','labo') then raise exception 'Role non autorise.'; end if;

  if p_date is null or p_date > current_date then raise exception 'Date de Z invalide.'; end if;
  if p_site_id is null then raise exception 'Site obligatoire.'; end if;
  select s.client_id into v_site_client from public.sites s where s.id = p_site_id;
  if v_site_client is null then raise exception 'Site introuvable.'; end if;
  if v_site_client <> v_client then raise exception 'Site hors perimetre.'; end if;
  v_caisse := upper(trim(coalesce(p_caisse, '')));
  v_numero := upper(trim(coalesce(p_numero_z, '')));
  if length(v_caisse) < 1 or length(v_caisse) > 80 then raise exception 'Caisse requise (80 max).'; end if;
  if length(v_numero) < 1 or length(v_numero) > 80 then raise exception 'Numero Z requis (80 max).'; end if;
  if p_csv is null or length(trim(p_csv)) < 1 or length(p_csv) > 50000 then
    raise exception 'Donnees Z requises (50000 max).';
  end if;

  v_rows := regexp_split_to_array(trim(p_csv), E'\\r?\\n');
  foreach v_row in array v_rows loop
    v_row := trim(v_row);
    if v_row = '' then continue; end if;
    v_idx := v_idx + 1;
    if v_idx > 100 then raise exception 'Trop de lignes (100 maximum).'; end if;
    v_parts := regexp_split_to_array(v_row, ';');
    if coalesce(array_length(v_parts, 1), 0) <> 3 then
      raise exception '%', 'Ligne ' || v_idx || ' invalide : utilisez code;quantite;prix HT (sans en-tete).';
    end if;
    v_code := trim(v_parts[1]);
    if v_code = '' or v_code !~ '^[0-9A-Za-z._-]+$' then
      raise exception '%', 'Ligne ' || v_idx || ' invalide : code produit.';
    end if;
    if v_parts[2] !~ '^[0-9]+([.,][0-9]{1,4})?$' or v_parts[3] !~ '^[0-9]+([.,][0-9]{1,2})?$' then
      raise exception '%', 'Ligne ' || v_idx || ' invalide : utilisez code;quantite;prix HT (sans en-tete).';
    end if;
    v_qty := replace(v_parts[2], ',', '.')::numeric;
    v_pu := replace(v_parts[3], ',', '.')::numeric;
    if v_qty is null or v_qty <= 0 or v_qty > 1000000
       or v_pu is null or v_pu < 0 or v_pu > 1000000000 then
      raise exception '%', 'Quantite ou prix invalide a la ligne ' || v_idx || '.';
    end if;

    select count(*) into v_cnt from public.articles a
     where a.client_id = v_client and upper(a.code) = upper(v_code) and a.niveau = 'produit';
    if v_cnt = 0 then
      raise exception '%', 'Code produit inconnu a la ligne ' || v_idx || ' : ' || v_code || '. Aucun import n''a ete effectue.';
    end if;
    if v_cnt > 1 then
      raise exception '%', 'Code produit ambigu a la ligne ' || v_idx || ' : ' || v_code || '.';
    end if;
    select a.id, a.code, a.tva into v_article from public.articles a
     where a.client_id = v_client and upper(a.code) = upper(v_code) and a.niveau = 'produit';
    if v_article.tva is null or v_article.tva < 0 or v_article.tva > 100 then
      raise exception '%', 'TVA invalide pour ' || v_article.code || '.';
    end if;

    v_line_ht := round(v_qty * v_pu, 2);
    v_line_ttc := round(v_qty * v_pu * (1 + v_article.tva / 100), 2);
    v_total_ht := v_total_ht + v_line_ht;
    v_total_ttc := v_total_ttc + v_line_ttc;
    v_lines := v_lines || jsonb_build_object(
      'articleId', v_article.id, 'code', v_article.code, 'qty', v_qty, 'pu', v_pu,
      'tva', v_article.tva, 'totalHT', v_line_ht, 'totalTTC', v_line_ttc);
  end loop;
  if v_idx < 1 then raise exception 'Ajoutez entre 1 et 100 lignes.'; end if;

  begin
    insert into public.z_imports (client_id, site_id, date_z, caisse, numero_z, lignes, total_ht, total_ttc, imported_by)
    values (v_client, p_site_id, p_date, v_caisse, v_numero, v_lines, v_total_ht, v_total_ttc, v_auth)
    returning id into v_z_id;
  exception when unique_violation then
    select z.id into v_z_id from public.z_imports z
     where z.client_id = v_client and z.date_z = p_date and z.site_id = p_site_id
       and z.caisse = v_caisse and z.numero_z = v_numero;
    return jsonb_build_object('z_import_id', v_z_id, 'sale_id', null, 'duplicate', true,
      'lines', jsonb_array_length(v_lines), 'totalHT', v_total_ht, 'totalTTC', v_total_ttc, 'missing', 0);
  end;

  select count(*) into v_similar from public.z_imports z
   where z.client_id = v_client and z.date_z = p_date and z.site_id = p_site_id
     and z.id <> v_z_id and abs(z.total_ht - v_total_ht) < 0.005;
  if v_similar > 0 and not coalesce(p_confirm, false) then
    raise exception 'Un autre Z du meme jour a le meme total HT. Verifiez et confirmez cet import distinct.';
  end if;

  v_ticket := 'Z-' || v_numero || '-' || to_char(p_date, 'YYMMDD') || '-' || substr(md5(v_caisse), 1, 4);
  v_numero_vente := 'Z-' || to_char(current_timestamp, 'YYMMDDHH24MISS') || '-' || substr(md5(v_auth::text || clock_timestamp()::text), 1, 6);
  insert into public.ventes (client_id, site_id, numero, ticket, date_vente, source, lignes, manquants, total_ht, total_ttc)
  values (v_client, p_site_id, v_numero_vente, v_ticket, p_date, 'z-import', '[]'::jsonb, '[]'::jsonb, 0, 0)
  returning id into v_sale_id;

  for i in 0 .. jsonb_array_length(v_lines) - 1 loop
    v_remaining := (v_lines->i->>'qty')::numeric;
    v_consumed := '[]'::jsonb;
    v_line_missing := 0;
    for r in
      select l.id, l.qte_rest, l.numero from public.lots l
       where l.client_id = v_client
         and l.article_id = (v_lines->i->>'articleId')::uuid
         and l.site_id = p_site_id
         and not l.bloque
         and l.qte_rest > 0
       order by l.congele asc, l.dlc asc nulls last, l.date_reception asc, l.id asc
         for update
    loop
      exit when v_remaining <= 0;
      v_take := least(r.qte_rest, v_remaining);
      update public.lots l set qte_rest = l.qte_rest - v_take where l.id = r.id;
      v_remaining := round(v_remaining - v_take, 4);
      v_consumed := v_consumed || jsonb_build_object('lotId', r.id, 'numero', r.numero, 'qty', v_take);
      insert into public.mouvements (client_id, article_id, lot_id, site_id, type, qte, pu, ref, motif)
      values (v_client, (v_lines->i->>'articleId')::uuid, r.id, p_site_id, 'vente', -v_take,
              (v_lines->i->>'pu')::numeric, v_ticket, 'Vente Z');
    end loop;
    if v_remaining > 0 then
      v_line_missing := v_remaining;
      insert into public.mouvements (client_id, article_id, lot_id, site_id, type, qte, pu, ref, motif)
      values (v_client, (v_lines->i->>'articleId')::uuid, null, p_site_id, 'vente', -v_remaining,
              (v_lines->i->>'pu')::numeric, v_ticket, 'Vente Z sans stock');
      v_manquants := v_manquants || jsonb_build_object('articleId', (v_lines->i->>'articleId')::uuid, 'qty', v_remaining);
      v_missing_total := v_missing_total + v_remaining;
    end if;
    v_lignes_out := v_lignes_out || (v_lines->i) || jsonb_build_object('lots', v_consumed, 'missing', v_line_missing);
  end loop;

  update public.ventes v
     set lignes = v_lignes_out, manquants = v_manquants,
         total_ht = v_total_ht, total_ttc = v_total_ttc
   where v.id = v_sale_id;
  update public.z_imports z set vente_id = v_sale_id where z.id = v_z_id;

  return jsonb_build_object(
    'z_import_id', v_z_id, 'sale_id', v_sale_id, 'duplicate', false,
    'lines', jsonb_array_length(v_lines), 'totalHT', v_total_ht,
    'totalTTC', v_total_ttc, 'missing', v_missing_total);
end;
$$;

revoke execute on function public.importer_z(date, uuid, text, text, text, boolean) from public, anon;
grant execute on function public.importer_z(date, uuid, text, text, text, boolean) to authenticated, service_role;

-- ===== 12-sous-recettes-conversions.sql =====
-- =====================================================================
-- Migration 12 — Sous-recettes & conversions d'unités (MOD-04 / D2).
-- Projet : evepzygucfxarpdnflzv (appliquée à distance le 2026-11-17).
--   * conversions     : facteurs par tenant (RLS complet, rôles labo)
--   * creer_famille   : famille liée à un article (produit/semifini)
--   * creer_version   : version immuable — lignes article OU sous-recette
--                       (pointeur vers version figée, anti-cycle BFS
--                       max3, conversions exigées à la création)
--   * activer_version : une seule active par famille
--   * creer_of        : besoins via patisgest_besoins_de_version
--                       (expansion récursive + parage + conversions,
--                       doublons fusionnés)
-- Rejouable (idempotent au niveau DDL sauf insertions de données).
-- =====================================================================

-- ------------------------------------------------------------ conversions
create table if not exists public.conversions (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references public.clients(id) on delete cascade,
  unite_from text not null,
  unite_to text not null,
  facteur numeric not null,
  created_at timestamptz not null default now(),
  constraint conversions_paires_differentes check (unite_from <> unite_to),
  constraint conversions_facteur_positif check (facteur > 0 and facteur <= 1000000000),
  constraint conversions_unites_len check (length(unite_from) between 1 and 10 and length(unite_to) between 1 and 10),
  constraint conversions_unique unique (client_id, unite_from, unite_to)
);
alter table public.conversions enable row level security;
create policy select_conversions on public.conversions
  for select using (client_id = public.patisgest_mon_client());
create policy insert_conversions on public.conversions
  for insert to authenticated with check (
    client_id = public.patisgest_mon_client()
    and public.patisgest_mon_role() in ('proprietaire','labo'));
create policy update_conversions on public.conversions
  for update to authenticated using (
    client_id = public.patisgest_mon_client()
    and public.patisgest_mon_role() in ('proprietaire','labo'))
  with check (
    client_id = public.patisgest_mon_client()
    and public.patisgest_mon_role() in ('proprietaire','labo'));
create policy delete_conversions on public.conversions
  for delete to authenticated using (
    client_id = public.patisgest_mon_client()
    and public.patisgest_mon_role() in ('proprietaire','labo'));

-- Convertit qte de p_from vers p_to : identité, facteur direct ou inverse.
-- Interne uniquement (aucun grant) : appelé par les RPC SECURITY DEFINER.
create or replace function public.patisgest_convertir(
  p_client uuid, p_qte numeric, p_from text, p_to text
)
returns numeric
language plpgsql
stable
security definer
set search_path = ''
as $fn$
declare
  v_f numeric;
begin
  if p_from = p_to then return p_qte; end if;
  select c.facteur into v_f from public.conversions c
   where c.client_id = p_client and c.unite_from = p_from and c.unite_to = p_to;
  if v_f is not null then return round(p_qte * v_f, 6); end if;
  select c.facteur into v_f from public.conversions c
   where c.client_id = p_client and c.unite_from = p_to and c.unite_to = p_from;
  if v_f is not null and v_f <> 0 then return round(p_qte / v_f, 6); end if;
  return null;
end;
$fn$;
revoke execute on function public.patisgest_convertir(uuid, numeric, text, text) from public, anon, authenticated;
-- ------------------------------------------------------------ creer_famille
create or replace function public.creer_famille(p_code text, p_nom text, p_produit_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $fn$
declare
  v_auth uuid := auth.uid();
  v_client uuid;
  v_role text;
  v_prod record;
  v_id uuid;
  v_code text;
begin
  if v_auth is null then raise exception 'Non authentifie.'; end if;
  select u.client_id, u.role::text into v_client, v_role
    from public.utilisateurs u where u.auth_user_id = v_auth limit 1;
  if v_client is null then raise exception 'Compte introuvable.'; end if;
  if v_role not in ('proprietaire','labo') then raise exception 'Role non autorise.'; end if;
  v_code := upper(trim(coalesce(p_code, '')));
  if length(v_code) < 1 or length(v_code) > 20 then raise exception 'Code requis (20 max).'; end if;
  if p_nom is null or length(trim(p_nom)) < 1 or length(trim(p_nom)) > 100 then
    raise exception 'Nom requis (100 max).';
  end if;
  if p_produit_id is null then raise exception 'Produit obligatoire.'; end if;
  select a.id, a.client_id into v_prod from public.articles a where a.id = p_produit_id;
  if not found then raise exception 'Article introuvable.'; end if;
  if v_prod.client_id <> v_client then raise exception 'Article hors perimetre.'; end if;
  if exists (select 1 from public.recette_familles rf where rf.client_id = v_client and rf.code = v_code) then
    raise exception 'Code de recette deja utilise.';
  end if;
  insert into public.recette_familles (client_id, code, nom, produit_id)
  values (v_client, v_code, trim(p_nom), p_produit_id)
  returning id into v_id;
  return jsonb_build_object('famille_id', v_id, 'code', v_code);
end;
$fn$;
revoke execute on function public.creer_famille(text, text, uuid) from public, anon;
grant execute on function public.creer_famille(text, text, uuid) to authenticated, service_role;
-- ------------------------------------------------------------ creer_version
create or replace function public.creer_version(
  p_famille_id uuid,
  p_rendement_qte numeric,
  p_rendement_unite text,
  p_lignes jsonb,
  p_notes text,
  p_mo_min numeric,
  p_energie numeric,
  p_emballage numeric,
  p_frais_generaux numeric,
  p_cuisson_perte_pct numeric,
  p_active boolean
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
  v_fam record;
  v_version int;
  v_lignes jsonb := '[]'::jsonb;
  l jsonb;
  v_article uuid;
  v_sub uuid;
  v_art record;
  v_sub_rec record;
  v_q numeric;
  v_u text;
  v_conv numeric;
  v_id uuid;
  v_active boolean := coalesce(p_active, false);
  v_queue uuid[] := '{}';
  v_dqueue int[] := '{}';
  v_cur uuid;
  v_cur_d int;
  v_cur_fam uuid;
  v_cur_ing jsonb;
  v_next uuid;
  v_seen uuid[];
begin
  if v_auth is null then raise exception 'Non authentifie.'; end if;
  select u.client_id, u.role::text into v_client, v_role
    from public.utilisateurs u where u.auth_user_id = v_auth limit 1;
  if v_client is null then raise exception 'Compte introuvable.'; end if;
  if v_role not in ('proprietaire','labo') then raise exception 'Role non autorise.'; end if;
  if p_famille_id is null then raise exception 'Famille obligatoire.'; end if;
  if p_rendement_qte is null or p_rendement_qte <= 0 or p_rendement_qte > 100000000 then
    raise exception 'Rendement invalide.';
  end if;
  if p_rendement_unite is null or length(trim(p_rendement_unite)) < 1 or length(trim(p_rendement_unite)) > 10 then
    raise exception 'Unite de rendement requise (10 max).';
  end if;
  if p_lignes is null or jsonb_typeof(p_lignes) <> 'array' or jsonb_array_length(p_lignes) < 1
     or jsonb_array_length(p_lignes) > 100 then
    raise exception 'Ajoutez1 a 100 lignes d ingredients.';
  end if;
  if coalesce(p_notes,'') <> '' and length(p_notes) > 500 then raise exception 'Notes trop longues.'; end if;
  if coalesce(p_mo_min,0) < 0 or coalesce(p_energie,0) < 0 or coalesce(p_emballage,0) < 0
     or coalesce(p_frais_generaux,0) < 0 or coalesce(p_cuisson_perte_pct,0) < 0
     or coalesce(p_cuisson_perte_pct,0) > 100 then
    raise exception 'Cout ou perte invalide.';
  end if;

  select rf.id, rf.client_id, rf.nom, rf.produit_id into v_fam
    from public.recette_familles rf where rf.id = p_famille_id;
  if not found then raise exception 'Famille introuvable.'; end if;
  if v_fam.client_id <> v_client then raise exception 'Famille hors perimetre.'; end if;

  for l in select value from jsonb_array_elements(p_lignes) loop
    v_q := (l->>'q')::numeric;
    v_u := nullif(trim(coalesce(l->>'u','')), '');
    if v_q is null or v_q <= 0 or v_q > 100000000 then
      raise exception 'Quantite de ligne invalide.';
    end if;
    if v_u is null or length(v_u) > 10 then
      raise exception 'Unite de ligne requise (10 max).';
    end if;

    begin
      v_article := nullif(l->>'articleId','')::uuid;
      v_sub := nullif(l->>'subVersionId','')::uuid;
    exception when invalid_text_representation then
      raise exception 'Ligne invalide : identifiant non valide.';
    end;
    if v_article is not null and v_sub is not null then
      raise exception 'Ligne ambiguë : article OU sous-recette, pas les deux.';
    end if;

    if v_article is not null then
      select a.id, a.unite, a.nom, a.code into v_art from public.articles a
       where a.id = v_article and a.client_id = v_client;
      if not found then raise exception 'Article introuvable ou hors perimetre.'; end if;
      if v_u <> v_art.unite then
        v_conv := public.patisgest_convertir(v_client, 1, v_u, v_art.unite);
        if v_conv is null then
          raise exception '%', 'Conversion d unite manquante : ' || v_u || ' -> ' || v_art.unite || ' (' || v_art.code || ').';
        end if;
      end if;
      v_lignes := v_lignes || jsonb_build_object(
        'articleId', v_article, 'code', v_art.code, 'nom', v_art.nom,
        'q', v_q, 'u', v_u, 'parage', coalesce((l->>'parage')::numeric, 0));

    elsif v_sub is not null then
      select rv.id, rv.client_id, rv.famille_id, rv.rendement_qte, rv.rendement_unite, rf.nom
        into v_sub_rec
        from public.recette_versions rv
        join public.recette_familles rf on rf.id = rv.famille_id
       where rv.id = v_sub;
      if not found then raise exception 'Sous-recette introuvable.'; end if;
      if v_sub_rec.client_id <> v_client then raise exception 'Sous-recette hors perimetre.'; end if;
      if v_sub_rec.famille_id = v_fam.id then raise exception 'Auto-reference de sous-recette interdite.'; end if;
      if v_u <> v_sub_rec.rendement_unite then
        v_conv := public.patisgest_convertir(v_client, 1, v_u, v_sub_rec.rendement_unite);
        if v_conv is null then
          raise exception '%', 'Conversion d unite manquante : ' || v_u || ' -> ' || v_sub_rec.rendement_unite || ' (sous-recette).';
        end if;
      end if;
      -- anti-cycle + profondeur : parcours BFS des sous-recettes (max3 generations)
      v_queue := array[v_sub];
      v_dqueue := array[1];
      v_seen := array[v_fam.id];
      while coalesce(array_length(v_queue, 1), 0) > 0 loop
        v_cur := v_queue[1];
        v_cur_d := v_dqueue[1];
        v_queue := v_queue[2:];
        v_dqueue := v_dqueue[2:];
        if v_cur_d > 3 then
          raise exception 'Sous-recettes trop profondes (3 generations maximum).';
        end if;
        select rv.famille_id, rv.ingredients into v_cur_fam, v_cur_ing
          from public.recette_versions rv where rv.id = v_cur;
        if not found then continue; end if;
        if v_cur_fam = v_fam.id then
          raise exception 'Cycle de sous-recettes detecte.';
        end if;
        if v_cur_fam = any(v_seen) then continue; end if;
        v_seen := array_append(v_seen, v_cur_fam);
        for v_next in
          select (x->>'subVersionId')::uuid from jsonb_array_elements(coalesce(v_cur_ing,'[]'::jsonb)) x
           where nullif(x->>'subVersionId','') is not null
        loop
          v_queue := array_append(v_queue, v_next);
          v_dqueue := array_append(v_dqueue, v_cur_d + 1);
        end loop;
      end loop;

      v_lignes := v_lignes || jsonb_build_object(
        'subVersionId', v_sub, 'subFamilleId', v_sub_rec.famille_id,
        'nom', v_sub_rec.nom, 'q', v_q, 'u', v_u);
    else
      raise exception 'Ligne sans article ni sous-recette.';
    end if;
  end loop;

  select coalesce(max(rv.version), 0) + 1 into v_version
    from public.recette_versions rv where rv.famille_id = p_famille_id;

  if v_active then
    update public.recette_versions rv set active = false
     where rv.famille_id = p_famille_id and rv.active = true;
  end if;

  insert into public.recette_versions
    (client_id, famille_id, version, rendement_qte, rendement_unite,
     cuisson_perte_pct, mo_min, energie, emballage, frais_generaux,
     ingredients, notes, active)
  values
    (v_client, p_famille_id, v_version, p_rendement_qte, trim(p_rendement_unite),
     coalesce(p_cuisson_perte_pct, 0), coalesce(p_mo_min, 0), coalesce(p_energie, 0),
     coalesce(p_emballage, 0), coalesce(p_frais_generaux, 0),
     v_lignes, nullif(trim(coalesce(p_notes,'')), ''), v_active)
  returning id into v_id;

  return jsonb_build_object('version_id', v_id, 'version', v_version, 'active', v_active);
end;
$fn$;
revoke execute on function public.creer_version(uuid, numeric, text, jsonb, text, numeric, numeric, numeric, numeric, numeric, boolean) from public, anon;
grant execute on function public.creer_version(uuid, numeric, text, jsonb, text, numeric, numeric, numeric, numeric, numeric, boolean) to authenticated, service_role;

-- ------------------------------------------------------------ activer_version
create or replace function public.activer_version(p_version_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $fn$
declare
  v_auth uuid := auth.uid();
  v_client uuid;
  v_role text;
  v_rec record;
begin
  if v_auth is null then raise exception 'Non authentifie.'; end if;
  select u.client_id, u.role::text into v_client, v_role
    from public.utilisateurs u where u.auth_user_id = v_auth limit 1;
  if v_client is null then raise exception 'Compte introuvable.'; end if;
  if v_role not in ('proprietaire','labo') then raise exception 'Role non autorise.'; end if;
  if p_version_id is null then raise exception 'Version obligatoire.'; end if;
  select rv.id, rv.client_id, rv.famille_id, rv.version into v_rec
    from public.recette_versions rv where rv.id = p_version_id;
  if not found then raise exception 'Version introuvable.'; end if;
  if v_rec.client_id <> v_client then raise exception 'Version hors perimetre.'; end if;
  update public.recette_versions rv set active = false
   where rv.famille_id = v_rec.famille_id and rv.active = true and rv.id <> v_rec.id;
  update public.recette_versions rv set active = true where rv.id = v_rec.id;
  return jsonb_build_object('famille_id', v_rec.famille_id, 'version', v_rec.version);
end;
$fn$;
revoke execute on function public.activer_version(uuid) from public, anon;
grant execute on function public.activer_version(uuid) to authenticated, service_role;

-- ------------------------------------------- patisgest_besoins_de_version
-- Expansion des besoins d'une version : articles (parage + conversions
-- d'unités) OU sous-recettes (récursion, profondeur max3), puis fusion
-- des doublons. Interne uniquement (aucun grant).
create or replace function public.patisgest_besoins_de_version(
  p_client uuid, p_version_id uuid, p_scale numeric, p_depth int
)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $fn$
declare
  v_rec record;
  v_out jsonb := '[]'::jsonb;
  l jsonb;
  v_q numeric;
  v_u text;
  v_art record;
  v_conv numeric;
  v_qty numeric;
  v_sr numeric;
  v_su text;
  v_child_scale numeric;
  v_child jsonb;
  c jsonb;
begin
  if p_depth > 3 then
    raise exception 'Sous-recettes trop profondes (3 generations maximum).';
  end if;
  select rv.rendement_qte, rv.rendement_unite, rv.ingredients into v_rec
    from public.recette_versions rv
   where rv.id = p_version_id and rv.client_id = p_client;
  if not found then raise exception 'Version de recette introuvable.'; end if;
  if v_rec.ingredients is null or jsonb_typeof(v_rec.ingredients) <> 'array'
     or jsonb_array_length(v_rec.ingredients) = 0 then
    raise exception 'Recette sans ingredients.';
  end if;

  for l in select value from jsonb_array_elements(v_rec.ingredients) loop
    v_q := coalesce((l->>'q')::numeric, 0);
    v_u := nullif(l->>'u', '');
    if l->>'articleId' is not null or nullif(l->>'code','') is not null then
      if l->>'articleId' is not null then
        select a.id, a.code, a.nom, a.unite into v_art from public.articles a
         where a.id = (l->>'articleId')::uuid and a.client_id = p_client;
      else
        select a.id, a.code, a.nom, a.unite into v_art from public.articles a
         where a.client_id = p_client and a.code = nullif(l->>'code','')
         limit 1;
      end if;
      if not found then
        raise exception '%', 'Article ingredient introuvable : ' || coalesce(l->>'code', '?');
      end if;
      v_qty := v_q * (1 + coalesce((l->>'parage')::numeric, 0) / 100);
      if v_u is not null and v_u <> v_art.unite then
        v_conv := public.patisgest_convertir(p_client, v_qty, v_u, v_art.unite);
        if v_conv is null then
          raise exception '%', 'Conversion d unite manquante : ' || v_u || ' -> ' || v_art.unite || ' (' || v_art.code || ').';
        end if;
        v_qty := v_conv;
      end if;
      v_qty := round(v_qty * p_scale, 4);
      v_out := v_out || jsonb_build_object(
        'articleId', v_art.id, 'code', v_art.code, 'nom', v_art.nom,
        'qty', v_qty, 'unit', v_art.unite);

    elsif l->>'subVersionId' is not null then
      select rv.rendement_qte, rv.rendement_unite into v_sr, v_su
        from public.recette_versions rv
       where rv.id = (l->>'subVersionId')::uuid and rv.client_id = p_client;
      if not found then raise exception 'Sous-recette introuvable.'; end if;
      v_qty := v_q;
      if v_u is not null and v_u <> v_su then
        v_conv := public.patisgest_convertir(p_client, v_qty, v_u, v_su);
        if v_conv is null then
          raise exception '%', 'Conversion d unite manquante : ' || v_u || ' -> ' || v_su || ' (sous-recette).';
        end if;
        v_qty := v_conv;
      end if;
      if v_sr is null or v_sr <= 0 then raise exception 'Rendement de sous-recette invalide.'; end if;
      v_child_scale := (v_qty / v_sr) * p_scale;
      v_child := public.patisgest_besoins_de_version(p_client, (l->>'subVersionId')::uuid, v_child_scale, p_depth + 1);
      for c in select value from jsonb_array_elements(v_child) loop
        v_out := v_out || c;
      end loop;
    else
      raise exception 'Ingredient sans article ni sous-recette.';
    end if;
  end loop;

  select coalesce(jsonb_agg(sub.x), '[]'::jsonb) into v_out from (
    select jsonb_build_object(
      'articleId', x->>'articleId', 'code', x->>'code', 'nom', x->>'nom',
      'qty', round(sum((x->>'qty')::numeric), 4), 'unit', x->>'unit') as x
      from jsonb_array_elements(v_out) x
     group by x->>'articleId', x->>'code', x->>'nom', x->>'unit'
  ) sub;
  return coalesce(v_out, '[]'::jsonb);
end;
$fn$;
revoke execute on function public.patisgest_besoins_de_version(uuid, uuid, numeric, int) from public, anon, authenticated;

-- ------------------------------------------------------------ creer_of (mis à jour)
-- La boucle d'ingrédients est remplacée par l'appel ci-dessous (voir le
-- corps complet de creer_of dans07-of-production.sql ; seul ce fragment
-- change) :
--
--   v_scale := case when coalesce(v_rendement, 0) > 0 then p_qte_prevue / v_rendement else 1 end;
--   v_besoins := public.patisgest_besoins_de_version(v_client, p_version_id, v_scale, 0);
--
-- Compatibilité : les lignes seed à `code` (sans articleId) restent prises
-- en charge par le helper.

-- ===== 13-rappel-blocage-lots.sql =====
-- =====================================================================
-- Migration 13 — Traçabilité : rapport de rappel & blocage en cascade.
-- Projet : evepzygucfxarpdnflzv (appliquée à distance le 2026-11-17).
--   * lots.bloque_motif  : motif du blocage
--   * rappel_lot         : rapport en cascade (ventes, OFs consommateurs,
--                          transferts départ/arrivée, lots descendants
--                          produits ou transférés, profondeur max3,
--                          ventes des descendants) — lecture tous rôles
--   * bloquer_lot        : blocage avec motif, propagation facultative
--                          aux descendants ; déblocage jamais propagé
--                          (propriétaire + labo)
-- Rejouable.
-- =====================================================================

alter table public.lots add column if not exists bloque_motif text;

create or replace function public.bloquer_lot(
  p_lot_id uuid,
  p_bloque boolean,
  p_motif text,
  p_descendants boolean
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
  v_lot record;
  v_motif text := nullif(trim(coalesce(p_motif, '')), '');
  v_frontier uuid[] := array[p_lot_id];
  v_next uuid[];
  v_visited uuid[] := '{}';
  v_outer uuid;
  v_hit uuid;
  v_m record;
  v_depth int := 0;
  v_touches uuid[] := '{}';
  v_of record;
  v_p jsonb;
begin
  if v_auth is null then raise exception 'Non authentifie.'; end if;
  select u.client_id, u.role::text into v_client, v_role
    from public.utilisateurs u where u.auth_user_id = v_auth limit 1;
  if v_client is null then raise exception 'Compte introuvable.'; end if;
  if v_role not in ('proprietaire','labo') then raise exception 'Role non autorise.'; end if;
  if p_lot_id is null then raise exception 'Lot obligatoire.'; end if;
  if coalesce(p_bloque, false) then
    if v_motif is null or length(v_motif) < 1 or length(v_motif) > 200 then
      raise exception 'Motif de blocage requis (200 max).';
    end if;
  end if;

  select l.id, l.client_id into v_lot from public.lots l where l.id = p_lot_id;
  if not found then raise exception 'Lot introuvable.'; end if;
  if v_lot.client_id <> v_client then raise exception 'Lot hors perimetre.'; end if;

  if coalesce(p_bloque, false) and coalesce(p_descendants, false) then
    -- BFS : miroirs de transfert (source qte<0) + lots produits par les OF
    -- consommateurs, profondeur max3.
    while coalesce(array_length(v_frontier, 1), 0) > 0 and v_depth < 3 loop
      v_next := '{}';
      for v_outer in select unnest(v_frontier) loop
        if v_outer = any(v_visited) then continue; end if;
        v_visited := array_append(v_visited, v_outer);
        v_touches := array_append(v_touches, v_outer);
        for v_m in
          select m.type, m.qte, m.ref from public.mouvements m
           where m.client_id = v_client and m.lot_id = v_outer
        loop
          if v_m.type = 'transfert' and v_m.qte < 0 then
            for v_hit in
              select distinct m2.lot_id from public.mouvements m2
               where m2.client_id = v_client and m2.ref = v_m.ref
                 and m2.type = 'transfert' and m2.lot_id is not null and m2.lot_id <> v_outer
            loop
              if not (v_hit = any(v_visited)) then v_next := array_append(v_next, v_hit); end if;
            end loop;
          elsif v_m.type = 'production' and v_m.qte < 0 then
            select o.id, o.lots_produits into v_of from public.ordres_fabrication o
             where o.client_id = v_client and o.numero = v_m.ref;
            if found and v_of.lots_produits is not null then
              for v_p in select value from jsonb_array_elements(v_of.lots_produits) loop
                begin
                  v_hit := (v_p->>'lotId')::uuid;
                exception when invalid_text_representation then continue;
                end;
                if v_hit is not null and not (v_hit = any(v_visited)) then
                  v_next := array_append(v_next, v_hit);
                end if;
              end loop;
            end if;
          end if;
        end loop;
      end loop;
      v_frontier := v_next;
      v_depth := v_depth + 1;
    end loop;
  else
    v_touches := array[p_lot_id];
  end if;

  if coalesce(p_bloque, false) then
    update public.lots l set bloque = true, bloque_motif = v_motif
     where l.id = any(v_touches) and l.client_id = v_client;
  else
    -- Déblocage : uniquement le lot choisi (jamais propagé).
    update public.lots l set bloque = false, bloque_motif = null
     where l.id = p_lot_id and l.client_id = v_client;
    v_touches := array[p_lot_id];
  end if;

  return jsonb_build_object(
    'lot_id', p_lot_id,
    'bloque', coalesce(p_bloque, false),
    'touches', coalesce(array_length(v_touches, 1), 0));
end;
$$;
revoke execute on function public.bloquer_lot(uuid, boolean, text, boolean) from public, anon;
grant execute on function public.bloquer_lot(uuid, boolean, text, boolean) to authenticated, service_role;

create or replace function public.rappel_lot(p_lot_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_auth uuid := auth.uid();
  v_client uuid;
  v_role text;
  v_lot record;
  v_frontier uuid[] := array[p_lot_id];
  v_next uuid[];
  v_visited uuid[] := '{}';
  v_outer uuid;
  v_hit uuid;
  v_m record;
  v_depth int := 0;
  v_ventes jsonb := '[]'::jsonb;
  v_of_cons jsonb := '[]'::jsonb;
  v_transferts jsonb := '[]'::jsonb;
  v_desc jsonb := '[]'::jsonb;
  v_of_prod jsonb := null;
  v_of record;
  v_t record;
  v_p jsonb;
  v_dir text;
begin
  if v_auth is null then raise exception 'Non authentifie.'; end if;
  select u.client_id, u.role::text into v_client, v_role
    from public.utilisateurs u where u.auth_user_id = v_auth limit 1;
  if v_client is null then raise exception 'Compte introuvable.'; end if;
  if p_lot_id is null then raise exception 'Lot obligatoire.'; end if;

  select l.id, l.numero, l.article_id, l.site_id, l.dlc, l.bloque, l.bloque_motif,
         a.code, a.nom
    into v_lot
    from public.lots l join public.articles a on a.id = l.article_id
   where l.id = p_lot_id and l.client_id = v_client;
  if not found then raise exception 'Lot introuvable.'; end if;

  -- OF producteur du lot (contexte)
  select jsonb_build_object('numero', o.numero, 'statut', o.statut) into v_of_prod
    from public.ordres_fabrication o
   where o.client_id = v_client
     and o.lots_produits @> jsonb_build_array(jsonb_build_object('lotId', p_lot_id::text))
   limit 1;

  while coalesce(array_length(v_frontier, 1), 0) > 0 and v_depth < 3 loop
    v_next := '{}';
    for v_outer in select unnest(v_frontier) loop
      if v_outer = any(v_visited) then continue; end if;
      v_visited := array_append(v_visited, v_outer);
      if v_outer <> p_lot_id then
        v_desc := v_desc || (select coalesce(jsonb_agg(jsonb_build_object(
            'id', l.id, 'numero', l.numero, 'code', a.code, 'nom', a.nom,
            'dlc', l.dlc, 'site_id', l.site_id, 'bloque', l.bloque)), '[]'::jsonb)
          from public.lots l join public.articles a on a.id = l.article_id
         where l.id = v_outer and l.client_id = v_client);
      end if;
      for v_m in
        select m.type, m.qte, m.ref from public.mouvements m
         where m.client_id = v_client and m.lot_id = v_outer
      loop
        if v_m.type = 'vente' then
          v_ventes := v_ventes || (select coalesce(jsonb_agg(jsonb_build_object(
              'ticket', vt.ticket, 'date_vente', vt.date_vente, 'total_ht', vt.total_ht,
              'site_id', vt.site_id)), '[]'::jsonb)
            from public.ventes vt
           where vt.client_id = v_client and vt.ticket = v_m.ref);
        elsif v_m.type = 'production' and v_m.qte < 0 then
          select jsonb_build_object('numero', o.numero, 'statut', o.statut) into v_t
            from public.ordres_fabrication o
           where o.client_id = v_client and o.numero = v_m.ref;
          if found then v_of_cons := v_of_cons || to_jsonb(v_t); end if;
          select o.id, o.lots_produits into v_of from public.ordres_fabrication o
           where o.client_id = v_client and o.numero = v_m.ref;
          if found and v_of.lots_produits is not null then
            for v_p in select value from jsonb_array_elements(v_of.lots_produits) loop
              begin
                v_hit := (v_p->>'lotId')::uuid;
              exception when invalid_text_representation then continue;
              end;
              if v_hit is not null and not (v_hit = any(v_visited)) then
                v_next := array_append(v_next, v_hit);
              end if;
            end loop;
          end if;
        elsif v_m.type = 'transfert' then
          v_dir := case when v_m.qte < 0 then 'depart' else 'arrivee' end;
          if not exists (select 1 from jsonb_array_elements(v_transferts) e
                          where e->>'ref' = v_m.ref and e->>'direction' = v_dir) then
            v_transferts := v_transferts || jsonb_build_object('ref', v_m.ref, 'direction', v_dir);
          end if;
          if v_m.qte < 0 then
            for v_hit in
              select distinct m2.lot_id from public.mouvements m2
               where m2.client_id = v_client and m2.ref = v_m.ref
                 and m2.type = 'transfert' and m2.lot_id is not null and m2.lot_id <> v_outer
            loop
              if not (v_hit = any(v_visited)) then v_next := array_append(v_next, v_hit); end if;
            end loop;
          end if;
        end if;
      end loop;
    end loop;
    v_frontier := v_next;
    v_depth := v_depth + 1;
  end loop;

  -- Ventes des lots descendants (via leurs mouvements de vente)
  declare
    v_desc_ventes jsonb := '[]'::jsonb;
    v_d uuid;
  begin
    for v_d in select unnest(v_visited) loop
      if v_d = p_lot_id then continue; end if;
      v_desc_ventes := v_desc_ventes || (select coalesce(jsonb_agg(jsonb_build_object(
          'ticket', vt.ticket, 'date_vente', vt.date_vente, 'total_ht', vt.total_ht,
          'code', a.code, 'nom', a.nom)), '[]'::jsonb)
        from public.mouvements m
        join public.ventes vt on vt.client_id = m.client_id and vt.ticket = m.ref
        join public.articles a on a.id = m.article_id
       where m.client_id = v_client and m.lot_id = v_d and m.type = 'vente');
    end loop;
    return jsonb_build_object(
      'lot', jsonb_build_object(
        'id', v_lot.id, 'numero', v_lot.numero, 'code', v_lot.code, 'nom', v_lot.nom,
        'dlc', v_lot.dlc, 'site_id', v_lot.site_id,
        'bloque', v_lot.bloque, 'bloque_motif', v_lot.bloque_motif),
      'of_producteur', v_of_prod,
      'ventes', coalesce(v_ventes, '[]'::jsonb),
      'of_consigneurs', coalesce(v_of_cons, '[]'::jsonb),
      'transferts', coalesce(v_transferts, '[]'::jsonb),
      'descendants', coalesce(v_desc, '[]'::jsonb),
      'ventes_descendants', coalesce(v_desc_ventes, '[]'::jsonb));
  end;
end;
$$;
revoke execute on function public.rappel_lot(uuid) from public, anon;
grant execute on function public.rappel_lot(uuid) to authenticated, service_role;

-- ===== 14-cake-edition-cgv-ticket.sql =====
-- =====================================================================
-- Migration 14 — Cake Design complet : édition, preuve CGV, TVA, ticket.
-- Projet : evepzygucfxarpdnflzv (appliquée à distance le 2026-11-17).
--   * cakes.tva_pct / cgv_accepted_at / cgv_version : TVA configurable et
--     preuve d'acceptation des CGV horodatée + version
--   * editer_cake  : édition d'un devis (statut 'devis' uniquement —
--                    verrouillé ensuite), régénère le rétroplanning
--   * accepter_cgv : enregistre l'acceptation (tous les rôles, comme
--                    creer_cake)
--   * Paiements/transitions : déjà couverts par evoluer_cake (09).
--   * Ticket imprimable : UI (cake-ticket.tsx, format80 mm).
-- Rejouable.
-- =====================================================================

alter table public.cakes add column if not exists tva_pct numeric not null default 0;
alter table public.cakes add column if not exists cgv_accepted_at timestamptz;
alter table public.cakes add column if not exists cgv_version text;

create or replace function public.editer_cake(
  p_id uuid,
  p_client_nom text,
  p_telephone text,
  p_date_event date,
  p_nb_parts int,
  p_prix_ht numeric,
  p_tva_pct numeric,
  p_notes text,
  p_options jsonb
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
  c record;
  v_opts jsonb := '[]'::jsonb;
  o jsonb;
  v_nom text;
  v_cout numeric;
  v_min int;
begin
  if v_auth is null then raise exception 'Non authentifie.'; end if;
  select u.client_id, u.role::text into v_client, v_role
    from public.utilisateurs u where u.auth_user_id = v_auth limit 1;
  if v_client is null then raise exception 'Compte introuvable.'; end if;
  if v_role not in ('proprietaire','labo','vendeur') then raise exception 'Role non autorise.'; end if;
  if p_client_nom is null or length(trim(p_client_nom)) < 1 or length(trim(p_client_nom)) > 100 then
    raise exception 'Nom du client requis (1 a 100 caracteres).';
  end if;
  if p_telephone is not null and length(p_telephone) > 40 then
    raise exception 'Telephone trop long (40 max).';
  end if;
  if p_date_event is null or p_date_event < DATE '2000-01-04' then
    raise exception 'Date d''evenement invalide.';
  end if;
  if p_nb_parts is null or p_nb_parts < 1 or p_nb_parts > 10000 then
    raise exception 'Nombre de parts invalide (1 a 10000).';
  end if;
  if p_prix_ht is null or p_prix_ht <= 0 or p_prix_ht > 100000000000 then
    raise exception 'Prix HT invalide.';
  end if;
  if p_tva_pct is null or p_tva_pct < 0 or p_tva_pct > 100 then
    raise exception 'TVA invalide (0 a 100).';
  end if;
  if coalesce(p_notes, '') <> '' and length(p_notes) > 500 then
    raise exception 'Notes trop longues (500 max).';
  end if;
  if p_options is not null and jsonb_typeof(p_options) = 'array' then
    if jsonb_array_length(p_options) > 50 then
      raise exception 'Trop d''options (50 max).';
    end if;
    for o in select value from jsonb_array_elements(p_options) loop
      v_nom := trim(coalesce(o->>'name', ''));
      v_cout := (o->>'cout')::numeric;
      v_min := (o->>'minutes')::integer;
      if v_nom = '' or length(v_nom) > 100 then raise exception 'Option : nom requis (100 max).'; end if;
      if v_cout is null or v_cout < 0 or v_cout > 1000000000 then
        raise exception 'Option : cout invalide.';
      end if;
      if v_min is null or v_min < 0 or v_min > 100000 then
        raise exception 'Option : duree invalide.';
      end if;
      v_opts := v_opts || jsonb_build_object('name', v_nom, 'cout', v_cout, 'minutes', v_min);
    end loop;
  end if;

  select k.* into c from public.cakes k where k.id = p_id for update;
  if not found then raise exception 'Devis introuvable.'; end if;
  if c.client_id <> v_client then raise exception 'Devis hors perimetre.'; end if;
  if c.statut <> 'devis' then
    raise exception 'Edition possible uniquement depuis le devis (statut actuel : %).', c.statut;
  end if;

  update public.cakes k set
