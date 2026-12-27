-- Migration 86 — hygiène post-audit (P2-3, P2-4 du backlog de consolidation).
--
-- P2-3 (S08-F011) : `lots.numero` doit toujours être présent — tous les
-- writers SQL (05, 07, 08, 10, 18) fournissent déjà le numéro ; on comble les
-- lignes historiques vides puis on verrouille en NOT NULL, avec un index de
-- recherche par tenant. La numérotation d'origine est conservée quand elle
-- existe : un backfill ne touche que `numero IS NULL` ou vide, dérivé de
-- md5(id) (déterministe, rejouable, aucune collision pratique).
--
-- P2-4 (S15-F005) : `offline_operations` croît sans borne — index
-- (client_id, created_at) pour les lectures de la file + extension de
-- `patisgest_purger_tables_techniques` (déjà appelée par la maintenance)
-- pour purger les opérations de plus de 30 jours.

begin;

-- ------------------------------------------------------------- P2-3 : lots.numero
update public.lots
   set numero = 'RECYCLE-' || lpad(md5(id::text), 12, '0')
 where numero is null or btrim(numero) = '';

alter table public.lots alter column numero set not null;

create index if not exists lots_recherche_numero on public.lots(client_id, numero);

-- --------------------------------------------------- P2-4 : offline_operations
create index if not exists idx_offline_operations_client_created
  on public.offline_operations(client_id, created_at);

create or replace function public.patisgest_purger_tables_techniques()
returns jsonb
language plpgsql
security definer
set search_path = ''
as $fn$
declare
  v_rl int := 0;
  v_ai int := 0;
  v_oo int := 0;
begin
  delete from public.patisgest_rate_limits where window_reset_at < now() - interval '1 hour';
  get diagnostics v_rl = row_count;
  delete from public.assistant_idempotency where expires_at < now();
  get diagnostics v_ai = row_count;
  -- S15-F005 : la file hors-ligne ne grossit plus à l'infini (30 jours).
  delete from public.offline_operations where created_at < now() - interval '30 days';
  get diagnostics v_oo = row_count;
  return jsonb_build_object(
    'rate_limits_deleted', v_rl,
    'assistant_idempotency_deleted', v_ai,
    'offline_operations_deleted', v_oo
  );
end
$fn$;

revoke all on function public.patisgest_purger_tables_techniques() from public, anon, authenticated;
grant execute on function public.patisgest_purger_tables_techniques() to service_role;

insert into public.app_schema_version(id,version,applique_le) values(1,86,now())
on conflict(id) do update set version=greatest(public.app_schema_version.version,excluded.version),applique_le=now();

commit;
