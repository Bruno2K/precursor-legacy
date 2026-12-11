# Revisão de solicitações e homologação do Sprint 1

## Recepção

Em uma conversa atribuída, abra **Solicitações**. Escolha o vínculo desta solicitação somente após conferir quem é o paciente. A lista mostra referências internas da conversa. Ao selecionar um vínculo, confira o nome administrativo e a relação apresentados. Cada solicitação tem sua própria intenção e próxima ação. Um telefone compartilhado pode aparecer em dois vínculos. A confirmação de um deles vale para o caso selecionado.

| Situação | Próxima ação |
| --- | --- |
| Telefone compartilhado, homônimo, contato desconhecido ou pessoa ainda não identificada | Registre a intenção sem selecionar vínculo. Escolha identidade ainda não confirmada. A supervisão confere a referência interna ou confirma que é um cadastro novo. |
| Familiar, acompanhante, representante ou terceiro | Confirme a pessoa, a representação e seu alcance conforme o procedimento aprovado pela clínica. Se a autoridade for incerta, registre a solicitação sem vínculo e encaminhe para conferência. Ser familiar ou usar o mesmo telefone, por si só, é insuficiente. |
| Pedido de pessoa, mensagem sensível ou contexto insuficiente | Registre a passagem humana. Mantenha na solicitação apenas a intenção e a próxima ação. Trate conteúdos sensíveis pelo procedimento humano da clínica. Marque **Assumida por uma pessoa** quando a equipe realmente assumir o atendimento. |
| Fora do expediente | Selecione **Fora do expediente**. A opção registra **Retomar contato**. A pessoa responsável consulta essa pendência no próximo período de atendimento conforme a escala aprovada. |

Em **Atendimentos em andamento**, a supervisão pode abrir **Solicitações** na carteira ou usar **Pendências da recepção** para localizar revisões, passagens humanas e solicitações abertas de conversas encerradas. Antes de confirmar um vínculo, confira a identidade, a autoridade e a finalidade administrativa. Informe um ID interno já verificado ou o nome mínimo de um cadastro novo. Vincule a solicitação ao contexto confirmado pela ação explícita de acompanhamento. Se houver um vínculo incorreto, corrija a autoridade ou retire a seleção. Para uma solicitação já ligada à revisão incorreta, a supervisão registra o desfecho cabível e abre outra com a identidade conferida. A referência antiga fica no histórico.

Use a transferência da carteira para passar a responsabilidade. O novo atendente abre a mesma solicitação e lê a próxima ação. Ao encerrar uma conversa com pendência, a supervisão assume o acompanhamento pela fila de encerradas. Uma nova confirmação de identidade exige uma conversa ativa. Se for preciso retomar um caso encerrado, use uma nova conversa autorizada e preserve a solicitação anterior para conferência. Cada consulta de contexto ou alteração registrada no novo fluxo deixa ator, ação, ID interno e horário. Os controles se referem somente ao trabalho administrativo da recepção.

## Texto administrativo para revisão da clínica

Estes exemplos são rascunhos para avaliação antes de qualquer uso real. A interface registra a pendência internamente. A equipe decide se e como responder.

- Identidade ou representação pendente. “Para proteger a privacidade, nossa equipe precisa confirmar quem está solicitando o atendimento antes de prosseguir.”
- Passagem humana. “Vou encaminhar sua solicitação à equipe responsável para continuar o atendimento.”
- Fora do expediente. “Sua solicitação foi registrada para avaliação da equipe no próximo período de atendimento.”

Validar com a clínica quem pode confirmar autoridade, como registrar essa confirmação no procedimento autorizado e qual escala recebe as pendências. Aprove os textos, a via de atendimento para conteúdo sensível e o responsável pelo escalonamento. O V5, nas páginas 01 e 02, orienta confirmar identidade e poderes antes da divulgação e encaminhar dúvidas ou mensagens pouco claras à equipe.

## Ensaio de staging antes do merge

1. Em staging isolado, use dados sintéticos e configure `ENABLE_PROVIDER_SENDS=false` antes de iniciar o app. Registre o SHA da versão anterior, a versão MariaDB, o volume dos dados e a saída de `npm run db:status`. Valide o acesso a uma conta autorizada para o ensaio.
2. Faça backup integral do banco, incluindo schema, rotinas, eventos e triggers, e preserve as referências do armazenamento conforme o runbook do ambiente. Use o mecanismo de credenciais do ambiente, proteja o arquivo de backup e registre sua soma SHA-256. Restaure o backup em **outra** base isolada e verifique journal, contagens e amostras sintéticas de CRM, conversas e histórico. Registre o tempo de restauração antes de aprovar o corte.
3. Com a versão candidata, confirme as migrações em sequência no journal. A 005 mantém o CRM, a 006 adiciona identidade e a 007 acrescenta solicitações e a restrição de sessão. Aplique pelo comando `npm run db:migrate` na cópia. Rode `npm run db:status` e depois `db:migrate` novamente para confirmar estado aplicado, integridade dos checksums e zero pendências.
4. Na cópia migrada, exercite primeiro a versão anterior com login, carteira, CRM legado sem vínculo e leitura do histórico. Exercite depois a candidata com dois pacientes no mesmo telefone, correção, transferência com aba antiga aberta, fechamento com solicitação pendente e revisão fora do expediente. Registre resultados e evidências sanitizadas.
5. Confirme janela, responsável e prontidão **antes** de autorizar o merge. O deploy do branch principal atualiza o app e não executa a migração. Quem opera o release deve aplicar 006 e 007 no alvo autorizado antes de iniciar a versão que usa esses objetos e conferir o journal e a prontidão. Registre a compatibilidade da versão anterior ensaiada, além do plano de parada.
6. Após falha, preserve o backup e o estado atual. DDL MariaDB pode ficar parcialmente aplicado. Compare journal e schema, investigue a origem e ensaie a retomada em cópia antes de usar o procedimento de revisão do [migrador](MIGRACOES.md). Acione o plano de restauração em destino isolado para verificar os dados e reconcilie as escritas legítimas desde o backup. A reversão para a imagem anterior depende da compatibilidade confirmada no ensaio. Use a versão candidata para conferir o journal de migrações, pois a versão anterior reconhece apenas seu conjunto de arquivos.

Consulte o [contrato de solicitações](PREC-103-104-SOLICITACOES.md) e o [runbook de deploy atual](vps-deploy.md).
