# EF-02 · Tomada e encaminhamento no atendimento

Base EF-01 `eb8cfd1adea5745cbf97332023d910b1db2229d9`, decisão D-02 e plano Retorna v1.1 final.

## Fluxo verificado

Em **Meu trabalho → Filas da equipe**, o atendente escolhe a Fila de entrada ou uma das suas equipes com capacidade de conversa. Abre a entrada pelo nome e protocolo e confirma **Assumir atendimento**. A Fila de entrada usa a regra de visibilidade e o caminho de tomada legados. A listagem mostra as 50 primeiras entradas disponíveis de cada fila. Uma tomada perdida atualiza o painel, mantém o filtro e remove a ação vencida. As conversas assumidas continuam nas listas pessoais de Meu trabalho.

Na conversa, **Encaminhar** abre a escolha de equipe e avisa que o texto pendente fica com o autor. O destino precisa ter outro atendente conectado com conta e filiação vigentes, liberado para receber. Na confirmação, o servidor usa a revisão lida, confere o titular e revalida a capacidade e a cobertura. Consulta e Retorno usam a mesma regra. Mudança de cobertura recusa a operação e conserva titular, conversa e rascunho. O seletor de origem legada por pessoa continua em Mais ações.

O repasse confirmado mantém sessão, protocolo, vínculo de entrada e histórico na mesma linha ativa. A equipe recebe a referência em sua fila e um integrante assume com a revisão atual. Enquanto aguarda, a linha tem equipe e titular vazio. Mensagens recebidas continuam no histórico. Entrega em tempo real consulta o titular vigente sob o bloqueio da conversa. O titular anterior perde envio de texto e mídia e a interface remove sua conversa. O rascunho segue no armazenamento local da conta. Mensagens já aceitas pelo servidor antes do repasse seguem o fluxo de entrega original.

Cada confirmação tem um identificador próprio. A consulta e a repetição usam o identificador do autor, destino, sessão e revisão da intenção original. Depois de resposta incerta, a interface mantém a mesma intenção até consultar ou repetir. O recibo pode confirmar um repasse passado sem devolver titularidade nem criar outra entrada. Eventos de tomada e repasse são gravados junto à mudança de estado. Duas confirmações concorrentes na mesma revisão têm um único resultado vencedor.

## Contrato para EF-05

| Ação e superfície | Regra efetiva no EF-02 |
| --- | --- |
| Filtrar e listar, `GET /api/team-work` | Atendente autenticado. Fila da equipe exige filiação vigente e capacidade de conversa. Projeção de prévia limitada a nome, protocolo e referência |
| Tomar, `POST /api/team-work/claim` | Atendente liberado. Entrada, fila, filiação, capacidade e revisão revalidadas na transação. Entrada legada continua com as regras vigentes, incluindo seu limite já existente |
| Consultar destinos, `GET /api/team-work/:session/destinations` | Atendente titular na operação. Exibe equipes com capacidade de conversa e a indicação de cobertura. Nenhuma associação com serviço |
| Encaminhar, `POST /api/team-work/:session/handoff` | Atendente titular, revisão esperada, capacidade e cobertura revalidadas. Mudança e recibo atômicos |
| Consultar confirmação, `GET /api/team-work/handoffs/:operation` | Atendente autenticado e recibo do próprio autor. Retorna estado e referência, sem histórico ou acesso ao recurso |
| Ler ou escrever atendimento, HTTP e Socket.IO vigentes | A operação de fila só disponibiliza o histórico ao atendente após a tomada. Os caminhos legados de gestão preservam a autoridade existente. Nenhuma ação da nova fila é concedida a Supervisor legado |
| Eventos e reconexão | Notificações de atualização da fila não carregam conteúdo. Notificação de perda da conversa segue ao antigo titular. Reconexão sincroniza as conversas pessoais. Mensagens ao vivo usam o dono corrente |

Filiações múltiplas formam a união de filas elegíveis. Delegação de Supervisor por equipe, catálogo PA e correção de acesso de sessões ficam nos ciclos já previstos. O [EF-03](EF-03-cobertura.md) registra alternativa confirmada, contingência de entrada nova e recuperação pelo gestor. EF-04 recebe desativação e impacto. O repasse manual não muda setores, mapeamentos preparados ou configuração publicada da Jornada. Relatórios legados continuam classificando o registro como atendimento ativo enquanto aguarda a tomada da equipe.

## Migração e reversão

`020_team_work.sql` acrescenta equipe e revisão à tabela de atendimentos ativos, cria o índice de fila e a tabela `app_team_work_events`. As colunas começam em nulo e zero. A migração preserva as linhas existentes e o histórico da 019 e das revisões anteriores. A tabela de eventos guarda a trilha de movimentação e a confirmação pela chave do autor e da operação. Verificar a duração e os bloqueios do `ALTER TABLE` em uma cópia representativa antes de aplicar em ambiente operacional.

A atualização 018 → 019 → 020 e os recuos por restauração foram ensaiados em MariaDB 11.8.9 descartável. As cópias físicas tiradas com o servidor parado antes da 019 e antes da 020 foram abertas separadamente. O inventário e os registros de migração compararam iguais aos snapshots respectivos. O preflight do código exato da main confirmou a cópia 018, e o preflight do EF-01 confirmou a cópia 019. O runner não repetiu migração aplicada. Para recuo real, antes de restaurar, parar as gravações, preservar a cópia mais nova e reconciliar atendimentos, histórico e eventos posteriores ao backup. Restaurar banco anterior e código correspondente juntos. Ativar binário antigo sobre a 020 deixa o preflight incompatível.

O ensaio usou dados sintéticos, loopback e envios desativados. A homologação em Docker local da sprint permanece pendente, com apresentação prévia do impacto de migração para Bruno.
