# Sprints de estabilização

A execução segue o [Agentic Workflow](https://app.notion.com/p/3e0678e54c8d81e38dd1c133f795b022): PLAN → SPECIFY → GROUND → EXECUTE → VALIDATE → REVIEW → PR/CI → MERGE → SYNCHRONIZE. Notion registra intenção/estado; GitHub registra código, histórico e CI. Nenhum prazo ou compromisso comercial é inferido.

## Baseline reconciliada

Revisão de 27/10/2026 sobre 9560178: monólito modular com CI remota aprovada em Node 22/24 e Docker. O histórico anterior do Notion descreve etapas locais; preservá-lo como histórico, sem tratá-lo como estado atual. Produção e broker não foram homologados.

## Sprint 01 — Consistência de mídia e progresso do processamento

Estado: implementada e validada localmente, branch fix/sprint-01-message-reliability; integração depende de review e CI da PR.
Escopo: [SPEC-001](specs/SPEC-001-media-captions.md) / TASK-001 e [SPEC-002](specs/SPEC-002-worker-stage-isolation.md) / TASK-002.
Gate: critérios de aceite, testes direcionados, npm run check, regressão Docker, diff revisado e PR com CI verde. Publicação de branch não equivale a merge. [Evidências](verification/SPRINT-01.md).
[Acompanhamento no Notion](https://app.notion.com/p/407678e54c8d81e7896edc9a6b89dac7).

## Sprint 02 — Recuperação durável (planejada)

Dependência: revisar resultado da Sprint 01.
Criar spec antes do código para tentativas por registro, backoff, quarentena e reprocessamento auditável. Persistir saudação e consumo da entrada na mesma transação. Definir chaves de deduplicação e migração aditiva, com ensaio de banco e falhas/reinício.
Gate proposto: entrada confirmada recuperável, registro problemático isolado e resposta automática sem janela entre commit e enqueue. Não reenviar envios uncertain automaticamente.
Sem alteração de schema ou implementação nesta sprint atual.

## Sprint 03 — Proxy e autorização (planejada)

Definir spec com topologia e proxies confiáveis antes de alterar o login. Testar clientes independentes, cabeçalhos forjados e acesso direto. Corrigir teste de inventário que procura socket.on na entrada appMaria.js, exigindo conjunto não vazio de handlers reais.
Gate proposto: limites coerentes com topologia suportada e inventário verificável de comandos. Decisões de autenticação e rollout devem ser explícitas.

## Sprint 04 — Operação e capacidade (planejada)

Propor escopo a partir do estado real: progresso/atraso do worker, métricas de fila, runbook de uncertain e paginação de históricos. Definir volume e cenários antes de prometer capacidade; leituras sobre fixtures não representam escala produtiva.

## Restrições e fechamento

Preservar MariaDB, Ótima, contratos legados e monólito modular. Sem microserviços, upgrades oportunistas, dados produtivos, envio real ou deploy. Usar ambiente Docker de teste separado. Não editar migrações aplicadas.

Ao fechar cada PR: registrar testes/limites e CI, sincronizar Notion e reavaliar próximo incremento. Merge segue revisão e aceite; não alterar estratégia ou ampliar produto silenciosamente.
