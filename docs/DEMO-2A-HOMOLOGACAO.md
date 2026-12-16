# Massa sintética para homologação da Retorna

A seed `precursor-demo2a-v1` exige a base Docker isolada `larmaria_local`, migração 018 íntegra, o fuso da Agenda já configurado e ao menos um motivo de encerramento ativo. Escolha explicitamente dois atendentes desbloqueados e habilitados para a fila e um gerente ativo. A seed verifica os papéis na base e mantém as credenciais existentes. Use apenas na homologação local com `LOCAL_TEST_MODE=true` e `ENABLE_PROVIDER_SENDS=false`. A aplicação verifica também a prontidão e as flags do serviço web pelo loopback do contêiner.

Defina `demo_atendente_a`, `demo_atendente_b` e `demo_gerente` com os logins fictícios escolhidos. Execute a prévia e confira a escala, o fuso, as datas e as colisões. Use a confirmação explícita para aplicar a mesma configuração.

```sh
docker compose exec -T app node scripts/seed-demo2a.cjs \
  --database larmaria_local --operator-a "$demo_atendente_a" \
  --operator-b "$demo_atendente_b" --manager "$demo_gerente" \
  --scale full --dry-run

docker compose exec -T app node scripts/seed-demo2a.cjs \
  --database larmaria_local --operator-a "$demo_atendente_a" \
  --operator-b "$demo_atendente_b" --manager "$demo_gerente" \
  --scale full --apply --confirm DEMO-2A-SINTETICA
```

A opção `--scale small` planeja 12 pacientes, 20 conversas, 140 mensagens, 30 solicitações e 30 reservas. As duas escalas usam o mesmo identificador de fixture, com uma aplicação por base. Os IDs e os casos são determinísticos. As datas usam o dia e o fuso locais da Agenda na primeira aplicação. As duas áreas de telefone usam a faixa fictícia 555-0100 até 555-0199. A massa não inclui CPF, e-mail, endereço ou informação clínica.

A prévia devolve `planned` com as contagens ou `conflict` com as tabelas e os totais conflitantes. A falta de pré-requisitos, a recusa de ambiente e a colisão devolvem código de saída diferente de zero. A gravação serializa execuções concorrentes e confere as contagens na mesma transação. A segunda execução devolve `existing` e mostra a massa atualmente observada, inclusive após edições de homologação. Os casos podem ser revisitados por data ou esquema de filtros.

A demonstração representa a **Clínica Odontológica Ipê de Papel**. Pessoas, equipe padrão do setup local e diálogos são sintéticos. Os nomes visíveis da conversa, do CRM e da pessoa coincidem para contato próprio. No caso de telefone compartilhado, a conversa identifica o representante, e o vínculo da solicitação mantém a identidade da pessoa agendada. As referências e os marcadores técnicos continuam os mesmos. Consulte [rótulos de bases existentes](SEEDS-ROTULOS-EXISTENTES.md).

## Cenários

1. Em **Conversas**, a recepção A procura **Sofia Lago de Lume** (protocolo `DEMO2A-011`, escala completa) na carteira, lê o histórico e abre **Solicitações**. A recepção B tem uma carteira fictícia própria. O gerente pode abrir o acompanhamento de uma conversa encerrada com o prefixo `DEMO2A-`. Em **Jornada de atendimento**, a seção de atendimentos atribuídos apresenta os repasses fictícios que cabem à carteira.
2. Em **Agenda**, selecione **Dra. Elisa Campo de Seda**, a data `future` da prévia e um serviço de 30 minutos. Confira horários ocupados e livres. Em `past`, compare desfechos de reservas e confirmações. Use **Recuperação de vagas e retornos** para mostrar os cancelamentos futuros, as ofertas, os pacientes em espera e as tarefas por falta ou retorno.
3. Em **Acompanhamento de confirmações**, o gerente pode conferir entradas sintéticas de revisão e ação administrativa. O histórico associado é fictício e nenhum lembrete da seed fica apto a despacho.
4. Em **Indicadores da clínica**, consulte um período entre as datas de passado e futuro da prévia ou amplie para os últimos 30 dias. Compare primeira resposta humana, conversão, confirmação e faltas. Use o filtro por responsável, profissional ou serviço conforme o indicador.
5. Em **Jornada de atendimento**, use o simulador sem envio para reproduzir agendamento, atendente, telefone compartilhado, fora do expediente, falha e setor indisponível. A versão demonstrativa gravada fica pausada em um escopo histórico isolado da conta do canal; seus repasses atribuídos podem ser vistos na carteira e a versão histórica não aparece entre as versões publicadas do canal em uso.

## Cobertura da escala completa

Contagens conferidas na aplicação em MariaDB 11.8. A quantidade de chaves agregadas da jornada pode variar com o dia da aplicação e a distribuição por data. Histórico de resposta e registros da fila representam os próprios casos da demonstração.

| Domínio | Tabelas e quantidade de linhas inseridas |
| --- | --- |
| CRM e identidade | `crm_customers` 118, `app_patients` 120, `app_patient_contacts` 118, `app_patient_contact_links` 120, `app_conversation_patient_contexts` 190 |
| Atendimento | `tab_atendein` 30, `tab_encerrain` 160, `tab_filain` 10, `tab_logs` 1.400, `app_attendance_requests` 300 |
| Capacidade e reservas | `app_agenda_professionals` 3, `app_agenda_services` 6, `app_agenda_hours` 30, `app_agenda_blocks` 6, `app_agenda_bookings` 300, `app_agenda_booking_events` 162, `app_agenda_booking_confirmations` 91 |
| Recuperação | `app_agenda_wait_entries` 30, `app_agenda_recovery_offers` 11, `app_agenda_recovery_tasks` 27, `app_agenda_recovery_task_events` 27 |
| Lembretes e triagem | `app_agenda_reminder_permissions` 120, `app_agenda_reminder_opposition` 11, `app_agenda_reminder_responses` 12, `app_agenda_pilot_handling` 4 |
| Observação administrativa | `app_response_intakes` 200, `app_response_messages` 222, `app_outbox` 222, `app_audit` 2 |
| Jornada histórica | `app_journey_channels` 1, `app_journey_versions` 1, `app_journey_sectors` 2, `app_journey_sessions` 73, `app_journey_metrics` 176 chaves no ensaio |

| Exclusões | Justificativa |
| --- | --- |
| `app_schema_migrations`, `app_sessions`, `tab_usuarios`, `tab_logins`, `tab_gestao_usuarios`, `tab_timeout`, `tab_timeoutlogs`, `tab_profiles`, `tab_api_log` | Journal, autenticação, segurança e auditoria de acesso são responsabilidade dos fluxos existentes. As contas indicadas são reutilizadas. |
| `app_inbox`, `app_receipts`, `tab_waboxappin`, `app_agenda_reminder_jobs`, `app_agenda_reminder_targets` | A demonstração usa histórico administrativo local e evita eventos de transporte, entrada simulada por webhook e tarefas despacháveis. A outbox contém apenas histórico já finalizado, no destino interno `DEMO2A_HISTORY`, sem ID de provedor. |
| `app_agenda_settings`, `app_agenda_reminder_policy`, `app_response_calendars`, `tab_config`, `tab_data_fechado`, `tab_msg_fechado`, `tab_treinamento` | Preservam o fuso, as flags, as regras de expediente e a configuração atual. Cada entrada demonstrativa carrega seu próprio calendário histórico para os indicadores. |
| `app_quick_replies`, `tab_templates`, `tab_statusen` | Preferências e catálogos ativos permanecem como estavam. A seed reutiliza motivos de encerramento ativos. |
| `tab_atendebot`, `tab_ativo`, `tab_cadastros`, `tab_outbound`, `tab_pedidos`, `tab_prior`, `tab_questions`, `tab_rtpybox`, `tab_sikmedia`, `tab_transferin` | Coleções legadas, mídia e fluxos de disparo ficaram fora da demonstração. O CRM, a fila, o histórico de conversas e as solicitações usam os caminhos atuais do produto. |

A verificação dentro da transação cobre dimensões de serviço, vínculos e cronologia de solicitações e reservas, sobreposições, zero lembretes despacháveis e ausência de jornada automatizada. No ensaio descartável, a prévia e a recusa por colisão preservaram a base, duas aplicações concorrentes produziram uma única gravação, e a repetição preservou uma edição fictícia feita após a seed.
