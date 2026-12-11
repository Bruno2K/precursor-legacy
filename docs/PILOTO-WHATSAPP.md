# Piloto de segunda-feira — 2 de novembro de 2026

Esta entrega prepara o ensaio acompanhado. Não representa liberação comercial nem provisionamento automático após pagamento. Cada cliente exige uma instalação isolada, banco e volume próprios, uma conta WhatsApp e uma réplica. Não colocar clientes diferentes no mesmo legado. O QR é o passo de vínculo do cliente, não substitui a preparação de infraestrutura.

## Preparação técnica

O PR 2 permanece em rascunho. Antes de qualquer publicação, conferir a CI do HEAD entregue. Para a VM existente, usar exclusivamente o procedimento em WHATSAPP-BAILEYS.md e os arquivos privados já preparados. Não usar seed, restaurar dump, recriar volumes ou executar o Compose local como homologação com internet.

No ambiente de destino, com as variáveis reais já configuradas, executar `npm run channel:check`. Ele não altera arquivos, não abre socket WhatsApp e não envia mensagens. Código de saída 1 significa configuração incompleta; o resultado não contém tokens, senhas ou a lista de contatos. O diagnóstico não comprova rede externa, permissões efetivas do volume, validade das credenciais no broker ou persistência após recriação.

Para Baileys, preparar o celular que será vinculado, volume privado em BAILEYS_DATA_DIR, uma réplica e ENABLE_PROVIDER_SENDS=false. O número efetivo é descoberto após a leitura do QR e exibido na gestão; um novo vínculo pode trocar a conta sem editar `.env`. Para Ótima, preparar credenciais, endpoints, callbacks HTTPS autenticados e templates efetivamente aprovados pelo broker. A conexão por QR não se aplica à Ótima. Não liberar ambos para o mesmo atendimento nem converter dados antigos automaticamente.

Os fluxos de abertura são diferentes. Na Ótima, uma abordagem ativa exige modelo aprovado e pode partir de uma lista de campanha. No Baileys, listas e modelos do broker não participam: com envios habilitados, o operador informa telefone e uma primeira mensagem livre; com envios desabilitados, o contato inicia pelo receptivo e aparece na fila após mandar a primeira mensagem.

## Aceite acompanhado

| Passo | Ação                                                  | Resultado exigido                                                       |
| ----- | ----------------------------------------------------- | ----------------------------------------------------------------------- |
| 1     | Entrar como gestor na página Conexão WhatsApp         | Configuração explicada; QR e comandos indisponíveis para atendentes     |
| 2     | Vincular pelo celular, apenas no Baileys              | Número conectado corresponde ao esperado; QR desaparece                 |
| 3     | Mandar texto e imagem do contato autorizado           | Uma mensagem visível na fila, sem duplicata                             |
| 4     | Assumir atendimento com envios desligados             | Recebimento funciona; nenhuma mensagem real de saída                    |
| 5     | Revisar pendências e liberar envios com o responsável | Somente destinatários autorizados recebem                               |
| 6     | Responder texto, imagem, PDF e áudio                  | Conteúdo e recibos conferidos no celular; WebM/WAV como documento       |
| 7     | Transferir e encerrar atendimento                     | Novo responsável acessa a mídia; outro atendente sem vínculo não acessa |
| 8     | Reiniciar a aplicação preservando o volume            | Sessão retoma sem novo QR; histórico/anexos permanecem                  |
| 9     | Desvincular pelo celular e pela interface             | Sem reconexão indevida; novo vínculo exige QR                           |
| 10    | Conferir tela em celular e temas claro/escuro         | Sem corte horizontal, botões operáveis e QR legível                     |

Registrar horário, revisão do código, resultado de cada passo e falhas sem anexar sessões, tokens ou dados de clientes ao GitHub. Se surgir envio incerto, não repetir: conferir o telefone e a outbox primeiro. Em falha, desligar envios; preservar banco/volume e usar o rollback documentado.

## Antes de anunciar compra com ativação automática

Faltam implementação e aceite de cadastro/contratação, pagamento e confirmação idempotente, provisionamento isolado, primeiro administrador por convite seguro, domínio/TLS, backup e restauração testados, retenção/eliminação de dados, monitoramento e atendimento a incidentes. A aplicação atual não cria uma instalação ao receber uma compra. Uma landing page não resolve essas dependências.

O serviço pode começar como piloto com implantação assistida. A promessa de plug and play exige automatizar e testar o percurso compra → instalação → convite → vínculo → primeira mensagem. O Baileys não oficial continua sujeito a bloqueios e mudanças do WhatsApp; o aceite do piloto não transforma isso em garantia de disponibilidade. Ótima exige contratação e ativação próprias do broker.

Pendências que exigem Bruno: autorizar e acompanhar a atualização da VM quando desejar, disponibilizar o número dedicado no celular e contatos de teste, e participar do aceite acima. Nenhuma dessas etapas é executada automaticamente por este documento.
