# Ensaio da recepção na agenda Retorna

Use somente a base descartável do ensaio e o Retorna local. O painel mostra até 50 reservas visíveis nos próximos sete dias da agenda clínica e até 50 exceções em aberto. A recepção vê reservas próprias ou de conversas atribuídas. A supervisão vê as reservas do seu escopo e pode assumir itens sem reserva identificada. A reserva vinculada e suas exceções seguem a transferência feita em **Atendimentos em andamento**.

## Abrir a demonstração local

Com as dependências instaladas e uma instância descartável de MariaDB, rode os comandos abaixo. O fixture cria somente dados fictícios em uma base vazia com nome fixo, usa números reservados para ficção e mantém o servidor restrito à máquina local. O servidor de demonstração mantém envios desligados e não inicia workers. Use uma senha descartável para esse exercício. O script guarda apenas seu hash no banco, não imprime a senha e encerra ao receber Ctrl+C ou após 30 minutos.

```bash
docker run --rm -d --name retorna-ensaio-304 \
  -e MARIADB_ALLOW_EMPTY_ROOT_PASSWORD=1 -e MARIADB_DATABASE=prec304_fixture \
  -p 127.0.0.1:32804:3306 mariadb:11.8.6
docker logs -f retorna-ensaio-304
# Saia da visualização dos logs com Ctrl+C quando o servidor estiver pronto na porta 3306.
read -rsp 'Senha descartável de pelo menos 20 caracteres: ' retorna_demo_password
printf '\n'
COOKIE_SECURE=false PREC304_MARIADB_PORT=32804 PREC304_DEMO=true PREC304_DEMO_PASSWORD="$retorna_demo_password" \
  node test/agenda-pilot.test.cjs
unset retorna_demo_password
docker stop retorna-ensaio-304
```

Abra o endereço local que o script indicar. Use o login fictício `ensaio-a` ou `ensaio-b` na entrada da recepção e `ensaio-gestao` na entrada da supervisão, com a senha escolhida. A agenda também pode ser aberta pela navegação da recepção com a sessão de supervisão.

## Sessão guiada

1. Entre como `ensaio-a` e abra **Agenda → Acompanhamento de confirmações**. Confira **Confirmada**, **Pendente** e **Cancelada** em **Próximos horários**. Abra um item pelo botão **Abrir reserva**. Para confirmar manualmente uma reserva futura, revise identidade e autoridade pelo procedimento da clínica, marque a conferência e clique em **Confirmar manualmente**.
2. Em **Exceções para a recepção**, confira **Sem resposta**, **Falha**, **Resultado incerto**, **Oposição registrada** e **Piloto pausado**. Na indisponibilidade do canal, continue pela agenda oficial e pelo procedimento administrativo autorizado da clínica. Antes de concluir uma exceção, registre a conferência na tela. Resultado incerto exige reconciliação humana antes de qualquer tentativa. Concluir a exceção não altera a reserva.
3. Entre como `ensaio-gestao` para **Assumir triagem** de um item sem reserva identificada. Para pedidos de cancelamento ou remarcação com reserva visível, abra a reserva, faça a conferência e use o controle correspondente da agenda. Depois volte à fila e conclua o tratamento. Para transferir um atendimento, use o controle de **Atendimentos em andamento**. Atualize o acompanhamento nas duas sessões de recepção e confira que só a nova responsável pode agir no item.
4. Como supervisão, abra **Permissão e oposição do contato** na reserva pendente, confira destino e autoridade e selecione a origem e a decisão. No ambiente isolado, use **Retomar ensaio**. Na recepção responsável, **Preparar lembrete** cria somente o job da outbox. A supervisão pode **Pausar lembretes** novamente. A autorização do contato, a confirmação da reserva e o estado do lembrete são decisões separadas.

Para verificar visibilidade, transferência, encerramento concorrente e preparo da outbox por HTTP sem abrir o navegador, execute `PREC304_MARIADB_PORT=32804 node --test test/agenda-pilot.test.cjs` em outra base descartável vazia com as mesmas opções. As falhas, o resultado incerto e as respostas da demonstração são estados sintéticos de fixture. O fluxo com a conta oficial permanece fora do ensaio.
