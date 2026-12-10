# Sprint 01 — Evidências

Implementação e validação local concluídas em 27/10/2026, sem merge ou implantação nesta evidência.
Baseline: 9560178a212645ddfb32063b5ab344b9ed00e515.
Specs: [SPEC-001](../specs/SPEC-001-media-captions.md), [SPEC-002](../specs/SPEC-002-worker-stage-isolation.md).
[Acompanhamento e PR/CI](https://app.notion.com/p/407678e54c8d81e7896edc9a6b89dac7).

## Comportamento e rastreabilidade

- SPEC-001 AC1/AC2: legenda Unicode/com quebra de linha e legenda omitida correspondem no payload da outbox e histórico; teste executa serviço, adaptador e enqueue reais com banco transacional simulado.
- SPEC-001 AC3: repetição mantém um registro/intenção; alteração com mesma chave gera CONFLICT e preserva original.
- SPEC-001 AC4/AC5: falha no histórico desfaz intenção; autorização sob lock permanece coberta pelo teste modular existente.
- SPEC-002 AC1/AC2/AC3: falha persistente de cada etapa não impede as seguintes; erro original e etapa são reportados, inclusive em múltiplas falhas e em ciclos posteriores.
- SPEC-002 AC4/AC5: mutex e stop continuam abrangendo o ciclo inteiro após falha anterior.
- SPEC-002 AC6: observador de erro que lança exceção não interrompe filas independentes. Runtime registra event/stage/code, sem payload e preservando filtro de CONFLICT.

## Evidência executada

1. Antes da correção, a nova suíte reproduziu legenda vazia e interrupção das etapas seguintes; o teste de parada ficou sem progresso porque incoming nunca era alcançado.
2. Após a correção, os seis testes novos passaram. Os testes modulares e de lifecycle também passaram na execução completa.
3. npm run check em Node v22.23.2: 257 testes aprovados, zero falhas; lint, formatação, arquitetura (73 arquivos/160 dependências), CSS e higiene aprovados.
4. npm ci: lockfile preservado, 384 pacotes auditados, zero vulnerabilidades reportadas nessa instalação. Sem upgrades de dependências.
5. Imagens runtime/verification construídas com sucesso. Regressão completa em MariaDB 11.8.6 aprovada: dez roteiros, incluindo envio/campanhas, permissões, concorrência, importação, histórico, catálogo, módulos, staging e disponibilidade. A conferência de mídia verifica legenda Unicode no payload e histórico reais, repetição e conflito via Socket.IO.
6. Ensaio de leitura com fixtures: 100 requisições de prontidão, 60 de sessão e 20 de relatório, zero erros. Isso é regressão local, não capacidade produtiva.
7. Diff revisado contra as specs; nenhuma alteração de schema, contrato público ou dependência. git diff --check e repository:check aprovados.

As primeiras execuções sob restrição de rede local falharam em testes HTTP/fetch. Reexecutado com permissão para conexões locais, sem alterar ou desativar testes: suíte completa aprovada. Não atribuir esses erros ao comportamento corrigido nem contar a tentativa inicial como sucesso.

Logs locais ignorados pelo Git: .local/sprint01-check.txt, .local/sprint01-regression.txt e .local/sprint01-docker-build.txt. CI reproduz check em Node 22/24 e regressão Docker em ambiente limpo; o estado remoto deve ser conferido na PR, não inferido dos logs locais.

## Reprodução Docker isolada

O ambiente local existente larmaria-v2-local foi preservado. Foi usado projeto larmaria-sprint01, volume e imagens exclusivos, gateway em 127.0.0.1:18085 e ENABLE_PROVIDER_SENDS=false.

Após node scripts/prepare-docker.cjs, o override local .local/sprint-compose.yml contém apenas:

```yaml
services:
  app:
    image: larmaria-sprint01:runtime
  setup:
    image: larmaria-sprint01:runtime
  verification:
    image: larmaria-sprint01:verification
  gateway:
    ports: !override ['127.0.0.1:18085:8085']
```

```powershell
docker compose -p larmaria-sprint01 -f compose.yml -f .local/sprint-compose.yml build app verification
docker compose -p larmaria-sprint01 -f compose.yml -f .local/sprint-compose.yml up -d --wait
docker compose -p larmaria-sprint01 -f compose.yml -f .local/sprint-compose.yml --profile verification run --rm --no-deps verification node scripts/test-regression-local.cjs
docker compose -p larmaria-sprint01 -f compose.yml -f .local/sprint-compose.yml stop
```

Exige Docker Compose com suporte a !override. Não usar down -v; preservar o banco existente. Nenhum segredo integra esta documentação.

## Riscos remanescentes e revisão

Uma falha persistente ainda pode bloquear registros dentro da própria etapa. A saudação continua fora da transação de consumo da entrada. Recuperação por registro e saudação durável permanecem na Sprint 02. O observador de erros é best-effort; sua própria falha é suprimida para preservar progresso. Um observador que nunca resolve ainda pode atrasar o ciclo, como qualquer etapa sem conclusão.

Não foi efetuada homologação com broker, envio externo, acesso produtivo, correção retroativa de mensagens ou implantação. Não declarar recuperação completa, exactly-once ou escala produtiva. Reversão por commits, sem migration de dados.
