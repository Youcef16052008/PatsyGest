-- =====================================================================
-- Rejeu atomique de la chaîne 01→67 sur un projet Supabase **pilote**.
--
-- Ce script n'est PAS une migration applicative : il reconstruit le schéma
-- complet d'un projet jetable en rejouant `audit/sql/chunks/part-01..12.sql`
-- depuis GitHub. La procédure reprend celle réellement exécutée le 2026-11-23
-- sur le pilote (voir `audit/RAPPORT-VAGUE6-PRODUCTION.md`, section 4), avec
-- deux différences volontaires :
--   * la révision Git est un paramètre explicite, jamais `main` ;
--   * l'empreinte MD5 de la chaîne assemblée est vérifiée avant le `drop`,
--     et tout écart lève une exception sans rien détruire.
--
-- Prérequis : extensions `http` et `pgcrypto` dans le schéma `extensions`.
-- Portée : schéma `public` uniquement. Ne jamais exécuter sur la production.
--
-- Appel :
--   select public._rejouer_chaine_pilote('fc0efb7', '631b5f9c3d0b0d41070933d65fa8c54f');
-- =====================================================================

create or replace function public._rejouer_chaine_pilote(
  p_ref text,
  p_md5_attendu text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $fn$
declare
  i int;
  v_contenu text;
  v_chaine text := '';
  v_md5 text;
  v_version int;
  v_tables int;
  v_fonctions int;
  -- Le rejeu efface `public` : on garde de côté les utilitaires Supabase qui
  -- n'y sont pas créés par la chaîne mais qu'elle *utilise* (RLS automatique).
  v_bootstrap text;
begin
  if p_ref is null or p_ref !~ '^[0-9a-f]{7,40}$' then
    raise exception 'Révision Git invalide : attendu un SHA, jamais une branche.';
  end if;
  if p_md5_attendu is null or p_md5_attendu !~ '^[0-9a-f]{32}$' then
    raise exception 'Empreinte MD5 invalide.';
  end if;

  -- Supabase installe `public.rls_auto_enable()` et un event trigger `ensure_rls`
  -- qui l'appelle : le `drop schema public cascade` les emporte. La chaîne 01→67
  -- révoque les droits de cette fonction (01-socle) mais ne la crée pas : sans
  -- restauration, le rejeu échoue en 42883.
  select pg_get_functiondef(p.oid)
    into v_bootstrap
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
   where n.nspname = 'public' and p.proname = 'rls_auto_enable'
   limit 1;

  for i in 1..12 loop
    select content into v_contenu
      from extensions.http_get(
        format('https://raw.githubusercontent.com/Youcef16052008/PatsyGest/%s/audit/sql/chunks/part-%s.sql',
               p_ref, lpad(i::text, 2, '0')));
    if v_contenu is null or length(v_contenu) = 0 then
      raise exception 'Fragment % introuvable pour la révision %.', i, p_ref;
    end if;
    v_chaine := v_chaine || v_contenu;
  end loop;

  -- md5(text) : la base est en UTF-8, donc identique au MD5 des octets du fichier.
  -- (`text::bytea` échoue : PostgreSQL y applique la syntaxe d'entrée bytea.)
  v_md5 := md5(v_chaine);
  if v_md5 <> p_md5_attendu then
    raise exception 'Empreinte divergente : attendu %, obtenu % (révision %). Aucun changement effectué.',
      p_md5_attendu, v_md5, p_ref;
  end if;

  -- Le rejeu assemble ~705 Ko : sans borne, il bloquerait le pooler.
  perform set_config('lock_timeout', '120s', true);
  perform set_config('statement_timeout', '300s', true);

  drop schema public cascade;
  create schema public;
  grant usage on schema public to public;
  grant create on schema public to postgres, anon, authenticated, service_role;
  alter default privileges in schema public grant all on tables to postgres, anon, authenticated, service_role;
  alter default privileges in schema public grant all on functions to postgres, anon, authenticated, service_role;
  alter default privileges in schema public grant all on sequences to postgres, anon, authenticated, service_role;

  -- `execute` hérite du `search_path = ''` de cette fonction : les `create table`
  -- non qualifiés de la chaîne échoueraient en 3F000 (« no schema has been
  -- selected to create in »). On rétablit un search_path local le temps du rejeu.
  perform set_config('search_path', 'public, extensions', true);

  -- `01-socle` révoque explicitement `public.rls_auto_enable()` (utilitaire de
  -- DDL Supabase) : garde de sécurité légitime en production, mais fatale ici
  -- puisque le `drop schema public cascade` vient de supprimer la fonction et
  -- que la chaîne ne la recrée pas. On neutralise *cette seule ligne*, dans cet
  -- assemblage de rejeu uniquement : `audit/sql/chain-01-58.sql` reste intact.
  v_chaine := replace(
    v_chaine,
    'revoke all on function public.rls_auto_enable() from public, anon, authenticated;',
    '-- rejeu pilote : garde rls_auto_enable neutralisée (fonction supprimée par le drop)'
  );
  execute v_chaine;

  -- La fonction restaurée doit rester conforme au garde de la chaîne :
  -- exécutable par le propriétaire uniquement, jamais par anon/authenticated.
  if v_bootstrap is not null then
    execute v_bootstrap;
    revoke all on function public.rls_auto_enable() from public, anon, authenticated;
  end if;

  select coalesce(max(version), 0) into v_version from public.app_schema_version;
  select count(*) into v_tables from information_schema.tables where table_schema = 'public';
  select count(*) into v_fonctions
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public';

  return jsonb_build_object(
    'ok', true,
    'ref', p_ref,
    'md5', v_md5,
    'version', v_version,
    'tables', v_tables,
    'fonctions', v_fonctions,
    'bootstrap', v_bootstrap is not null
  );
end
$fn$;

revoke all on function public._rejouer_chaine_pilote(text, text) from public, anon, authenticated;
