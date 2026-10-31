# Revisão Baileys — PR 2

Revisão sobre `cb4769c6c697ee1f4eb999873eb5f9ca8d1fd965`, sem acesso à VM, sem vínculo com WhatsApp e sem mensagens reais. Ótima permanece padrão; não há migração nem alteração de dados existentes.

## Achados corrigidos

| Área          | Falha confirmada                                                                                              | Correção                                                                                                                                           |
| ------------- | ------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| Ciclo de vida | Importação concorrente com stop/disconnect; QR tardio; listeners remanescentes                                | Comandos serializados, invalidação de geração, descarte do QR tardio e retirada de listeners                                                       |
| Credenciais   | Stop podia descartar gravação enfileirada; clear permitia recriar sessão por atualização tardia               | Captura imediata, drenagem, snapshot final, fsync e invalidação após clear                                                                         |
| Inbox         | Falha no callback era apenas registrada, sem nova tentativa                                                   | Diário privado atômico, replay idempotente após falha/reconexão, limite de 1.000 pendências                                                        |
| Retries SDK   | getMessage sempre retornava undefined                                                                         | Cache privado persistente, até 1.000 mensagens/sete dias, sem repetir a outbox                                                                     |
| Envio         | Adaptador dependia exclusivamente da flag no worker; mídia podia terminar de carregar após stop               | Flag conferida no adaptador e antes do envio; geração/socket capturados; timeout com resultado incerto                                             |
| Provedor      | Atendimento e entrada legados podiam ser reaproveitados no provedor atual                                     | Identidade Baileys por número, origem da fila, validação de atendimento, isolamento de entrada e receipts; callback Ótima suspenso durante Baileys |
| Conta         | A identidade do canal dependia de configuração prévia e impedia trocar o número pelo próprio fluxo de vínculo | Número obtido da sessão Baileys após o QR; identidade de filas e atendimentos acompanha a conta efetivamente conectada                             |
| HTTP/mídia    | Bytes lidos antes da autorização; anexos inacessíveis após retorno à Ótima                                    | Autorização anterior à leitura, no-store inclusive nas recusas, leitura preservada com volume montado                                              |
| Recursos      | Sem limite agregado de armazenamento; read não limitava tamanho em disco                                      | Quota global 512 MiB, escritas serializadas, tamanho verificado na leitura, limpeza de gravação parcial                                            |
| Download      | rc14 ignora timeout/signal/redirect em getHttpStream                                                          | Fetch limitado a 15 s/10 MiB, origem HTTPS whatsapp.net, redirects recusados e MAC verificado antes da descriptografia                             |
| Áudio         | MIME aceito no upload era tratado como garantia de envio de voz                                               | Validação tipo/MIME antes de enfileirar; WebM/WAV como documento, MP3/M4A como áudio comum                                                         |
| UI            | QR podia continuar na tela após expiração e polling antigo sobrescrever comandos                              | Timer de expiração, revisão de resposta, limpeza ao ocultar/sair e retomada ao voltar                                                              |

## Origem e compatibilidade

Pacote mantido em `@whiskeysockets/baileys@7.0.0-rc14`. A [tag oficial](https://github.com/WhiskeySockets/Baileys/releases/tag/v7.0.0-rc14) aponta ao commit `7e7b0757e3f9f3c7789fb1cfd2f241d5002a199a`; a tag é não assinada, não uma prova criptográfica de cadeia de fornecimento. Nome, versão e repositório do pacote instalado correspondem ao upstream informado. O comportamento de fetch foi conferido no pacote instalado e no [fonte desse commit](https://github.com/WhiskeySockets/Baileys/blob/7e7b0757e3f9f3c7789fb1cfd2f241d5002a199a/src/Utils/messages-media.ts). Dependências/lockfile não foram alterados nesta revisão.

Validação local: instalação pelo lockfile com peer dependencies estritas (scripts de instalação desativados nesta cópia), npm run check, testes de SDK real sem socket externo e npm audit. CI do commit da revisão deve confirmar instalação normal, Node 22/24, Docker e MariaDB. Evidência de CI do HEAD anterior não valida as novas correções.

## Limites e pendências

- Diário começa depois de normalizar/baixar mídia: queda anterior à persistência, falha de download ou disco cheio ainda pode perder evento confirmado pelo SDK. Não há transação entre WhatsApp e banco. Duplicação de download pode produzir órfãos; retenção e coleta não estão implementadas.
- Cache de retry é limitado e depende de gravação após sendMessage. Uma queda entre aceitação remota e gravação/outbox continua incerta. Nunca repetir automaticamente essas saídas.
- Uma réplica/processo por conta é requisito operacional, sem exclusão mútua distribuída. Sessão, diário, cache e backups contêm dados sensíveis em repouso sem criptografia adicional.
- MIME/extensão não comprovam codec nem conteúdo. Áudio OGG precisa realmente conter Opus para voz. Não há transcoder ou inspeção antivírus. GIF, stickers, outros formatos e histórico/self messages permanecem fora do escopo.
- Conversas entre provedores não são convertidas; resolver conflitos pela gestão antes de trocar o canal. Fila antiga, mensagens incertas e quota exigem acompanhamento operacional.
- Renderização em navegador real, responsividade/temas, QR com celular, LID real, recibos e mídias nos dois sentidos, reconexão/reinício e logout pelo celular continuam sem aceite. Os testes DOM e sockets simulados não substituem essa etapa.

Roteiro de aceite: [WHATSAPP-BAILEYS.md](WHATSAPP-BAILEYS.md). Não atualizar VM, não vincular número e não marcar integração ponta a ponta como aceita sem a participação do usuário.
