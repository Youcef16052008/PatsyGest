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

-- ===== 59-recettes-catalogue-liaison.sql =====
-- Liaison atomique : fiche libre -> catalogue/version. Historique conservé à la suppression.

alter table public.articles add column if not exists origine text check (origine in ('recette','revente'));
update public.articles a set origine=case when exists(select 1 from public.recette_familles f where f.client_id=a.client_id and f.produit_id=a.id) then 'recette' else 'revente' end where a.niveau='produit' and a.origine is null;
alter table public.articles alter column origine drop default;
alter table public.recettes_libres add column if not exists cout_unitaire_da numeric;
alter table public.recettes_libres add column if not exists linked_article_id uuid references public.articles(id);
alter table public.recettes_libres add column if not exists linked_recipe_id uuid references public.recette_familles(id);
create unique index if not exists recettes_libres_article_unique on public.recettes_libres(linked_article_id);
create unique index if not exists recettes_libres_famille_unique on public.recettes_libres(linked_recipe_id);

-- Les anciens ecrans de fiches techniques peuvent encore lier un article non classe.
create or replace function public.classer_article_recette() returns trigger
language plpgsql security definer set search_path='' as $$
begin
 if new.produit_id is not null then
   perform 1 from public.articles where id=new.produit_id and client_id=new.client_id and origine is distinct from 'revente' for update;
   if not found then raise exception 'Un achat-revente ne peut pas etre produit au laboratoire'; end if;
   update public.articles set origine='recette' where id=new.produit_id and client_id=new.client_id and origine is null;
 end if;
 return new;
end $$;
revoke all on function public.classer_article_recette() from public,anon,authenticated;
drop trigger if exists familles_origine on public.recette_familles;
create trigger familles_origine before insert or update of produit_id on public.recette_familles for each row execute function public.classer_article_recette();

create or replace function public.lier_recette_catalogue() returns trigger
language plpgsql security definer set search_path='' as $$
declare a uuid; f uuid; n integer; l jsonb; q numeric; p numeric; c numeric:=0; total numeric:=0; ings jsonb:='[]'; mat public.articles%rowtype;
begin
  if auth.uid() is not null and (public.patisgest_mon_client() is distinct from coalesce(new.client_id,old.client_id) or public.patisgest_mon_role() not in ('proprietaire','labo')) then raise exception 'Acces refuse' using errcode='42501'; end if;
  if tg_op='DELETE' then
    if auth.uid() is not null and public.patisgest_mon_role()<>'proprietaire' then raise exception 'Suppression reservee au proprietaire' using errcode='42501'; end if;
    update public.recette_versions set active=false where famille_id=old.linked_recipe_id and client_id=old.client_id;
    update public.recette_familles set produit_id=null,visible_vitrine=false where id=old.linked_recipe_id and client_id=old.client_id;
    return old;
  end if;
  if tg_op='UPDATE' and (new.client_id<>old.client_id or new.id<>old.id) then raise exception 'Identite immuable'; end if;
  -- Les liens ne sont jamais choisis par le navigateur.
  a:=case when tg_op='UPDATE' then old.linked_article_id else null end;
  f:=case when tg_op='UPDATE' then old.linked_recipe_id else null end;
  if a is null then
    insert into public.articles(client_id,code,nom,niveau,unite,tva,origine) values(new.client_id,'REC-'||new.id::text,new.nom,'produit','pcs',0,'recette') returning id into a;
  end if;
  if not exists(select 1 from public.articles where id=a and client_id=new.client_id and origine='recette') then raise exception 'Lien article invalide'; end if;
  if f is null then
    insert into public.recette_familles(client_id,code,nom,produit_id) values(new.client_id,'REC-'||new.id::text,new.nom,a) returning id into f;
  end if;
  if not exists(select 1 from public.recette_familles where id=f and client_id=new.client_id and produit_id=a) then raise exception 'Lien recette invalide'; end if;
  update public.articles set nom=new.nom,photo_url=new.photo_url,
    pv_ht=case when auth.uid() is null or public.patisgest_mon_role()='proprietaire' then round(coalesce(new.prix_vente_da,0)/(1+tva/100),2) else pv_ht end where id=a and client_id=new.client_id;
  update public.recette_familles set nom=new.nom where id=f and client_id=new.client_id;
  if jsonb_array_length(new.ingredients)>200 then raise exception 'Trop ingredients'; end if;
  for l in select value from jsonb_array_elements(new.ingredients) loop
    q:=coalesce((l->>'qty')::numeric,0); p:=coalesce((l->>'prix')::numeric,0);
    if q<0 or p<0 or q>100000000 or p>100000000 or q::text='NaN' or p::text='NaN' then raise exception 'Ingredient invalide'; end if;
    total:=total+round(case l->>'basePrix' when 'total' then p when 'par_kg' then p*q/(case when l->>'unite'='g' then 1000 else 1 end) when 'par_L' then p*q/(case l->>'unite' when 'ml' then 1000 when 'cl' then 100 else 1 end) else p*q end,2);
    select * into mat from public.articles where id=nullif(l->>'stockArticleId','')::uuid and client_id=new.client_id and niveau in ('matiere','sous_recette');
    if nullif(l->>'stockArticleId','') is not null and not found then raise exception 'Ingredient hors etablissement'; end if;
    if mat.id is not null and q>0 then
      ings:=ings||jsonb_build_array(jsonb_build_object('articleId',mat.id,'code',mat.code,'q',q,'u',coalesce(l->>'unite',mat.unite),'parage',0));
    else
      c:=c+round(case l->>'basePrix' when 'total' then p when 'par_kg' then p*q/(case when l->>'unite'='g' then 1000 else 1 end) when 'par_L' then p*q/(case l->>'unite' when 'ml' then 1000 when 'cl' then 100 else 1 end) else p*q end,2);
    end if;
  end loop;
  select coalesce(max(version),0)+1 into n from public.recette_versions where famille_id=f;
  update public.recette_versions set active=false where famille_id=f and client_id=new.client_id;
  insert into public.recette_versions(client_id,famille_id,version,rendement_qte,rendement_unite,frais_generaux,ingredients,notes)
    values(new.client_id,f,n,new.parts,'pcs',new.frais_fixes_da+c,ings,'Recette libre synchronisee');
  new.cout_unitaire_da:=round((total+new.frais_fixes_da)/new.parts,2);
  new.linked_article_id:=a; new.linked_recipe_id:=f;
  return new;
end $$;
revoke all on function public.lier_recette_catalogue() from public,anon,authenticated;
drop trigger if exists recettes_libres_catalogue on public.recettes_libres;
create trigger recettes_libres_catalogue before insert or update or delete on public.recettes_libres for each row execute function public.lier_recette_catalogue();

-- Migration des fiches existantes, atomique et rejouable, sans fabriquer de stock.
update public.recettes_libres set updated_at=updated_at where linked_article_id is null;

create or replace function public.article_maison_actif(p_client uuid,p_article uuid) returns boolean
language sql stable security definer set search_path='' as $$
 select exists(select 1 from public.articles a join public.recette_familles f on f.produit_id=a.id and f.client_id=a.client_id join public.recette_versions v on v.famille_id=f.id and v.client_id=f.client_id and v.active where a.client_id=p_client and a.id=p_article and a.origine='recette');
$$;
revoke all on function public.article_maison_actif(uuid,uuid) from public,anon,authenticated;

create or replace function public.garder_liaison_metier() returns trigger
language plpgsql security definer set search_path='' as $$
declare l jsonb; a public.articles%rowtype; pid uuid;
begin
 if tg_table_name='ventes' then
   for l in select value from jsonb_array_elements(new.lignes) loop
     select * into a from public.articles where id=coalesce(l->>'articleId',l->>'article_id')::uuid and client_id=new.client_id for share;
     if a.id is null or (a.origine='recette' and not public.article_maison_actif(new.client_id,a.id)) then raise exception 'Produit maison sans recette active'; end if;
   end loop;
 elsif tg_table_name='lots' then
   if coalesce(new.ref,'') like 'Production du jour%' or coalesce(new.numero,'') like 'PROD-%' then
     perform 1 from public.articles where id=new.article_id and client_id=new.client_id for share;
     if not public.article_maison_actif(new.client_id,new.article_id) then raise exception 'Production reservee aux recettes maison actives'; end if;
   end if;
 else
   if tg_op='UPDATE' and new.version_id is not distinct from old.version_id then return new; end if;
   select f.produit_id into pid from public.recette_versions v join public.recette_familles f on f.id=v.famille_id and f.client_id=v.client_id where v.id=new.version_id and v.client_id=new.client_id and v.active;
   if pid is null or not public.article_maison_actif(new.client_id,pid) then raise exception 'Recette maison active requise'; end if;
 end if;
 return new;
end $$;
revoke all on function public.garder_liaison_metier() from public,anon,authenticated;
drop trigger if exists ventes_liaison on public.ventes;
create trigger ventes_liaison before insert on public.ventes for each row execute function public.garder_liaison_metier();
drop trigger if exists lots_production_liaison on public.lots;
create trigger lots_production_liaison before insert on public.lots for each row execute function public.garder_liaison_metier();
drop trigger if exists of_liaison on public.ordres_fabrication;
create trigger of_liaison before insert on public.ordres_fabrication for each row execute function public.garder_liaison_metier();
drop trigger if exists cakes_liaison on public.cakes;
-- La RPC cree_cake_production cree d'abord le devis puis affecte sa version dans la meme transaction.
create trigger cakes_liaison before update of version_id on public.cakes for each row execute function public.garder_liaison_metier();

-- Ajouter l'origine a la fin preserve les colonnes des vues confidentielles existantes.
create or replace view public.labo_articles with (security_barrier=true) as
 select id,client_id,code,nom,niveau,unite,seuil,allergenes,traces,created_at,origine from public.articles
 where client_id=public.patisgest_mon_client() and public.patisgest_mon_role()='labo' and (public.patisgest_module_autorise('stocks') or public.patisgest_module_autorise('recettes') or public.patisgest_module_autorise('production') or public.patisgest_module_autorise('planning') or public.patisgest_module_autorise('transferts') or public.patisgest_module_autorise('tracabilite') or public.patisgest_module_autorise('achats') or public.patisgest_module_autorise('cake-design') or public.patisgest_module_autorise('qualite'));
-- Etat minimal du catalogue : aucun prix de revient pour laboratoire/vendeur.
create or replace function public.catalogue_liaison() returns table(article_id uuid, recette_active boolean)
language sql stable security definer set search_path='' as $$
 select a.id, public.article_maison_actif(a.client_id,a.id) from public.articles a
 where a.client_id=public.patisgest_mon_client() and public.patisgest_mon_role() in ('proprietaire','labo','vendeur') and a.niveau='produit';
$$;
revoke all on function public.catalogue_liaison() from public,anon;
grant execute on function public.catalogue_liaison() to authenticated;
insert into public.app_schema_version(id,version) values(1,59) on conflict(id) do update set version=greatest(public.app_schema_version.version,excluded.version);

-- ===== 60-recettes-couts-sans-stock.sql =====
-- Les recettes saisies sans liens matiere ont un cout, mais n'inventent jamais un stock.

-- Une suppression prend le meme verrou article que la vente avant de modifier les liens.
create or replace function public.verrouiller_suppression_recette() returns trigger
language plpgsql security definer set search_path='' as $$
begin
 perform 1 from public.articles where id=old.linked_article_id and client_id=old.client_id for update;
 return old;
end $$;
revoke all on function public.verrouiller_suppression_recette() from public,anon,authenticated;
drop trigger if exists a_recettes_libres_verrou on public.recettes_libres;
create trigger a_recettes_libres_verrou before delete on public.recettes_libres for each row execute function public.verrouiller_suppression_recette();
alter function public.article_maison_actif(uuid,uuid) volatile;

-- Autorisation limitee aux versions actives explicitement liees a une fiche libre.
-- Les recettes classiques vides restent refusees.
do $$ declare src text; cible regprocedure; avant text; apres text; begin
 cible:='public.creer_of(uuid,uuid,numeric,date,text)'::regprocedure;
 select pg_get_functiondef(cible) into src;
 avant:='or jsonb_array_length(v_ingredients) = 0 then';
 apres:='or (jsonb_array_length(v_ingredients) = 0 and not exists(select 1 from public.recettes_libres fr join public.recette_versions vr on vr.famille_id=fr.linked_recipe_id and vr.client_id=fr.client_id where vr.id=p_version_id and vr.active and fr.client_id=v_client)) then';
 if position(avant in src)>0 then execute replace(src,avant,apres);
 elsif position(apres in src)=0 then raise exception 'Corps creer_of inattendu'; end if;
 cible:='public.patisgest_besoins_de_version(uuid,uuid,numeric,integer)'::regprocedure;
 select pg_get_functiondef(cible) into src;
 avant:='or jsonb_array_length(v_rec.ingredients) = 0 then';
 apres:='or (jsonb_array_length(v_rec.ingredients) = 0 and not exists(select 1 from public.recettes_libres fr join public.recette_versions vr on vr.famille_id=fr.linked_recipe_id and vr.client_id=fr.client_id where vr.id=p_version_id and vr.active and fr.client_id=p_client)) then';
 if position(avant in src)>0 then execute replace(src,avant,apres);
 elsif position(apres in src)=0 then raise exception 'Corps besoins de version inattendu'; end if;
end $$;

create or replace function public.cake_options_production()
returns table(version_id uuid,nom text,version integer,rendement_qte numeric,rendement_unite text)
language plpgsql security definer set search_path='' as $$
declare c uuid:=public.patisgest_mon_client(); r text:=public.patisgest_mon_role();
begin
 if c is null or r not in ('proprietaire','labo','vendeur') then raise exception 'Role non autorise'; end if;
 return query select v.id,f.nom::text,v.version,v.rendement_qte::numeric,v.rendement_unite::text
 from public.recette_versions v join public.recette_familles f on f.id=v.famille_id and f.client_id=v.client_id
 join public.articles a on a.id=f.produit_id and a.client_id=f.client_id
 where v.client_id=c and v.active and a.origine='recette'
 and (jsonb_array_length(v.ingredients)>0 or exists(select 1 from public.recettes_libres fr where fr.client_id=c and fr.linked_recipe_id=f.id))
 order by f.nom,v.version desc;
end $$;
revoke all on function public.cake_options_production() from public,anon;
grant execute on function public.cake_options_production() to authenticated,service_role;
insert into public.app_schema_version(id,version) values(1,60) on conflict(id) do update set version=greatest(public.app_schema_version.version,excluded.version);
