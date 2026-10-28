# Revisão de engenharia — 27/10/2026

## Resultado e escopo

A revisão planejada para a candidata local está concluída, com validação de código, contratos, banco, frontend e Docker. A aplicação usa um monólito modular; não se introduziram microserviços, ORM, framework de frontend novo ou classes artificiais. A refatoração preserva os dados e os contratos existentes. O mapa vigente está em ARCHITECTURE.md.

Não houve push, publicação, conexão ao banco produtivo ou envio ao provedor. As evidências usam a base local sanitizada e dados fictícios. A revisão não certifica segurança integral, acessibilidade integral, escala de produção ou contratos de fornecedor ainda não homologados.

## Correções e estrutura

| Problema | Resultado |
| --- | --- |
| API/regras/SQL concentrados e dependências implícitas | Módulos identity, messaging e reporting com APIs próprias; composição explícita; HTTP/Socket.IO/workers sem SQL de negócio |
| database/tools.js e implementações abandonadas | Fachada de 32 linhas, antes 925; implementações nos responsáveis e código morto retirado |
| Bootstrap com efeitos de importação | createRuntime não abre listener/pool ao importar; start/stop idempotentes, diretório de exportação injetável e inicializado no start, sem configuração global morta |
| Alteração de conta e revogação separadas | Mesma transação, desconexão após commit e revalidação da conta durante criação da sessão |
| Login concorrente/duplicado e rate limit compartilhado | Restrição única de login, conflito explícito e limites por IP/usuário com teto por IP |
| Históricos com listas concatenadas/datas permissivas | Parâmetros SQL e validação real de calendário |
| Envio de mídia misturado ao transporte | Caso de uso transacional, payload de provedor próprio, MIME normalizado, ACK e deduplicação com metadados |
| Scripts/componentes com conexões e estado globais | Transporte por página; controladores e renderizadores compartilhados; composição do atendimento com estado privado/dependências explícitas |
| Sucesso antecipado e troca de conversa durante envio | Encerramento confirmado pelo servidor; texto confirmado na conversa original; repetição preserva chave/rascunho; descarte de esperas/listeners |
| Opções de transferência obsoletas e HTML executável no mailing | Presença reconstruída por snapshot e botões delegados com dados escapados |
| CSS sem fonte de componentes/paleta única | Vinte fontes por componente, bundles determinísticos, aliases de paleta e gate de integridade/sintaxe/redundâncias |
| Scripts inline sem bloqueio efetivo | CSP bloqueante e testes de header/ausência de handlers inline nas páginas próprias |
| Segredo administrativo do banco no ambiente de aplicação local | docker-app.env mínimo, separado de docker.env; credenciais existentes preservadas |
| Pré-publicação reconhecia esquema incompleto | Confere todas as migrações e checksums, tabelas InnoDB, colunas requeridas e índice único de login, sem DDL |
| Inventário de legado sem modelo de intercâmbio | Staging canônico v1, com organização/origem/fuso, precisão de IDs, vínculos, diagnóstico e verificação por contagens/checksums |

A execução adicional no Linux identificou testes dependentes de configuração externa e de uma pasta fixa. Foram isolados os ambientes de origem dos testes e a pasta temporária de exportação. O runtime prepara/valida a pasta apenas no start; a imagem cria seu ponto de volume com proprietário node e modo 0700, sem executar a aplicação como root.

Os nomes de eventos e campos persistidos foram mantidos na borda. Funções e fábricas têm responsabilidades explícitas; classes ou renomeações extensas sem benefício não foram introduzidas. Bibliotecas de fornecedores permanecem preservadas. As fachadas lib/routes são compatibilidade, não o local para novas regras.

## CSS e frontend

A paleta aprovada não foi redesenhada. Os workspaces públicos são gerados a partir de styles/operator e styles/supervisor na ordem de styles/bundles.json. A paleta fica em public/ui/shared/palette.css. Nove declarações comprovadamente substituídas foram retiradas de dialogs.css; as camadas necessárias aos widgets continuam explícitas. A validação não se apresenta como detecção completa de estilos sem uso.

Todos os componentes próprios em public/ui e public/features participam das regras de escopo, imutabilidade e código sem uso. Os cinco adaptadores whats-* foram substituídos, os bridges de renderização foram removidos e o plugin inputEmoji sem chamadas foi eliminado. As APIs LM são pontos de integração de componentes; não significam conversão integral para módulos ES.

Na inspeção de navegador: as oito páginas do supervisor carregaram nos dois temas, sem vazamento horizontal no viewport testado. Foram conferidos seleção/envio local no atendimento, modal de anexos, filtros/consulta de relatório, histórico, prévia de modelo existente e ausência/horários. Não foram observados avisos/erros de console nesses fluxos. Isso complementa os testes, sem substituir o aceite no equipamento da operação.

## Banco e legado

As migrações 001–004 já aplicadas continuam imutáveis. Esta continuação não modifica o schema operacional. A pré-publicação é somente leitura e não aplica migrações/seed. O ensaio de backup restaurou 35 tabelas e conferiu contagens/checksums.

O módulo data-migration exporta o núcleo explicitamente suportado para NDJSON e manifesto. Preserva origem/contexto/IDs/fuso, exclui senhas/sessões e não escreve nos registros operacionais. O modelo é reconstruído pelo verificador; ambiguidades, órfãos, datas inválidas e duplicidades ficam visíveis, sem fusões ou descarte automáticos. A disponibilidade de arquivos externos não é presumida. Cobertura e limitações em LEGACY-STAGING.md.

O ensaio MariaDB utiliza tabelas temporárias por conexão. A exportação adicional da base sanitizada resultou em 29 registros, zero erros e 12 avisos de referências de bot ausentes. Não é análise nem migração da base produtiva. readyForCutover permanece false: o formato de intercâmbio não autoriza uma troca de schema.

## Evidências reproduzíveis

| Verificação | Resultado | Relatório privado |
| --- | --- | --- |
| npm run check no Windows e Linux | 249 testes aprovados em cada ambiente; lint/formatação/arquitetura/CSS aprovados | .local/final-engineering-check.txt e .local/final-linux-check.txt |
| Volume Docker de exportação | Escrita como UID 1000 com raiz somente leitura, sem executar como root | .local/final-export-volume.txt |
| Fronteiras do servidor | 73 arquivos, 160 dependências; sem ciclos/imports proibidos | incluído no check |
| Regressão Docker/MariaDB | Roteiros transacionais e de staging aprovados; 180 leituras sem erro | .local/final-engineering-integration.txt |
| Backup/restauração | 35 tabelas com contagens/checksums conferidos | .local/final-engineering-backup.txt |
| Auditoria de dependências | Zero vulnerabilidades conhecidas na consulta ao registro | .local/final-dependency-audit.json |
| Equivalência CSS | 28 folhas próprias sem diferença estrutural após resolver a mesma paleta/normalizar redundâncias | .local/css-equivalence-report.json |

O primeiro ensaio de backup coincidiu com escritas da própria regressão e foi invalidado por divergência de contagem. Foi repetido em sequência e aprovado. A comparação de origem/restauração exige ausência de carga concorrente; não se trata a tentativa inicial como sucesso.

Os relatórios anteriores e os backups foram preservados em arquivo local fora da pasta versionável; os caminhos da tabela identificam os nomes usados na revisão. Resultados de execuções novas voltam a .local, sempre ignorada. Staging e acessos privados não entram no pacote. Capturas ficam em outputs/revisao-ux/2026-10-27, fora desta pasta de projeto. O pacote inclui fontes CSS, scripts de inicialização, documentação vigente, manifesto de arquivos e SHA-256.

## Após esta revisão

Restam aceite local e preparação/homologação do ambiente de publicação: domínio/TLS, credenciais, cópia real do banco, reconciliação, contrato broker/CDN e microfone/anexos no equipamento de uso. Não se publica nem se habilita envio externo implicitamente.

A expansão de produto — múltiplas organizações na mesma instância, novos canais, pagamentos/CRM/frete e troca para schema canônico — tem contratos e sequência documentados no roteiro SaaS. Exige implementação e validação próprias; a base atual continua com um banco/deploy por organização. Essas funcionalidades não são declaradas prontas pela organização do menu ou pelo staging.
