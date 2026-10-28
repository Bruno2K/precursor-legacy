# Testar o Lar de Maria em Docker

## Acesso

- Supervisão: http://localhost:8085/supervisor/
- Atendimento: http://127.0.0.1:8085/atendente/
- Contas fictícias e senhas: `.local/docker-access/ACESSO.md`.

Use os dois endereços acima ou perfis diferentes do navegador para testar dois usuários. O banco Docker é exclusivo desta versão. Não há conexão com o banco do cliente.

## Iniciar, parar e atualizar

Com Docker Desktop iniciado, execute `INICIAR-DOCKER.cmd` na pasta do projeto. A primeira execução pode levar alguns minutos para obter as imagens e preparar o banco. O atalho só informa sucesso quando aplicação e banco estiverem saudáveis.

Alternativa pelo terminal:

```sh
npm run docker:up
docker compose ps
npm run docker:stop
```

`docker compose stop` preserva o banco. Para retomar, execute novamente o atalho. Não use `down -v`: isso apaga o volume do banco local. Recriar a imagem preserva os dados; o serviço setup aplica o schema em banco vazio, as migrações aditivas e as fixtures sem redefinir a evolução dos contatos.

Em Linux, o usuário do contêiner tem UID/GID 1000. A pasta `.local/docker-access` precisa permitir escrita para esse usuário. A CI prepara essa permissão explicitamente antes de iniciar os serviços.

## Qualidade

```sh
npm ci
npm run check
docker compose --profile verification build verification
npm run test:regression
```

Os testes de integração usam dados fictícios e consomem contatos da fila local. O resultado fica em `.local/docker-access/testes-banco-real.json`. Para consultar falhas: `docker compose logs --tail 100 app setup database`. Não publicar `.local/docker.env`, `.local/docker-app.env`, contas, staging ou logs. O primeiro arquivo é exclusivo da configuração de banco; o segundo repassa apenas DB_PASSWORD/WEBHOOK_TOKEN à aplicação, sem a senha administrativa do MariaDB. Execute o preparo antes de usar Compose diretamente.

## Isolamento e persistência

Somente o gateway Nginx é publicado em 127.0.0.1:8085. Ele encaminha HTTP e WebSocket para a aplicação. Aplicação e banco permanecem na rede interna Docker, sem publicar portas. O gateway também participa de uma rede de acesso para permitir o encaminhamento no Docker Desktop. Envios externos estão desativados por configuração e os endereços do provedor apontam para loopback sem serviço. O upload externo continua bloqueado no modo local.

O processo da aplicação executa sem root, com sistema de arquivos somente leitura, sem capacidades adicionais e sem elevação de privilégios. Exportações de teste ficam em memória temporária e desaparecem quando o contêiner é recriado. Dados do banco ficam no volume `larmaria-v2-local_database`; contas fictícias ficam na pasta local ignorada pelo Git e excluída da imagem.

## Exportações privadas

O ponto de montagem de exportações da imagem pertence ao usuário node (0700). O runtime valida escrita antes de abrir a porta. Para um bind mount próprio, configurar o proprietário UID/GID 1000 no diretório; não executar a aplicação como root para contornar permissões.
