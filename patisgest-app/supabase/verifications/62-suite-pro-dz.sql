-- Diagnostic de livraison, LECTURE SEULE, sans identités ni données métier.
-- À exécuter après la migration 62 avec un rôle d'administration.
-- Les routines d'extension sont comptées séparément : elles ne sont pas
-- couvertes par la seule validation des RPC métier de l'application.
with suite_tables as (
  select c.oid,c.relname,c.relrowsecurity
  from pg_class c
  where c.relnamespace='public'::regnamespace and c.relkind='r'
    and c.relname in ('sig_configurations','sig_snapshots','pointages_avances',
      'dettes_fournisseurs','alertes_vitrine','bons_transfert_signes',
      'crm_clients','crm_ventes','offline_operations')
), anon_functions as (
  select p.oid,exists(
    select 1 from pg_depend d where d.classid='pg_proc'::regclass
      and d.objid=p.oid and d.deptype='e'
  ) as is_extension
  from pg_proc p join pg_namespace n on n.oid=p.pronamespace
  where n.nspname='public' and has_function_privilege('anon',p.oid,'execute')
)
select jsonb_build_object(
  'schema_version',(select version from public.app_schema_version where id=1),
  'suite_table_count',(select count(*) from suite_tables),
  'suite_rls_enabled',(select bool_and(relrowsecurity) from suite_tables),
  'suite_anon_tables_readable',(select count(*) from suite_tables where has_table_privilege('anon',oid,'select')),
  'suite_team_tables_writable',(select count(*) from suite_tables where has_table_privilege('authenticated',oid,'insert,update,delete,truncate')),
  'offline_payloads_readable_by_team',has_table_privilege('authenticated','public.offline_operations','select'),
  'tracking_executable_by_anon',has_function_privilege('anon','public.suivi_gateaux_public(text)','execute'),
  'tracking_executable_by_team',has_function_privilege('authenticated','public.suivi_gateaux_public(text)','execute'),
  'tracking_executable_by_server',has_function_privilege('service_role','public.suivi_gateaux_public(text)','execute'),
  'tracking_projection_keys',(
    select array_agg(key order by key) from jsonb_object_keys((
      select public.suivi_gateaux_public(k.code_suivi) from public.cakes k order by k.id limit 1
    )) as key
  ),
  'anon_business_rpcs',(select count(*) from anon_functions where not is_extension),
  'anon_extension_rpcs',(select count(*) from anon_functions where is_extension)
) as qualification;
