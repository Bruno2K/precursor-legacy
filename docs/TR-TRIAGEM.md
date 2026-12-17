# Triagem configurável na Jornada

Em **Jornada → Editar fluxo de entrada**, a gestão configura a saudação, as perguntas e as opções. Cada opção apresenta um número e pode ter equivalentes explícitos. Um encaminhamento seleciona a equipe pelo nome e grava sua referência estável. A contingência vem de **Equipe e acessos → Cobertura**. A gestão salva a edição, pode simular a edição local ou uma versão e confirma a publicação separadamente.

## Política do piloto

| Entrada                                                    | Comportamento                                                                                                              |
| ---------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------- |
| Número, título ou equivalente explícito                    | Escolhe o ramo após normalizar caixa, acentos e espaços. Opções ambíguas impedem publicar.                                 |
| Seleção administrativa desconhecida                        | Repete a pergunta uma vez quando o limite é 2. O próximo erro entrega ao atendimento humano.                               |
| Pedido de pessoa configurado                               | Encaminha ao destino configurado ou à contingência.                                                                        |
| Texto livre, mídia, referência, falha de envio ou silêncio | Segue para atendimento humano com o motivo correspondente. O tempo de silêncio é configurável e começa em 10 minutos.      |
| Destino sem cobertura                                      | Tenta a contingência uma vez. Se indisponível, registra Aguardando cobertura com a equipe original e o relógio da chegada. |
| Conversa já atribuída                                      | Continua com o titular. Um evento recebido novamente não cria entrada adicional.                                           |

A primeira versão publicada atende somente novas entradas. Publicar ou restaurar cria nova versão efetiva. Entradas iniciadas continuam vinculadas à versão original. Pausar leva as entradas ainda automatizadas ao fluxo humano e preserva os atendimentos humanos. Os setores antigos mantêm o comportamento anterior enquanto a configuração publicada estiver em uso. Um vínculo já preparado para um setor só é herdado se a etapa e a referência legada continuam iguais.

## Permissões e correção

Editar, simular, publicar, restaurar, pausar e ler indicadores usam ações de gestão na operação. O Gestor também corrige entradas que aguardam tomada. O modelo do Atendente só permite **Corrigir destino da triagem** se a ação for concedida explicitamente para a equipe atual, junto com **Consultar a fila**. Duplicar a referência Recepção não concede a ação. Supervisor legado e Profissional conservam suas permissões anteriores.

Em **Meu trabalho**, o Atendente vê a opção administrativa, o protocolo e a versão. A correção solicita destino e motivo estruturado. O servidor revalida filiação, revisão da fila e cobertura do destino. Se a entrada já foi assumida, o destino fica intacto. Uma conversa assumida segue o repasse explícito existente. O recibo da correção reúne origem, destino, versão, protocolo, autor, hora e motivo. Reenviar a mesma operação devolve o mesmo resultado.

## Indicadores

O recorte usa o dia UTC da primeira entrada e a equipe de origem. Entradas e fallback contam uma vez por protocolo de entrada. Cada correção confirmada com um novo identificador soma um evento. A média usa as primeiras tomadas válidas. As entradas sem tomada e as tomadas antigas sem medição aparecem separadamente. A simulação do editor não grava entradas e fica separada da operação sintética. A auditoria apresenta metadados de roteamento.

## Migração e recuo

A migração 025 cria a tabela de correções e acrescenta duas colunas anuláveis em `app_journey_sessions`, sem backfill. Ela preserva o histórico e os checksums 001–024. A alteração da tabela pode aguardar lock de metadados. Ensaiar na cópia de homologação com os mesmos níveis de concorrência antes de programar uma janela de aplicação.

Para conter um problema de configuração, pause a Jornada pela versão nova e confirme que as entradas automatizadas passaram ao atendimento humano. Depois, restaure uma versão com destinos válidos. Preserve a migração aplicada e os registros de correção. Um recuo de binário exige cópia sintética e validação da compatibilidade na versão de destino antes de restaurar o serviço. O binário anterior não entende todos os ramos da triagem nova. Não execute rollback destrutivo do schema no banco de operação.

## Ensaio isolado

`npm run check` cobre os contratos e a regressão unitária. A integração em `test/journey-triage.test.cjs` exige MariaDB local descartável com o banco vazio `pa04_a_fixture` e o provedor desligado. Com `TR_MARIADB_PORT` configurado, ela executa as rotas reais, usa os mesmos pontos de entrada do Atendimento e do Gestor, aplica migrações e exercita o worker com eventos sintéticos. A aceitação do canal de produção segue D-08.
