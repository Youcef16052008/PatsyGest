-- Migration 85 — Loi 18-07 : continuité de l'anonymisation (tables post-42) et
-- compteur d'incidents du journal d'audit.
--
-- Constat d'audit (S19-F003 / S19-F004) :
--   * `anonymiser_client` (42) couvre UNIQUEMENT `cakes` (commandes comptoir et
--     vitrine — la vitrine 27 écrit dans `cakes`). Les tables ajoutées après
--     la 42 (62, 65 : suite pro / terrain DZ) portent des données personnelles
--     structurées jamais couvertes : contacts CRM (téléphone/nom), pointages
--     (noms d'employés), dettes grossistes (fournisseur/téléphone). Une
--     « anonymisation réussie » laissait donc des PII en base → non-conformité
--     loi 18-07 (effacement réel).
--   * `patisgest_journaliser` (40) avale les échecs d'écriture avec
--     `raise warning` (invariant RG-01.1 « alerte, jamais blocage ») mais rien
--     ne comptabilisait ces pertes : l'exploitation ignore la dégradation.
--
-- Décisions structurantes (alignées sur 42) :
--   * on anonymise, on ne supprime pas : montants, dates, liens conservés ;
--   * remplacement déterministe par ligne : `md5(id || référence)` évite les
--     collisions sur les index uniques (deux employés homonymes anonymés le
--     même jour gardent deux lignes distinctes) ;
--   * `crm_clients.telephone` est NOT NULL avec contrainte de format
--     `^213[567][0-9]{8}$` et `unique(client_id, telephone)` : le remplacement
--     est un pseudo-numéro dérivé du même md5 (12 chiffres, format valide) —
--     il ne reste aucune correspondance avec le vrai numéro ;
--   * les tables à `jsonb` opaque (`dettes_fournisseurs.data`,
--     `bons_transfert_signes.data` — signatures image) ne sont PAS réécrites
--     à l'aveugle : réécriture sans schéma = corruption. Elles sont listées
--     dans la réponse sous `reserves` pour rester visibles de l'exploitation ;
--   * le compteur d'incidents est une table technique DENY-ALL (aucune policy)
--     écrite par la fonction DEFINER, jamais lisible par anon/authenticated :
--     c'est un instrument d'exploitation, pas une donnée métier.
--
-- Ce qui n'est jamais touché : `journal_audit` (immuable, RI-06), les
-- montants, dates, quantités, `ventes.lignes` (anonymes par construction).

begin;

-- ---------------------------------------------------------------- compteur d'incidents d'audit
create table if not exists public.journal_incidents (
  jour date primary key default (now() at time zone 'Africa/Algiers')::date,
  perdus bigint not null default 0 check (perdus >= 0),
  dernier_sqlerrm text not null default '',
  updated_at timestamptz not null default now()
);

alter table public.journal_incidents enable row level security;
-- DENY-ALL : aucun accès direct ; seule la fonction DEFINER écrit/ lit.
revoke all on public.journal_incidents from public, anon, authenticated;

-- Version du journaliser avec comptabilisation des pertes (S19-F004).
-- Corps identique à la migration 40, + upsert borné dans le bloc exception,
-- avec un sous-bloc protégé : une panne du compteur ne transforme JAMAIS un
-- incident en blocage métier.
create or replace function public.patisgest_journaliser(
  p_client_id uuid,
  p_action text,
  p_table text,
  p_ligne_id uuid default null,
  p_details jsonb default '{}'::jsonb
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_email text := 'inconnu';
  v_uid   uuid := auth.uid();
begin
  if p_client_id is null then
    return; -- rien à rattacher (contexte de service) : on n'écrit pas de ligne orpheline
  end if;
  if v_uid is not null then
    select u.email into v_email from public.utilisateurs u where u.auth_user_id = v_uid limit 1;
  end if;
  insert into public.journal_audit (client_id, acteur_id, acteur_email, action, table_cible, ligne_id, details)
  values (p_client_id, v_uid, coalesce(v_email, 'inconnu'), p_action, p_table, p_ligne_id, coalesce(p_details, '{}'::jsonb));
exception
  when others then
    -- Invariant produit « alerte, jamais blocage » (RG-01.1) : une panne du
    -- journal ne doit pas annuler une vente. On journalise l'échec dans les
    -- journaux PostgreSQL ET on comptabilise la perte (S19-F004) pour que la
    -- dégradation soit observable, pas seulement silencieuse.
    begin
      insert into public.journal_incidents (jour, perdus, dernier_sqlerrm)
      values ((now() at time zone 'Africa/Algiers')::date, 1, left(sqlerrm, 500))
      on conflict (jour) do update
        set perdus = public.journal_incidents.perdus + 1,
            dernier_sqlerrm = left(excluded.dernier_sqlerrm, 500),
            updated_at = now();
    exception when others then
      null; -- le compteur ne doit jamais aggraver l'incident
    end;
    raise warning 'journal_audit : écriture impossible pour %.% (action %) : %',
      p_table, coalesce(p_ligne_id::text, '-'), p_action, sqlerrm;
end
$$;

revoke all on function public.patisgest_journaliser(uuid, text, text, uuid, jsonb) from public, anon, authenticated;
grant execute on function public.patisgest_journaliser(uuid, text, text, uuid, jsonb) to authenticated, service_role;

-- ---------------------------------------------------- anonymisation d'une personne (toutes tables)
-- Étend `anonymiser_client` (42, par commande cakes) à TOUTES les données
-- personnelles structurées du tenant : contacts CRM, pointages, dettes
-- grossistes. L'appariement se fait par nom (insensible à la casse, espaces
-- tronqués) et/ou téléphone exact.
create or replace function public.anonymiser_personne(
  p_nom text,
  p_telephone text,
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
  v_nom text := btrim(coalesce(p_nom, ''));
  v_tel text := btrim(coalesce(p_telephone, ''));
  v_crm integer := 0;
  v_pointages integer := 0;
  v_express integer := 0;
  v_grossistes integer := 0;
  v_demande uuid;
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
    raise exception 'Anonymisation reservee au proprietaire.';
  end if;
  if length(v_motif) < 3 then
    raise exception 'Motif obligatoire.';
  end if;
  if length(v_ref) < 3 then
    raise exception 'Reference de la demande obligatoire.';
  end if;
  if v_nom = '' and v_tel = '' then
    raise exception 'Fournir au moins un nom ou un telephone a anonymiser.';
  end if;

  -- Contacts CRM (62) : nom + téléphone (pseudo-numéro dérivé, format imposé
  -- par la contrainte `~ '^213[567][0-9]{8}$'` et l'unicité par tenant).
  update public.crm_clients c
     set nom = 'Client anonymise ' || substr(md5(c.id::text || v_ref), 1, 8),
         telephone = '2135' || lpad(((('x' || substr(md5(c.id::text || v_ref), 1, 8))::bit(32)::bigint) % 100000000)::text, 8, '0'),
         updated_at = now()
   where c.client_id = v_client
     and ((v_tel <> '' and c.telephone = v_tel)
          or (v_nom <> '' and lower(btrim(c.nom)) = lower(v_nom)));
  get diagnostics v_crm = row_count;

  -- Pointages employés (62) : nom d'employé. Suffixe par ligne : deux employés
  -- homonymes anonymés le même jour restent deux lignes distinctes (index
  -- unique pointages_employe_jour).
  update public.pointages_avances p
     set employe_nom = 'Employe anonymise ' || substr(md5(p.id::text || v_ref), 1, 8),
         updated_at = now()
   where p.client_id = v_client
     and v_nom <> ''
     and lower(btrim(p.employe_nom)) = lower(v_nom);
  get diagnostics v_pointages = row_count;

  -- Pointages express (65) : worker_name. `worker_key` est une clé stable
  -- d'appariement du poste, pas un identifiant de personne : conservé.
  update public.pointages_express p
     set worker_name = 'Employe anonymise ' || substr(md5(p.id::text || v_ref), 1, 8),
         updated_at = now()
   where p.client_id = v_client
     and v_nom <> ''
     and lower(btrim(p.worker_name)) = lower(v_nom);
  get diagnostics v_express = row_count;

  -- Dettes grossistes (65) : fournisseur + téléphone (téléphone ici accepte '').
  update public.dettes_grossistes d
     set fournisseur_nom = 'Fournisseur anonymise ' || substr(md5(d.id::text || v_ref), 1, 8),
         telephone = '',
         updated_at = now()
   where d.client_id = v_client
     and ((v_tel <> '' and d.telephone = v_tel)
          or (v_nom <> '' and lower(btrim(d.fournisseur_nom)) = lower(v_nom)));
  get diagnostics v_grossistes = row_count;

  if v_crm + v_pointages + v_express + v_grossistes = 0 then
    raise exception 'Aucune donnee personnelle trouvee pour cette personne.';
  end if;

  insert into public.demandes_donnees (client_id, reference, type, motif, cible, lignes_affectees, acteur_id)
  values (v_client, v_ref, 'anonymisation', v_motif, 'personne', v_crm + v_pointages + v_express + v_grossistes, v_auth)
  on conflict (client_id, reference) do update set lignes_affectees = excluded.lignes_affectees
  returning id into v_demande;

  -- Trace de l'INTENTION (même garde que 42 : si 40 n'est pas appliquée,
  -- l'anonymisation fonctionne sans échec de compilation).
  if exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
              where n.nspname = 'public' and p.proname = 'patisgest_journaliser') then
    execute $trace$
      select public.patisgest_journaliser($1, $2, $3, $4, $5)
    $trace$ using v_client, 'donnees_personnelles.anonymisation', 'demandes_donnees',
                 v_demande, jsonb_build_object('operation', 'ANONYMIZATION_PERSONNE',
                   'crm', v_crm, 'pointages', v_pointages, 'express', v_express, 'grossistes', v_grossistes);
  end if;

  return jsonb_build_object(
    'demande_id', v_demande,
    'reference', v_ref,
    'lignes_affectees', v_crm + v_pointages + v_express + v_grossistes,
    'crm_clients', v_crm,
    'pointages_avances', v_pointages,
    'pointages_express', v_express,
    'dettes_grossistes', v_grossistes,
    -- jsonb opaques volontairement non réécrits (voir en-tête).
    'reserves', jsonb_build_array('dettes_fournisseurs.data', 'bons_transfert_signes.data')
  );
end;
$fn$;

revoke all on function public.anonymiser_personne(text, text, text, text) from public, anon, authenticated;
grant execute on function public.anonymiser_personne(text, text, text, text) to authenticated;

-- -------------------------------------------------- garde de test « qui mord » (S19-F003)
-- Compteur de PII résiduelle pour une personne donnée : le test d'intégration
-- anonymise puis DOIT obtenir des zéros partout. Réservé au propriétaire.
create or replace function public.patisgest_compter_pii_personne(
  p_nom text,
  p_telephone text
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
  v_nom text := btrim(coalesce(p_nom, ''));
  v_tel text := btrim(coalesce(p_telephone, ''));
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
    raise exception 'Comptage reserve au proprietaire.';
  end if;
  if v_nom = '' and v_tel = '' then
    raise exception 'Fournir un nom ou un telephone.';
  end if;

  return jsonb_build_object(
    'crm_clients', (select count(*) from public.crm_clients c
                     where c.client_id = v_client
                       and ((v_tel <> '' and c.telephone = v_tel)
                            or (v_nom <> '' and lower(btrim(c.nom)) = lower(v_nom)))),
    'pointages_avances', (select count(*) from public.pointages_avances p
                           where p.client_id = v_client and v_nom <> ''
                             and lower(btrim(p.employe_nom)) = lower(v_nom)),
    'pointages_express', (select count(*) from public.pointages_express p
                           where p.client_id = v_client and v_nom <> ''
                             and lower(btrim(p.worker_name)) = lower(v_nom)),
    'dettes_grossistes', (select count(*) from public.dettes_grossistes d
                           where d.client_id = v_client
                             and ((v_tel <> '' and d.telephone = v_tel)
                                  or (v_nom <> '' and lower(btrim(d.fournisseur_nom)) = lower(v_nom))))
  );
end;
$fn$;

revoke all on function public.patisgest_compter_pii_personne(text, text) from public, anon, authenticated;
grant execute on function public.patisgest_compter_pii_personne(text, text) to authenticated;

insert into public.app_schema_version(id,version,applique_le) values(1,87,now())
on conflict(id) do update set version=greatest(public.app_schema_version.version,excluded.version),applique_le=now();

commit;
