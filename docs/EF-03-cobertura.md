# EF-03 · Cobertura, ausência e recuperação

Base `8b8863b760f15938a919b2b9ec4022470bd30cd4`, plano Retorna v1.1 final e decisão D-02.

## Uso e estados

O gestor abre **Equipe e acessos → Gerenciar equipes → Contingência e cobertura** e salva a equipe de contingência por ID. O painel **Aguardando cobertura** mostra protocolo, destino original, motivo e espera desde a chegada. A recuperação exige confirmação e uma equipe coberta entre o destino original e a contingência vigente. Ela devolve o item à fila da equipe, onde uma tomada vence. O relógio e o protocolo continuam no mesmo registro.

Em **Meu trabalho**, o atendente marca ou encerra sua ausência. A ausência vale até o próprio atendente encerrá-la e é revalidada na tomada e no cálculo de cobertura. Ela conserva a titularidade e o histórico das conversas em andamento. A cobertura exige capacidade de conversa, filiação vigente, conta liberada, disponibilidade declarada e sessão de atendimento conectada. O repasse exclui o próprio titular da cobertura do destino. A fila por equipe não usa um teto automático de carga. A fila de entrada e as rotas por pessoa do fluxo legado mantêm suas regras de capacidade vigentes.

Para uma nova entrada que alcança uma etapa da Jornada com mapeamento explícito na versão usada pela conversa, o motor verifica o destino original e, se necessário, verifica uma vez a contingência configurada. O resultado único é a fila do destino, a fila da contingência com motivo ou **Aguardando cobertura**. O processamento da Jornada segue em estado humano após essa transição. Mensagens seguintes alimentam o histórico sem repetir as tentativas. Etapas sem mapeamento continuam resolvendo o setor e a fila legados. Nenhuma configuração publicada ou leitor de rascunho mudou.

No atendimento, a confirmação do repasse revalida titularidade, capacidade e cobertura. Se a prévia perdeu a validade, o servidor recusa a gravação e fornece a opção vigente. O titular pode confirmar a contingência ou, quando ela também está indisponível, confirmar **Aguardando cobertura**. Até essa confirmação, mantém titularidade e rascunho. Mudança da alternativa entre as duas confirmações exige nova aceitação. Repetição da mesma intenção usa o recibo. Uma nova intenção com revisão vencida perde a disputa.

## Contrato de acesso para EF-05

| Superfície e ação | Regra efetiva em EF-03 |
| --- | --- |
| `GET /api/team-work/coverage` e painel de operação | Gestor vigente. Contingência e espera da operação, com projeção de protocolo, motivo, relógio e destino |
| `POST /api/team-work/coverage` | Gestor, revisão da configuração e capacidade de conversa da equipe escolhida |
| `POST /api/team-work/coverage/recover` | Gestor, entrada ainda em espera, revisão e destinatário permitido revalidado com cobertura. Trilha de auditoria |
| `POST /api/team-work/absence` | Atendente vigente no próprio cadastro. Mudança auditada. Bloqueia novas tomadas e retira a pessoa da cobertura por equipe |
| Fila e tomada por equipe | Atendente liberado, filiação vigente e capacidade. Entrada pronta para a mesma equipe, com revisão verificada. Espera global e recuperação pertencem ao gestor |
| Repasse, recibo e eventos | Regra de titularidade de EF-02, com destino e alternativa revalidados. Recibos mantêm os IDs da intenção e do destino confirmado. Invalidações de fila não carregam conteúdo |

A eventual delegação de Supervisor faz parte de PA. Supervisor legado mantém os direitos legados vigentes e recebe recusa nas rotas novas de configuração e recuperação. O [EF-04](EF-04-desativacao.md) acrescenta desativação com revisão de impacto e recuperação após desligamento. Uma fila que perde cobertura depois de ter sido direcionada conserva o destino já gravado. O ciclo não faz uma segunda passagem automática.

## Implantação e recuo

A `021_work_coverage.sql` cria a configuração unitária da contingência e o estado corrente de cobertura, acrescenta o indicador de ausência a usuários e registra a intenção de contingência nos recibos existentes. O estado inicia sem contingência e sem ausências. A migração não reclassifica entradas legadas. Uma entrada nova já encaminhada pela Jornada fica em `tab_filain` com status 10, identificada pelo mesmo intake até a tomada. Um repasse manual em espera mantém o registro ativo e o histórico, com o titular vazio após a confirmação. As gravações de fila, tomada e recibo são transacionais.

A `020` contém um `ALTER TABLE` sobre `tab_atendein` para acrescentar colunas e índice de fila. A construção do índice pode aumentar duração, I/O e espera por metadados em uma tabela ativa. A `021` altera `tab_usuarios` e `app_team_work_events` e cria tabelas e chaves estrangeiras novas. O custo real depende da versão, do volume, das transações abertas e do plano de DDL do MariaDB. O roteiro registra tempos somente para a base sintética pequena. Antes de aplicar no Docker de Bruno, revisar as migrações pendentes com ele e medir em cópia representativa, observando espera de metadados e tempo de indisponibilidade.

Para voltar da 021 à 020, parar a escrita e restaurar o binário e a cópia anteriores à 021. O preflight antigo recusa um histórico que contém migrações desconhecidas. Preservar também a cópia mais nova e reconciliar os eventos, filas mapeadas em status 10, atendimentos sem titular e alterações feitas após a captura. O recuo exato para 019 segue o mesmo princípio e depende do snapshot anterior à 020. Não apagar linhas de journal para forçar o binário antigo. O pacote de QA registra a restauração isolada da cópia 020 e seu preflight. Os ensaios 019 e 018 constam da entrega EF-02.
