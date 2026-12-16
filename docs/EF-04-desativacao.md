# EF-04 · Desativação, revogação e recuperação

Base `eba95a0f417541c14770bcba7737622b6472bd9b`, plano Retorna v1.1 final.

## Gestão de equipes

Em **Equipe e acessos → Gerenciar equipes**, a ação **Desativar** abre a prévia da equipe. As contagens separam atendimentos ativos, pendências na fila, itens aguardando cobertura, referências publicadas e históricas e a configuração de contingência. A prévia identifica os titulares atuais e os membros da equipe. Cada objeto tem uma escolha própria de sucessor.

- Uma pendência mantém o protocolo, a sessão ou ID de entrada, o relógio e o estado de fila ou espera. Uma pendência à espera conserva a necessidade de recuperação. A equipe escolhida fica registrada como destino permitido.
- Um atendimento ativo pode conservar o titular, desde que a conta permaneça ativa, tenha perfil de atendente e pertença à equipe sucessora. A outra escolha explícita o disponibiliza para recuperação da gestão, com o titular anterior na trilha. O histórico e a sessão ficam na linha ativa.
- Uma referência de Jornada muda o vínculo operacional da etapa na mesma versão. O grafo publicado e o setor sem mapeamento mantêm o contrato anterior. Referências históricas também têm sucessor para cobrir restaurações de versões e sessões fixadas em uma versão anterior.
- Se a equipe for a contingência da operação, a mesma confirmação precisa escolher a contingência sucessora.

O servidor compara a revisão do impacto, revalida as opções e efetua os tratamentos em uma transação. Uma mudança concorrente devolve o impacto novo e exige nova confirmação. Uma falha de gravação desfaz todos os tratamentos. O histórico registra o gestor, a origem, o sucessor e a modalidade para cada objeto. A equipe arquivada conserva o ID, os membros históricos e as referências de auditoria. Suas capacidades deixam de habilitar novos destinos.

## Desligamento de conta

O gestor usa o desligamento existente em **Equipe e acessos**. A mesma transação desativa a conta, invalida as sessões e coloca os atendimentos ativos na fila de recuperação do gestor. O fluxo inclui conversas legadas que ainda não tinham equipe. O desligamento exige outro gestor vigente quando o alvo é a própria conta gestora.

A tela do operador recebe o encerramento da sessão. Novas requisições e reconexões com o cookie anterior são recusadas. A entrega de dados e contadores de atendimento e invalidações de fila consulta sessões vigentes antes de emitir. A entrega de mensagem ao vivo também respeita o titular vigente. Invalidações gerais de fila não carregam protocolo, conteúdo ou contagem. A sessão desligada sai da distribuição. Eventos já entregues ao navegador antes da revogação e envios já aceitos antes do corte pertencem ao estado anterior.

Em **Contingência e cobertura → Aguardando cobertura**, o gestor vê protocolo, relógio e motivo, pode abrir **Histórico e trilha** e confirma a recuperação para um destino permitido com cobertura. Um caso legado sem equipe pode seguir para uma equipe apta escolhida pela gestão. A autorização legada do Supervisor para histórico conserva seu alcance anterior. As ações novas de desativação e recuperação exigem o perfil de gestor. A eventual delegação de Supervisor continua para PA.

## Migração e retorno

A `022_team_retirement.sql` acrescenta a data de desativação, permite que uma espera de origem legada exista sem equipe, acrescenta motivos ao estado de cobertura e cria detalhe estruturado e índice de consulta na auditoria. Começa sem equipes desativadas e sem alteração de estado ou dados legados. Os bytes de 019, 020 e 021 permanecem os mesmos.

O índice de auditoria e a modificação de cobertura podem disputar metadados ou exigir trabalho de DDL conforme volume, índices existentes e versão do MariaDB. A desativação também bloqueia referências e linhas de trabalho da equipe até concluir a transação. Medir essas operações e o efeito junto às 020 e 021 em uma cópia de volume representativo, com carga e espera de metadados observáveis, antes da homologação Docker.

O recuo restaura o snapshot anterior à 022 e o código EF-03 correspondente. Preservar primeiro uma cópia pós-022 para reconciliar movimentações, novas entradas, auditoria e desligamentos posteriores ao snapshot. Um recuo sem reconciliação pode restaurar sessões ou contas já desligadas. A versão anterior recusa um journal que inclui a 022. A cópia descartável 021 e o preflight exato do EF-03 foram ensaiados separadamente. Os recuos anteriores estão nas entregas EF-02 e EF-03.
