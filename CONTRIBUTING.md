# Contribuir e versionar

O diretório do repositório é a pasta que contém este arquivo e package.json. Inicializar/versionar apenas esta pasta, não a pasta outputs nem a pasta do chat: elas contêm arquivos privados e entregas anteriores.

## O que entra no Git

Código de src/lib/routes, páginas e componentes public, fontes CSS styles, schema e migrações database, testes/fixtures fictícias, scripts operacionais, configuração Docker/CI e documentação vigente. package-lock.json é obrigatório. Os bundles workspace.css ficam versionados porque a imagem de execução não instala ferramentas de build; devem corresponder às fontes de styles/bundles.json.

As fontes, ícones, avatares e workers/encoders do gravador são dependências da aplicação, inclusive os arquivos .mem. Não removê-los com base somente em links HTML: alguns recursos são carregados dinamicamente. Os arquivos de fornecedores mantêm seus avisos de licença.

## O que permanece local

- node_modules: restaurado com npm ci.
- .local: configuração/credenciais do Docker, acessos e resultados de testes.
- .env: configuração privada; o template .env.example deve manter credenciais vazias.
- private-exports, dumps, backups, arquivos compactados e relatórios gerados.

Histórico de trabalho, evidências antigas, backups e configuração portátil aposentada foram preservados fora deste diretório. As cópias temporárias de empacotamento foram removidas. O empacotador agora limpa sua própria pasta temporária em finally e grava a entrega fora do repositório.

## Antes de enviar

```powershell
npm ci
npm run check
git status --short
git diff --cached --stat
```

repository:check participa de check e pode ser executado separadamente. Quando há Git, confere arquivos rastreados/candidatos e procura padrões conhecidos de segredos também no índice, mesmo se o arquivo do diretório de trabalho já tiver sido corrigido. Recusa dumps, arquivos privados, links e arquivos grandes. Sem Git inicializado, audita a árvore de fontes, sem criar repositório. Não substitui revisão do diff nem detecta todo formato possível de credencial.

Se um arquivo privado já foi rastreado, adicionar ao .gitignore não basta: retirar do índice com git rm --cached no caminho exato, preservar a cópia local e revisar o histórico. Credenciais expostas exigem rotação; não publicar a ocorrência para tentar corrigi-la depois.

.gitattributes mantém texto consistente e arquivos de lote Windows em CRLF. As migrações SQL aplicadas têm conversão de fim de linha desativada, pois seus bytes/checksums são imutáveis. Nunca editar uma migração aplicada nem executar git add --renormalize sobre ela para alterar seu conteúdo.

## Empacotar

```powershell
.\scripts\package-release.ps1
```

O ZIP e o SHA-256 são escritos em entrega-v2, fora da pasta do projeto. O script exige a auditoria de arquivos, usa lista explícita de fontes, recusa links e não copia estado local, dependências instaladas ou exportações privadas. Para banco e homologação, seguir docs/MIGRACOES.md e docs/ENTREGA-PARA-HOMOLOGACAO.md.
