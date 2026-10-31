# WhatsApp Web por Baileys — homologação

Integração opcional com [WhiskeySockets/Baileys](https://github.com/WhiskeySockets/Baileys), fixada em `@whiskeysockets/baileys@7.0.0-rc14`. Essa versão do projeto upstream ainda é uma release candidate. O adaptador é carregado somente quando `MESSAGING_PROVIDER=baileys`; Ótima continua sendo o padrão.

Baileys é uma integração não oficial, sem garantia de disponibilidade ou imunidade a bloqueios. Para o ensaio, usar um número dedicado e contatos que concordaram em participar. Ele não reproduz o comportamento dos modelos, limites, callbacks ou regras da API oficial: o aceite da integração Ótima continua separado.

## Escopo entregue

- Uma conta WhatsApp por instância do monólito, uma réplica proprietária da sessão.
- Gestão em **Mensageria → Administração → Conexão WhatsApp** (`/supervisor/canal.html`). QR code renovado pela biblioteca, com validade curta na tela, sem impressão nos logs.
- Sessão privada persistente, gravação atômica de credenciais/chaves, reconexão limitada com backoff e retomada após reinício. Logout remoto e substituição de conexão interrompem as tentativas automáticas.
- Recebimento de mensagens novas de conversas individuais, encaminhamento à fila existente e respostas pelo atendente. Histórico anterior do celular, grupos, canais, status e mensagens enviadas pelo próprio celular não são importados.
- Texto, imagens JPEG/PNG/WebP, áudio MP3/M4A/OGG, vídeo MP4, PDF e TXT, limitados a 10 MB por arquivo. WebM/WAV são enviados como documento; MP3/M4A são áudio comum, não nota de voz. PTT exige OGG/Opus; a extensão/MIME não comprova o codec e o aceite real exige celular. Eventos de entrega/leitura alimentam os indicadores existentes.
- Mídia própria armazenada em volume privado, leitura com autenticação e vínculo ao atendimento ou proprietário do upload. O envio não depende da CDN antiga. Anexos históricos continuam dependendo de suas URLs originais.
- Campanhas por lista, modelos e mensagem de boas-vindas do broker não são enviados por Baileys. No atendimento ativo, a abertura manual usa telefone e texto livre; no receptivo, a primeira mensagem do contato cria a entrada na fila. As respostas de ausência em texto usam o provedor selecionado.
- Com `ENABLE_PROVIDER_SENDS=false`, a abertura manual fica bloqueada para não criar atendimento sem mensagem entregue. O aceite começa pelo receptivo: outro telefone envia a primeira mensagem para a conta conectada.
- Filas de saída são filtradas por provedor. Ativar Baileys não libera mensagens Ótima antigas. O sistema não repete automaticamente um envio de resultado incerto.

Não foi acrescentada migração de schema: o adaptador usa a inbox/outbox existentes. O escopo ainda não é múltiplas empresas/contas por instância; isso exige isolamento de dados, identificação de canal por atendimento e um repositório transacional de sessões.

## Configuração

```dotenv
MESSAGING_PROVIDER=baileys
BAILEYS_DATA_DIR=/app/whatsapp-data
ENABLE_PROVIDER_SENDS=false
```

O número da conta não é configurado previamente. Depois da leitura do QR, o adaptador obtém do Baileys o número efetivamente vinculado e o usa como identidade do canal enquanto a sessão estiver conectada. Um novo vínculo pode usar outro número sem alterar `.env`. Nesta fase do piloto não há lista de contatos: conversas individuais recebidas entram no processamento normal. Grupos, canais, status, histórico e mensagens enviadas pelo próprio celular continuam ignorados. `ENABLE_PROVIDER_SENDS=false` permanece obrigatório durante o vínculo e a revisão inicial.

Não colocar credenciais ou arquivos de sessão no Git, no diretório público ou nos logs. O volume pertence a UID/GID 1000 e deve permanecer restrito; ele contém chaves que permitem acessar a conta. Backups desse volume precisam de proteção equivalente à das credenciais. Não há criptografia adicional em repouso nem trava entre processos: a operação de uma única réplica é obrigatória.

Mídias têm quota global de 512 MiB e limite de arquivos; não possuem coleta automática nem quota por usuário. Ao atingir o limite, novos uploads/downloads recebidos são recusados. Monitorar espaço e definir retenção antes de uso contínuo. Não remover arquivos referenciados por atendimentos ou pelo diário de eventos. O diário privado limita pendências a 1.000 registros; uma falha de banco preserva os registros gravados para nova tentativa a cada 5 segundos e após reconexão. Uma queda antes de gravar o diário ainda pode perder um evento já confirmado pelo SDK. Duplicatas passam pela inbox idempotente, mas podem deixar mídias órfãs; não há garantia de exactly-once.

O cache privado de mensagens enviadas implementa `getMessage` do SDK e conserva até 1.000 mensagens por até sete dias (limpeza na próxima gravação). Ele suporta retries do protocolo e não reenvia jobs da outbox. Timeouts de envio continuam incertos, sem repetição automática. Downloads recebidos aceitam apenas HTTPS em subdomínios `whatsapp.net`, recusam redirects e usam timeout de 15 segundos, limite de bytes e verificação MAC.

Antes de trocar provedor, resolver filas e atendimentos abertos do canal anterior. Novas filas Baileys registram `origem=baileys:<número vinculado>`; respostas recusam atendimentos de outro provedor ou de uma sessão Baileys vinculada a outro número. Registros legados não são convertidos automaticamente. Entradas recebidas do canal anterior ficam preservadas sem processamento no canal atual. Um conflito com contato já aberto exige resolução pela gestão; pode interromper o lote de processamento. Webhooks Ótima retornam 503 enquanto Baileys estiver selecionado.

## Atualização da VM já preparada

Este overlay é exclusivo da instalação que usa `.local/compose.vm.yml` (banco) e `.local/compose.app.yml` (aplicação) construída anteriormente. O projeto Compose permanece `precursor-homologacao`, preservando os volumes existentes. Não usar o `compose.yml` padrão neste ambiente.

1. Atualizar o código para a revisão entregue e configurar os campos acima no `.env`, mantendo domínio HTTPS, senha do banco e `ENABLE_PROVIDER_SENDS=false`.
2. Reconstruir a imagem com as novas dependências:

```sh
docker compose -p precursor-homologacao \
  -f .local/compose.vm.yml -f .local/compose.tools.yml build maintenance
```

3. Aplicar o overlay que cria o volume privado e seleciona o provedor. O overlay repassa o valor de `ENABLE_PROVIDER_SENDS` do `.env`, pois o compose da aplicação anterior o fixava em `false`.

```sh
docker compose --env-file .env -p precursor-homologacao \
  -f .local/compose.vm.yml -f .local/compose.app.yml \
  -f compose.baileys.example.yml up -d --wait app
```

4. Entrar como gestor em `/supervisor/canal.html`, clicar **Conectar WhatsApp** e vincular pelo celular. O QR nunca deve ser compartilhado com terceiros. Conferir na própria tela qual número foi efetivamente vinculado.
5. Enviar uma mensagem do contato de teste autorizado para o número conectado e conferir a fila/atendimento. O recebimento não depende da flag de envio.
6. Após conferir número e lista de contatos, alterar `ENABLE_PROVIDER_SENDS=true` no `.env` e repetir o comando com os três arquivos Compose. Somente então responder texto e anexos pelo atendente.

O contêiner precisa de saída de rede para o WhatsApp. O Compose padrão de testes usa uma rede interna sem internet e `LOCAL_TEST_MODE=true`: não serve para esse ensaio sem o overlay específico. Na máquina local, usar `compose.baileys.local.yml`; na VM, manter o procedimento acima. A porta externa 8087 e o domínio continuam definidos na instalação da VM, sem mudanças neste overlay.

Para retornar à Ótima, manter envios desligados, configurar `MESSAGING_PROVIDER=otima`, credenciais/CDN/callbacks e recriar a aplicação. Manter o overlay e o mesmo `BAILEYS_DATA_DIR`/volume para preservar a leitura autenticada dos anexos Baileys; o overlay respeita o provedor do `.env`. O provedor Ótima não carrega o SDK nem retoma a sessão. Antes de reabilitar envios de qualquer provedor, revisar os registros pendentes desse provedor: mensagens enfileiradas enquanto a flag estava desligada serão elegíveis quando ela for ligada. Não apagar volumes como método de atualização ou rollback.

## Aceite que exige o celular

Conferir QR, correspondência do número, mensagem recebida uma única vez, atendimento da fila, texto, imagem, PDF e áudio nos dois sentidos, entrega/leitura, recarga da página e reinício do contêiner sem novo QR. Testar desvinculação pelo sistema e pelo celular. Conferir que atendentes não recebem QR nem executam comandos de conexão, e que um contato fora da lista não recebe mensagens.

Os testes automatizados usam sockets simulados e verificam persistência, autorização, separação de filas e tradução dos eventos. Não comprovam compatibilidade ponta a ponta com a rede WhatsApp; essa etapa precisa ser feita com o número autorizado.

Achados da revisão e limites: [WHATSAPP-BAILEYS-REVIEW.md](WHATSAPP-BAILEYS-REVIEW.md).
