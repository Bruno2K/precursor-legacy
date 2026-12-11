# Contratos de comunicação

O sistema mantém HTTP para autenticação, webhooks e exportação, e Socket.IO para os comandos interativos. A reorganização não muda esses contratos para uma API REST fictícia. `openapi.json` descreve o núcleo HTTP; os relatórios legados adicionais continuam em `routes/reports.js`.

## Identidade e erros

Login: POST `/auth/login`, JSON com `fkname`, `fkpass` e `app` (2 para supervisão, 3 para atendimento). A resposta pública não contém senha nem hash. O cookie HttpOnly é enviado automaticamente na mesma origem. POST `/auth/logout` revoga a sessão. GET `/auth/me` retorna o usuário público ou 401.

Comandos de escrita exigem origem permitida; envio de um identificador de usuário pelo cliente não altera a identidade autenticada. A sessão também é verificada no handshake e por comando Socket.IO.

Todas as respostas HTTP geradas pelo Express recebem `X-Request-ID`, criado pelo servidor. Erros de JSON inválido, corpo excessivo, rota `/api` inexistente e falhas não tratadas usam `{error, requestId}` com 400, 413, 404 e 500. Respostas de erro específicas dos contratos anteriores mantêm seus campos para compatibilidade. Falhas internas não retornam stack, SQL, credenciais ou payload.

## Webhooks e relatórios

POST `/api/v1/message` e `/api/v1/updateACK` autenticam o provedor antes da persistência. Retornam 200 após receber o lote duravelmente, 400 para lote inválido, 401 para autenticação ausente/inválida e 503 se não for possível persistir. Respeitar a configuração de assinatura/token no ambiente; não colocar segredos na URL.

GET `/downloads/:name` exige sessão de supervisão. Exportações usam `no-store`, nome validado e diretório privado. A exportação HTTP em `/exports` preserva seus caminhos e limites existentes.

## Comandos Socket.IO

Os registradores estão separados por contas, conversas, campanhas, relatórios e preferências em `src/realtime`. `lib/socket-policy.js` é a fonte da matriz de autorização: evento desconhecido é recusado; comandos de conversa verificam responsável; administração de contas exige gestor. Resposta de confirmação: `{ok:true}` ou `{ok:false,code}`. Alguns comandos também emitem um evento de resposta próprio, preservado para as telas existentes.

Texto usa `clientMessageId` para idempotência. A mesma intenção repetida não deve gerar outro histórico nem outra saída. Mensagens externas podem ter estado incerto e precisam de reconciliação; não se promete entrega exatamente uma vez com o fornecedor.

## Testes de contrato

`npm test`: HTTP real em loopback, cookies, autorização, revogação, respostas de erro, recursos do navegador, worker e invariantes de transação com banco simulado. `npm run test:integration`: aplicação e MariaDB reais no Docker, com contas e contatos fictícios. Nenhum teste pode habilitar envio externo. A suíte de integração modifica somente o banco local isolado e consome contatos da fila de teste; não deve ser apontada para produção.


## Contratos consolidados em 24/10/2026

- `bi-callinput`: telefone e código do modelo são validados no servidor; identidade deriva da sessão. O ACK `{ok:true,status:"200"}` indica transação confirmada e intenção durável de envio, não entrega do provedor. Códigos de situação anteriores continuam disponíveis no ACK/evento de resposta. `400` representa telefone já na fila/em atendimento, `70` capacidade atingida.
- `bi-atendemail`: usa o mesmo serviço transacional, preservando as regras existentes de capacidade e janela da abordagem ativa.
- `upd_cliInfo`: nome (até 100 caracteres) e código do cliente (até 50) são revalidados; a pessoa responsável é verificada novamente dentro da transação. Uma transferência concorrente não autoriza sobrescrever os dados de outra carteira.
- `del_mailing`: cancela somente contato ainda pendente. Registro já processado/cancelado retorna conflito; não confirma uma exclusão física.
- `unblock_agent`: o registro de bloqueio e a identidade do atendente devem corresponder. Desbloqueio e auditoria são atômicos; a identidade do supervisor vem da sessão.

`npm run test:regression` executa a regressão real completa no Docker isolado. `scripts/preflight-production.cjs` exige configuração produtiva, valida HTTPS/credenciais e consulta a estrutura em modo somente leitura; não executa migração.


## Ausência e horários

GET `/api/operation-availability` exige supervisor e retorna `{configured, revision, settings}`. Antes da primeira gravação, a leitura pode trazer os valores legados para revisão. PUT no mesmo caminho exige origem permitida e recebe `{revision, settings}`; retorna a configuração persistida. Revisão desatualizada retorna 409; validação retorna 400; acesso inválido retorna 401/403. Respostas usam `no-store`.

`settings` contém `timezone`, `manual: {enabled,message}`, `schedule: {enabled, week}` (sete registros `{day,enabled,start,end}`), `outsideMessage`, `weekendMessage`, `holidaysEnabled`, `holidayMessage` e `holidays` (`{date,name,message}`). Datas de feriado são YYYY-MM-DD, horas HH:mm, início anterior ao fim no mesmo dia; até 60 feriados únicos e mensagens de até 2.000 caracteres. Consulte `lib/availability.js` para o contrato executável e os testes de validação. Não há importação automática de calendários públicos.

O comando de relatório `bi-report1` aceita `pageSize` inteiro de 1 a 100, padrão 20 quando omitido. A exportação mantém seu próprio limite e não fica limitada à página visível.


## Respostas rápidas dinâmicas

`bi-questions` retorna a lista do usuário autenticado, ordenada por posição. `ins-questions` recebe `{questions:[{message}]}` e substitui a lista em transação. A identidade vem da sessão, não do payload. Não há cinco posições fixas; o editor começa com um campo quando não existem textos e permite adicionar/remover. O servidor valida até 2.000 caracteres por texto, 50 KB no lote e 1.000 entradas por requisição. Lista vazia remove as respostas atuais. IDs retornados preservam o formato virtual legado, sem limitar o ID físico da tabela nova.


## Política de recursos do navegador

As páginas recebem Content-Security-Policy bloqueante: scripts locais, sem eval/handlers inline, e object-src none. Os widgets ainda utilizam estilos inline para posição/dimensões; mídia HTTPS e blobs locais permanecem permitidos. A política está em src/http/security-headers.js e possui testes de header/ausência de scripts inline.
