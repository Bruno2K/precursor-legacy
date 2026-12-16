# PA-01 · Autorizações de Equipes e Cobertura

As chamadas abaixo recebem uma sessão validada pelas rotas existentes. A verificação comum mantém os perfis-base vigentes. A operação é a instalação atendida pelo banco da aplicação. Validações de recurso, equipe, revisão e disponibilidade continuam no domínio.

| Ação | Superfície HTTP | Perfil-base atual | Escopo |
| --- | --- | --- | --- |
| `teams.read` | GET /api/teams | Gestor | Operação |
| `teams.write` | POST /api/teams e PUT /api/teams/:id | Gestor | Operação |
| `teams.mapJourney` | POST /api/teams/journey-mappings | Gestor | Operação |
| `teams.previewRetirement` | GET /api/teams/:id/retirement | Gestor | Operação |
| `teams.retire` | POST /api/teams/:id/retirement | Gestor | Operação |
| `teams.listDestinations` | GET /api/teams/destinations/:kind | Gestor ou Atendente | Destinos elegíveis da operação |
| `coverage.read` | GET /api/team-work/coverage | Gestor | Operação |
| `coverage.configure` | POST /api/team-work/coverage | Gestor | Operação |
| `coverage.recover` | POST /api/team-work/coverage/recover | Gestor | Operação, com destino validado |
| `coverage.readHandoff` | GET /api/team-work/coverage/handoff/:session | Gestor | Atendimento aguardando cobertura |

O catálogo registra direitos do legado. As ações seguem sem delegação configurável até a validação do teto do perfil-base e do escopo efetivo. A consulta genérica de destinos lista equipes elegíveis. A consulta vinculada a uma conversa possui regras próprias de titularidade e disponibilidade.

A próxima entrega do PA-01 deve verificar fila, tomada, transferência, busca, contadores e eventos com contas de escopos distintos. Equipes fora do escopo da ação devem permanecer inacessíveis em todas essas superfícies.
