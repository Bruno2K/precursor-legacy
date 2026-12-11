# Deploy na VPS

Pushes em `main` executam o deploy após a CI, quando a variável de repositório
`VPS_DEPLOY_ENABLED` vale `true`. O disparo manual do mesmo workflow em
`main` só verifica SSH, Git, Compose e o serviço em execução.

O checkout usado é `/srv/apps/precursor-legacy`. O script usa o projeto
`vps_precursor` em `/srv/infra/vps-managed/precursor` com `-f compose.yaml -f baileys.override.yaml`.
O Compose lê os arquivos locais da VPS, incluindo o `.env`. Somente o
serviço `app` é reconstruído e atualizado. O comando preserva
volumes e redes existentes e não recria dependências nem altera o Caddy.
O banco continua rodando. A recriação do app pode interromper requisições e a sessão do Baileys durante a inicialização. Para a primeira publicação com 008 a 010, siga a [janela de corte da agenda](PREC-204-CORTE-DA-AGENDA.md) antes de permitir que a automação recrie o app.


## Preparar o acesso

1. Com `VPS_DEPLOY_ENABLED` ausente, revise este PR e instale o arquivo
   `scripts/vps-deploy.sh` revisado em `/usr/local/bin/deploy-precursor` na
   VPS, com `sudo install -o root -g root -m 0755`. O script roda como
   `ubuntu`, com o acesso existente ao checkout, a `origin/main` e
   `sudo -n docker`. Preserve a autenticação Git já usada pela VPS.
2. Gere localmente uma chave dedicada a este repositório com
   `ssh-keygen -t ed25519 -N '' -f ~/.ssh/actions-precursor`.
   Acrescente **apenas a pública** em `~ubuntu/.ssh/authorized_keys`,
   precedida por `restrict,command="/usr/local/bin/deploy-precursor"`.
   Preserve as entradas existentes. A chave fica limitada a esse script.
3. Em **Settings → Secrets and variables → Actions**, configure as variáveis
   `VPS_HOST`, `VPS_USER` (`ubuntu`) e `VPS_PORT` se diferente de 22.
   Grave a chave privada dedicada no secret `VPS_DEPLOY_KEY`.
4. Pela sessão administrativa já confiável, confirme a impressão digital
   com `ssh-keygen -lf /etc/ssh/ssh_host_ed25519_key.pub`. Monte a linha
   de `known_hosts` com o mesmo host usado pelo runner e a chave pública
   de host desse arquivo. Use `[host]:porta` para porta diferente de 22.
   Grave a linha como secret `VPS_KNOWN_HOSTS`. Confirme que a impressão
   digital da linha coincide com a verificada na VPS.

## Testar e ativar

1. Ainda com a variável de ativação ausente, teste a chave local com
   `ssh -o BatchMode=yes -o StrictHostKeyChecking=yes -o UserKnownHostsFile=./known_hosts -i ~/.ssh/actions-precursor -o IdentitiesOnly=yes ubuntu@HOST verify`.
   Use o host, a porta e o arquivo verificado configurados acima.
2. Depois de autorizar o merge, execute o workflow manualmente na branch
   `main`. Ele roda a CI e repete a verificação a partir do runner.
3. Com a verificação aprovada, registre o SHA atual e a imagem em execução
   e defina `VPS_DEPLOY_ENABLED=true`. O próximo push em `main` fará o
   primeiro deploy. Confira o serviço pelo Compose e pela rota pública no Caddy.

O wrapper aceita apenas o SHA que ainda estiver na ponta de `origin/main`.
Uma falha de build preserva o container que estava rodando, embora o checkout
já possa ter avançado. Uma falha na subida pode deixar o serviço indisponível.
Para suspender novos deploys, remova a variável de ativação. Revise os logs
da VPS e, se for preciso reverter código, envie um revert pela `main` com CI
aprovada e reative o deploy quando estiver pronto. Revise efeitos persistentes
do código antes de reverter.
