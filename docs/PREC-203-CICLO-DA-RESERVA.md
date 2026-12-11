# PREC-203 · Alterações e presença na agenda

Em **Agenda → Gerenciar reservas**, abra a reserva da data e profissional exibidos. Os horários ocupados continuam visíveis na agenda. As ações e o histórico aparecem apenas para quem pode tratar aquela reserva.

- **Remarcar** usa a duração gravada e uma nova oferta do mesmo profissional. A revisão anterior permanece no histórico com o intervalo antigo e o novo. A reserva volta a **Agendada**. Uma eventual confirmação futura deve apontar para a revisão atual. Uma tentativa recusada mantém o horário anterior.
- **Cancelar** exige um motivo administrativo da lista. A vaga é liberada quando a gravação da revisão e do evento é confirmada. Reenviar o mesmo cancelamento com a revisão de origem e o mesmo motivo recupera o resultado gravado. Um pedido pode receber uma nova reserva após o cancelamento. A reserva cancelada fica no histórico.
- **Lançar presença** registra **Realizada** ou **Falta** após o fim previsto. A supervisão pode corrigir um lançamento existente para o outro desfecho, indicando erro no lançamento. A correção conserva o vínculo, o horário e o lançamento anterior. Uma nova reserva é uma ação separada.

Na conversa ativa, o atendimento precisa estar atribuído à pessoa que opera a reserva, ou sob supervisão. Uma reserva de conversa encerrada pode ser tratada pela supervisão. Para uma reserva de balcão, o ator que a criou ou a supervisão pode tratá-la. A remarcação de reserva vinculada também revalida a autoridade do paciente. Cancelamentos e desfechos preservam o paciente já registrado na reserva. As verificações são repetidas na transação mesmo se a página já estiver aberta.

## API e persistência

As ações HTTP usam a sessão autenticada e origem autorizada.

| Rota | Dados |
| --- | --- |
| `GET /api/agenda/bookings/:bookingId` | Revisão, estado, intervalo e eventos administrativos autorizados. |
| `GET /api/agenda/bookings/:bookingId/rescheduling-offers?date=AAAA-MM-DD` | Ofertas pela duração original, retirando apenas a própria ocupação da comparação. |
| `POST /api/agenda/bookings/:bookingId/reschedule` | `revision` e `startMs` ofertado. |
| `POST /api/agenda/bookings/:bookingId/cancel` | `revision` e `reason` administrativo. |
| `POST /api/agenda/bookings/:bookingId/attendance` | `revision`, `status` igual a `completed` ou `no_show` e, para corrigir, `reason: attendance_record_error`. |

A migração 010 inicia as reservas existentes como agendadas na revisão 1. Nas alterações, a transação aplica a trava de capacidade do mesmo profissional, grava a atualização, o evento e a auditoria juntos, e retorna 409 se a revisão ou a oferta mudou. A repetição da chave original recupera o mesmo ID com a revisão, o estado e o intervalo vigentes. A consulta devolve o histórico das alterações autorizadas. A agenda geral mantém apenas a projeção do intervalo ocupado. A trilha registra ator, entidade, ação, revisão, instantes, estado e motivo estruturado.

Valide 010 em MariaDB isolado antes de liberar a versão que usa a tabela de eventos. A homologação do corte e a instrumentação do fluxo completo ficam no PREC-204.
