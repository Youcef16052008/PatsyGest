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
-- rejeu: surcharge 4 args absente
-- rejeu: droits portes par la signature 5 args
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
