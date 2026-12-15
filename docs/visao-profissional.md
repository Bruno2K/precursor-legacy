# Visão do Profissional

A revisão usa a ponta publicada da PR #20, `db08e25`, sobre o main que já recebeu a sidebar da PR #19.

## Telas e permissões

| Entrada | Alteração | Quem usa |
| --- | --- | --- |
| Login de atendimento e de gestão | Seletor com a terceira área. O login profissional reutiliza credenciais, cookie, recuperação de erros e aparência do login atual. | Cada conta entra pela área autorizada. |
| Pessoas → Equipe e acessos | Criação começa pela escolha de perfil. Edição abre o perfil atual. Redefinição de senha permanece separada. | Gestor (1) cria e altera contas. Supervisor (2) mantém as permissões legadas. |
| Pessoas → Equipe e acessos → Perfis profissionais | Cadastro agendável sem login, seleção de cadastro e edição de serviços, tipos e expediente. | Gestor (1). |
| Meu perfil | O mesmo editor de serviços, tipos e expediente para o vínculo da sessão. | Profissional (4). |
| Funcionamento → Regras da clínica | Fuso global da agenda. Pode ser inicializado após criar cadastros sem fuso. Uma vez definido e com profissionais, fica fixo. | Gestão legada (1 e 2). |
| Dia da clínica | Consulta, agendamento, reservas e bloqueios pontuais. Os bloqueios ficam em Visão do dia → Detalhes do dia → Expediente e bloqueios. | Permissões operacionais existentes. |
| Meu dia | Data inicial e horários no fuso da clínica. | Conta profissional com vínculo ativo. |
| Meus atendimentos | Próximos, incluindo compromissos em andamento, e anteriores, paginados em 50. | Mesma conta e mesmo cadastro agendável. |
| Detalhe do atendimento | Nome da pessoa, serviço, início, término e situação da reserva. | A consulta exige sessão vigente e vínculo com o profissional daquela reserva. |
| Conta e navegação | Cabeçalho, sidebar, menu móvel, aparência por conta e saída reutilizados. | O perfil 4 recebe os destinos da sua área. |

O papel 1, chamado Gerente no legado, aparece como Gestor. A criação mantém essa autoridade no papel 1. O papel 2 pode continuar como Supervisor ao editar uma conta existente. A recepção permanece no papel 3. Ao criar uma conta no papel 4, o gestor escolhe entre vincular um cadastro agendável existente ou criar um com o nome da pessoa. A criação verifica se já existe cadastro com esse nome e pede que o gestor o selecione pelo formulário. Na edição, só é possível selecionar um cadastro existente. O perfil exige categoria. A especialidade é opcional. Categoria e especialidade pertencem ao profissional e sobrevivem à revogação. O nome da conta é o nome exibido no atendimento. Cargo administrativo e equipe ficam para uma etapa com modelo de dados próprio.

## Dados e controle de acesso

A migração aditiva `018_professional_access.sql` cria uma tabela de vínculo com chaves estrangeiras e unicidade dos dois lados. Acrescenta duas colunas opcionais ao cadastro agendável. A instalação atual tem uma clínica por banco, com a configuração de agenda de ID 1. A aplicação resolve a operação autenticada nesse banco e o vínculo pelo ID da conta. Nenhuma reserva é copiada ou reatribuída.

A criação e a edição da conta, o vínculo e a alteração dos campos profissionais usam a mesma transação. Editar conta encerra suas sessões conforme o contrato legado. Revogar o vínculo remove suas sessões na mesma transação. O login profissional verifica o vínculo sob bloqueio antes de emitir o cookie. As consultas verificam novamente conta, sessão, perfil e vínculo no banco. O transporte da fila e os demais consumidores da autenticação legada continuam aceitando apenas os perfis 1, 2 e 3.

## Roteiro de homologação

1. Use um banco MariaDB novo e descartável em desenvolvimento. Aponte `DB_HOST`, `DB_PORT`, `DB_USER`, `DB_PASSWORD` e `DB_DATABASE` para ele. Defina `LOCAL_TEST_MODE=true`, `ENABLE_PROVIDER_SENDS=false` e use apenas dados fictícios. Rode `npm ci`, `npm run db:setup`, `npm run check` e inicie o app com `npm start`.
2. Em Regras da clínica, configure o fuso. Em Equipe e acessos → Perfis profissionais, cadastre A e B sem login e configure serviços e expediente. Crie reservas sintéticas para ambos, incluindo datas passadas e futuras. Anote IDs e quantidade.
3. Como Gestor, abra Equipe e acessos. Comece um cadastro de cada tipo. Confira que a escolha inicial está vazia, que cada tipo mostra seus campos e que editar dados comuns dispensa redefinir a senha. Crie A no papel Profissional, selecione seu cadastro e informe categoria. Crie outra conta pela opção de criar um cadastro agendável no próprio formulário. Repita com um nome já cadastrado e com um login ocupado. Confira a recusa e a ausência de conta, cadastro ou vínculo órfão. Vincule B ao editar uma conta existente. Alterne perfis antes de salvar e confira o descarte dos campos ocultos. Mantenha um Supervisor legado e verifique que somente o Gestor administra contas.
4. Entre por `/profissional/` como A. Abra Meu dia, troque a data, visite Meus atendimentos e abra o detalhe. Confira as datas no fuso da clínica, o estado vazio e a recuperação após erro. Repita em claro e escuro, no menu móvel e na sidebar de desktop.
5. Confira o escopo pela interface e por HTTP. A deve receber 404 no detalhe da reserva de B. A agenda geral, a fila, o diretório de gestão e a conexão Socket.IO devem recusar a sessão de A. Uma conta 4 sem vínculo deve falhar no login.
6. Com a sessão de A ainda aberta, revogue seu vínculo em Equipe e acessos. A próxima consulta e `/auth/me` devem responder 401. B deve continuar consultando sua agenda. Confira que os IDs e a quantidade de reservas permanecem iguais e que a recepção e a gestão seguem acessíveis aos respectivos perfis.

## Revisão e retorno de versão

A migração aguarda aprovação para publicação. Na homologação, guarde snapshot do banco e do registro de migrações antes de aplicar. O runner exige que todo arquivo registrado no banco exista no código com o mesmo checksum. Para reverter somente a aplicação após a migração, prepare a versão anterior **incluindo o arquivo 018 idêntico** e valide o preflight numa cópia. Ela recusa o perfil 4 e preserva vínculos, categorias e reservas para eventual retomada. Para voltar também o schema, restaure o snapshot em banco separado e reconcilie as gravações posteriores antes de qualquer troca. A revogação de teste usa o fluxo de Pessoas e preserva a agenda.

## Configuração individual

O perfil usa associação explícita. Filtros, cartões e listas da agenda resolvem o nome pelo vínculo vigente e usam o nome do cadastro agendável quando o vínculo está ausente. A mudança de nome na conta aparece na próxima leitura. IDs de profissionais, serviços, pacientes e reservas são preservados.

Meu perfil resolve o profissional na sessão. A gravação revalida conta, vínculo e sessão no banco antes de obter o bloqueio da agenda. Preencha tipo, duração e campos administrativos de um serviço, salve e reabra. Em Expediente semanal, ajuste uma faixa e confira o resultado em Dia da clínica. Caso existam reservas ou bloqueios afetados, eles são mantidos e o editor indica a quantidade. Os bloqueios pontuais mantêm seu fluxo operacional. O modelo atual possui expediente semanal e bloqueios por intervalo.

Repita a edição via **Configurar perfil** na linha do profissional em Equipe e acessos. Confirme que uma conta de recepção ou Supervisor legado não acessa o editor novo. Compare a agenda antes e depois de renomear a conta vinculada. Teste também a rejeição de um serviço de outro profissional e de uma gravação com vínculo revogado. A migração 018 mantém o checksum e não há migração nova.
