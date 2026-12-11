# Preparo do legado para evolução do modelo

O módulo src/modules/data-migration produz um contrato de intercâmbio versionado, verificável e sem escrita operacional. Não substitui o dump original, não recria todas as tabelas e não executa cutover. O objetivo é preparar dados reais para uma evolução aditiva com decisões de reconciliação explícitas.

## Escopo v1

| Origem | Representação |
| --- | --- |
| tab_usuarios | Referência de pessoa, login e papel; senha/hash e sessões excluídos |
| tab_statusen | Motivo de encerramento e classificação legada |
| tab_atendebot | Conversa em automação |
| tab_filain | Conversa em fila, sem inventar um sessionid |
| tab_atendein | Conversa ativa e seus identificadores/vínculos |
| tab_encerrain | Conversa encerrada, motivo e datas |
| tab_logs | Mensagem, referência da conversa, conteúdo, mídia e recibo legado |

Cada registro contém schemaVersion, organizationId, sourceId, kind, origin {table,key}, dados normalizados, campos legados explicitamente permitidos e diagnósticos. A identidade de destino futura deve incluir organização, origem, tabela e chave; nunca usar só telefone/login/sessionid como chave global. Contato é um snapshot do identificador e nome na conversa: não se fundem automaticamente pessoas com nomes ou contas conflitantes.

Futuros contatos, conversas e mensagens persistidos devem ter IDs próprios, organização e conta/canal explícitos, mapas únicos de ID legado por origem e FKs com contexto de organização. A associação usuário/organização e os papéis por módulo são outra capacidade: o perfil legado não autoriza acesso a outra organização.

Configurações, templates, mailing, auditoria, sessões, inbox/outbox e outras tabelas não estão sendo convertidos por este contrato v1. Permanecem no banco/dump original. Sessões, credenciais e intenções de envio não podem ser copiadas para um novo ambiente como se fossem dados de negócio. O modelo operacional atual continua sendo a fonte da aplicação.

## Execução

Usar cópia restaurada e credencial de leitura. O processo exige as tabelas do contrato em InnoDB, leitura consistente numa única conexão e offset explícito para os timestamps SQL. Não converte datas nem completa dígitos de telefone.

```powershell
npm run legacy:stage -- --organization clinica-exemplo --source copia-restaurada --time-zone +00:00
npm run legacy:verify -- --directory .local/legacy-staging/DIRETORIO-GERADO
```

O CLI usa DB_HOST/DB_PORT/DB_USER/DB_PASSWORD/DB_DATABASE do ambiente selecionado, dateStrings e bigNumberStrings. Não apontar a ferramenta de staging para uma base presumindo que ela autoriza a migração: é um exportador/validador. O diretório padrão fica em .local/legacy-staging, fora do pacote. Cada execução exige um diretório novo; não sobrescreve execuções anteriores.

O manifesto registra contagens, checksums por arquivo e fingerprint do conteúdo. Os arquivos NDJSON usam listas explícitas de colunas. journal.json marca início; manifest.json só conclui o resultado; falhas produzem estado failed e não são certificadas pelo verificador. O verificador reconstrói o modelo a partir dos campos permitidos e recusa divergência, contexto trocado, arquivos incompletos, contagens/checksums inconsistentes e nomes fora do contrato. Checksums detectam alterações; não são uma assinatura de autenticidade do operador.

A exportação é paginada por chave; as referências de pessoas/conversas são mantidas em memória para reconciliação. Dimensionar essa etapa para o volume restaurado. Não se promete memória constante para todo o grafo de conversas.

## Diagnósticos e retorno

- Erros: IDs ausentes/inseguros, contato inválido, papel/direção/tipo desconhecido, datas impossíveis, sessão ambígua, responsável/mensagem órfã, contato aberto sobreposto e login duplicado segundo a collation da origem.
- Avisos: referência de bot ausente, sessão de sistema legada, motivo desconhecido e URL/disponibilidade de mídia a revisar.
- status=validated significa que as verificações estruturais do escopo passaram; pode haver avisos. readyForCutover é sempre false.
- Código de saída 0: preparo/verificação concluído; 2: preparo concluído exigindo reconciliação; 1: falha de execução ou verificação.

Mídias são referenciadas, sem download ou comprovação de disponibilidade. Arquivos de staging contêm dados pessoais e conteúdo; proteger como o backup e não anexar ao Git, pacote ou serviços externos. Revisar os diagnósticos com o responsável pelos dados antes de escolher mapeamentos. Não há deduplicação, descarte ou fusão automática.

O ensaio Docker cria tabelas temporárias por conexão, com dados fictícios; testa snapshot MariaDB, vínculos, precisão, exportação e verificação sem gravar registros nas tabelas operacionais. A execução adicional sobre a base local sanitizada exportou 29 registros, zero erros e 12 avisos de referências de bot ausentes. Isso não certifica o dump ou o banco produtivo.

## Adoção futura

Guardar dump e hashes; restaurar numa instância isolada; inventariar o schema completo; preparar e revisar staging; definir mapeamentos e fuso; criar migrações aditivas versionadas; importar por lotes idempotentes com checkpoint/mapa de IDs; reconciliar contagens, vínculos, anexos e relatórios; ensaiar rollback de aplicação e restauração; obter aceite antes da troca. Não remover as tabelas de origem durante essa transição.
