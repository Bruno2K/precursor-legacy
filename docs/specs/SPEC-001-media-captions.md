# SPEC-001 — Legenda consistente no envio de mídia

Status: implementada e validada localmente; integração acompanhada na PR da Sprint 01.
Autorização: solicitação de Bruno em 27/10/2026.
Acompanhamento: [Sprint 01 no Notion](https://app.notion.com/p/407678e54c8d81e7896edc9a6b89dac7).
Baseline: 9560178a212645ddfb32063b5ab344b9ed00e515.

## Problema e objetivo

O serviço valida descfile e grava msgcaption, mas omite caption ao construir o payload do provedor. A legenda fica vazia na outbox. A intenção persistida e o histórico devem representar o mesmo conteúdo.

## Requisitos e critérios de aceite

- AC1: a legenda validada atravessa o serviço, o adaptador de mídia e enqueue sem alteração, incluindo Unicode e quebras de linha.
- AC2: ausência de descfile mantém legenda vazia no payload e no histórico.
- AC3: mesma chave e conteúdo produzem uma intenção e um histórico; legenda diferente com mesma chave gera CONFLICT sem modificar o original.
- AC4: falha na escrita do histórico desfaz a intenção na mesma transação.
- AC5: autorização sob lock, MIME, chave de idempotência e contratos públicos permanecem compatíveis.

## Plano / TASK-001

1. Reproduzir AC1/AC2 no serviço real, usando enqueue real com banco simulado transacional.
2. Incluir caption no argumento de createMediaRequest.
3. Atualizar a asserção antiga que legitimava caption vazio.
4. Validar duplicidade, conflito, rollback e autorização.
5. Executar testes direcionados, check e CI com regressão Docker.

## Risco, reversão e exclusões

Não há migração ou atualização de dependência. Reversão por commit; mensagens enviadas anteriormente não são corrigidas. Testes simulam banco e não homologam o broker. Sem upload externo, envio real ou implantação.

Evidência: [Sprint 01](../verification/SPRINT-01.md).
