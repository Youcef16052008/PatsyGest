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
