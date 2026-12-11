#!/usr/bin/env bash
# MariaDB rehearsal only. All schemas and rows are temporary and synthetic.
set -euo pipefail
umask 077

repo=$(git -C "$(dirname "$0")/.." rev-parse --show-toplevel)
baseline=adfe605e4de88e57e9e22e529d48a57ac4d7c36d
scratch=$(mktemp -d "${TMPDIR:-/tmp}/retorna-prec305.XXXXXX")
container="retorna-prec305-$$"
app_pid=
container_created=
cleanup() {
  if [[ -n "$app_pid" ]]; then
    kill -TERM "$app_pid" 2>/dev/null || true
    wait "$app_pid" 2>/dev/null || true
  fi
  if [[ -n "$container_created" ]]; then docker stop "$container" >/dev/null; fi
  rm -rf -- "$scratch"
}
trap cleanup EXIT
trap 'exit 130' INT TERM

mkdir "$scratch/previous" "$scratch/run"
git -C "$repo" archive "$baseline" | tar -x -C "$scratch/previous"
git -C "$repo" diff --quiet HEAD -- src database
test -d "$repo/node_modules"
printf 'Base %s · candidata %s\n' "$baseline" "$(git -C "$repo" rev-parse HEAD)"
cmp "$scratch/previous/package-lock.json" "$repo/package-lock.json"
ln -s "$repo/node_modules" "$scratch/previous/node_modules"
previous="$scratch/previous"
cd "$scratch/run"

docker run --rm --pull=never -d --name "$container" -e MARIADB_ALLOW_EMPTY_ROOT_PASSWORD=1 \
  -p 127.0.0.1::3306 mariadb:11.8.6 >/dev/null
container_created=1
db_port=$(docker port "$container" 3306/tcp | cut -d: -f2)
for ((attempt=0; attempt<45; attempt++)); do
  if docker exec "$container" mariadb-admin ping --protocol=tcp -h127.0.0.1 --silent >/dev/null 2>&1; then break; fi
  sleep 1
done
docker exec "$container" mariadb-admin ping --protocol=tcp -h127.0.0.1 --silent >/dev/null
sql() { docker exec -i "$container" mariadb -uroot -N -B "$@"; }
sql -e "SELECT CONCAT('MariaDB ', VERSION()); CREATE DATABASE prec305_upgrade; CREATE DATABASE prec305_rollback; CREATE DATABASE prec305_restored;"

http_port=$(node -e '
  const s=require("node:net").createServer();
  s.listen(0,"127.0.0.1",()=>{console.log(s.address().port);s.close()});
')
origin="http://127.0.0.1:$http_port"
run_node() {
  local tree=$1 database=$2 script=$3
  shift 3
  exec env -i PATH="$PATH" NODE_ENV=development HOST=127.0.0.1 PORT="$http_port" \
    DB_HOST=127.0.0.1 DB_PORT="$db_port" DB_DATABASE="$database" DB_USER=root \
    LOCAL_TEST_MODE=true ENABLE_PROVIDER_SENDS=false MESSAGING_PROVIDER=otima \
    COOKIE_SECURE=false ALLOWED_ORIGINS="$origin" node "$tree/$script" "$@"
}
cli() { (run_node "$@"); }

ready() {
  local tree=$1 database=$2
  (run_node "$tree" "$database" src/start.js) >"$scratch/app.log" 2>&1 &
  app_pid=$!
  for ((attempt=0; attempt<45; attempt++)); do
    if curl -fs "$origin/health/ready" >"$scratch/health.json"; then break; fi
    if ! kill -0 "$app_pid" 2>/dev/null; then cat "$scratch/app.log"; return 1; fi
    sleep 0.25
  done
  grep -Fx '{"status":"ready"}' "$scratch/health.json" >/dev/null
  curl -fs "$origin/runtime-config.js" | node -e '
    const raw=require("node:fs").readFileSync(0,"utf8");
    const config=JSON.parse(raw.replace(/^window\.LMRuntime=/,"").replace(/;$/,""));
    if(config.localTestMode!==true || config.providerSendsEnabled!==false) process.exit(1);
  '
}
stop_app() {
  kill -TERM "$app_pid"
  wait "$app_pid"
  app_pid=
}
refuses_schema() {
  local tree=$1 database=$2 status=0
  timeout 20s bash -c '
    exec env -i PATH="$1" HOST=127.0.0.1 PORT="$2" DB_HOST=127.0.0.1 DB_PORT="$3" DB_USER=root \
      DB_DATABASE="$4" LOCAL_TEST_MODE=true ENABLE_PROVIDER_SENDS=false MESSAGING_PROVIDER=otima node "$5/src/start.js"
  ' _ "$PATH" "$http_port" "$db_port" "$database" "$tree" >"$scratch/refusal.log" 2>&1 || status=$?
  test "$status" -eq 1
  grep -Fx '{"event":"schema_preflight_failed"}' "$scratch/refusal.log" >/dev/null
  if curl -fs "$origin/health/ready" >/dev/null; then return 1; fi
}
backup() {
  local database=$1 file=$2
  docker exec "$container" mariadb-dump -uroot --single-transaction --skip-dump-date \
    --no-create-db "$database" >"$file"
  test -s "$file"
  chmod 600 "$file"
}
snapshot() {
  local database=$1 file=$2
  shift 2
  docker exec "$container" mariadb-dump -uroot --single-transaction --no-create-info \
    --compact --skip-triggers --order-by-primary "$database" "$@" >"$file"
}

cli "$previous" prec305_upgrade scripts/database.cjs setup
sql prec305_upgrade <<'SQL'
UPDATE app_agenda_settings SET time_zone='America/Sao_Paulo' WHERE id=1;
INSERT INTO tab_usuarios (id,nome,usuario,senha,perfil) VALUES
  ('190e620e-67ec-4cf0-8298-710b79237c83','Recepção fictícia A','prec305-a',SHA2(UUID(),256),3),
  ('190e620e-67ec-4cf0-8298-710b79237c84','Recepção fictícia B','prec305-b',SHA2(UUID(),256),3),
  ('190e620e-67ec-4cf0-8298-710b79237c85','Supervisão fictícia','prec305-s',SHA2(UUID(),256),2);
SQL
cli "$previous" prec305_upgrade scripts/seed-agenda-homologacao.cjs --confirm AGENDA-SINTETICA \
  --database prec305_upgrade --operator-a prec305-a --operator-b prec305-b --supervisor prec305-s
ready "$previous" prec305_upgrade
stop_app
echo 'PASS versão anterior: readiness e envios desativados com 010.'

sql prec305_upgrade -e 'SELECT filename,checksum,state,started_at,applied_at FROM app_schema_migrations ORDER BY filename' >"$scratch/old-ledger.tsv"
legacy_tables=(tab_atendein tab_logs tab_filain tab_encerrain crm_customers app_patients
  app_patient_contact_links app_attendance_requests app_agenda_bookings app_agenda_blocks)
snapshot prec305_upgrade "$scratch/legacy.sql" "${legacy_tables[@]}"
backup prec305_upgrade "$scratch/before.sql"
refuses_schema "$repo" prec305_upgrade
echo 'PASS candidata recusou 010 antes de abrir HTTP.'
cli "$repo" prec305_upgrade scripts/database.cjs status
cli "$repo" prec305_upgrade scripts/database.cjs migrate
cli "$repo" prec305_upgrade scripts/database.cjs migrate
cli "$repo" prec305_upgrade scripts/database.cjs status >"$scratch/ledger.log"
test "$(grep -c ': applied$' "$scratch/ledger.log")" -eq 14
sql prec305_upgrade -e "SELECT filename,checksum,state,started_at,applied_at FROM app_schema_migrations WHERE filename < '011' ORDER BY filename" >"$scratch/retained-ledger.tsv"
cmp "$scratch/old-ledger.tsv" "$scratch/retained-ledger.tsv"
cat "$scratch/ledger.log"
snapshot prec305_upgrade "$scratch/legacy-after.sql" "${legacy_tables[@]}"
cmp "$scratch/legacy.sql" "$scratch/legacy-after.sql"
test "$(sql prec305_upgrade -e 'SELECT paused FROM app_agenda_reminder_policy WHERE id=1')" = 1
test "$(sql prec305_upgrade -e 'SELECT COUNT(*) FROM app_outbox')" = 0
echo 'PASS 011–014 aplicadas, ledger íntegro, linhas anteriores iguais e piloto pausado sem jobs.'

refuses_schema "$previous" prec305_upgrade
echo 'PASS versão anterior recusou o ledger novo; rollback exige restauração em outra base.'
sql prec305_rollback <"$scratch/before.sql"
snapshot prec305_rollback "$scratch/rollback.sql" "${legacy_tables[@]}"
cmp "$scratch/legacy.sql" "$scratch/rollback.sql"
ready "$previous" prec305_rollback
stop_app
echo 'PASS backup pré-corte restaurado em outra base e versão anterior pronta.'

ready "$repo" prec305_upgrade
sql prec305_upgrade <<'SQL'
INSERT INTO app_agenda_reminder_responses (id,event_key,intent,disposition,code)
  VALUES ('190e620e-67ec-4cf0-8298-710b79237c86',SHA2('prec305 fixture',256),'unknown','review_required','REFERENCE_REQUIRED');
SQL
stop_app
backup prec305_upgrade "$scratch/after.sql"
sql prec305_restored <"$scratch/after.sql"
snapshot prec305_upgrade "$scratch/new-data.sql" app_agenda_reminder_responses app_agenda_reminder_policy app_outbox
snapshot prec305_restored "$scratch/new-restored.sql" app_agenda_reminder_responses app_agenda_reminder_policy app_outbox
cmp "$scratch/new-data.sql" "$scratch/new-restored.sql"
snapshot prec305_restored "$scratch/restored-legacy.sql" "${legacy_tables[@]}"
cmp "$scratch/legacy.sql" "$scratch/restored-legacy.sql"
for pass in 1 2; do
  ready "$repo" prec305_restored
  test "$(sql prec305_restored -e 'SELECT paused FROM app_agenda_reminder_policy WHERE id=1')" = 1
  test "$(sql prec305_restored -e 'SELECT COUNT(*) FROM app_outbox')" = 0
  test "$(sql prec305_restored -e 'SELECT COUNT(*) FROM app_agenda_reminder_responses')" = 1
  stop_app
done
echo 'PASS backup pós-corte restaurado isoladamente; dois boots prontos, piloto pausado, exceção preservada e outbox vazia.'
