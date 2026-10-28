@echo off
cd /d "%~dp0"
node scripts/prepare-docker.cjs
if errorlevel 1 exit /b 1
docker compose build app
if errorlevel 1 exit /b 1
docker compose up -d --wait
if errorlevel 1 exit /b 1
node scripts/check-access.cjs
if errorlevel 1 exit /b 1
echo Gestao: http://localhost:8085/supervisor/
echo Contas locais: .local\docker-access\ACESSO.md
