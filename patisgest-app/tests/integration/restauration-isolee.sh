#!/usr/bin/env bash
# Répétition strictement locale et jetable. Ne lit aucun secret de production.
set -euo pipefail
: "${DB_URL:?DB_URL de la pile Supabase CLI jetable requis}"
: "${RUNNER_TEMP:?répertoire temporaire du runner requis}"
[ "${PATSYGEST_DISPOSABLE:-}" = yes ] || { echo 'Pile jetable obligatoire' >&2; exit 1; }
node -e 'const u=new URL(process.env.DB_URL);if(!["127.0.0.1","localhost","::1"].includes(u.hostname)||u.port!=="54322"||u.pathname!=="/postgres")throw Error("DB_URL non locale ou inattendue")'
# On ne détruit que la base nommée ci-dessous dans le conteneur CLI exact.
container=supabase_db_patsygest-isole
docker inspect "$container" >/dev/null
# Diagnostic de droits sans informations de connexion ni données client.
docker exec "$container" psql -U postgres -d postgres -c "select rolname, rolsuper, rolcreaterole, rolcreatedb from pg_roles where rolname in ('postgres','supabase_admin') order by rolname"
archive="$RUNNER_TEMP/patsygest-restore-trial.pgc"
umask 077
created=false
cleanup() {
  rm -f "$archive"
  if [ "$created" = true ]; then
    docker exec "$container" dropdb -U postgres --if-exists --force patsy_restore_trial >/dev/null 2>&1 || true
  fi
}
trap cleanup EXIT
# Refuser une base préexistante au lieu de l'écraser.
exists=$(docker exec "$container" psql -U postgres -d postgres -Atc "select count(*) from pg_database where datname='patsy_restore_trial'")
[ "$exists" = 0 ] || { echo 'Base de répétition déjà présente : arrêt' >&2; exit 1; }
docker exec "$container" createdb -U postgres -T template0 patsy_restore_trial
created=true
# template0 contient le schéma public vide. Le retirer de cette base neuve
# évite le conflit CREATE SCHEMA sans générer de DROP POLICY prématuré.
docker exec "$container" psql -U postgres -d patsy_restore_trial -v ON_ERROR_STOP=1 -c 'DROP SCHEMA public CASCADE' >/dev/null
# Limiter ce dump brut aux schémas public et auth comparés ci-dessous. Les
# schémas de services gérés (realtime, graphql_public, storage…) sont fournis
# par la pile neuve dans la répétition CLI distincte, sans les croire restaurés
# par cette archive. Conserver les ACL applicatives et Auth.
# La connexion technique supabase_admin autorise session_replication_role sur
# le loopback du conteneur ; --role=postgres restaure ensuite les objets et les
# grantors ACL sous le même rôle que la source, sans masquer leurs différences.
# Le garde DB_URL exclut tout hébergement. Les propriétaires de l'archive ne
# sont pas restaurés : cela ne certifie ni tous les droits ni un hébergement.
docker exec "$container" pg_dump -U postgres -d postgres --schema=public --schema=auth --format=custom --no-owner > "$archive"
test -s "$archive"
# replica évite de rejouer les triggers métier pendant la copie ; SET ROLE
# postgres préserve les grantors au lieu de les réécrire en admin.
docker exec -i -e PGOPTIONS='-c session_replication_role=replica' "$container" pg_restore -h 127.0.0.1 -U supabase_admin --role=postgres -d patsy_restore_trial --no-owner --exit-on-error --single-transaction < "$archive"
node tests/integration/verifier-restauration.mjs
