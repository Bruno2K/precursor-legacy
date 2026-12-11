# Solicitações e autorização na recepção

A migração 007 acrescenta `app_attendance_requests` e um índice para validar no banco que o contexto pertence à sessão. Cada solicitação tem ID, intenção, estado, próxima ação, desfecho e revisão. O vínculo paciente–contexto é opcional durante revisão manual e é imutável depois de confirmado para a solicitação.

A intenção pode ser primeira consulta, retorno, remarcação, cancelamento, dúvida ou passagem humana. Uma solicitação aberta tem próxima ação. Uma solicitação resolvida ou cancelada guarda seu desfecho. O desfecho é administrativo. Um pedido diferente na mesma conversa, inclusive do mesmo paciente com a mesma intenção, recebe outra chave de operação.

## HTTP e fila

As rotas usam o cookie da aplicação. As escritas exigem origem autorizada. Use o `sessionId` da conversa e o `requestId` devolvido pela API. O servidor verifica a atribuição vigente em transação. Supervisão e gestão podem acessar qualquer sessão ativa. Quando a sessão é encerrada, uma solicitação aberta continua aberta e sai da responsabilidade atribuída. Supervisão consegue continuar a tratá-la pela fila de encerradas.

| Rota | Contrato |
| --- | --- |
| `GET /api/conversations/:sessionId/requests?after=…` | Página com até 50 solicitações. Inclui IDs da sessão e solicitação, estado, revisão, responsável atual e próxima ação. |
| `POST /api/conversations/:sessionId/requests` | Envie `operationId` UUID v4 criado por decisão, `intent` e `contextId` conferido ou `reviewReason`. Repita o mesmo UUID e os mesmos campos em um retry. Usar esse UUID com outra decisão dá conflito. |
| `GET /api/conversations/:sessionId/requests/:requestId` | Acrescenta intenção, desfecho e estado da identidade quando permitido. Após revogação, a projeção contém o ID e a ação de revisão, com os campos da identidade omitidos. |
| `PATCH /api/conversations/:sessionId/requests/:requestId` | Envie a `revision` exibida e `nextAction` ou `outcome`. Supervisão pode acrescentar `contextId` conferido em uma solicitação sem vínculo de sessão ativa. Conflito pede atualização da tela. |
| `GET /api/attendance-requests/pending-closed?after=…` | Fila somente para supervisão e gestão com as solicitações abertas de sessões encerradas. |
| `GET /api/attendance-requests/review?after=…` | Fila da supervisão com revisões, passagens humanas, retomadas e pendências de sessões encerradas. |

O cursor `after` vem da resposta anterior. A fila recebe projeções administrativas sem nomes ou telefones. O Socket.IO legado continua sendo a via de transferência e encerramento. A interface pode usar os eventos de sessão existentes para atualizar as projeções HTTP. O acesso anterior perde validade após a transferência.

As intenções são `first_appointment`, `follow_up`, `reschedule`, `cancellation`, `question` e `human_handoff`. As ações abertas são `review_identity`, `review_authority`, `work_request`, `follow_up` e `human_handoff`. O desfecho `handled`, `answered` ou `handed_off` resolve. `withdrawn` ou `duplicate` cancela. Uma solicitação sem autoridade conferida pode seguir em revisão administrativa, ser encaminhada a uma pessoa ou ser cancelada. `identity_unconfirmed` e `authority_unconfirmed` exigem contexto ausente na criação. `off_hours` e `human_handoff` são motivos que podem acompanhar um contexto verificado.

As rotas de contexto expõem os casos de uso do [PREC-102](PREC-102-IDENTIDADE.md). A coleção retorna referências internas dos vínculos conferidos na sessão. A consulta explícita de uma referência usa `GET /api/conversations/:sessionId/patient-contexts/:contextId`. Supervisão pode usar `POST` na coleção para resolver e `POST` nos caminhos `/:contextId/contact-correction` e `/:contextId/retirement` para corrigir ou retirar.

## Integração com PREC-105

A [interface e o procedimento da recepção](PREC-105-REVISAO-E-HOMOLOGACAO.md) usam os contratos acima. A interface mantém a chave de operação até receber uma resposta definitiva, pede a escolha explícita do contexto e obtém confirmação de supervisão para alterações de identidade. Autoridade revogada permanece histórica. Uma revisão incorreta em solicitação já vinculada exige cancelamento pela supervisão e um novo pedido conferido. Para identidade ambígua, horário externo ou passagem humana, os motivos registram a necessidade de intervenção. A interface e o procedimento da clínica definem como a recepção recebe e trata essas pendências.

O serviço bloqueia sessão, solicitação e paciente antes de validar a revisão de autoridade da escrita. A auditoria registra ator, ação, ID interno e horário. A transferência e o encerramento usam a auditoria de sessão existente. Nenhuma projeção usa endereço telefônico como identificador de paciente.
