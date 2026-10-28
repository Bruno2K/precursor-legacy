# Histórico e execução de migrações

Os arquivos `001_hardening.sql` e `002_align_collations.sql` já existiam. Antes, eram reaplicados a cada execução sem histórico. O executor agora usa `app_schema_migrations`: nome, SHA-256, estado (`running`, `applied`, `failed`), início, conclusão e código de erro. Um lock na mesma conexão serializa executores. Antes de qualquer arquivo pendente, verifica todos os registros: arquivo ausente, checksum diferente e execução incompleta impedem a continuação.

- `npm run db:status`: consulta o histórico sem criar tabela nem executar DDL.
- `npm run db:migrate`: aplica somente arquivos pendentes e registra o resultado.
- `npm run db:setup`: exige banco vazio, aplica o schema base e executa as migrações.
- `npm run db:inspect-legacy`: inventário de tabelas/colunas e contagens; não altera registros.

No primeiro uso em banco já modernizado, os dois arquivos antigos são executados mais uma vez e então registrados. Eles são idempotentes no ambiente MariaDB suportado. O histórico não inventa uma data antiga de aplicação: registra o momento em que o novo executor conferiu/aplicou os arquivos. Em produção, restaurar o backup em ambiente isolado e ensaiar antes.

Depois de aplicada, uma migração não deve ser editada. Criar um novo arquivo com versão crescente; versões duplicadas são rejeitadas. Alterações de dados devem declarar verificações de antes/depois e estratégia de retomada.

DDL MariaDB não é atomicamente reversível. Se um arquivo falhar ou o processo parar, parte dele pode estar aplicada. O runner bloqueia tentativas silenciosas. Após examinar o estado e confirmar que a repetição é segura, usar `node scripts/database.cjs migrate --retry-failed NNN_arquivo.sql`. Não há retry automático nem rollback destrutivo. Novas migrações devem ser desenhadas para retomada; arquivos não idempotentes podem exigir uma correção manual ensaiada ou restauração do backup.

O inventário de legado não prova sozinho compatibilidade de tipos, qualidade semântica, vínculos e anexos; estes precisam de validação funcional e comparação na importação. Nunca aplicar um dump diretamente sobre a base ativa como método de atualização.


## 003 — respostas rápidas dinâmicas

Migração aditiva: app_quick_replies identifica usuário e posição, sem codificar quantidade no ID. O backfill associa as cinco posições conhecidas ao usuário válido, mantém a tabela original e não sobrescreve registros de destino existentes. Linhas sem usuário válido permanecem na origem para saneamento. Antes do uso em produção, comparar inventário do legado, revisar órfãos e ensaiar a restauração. O novo serviço grava a lista em transação com bloqueio da linha do usuário, impedindo substituições parciais concorrentes. O retorno à versão antiga precisa considerar as respostas além das cinco posições, que não cabem no modelo anterior.


## 004 — unicidade do login

Cria somente o índice único `uq_users_username` em `tab_usuarios.usuario`; não altera IDs, nomes nem senhas e não remove pessoas. A autenticação já recusava usuários duplicados: a restrição impede que uma corrida entre dois cadastros introduza esse estado. O conflito passa a ser retornado como `CONFLICT` ao cliente.

Antes da adoção em legado, executar `db:inspect-legacy` na cópia restaurada. Se houver duplicidades na collation do banco, a migração falha sem apagar dados. É necessário reconciliar os logins e manter um mapa dos IDs originais antes de retomar a migração; não há deduplicação automática. Não importar registros duplicados diretamente na tabela final. Preservar o dump e carregar os dados em staging para análise.


## Preparo de dados e pré-publicação

O contrato e os comandos de staging estão em [LEGACY-STAGING.md](LEGACY-STAGING.md). O módulo exporta o núcleo suportado em snapshot somente leitura, preservando origem/IDs/fuso e gerando diagnósticos. Não aplica uma nova migração nem troca as tabelas operacionais; a cópia SQL integral continua obrigatória.

`database/preflight.js` confirma em leitura que todas as migrações deste código estão aplicadas com o mesmo checksum, além de verificar tabelas InnoDB, colunas necessárias e a unicidade do login. `scripts/preflight-production.cjs` usa essa verificação depois de validar o ambiente. Não basta existir app_sessions para considerar o schema atualizado.
