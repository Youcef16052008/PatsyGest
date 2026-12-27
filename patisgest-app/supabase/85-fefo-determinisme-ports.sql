-- Migration 85 — Determinisme FEFO : tiebreak `l.created_at` (porté de l'audit 83)
--
-- Ajoute le tiebreak `l.created_at asc` au `order by` FEFO de toutes les fonctions
-- actives de `public` (`demarrer_of`, `importer_z`, `transferer_article`,
-- `vendre_panier_complet`, `expedier_transfert_signe`, `receptionner_transfert_signe`,
-- etc.), pour que deux lots partageant même `date_reception` soient consommés dans
-- un ordre stable et rejouable. Additive, idempotente, rejouable.
--
-- NB : le durcissement anti-vol F-002 (`sorties_tiroir_update_owner_only`), l'isolation
-- des sites de transfert F-015 et `security_barrier` sur les vues F-019 sont DÉJÀ en
-- place dans le dépôt (migrations 68 / 69 / 72 / 76) — cette migration porte
-- uniquement le gap réel F-012.

do $blk$
declare
  v_rec record;
  v_def text;
  v_new text;
  v_patched integer := 0;
  v_already integer := 0;
begin
  for v_rec in
    select p.oid, n.nspname, p.proname
      from pg_proc p
      join pg_namespace n on n.oid = p.pronamespace
     where n.nspname = 'public'
       and p.prokind = 'f'
     order by p.proname, p.oid
  loop
    v_def := pg_get_functiondef(v_rec.oid);
    if v_def ~* 'order\s+by\s+l\.congele\s+asc,\s*l\.dlc\s+asc\s+nulls\s+last,\s*l\.date_reception\s+asc,\s*l\.id\s+asc' then
      v_new := regexp_replace(
        v_def,
        'order\s+by\s+l\.congele\s+asc,\s*l\.dlc\s+asc\s+nulls\s+last,\s*l\.date_reception\s+asc,\s*l\.id\s+asc',
        'order by l.congele asc, l.dlc asc nulls last, l.date_reception asc, l.created_at asc, l.id asc',
        'gi'
      );
      execute v_new;
      v_patched := v_patched + 1;
    elsif v_def ~* 'order\s+by\s+l\.congele\s+asc,\s*l\.dlc\s+asc\s+nulls\s+last,\s*l\.date_reception\s+asc,\s*l\.created_at\s+asc,\s*l\.id\s+asc' then
      v_already := v_already + 1;
    end if;
  end loop;

  -- Garde-fou tolérant : on n'impose pas un minimum, car le nombre de fonctions FEFO
  -- actives dépend de la version du dépôt. On journalise seulement.
  raise notice 'Migration 85 (FEFO determinisme) : % fonctions mises a jour, % deja a jour.',
    v_patched, v_already;
end
$blk$;

insert into public.app_schema_version (id, version, applique_le)
values (1, 85, now())
on conflict (id) do update set version = excluded.version, applique_le = excluded.applique_le;
