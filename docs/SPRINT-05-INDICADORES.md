# Indicadores e serviços da clínica

A tela **Indicadores**, na navegação do atendimento e da gestão, consulta até 31 dias civis inclusive. O fuso configurado na Agenda define a coorte. O fechamento é a menor data entre o início do dia seguinte ao fim do recorte e o momento da consulta. Compare janelas equivalentes e registre alterações de processo. As pendências mostram o trabalho acionável hoje dentro daquele recorte. Uma pendência já tratada pode continuar no total histórico sem aparecer na lista atual.

| Medida | Fonte e regra |
| --- | --- |
| Primeira resposta humana | Uma entrada observada na fila por conversa de entrada. O começo é a recepção persistida do primeiro evento que abriu a fila. A primeira mensagem de texto ou mídia da equipe com aceite do provedor encerra o relógio. Respostas automáticas de ausência aceitas têm contagem separada. Rascunhos, envios enfileirados e resultados incertos ficam sem resposta observada. Transferir, repetir o evento ou repetir o envio preserva a referência. Mediana e P90 usam apenas respostas com expediente observável após descontar noites, dias fechados, feriados e ausências registradas. O expediente vem das configurações da operação, incluindo suas revisões prospectivas. |
| Conversão | Primeiras consultas e retornos avulsos entre as entradas administrativas. A solicitação tem sete dias completos para maturar. Uma reserva criada na Agenda dentro dessa janela marca a solicitação uma vez, ainda que cancelada e criada de novo. Solicitações classificadas como duplicadas ao fechamento saem da base. Pedidos de remarcação têm contagem própria. |
| Confirmação | Consulta que chegou ao início ainda vigente e tinha revisão manual possível. Uma reserva avulsa pode ser confirmada pelo criador ou pela supervisão após conferência. Uma reserva ligada a conversa requer vínculo válido. Vínculo retirado ou revogado até o início exclui a reserva sem confirmação, com contagem própria. Uma confirmação válida já registrada para aquele horário comprova elegibilidade antes do início. A autorização de WhatsApp vale para o canal de envio. A confirmação manual tem sua própria revisão de identidade e autoridade. Remarcar invalida a confirmação do horário anterior. A confirmação manual e os cancelamentos antes do início aparecem em contagens próprias. |
| Faltas | Faltas sobre realizado mais falta, depois do horário e do lançamento do desfecho. As correções valem a partir do instante em que foram registradas. Agendadas que já terminaram e canceladas têm contagens separadas. |
| Vagas recuperadas | Coorte pela data do cancelamento que liberou horário futuro. Cada reserva cancelada identifica uma vaga. Uma ou mais ofertas valem uma vaga ofertada. A recuperação exige reserva criada a partir de oferta aceita, no início da vaga, dentro do intervalo liberado e vigente no fechamento. Uma perda posterior de capacidade aparece no período cujo corte já abrange a alteração. |

A fonte nativa só pode observar reservas desde 009, desfechos desde 010, confirmações desde 013 e ofertas desde 015. Registros anteriores à disponibilidade do esquema entram como cobertura ausente quando identificáveis. A atribuição de primeira resposta passa a ser observada com a versão que escreve 016. Canais externos, registros legados sem fonte equivalente, tempo até leitura pelo destinatário e triagem por versão ainda não têm cobertura neste painel. Sem expediente cadastrado ou determinável em um trecho, a resposta entra na contagem e o tempo dela fica sem observação. A janela de lembretes e o expediente do profissional servem a outros processos. O painel se atualiza ao consultar.

O filtro de responsável usa o vínculo atual da conversa, ou o último responsável no histórico encerrado para a gestão. O cadastro atual tem responsáveis individuais. Profissional e serviço filtram reservas e vagas. Aplicá-los a pedidos ainda sem atribuição eliminaria parte do denominador da conversão. A recepção consulta seus atendimentos ativos e reservas avulsas próprias. A gestão pode consultar o histórico autorizado e recuperação consolidada. A lista e a abertura de uma linha revalidam acesso e recorte no servidor.

Em **Agenda**, escolha o profissional pelo nome e abra **Serviços e tipos de consulta**. O tipo limita novas reservas ligadas a uma solicitação. Configure a duração das ofertas futuras, textos de apoio e prazo de retorno em dias corridos. A resposta rápida do serviço pode ser copiada pela equipe. No perfil de recuperação, selecionar um serviço com prazo sugere uma data que a recepção pode revisar antes de registrar. As durações, intervalos e revisões das reservas existentes ficam no registro original. O agrupamento usado pela lista de espera conserva o nome de referência inicial quando o rótulo é editado. A preferência de profissional da fila e as respostas pessoais vigentes continuam válidas.

## Migração 016 e ordem de integração

1. Em cópia descartável de uma base 015, verifique o journal, preserve um snapshot da agenda, das preferências e das tabelas de recuperação, e valide a configuração do fuso SQL usada pelo ambiente.
2. Com o código candidato apontando expressamente para a cópia, rode `npm run db:status`. A versão candidata deve bloquear a inicialização com 016 pendente. As três tabelas de observação começam vazias. A observação mantém referência ao aceite na outbox. A chave estrangeira impede excluir o aceite usado pelo histórico. Os scripts de regressão apagam somente as observações e os registros das próprias fixtures, em ordem de dependência. 016 acrescenta colunas no catálogo e índices de leitura. Avalie a duração e a contenção de DDL com volume representativo antes de agendar o corte.
3. Na mesma cópia, rode `npm run db:migrate` e depois `npm run db:status`. Compare linhas, estados, horários, preferências, contagens e revisões com o snapshot. Repita o migrador e verifique que não há etapa pendente. Confirme prontidão e percorra os indicadores, as permissões e a edição de dois serviços.
4. Combine com o responsável a ordem de migração e troca de imagem antes de integrar. O wrapper existente não aplica a migração e a prontidão do candidato depende de 016. Separe a aprovação do código da aprovação da janela operacional e confirme a ordem de execução no ambiente alvo.
5. Se DDL interromper, inspecione o schema e o journal. A retomada de 016 usa o procedimento explícito em [Histórico e execução de migrações](MIGRACOES.md). Uma imagem antiga com journal mais recente pode recusar a inicialização. Restauração coordena imagem e banco compatíveis e precisa reconciliar escritas ocorridas após o snapshot.

O ensaio automatizado usa o teste `test/agenda-indicators.test.cjs`. A integração de CI fornece um MariaDB vazio e credenciais exclusivamente sintéticas. Para Chromium local, a suíte aceita o caminho do módulo Playwright em `PREC5_PLAYWRIGHT_MODULE` e o executável em `PREC5_CHROMIUM`.

## Registro da decisão do piloto

| Campo | Registro |
| --- | --- |
| Indicador primário e motivo | Pendente de escolha com a clínica antes da coleta. A hipótese inicial é conversão em consulta. |
| Linha de base | Pendente. Coletar contagens agregadas por uma a duas semanas quando houver volume e acesso. Registrar datas, agrupamento, denominadores e mudanças de processo. |
| Amostra clínica | Pendente. Guardar o tamanho elegível, perdas de cobertura e resultado em períodos comparáveis. |
| Triagem administrativa | Pendente. Registrar entradas elegíveis por versão e modo, conclusão, abandono, passagem humana, fallback e correção de rota, com base e contagem para cada resultado. |
| Trabalho manual | Pendente. Contar trocas de tela, contatos manuais e correções por solicitação observada. Usar a mesma definição nos dois períodos e calcular a mediana. |
| Esforço e custos reais | Pendentes. Registrar tempo de suporte e custo operacional separadamente. |
| Hipótese seguinte e decisão | Aguardando observação e decisão de Bruno com a clínica. Opções de decisão são expandir, repetir a coleta ou concentrar no gargalo observado. |
| Acompanhamento | Registrar responsáveis, condições e próxima revisão após a decisão. |

A verificação técnica usa massa fictícia e fica separada da observação clínica. O aceite clínico permanece pendente.
