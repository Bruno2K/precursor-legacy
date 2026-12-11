# Base técnica para o SaaS modular

## Contexto confirmado

O chat “Pesquisa de mercado SaaS modular” descreve módulos independentes que se integram: comunicação, vendas, estoque, pagamentos, marketing e operação. Mensageria é o primeiro módulo, não o núcleo de todos os outros. Clientes, identidade, permissões e integrações são capacidades compartilhadas. A interface atual utiliza a marca Retorna. A evolução para múltiplas organizações e marcas configuráveis ainda depende de implementação e validação.

## Decisão atual

Evoluir como monólito modular: um deploy e transações locais, com limites por domínio. Não adotar microsserviços somente para trocar a estrutura de pastas. Extrair um serviço quando houver necessidade de escala, segurança, isolamento de falhas, equipe ou ciclo de entrega independente. Futuros adaptadores para Instagram, Telegram, CRM, frete e pagamento não devem mudar as regras de atendimento nem gravar diretamente nas tabelas de outro módulo.

A revisão de 27/10 extraiu as implementações de lib/messaging.js/database/tools.js para APIs de módulos e separou os adaptadores e o núcleo do atendimento. As fachadas antigas permanecem por compatibilidade; o mapa vigente está em ARCHITECTURE.md. O sistema NÃO está pronto para múltiplos clientes nem é uma arquitetura distribuída. Os menus novos representam organização da interface, não isolamento por tenant nem contratação de módulos.

## Implementado nesta rodada

- `src/modules/messaging/availability/policy.js`: configuração e decisão de disponibilidade, sem SQL, HTTP, ambiente ou Socket.IO.
- `repository.js`: acesso ao legado e transações; mantém os IDs, datas e formato de configuração existentes.
- `service.js`: caso de uso com portas injetadas para montar a intenção, enfileirar e registrar resposta. A mesma conexão mantém atomicidade.
- `src/integrations/otima/text-request.js`: formato específico do provedor, separado da política de negócio.
- `index.js`: composição e adaptadores padrão; `lib/availability.js` preserva chamadas existentes como fachada de compatibilidade.
- `src/platform/errors.js`: erros compartilhados, sem importar autenticação em regras de domínio.
- `database/migration-runner.js`: histórico, checksum, lock, estado de execução e falha; veja MIGRACOES.md.
- `scripts/inspect-legacy.cjs`: inventário somente de leitura, verificando tabelas/colunas de referência, contagens e grupos de logins duplicados, sem exportar dados pessoais.
- Front-end compartilhado: conta, conexão, navegação modular, loading e seleção de componentes da Home. Preferências visuais continuam por usuário/navegador.

Funções com responsabilidades pequenas e nomes de negócio são preferíveis a classes sem necessidade. Fábricas recebem portas explicitamente. Rotas validam/autorizam e traduzem o transporte; serviços coordenam casos de uso; políticas decidem; repositórios persistem; integrações traduzem provedores. Não mover um arquivo grande para uma pasta nova e chamar isso de modularização.

## Expansão futura do produto, após a revisão da base

1. Identidade/permissões e cadastro de organizações: definir usuário global, associação à organização, papéis por módulo, administração e auditoria. Nunca aceitar tenant apenas do corpo da requisição.
2. Mensageria: separar contatos, conversas, roteamento, envio, anexos e relatórios em serviços/repositórios. Introduzir identificador de canal e conta externa sem sobrescrever os IDs legados. Criar adaptadores de entrada/saída por canal, mantendo inbox/outbox e deduplicação.
3. Preferências e configuração: migrar JSON da tabela de treinamento para armazenamento próprio, com migração de dados verificável; mover preferências da Home para API para sincronizar dispositivos.
4. Núcleos compartilhados: clientes/produtos/pedidos com contratos definidos. Cada módulo é dono das suas gravações; leituras cruzadas passam por serviços ou projeções.
5. Pagamentos, estoque, CRM, frete e social: introduzir contratos e testes de fornecedor com credenciais isoladas. Pagamentos exigem trilha financeira própria, reconciliação e idempotência.
6. Eventos de integração versionados e com contexto de organização, correlação e idempotência; despacho pela outbox, sem criar dependência distribuída dentro da transação de atendimento. Consumidores deduplicam; retries limitados e fila de falhas.
7. Extração de serviços somente após medir gargalos e fechar observabilidade, autorização entre serviços, consistência eventual e operação.

## Evolução do banco e importação

Preservar o dump original imutável e testar a restauração em banco isolado. Fazer inventário antes e depois. Mudanças aditivas primeiro: novas colunas/tabelas, backfill com checkpoints e vínculo explícito entre ID de origem e ID novo; leitura compatível durante a transição. Comparar contagens, relacionamentos, datas/fusos, codificação, contatos, anexos e protocolos. Só remover estruturas antigas após validação e janela de retorno. DDL MariaDB pode efetivar parcialmente: backup/restauração é parte do plano, não um `rollback` SQL fictício.

O modelo de intercâmbio e o staging v1 foram implementados em src/modules/data-migration, com organização/origem explícitas, snapshot somente leitura, vínculos, diagnósticos e checksums; ver LEGACY-STAGING.md. A aplicação continua no schema compatível e não foi executada uma nova importação do dump produtivo. As migrações locais 001–004 permanecem aplicadas e imutáveis. A troca para um novo schema e a ativação de outros módulos são evoluções de produto, não passos implícitos desta revisão.
