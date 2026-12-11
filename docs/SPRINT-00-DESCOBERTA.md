# Precursor — Sprint 0 · descoberta e ensaio de riscos

Base `291539ba41a24d0d68461380988326ea9b0ea4f8`. Referência de produto: `precursor-roadmap-funcional.md`, revisão de 11/12/2026. **Demonstração:** agenda nativa sintética em roteiro de mesa e canal simulado pelos testes existentes. **Piloto real:** fonte de agenda em aberto. Ótima é a primeira opção a validar. Clínica, contrato oficial e ambiente da VPS estão pendentes.

Legenda de evidência: **Verificado no código** = leitura do commit-base. **Demonstrado em teste isolado** = execução local com dados fictícios e resultado registrado abaixo. **Pendente externo** = exige evidência de clínica, provedor ou ambiente. Resultados da CI são identificados pelo run e pelo SHA.

## PREC-101 — Primeiro atendimento e linha de base

**Pendente externo.** Observar duas ou três recepções quando houver acesso autorizado. Registrar pelo menos dois fluxos reais, com recepção e gestor quando disponíveis. Candidata, responsável, agenda atual, serviços, expediente, abandono e retrabalho ainda sem observação. Hipótese da demo: dermatologia particular, uma unidade, um número, recepção pequena, até cinco agendas de capacidade unitária, consulta inicial e retorno presencial avulso de adultos. Janela fictícia de segunda a sexta, 09h–17h em America/Sao_Paulo. Convênio, menores, sala compartilhada, múltiplas unidades e atendimento simultâneo exigem revisão do recorte.

1. **Recepção:** peça para narrar uma primeira consulta do contato ao desfecho e uma remarcação/cancelamento com retorno tardio. Quem assume? Onde confirma disponibilidade e quem grava? Quando registra paciente e responsável? O que acontece se houver telefone compartilhado, transferência, horário ocupado, ausência de resposta ou contato fora da janela? Em quais etapas é preciso repetir trabalho ou o pedido fica sem desfecho?
2. **Gestor:** confirme a agenda usada e quem autoriza alterações, serviços/duração, profissionais, janela e contingência. Quem aceita a clínica candidata e responde por acesso, dados e incidentes? Qual o custo operacional atual e que melhoria justificaria uma troca?
3. **Registro para aceite:** uma linha por fluxo com clínica codificada, papel, data/janela, sequência, ferramenta de agenda, serviço, motivo de retrabalho/abandono e lacunas. Anotar pessoa responsável e autoridade em registro restrito, quando autorizadas. Diferenciar relato e observação direta.
4. **Coleta proposta:** cinco dias úteis, totais por clínica/turno e tipo de pedido, mediana de minutos até primeira resposta humana e até desfecho. Medir abandono (pedidos elegíveis sem desfecho após a janela acordada ÷ elegíveis), retrabalho (pedidos reabertos ou corrigidos ÷ pedidos), e falta (ausências ÷ consultas previstas, excluídos cancelamentos). Separar confirmações pendentes de faltas e duplicatas de novos pedidos. Registrar janela, denominadores, exclusões e categorias de motivo. Consolidar grupos pequenos e excluir de Git/planilhas compartilhadas mensagens, telefone, CPF, gravações, capturas e prontuários.

## PREC-001 — Inventário e roteiro de homologação

| Evidência | Observação verificável |
| --- | --- |
| **Verificado no código** · aplicação | Fila, apropriação, transferência e histórico existentes, sem agenda de consultas na [composição](../src/composition.js) e no [schema](../database/schema.sql). Instalação por organização. |
| **Verificado no código** · CRM | [005](../database/migrations/005_crm_customers.sql) adiciona `crm_customers`, cuja PK é `mobile`. Mantém tabelas/conversas antigas e não importa histórico. Preferência `none` é informativa. Diretório HTTP de supervisão, gravação com origem autorizada e auditoria mínima. Operador edita somente conversa ativa atribuída, com revalidação transacional. [Contrato atual](CUSTOMERS.md). |
| **Verificado no código** · envio | Ótima por padrão. Texto e mídia da conversa, abertura ativa/campanha com código de modelo na Ótima e saídas automáticas legadas (como saudação) precisam entrar no inventário de elegibilidade. Saídas passam pela outbox e recibos/inbox. Baileys é rota de homologação, com origem da conversa vinculada ao canal/número e abertura por texto livre quando permitida. [Adaptadores](../src/integrations/messaging-requests.js) e [entrega durável](../src/modules/messaging/delivery/index.js). |
| **Verificado na CI, somente leitura** | [Quality #61](https://github.com/Bruno2K/precursor-legacy/actions/runs/48695987428), push do SHA-base. `checks (22)`, `checks (24)` e `integration` passaram. A [definição](../.github/workflows/quality.yml) roda `npm run check`, auditoria e regressão Docker com dados locais. O job da VPS foi pulado. |
| **Pendente externo** · ambiente | SHA e imagem em execução, prontidão, versão MariaDB, journal e presença efetiva da 005, canal/conta/flag de envios e último backup restaurável. Responsável de infraestrutura designado por Bruno registra evidências quando houver autorização de homologação. |

**Sequência para uma futura homologação autorizada.** Seguir [MIGRACOES](MIGRACOES.md), [deploy atual](vps-deploy.md) e [script](../scripts/vps-deploy.sh).

1. Identificar ambiente isolado e destino, registrar SHA/imagem anterior, configuração efetiva de Compose sem segredos, canal e estado de envios, versão do banco, `db:status` e readiness inicial em `GET /health/ready`. Confirmar também saúde do worker e falta de tráfego externo no ensaio. `channel:check` é diagnóstico de configuração, sem prova de conta ou conectividade.
2. Guardar backup consistente antes de qualquer DDL e preservar imagem/configuração anterior. Registrar corte das escritas ou snapshot consistente, hash, contagens e checksums. Restaurar em banco separado, com credenciais e destino distintos. Conferir integridade e praticar recuperação com carga parada antes de aceitar a janela. Referência de ensaio sintético: [verify-backup-local.ps1](../scripts/verify-backup-local.ps1).
3. Na cópia, inspecionar legado e journal. Usar `npm run db:migrate` no SHA alvo, na ordem dos arquivos pendentes de 001 a 005. O migrador usa lock e verifica checksums/estados. Confirmar `db:status`, checksums, tabela `crm_customers` em InnoDB com PK `mobile` e compatibilidade. A [pré-verificação](../database/preflight.js) recusa migrações pendentes pelo journal. Conferir a tabela 005 separadamente.
4. Somente após aceite do ensaio e em janela autorizada, repetir backup e verificação no destino, aplicar migrações pendentes antes de subir a imagem que depende delas, com envios desligados. Verificar readiness (200), cadastro legado/novo e fronteiras de operador e supervisor com dados de homologação. O merge gera push em `main`, que aciona deploy após a CI quando habilitado. O script usa `compose.yaml` e `baileys.override.yaml`, reconstrói apenas o app e não migra o banco. A rota oficial exige confirmação do Compose efetivo antes de liberar.
5. Se falhar, segurar a publicação e preservar evidências. DDL MariaDB pode ficar parcial. Conferir journal e schema antes de qualquer `--retry-failed` autorizado. Voltar à imagem anterior somente se houver compatibilidade com o estado persistente. Restaurar dados exige decisão de recuperação, análise das escritas pós-backup e reconciliação para evitar perdas. Nunca restaurar dump sobre base ativa como tentativa de atualização.

## PREC-002 — Canal oficial e fallback

| Capacidade | Evidência atual | Evidência para aceite |
| --- | --- | --- |
| Conta e número | **Pendente externo.** Configuração local prevê credenciais e callbacks HTTPS. Baileys usa número vinculado e armazenamento de sessão. | Titularidade/portabilidade do número dedicado, conta oficial ativa, acesso autorizado ao ambiente de teste e procedimento de desligamento. |
| Prazo e custo | **Pendente externo.** | Proposta com ativação, aprovação de modelos, implantação, cobrança por mensagem/categoria e suporte. Registrar premissas de volume. |
| Modelo, variáveis e botões | **Verificado no código.** [Ótima](../src/integrations/otima/requests.js) gera `template_code`, destinatário e URLs de callback. | Confirmar modelo aprovado, variáveis permitidas, botões e formato do retorno. Registrar dívida de adaptação para o que o contrato exigir. |
| Callback e resposta | **Verificado no código.** [Rotas](../src/http/webhooks.js) de mensagem e ACK autenticam, validam e persistem antes do aceite. Deduplicação por chave estável. | Confirmar autenticação, repetição e ordenação no contrato. Provar correlação da resposta com mensagem, paciente e revisão do agendamento. Texto livre ambíguo vai para a recepção. |
| IDs e erros | **Verificado no código.** Outbox tem ID local. Aceite do provedor requer ID externo; ACK mapeia `enviado/entregue/lido/falha/erro`. 4xx vira `failed`; interrupção, timeout ou resposta inconclusiva pode ficar `uncertain`. | Confirmar IDs, duplicação, erro permanente/transitório, limites, atraso e reconciliação. Validar política de ação humana para envio incerto, sem repetir às cegas. |

**Marco proposto:** Bruno indica responsável de canal e registra a data-calendário quando houver acesso autorizado ao ambiente de teste e contato do provedor. Revisão com provedor até cinco dias úteis desse acesso. Registrar contrato e evidências sanitizadas, decisão e responsável ou manter fallback sintético com nova revisão combinada. Sem evidência mínima de conta, número, custo, prazo e contrato, manter Ótima como hipótese e usar testes locais com envio inibido. Se mudar de provedor, reestimar escopo e homologação antes de implementar adaptador.

## PREC-003 — Contrato mínimo e escolha da agenda

**Pendente externo.** O gestor autorizado da clínica e Bruno aprovam por escrito unidade/serviços/expediente/fuso, fonte única com data de corte, autoridade de contato (paciente ou representante, escopo e verificação), visibilidade por papel, guarda/eliminação e escalonamento. Registrar responsável substituto e prazo operacional para exceções. Recepção atua somente no contexto atribuído e escalona ambiguidade, terceiros, ausência de confirmação e mensagens sensíveis. Supervisão resolve e audita com ator, entidade, ação e horário. Definir acesso e retenção com a clínica antes de usar dados reais. Guardar somente dados administrativos mínimos, tratar correções com histórico e revisar elegibilidade de contato em todos os caminhos de envio antes de piloto.

| Rota | Critério de decisão |
| --- | --- |
| Nativa | Clínica aceita fonte única no recorte e data de corte. Reconciliar reservas/bloqueios e encerrar escrita paralela. **Escolhida somente para a demo sintética.** |
| Externa | Clínica mantém a agenda, autoriza API e comprova leitura de oferta, escrita de mudanças e reconciliação. Agenda externa confirma a reserva. Incluir escopo de conector da Sprint 6 na Sprint 2 e reestimar após ensaio. |
| Manual | Clínica mantém a agenda sem API aprovada. Recepção valida e grava nela antes de prometer horário. Precursor registra pedido e desfecho. Aceite de atendimento assistido. |

### Casos sintéticos para revisão de mesa

Usar apenas rótulos `P-A`, `P-B`, `CONTATO-DEMO`, profissional `PROF-A`, solicitações `S-1`/`S-2` e eventos artificiais. Estes são resultados esperados do produto.

| Caso | Resultado observável esperado |
| --- | --- |
| `P-A` e `P-B` compartilham `CONTATO-DEMO` | Dois vínculos com autoridade separada. Seleção explícita do paciente antes de mostrar detalhes ou agendar. Correção de contato mantém histórico e IDs. |
| `S-1` e `S-2` disputam 09:00–09:30 e 09:15–09:45 de `PROF-A` | Uma gravação vence. A outra recebe conflito e nova oferta. Repetir a vencedora com a mesma chave recupera o mesmo resultado. |
| Revisão 1 das 09:00 é alterada para revisão 2 às 10:00 | Preservar evento e histórico, liberar o intervalo anterior após a gravação e renovar a pendência. Resposta atrasada da revisão 1 não confirma a revisão 2. |
| Sem confirmação até o limite acordado | Manter pendência visível à recepção e aplicar procedimento acordado. Recibo de entrega ou leitura não é confirmação nem presença. |
| Eventos artificiais duplicados, fora de ordem, `erro` ou ID sem correlação | Tratar duplicata uma vez. Não regredir recibo válido nem confirmar agenda. Encaminhar caso incerto para conferência, sem reenvio automático. |

### Próxima janela, condicionada ao aceite

Estimativa inicial de **7–10 dias úteis de engenharia para um dev**, com componentes atuais: `PREC-102` vínculo/compatibilidade 2–3 dias, `PREC-103` solicitação/fila 2–3, `PREC-104` autorização/auditoria 2–3, `PREC-105` tratamento humano e conferência 1. Assumir dados sintéticos e sem dependência de agenda/canal real nesta janela. Validar escopo e refazer a estimativa se a observação exigir novas regras de representação, reconciliação de identidade ou mudanças nos fluxos de papéis. Implantação, conector e prazos externos têm aceite próprio.

## Verificação da Sprint 0

**Demonstrado em teste isolado:** `node --test test/otima-contract.test.cjs` confere o corpo do modelo Ótima, a normalização de resposta de texto, IDs e ACKs de erro/entrega/leitura, com rejeição de status desconhecido e de evento sem ID. Domínios `.invalid`, telefone fictício e funções puras mantêm o ensaio fora do transporte. A suíte existente cobre login HTTP e permissões Socket.IO em loopback, idempotência, deduplicação e falhas transacionais com banco simulado. Para reproduzir a verificação normal, use Node 22 ou 24, `npm ci` e `npm run check`.

Os casos de agenda são roteiros de mesa. Homologação de broker, sessão Baileys, readiness do destino, aplicação da 005 em ambiente e restauração desta instalação seguem **pendentes externos**. A regressão Docker acima é evidência do run da base.
