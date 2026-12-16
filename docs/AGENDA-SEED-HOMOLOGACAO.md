# Seed de homologação da agenda Retorna

Use uma base exclusiva de homologação com dados fictícios e acesso restrito à equipe. Prepare e confira a imagem e o banco conforme o [ensaio de corte da agenda](PREC-204-CORTE-DA-AGENDA.md). A seed é manual. Ela usa duas contas ativas e desbloqueadas de atendente (perfil 3) e uma de supervisão ou gerência (perfil 2 ou 1), provisionadas pelo procedimento existente. Configure o fuso da clínica pela tela da agenda antes da primeira execução.

O serviço web de homologação precisa estar rodando com `LOCAL_TEST_MODE=true` e `ENABLE_PROVIDER_SENDS=false` antes da seed e durante todo o exercício. Use um serviço sem sessão de WhatsApp ativa ou dados de canal real, sem tráfego de webhook externo e sem outro worker apontado para o mesmo banco. Caso seja necessário trocar a configuração, confirme o isolamento e inicie o serviço com a configuração aprovada antes de prosseguir. Flags definidas apenas em um contêiner temporário não alteram o processo que atende à equipe.

## Executar no serviço de homologação

No host de homologação, substitua a base e os três logins pelos valores aprovados. Confira previamente que a imagem corresponde ao candidato que inclui a seed. O Dockerfile copia `scripts/seed-agenda-homologacao.cjs` para `/app/scripts` no estágio de execução. Os comandos abaixo não imprimem valores privados de ambiente nem aplicam migrações.

```sh
(
  set -eu
  cd /srv/infra/vps-managed/precursor
  compose() {
    sudo -n docker compose -p vps_precursor -f compose.yaml -f baileys.override.yaml "$@"
  }

  agenda_db='SUBSTITUA_PELA_BASE_DE_HOMOLOGACAO'
  agenda_a='SUBSTITUA_PELO_LOGIN_DA_RECEPCAO_A'
  agenda_b='SUBSTITUA_PELO_LOGIN_DA_RECEPCAO_B'
  agenda_supervisor='SUBSTITUA_PELO_LOGIN_DA_SUPERVISAO'

  compose config --quiet
  compose exec -T app test -f /app/scripts/seed-agenda-homologacao.cjs
  compose exec -T app node -e '
    (async () => {
      if (process.env.LOCAL_TEST_MODE !== "true" ||
          process.env.ENABLE_PROVIDER_SENDS !== "false" ||
          process.env.DB_DATABASE !== process.argv[1]) throw Error();
      const origin = "http://127.0.0.1:" + (process.env.PORT || 8085);
      const ready = await fetch(origin + "/health/ready", {signal: AbortSignal.timeout(5000)});
      const response = await fetch(origin + "/runtime-config.js", {signal: AbortSignal.timeout(5000)});
      const body = await response.text();
      const prefix = "window.LMRuntime=";
      if (!ready.ok || !response.ok || !body.startsWith(prefix) || !body.endsWith(";")) throw Error();
      const settings = JSON.parse(body.slice(prefix.length, -1));
      if (settings.localTestMode !== true || settings.providerSendsEnabled !== false) throw Error();
      console.log("Serviço web pronto em modo de teste, com envios desativados.");
    })().catch(() => {
      console.error("Interrompido: confirme a base e a configuração do serviço web.");
      process.exitCode = 1;
    });
  ' "$agenda_db"
  compose exec -T app node scripts/database.cjs status

  compose exec -T app node scripts/seed-agenda-homologacao.cjs \
    --confirm AGENDA-SINTETICA --database "$agenda_db" \
    --operator-a "$agenda_a" --operator-b "$agenda_b" --supervisor "$agenda_supervisor" \
    --dry-run

  # Após conferir a data, o fuso e os logins, execute no mesmo ambiente:
  # compose exec -T app node scripts/seed-agenda-homologacao.cjs \
  #   --confirm AGENDA-SINTETICA --database "$agenda_db" \
  #   --operator-a "$agenda_a" --operator-b "$agenda_b" --supervisor "$agenda_supervisor"
)
```

A prévia retorna `planned` e a primeira gravação retorna `created`, com o fuso, `futureDay` e `pastDay`. Guarde essas datas para o exercício. Execute o comando de gravação com as mesmas verificações, removendo os comentários do trecho correspondente. A seed só prossegue depois de conferir o nome da base na conexão e o ledger completo, incluindo os checksums. Escritas e marcador de execução são gravados na mesma transação. Execuções concorrentes são serializadas. Uma colisão antes da primeira gravação interrompe o processo. Se já existir o marcador da seed, a saída é `existing`. Isso preserva transferências, encerramentos, reservas, bloqueios e demais alterações do ensaio. Os dias ficam ancorados na primeira gravação. Em ensaios posteriores, escolha outra data futura com expediente pela agenda ou use uma nova base de homologação preparada para o exercício.

As conversas usam a equipe e os cenários fictícios da **Clínica Odontológica Ipê de Papel**. Consulte [rótulos de bases existentes](SEEDS-ROTULOS-EXISTENTES.md).

## Exercício pela interface

1. Em **Atendimento**, a recepção A abre **Aurora Pétala de Giz** e a recepção B abre **Bento Rio de Papel**. Cada atendente vê a conversa que lhe foi atribuída. Em **Solicitações**, confira a solicitação aberta e o paciente vinculado. As duas conversas têm mensagens fictícias de entrada. Os telefones pertencem a uma faixa fictícia sem serviço. [NANPA](https://www.nanpa.com/numbering/555-line-numbers)
2. No dia `futureDay`, as duas recepções escolhem o **Dra. Violeta Ninho de Giz**, serviço **Consulta odontológica** (30 min), e tentam reservar o mesmo horário livre, por exemplo, 09:00. Uma reserva ocupa a vaga, e a outra tentativa deve indicar conflito ou deixar de oferecer o horário ao atualizar. O bloqueio das 10:00 às 10:30 aparece no mesmo dia. O **Dr. Artur Ponte de Tinta** tem o serviço **Avaliação odontológica estendida** (45 min). O expediente inicial de ambos é 09:00–12:00 em dias úteis.
3. Pela reserva criada, tente remarcar para 11:00 e depois cancelar com motivo administrativo. Em `pastDay` às 09:00 no **Dra. Violeta Ninho de Giz**, a recepção B pode abrir a reserva passada vinculada à conversa de Bento e ensaiar falta e correção. A reserva passada é independente da solicitação aberta de Bento.
4. Em **Atendimentos em andamento**, a supervisão pode abrir as duas conversas e transferir uma delas pelo controle existente. Confira que a conversa passa à recepção de destino e sai da lista do responsável anterior. Use as ações administrativas da agenda e a prévia local durante o ensaio.
