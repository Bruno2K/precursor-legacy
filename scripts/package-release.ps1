$ErrorActionPreference = 'Stop'
$projectRoot = Split-Path -Parent $PSScriptRoot
$auditOutput = & node (Join-Path $PSScriptRoot 'check-repository.cjs')
if ($LASTEXITCODE -ne 0) { $auditOutput | Write-Output; throw 'Auditoria de arquivos versionáveis reprovada.' }
$stamp = Get-Date -Format 'yyyyMMdd-HHmmss-fff'
$localRoot = [IO.Path]::GetFullPath((Join-Path $projectRoot '.local'))
$stage = [IO.Path]::GetFullPath((Join-Path $localRoot "release-stage-$stamp"))
if (-not $stage.StartsWith($localRoot + [IO.Path]::DirectorySeparatorChar,[StringComparison]::OrdinalIgnoreCase)) { throw 'Pasta temporária inválida.' }
$destination = Join-Path (Split-Path -Parent $projectRoot) 'entrega-v2'
New-Item -ItemType Directory -Path $stage | Out-Null
New-Item -ItemType Directory -Force -Path $destination | Out-Null
$archivePath = Join-Path $destination "larmaria-candidata-$stamp.zip"
$partialArchive = $archivePath + '.partial'
try {
  $folders = @('src','lib','routes','styles','database','public','scripts','test','docs','docker','.github')
  $files = @('package.json','package-lock.json','appMaria.js','Dockerfile','compose.yml','compose.production.example.yml','compose.baileys.example.yml','.env.example','.gitignore','.gitattributes','.dockerignore','.prettierignore','.prettierrc.json','eslint.config.cjs','README.md','CONTRIBUTING.md','DOCKER.md','INICIAR-DOCKER.cmd')
  foreach ($name in $folders + $files) {
    $source = Join-Path $projectRoot $name
    if (-not (Test-Path -LiteralPath $source)) { throw "Arquivo de entrega ausente: $name" }
    $item = Get-Item -LiteralPath $source -Force
    if ($item.Attributes -band [IO.FileAttributes]::ReparsePoint) { throw "Link não permitido no pacote: $name" }
    if ($item.PSIsContainer -and @(Get-ChildItem -LiteralPath $source -Recurse -Force -Attributes ReparsePoint).Count) { throw "Link interno não permitido: $name" }
    Copy-Item -LiteralPath $source -Destination (Join-Path $stage $name) -Recurse -Force
  }
  $entries = @(Get-ChildItem -LiteralPath $stage -File -Recurse -Force | Sort-Object FullName)
  $manifest = foreach ($entry in $entries) {
    @{ path = [IO.Path]::GetRelativePath($stage,$entry.FullName).Replace([char]92,[char]47); sha256 = (Get-FileHash -LiteralPath $entry.FullName -Algorithm SHA256).Hash.ToLowerInvariant() }
  }
  @{ created_at = [DateTime]::UtcNow.ToString('o'); files = @($manifest) } | ConvertTo-Json -Depth 5 | Set-Content -LiteralPath (Join-Path $stage 'release-manifest.json') -Encoding utf8
  Add-Type -AssemblyName System.IO.Compression.FileSystem
  [IO.Compression.ZipFile]::CreateFromDirectory($stage,$partialArchive)
  $archive = [IO.Compression.ZipFile]::OpenRead($partialArchive)
  try {
    foreach ($entry in $archive.Entries) {
      $segments = $entry.FullName.Replace([char]92,[char]47).Split('/')
      if ($segments | Where-Object { $_ -in @('.env','.local','.git','node_modules','private-exports') -or $_ -like '*.sql.gz' }) { throw 'Conteúdo privado detectado no pacote.' }
    }
  } finally { $archive.Dispose() }
  Move-Item -LiteralPath $partialArchive -Destination $archivePath
  $hash = (Get-FileHash -LiteralPath $archivePath -Algorithm SHA256).Hash.ToLowerInvariant()
  "$hash  $([IO.Path]::GetFileName($archivePath))" | Set-Content -LiteralPath ($archivePath + '.sha256') -Encoding ascii
  Write-Output $archivePath
  Write-Output "Arquivos de código: $($entries.Count). Dados privados excluídos; pasta temporária removida ao terminar."
} finally {
  # Only the exact scratch path created by this invocation can be removed.
  $resolvedStage = [IO.Path]::GetFullPath($stage)
  if (-not $resolvedStage.StartsWith($localRoot + [IO.Path]::DirectorySeparatorChar,[StringComparison]::OrdinalIgnoreCase) -or (Split-Path -Leaf $resolvedStage) -notmatch '^release-stage-[0-9]{8}-[0-9]{6}-[0-9]{3}$') { throw 'Limpeza temporária recusada.' }
  if (Test-Path -LiteralPath $resolvedStage) { Remove-Item -LiteralPath $resolvedStage -Recurse -Force }
  if (Test-Path -LiteralPath $partialArchive) { Remove-Item -LiteralPath $partialArchive -Force }
}
