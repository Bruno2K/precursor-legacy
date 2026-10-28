# SPEC-002 — Isolamento de falhas entre etapas do worker

Status: implementada e validada localmente; integração acompanhada na PR da Sprint 01.
Autorização: solicitação de Bruno em 27/10/2026.
Acompanhamento: [Sprint 01 no Notion](https://app.notion.com/p/407678e54c8d81e7896edc9a6b89dac7).
Baseline: 9560178a212645ddfb32063b5ab344b9ed00e515.

## Problema e objetivo

Um try único agrupa aplicação da inbox, processamento de recebidos e entrega da outbox. A primeira rejeição impede executar as etapas seguintes. Estas processam registros duráveis distintos e devem manter progresso independente.

## Requisitos e critérios de aceite

- AC1: preservar ordem applyInbox → processIncoming → deliverOutbox, uma execução de cada por ciclo, inclusive após rejeição anterior.
- AC2: reportar cada rejeição com o erro original e um nome de etapa estável, sem incluir payload de mensagens no log.
- AC3: múltiplas rejeições são reportadas individualmente; ciclos posteriores continuam.
- AC4: o mutex cobre o ciclo inteiro, impedindo sobreposição mesmo após falha de uma etapa.
- AC5: stop aguarda todas as etapas do ciclo em andamento, inclusive quando a etapa anterior falhou.
- AC6: falha do observador de erro não deve interromper as etapas seguintes nem deixar o worker preso; logs de runtime continuam omitindo CONFLICT esperado.

## Plano / TASK-002

1. Acrescentar teste dedicado ao worker com falhas persistentes e múltiplas rejeições.
2. Isolar try/catch por etapa preservando finally do ciclo.
3. Passar o nome da etapa como segundo argumento de onError; consumidores de um argumento continuam compatíveis.
4. Acrescentar stage ao log worker_failed, sem conteúdo de erro sensível.
5. Verificar mutex/parada, suíte e regressão Docker.

## Invariantes, risco e reversão

Não alterar locks, SQL, estados da outbox ou autenticação. Um erro na inbox não autoriza reenviar saída uncertain. Retorno por commit sem migration. Observador de erro é best-effort; se falhar, continuar o processamento.

## Limite e próxima sprint

Esta alteração contém o bloqueio entre etapas. Um registro problemático ainda pode bloquear sua própria etapa. Retry persistido, quarentena, reprocessamento auditável e saudação atômica dependem de especificação de persistência na Sprint 02. Não declarar recuperação completa de mensagens.

Evidência: [Sprint 01](../verification/SPRINT-01.md).
