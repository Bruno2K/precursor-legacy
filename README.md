# Retorna — atendimento e gestão para clínicas

Plataforma de atendimento e gestão do relacionamento com pacientes pelo WhatsApp. A candidata atual roda localmente em Docker e mantém compatibilidade com os dados e contratos do legado. A arquitetura é um monólito modular: um deploy, transações locais e módulos com APIs explícitas.

## Executar localmente

Com Docker Desktop iniciado, executar `INICIAR-DOCKER.cmd` ou:

```powershell
npm run docker:up
```

- Supervisão: http://localhost:8085/supervisor/
- Atendimento: http://127.0.0.1:8085/atendente/
- Contas de teste: `.local/docker-access/ACESSO.md`.
- Parar preservando o banco: `npm run docker:stop`.

Usar origens distintas permite testar os perfis simultaneamente. O ambiente contém fixtures locais, bloqueia upload externo e mantém o envio ao provedor desativado. Não usar `docker compose down -v` para reiniciar: esse comando remove o volume do banco.

O preparo preserva as credenciais existentes. `.local/docker.env` contém a configuração privada do banco; `.local/docker-app.env` recebe apenas a senha de acesso da aplicação e o token de webhook. A senha administrativa do MariaDB não entra nos contêineres de aplicação, setup ou verificação.

## Organização do código

| Caminho | Responsabilidade |
| --- | --- |
| src/modules/identity | Contas, autenticação, sessões, preferências e auditoria |
| src/modules/messaging | Atendimento, fila, transferência, catálogo, mailing, disponibilidade e entrega |
| src/modules/reporting | Projeções, filtros, indicadores e exportação |
| src/modules/data-migration | Modelo de intercâmbio e preparo/verificação do legado em staging |
| src/platform / src/integrations | Primitivas técnicas e adaptadores de fornecedor |
| src/http / src/realtime / src/workers | Adaptadores e coordenação, sem SQL de negócio |
| public/features | Composição e controladores do atendimento e histórico |
| public/ui/shared | Navegação, conta, temas, tabelas e componentes compartilhados |
| styles/operator / styles/supervisor | Fontes CSS dos componentes de workspace |
| database/migrations | Histórico imutável de evolução do banco |

`src/composition.js` compõe os casos de uso. `public/features/attendance/application.js` compõe o atendimento. Os nomes e campos dos contratos antigos permanecem na borda; não se renomeiam IDs persistidos por preferência estética. `lib`, `routes` e `database/tools.js` preservam entradas de compatibilidade.

## Desenvolvimento e qualidade

Node.js 22 ou 24, conforme a matriz de CI. Instalar as dependências com `npm ci`.

```powershell
npm run check
npm run format
npm run styles:build
```

`check` inclui lint do servidor e frontend próprio, formatação, fronteiras/ciclos de módulos, integridade das fontes CSS e testes. `format` também regenera os bundles CSS. Editar os componentes em `styles/`, não os dois arquivos workspace.css gerados; a paleta aprovada está em `public/ui/shared/palette.css`.

Para integração com o MariaDB real, executar em sequência:

```powershell
docker compose --profile verification build verification
npm run test:regression
.\scriptserify-backup-local.ps1
node scripts/check-access.cjs
```

A regressão usa dados fictícios e recusa ambientes fora do Docker local. O ensaio de backup precisa ocorrer sem carga de escrita concorrente: compara a cópia restaurada com a origem. As evidências e o escopo atual estão em [ENGINEERING-REVIEW.md](docs/ENGINEERING-REVIEW.md).

## Banco e legado

`npm run db:setup` exige banco vazio. `npm run db:migrate` aplica apenas migrações pendentes, com journal/checksum/lock; não editar migrações aplicadas. `npm run db:status` e `npm run db:inspect-legacy` são consultas de diagnóstico.

O preparo de staging exige organização, origem e offset explícitos, usa snapshot somente leitura e não escreve nas tabelas operacionais. Não substitui backup nem autoriza a troca do modelo persistido. Procedimento e limites em [LEGACY-STAGING.md](docs/LEGACY-STAGING.md) e [MIGRACOES.md](docs/MIGRACOES.md).

## Publicação

A candidata aguarda homologação do usuário e do ambiente real. `compose.production.example.yml` é separado do Docker de teste e exige banco compatível, configuração própria e proxy HTTPS. A pré-verificação recusa estrutura incompleta, migrações pendentes/divergentes e restrição de login incompatível; não executa migrações automaticamente.

A instalação atual tem um banco/organização por deploy. A evolução para várias organizações na mesma instância exige autorização e isolamento de persistência próprios; uma seção de menu ou um organizationId de staging não oferece esse isolamento. Mensageria continua sendo o primeiro módulo do produto, conforme [SAAS-ARQUITETURA-E-EVOLUCAO.md](docs/SAAS-ARQUITETURA-E-EVOLUCAO.md).

## Documentação vigente

- [Sprints de estabilização, specs e evidências](docs/SPRINTS.md)
- [Arquitetura e contratos internos](docs/ARCHITECTURE.md)
- [Revisão de engenharia e evidências](docs/ENGINEERING-REVIEW.md)
- [Homologação e publicação](docs/ENTREGA-PARA-HOMOLOGACAO.md)
- [API e eventos](docs/API.md)
- [CSS e componentes](docs/STYLES.md)
- [Teste e operação Docker](DOCKER.md)

O histórico de trabalho e as evidências privadas anteriores foram preservados fora da pasta do projeto. O repositório mantém a documentação vigente. Regras para Git, arquivos locais e empacotamento: [CONTRIBUTING.md](CONTRIBUTING.md).

## Canal WhatsApp opcional

A integração Baileys para homologação, conexão por QR e instruções da VM estão em [docs/WHATSAPP-BAILEYS.md](docs/WHATSAPP-BAILEYS.md). Ótima permanece como provedor padrão.
