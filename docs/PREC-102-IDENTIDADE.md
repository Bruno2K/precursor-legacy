# PREC-102 · Identidade de paciente e vínculo de contato

O modelo opera na instalação de uma clínica. A identidade de paciente é um UUID interno com nome de exibição administrativo. A migração 006 adiciona quatro tabelas pelo executor versionado. O CRM, o telefone principal e as conversas do legado continuam em suas tabelas originais. Um atendimento sem contexto continua operável pelo fluxo legado.

| Tabela | Registro |
| --- | --- |
| `app_patients` | Identidade estável, com nome de exibição e data de criação. |
| `app_patient_contacts` | Endereço telefônico normalizado e imutável. Telefones iguais representam o mesmo endereço. |
| `app_patient_contact_links` | Revisão da autoridade de um paciente em um endereço. Registra o papel (`self` ou `representative`), a finalidade administrativa de agendamento, a supervisão que conferiu, a data e eventual revogação ou revisão anterior. |
| `app_conversation_patient_contexts` | Seleção explícita de paciente e da revisão conferida em uma sessão. Pode haver um contexto ativo por paciente na sessão e pacientes diferentes na mesma sessão. Retirar um contexto preserva o registro anterior. |

Dois pacientes podem compartilhar um endereço com autoridades independentes. Corrigir ou retirar a autoridade de um paciente mantém as seleções históricas ligadas à revisão original e deixa os vínculos dos demais pacientes no endereço intactos. A transferência preserva o ID da sessão. O encerramento move a sessão para o histórico do legado e preserva seus contextos na base.

## Contrato interno

Os casos de uso em `src/modules/patients` recebem o pool e o ator autenticado no servidor. A consulta verifica a sessão ativa sob bloqueio na mesma transação. Um operador precisa ser o responsável atual. Gestão e supervisão podem conferir e corrigir. A aplicação deve apresentar a escolha ao revisor e obter confirmação explícita antes de passar `reviewed: true`.

- `resolveContext(db, actor, { sessionId, contextId, expectedMobile, relationship, reviewed, patientId | displayName })` grava a decisão da supervisão. Aceita um paciente selecionado por ID ou o nome de uma nova identidade. O `contextId` é um UUID v4 da operação. Uma repetição equivalente retorna o contexto conferido que ainda estiver vigente. A sessão fornece o telefone, comparado ao telefone conferido e normalizado pelo utilitário vigente. Um paciente já vinculado ou uma revisão com papel diferente exige tratar explicitamente o conflito.
- `readContext(db, actor, { sessionId, contextId })` consulta um contexto selecionado. Retorna `null` para ausência ou retirada, `review_required` com o ID do contexto para autoridade revogada ou telefone divergente, ou `verified` com os IDs e os campos administrativos mínimos. O acesso à sessão de outra pessoa e a sessão encerrada retornam `FORBIDDEN`.
- `correctContact(db, actor, { sessionId, contextId, contactLinkId, replacementMobile, relationship, reviewed })` exige a revisão que está sendo corrigida. Revoga a revisão atual e, quando houver telefone de substituição, registra uma nova revisão do mesmo paciente. O valor explícito `null` em `replacementMobile` revoga sem registrar uma substituição. Se a sessão passar a exigir nova seleção, a supervisão retira o contexto anterior e confirma outro com novo UUID. Nenhum histórico é transferido entre pacientes.
- `retireContext(db, actor, { sessionId, contextId, reviewed })` retira uma seleção equivocada de uso futuro e permite resolver outra em uma operação explícita. A autoridade conferida do paciente tem seu próprio ciclo.

As mutações e a auditoria mínima usam a mesma transação. O bloqueio da sessão serializa transferência, encerramento e gravações de contexto. O bloqueio do paciente serializa alterações de sua autoridade em sessões diferentes. Chaves únicas impedem contextos duplicados ativos e mais de uma revisão ativa para o par paciente e endereço. A chave estrangeira composta impede associar um contexto à autoridade de outro paciente.

## Integração com PREC-103 a PREC-105

- PREC-103 pode referenciar `contextId` como chave estável da seleção. Deve validar a sessão, o paciente e a revisão vigente dentro da transação da ação que depender deles. A leitura isolada do contexto não dá autorização para uma escrita posterior.
- PREC-104 deve transportar o ator a partir da sessão autenticada e revalidar atribuição no serviço. Use identificadores internos na auditoria. Preserve as referências históricas quando um contexto ou autoridade sair de uso. Qualquer leitura histórica deve aplicar a política de acesso da equipe.
- PREC-105 deve obter confirmação explícita do paciente e da autoridade para a finalidade proposta. Encaminhe ausência, ambiguidade, correção de identidade e autoridade revogada para revisão. Evite procurar ou expor possíveis pacientes pela coincidência do número. A autoridade administrativa desta fase é independente de eventual permissão para mensagens.
- O módulo tem entrada programática. A interface de atendimento pode chamar os mesmos casos de uso na integração do sprint e deve enviar uma seleção de contexto explícita.
