# Despacho simulado de lembretes da agenda Retorna

`agenda.reminders.prepare` recebe a reserva e a revisão atual pela camada interna de agenda. A outbox registra uma chave por reserva, revisão e tipo e guarda somente referências internas. A consulta mantém seu estado e continua sendo a fonte oficial. Cada revisão oferece uma única tentativa programada. Uma revogação seguida de nova autorização também invalida o job anterior.

`runSimulator` só aceita transporte simulado explícito, modo de teste e envios externos desativados. Nenhum worker de produção agenda ou entrega esse endpoint. A outbox legada continua com seus endpoints conhecidos. Para o piloto real, a instalação precisa desativar os caminhos legados de envio e confirmar os controles de saída no serviço que efetivamente atende a clínica.

O dispatcher persiste a tomada do job e imediatamente revalida a revisão da reserva, o horário da clínica, a versão da política, o vínculo vigente, a autorização e a oposição em uma transação. A avaliação da janela usa o fuso da agenda. Se a tentativa perder o horário previsto por 30 minutos ou mais, exige revisão humana. Uma reserva já iniciada nunca gera tentativa. Controle de janela e aprovação do template no simulador representam verificações que deverão ser comprovadas com o provedor para o piloto real.

| Resultado na outbox | Próxima ação                                                                                                                                 |
| ------------------- | -------------------------------------------------------------------------------------------------------------------------------------------- |
| `pending`           | Aguardar horário ou processar quando a revisão ficar obsoleta.                                                                               |
| `suppressed`        | A recepção consulta o motivo, por exemplo, pausa, janela, oposição, falta de vínculo ou revisão antiga, e decide pelo procedimento aprovado. |
| `accepted`          | O simulador aceitou. Guarda a referência retornada pelo transporte. Entrega, leitura e confirmação da reserva têm estados próprios.          |
| `failed`            | O simulador declarou rejeição definitiva. Encaminhar à recepção.                                                                             |
| `uncertain`         | Houve timeout, resposta inconclusiva ou interrupção após a tomada do job. A recepção deve reconciliar antes de repetir qualquer contato.     |

A pausa e a revogação impedem novas tentativas. Se o despacho já tomou os bloqueios e chamou o transporte, a alteração aguarda o término da tentativa limitada. Um reinício com job tomado classifica o resultado como incerto. A operação externa jamais é repetida automaticamente. O contrato para a tela de exceções é o estado e código da outbox mais a referência à reserva e revisão. Correlação de respostas e fila operacional pertencem às próximas fatias.
