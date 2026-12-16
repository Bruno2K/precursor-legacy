# EF-01 · Cadastro de equipes e referências da Jornada

Base `c1a55bebb119c17d14666e0715d77cd75b0688a8`, plano Retorna v1.1 final, decisão D-02.

## Uso e contrato

Em **Pessoas → Equipe e acessos → Gerenciar equipes**, o gestor cria ou edita a equipe, busca integrantes ativos pelo nome e configura as capacidades de conversa e solicitação. O login aparece junto ao nome para distinguir homônimos. Filiações são independentes. Uma pessoa desativada que já pertence à equipe continua identificada no cadastro e pode ser retirada. Novas filiações exigem conta ativa.

Cada equipe tem identificador estável, válido na operação do banco em que foi criada. Nome editável e capacidades ficam no mesmo registro. A edição pede a revisão lida pelo gestor e grava os integrantes na mesma transação. Conflitos preservam o formulário para conferência. Cadastro e edição deixam trilha em `app_audit`.

| Superfície | Autoridade vigente | Contrato de recurso |
| --- | --- | --- |
| Aba Gerenciar equipes e `GET /api/teams` | Gestor | Equipes, pessoas e referências da operação atual |
| `POST /api/teams`, `PUT /api/teams/:id` | Gestor, sessão corrente, origem permitida | Nome, capacidades e filiação por conta. Edição valida a revisão |
| `GET /api/teams/destinations/:kind` | Gestor e Atendente, sessão corrente | Projeção de ID e nome para a capacidade pedida. Sem associação a serviço |
| `POST /api/teams/journey-mappings` | Gestor, sessão corrente, origem permitida | Seleção explícita de equipe capaz de receber conversa, por canal, versão publicada atual e etapa. Valida o mapeamento anterior antes de substituir |
| `requireDestination(conn, kind, id)` | Chamador valida a sessão e o recurso | Na transação da ação, bloqueia a equipe para conferir a capacidade vigente. EF-02 acrescenta titularidade, cobertura, transição e histórico à ação de transferência |

## Inventário da Jornada e convivência

| Origem legada | Identidade e leitores |
| --- | --- |
| `app_journey_sectors` | Canal e nome do setor, com linhas por integrante. Leitura da administração da Jornada, elegibilidade e filtro legado de fila |
| `app_journey_channels.draft` e `app_journey_versions.graph` | Etapas de encaminhamento levam o nome histórico. Editor, simulação, publicação, restauração e motor usam esse contrato |
| `app_journey_sessions` | Canal, versão, estado e setor aplicado, inclusive quando associado a conversa ativa. Usado pela fila, tomada, correção de rota, atribuição e entrega |
| `tab_filain` e `tab_atendein` | Projeção de fila e atendimento legado, com protocolo, identificador de intake e destino exibido. O inventário de gestão agrega sessões pelo setor de origem |

O inventário mostra setores, integrantes, referências em rascunhos e versões, e contagem das sessões. Inclui referências sem cadastro atual. O gestor confere os nomes e prepara uma correspondência para a etapa na versão publicada. Se há duas equipes com o mesmo nome, a tela indica ambiguidade, começa sem seleção e exige escolha explícita. As opções citam os integrantes para distinguir as equipes. Opções com descrições idênticas pedem nomes distintos para a escolha na interface.

O vínculo preparado é `(canal, versão, etapa) → equipe`, com chaves estrangeiras para a versão e a equipe na mesma operação. Renomear mantém esse vínculo. Substituir exige outra seleção e confirmação. A versão e o setor antigos continuam legíveis. A Jornada publicada, os setores, a fila, a disponibilidade e as conversas continuam com os leitores atuais. No EF-01 o mapeamento é preparatório. O [EF-03](EF-03-cobertura.md) usa o vínculo explícito nas novas entradas da etapa e versão correspondentes. Uma equipe com vínculo preparado não pode perder a capacidade de conversa neste ciclo. EF-04 recebe a definição de resolução de referências antes da desativação. EF-02 recebe o seletor operacional, autorização de titularidade e transferência. EF-03 recebe cobertura e contingência.

## Contrato inicial para EF-05

A operação continua delimitada pelo banco/deploy. Sessão e conta vigentes são verificadas no servidor nas superfícies de administração e consulta. Escopo e capacidades pertencem à referência por ID. Uma filiação indica participação na equipe, sem conceder gestão, atendimento, leitura de conversas ou acesso clínico. Futuras listas, detalhes, buscas, contadores e eventos devem aplicar a mesma decisão ao objeto. EF-01 introduz as superfícies acima e nenhuma projeção de busca global ou evento de acesso.

Em EF-05, a função opcional de Supervisor é delegação explícita por equipe e ação. Atendente ou Profissional pode recebê-la dentro do teto do perfil-base. Pertencer a duas equipes não propaga a delegação. Enquanto EF-05 define o catálogo, a autoridade delegável, o escopo e a paridade de superfícies, a atribuição efetiva fica para PA-02/03 e a verificação com e sem delegação para PA-04. Até lá, a gestão habilitada é o caminho para a contingência e os direitos do Supervisor legado seguem na trilha anterior, sem promoção de conta. PA-01 confirma o mapeamento dos direitos legados e as ações delegáveis. O editor de permissões e AC-01 seguem em seus ciclos próprios.

## Migração 019

A migração cria `app_teams`, `app_team_members` e `app_team_journey_mappings` em InnoDB, com índices de associação. Começa vazia. Nenhuma migração de nomes, alteração de tabela anterior ou backfill. A versão do app nova exige histórico consistente até 019. Em cópia isolada, verificar `db:status` e checksums, aplicar, conferir três tabelas vazias e dados legados invariantes e repetir o runner para verificar ausência de pendências. Para falha parcial, verificar histórico e tabelas antes de retomar a 019 pelo procedimento em [Migrações](MIGRACOES.md).

Para voltar exatamente ao binário anterior, parar a escrita e restaurar a cópia anterior à 019 junto com o código anterior. O preflight do código anterior recusa um registro de migração cujo arquivo ele desconhece. Se já houver cadastro ou referência nova, preservar também cópia integral do estado novo e reconciliar mudanças feitas após a captura antes de escolher o ponto de recuperação. O ensaio posterior de restauração para 018 está registrado em [EF-02](EF-02-repasse.md). O código de implantação e a aprovação permanecem no fluxo de entrega da sprint.
