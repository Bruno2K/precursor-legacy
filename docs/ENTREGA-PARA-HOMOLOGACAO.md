# Candidata para homologação — revisão de engenharia de 27/10/2026

A revisão planejada da base local foi concluída. A aplicação segue como monólito modular, com frontend compartilhado, arquitetura verificável e schema operacional compatível. Esta entrega não é uma publicação nem uma migração do banco produtivo. O mapa detalhado está em ARCHITECTURE.md, com resultados em ENGINEERING-REVIEW.md.

## Acessar

- Supervisão: http://localhost:8085/supervisor/
- Atendimento: http://127.0.0.1:8085/atendente/
- Contas: `.local/docker-access/ACESSO.md`.

Executar INICIAR-DOCKER.cmd para reconstruir/iniciar quando necessário; recarregar abas antigas. Os dois hosts permitem testar perfis simultâneos. Envios ao provedor e upload externo continuam desativados. O simulador permite conferir balões sem gravar atendimento ou enviar mensagens.

## O que está encerrado nesta revisão

- Casos de uso, persistência, integrações e adaptadores com responsabilidades separadas e barreiras automatizadas de import/ciclo/SQL.
- Atendimento composto por fábricas com estado/dependências explícitos; renderização e componentes compartilhados com supervisão/histórico.
- Frontend próprio incluído no lint de escopo, imutabilidade e código sem uso; handlers dinâmicos por delegação e scripts próprios sem execução inline.
- Workspaces CSS em vinte fontes por componente, geração determinística e paleta aprovada centralizada, preservando a cascata. Redundâncias comprovadas removidas.
- CSP bloqueante para scripts, segredos administrativos retirados dos contêineres de aplicação e pré-check de estrutura/migrações fortalecido.
- Staging canônico v1 implementado, verificável e somente leitura, com identidade/fuso/origem preservados e diagnósticos de reconciliação.
- README, documentação de arquitetura, comandos, migrações e roteiro atual consolidados; as notas anteriores permanecem como histórico.

## Seu teste de aceite

1. Entrar com ambos os perfis, trocar tema, recarregar e verificar conta/sidebar/preferências.
2. Percorrer dashboard, carteira, relatórios, equipe, listas, modelos e motivos. Consultar dados, paginar e abrir/cancelar os modais.
3. Testar filtros compactos/expandidos, prévia de modelo existente e ausência/horários/feriados. Não aplicar regras globais apenas para inspecionar o modal.
4. No atendimento, selecionar a conversa fictícia; conferir rascunho, texto, dados, respostas rápidas, anexos, transferência e encerramento confirmado. Para imagem/PDF/áudio, usar também a conversa simulada.
5. Repetir tarefas importantes em janela estreita, com zoom e pelo teclado no equipamento de uso.

## Evidência técnica

- 249 testes aprovados no Windows e no Linux do Docker, lint, formatação, arquitetura e CSS sincronizado/sintaxe/redundâncias.
- Regressão Docker/MariaDB com casos transacionais, autorização, idempotência, importação, relatórios, preferências, disponibilidade e staging. Carga local de 180 leituras sem erro.
- Restauração local de 35 tabelas com contagens/checksums conferidos. Esse ensaio é sequencial à regressão para não comparar a cópia com uma origem sendo modificada.
- Auditoria do registro de dependências: zero vulnerabilidades conhecidas na execução desta revisão. Isso não equivale a certificação de segurança.
- Equivalência estrutural de 28 folhas CSS próprias, após resolver aliases da mesma paleta e normalizar redundâncias; páginas do supervisor conferidas nos dois temas sem vazamento horizontal na janela testada.
- Modais de ausência, prévia de modelo e histórico de relatório conferidos no navegador, sem avisos/erros observados nesses fluxos. As duas telas de entrada e o simulador de mídia também foram conferidos.
- Staging da base local sanitizada: 29 registros do escopo v1, zero erros, 12 avisos de sessões de bot ausentes. Não representa a base real do cliente.

Relatórios privados anteriores foram preservados fora da pasta versionável na limpeza para Git. Novos resultados ficam em .local e não entram no pacote. Capturas em outputs/revisao-ux/2026-10-27, fora desta pasta de projeto.

## Publicação e limites externos

O aceite da operação, o destino de publicação, domínio/TLS, credenciais, compatibilidade e reconciliação da cópia real ainda dependem do ambiente do cliente. Broker/CDN, callback autenticado, anexos reais e microfone no dispositivo precisam de homologação autorizada. A carga local pequena não dimensiona produção.

A produção usa compose.production.example.yml e configuração própria. A pré-verificação é somente leitura, recusa incompatibilidades e não aplica migrações/seed. Não copiar .local, contas fictícias ou segredos de teste para produção. Antes da troca, guardar backup verificado, imagem anterior e configuração; manter envios externos desligados até homologar a integração.

Esta revisão não acrescenta DDL ao schema operacional: as migrações 001–004 já aplicadas continuam imutáveis. Caso o banco real precise delas, ensaiar/aprovar a atualização separadamente. Voltar a imagem não desfaz atendimentos novos; restauração de dados exige plano operacional para evitar perda.

A expansão para outros módulos e várias organizações na mesma instância segue o roteiro SaaS e exige isolamento próprio. O contrato de staging não autoriza esse uso. Não houve push nem publicação; o ZIP e o manifesto permitem versionar exatamente a candidata aprovada.
