# Sprint 01 — Evidências

Estado: verificações em andamento; não declarar conclusão ou merge.
Baseline: 9560178a212645ddfb32063b5ab344b9ed00e515.
Specs: [SPEC-001](../specs/SPEC-001-media-captions.md), [SPEC-002](../specs/SPEC-002-worker-stage-isolation.md).
[Acompanhamento](https://app.notion.com/p/407678e54c8d81e7896edc9a6b89dac7).

## Plano de verificação

1. Testes de mídia: payload/histórico, Unicode, vazio, duplicidade, conflito e rollback.
2. Testes de worker: falha persistente, múltiplas falhas, erro no observador, ordem, mutex e stop.
3. npm run check.
4. Regressão Docker local com nome/volume/porta exclusivos; CI repete integração em ambiente limpo.
5. Revisar diff e publicar PR/CI, registrando resultado efetivo.

## Limites

Testes de serviço com banco simulado não demonstram comportamento do provedor. Sem produção, envio externo ou alteração do Docker já existente. Recuperação por registro e saudação durável permanecem na Sprint 02.
