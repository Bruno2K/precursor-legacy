$ErrorActionPreference = 'Stop'
$projectRoot = Split-Path -Parent $PSScriptRoot
Push-Location -LiteralPath $projectRoot
try {
  docker compose exec -T app node -e "if(process.env.LOCAL_DOCKER!=='true'||process.env.LOCAL_TEST_MODE!=='true'||process.env.ENABLE_PROVIDER_SENDS!=='false')process.exit(1)"
  if ($LASTEXITCODE -ne 0) { throw 'Ensaio permitido somente no Docker local com envios desativados.' }
  $backupFolder = Join-Path $projectRoot '.local/backups'
  New-Item -ItemType Directory -Force -Path $backupFolder | Out-Null
  $recoveryScript = @'
set -eu
[ "$MARIADB_DATABASE" = "larmaria_local" ]
export MYSQL_PWD="$MARIADB_ROOT_PASSWORD"
probe="larmaria_restore_probe_$(date +%s)"
dump="/tmp/$probe.sql"
mariadb-dump --user=root --single-transaction --routines --triggers --events larmaria_local > "$dump"
mariadb --user=root -e "CREATE DATABASE $probe CHARACTER SET utf8mb4"
mariadb --user=root "$probe" < "$dump"
tables=$(mariadb --user=root --batch --skip-column-names -e "SELECT TABLE_NAME FROM information_schema.TABLES WHERE TABLE_SCHEMA='larmaria_local' AND TABLE_TYPE='BASE TABLE' ORDER BY TABLE_NAME")
verified=0
for table in $tables; do
  case "$table" in *[!a-zA-Z0-9_]*) exit 2;; esac
  source_count=$(mariadb --user=root --batch --skip-column-names -e "SELECT COUNT(*) FROM larmaria_local.$table")
  restored_count=$(mariadb --user=root --batch --skip-column-names -e "SELECT COUNT(*) FROM $probe.$table")
  [ "$source_count" = "$restored_count" ] || { echo "COUNT_MISMATCH:$table"; exit 3; }
  source_hash=$(mariadb --user=root --batch --skip-column-names -e "CHECKSUM TABLE larmaria_local.$table" | cut -f2)
  restored_hash=$(mariadb --user=root --batch --skip-column-names -e "CHECKSUM TABLE $probe.$table" | cut -f2)
  [ "$source_hash" = "$restored_hash" ] || { echo "CHECKSUM_MISMATCH:$table"; exit 4; }
  verified=$((verified+1))
done
printf 'VERIFIED_TABLES=%s\nDUMP=%s\n' "$verified" "$dump"
sha256sum "$dump"
# Remove only the scratch database created above. Preserve source and dump.
case "$probe" in larmaria_restore_probe_[0-9]*) mariadb --user=root -e "DROP DATABASE $probe";; *) exit 5;; esac
'@
  $report = $recoveryScript | docker compose exec -T database sh -c 'tr -d "\r" | sh'
  if ($LASTEXITCODE -ne 0) { $report | Write-Output; throw 'Restauração não confirmada; investigar o relatório.' }
  $report | Set-Content -Encoding utf8 -LiteralPath (Join-Path $projectRoot '.local/recovery-check.txt')
  $dumpLine = $report | Where-Object { $_ -match '^DUMP=/tmp/larmaria_restore_probe_[0-9]+\.sql$' } | Select-Object -First 1
  if (-not $dumpLine) { throw 'Caminho de backup inesperado.' }
  $containerDump = $dumpLine.Substring(5)
  $containerId = docker compose ps -q database
  if ($LASTEXITCODE -ne 0 -or -not $containerId) { throw 'Contêiner de banco não identificado.' }
  docker cp "${containerId}:$containerDump" $backupFolder
  if ($LASTEXITCODE -ne 0) { throw 'Cópia local do backup não confirmada.' }
  $report | Where-Object { $_ -match '^VERIFIED_TABLES=' }
  Write-Output 'Restauração e checksum confirmados. Backup privado salvo em .local/backups.'
} finally { Pop-Location }
