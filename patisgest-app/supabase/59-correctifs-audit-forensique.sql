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
begin;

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
revoke all on function public.vendre_panier(uuid, jsonb, text, text) from public, anon, authenticated;
grant execute on function public.vendre_panier(uuid, jsonb, text, text) to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 8. `enregistrer_avoir_article` : site autorisé + jamais de remise en stock
--    dans un lot bloqué ou périmé.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.enregistrer_avoir_article(p_vente_id uuid, p_mode text, p_motif text, p_qte numeric, p_article_id uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
  -- Migration 59 : un avoir ne peut porter que sur une vente d'un site autorise.
  if not public.patisgest_site_autorise(v_vente.site_id) then
    raise exception 'Site non autorise pour ce compte.' using errcode = '42501';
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
         and not l.bloque
         and (l.dlc is null or l.dlc >= (now() at time zone 'Africa/Algiers')::date)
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
$function$;
revoke all on function public.enregistrer_avoir_article(uuid, text, text, numeric, uuid) from public, anon, authenticated;
grant execute on function public.enregistrer_avoir_article(uuid, text, text, numeric, uuid) to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 9. `creer_of` : idempotence robuste et site autorisé.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.creer_of(p_version_id uuid, p_site_id uuid, p_qte_prevue numeric, p_date_prevue date, p_client_ref text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
  v_cle text;
  v_existant record;
  b jsonb;
begin perform public.patisgest_exiger_modules(string_to_array('production', '|'));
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

  -- Migration 59 : le site est verifie AVANT l'idempotence, sinon un rejeu
  -- renverrait l'identifiant d'un OF d'un site non autorise.
  select s.client_id into v_site_client from public.sites s where s.id = p_site_id;
  if v_site_client is null then
    raise exception 'Site introuvable.';
  end if;
  if v_site_client <> v_client then
    raise exception 'Site hors perimetre.';
  end if;
  if not public.patisgest_site_autorise(p_site_id) then
    raise exception 'Site non autorise pour ce compte.' using errcode = '42501';
  end if;

  -- Idempotence hors-ligne : un meme client_ref ne cree jamais 2 OF.
  -- Migration 59 : verrou consultatif + comparaison stricte du contenu.
  -- Avant, deux appels concurrents renvoyaient un 23505, et rejouer la meme
  -- reference avec une autre recette renvoyait silencieusement l'ancien OF.
  v_cle := nullif(trim(coalesce(p_client_ref, '')), '');
  if v_cle is not null and length(v_cle) between 1 and 64 then
    perform pg_catalog.pg_advisory_xact_lock(
      pg_catalog.hashtextextended(v_client::text || ':of:' || v_cle, 0)
    );
    select o.id, o.numero, o.besoins, o.version_id, o.site_id,
           o.qte_prevue, o.date_prevue
      into v_existant
      from public.ordres_fabrication o
     where o.client_id = v_client and o.client_ref = v_cle
     limit 1;
    if v_existant.id is not null then
      if v_existant.version_id is distinct from p_version_id
         or v_existant.site_id is distinct from p_site_id
         or v_existant.qte_prevue is distinct from p_qte_prevue
         or v_existant.date_prevue is distinct from p_date_prevue then
        raise exception 'Reference OF deja utilisee pour un autre ordre.' using errcode = 'P0001';
      end if;
      return jsonb_build_object('of_id', v_existant.id, 'numero', v_existant.numero,
        'besoins', coalesce(v_existant.besoins, '[]'::jsonb), 'duplicate', true);
    end if;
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
     v_cle)
  returning id into v_of_id;

  return jsonb_build_object('of_id', v_of_id, 'numero', v_numero,
    'besoins', v_besoins, 'duplicate', false);
end;
$function$;
revoke all on function public.creer_of(uuid, uuid, numeric, date, text) from public, anon, authenticated;
grant execute on function public.creer_of(uuid, uuid, numeric, date, text) to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 10. Restauration : tables manquantes + client_id obligatoire.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.patisgest_restaurer_sauvegarde_interne(p_dump jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_auth   uuid := auth.uid();
  v_client uuid;
  v_role   text;
  v_tbl    text;
  v_lignes jsonb;
  v_lu     int;
  v_n      int;
  v_insere jsonb := '{}'::jsonb;
  v_ignore jsonb := '{}'::jsonb;
  -- Liste fermée : v_tbl ne vient jamais de l'entrée utilisateur, donc %I est sûr.
  v_ordre  text[] := array[
    'sites','fournisseurs','articles','conversions','parametres_couts',
    'recette_familles','recette_versions','lots','mouvements','historique_prix',
    'bons_commande','ordres_fabrication','ventes','z_imports','clotures',
    'transferts','demandes_reassort','cakes','releve_temperatures','nettoyages',
    'non_conformites','taches_planning',
    -- Migration 59 : tables metier ajoutees par les migrations 41..51 et
    -- jusque-la perdues en silence a la restauration.
    'avoirs','credits_clients','recettes_libres','notifications_patron',
    'demandes_donnees','connectivite_alertes'
  ];
begin
  if v_auth is null then raise exception 'Non authentifie.'; end if;
  select u.client_id, u.role::text into v_client, v_role
    from public.utilisateurs u where u.auth_user_id = v_auth limit 1;
  if v_client is null then raise exception 'Compte introuvable.'; end if;
  if v_role is distinct from 'proprietaire' then
    raise exception 'Role non autorise : restauration reservee au proprietaire.';
  end if;
  if p_dump is null or jsonb_typeof(p_dump) <> 'object' then
    raise exception 'Sauvegarde illisible.';
  end if;
  if p_dump->>'version' is distinct from '1' then
    raise exception 'Version de sauvegarde non prise en charge (attendue : 1).';
  end if;
  if p_dump->>'client_id' is distinct from v_client::text then
    raise exception 'Cette sauvegarde appartient a un autre etablissement.';
  end if;
  if jsonb_typeof(p_dump->'tables') <> 'array' then
    raise exception 'Sauvegarde sans tables.';
  end if;
  if not exists (select 1 from public.clients where id = v_client) then
    raise exception 'Etablissement introuvable : creez la fiche client avant de restaurer.';
  end if;

  perform public.patisgest_verifier_references_tenant_dump(p_dump, v_client);
  foreach v_tbl in array v_ordre loop
    select t->'lignes' into v_lignes
      from jsonb_array_elements(p_dump->'tables') t
     where t->>'table' = v_tbl;
    if v_lignes is null or jsonb_typeof(v_lignes) <> 'array' or jsonb_array_length(v_lignes) = 0 then
      continue;
    end if;

    -- Migration 59 : le client_id est OBLIGATOIRE sur toute table cloisonnee.
    -- Avant, une ligne sans cle passait la garde et etait inseree telle quelle.
    if v_tbl <> 'clients' and exists (
      select 1 from jsonb_array_elements(v_lignes) l
       where coalesce(l->>'client_id', '') <> v_client::text
    ) then
      raise exception 'Ligne sans client_id valide dans la table % : restauration refusee.', v_tbl;
    end if;

    v_lu := jsonb_array_length(v_lignes);
    execute format(
      'insert into public.%I select r.* from jsonb_populate_recordset(null::public.%I, $1) r on conflict do nothing',
      v_tbl, v_tbl
    ) using v_lignes;
    get diagnostics v_n = row_count;

    v_insere := v_insere || jsonb_build_object(v_tbl, v_n);
    if v_lu - v_n > 0 then
      v_ignore := v_ignore || jsonb_build_object(v_tbl, v_lu - v_n);
    end if;
  end loop;

  return jsonb_build_object('insere', v_insere, 'ignore', v_ignore);
end;
$function$;
revoke all on function public.patisgest_restaurer_sauvegarde_interne(jsonb) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 11. Loi 18-07 : export étendu et anonymisation normalisée.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.exporter_donnees_personnelles()
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
    ), '[]'::jsonb),
    -- Migration 59 (Loi 18-07) : les alertes de connectivite et les
    -- notifications du patron contiennent des noms et des numeros de
    -- telephone ; elles manquaient au droit d'acces. (`credits_clients` y
    -- est depuis la migration 58 : ce point du rapport etait deja corrige.)
    'connectivite_alertes', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', ca.id,
        'utilisateur_nom', ca.utilisateur_nom,
        'telephone_cible', ca.telephone_cible,
        'statut', ca.statut,
        'cree_le', ca.created_at
      ) order by ca.created_at desc)
        from public.connectivite_alertes ca where ca.client_id = v_client
    ), '[]'::jsonb),
    'notifications_patron', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', n.id,
        'auteur_nom', n.auteur_nom,
        'nom_produit', n.nom_produit,
        'prix_saisi_da', n.prix_saisi_da,
        'traite_statut', n.traite_statut,
        'cree_le', n.created_at
      ) order by n.created_at desc)
        from public.notifications_patron n where n.client_id = v_client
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
$function$;
revoke all on function public.exporter_donnees_personnelles() from public, anon;
grant execute on function public.exporter_donnees_personnelles() to authenticated;

CREATE OR REPLACE FUNCTION public.anonymiser_client(p_numero_commande text, p_motif text, p_reference text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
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

  -- Migration 59 : comparer les 9 derniers chiffres. Avant, un numero saisi
  -- 0550123456 d'un cote et +213550123456 de l'autre ne correspondait pas
  -- et le credit restait nominatif (echec silencieux du droit a l'effacement).
  v_tel := right(v_tel, 9);
  if v_tel is not null and length(v_tel) = 9 then
    update public.credits_clients cc
       set nom_debiteur = 'Client anonymise (' || v_ref || ')',
           telephone = '',
           updated_at = now()
     where cc.client_id = v_client
       and right(regexp_replace(coalesce(cc.telephone, ''), '\D', '', 'g'), 9) = v_tel;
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
$function$;
revoke all on function public.anonymiser_client(text, text, text) from public, anon;
grant execute on function public.anonymiser_client(text, text, text) to authenticated;

-- ---------------------------------------------------------------------------
-- 11 bis. Accès de l'équipe : la décision quitte le localStorage.
--
-- S02-F001 : `actif`, `premiere_connexion_approuvee` et les horaires vivaient
-- dans le navigateur. Le garde échouait ouvert quand la clé manquait : vider
-- le localStorage suffisait à rouvrir un compte suspendu. La table ci-dessous
-- est la seule source de vérité, lue côté serveur par le layout.
-- ---------------------------------------------------------------------------
create table if not exists public.acces_equipe (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references public.clients(id) on delete cascade,
  email text not null,
  nom text not null default '',
  role text not null,
  site_id uuid references public.sites(id) on delete set null,
  boutique_nom text not null default '',
  actif boolean not null default false,
  premiere_connexion_approuvee boolean not null default false,
  horaire_actif boolean not null default true,
  horaire_debut text not null default '08:00',
  horaire_fin text not null default '19:00',
  acces_temporaire_jusqu timestamptz,
  cree_le timestamptz not null default now(),
  maj_le timestamptz not null default now(),
  constraint acces_equipe_role_check check (role in ('labo', 'vendeur')),
  constraint acces_equipe_horaire_check check (
    horaire_debut ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'
    and horaire_fin ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'
  )
);
create unique index if not exists acces_equipe_email_uniq
  on public.acces_equipe (client_id, lower(btrim(email)));
alter table public.acces_equipe enable row level security;
revoke all on public.acces_equipe from public, anon, authenticated;
grant select, insert, update, delete on public.acces_equipe to authenticated;

drop policy if exists acces_equipe_patron on public.acces_equipe;
create policy acces_equipe_patron on public.acces_equipe
  for all to authenticated
  using (client_id = public.patisgest_mon_client() and public.patisgest_mon_role() = 'proprietaire')
  with check (client_id = public.patisgest_mon_client() and public.patisgest_mon_role() = 'proprietaire');

drop policy if exists acces_equipe_lecture_propre on public.acces_equipe;
create policy acces_equipe_lecture_propre on public.acces_equipe
  for select to authenticated
  using (
    client_id = public.patisgest_mon_client()
    and exists (
      select 1 from public.utilisateurs u
       where u.auth_user_id = auth.uid()
         and lower(u.email) = lower(public.acces_equipe.email)
    )
  );

-- Verdict d'accès pour l'utilisateur courant, évalué PAR LE SERVEUR.
create or replace function public.patisgest_verifier_acces_equipe()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $fn$
declare
  v_role text := public.patisgest_mon_role();
  v_client uuid := public.patisgest_mon_client();
  v_email text;
  v_ligne public.acces_equipe;
  v_min int;
  v_debut int;
  v_fin int;
begin
  if auth.uid() is null then
    return jsonb_build_object('autorise', false, 'raison', 'anonyme',
      'message', 'Session absente.');
  end if;
  if v_role = 'proprietaire' then
    return jsonb_build_object('autorise', true, 'raison', 'patron', 'message', '');
  end if;

  select lower(u.email) into v_email
    from public.utilisateurs u
   where u.auth_user_id = auth.uid()
   limit 1;

  select a.* into v_ligne
    from public.acces_equipe a
   where a.client_id = v_client
     and lower(btrim(a.email)) = v_email
   limit 1;

  if v_ligne.id is null then
    return jsonb_build_object('autorise', true, 'raison', 'non_configure',
      'message', 'Aucune restriction d''équipe enregistrée pour ce compte.');
  end if;
  if not v_ligne.actif then
    return jsonb_build_object('autorise', false, 'raison', 'inactif',
      'message', 'Ce compte a été désactivé par le propriétaire.');
  end if;
  if not v_ligne.premiere_connexion_approuvee then
    return jsonb_build_object('autorise', false, 'raison', 'premiere_connexion',
      'message', 'Première connexion : votre accès doit être approuvé par le propriétaire avant d''utiliser l''application.');
  end if;
  if v_ligne.acces_temporaire_jusqu is not null and v_ligne.acces_temporaire_jusqu > now() then
    return jsonb_build_object('autorise', true, 'raison', 'temporaire', 'message', '');
  end if;
  if v_ligne.horaire_actif then
    v_min := extract(hour from (now() at time zone 'Africa/Algiers'))::int * 60
           + extract(minute from (now() at time zone 'Africa/Algiers'))::int;
    v_debut := split_part(v_ligne.horaire_debut, ':', 1)::int * 60
             + split_part(v_ligne.horaire_debut, ':', 2)::int;
    v_fin := split_part(v_ligne.horaire_fin, ':', 1)::int * 60
           + split_part(v_ligne.horaire_fin, ':', 2)::int;
    if v_debut <> v_fin and not (
      case
        when v_debut < v_fin then v_min >= v_debut and v_min <= v_fin
        else v_min >= v_debut or v_min <= v_fin
      end
    ) then
      return jsonb_build_object('autorise', false, 'raison', 'hors_horaires',
        'message', format('Accès interdit hors horaires autorisés (%s – %s). Demandez l''autorisation au propriétaire.',
                          v_ligne.horaire_debut, v_ligne.horaire_fin));
    end if;
  end if;
  return jsonb_build_object('autorise', true, 'raison', 'ok', 'message', '');
end
$fn$;
revoke all on function public.patisgest_verifier_acces_equipe() from public, anon;
grant execute on function public.patisgest_verifier_acces_equipe() to authenticated, service_role;

-- Enregistrement par le propriétaire (l'écran Équipe & horaires).
create or replace function public.patisgest_enregistrer_acces_equipe(p_comptes jsonb)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $fn$
declare
  v_client uuid := public.patisgest_mon_client();
  e jsonb;
  v_site uuid;
  v_email text;
  v_nb int := 0;
begin
  if public.patisgest_mon_role() is distinct from 'proprietaire' then
    raise exception 'Reserve au proprietaire.' using errcode = '42501';
  end if;
  if v_client is null then
    raise exception 'Client introuvable.' using errcode = '42501';
  end if;
  if p_comptes is null or jsonb_typeof(p_comptes) <> 'array' then
    raise exception 'Liste de comptes invalide.' using errcode = 'P0001';
  end if;

  for e in select * from jsonb_array_elements(p_comptes) loop
    v_email := lower(btrim(coalesce(e->>'email', '')));
    if v_email = '' or position('@' in v_email) = 0 then
      raise exception 'Email invalide dans la liste.' using errcode = 'P0001';
    end if;
    if coalesce(e->>'role', '') not in ('labo', 'vendeur') then
      raise exception 'Role invalide pour %.', v_email using errcode = 'P0001';
    end if;
    v_site := null;
    if coalesce(e->>'site_id', '') ~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$' then
      select s.id into v_site
        from public.sites s
       where s.id = (e->>'site_id')::uuid and s.client_id = v_client;
    end if;

    insert into public.acces_equipe as ae (
      client_id, email, nom, role, site_id, boutique_nom, actif,
      premiere_connexion_approuvee, horaire_actif, horaire_debut, horaire_fin,
      acces_temporaire_jusqu, maj_le
    ) values (
      v_client, v_email, coalesce(e->>'nom', ''), e->>'role', v_site,
      coalesce(e->>'boutique_nom', ''), coalesce((e->>'actif')::boolean, false),
      coalesce((e->>'premiere_connexion_approuvee')::boolean, false),
      coalesce((e->>'horaire_actif')::boolean, true),
      coalesce(nullif(e->>'horaire_debut', ''), '08:00'),
      coalesce(nullif(e->>'horaire_fin', ''), '19:00'),
      nullif(e->>'acces_temporaire_jusqu', '')::timestamptz,
      now()
    )
    on conflict (client_id, lower(btrim(email))) do update set
      nom = excluded.nom,
      role = excluded.role,
      site_id = excluded.site_id,
      boutique_nom = excluded.boutique_nom,
      actif = excluded.actif,
      premiere_connexion_approuvee = excluded.premiere_connexion_approuvee,
      horaire_actif = excluded.horaire_actif,
      horaire_debut = excluded.horaire_debut,
      horaire_fin = excluded.horaire_fin,
      acces_temporaire_jusqu = excluded.acces_temporaire_jusqu,
      maj_le = now();
    v_nb := v_nb + 1;
  end loop;

  return jsonb_build_object('enregistres', v_nb);
end
$fn$;
revoke all on function public.patisgest_enregistrer_acces_equipe(jsonb) from public, anon;
grant execute on function public.patisgest_enregistrer_acces_equipe(jsonb) to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 13. `transferer_article` marque ses miroirs (suite de S08-F001).
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.transferer_article(p_article_id uuid, p_from_site_id uuid, p_to_site_id uuid, p_qte numeric, p_motif text, p_responsable text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_auth uuid := auth.uid();
  v_client uuid;
  v_role text;
  v_article_client uuid;
  v_from_client uuid;
  v_to_client uuid;
  v_available numeric;
  v_expired numeric;
  v_remaining numeric;
  v_take numeric;
  v_transfert_id uuid;
  v_ref text;
  v_lignes jsonb := '[]'::jsonb;
  v_lot record;
  v_dest_id uuid;
  v_motif text := nullif(trim(coalesce(p_motif, '')), '');
  v_resp text := nullif(trim(coalesce(p_responsable, '')), '');
begin perform public.patisgest_exiger_modules(string_to_array('transferts', '|'));
  if v_auth is null then raise exception 'Non authentifie.'; end if;
  if p_article_id is null or p_from_site_id is null or p_to_site_id is null then
    raise exception 'Article et sites obligatoires.';
  end if;
  if p_from_site_id = p_to_site_id then
    raise exception 'Sites de depart et d arrivee distincts requis.';
  end if;
  if p_qte is null or p_qte <= 0 or p_qte > 100000000 then
    raise exception 'Quantite invalide.';
  end if;
  if v_motif is not null and length(v_motif) > 120 then
    raise exception 'Motif trop long (120 caractères maximum).';
  end if;
  if v_resp is not null and length(v_resp) > 80 then
    raise exception 'Responsable trop long (80 caractères maximum).';
  end if;

  select u.client_id, u.role::text into v_client, v_role
    from public.utilisateurs u where u.auth_user_id = v_auth limit 1;
  if v_client is null then raise exception 'Compte introuvable.'; end if;
  if v_role not in ('proprietaire', 'labo') then
    raise exception 'Role non autorise a transférer.';
  end if;

  select a.client_id into v_article_client from public.articles a where a.id = p_article_id;
  if v_article_client is distinct from v_client then raise exception 'Article introuvable ou hors perimetre.'; end if;
  select s.client_id into v_from_client from public.sites s where s.id = p_from_site_id;
  if v_from_client is distinct from v_client then raise exception 'Site de depart introuvable ou hors perimetre.'; end if;
  select s.client_id into v_to_client from public.sites s where s.id = p_to_site_id;
  if v_to_client is distinct from v_client then raise exception 'Site d arrivee introuvable ou hors perimetre.'; end if;

  -- Stock éligible au départ : ni lot bloqué, ni lot périmé.
  select
    coalesce(sum(l.qte_rest) filter (where l.dlc is null or l.dlc >= (now() at time zone 'Africa/Algiers')::date), 0),
    coalesce(sum(l.qte_rest) filter (where l.dlc is not null and l.dlc < (now() at time zone 'Africa/Algiers')::date), 0)
    into v_available, v_expired
    from public.lots l
   where l.client_id = v_client
     and l.article_id = p_article_id
     and l.site_id = p_from_site_id
     and not l.bloque
     and l.qte_rest > 0;

  if p_qte > v_available then
    raise exception '%',
      'Stock eligible insuffisant pour ce transfert (disponible : ' || v_available
      || case when v_expired > 0 then ', dont ' || v_expired || ' exclu(s) pour DLC depassee' else '' end || ').';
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
       and (l.dlc is null or l.dlc >= (now() at time zone 'Africa/Algiers')::date)
     order by l.congele asc, l.dlc asc nulls last, l.date_reception asc, l.id asc
       for update
  loop
    exit when v_remaining <= 0;
    v_take := least(v_lot.qte_rest, v_remaining);
    update public.lots l set qte_rest = l.qte_rest - v_take where l.id = v_lot.id;
    v_remaining := round(v_remaining - v_take, 4);

    -- Migration 59 (S08-F001) : le miroir est marque explicitement. L'unicite
    -- des receptions ne depend plus du prefixe de la reference fournisseur.
    insert into public.lots
      (client_id, article_id, site_id, fournisseur_id, numero, qte_init, qte_rest, pu, dlc, date_reception, ref, congele, bloque, miroir_transfert)
    values
      (v_client, p_article_id, p_to_site_id, v_lot.fournisseur_id, v_lot.numero, v_take, v_take,
       v_lot.pu, v_lot.dlc, v_lot.date_reception, v_ref, v_lot.congele, false, true)
    returning id into v_dest_id;

    insert into public.mouvements (client_id, article_id, lot_id, site_id, type, qte, pu, ref, motif)
    values (v_client, p_article_id, v_lot.id, p_from_site_id, 'transfert', -v_take, v_lot.pu, v_ref,
            coalesce('Transfert · ' || v_resp, 'Transfert'));
    insert into public.mouvements (client_id, article_id, lot_id, site_id, type, qte, pu, ref, motif)
    values (v_client, p_article_id, v_dest_id, p_to_site_id, 'transfert', v_take, v_lot.pu, v_ref,
            coalesce('Transfert · ' || v_resp, 'Transfert'));

    v_lignes := v_lignes || jsonb_build_object(
      'articleId', p_article_id,
      'fromLotId', v_lot.id,
      'toLotId', v_dest_id,
      'numero', v_lot.numero,
      'dlc', v_lot.dlc,
      'qty', v_take
    );
  end loop;

  if v_remaining > 0 then
    raise exception 'Stock eligible insuffisant pour ce transfert.';
  end if;

  insert into public.transferts
    (client_id, date_transfert, from_site_id, to_site_id, ref, responsable, motif, lignes)
  values
    (v_client, (now() at time zone 'Africa/Algiers')::date, p_from_site_id, p_to_site_id, v_ref, v_resp, v_motif, v_lignes)
  returning id into v_transfert_id;

  return jsonb_build_object(
    'transfert_id', v_transfert_id,
    'ref', v_ref,
    'responsable', v_resp,
    'lots', jsonb_array_length(v_lignes),
    'qte', p_qte
  );
end;
$function$;
revoke all on function public.transferer_article(uuid, uuid, uuid, numeric, text, text) from public, anon, authenticated;
grant execute on function public.transferer_article(uuid, uuid, uuid, numeric, text, text) to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 14. Recettes libres : le laboratoire ne lit plus les prix (S03-F003).
--
-- Une politique RLS ne masque pas de COLONNES. Le seul moyen honnête est de
-- retirer la lecture directe de la table et d'exposer une vue qui applique le
-- masquage selon le rôle, tout en n'accordant plus que `id` en colonne pour
-- les `RETURNING id` des écritures.
-- ---------------------------------------------------------------------------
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
  r.photo_url
from public.recettes_libres r
where r.client_id = public.patisgest_mon_client()
  and public.patisgest_mon_role() in ('proprietaire', 'labo', 'vendeur');

revoke all on public.recettes_libres_visibles from public, anon;
grant select on public.recettes_libres_visibles to authenticated, service_role;
comment on view public.recettes_libres_visibles is
  'S03-F003 : lecture des recettes libres avec frais fixes et prix de vente masqués pour le laboratoire.';

revoke select on public.recettes_libres from authenticated;
grant select (id) on public.recettes_libres to authenticated;

-- ---------------------------------------------------------------------------
-- 12. Version de schéma.
-- ---------------------------------------------------------------------------
insert into public.app_schema_version (id, version) values (1, 59)
on conflict (id) do update
  set version = greatest(public.app_schema_version.version, excluded.version),
      applique_le = now();

commit;
