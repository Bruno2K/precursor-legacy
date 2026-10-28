# Monólito modular — estrutura e contratos

A aplicação usa um processo Node.js, Express, Socket.IO e MariaDB. A unidade de implantação continua sendo o monólito. A separação existe no código e nos contratos dos módulos; não foram introduzidos microserviços, um barramento externo, um contêiner de DI ou um ORM.

## Composição e ciclo de vida

`appMaria.js` preserva o comando de inicialização. Ao ser importado, oferece `createRuntime`, sem abrir listener ou importar um pool global. `src/start.js` carrega e valida a configuração antes de criar os pools, compõe o runtime e trata sinais/falhas fatais. `src/runtime.js` recebe banco, configuração e encerramento do banco; cria HTTP/Socket.IO, monta os adaptadores e coordena o worker. Start e stop são idempotentes. O diretório de exportação é uma dependência explícita; a criação e a verificação de escrita ocorrem em start, antes de aceitar tráfego. A fábrica não cria diretórios nem grava configuração global de exportação.

`src/composition.js` é o ponto explícito de montagem dos casos de uso. Os adaptadores recebem essas APIs; não criam repositórios ou conexões próprios. A configuração de canal é compartilhada por referência, para a atualização autorizada do número não criar uma cópia desatualizada em cada módulo.

## Módulos e propriedade

| Módulo | Responsabilidades | Persistência principal |
| --- | --- | --- |
| `src/modules/identity` | autenticação, sessões, gestão de contas, perfil visual, auditoria e desbloqueio | tab_usuarios, app_sessions, tab_logins, tab_timeout, tab_gestao_usuarios |
| `src/modules/messaging` | fila, atendimento, transferência, encerramento, histórico, catálogo, mailing, respostas rápidas, disponibilidade, inbox/outbox | tab_filain, tab_atendein, tab_encerrain, tab_logs, tab_ativo, tab_templates, tab_statusen, tab_treinamento, app_quick_replies, app_inbox, app_outbox, app_receipts |
| `src/modules/data-migration` | preparo canônico, staging somente leitura e verificação do legado; não integra a API operacional | arquivos privados NDJSON/manifesto, sem escrita no banco operacional |
| `src/modules/reporting` | filtros, projeções de leitura, indicadores, exportação e geração de XLSX | leitura das tabelas operacionais e auditoria; arquivos privados de exportação |

Cada módulo expõe seu `index.js`. Código externo ao módulo importa essa API, não seus repositórios ou políticas internas. Dentro do mesmo módulo, as funcionalidades podem se compor diretamente. Relatórios são projeções de leitura sobre o modelo legado compartilhado; não mantêm uma segunda fonte de verdade.

O schema legado ainda cruza conceitos: atendimento precisa consultar capacidade e disponibilidade de pessoas. Essa dependência de dados é explícita; a checagem de imports não significa isolamento físico por schema. Não existe multi-tenancy implementado.

## Camadas externas

- `src/platform`: transações, queries, erros, validação de datas, primitivas de segurança e cliente HTTP. Não importa módulos da aplicação.
- `src/integrations`: formato do fornecedor Ótima e resolução do canal externo. Não importa casos de uso; recebe a porta de enfileiramento na composição.
- `src/http`: cookies, autenticação HTTP, webhooks, disponibilidade, exportações, estáticos e erros. Não contém SQL.
- `src/realtime`: autorização, validação de entrada, tradução dos eventos e notificações ao cliente. Não contém SQL. Não é a única barreira para operações privilegiadas: os casos de uso de contas, mídia e ações de supervisão também verificam permissões.
- `src/workers`: agendamento e coordenação do processamento; não conhece o SQL das regras de ausência ou de atendimento.

`lib`, `routes` e `src/services` preservam entradas de compatibilidade de scripts e integrações locais. As implementações estão nos módulos e na plataforma. Código novo em `src` não pode voltar a importar `lib`. `database/tools.js` é uma fachada reduzida para scripts antigos, sem as rotinas históricas abandonadas. Não recebe funcionalidades novas.

## Invariantes de escrita

- Retirada da fila, transferência e encerramento mantêm bloqueios/transações já utilizados pela operação.
- Mídia grava intenção de saída e histórico na mesma conexão/transação. Um erro no histórico desfaz a intenção. Repetir o mesmo comando não duplica mensagem; reutilizá-lo com outro conteúdo gera conflito.
- Alterar senha, perfil ou desativar uma conta revoga suas sessões na mesma transação da alteração. As conexões são desconectadas somente depois do commit.
- Login aplica teto separado por IP e por par IP/usuário. O contador da conta é limpo depois de autenticação confirmada; o teto global por IP permanece. Sucessos anteriores deixam de consumir indefinidamente o orçamento de falhas daquela conta.
- A criação da sessão revalida a conta sob bloqueio após a verificação da senha. Alterar a senha ou desativar a conta durante um login impede que uma sessão baseada no estado antigo sobreviva à revogação.
- Respostas automáticas recebem a porta de outbox; não importam o módulo de entrega de volta, evitando dependência circular.
- Não há envio ao provedor dentro de transações de atendimento. A saída é persistida primeiro e o worker respeita `ENABLE_PROVIDER_SENDS`.

O banco legado mantém fila, ativo e encerrado em tabelas separadas. Não se criou uma entidade artificial única por simples renomeação. Uma migração para um agregado único exigirá mapeamento dos estados, relatórios e identificadores legados.

## Contratos e nomenclatura

URLs, nomes de eventos e campos do contrato legado continuam compatíveis. `sessionid`, `mobile`, `fkto`, `codigoDoador` e códigos de perfil não foram renomeados no banco ou no wire por preferência estética. Na implementação nova, variáveis e funções usam lowerCamelCase com nomes por responsabilidade. Constantes são imutáveis quando possível. Classes não são obrigatórias: fábricas são usadas para estado/dependências e funções puras para políticas/validações. Não criar classes, heranças ou repositórios genéricos sem necessidade.

Validação na borda protege o protocolo; validação no caso de uso protege suas invariantes. Erros de domínio usam códigos estáveis e mensagens seguras. Não registrar credenciais, corpos de mensagens ou dados de contato para depuração. Consultas usam parâmetros, incluindo listas de sessões obtidas do legado. Datas passam por validação real de calendário, sem aceitar o rollover permissivo de Date.parse.

## Frontend

`public/ui/shared/transport.js` fornece uma conexão Socket.IO por página, compartilhada por indicadores, listas e controladores. Cada página continua tendo sua própria conexão. `header`, `sidebar`, `theme`, `dialogs`, `tables`, validação e renderização de conversa são componentes compartilhados entre os perfis.

`public/ui/supervisor/team-controller.js` controla o estado dos formulários de equipe; `team.js` recebe callbacks de ações. `live-conversations.js` substitui a carteira antiga, com ações delegadas, renderização segura, espera de ACK e estado local à função. `history.js` oferece `LMHistory.render`; não depende dos antigos renderizadores da pasta assets. Treze scripts próprios antigos/duplicados de supervisão foram retirados. O plugin inputEmoji, sem chamadas no sistema, também foi removido das páginas e do diretório público.

`public/features/attendance/media-upload.js` recebe socket, destinatário, URLs e callback de confirmação. Mantém destinatário, chave e arquivo da tentativa; cliques concorrentes compartilham o mesmo comando. Erros de upload/ACK não criam um balão de sucesso. Uma falha de renderização depois do commit não transforma a mensagem em falha de envio. O ambiente local continua bloqueando upload externo.

O atendimento tem um único ponto de composição em `public/features/attendance/application.js`. O estado `{selectedMobile, canSwitchConversation}` pertence à instância da página e é passado às fábricas; não é publicado em window. Os namespaces LM expõem apenas APIs de módulos, não funções soltas de mensagens, socket ou contato selecionado.

| Arquivo | Responsabilidade |
| --- | --- |
| application.js | Compor transporte, estado, componentes e controladores; inicialização idempotente |
| commands.js | Seleção de conversa, solicitação de contato, upload e feedback, com portas explícitas |
| actions.js | Eventos de formulário/compositor; snapshot do destinatário, ACK e descarte de listeners/esperas |
| events.js | Adaptar eventos Socket.IO para a tela; sincronização, presença e ciclo do polling |
| conversation-view.js | Renderizar carteira e histórico sem alterar o payload recebido |
| dates.js | Formatar datas no fuso do navegador, separando dia/mês/ano corretamente |
| recording.js | Ligar o gravador ao upload e ao bloqueio de troca de conversa |
| modal-actions.js | Abrir caminho para fechamento dos diálogos por bindings descartáveis |
| workspace.js | Estado visual e navegação; recebe callback explícito de seleção |
| messages.js / contact-cards.js | Renderizadores com APIs próprias, sem bridges de funções globais |

A consulta de encerrados compõe o mesmo renderizador de histórico e os controles visuais necessários. O simulador local também usa a API dos renderizadores. Os cinco scripts whats-* e o manifesto temporário de globals foram removidos. As fábricas não registram eventos durante a carga do arquivo; a composição executa mount/create. Actions e events devolvem funções de descarte; polling pausa em pagehide e retoma em pageshow. O ACK de texto mantém a conversa de origem mesmo se a seleção mudar. Encerramento só exibe sucesso depois do evento confirmado pelo servidor. A lista de transferência é reconstruída a partir da presença atual.

Bibliotecas de terceiros permanecem fora da refatoração automática. A camada visual ainda contém componentes com inicialização própria e namespaces de integração: a separação explícita do núcleo de atendimento não significa que toda a interface foi convertida para módulos ES. Os workspaces CSS são gerados a partir de vinte fontes por componente em styles/, com ordem explícita, paleta central e gate de sincronização/sintaxe/redundâncias. A equivalência estrutural das 28 folhas próprias foi conferida preservando os valores aprovados. O bridge visual dos fornecedores permanece delimitado; ver STYLES.md.

## Banco e migrações

O preparo do legado em src/modules/data-migration exige contexto de organização/origem/fuso e usa snapshot somente leitura. Exporta um contrato de intercâmbio, sem copiar credenciais ou autorizar cutover; detalhes e cobertura em LEGACY-STAGING.md.

Migrações aplicadas são imutáveis e verificadas por checksum. A 004 acrescenta unicidade de login sem apagar dados. A adoção em legado exige inventário, backup restaurado e resolução explícita de conflitos; ver `MIGRACOES.md`. IDs e tabelas de origem continuam disponíveis para mapear a importação. Nunca executar o dump sobre a base ativa como método de atualização.

## Verificações obrigatórias

`npm run check` executa lint, formatação, checagem de arquitetura, validação de CSS/fontes geradas e testes. `architecture:check` percorre dependências reais declaradas em src, recusa ciclos, imports de fachadas legadas, imports privados através de fronteiras e SQL nos adaptadores/workers. O gate não prova sozinho qualidade de domínio nem segurança de uma alteração.

Mudanças de fluxo/persistência exigem `npm run test:regression` no Docker isolado. O roteiro inclui contas, mídia, idempotência, recusa de acesso, importação, consultas, catálogo, disponibilidade e carga de leitura. Backups são ensaiados em uma base temporária própria. Testes de DOM/integração não substituem teste do provedor real nem validação do usuário.

## Segurança e pré-publicação

A CSP é bloqueante: scripts somente da própria origem, handlers inline e eval sem permissão, objetos incorporados bloqueados. Imagens/mídias HTTPS e blobs do simulador/gravador são permitidos. Inline styles ainda são necessários para posicionamento dos widgets legados; não equivale a permitir scripts inline.

A aplicação local não recebe a senha administrativa do MariaDB. A configuração do banco e a configuração mínima de aplicação são arquivos privados separados gerados pelo preparo Docker, preservando os segredos existentes. O processo usa usuário de banco da aplicação, contêiner sem root e porta publicada somente em loopback.

A pré-publicação confere tabelas InnoDB, histórico/checksum/estado de todas as migrações, colunas de senha/templates/respostas rápidas e o índice único de login. Recusa alterações incompletas sem executar DDL.

## Evolução de produto após esta revisão

O escopo de revisão local está concluído com componentes, regras e ferramentas verificáveis. A base mantém compatibilidade deliberada com dados, eventos e widgets existentes; isso não é uma reescrita integral do legado.

- Várias organizações na mesma instância exigem contexto autenticado, associação usuário/organização, papéis por módulo e isolamento de persistência. Hoje o limite é um deploy/banco por organização; organizationId do staging não oferece isolamento de runtime.
- A troca para um schema canônico exige reconciliação da cópia real, mapa de IDs, backfill/checkpoints e aceite de corte. O estágio canônico v1 está implementado; não há troca automática das tabelas operacionais.
- Instagram, Telegram, CRM, pagamentos e frete entram por adaptadores e contratos próprios, com testes e credenciais do fornecedor. Não precisam de processos separados por antecipação.
- Retirada completa dos estilos/widgets de fornecedores ou adoção de outro framework de frontend requer mudança própria e regressão visual; as camadas existentes agora têm fonte/ordem e proprietário explícitos.
