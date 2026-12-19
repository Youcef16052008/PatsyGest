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
# Limiter ce dump brut aux schémas public et auth comparés ci-dessous. Les
# schémas de services gérés (realtime, graphql_public, storage…) sont fournis
# par la pile neuve dans la répétition CLI distincte, sans les croire restaurés
# par cette archive. Conserver les ACL applicatives et Auth.
# supabase_admin est requis par certains paramètres de fonctions Supabase.
# L'image officielle le réserve à SCRAM sur le socket et l'accepte sur le
# loopback TCP du conteneur jetable ; le garde DB_URL exclut tout hébergement.
# Les propriétaires ne sont pas restaurés : même une réussite ne suffirait pas
# à certifier l'équivalence de tous les droits ou la restauration hébergée.
docker exec "$container" pg_dump -U postgres -d postgres --schema=public --schema=auth --format=custom --no-owner > "$archive"
test -s "$archive"
# template0 contient déjà le schéma public vide : --clean le remplace dans la
# base jetable. Les triggers metier/Auth ne doivent pas rejouer l'onboarding
# pendant la copie des utilisateurs et des données déjà provisionnées.
docker exec -i "$container" pg_restore -h 127.0.0.1 -U supabase_admin -d patsy_restore_trial --no-owner --clean --if-exists --disable-triggers --exit-on-error --single-transaction < "$archive"
node tests/integration/verifier-restauration.mjs
