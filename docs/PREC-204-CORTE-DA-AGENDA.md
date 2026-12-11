# PREC-204 · Ensaio de corte da agenda nativa

## Contratos e aceites

A agenda usa a trava da linha do profissional na criação, remarcação e aplicação de bloqueios. Criação e alterações registram ator, ação, ID interno e horário. Uma tentativa que encontra bloqueio ou reserva grava só o ator, o profissional e o tipo do conflito em `app_audit`. O evento de conflito é gravado após o rollback da tentativa. Falha ao gravar esse evento gera um diagnóstico técnico e mantém o 409. A criação idempotente recupera a reserva vigente sem repetir auditoria de criação. A mesma chave com uma intenção diferente continua em conflito.

Em **Agenda → Gerenciar reservas → Ver prévia administrativa**, a interface revalida o acesso e consulta a revisão atual. A prévia usa o mesmo intervalo e fuso da agenda, inclusive quando o fim cai no dia ou ano seguinte. A criação, os eventos de revisão e a prévia são operações da agenda. Estado, confirmação de comunicação, fila de saída e recibos de entrega têm ciclos separados. Este recorte registra a prévia para conferência administrativa no próprio app.

O ensaio local documentado pelo teste `test/agenda-cutover.test.cjs` usa MariaDB descartável, dados sanitizados, dois logins reais de recepção, fuso de host diferente do fuso da clínica e um processo real do app. Verifica o ledger 007, aplica 008–010 pelo mesmo CLI do app, roda `status` e repete `migrate`. Compara o journal anterior e as linhas de CRM, atendimentos, fila e histórico. Exercita carteira, leitura do CRM e histórico pelo Socket.IO. Na mesma oferta, obtém 200/409. Após encerrar o processo com SIGTERM e iniciar outro, confere reserva e bloqueio persistidos, a permissão do ator e os retries. Remarca e cancela a reserva e confirma que a chave inicial devolve a revisão vigente. Inbox, outbox e recibos ficam vazios.

Antes de ativar a agenda em uma cópia restaurada, reconcilie por profissional os IDs e os intervalos UTC de reservas e bloqueios, os estados e as revisões, e valide as mesmas janelas na data local. Numa origem em 007, as tabelas de agenda entram vazias e o fuso aguarda configuração. Em uma base que já tem agenda nativa, compare as contagens agrupadas por estado e os registros autorizados selecionados antes e depois da migração. Registre discrepâncias na conferência de corte e mantenha a ativação suspensa enquanto houver divergência.

## Janela de migração autorizada na VPS

O [wrapper versionado](../scripts/vps-deploy.sh) usa o checkout `/srv/apps/precursor-legacy`, exige `main` limpa e o SHA alvo na ponta de `origin/main`. Em `/srv/infra/vps-managed/precursor`, o serviço é `app` no projeto `vps_precursor`, com `compose.yaml` e `baileys.override.yaml`. O wrapper valida os arquivos em uso, constrói a imagem e recria o serviço. A execução do migrador exige uma ação dedicada. O disparo manual de `quality.yml` apenas verifica a instalação existente. O valor efetivo de `VPS_DEPLOY_ENABLED`, as versões Compose e MariaDB da VPS, o contexto de build, o ambiente resolvido do serviço e o estado real do banco ficam para conferência autorizada no destino.

1. Antes do merge, coloque o deploy automático em espera e confirme que não há execução concorrente ou enfileirada. Combine janela, responsável e plano de recuperação. Registre o SHA ativo, o SHA candidato aprovado, a identificação das imagens e o resultado do `status` do banco. Confirme os dois arquivos Compose e o projeto pelos rótulos do container, e valide a configuração com `config --quiet`. Confirme que o build de `app` usa de fato o checkout candidato e que a execução avulsa usa a mesma configuração de banco de `app`.
2. Valide um backup e sua restauração em destino isolado. Se o corte exigir uma posição consistente sem escritas, pause entradas e mantenha o app anterior parado desde o backup de corte. Preserve apenas os resultados sanitizados da conferência. Na cópia, teste 007→010 e o acesso legado. Para a agenda nativa, confronte o inventário de reservas e bloqueios antes da ativação.
3. Em janela autorizada, prepare a imagem candidata correspondente ao SHA aprovado. Pare o serviço `app` antes de aplicar as migrações e confirme que não há outro app ou worker ativo conectado à mesma base. Execute o migrador da imagem candidata com o entrypoint substituído. O processo avulso só executa o CLI de migração, enquanto o serviço de atendimento aguarda parado.
4. Confira `status`, checksums, estrutura e o inventário reconciliado. A versão candidata também consulta o ledger e a estrutura ao iniciar, antes de ouvir HTTP ou iniciar workers. Suba somente a imagem candidata. Confirme prontidão, um único serviço ativo e o fluxo sintético da recepção. A ativação operacional e o retorno da automação dependem da conferência local e da autorização de Bruno.
5. Se algum passo falhar, mantenha o corte suspenso. Preserve os logs sanitizados e o backup. A versão 007 do migrador e da pré-verificação rejeita entradas 008–010 desconhecidas no journal. Mantenha a versão anterior parada nesse banco migrado. Para retorno, use um destino compatível recuperado sob plano autorizado, com verificação e reconciliação das escritas. Examine qualquer DDL parcial antes de tentar retomada pelo [migrador versionado](MIGRACOES.md).

Sequência de referência para os passos 3 e 4 após todas as precondições, inclusive verificação do contexto candidato e do backup no destino. Execute uma etapa por vez e confira o resultado antes de avançar.

```bash
cd /srv/infra/vps-managed/precursor
compose=(sudo -n docker compose -p vps_precursor -f compose.yaml -f baileys.override.yaml)
"${compose[@]}" config --quiet
"${compose[@]}" build app
"${compose[@]}" stop app
"${compose[@]}" ps --all app
"${compose[@]}" run --rm --no-deps --entrypoint node app scripts/database.cjs status
"${compose[@]}" run --rm --no-deps --entrypoint node app scripts/database.cjs migrate
"${compose[@]}" run --rm --no-deps --entrypoint node app scripts/database.cjs status
# Confira o inventário e a imagem candidata antes de iniciar.
"${compose[@]}" up -d --no-deps --no-build --wait --wait-timeout 120 app
"${compose[@]}" ps app
```

## Próxima etapa de massa sintética

`scripts/seed-local.cjs` é a referência local para contas e fila fictícia. O utilitário valida o alvo `larmaria_local`, a topologia local e `ENABLE_PROVIDER_SENDS=false`. Para o cenário separado, use `LOCAL_TEST_MODE=true` e `ENABLE_PROVIDER_SENDS=false`, perfis de navegador distintos e uma base descartável. O fluxo Compose local já aplica essas duas configurações. Os testes deste ensaio usam suas próprias fixtures e a massa separada permanece pendente antes do PR conjunto.
