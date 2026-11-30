-- Migration 59 — Correctifs de l'audit forensique (Vague P0-A).
--
-- Objectif : fermer les brèches d'isolation et les corruptions silencieuses
-- démontrées par les rapports S01–S20, SANS réécrire l'historique SQL.
-- Tout est additif, idempotent et rejouable (les tests PGlite réappliquent
-- la chaîne complète 01…59 sur une base vierge).
--
-- Périmètre de cette migration :
--   1. `search_path` des deux helpers de rôle (S03-F007).
--   2. Lecture directe PostgREST des coûts/recettes/clôtures par `vendeur`
--      (S03-F001) : politiques RESTRICTIVE (les vues `vendeur_*` restent le
--      seul chemin autorisé, elles s'exécutent avec les droits du propriétaire).
--   3. `avoirs` manquant à la liste `labo_sans_finance` (S03-F003).
--   4. Trigger `articles` qui remettait `pv_ht`/`tva` à 0 sur un simple
--      UPDATE du labo (S03-F002 / S06-F002).
--   5. Écriture du seuil d'alerte par RPC dédiée (S03-F002 / S06-F002) : la
--      politique `labo_sans_finance` rend `articles` illisible au labo, donc
--      son UPDATE direct était filtré à 0 ligne — l'écran annonçait un succès
--      sans rien enregistrer. La RPC ne touche QUE `seuil`.
--   6. Contrôle multi-sites à l'écriture d'un avoir et d'une vente
--      (S03-F004 / S07-F002) : garde en trigger, donc valable pour TOUS les
--      chemins d'écriture, y compris un appel PostgREST direct.
--   7. `notifications_patron` : usurpation d'auteur et pré-approbation
--      (S19-F002).
--   8. `recettes_libres.photo_url` : contrainte de préfixe (S12-F004).
--   9. `lots_reception_unique` insensible à la casse et aux espaces (S08-F001).
--  10. Version de schéma 59.
--
-- Les correctifs qui exigent un remplacement complet de fonction métier
-- (`creer_of`, `enregistrer_avoir_article`, restauration, export PII) sont
-- documentés dans `audit/P0-A-STATUT.md` : ils ne sont PAS modifiés ici pour
-- éviter toute divergence entre deux copies d'une même fonction.

begin;

-- ---------------------------------------------------------------------------
-- 1. Helpers de rôle : search_path vide (S03-F007)
-- ---------------------------------------------------------------------------
-- Les corps qualifient déjà `public.utilisateurs` : la restriction est sûre.
alter function public.patisgest_mon_client() set search_path = '';
alter function public.patisgest_mon_role() set search_path = '';

-- ---------------------------------------------------------------------------
-- 2. Vendeur : plus de lecture directe des coûts, recettes et clôtures
--    (S03-F001). `ventes` reste lisible : l'écran Caisse affiche les tickets
--    du jour au vendeur, et les montants qu'il a lui-même encaissés ne sont
--    pas une fuite. `lots`, `mouvements` et `ordres_fabrication` sont déjà
--    couverts par la migration 50.
-- ---------------------------------------------------------------------------
do $$ declare t text; begin
  foreach t in array array[
    'parametres_couts', 'historique_prix', 'bons_commande',
    'recette_versions', 'clotures', 'z_imports'
  ] loop
    execute format('drop policy if exists %I on public.%I', 'vendeur_sans_couts_' || t, t);
    execute format(
      'create policy %I on public.%I as restrictive for select to authenticated using (public.patisgest_mon_role() <> %L)',
      'vendeur_sans_couts_' || t, t, 'vendeur'
    );
  end loop;
end $$;

-- ---------------------------------------------------------------------------
-- 3. Labo : `avoirs` contient des montants (pu_ht, total_ht, total_ttc).
--    `recettes_libres` reste volontairement lisible par le labo : l'écran
--    Recettes libres en a besoin pour travailler. Son expurgation des prix
--    passera par une vue dédiée (P1), pas par un blocage qui casserait l'atelier.
-- ---------------------------------------------------------------------------
drop policy if exists labo_sans_finance_avoirs on public.avoirs;
create policy labo_sans_finance_avoirs on public.avoirs
  as restrictive for select to authenticated
  using (public.patisgest_mon_role() <> 'labo');

-- ---------------------------------------------------------------------------
-- 4. Trigger articles : un UPDATE du labo ne doit JAMAIS écraser un prix
--    (S03-F002 / S06-F002). Seul l'INSERT initial du labo part à 0 DA.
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
      -- Le laboratoire peut changer un seuil, une DLC ou un allergène :
      -- il ne fixe pas le prix de vente, mais il ne l'efface pas non plus.
      new.pv_ht := old.pv_ht;
      new.tva := old.tva;
    end if;
  end if;
  return new;
end
$$;
revoke all on function public.patisgest_articles_labo_sans_prix() from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 5. Seuil d'alerte : une RPC dédiée, et rien d'autre (S03-F002 / S06-F002).
--
--    `labo_sans_finance` (migration 50) est une politique SELECT RESTRICTIVE
--    sur `articles` : PostgreSQL applique aussi les politiques SELECT aux
--    lignes visées par un UPDATE. Conséquence mesurée : l'UPDATE direct du
--    labo touchait 0 ligne, sans erreur — `updateArticleAlertAction` renvoyait
--    « Seuil d'alerte enregistré » sans avoir rien écrit, et le trigger de la
--    section 4 n'était même jamais atteint.
--
--    La RPC ci-dessous s'exécute avec les droits du propriétaire, vérifie le
--    rôle et le tenant, et ne modifie QUE `seuil` : ni `pv_ht`, ni `tva` ne
--    peuvent transiter par ce chemin.
-- ---------------------------------------------------------------------------
create or replace function public.patisgest_maj_seuil_article(p_article uuid, p_seuil numeric)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_client uuid := public.patisgest_mon_client();
  v_role text := public.patisgest_mon_role();
begin
  if v_role not in ('proprietaire', 'labo') then
    raise exception 'Seuil reserve au proprietaire et au laboratoire.' using errcode = '42501';
  end if;
  if p_seuil is null or p_seuil < 0 or p_seuil > 100000000 then
    raise exception 'Seuil invalide.' using errcode = '22023';
  end if;
  update public.articles
     set seuil = p_seuil
   where id = p_article
     and client_id = v_client;
  if not found then
    raise exception 'Article introuvable.' using errcode = 'P0002';
  end if;
  return jsonb_build_object('article_id', p_article, 'seuil', p_seuil);
end
$$;
revoke all on function public.patisgest_maj_seuil_article(uuid, numeric) from public, anon;
grant execute on function public.patisgest_maj_seuil_article(uuid, numeric) to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 6. Isolation multi-sites à l'écriture (S03-F004 / S07-F002).
--
--    Garde en trigger plutôt qu'en réécrivant `vendre_panier` et
--    `enregistrer_avoir_article` : une seule copie de la règle, appliquée à
--    TOUS les chemins (RPC, PostgREST, futur code).
--
--    Transition : un compte sans aucune affectation `equipe_sites` conserve
--    le comportement historique (sinon les établissements qui n'utilisent pas
--    encore la fonctionnalité Équipe verraient toutes leurs ventes refusées
--    le jour de la migration). Dès qu'une affectation existe, elle fait foi.
-- ---------------------------------------------------------------------------
create or replace function public.patisgest_site_ecriture_autorisee(p_site uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select case
    -- Pas d'identité (service_role, restauration, tâche interne) : pas de
    -- contrôle multi-sites, la RLS et les gardes de rôle s'appliquent déjà.
    when auth.uid() is null then true
    -- Rôles soumis au cloisonnement par site : uniquement vendeur et labo.
    when public.patisgest_mon_role() not in ('vendeur', 'labo') then true
    -- Aucune affectation configurée : héritage, on ne bloque pas l'existant.
    when not exists (
      select 1
        from public.equipe_sites a
        join public.utilisateurs u on u.id = a.utilisateur_id
       where u.auth_user_id = auth.uid()
    ) then true
    else public.patisgest_site_autorise(p_site)
  end
$$;
revoke all on function public.patisgest_site_ecriture_autorisee(uuid) from public, anon;
grant execute on function public.patisgest_site_ecriture_autorisee(uuid) to authenticated, service_role;

create or replace function public.patisgest_ecriture_site_garde()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.site_id is not null and not public.patisgest_site_ecriture_autorisee(new.site_id) then
    raise exception 'Site non autorise pour ce compte.' using errcode = '42501';
  end if;
  return new;
end
$$;
revoke all on function public.patisgest_ecriture_site_garde() from public, anon, authenticated;

drop trigger if exists trg_ventes_site_autorise on public.ventes;
create trigger trg_ventes_site_autorise
  before insert on public.ventes
  for each row execute function public.patisgest_ecriture_site_garde();

drop trigger if exists trg_avoirs_site_autorise on public.avoirs;
create trigger trg_avoirs_site_autorise
  before insert on public.avoirs
  for each row execute function public.patisgest_ecriture_site_garde();

-- ---------------------------------------------------------------------------
-- 7. `notifications_patron` : un employé ne peut plus se faire passer pour un
--    collègue ni pré-approuver sa propre alerte (S19-F002).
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
-- 8. `recettes_libres.photo_url` : plus d'URL externe ni de SVG (S12-F004).
--    La contrainte est posée `not valid` puis validée seulement si les
--    données existantes sont conformes : une migration ne doit jamais échouer
--    en production à cause d'une ligne historique.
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
        photo_url ~ '^/(recettes|appearance)/[A-Za-z0-9._-]+\.(webp|jpg|jpeg|png)$'
        or photo_url ~ '^data:image/(jpeg|png|webp);base64,[A-Za-z0-9+/]+=*$'
      )
    )
  ) not valid;

do $$ begin
  alter table public.recettes_libres validate constraint recettes_libres_photo_url_check;
exception
  when check_violation then
    -- Données historiques hors format : la contrainte reste active pour les
    -- nouvelles écritures, et l'exploitant est prévenu par un NOTICE.
    raise notice 'Migration 59 : recettes_libres contient des photo_url historiques hors format ; contrainte posee NOT VALID.';
end $$;

-- ---------------------------------------------------------------------------
-- 9. Unicité des réceptions de lots insensible à la casse/espaces (S08-F001).
--    `LOT-01` et `lot-01` désignent le même bon de livraison.
-- ---------------------------------------------------------------------------
do $$
declare v_doublon int;
begin
  select count(*) into v_doublon from (
    select 1
      from public.lots
     where ref is null or ref not like 'TR-%'
     group by client_id, article_id, site_id, lower(btrim(numero))
    having count(*) > 1
  ) d;
  if v_doublon > 0 then
    raise exception 'Migration 59 refusee : % doublon(s) de lot deja presents (casse/espaces confondus). Corriger les donnees avant de contraindre.', v_doublon
      using errcode = 'P0001';
  end if;
end $$;

create unique index if not exists lots_reception_unique_ci
  on public.lots (client_id, article_id, site_id, lower(btrim(numero)))
  where ref is null or ref not like 'TR-%';

comment on index public.lots_reception_unique_ci is
  'RI-04 durci (migration 59) : unicite insensible a la casse et aux espaces, sinon "LOT-01" et "lot-01" doublaient le stock.';

-- ---------------------------------------------------------------------------
-- 10. Version de schéma (jamais abaissée).
-- ---------------------------------------------------------------------------
do $$ begin
  if to_regclass('public.app_schema_version') is null then
    raise exception 'Migration 59 : table app_schema_version absente (migration 35 requise).';
  end if;
end $$;

insert into public.app_schema_version (id, version) values (1, 59)
on conflict (id) do update set version = greatest(public.app_schema_version.version, excluded.version);

commit;
