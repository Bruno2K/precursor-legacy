# Clientes — Emprelo (primeira versão)

## Modelo

A migração aditiva `005_crm_customers.sql` cria `crm_customers`. O telefone principal normalizado (8–15 dígitos) é a chave única do cliente no modelo atual, que opera com **uma organização**. A tabela não substitui `tab_atendein`, `tab_profiles`, `tab_cadastros` ou `tab_ativo` e não migra dados históricos automaticamente.

Campos: nome completo, nascimento, e-mail, telefone adicional, CPF opcional, CEP, logradouro, número, complemento, bairro, cidade, UF, origem, observações, status e preferência de contato. Idade é calculada em tempo de apresentação e não gravada. O cadastro conserva o nome exibido na conversa ativa quando alterado.

## Acesso e interfaces

O operador pode editar o cliente **somente de uma conversa ativa sob sua responsabilidade**. A supervisão tem uma página independente em `/supervisor/clientes.html`, com pesquisa, criação e atualização de cadastros. As rotas `GET /api/customers`, `GET /api/customers/:mobile`, `POST /api/customers` e `PUT /api/customers/:mobile` exigem autenticação de supervisor; gravações exigem origem autorizada. Alterações feitas na página administrativa geram registro de auditoria sem dados pessoais no payload de auditoria.

A preferência `none` é **informativa**, não representa opt-out executável nem bloqueia automaticamente mensagens ou campanhas. Uma política efetiva de consentimento e oposição a contato deverá ser implementada nos serviços de envio antes de disponibilizar essa funcionalidade comercialmente.

## Implantação e validação

1. Faça backup, valide o ambiente alvo e aplique a migração pelo migrador versionado antes de habilitar as novas telas.
2. Confira no banco a tabela e os checksums das migrações. Não execute contra a VM de produção sem janela e rollback preparados.
3. Valide cadastro novo, cadastro existente, nomes em atendimento ativo e operação sem permissão de supervisor.
4. Confira layout em desktop/mobile e temas claro/escuro com um navegador real.
5. O fluxo ainda precisa de uma estratégia explícita de importação/reconciliação dos clientes das tabelas antigas, evitando fundir pessoas automaticamente pelo nome.

## Limites

Não há multi-tenant, integração com CEP, validação de CPF por dígitos verificadores nem exportação/eliminação de dados do titular nesta etapa. O número principal é imutável na edição: correções exigirão procedimento de reconciliação. Uma futura migração deve incluir `organization_id` na identidade, autorização e índices antes de atender várias organizações.
